import {
  acceptSession, account, accountModal, accountRequest, loadAccountCharacters, setEditMode,
} from '/uma_tools/frontend/account-state.js';

let cropperReady = null;
function ensureCropper() {
  if (!document.querySelector('link[data-uma-cropper]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/uma_tools/frontend/vendor/cropperjs/cropper.min.css';
    link.dataset.umaCropper = '1';
    link.onerror = () => link.remove();
    document.head.appendChild(link);
  }
  if (window.Cropper) return Promise.resolve(window.Cropper);
  if (cropperReady) return cropperReady;
  const script = document.createElement('script');
  cropperReady = new Promise((resolve, reject) => {
    const failed = () => reject(new Error('裁剪组件加载失败'));
    const timeout = setTimeout(failed, 12000);
    script.onload = () => {
      clearTimeout(timeout);
      if (window.Cropper) resolve(window.Cropper);
      else failed();
    };
    script.onerror = () => {
      clearTimeout(timeout);
      failed();
    };
    script.src = '/uma_tools/frontend/vendor/cropperjs/cropper.min.js';
    script.async = true;
    document.head.appendChild(script);
  }).catch(error => {
    script.remove();
    cropperReady = null;
    throw error;
  });
  return cropperReady;
}

export const AccountSettingsPanel = {
  props: { busy: Boolean },
  emits: ['logout'],
  setup(props, { emit }) {
    const sub = Vue.computed({
      get: () => accountModal.settingsSub,
      set: v => { accountModal.settingsSub = v; },
    });
    const avatarTab = Vue.ref('character'); // 'character' | 'upload'
    const query = Vue.ref('');
    const saving = Vue.ref(false);
    const error = Vue.ref('');
    const message = Vue.ref('');
    const accountNickname = Vue.ref('');
    const gameNickname = Vue.ref('');

    // Password sub-view
    const currentPassword = Vue.ref('');
    const newPassword = Vue.ref('');
    const confirmPassword = Vue.ref('');
    const showCurrent = Vue.ref(false);
    const showNew = Vue.ref(false);

    // Cropper.js upload state
    const fileInput = Vue.ref(null);
    const cropImg = Vue.ref(null);
    const previewUrl = Vue.ref('');
    const uploadError = Vue.ref('');
    const cropReady = Vue.ref(false);
    let cropper = null;
    let objectUrl = '';

    const filteredCharacters = Vue.computed(() => {
      const q = query.value.trim().toLowerCase();
      if (!q) return account.characters;
      return account.characters.filter(c =>
        (c.zh || '').toLowerCase().includes(q) ||
        (c.ja || '').toLowerCase().includes(q) ||
        (c.id || '').toLowerCase().includes(q)
      );
    });

    function destroyCropper() {
      cropReady.value = false;
      if (cropper) { try { cropper.destroy(); } catch {} cropper = null; }
      if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ''; }
      previewUrl.value = '';
    }

    function openSub(name) {
      error.value = '';
      message.value = '';
      uploadError.value = '';
      query.value = '';
      destroyCropper();
      sub.value = name;
      if (name === 'names') {
        accountNickname.value = account.user?.nickname || '';
        gameNickname.value = account.user?.gameNickname || '';
      }
      if (name === 'avatar' || name === 'oshi') {
        void loadAccountCharacters().catch(err => { error.value = err.message; });
      }
    }

    function back() {
      destroyCropper();
      error.value = '';
      message.value = '';
      uploadError.value = '';
      currentPassword.value = '';
      newPassword.value = '';
      confirmPassword.value = '';
      sub.value = '';
    }

    async function selectCharacterAvatar(charId) {
      if (saving.value) return;
      saving.value = true;
      error.value = '';
      try {
        const res = await accountRequest('/profile', { method: 'PUT', body: { avatarCharacter: charId } });
        acceptSession(res.user);
        back();
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    async function selectOshi(charId) {
      if (saving.value) return;
      saving.value = true;
      error.value = '';
      try {
        const res = await accountRequest('/profile', { method: 'PUT', body: { oshi: charId } });
        acceptSession(res.user);
        back();
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    async function saveNames() {
      if (saving.value) return;
      const pattern = /^[\p{L}\p{N}]{1,8}$/u;
      if (!pattern.test(accountNickname.value)) { error.value = '主站用户名需为 1 到 8 个中文、字母或数字。'; return; }
      if (gameNickname.value && !pattern.test(gameNickname.value)) { error.value = '游戏昵称需为 1 到 8 个中文、字母或数字，留空则使用主站用户名。'; return; }
      saving.value = true;
      error.value = '';
      try {
        const res = await accountRequest('/profile', { method: 'PUT', body: {
          nickname: accountNickname.value, gameNickname: gameNickname.value,
        } });
        acceptSession(res.user);
        message.value = '名称已保存';
      } catch (err) { error.value = err.message; }
      finally { saving.value = false; }
    }

    async function onFilePicked(event) {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      uploadError.value = '';
      error.value = '';
      if (file.size > 12 * 1024 * 1024) {
        uploadError.value = '图片体积不能超过 12MB';
        return;
      }
      destroyCropper();
      objectUrl = URL.createObjectURL(file);
      const selected = objectUrl;
      previewUrl.value = selected;
      try {
        const Cropper = await ensureCropper();
        await Vue.nextTick();
        if (selected !== objectUrl || !cropImg.value) return;
        await cropImg.value.decode();
        if (selected !== objectUrl || !cropImg.value) return;
        cropper = new Cropper(cropImg.value, {
          ready() { if (selected === objectUrl) cropReady.value = true; },
          aspectRatio: 1,
          viewMode: 1,
          dragMode: 'move',
          autoCropArea: 0.9,
          responsive: true,
          restore: false,
          guides: false,
          center: true,
          highlight: false,
          cropBoxMovable: false,
          cropBoxResizable: false,
          toggleDragModeOnDblclick: false,
          background: false,
        });
      } catch (err) {
        // Fallback for formats the browser can't decode natively (e.g. HEIC/TIFF): direct server Pillow transcode
        uploadError.value = '';
        if (selected !== objectUrl) return;
        destroyCropper();
        await uploadRawFile(file);
      }
    }

    async function uploadRawFile(file) {
      saving.value = true;
      error.value = '';
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('文件读取失败'));
          reader.readAsDataURL(file);
        });
        const res = await accountRequest('/avatar', { method: 'POST', body: { image: dataUrl } });
        acceptSession(res.user);
        back();
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    function zoom(delta) {
      if (cropper) cropper.zoom(delta);
    }

    function resetCrop() {
      if (cropper) cropper.reset();
    }

    async function saveCroppedAvatar() {
      if (!cropReady.value || !cropper || saving.value) return;
      saving.value = true;
      error.value = '';
      try {
        const canvas = cropper.getCroppedCanvas({ width: 256, height: 256, imageSmoothingEnabled: true, imageSmoothingQuality: 'high' });
        if (!canvas) throw new Error('裁剪画布不可用');
        let dataUrl = canvas.toDataURL('image/webp', 0.9);
        if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/png');
        const res = await accountRequest('/avatar', { method: 'POST', body: { image: dataUrl } });
        acceptSession(res.user);
        back();
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    async function savePassword() {
      if (saving.value) return;
      error.value = '';
      message.value = '';
      if (newPassword.value.length < 6) { error.value = '新密码长度至少为 6 位'; return; }
      if (newPassword.value !== confirmPassword.value) { error.value = '两次输入的新密码不一致'; return; }
      saving.value = true;
      try {
        await accountRequest('/password', {
          method: 'POST',
          body: { currentPassword: currentPassword.value, newPassword: newPassword.value },
        });
        if (account.user) account.user.hasPassword = true;
        currentPassword.value = '';
        newPassword.value = '';
        confirmPassword.value = '';
        message.value = '密码已更新';
        setTimeout(() => { if (sub.value === 'password') back(); }, 700);
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    Vue.onUnmounted(destroyCropper);
    Vue.watch(() => accountModal.open, open => { if (!open) destroyCropper(); });

    return {
      account, sub, avatarTab, query, filteredCharacters, saving, error, message, uploadError,
      accountNickname, gameNickname,
      currentPassword, newPassword, confirmPassword, showCurrent, showNew,
      fileInput, cropImg, previewUrl, cropReady,
      openSub, back, setEditMode, selectCharacterAvatar, selectOshi, saveNames,
      onFilePicked, zoom, resetCrop, saveCroppedAvatar, savePassword,
      emitLogout: () => emit('logout'),
    };
  },
  template: `
    <div class="settings-shell">
      <!-- Root Overview (Progressive Disclosure) -->
      <template v-if="!sub">
        <div class="settings-list">
          <div class="settings-row">
            <div class="settings-row-lead">
              <span class="settings-icon-box" aria-hidden="true"><svg viewBox="0 0 20 20"><circle cx="10" cy="7" r="3"/><path d="M4 17c.7-3 2.7-4.5 6-4.5s5.3 1.5 6 4.5"/></svg></span>
              <div class="settings-row-text"><span class="settings-row-label">名称</span><span class="settings-row-val">{{ account.user.nickname || '未设置主站用户名' }}</span></div>
            </div>
            <button type="button" class="settings-action-btn" @click="openSub('names')">编辑</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-lead">
              <span class="settings-avatar-preview" :style="account.user.oshi?.color ? { '--oshi-ring': account.user.oshi.color } : null">
                <img v-if="account.user.avatar" :src="account.user.avatar" alt="">
                <span v-else>{{ account.user.email.slice(0, 1).toUpperCase() }}</span>
              </span>
              <div class="settings-row-text">
                <span class="settings-row-label">头像</span>
                <span class="settings-row-val">{{ account.user.avatar ? (account.user.avatarKind === 'upload' ? '自定义上传' : '角色头像') : '默认' }}</span>
              </div>
            </div>
            <button type="button" class="settings-action-btn" @click="openSub('avatar')">更换</button>
          </div>

          <div class="settings-row">
            <div class="settings-row-lead">
              <span v-if="account.user.oshi?.image" class="settings-oshi-thumb" :style="{ borderColor: account.user.oshi.color || 'var(--accent-primary)' }">
                <img :src="account.user.oshi.image" :alt="account.user.oshi.zh">
              </span>
              <span v-else class="settings-icon-box" aria-hidden="true">
                <svg viewBox="0 0 20 20"><path d="m10 17-1.1-1C4.8 12.4 2.5 10.3 2.5 7.4A4 4 0 0 1 6.6 3.5c1.4 0 2.7.7 3.4 1.8.7-1.1 2-1.8 3.4-1.8a4 4 0 0 1 4.1 3.9c0 2.9-2.3 5-6.4 8.6z"/></svg>
              </span>
              <div class="settings-row-text">
                <span class="settings-row-label">本命马娘</span>
                <span class="settings-row-val">{{ account.user.oshi ? account.user.oshi.zh : '未设置' }}</span>
              </div>
            </div>
            <button type="button" class="settings-action-btn" @click="openSub('oshi')">{{ account.user.oshi ? '更换' : '选择' }}</button>
          </div>

          <div class="settings-row">
            <div class="settings-row-lead">
              <span class="settings-icon-box" aria-hidden="true">
                <svg viewBox="0 0 20 20"><rect x="4" y="9" width="12" height="8" rx="2"/><path d="M6.8 9V6.5a3.2 3.2 0 1 1 6.4 0V9"/></svg>
              </span>
              <div class="settings-row-text">
                <span class="settings-row-label">登录密码</span>
                <span class="settings-row-val">{{ account.user.hasPassword ? '••••••••' : '未设置' }}</span>
              </div>
            </div>
            <button type="button" class="settings-action-btn" @click="openSub('password')">{{ account.user.hasPassword ? '修改' : '设置' }}</button>
          </div>

          <div v-if="account.user.maintainer" class="settings-row">
            <div class="settings-row-lead">
              <span class="settings-icon-box" aria-hidden="true">
                <svg viewBox="0 0 20 20"><path d="M13.6 3.4a2.1 2.1 0 0 1 3 3L7.5 15.5l-4 1 1-4 9.1-9.1z"/></svg>
              </span>
              <div class="settings-row-text">
                <span class="settings-row-label">编辑模式</span>
                <span class="settings-row-val">{{ account.editMode ? '已开启' : '已关闭' }}</span>
              </div>
            </div>
            <button type="button" class="account-switch" role="switch" aria-label="编辑模式" :aria-checked="account.editMode" :class="{'is-on': account.editMode}" @click="setEditMode(!account.editMode)">
              <span class="account-switch-knob" aria-hidden="true"></span>
            </button>
          </div>
        </div>

        <div class="settings-mobile-logout">
          <button type="button" class="settings-logout-row" :disabled="busy" @click="emitLogout">退出登录</button>
        </div>
      </template>

      <!-- Sub-panel: Avatar Picker & Cropper.js Upload -->
      <template v-else-if="sub === 'names'">
        <div class="settings-sub-head"><button type="button" class="settings-back-btn" @click="back"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 5 7.5 10l5 5"/></svg><span>编辑名称</span></button></div>
        <form class="settings-password-form" @submit.prevent="saveNames">
          <div class="account-field"><label class="account-label" for="account-nickname">主站用户名</label><input id="account-nickname" class="account-input" v-model="accountNickname" maxlength="16" autocomplete="nickname" required><span class="account-field-hint">1–8 个中文、字母或数字，不含空格和符号</span></div>
          <div class="account-field"><label class="account-label" for="game-nickname">游戏昵称（可选）</label><input id="game-nickname" class="account-input" v-model="gameNickname" maxlength="16" autocomplete="off" placeholder="留空使用主站用户名"><span class="account-field-hint">只在听音大作战中显示，可跨设备同步</span></div>
          <p v-if="error" class="account-inline-error" role="alert">{{ error }}</p><p v-if="message" class="account-status" role="status">{{ message }}</p>
          <div class="settings-password-actions"><button type="button" class="account-button" :disabled="saving" @click="back">取消</button><button type="submit" class="account-primary" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button></div>
        </form>
      </template>

      <!-- Sub-panel: Avatar Picker & Cropper.js Upload -->
      <template v-else-if="sub === 'avatar'">
        <div class="settings-sub-head">
          <button type="button" class="settings-back-btn" @click="back">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 5 7.5 10l5 5"/></svg>
            <span>更换头像</span>
          </button>
          <button v-if="account.user.avatar" type="button" class="settings-link-btn" :disabled="saving" @click="selectCharacterAvatar(null)">恢复默认</button>
        </div>

        <div class="account-auth-switch settings-sub-switch">
          <button type="button" :class="{active: avatarTab === 'character'}" @click="avatarTab = 'character'">马娘头像</button>
          <button type="button" :class="{active: avatarTab === 'upload'}" @click="avatarTab = 'upload'">上传图片</button>
        </div>

        <p v-if="error" class="account-inline-error" role="alert">{{ error }}</p>

        <template v-if="avatarTab === 'character'">
          <div class="settings-search-wrap">
            <input class="account-input settings-search-input" type="search" v-model.trim="query" placeholder="搜索马娘名称" autocomplete="off">
          </div>
          <div class="settings-char-grid">
            <button v-for="char in filteredCharacters" :key="char.id" type="button" class="settings-char-item"
              :class="{active: account.user.avatarKind === 'character' && account.user.avatarValue === char.id}"
              :disabled="saving" @click="selectCharacterAvatar(char.id)">
              <span class="settings-char-avatar" :style="{ '--char-color': char.color || 'var(--accent-primary)' }">
                <img v-if="char.image" :src="char.image" :alt="char.zh" loading="lazy" decoding="async">
                <span v-else>{{ (char.zh || '?').slice(0, 1) }}</span>
              </span>
              <span class="settings-char-name">{{ char.zh }}</span>
            </button>
          </div>
        </template>

        <template v-else>
          <input ref="fileInput" class="account-visually-hidden" type="file" accept="image/*,.heic,.heif,.avif,.webp,.png,.jpg,.jpeg,.gif,.bmp,.tiff" @change="onFilePicked">
          <p v-if="uploadError" class="account-inline-error" role="alert">{{ uploadError }}</p>
          <div v-if="!previewUrl" class="avatar-dropzone" @click="fileInput?.click()">
            <span class="avatar-drop-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M12 16V6M8 10l4-4 4 4"/><path d="M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/></svg>
            </span>
            <span class="avatar-drop-title">选择图片</span>
            <span class="avatar-drop-formats">PNG / JPG / WebP / GIF / AVIF / HEIC</span>
          </div>
          <div v-else class="avatar-cropper-box">
            <div class="avatar-cropper-stage">
              <img ref="cropImg" :src="previewUrl" alt="">
            </div>
            <div class="avatar-cropper-toolbar">
              <div class="avatar-zoom-group">
                <button type="button" class="settings-action-btn" aria-label="缩小" @click="zoom(-0.15)">−</button>
                <button type="button" class="settings-action-btn" aria-label="放大" @click="zoom(0.15)">+</button>
                <button type="button" class="settings-action-btn" @click="resetCrop">重置</button>
                <button type="button" class="settings-action-btn" @click="fileInput?.click()">重选</button>
              </div>
              <button type="button" class="account-primary" :disabled="saving || !cropReady" @click="saveCroppedAvatar">{{ saving ? '保存中…' : '保存头像' }}</button>
            </div>
          </div>
        </template>
      </template>

      <!-- Sub-panel: Oshi Character Picker -->
      <template v-else-if="sub === 'oshi'">
        <div class="settings-sub-head">
          <button type="button" class="settings-back-btn" @click="back">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 5 7.5 10l5 5"/></svg>
            <span>选择本命马娘</span>
          </button>
          <button v-if="account.user.oshi" type="button" class="settings-link-btn" :disabled="saving" @click="selectOshi(null)">清除</button>
        </div>
        <p v-if="error" class="account-inline-error" role="alert">{{ error }}</p>
        <div class="settings-search-wrap">
          <input class="account-input settings-search-input" type="search" v-model.trim="query" placeholder="搜索马娘名称" autocomplete="off">
        </div>
        <div class="settings-char-grid">
          <button v-for="char in filteredCharacters" :key="char.id" type="button" class="settings-char-item"
            :class="{active: account.user.oshi?.id === char.id}"
            :disabled="saving" @click="selectOshi(char.id)">
            <span class="settings-char-avatar" :style="{ '--char-color': char.color || 'var(--accent-primary)' }">
              <img v-if="char.image" :src="char.image" :alt="char.zh" loading="lazy" decoding="async">
              <span v-else>{{ (char.zh || '?').slice(0, 1) }}</span>
            </span>
            <span class="settings-char-name">{{ char.zh }}</span>
          </button>
        </div>
      </template>

      <!-- Sub-panel: Password Update (Clean Clerk/Linear Style) -->
      <template v-else-if="sub === 'password'">
        <div class="settings-sub-head">
          <button type="button" class="settings-back-btn" @click="back">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.5 5 7.5 10l5 5"/></svg>
            <span>{{ account.user.hasPassword ? '修改密码' : '设置密码' }}</span>
          </button>
        </div>
        <form class="settings-password-form" @submit.prevent="savePassword">
          <div v-if="account.user.hasPassword" class="account-field">
            <label class="account-label" for="pw-current">当前密码</label>
            <div class="account-input-wrap">
              <input id="pw-current" class="account-input" v-model="currentPassword" :type="showCurrent ? 'text' : 'password'" autocomplete="current-password" required maxlength="128">
              <button type="button" class="account-eye-btn" :aria-label="showCurrent ? '隐藏密码' : '显示密码'" @click="showCurrent = !showCurrent">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C3.5 6.8 6.5 4.8 10 4.8s6.5 2 7.8 5.2c-1.3 3.2-4.3 5.2-7.8 5.2S3.5 13.2 2.2 10z"/><circle cx="10" cy="10" r="2.3"/></svg>
              </button>
            </div>
          </div>
          <div class="account-field">
            <label class="account-label" for="pw-new">新密码</label>
            <div class="account-input-wrap">
              <input id="pw-new" class="account-input" v-model="newPassword" :type="showNew ? 'text' : 'password'" placeholder="至少 6 位" autocomplete="new-password" required minlength="6" maxlength="128">
              <button type="button" class="account-eye-btn" :aria-label="showNew ? '隐藏密码' : '显示密码'" @click="showNew = !showNew">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C3.5 6.8 6.5 4.8 10 4.8s6.5 2 7.8 5.2c-1.3 3.2-4.3 5.2-7.8 5.2S3.5 13.2 2.2 10z"/><circle cx="10" cy="10" r="2.3"/></svg>
              </button>
            </div>
          </div>
          <div class="account-field">
            <label class="account-label" for="pw-confirm">确认新密码</label>
            <input id="pw-confirm" class="account-input" v-model="confirmPassword" :type="showNew ? 'text' : 'password'" autocomplete="new-password" required minlength="6" maxlength="128">
          </div>
          <p v-if="error" class="account-inline-error" role="alert">{{ error }}</p>
          <p v-if="message" class="account-status" role="status">{{ message }}</p>
          <div class="settings-password-actions">
            <button type="button" class="account-button" :disabled="saving" @click="back">取消</button>
            <button type="submit" class="account-primary" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
          </div>
        </form>
      </template>
    </div>
  `,
};
