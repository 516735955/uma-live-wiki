import { CharacterPicker } from './character-picker.js';
import { PhotoCropper } from './photo-cropper.js';
import { nicknamePattern as pattern } from './nickname.js';
import {
  saveAccountChange, account, accountModal, accountRequest, askAccount, loadAccountCharacters, setEditMode,
} from '/src/web/frontend/account-state.js';

export const AccountSettingsPanel = {
  components: { CharacterPicker, PhotoCropper },
  props: { busy: Boolean },
  emits: ['logout'],
  setup(props, { emit }) {
    const sub = Vue.computed({
      get: () => accountModal.settingsSub,
      set: v => { accountModal.settingsSub = v; },
    });
    const avatarTab = Vue.ref('character'); // 'character' | 'upload'
    const saving = Vue.ref(false);
    const error = Vue.ref('');
    const message = Vue.ref('');
    const accountNickname = Vue.ref('');

    // Password sub-view
    const currentPassword = Vue.ref('');
    const newPassword = Vue.ref('');
    const confirmPassword = Vue.ref('');
    const showCurrent = Vue.ref(false);
    const showNew = Vue.ref(false);

    // Shared photo cropper state
    const avatarImage = Vue.ref('');
    const uploadError = Vue.ref('');

    const oshiCharacters = Vue.computed(() => account.characters.filter(c => c.canPick ?? (c.role === 'uma')));

    function destroyCropper() {
      avatarImage.value = '';
    }

    function openSub(name) {
      error.value = '';
      message.value = '';
      uploadError.value = '';
      destroyCropper();
      sub.value = name;
      if (name === 'names') {
        accountNickname.value = account.user?.nickname || '';
      }
      if (name === 'avatar' || name === 'oshi') {
        void Promise.all([window.UmaSearch.ready(), loadAccountCharacters()]).catch(err => { error.value = err.message; });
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
        await saveAccountChange('/profile', { method: 'PUT', body: { avatarCharacter: charId } });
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
        await saveAccountChange('/profile', { method: 'PUT', body: { oshi: charId } });
        back();
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    async function toggleSubscriptions() {
      if (saving.value || !account.user) return;
      const enabled = !account.user.subscriptionsEnabled;
      if (!enabled && !await askAccount('关闭动态订阅', '订阅提醒将暂停，私人日历地址将失效。已选的订阅和收藏会保留。', '确认关闭')) return;
      saving.value = true;
      error.value = '';
      try {
        await saveAccountChange('/subscription-settings', { method: 'PUT', body: { enabled } });
      } catch (err) {
        error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    async function saveNames() {
      if (saving.value) return;
      if (!pattern.test(accountNickname.value)) { error.value = '名称需为 1 到 8 个中文、字母或数字。'; return; }
      saving.value = true;
      error.value = '';
      try {
        await saveAccountChange('/profile', { method: 'PUT', body: {
          nickname: accountNickname.value,
        } });
        message.value = '名称已保存';
      } catch (err) { error.value = err.message; }
      finally { saving.value = false; }
    }

    async function saveCroppedAvatar() {
      if (!avatarImage.value || saving.value) return;
      saving.value = true;
      error.value = '';
      try {
        await saveAccountChange('/avatar', { method: 'POST', body: { image: avatarImage.value } });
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
      const owner = account.user?.id;
      const active = () => owner != null && account.user?.id === owner && sub.value === 'password';
      try {
        await accountRequest('/password', {
          method: 'POST',
          body: { currentPassword: currentPassword.value, newPassword: newPassword.value },
        });
        if (!active()) return;
        account.user.hasPassword = true;
        currentPassword.value = '';
        newPassword.value = '';
        confirmPassword.value = '';
        message.value = '密码已更新';
        back();
      } catch (err) {
        if (active()) error.value = err.message;
      } finally {
        saving.value = false;
      }
    }

    Vue.onUnmounted(destroyCropper);
    Vue.watch(() => accountModal.open, open => { if (!open) destroyCropper(); });

    return {
      account, sub, avatarTab, oshiCharacters, saving, error, message, uploadError,
      accountNickname, accountModal,
      currentPassword, newPassword, confirmPassword, showCurrent, showNew,
      openSub, back, setEditMode, selectCharacterAvatar, selectOshi, saveNames, toggleSubscriptions,
      avatarImage, saveCroppedAvatar, savePassword,
      emitLogout: () => emit('logout'),
    };
  },
  template: `
    <div class="settings-shell">
      <!-- Root Overview (Progressive Disclosure) -->
      <template v-if="!sub">
        <div v-if="accountModal.battle" class="settings-password-actions">
          <button class="account-button" type="button" @click="accountModal.battle('card')">我的名片</button>
          <button class="account-button" type="button" @click="accountModal.battle('recent')">历史战绩</button>
        </div>
        <p v-if="error" class="account-inline-error" role="alert">{{error}}</p>
        <div class="settings-list">
          <div class="settings-row">
            <div class="settings-row-lead">
              <span class="settings-icon-box" aria-hidden="true"><svg viewBox="0 0 20 20"><circle cx="10" cy="7" r="3"/><path d="M4 17c.7-3 2.7-4.5 6-4.5s5.3 1.5 6 4.5"/></svg></span>
              <div class="settings-row-text"><span class="settings-row-label">名称</span><span class="settings-row-val">{{ account.user.nickname || '未设置名称' }}</span></div>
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

          <div v-if="!accountModal.battle" class="settings-row">
            <div class="settings-row-lead">
              <span class="settings-icon-box" aria-hidden="true">
                <svg viewBox="0 0 20 20"><circle cx="4.5" cy="15.5" r="1.25" fill="currentColor"/><path d="M3.5 9a7.5 7.5 0 0 1 7.5 7.5M3.5 3.5a13 13 0 0 1 13 13"/></svg>
              </span>
              <div class="settings-row-text">
                <span class="settings-row-label">动态订阅</span>
                <span class="settings-row-val">新闻、活动和生日提醒</span>
              </div>
            </div>
            <button type="button" class="account-switch" role="switch" aria-label="动态订阅" :aria-checked="!!account.user.subscriptionsEnabled"
              :class="{'is-on': account.user.subscriptionsEnabled}" :disabled="busy || saving" @click="toggleSubscriptions">
              <span class="account-switch-knob" aria-hidden="true"></span>
            </button>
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
        <div class="settings-sub-head"><button type="button" class="settings-back-btn" @click="back"><span class="settings-return">返回</span><span>编辑名称</span></button></div>
        <form class="settings-password-form" @submit.prevent="saveNames">
          <div class="account-field"><label class="account-label" for="account-nickname">名称</label><input id="account-nickname" class="account-input" v-model="accountNickname" maxlength="16" autocomplete="nickname" required></div>
          <p v-if="error" class="account-inline-error" role="alert">{{ error }}</p><p v-if="message" class="account-status" role="status">{{ message }}</p>
          <div class="settings-password-actions"><button type="button" class="account-button" :disabled="saving" @click="back">取消</button><button type="submit" class="account-primary" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button></div>
        </form>
      </template>

      <!-- Sub-panel: Avatar Picker & Cropper.js Upload -->
      <template v-else-if="sub === 'avatar'">
        <div class="settings-sub-head">
          <button type="button" class="settings-back-btn" @click="back">
            <span class="settings-return">返回</span>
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
          <character-picker :rows="account.characters" :disabled="saving"
            :selected="account.user.avatarKind === 'character' ? account.user.avatarValue : ''" @pick="selectCharacterAvatar"/>
        </template>

        <template v-else>
          <p v-if="uploadError" class="account-inline-error" role="alert">{{ uploadError }}</p>
          <photo-cropper v-model="avatarImage" variant="avatar"
            :saving="saving" @error="uploadError = $event" @save="saveCroppedAvatar"/>
        </template>
      </template>

      <!-- Sub-panel: Oshi Character Picker -->
      <template v-else-if="sub === 'oshi'">
        <div class="settings-sub-head">
          <button type="button" class="settings-back-btn" @click="back">
            <span class="settings-return">返回</span>
            <span>选择本命马娘</span>
          </button>
          <button v-if="account.user.oshi" type="button" class="settings-link-btn" :disabled="saving" @click="selectOshi(null)">清除</button>
        </div>
        <p v-if="error" class="account-inline-error" role="alert">{{ error }}</p>
        <character-picker :rows="oshiCharacters" :disabled="saving" :selected="account.user.oshi?.id" @pick="selectOshi"/>
      </template>

      <!-- Sub-panel: Password Update (Clean Clerk/Linear Style) -->
      <template v-else-if="sub === 'password'">
        <div class="settings-sub-head">
          <button type="button" class="settings-back-btn" @click="back">
            <span class="settings-return">返回</span>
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
