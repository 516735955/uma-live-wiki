import { account, accountRequest, closeEditorial, editorialState } from '/uma_tools/frontend/account-state.js';

const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' });

// 1:1 DOM selectors matching the real rendered fields on all 9 atomic detail pages.
const directSelectors = {
  character: [
    ['name_zh', '.character-entity-detail h1'],
    ['profile', '#cDetailBlock .character-description, #cDetailBlock .uma-description'],
  ],
  voice: [
    ['name_zh', '.voice-entity-detail h1'],
    ['name_ja', '.voice-entity-detail .entity-reading'],
  ],
  song: [
    ['title_zh', '.song-entity-detail h1'],
  ],
  album: [
    ['name_zh', '.album-entity-detail h1'],
    ['type', '.album-entity-detail .entity-kind'],
  ],
  event: [
    ['title_zh', '.event-entity-detail h1'],
    ['title', '.event-entity-detail .entity-reading'],
    ['kind', '.event-entity-detail .entity-kind'],
    ['note', '.event-entity-detail .entity-overview > p'],
    ['status_note', '.event-entity-detail .event-status-note'],
  ],
  anime: [
    ['title_zh', '.anime-entity-detail h1'],
    ['title', '.anime-entity-detail .entity-reading'],
    ['format', '.anime-entity-detail .entity-kind'],
    ['synopsis', '.anime-entity-detail .anime-summary'],
  ],
  venue: [
    ['name_zh', '.venue-entity-detail h1'],
    ['name', '.venue-entity-detail .entity-reading'],
    ['description', '.venue-entity-detail .venue-introduction p:first-child'],
  ],
  news: [
    ['title_zh', '.news-detail .news-detail-title'],
  ],
};

// Fact-list <dt> label -> API key bindings (binds the sibling <dd> right in place).
const factBindings = {
  character: {
    container: '.character-entity-detail .profile-facts',
    map: { '生日': 'birthday', '身高': 'height', '体重': 'weight', '三围': 'three_sizes' },
  },
  voice: {
    container: '.voice-entity-detail .profile-facts',
    map: { '中文名': 'name_zh', '日文名': 'name_ja', '假名': 'kana', '生日': 'birthday', '出身地': 'birthplace', '事务所': 'agency' },
  },
  album: {
    container: '.album-entity-detail .entity-meta',
    map: { '发行日期': 'release_date', '商品编号': 'catalog_no', '发行公司': 'company' },
  },
  event: {
    container: '.event-entity-detail dl',
    map: { '形式': 'mode', '地点': 'venue' },
  },
  anime: {
    container: '.anime-entity-detail .entity-meta',
    map: { '片长': 'duration' },
  },
  venue: {
    container: '.venue-entity-detail dl',
    map: {
      '所在地': 'prefecture', '类型': 'type', '英文名': 'name_en', '别名': 'aliases',
      '名称沿革': 'name_history', '容量': 'capacity', '影厅数': 'screen_count',
      '地址': 'address', '交通': 'access', '停车': 'parking', '电话': 'phone',
    },
  },
};

const racingSelectors = [
  ['name_zh', '.racing-detail h1'],
  ['name_ja', '.racing-detail .entity-reading [lang="ja"]'],
  ['name_en', '.racing-detail .entity-reading [lang="en"]'],
  ['description', '.racing-detail .racing-editorial-chapters .horse-paragraph, .racing-detail .entity-section > .horse-paragraph:first-of-type'],
];
const racingFactBindings = {
  container: '.racing-detail dl:is(.entity-meta, .profile-facts)',
  map: {
    '生日': 'birthdate', '出生年份': 'birth_year', '毛色': 'coat', '产地': 'country', '去世': 'death',
    '父亲': 'sire', '母亲': 'dam', '外祖父': 'damsire', '马主': 'owner', '生产者': 'breeder',
    '牧场': 'farm', '调教师': 'trainer', '厩舍／训练基地': 'stable', '生涯成绩': 'record',
    '总赏金': 'earnings', 'JRA 登记注销': 'registration',
    '国家／地区': 'country', '国家': 'country', '国籍': 'country', '地区': 'region',
    '所在地': 'region', '活动地区': 'region', '状态': 'status', '经营状态': 'status',
    '历史状态': 'status', '场地状态': 'status',
  },
};
const isRacing = kind => kind === 'horse' || kind.startsWith('racing_');

let boundNodes = [];

function unbindInlineNodes(restoreOriginal = false) {
  for (const item of boundNodes) {
    item.el.removeEventListener('input', item.onInput);
    item.el.removeEventListener('keydown', item.onKeydown);
    item.el.removeAttribute('contenteditable');
    item.el.removeAttribute('data-editorial-field');
    item.el.classList.remove('editorial-inline-target', 'is-dirty');
    if (restoreOriginal && item.el.isConnected) {
      item.el.textContent = item.originalText;
    }
  }
  boundNodes = [];
  document.body.classList.remove('editorial-editing-active');
}

function attachEditableNode(el, field) {
  if (!el || boundNodes.some(b => b.el === el)) return;
  const originalText = el.textContent || '';
  const onInput = () => {
    const value = field.multiline
      ? (el.innerText || '').replace(/\r\n/g, '\n').trim()
      : (el.textContent || '').replace(/\s+/g, ' ').trim();
    editorialState.draft[field.key] = value;
    const baseVal = Object.hasOwn(editorialState.overrides, field.key)
      ? editorialState.overrides[field.key]
      : (editorialState.base[field.key] ?? '');
    el.classList.toggle('is-dirty', value !== baseVal);
  };
  const onKeydown = (event) => {
    if (!field.multiline && event.key === 'Enter') {
      event.preventDefault();
      el.blur();
    }
  };
  el.setAttribute('contenteditable', 'plaintext-only');
  if (el.contentEditable !== 'plaintext-only') el.setAttribute('contenteditable', 'true');
  el.setAttribute('data-editorial-field', field.key);
  el.classList.add('editorial-inline-target');
  el.addEventListener('input', onInput);
  el.addEventListener('keydown', onKeydown);
  boundNodes.push({ key: field.key, el, originalText, onInput, onKeydown });
}

function bindInlineNodes(kind, fields) {
  unbindInlineNodes(false);
  const fieldMap = new Map(fields.map(f => [f.key, f]));

  for (const [key, selector] of (isRacing(kind) ? racingSelectors : directSelectors[kind]) || []) {
    const field = fieldMap.get(key);
    if (!field) continue;
    const el = document.querySelector('.container ' + selector);
    if (!el) continue;
    if (key === 'description' && el.textContent.trim() !== (editorialState.draft[key] || '').trim()) continue;
    if (el.children.length > 0 && !field.multiline) continue;
    attachEditableNode(el, field);
  }

  if (kind === 'horse') {
    for (const chapter of document.querySelectorAll('.racing-detail .racing-chapter-row')) {
      const heading = chapter.querySelector('.racing-chapter-heading')?.textContent.trim();
      const field = fields.find(row => row.multiline && row.label === heading);
      const paragraphs = chapter.querySelectorAll('.horse-paragraph');
      // Longer chapters use the drawer so saving one paragraph preserves the others.
      if (field && paragraphs.length === 1 && paragraphs[0].textContent.trim() === editorialState.draft[field.key]) {
        attachEditableNode(paragraphs[0], field);
      }
    }
  }

  const factSpec = isRacing(kind) ? racingFactBindings : factBindings[kind];
  if (factSpec) {
    document.querySelectorAll('.container ' + factSpec.container + ' dt').forEach(dt => {
      const label = (dt.textContent || '').trim();
      const key = factSpec.map[label];
      const field = key && fieldMap.get(key);
      const dd = dt.nextElementSibling;
      if (!field || !dd || dd.tagName !== 'DD') return;
      if (dd.querySelector('a, button, img')) return;
      attachEditableNode(dd, field);
    });
  }

  document.body.classList.add('editorial-editing-active');
}

let editorRevision = 0;
const editorActive = ticket => ticket === editorRevision && editorialState.open && editorialState.path === location.pathname;

export async function openEditorial(kind, entity, title, submission = null) {
  if (!account.user?.maintainer || !kind || !entity) return;
  const ticket = ++editorRevision;
  unbindInlineNodes(true);
  Object.assign(editorialState, { fields: [], history: [], base: {}, overrides: {}, draft: {}, saving: false });
  editorialState.open = true;
  editorialState.kind = kind;
  editorialState.entity = String(entity);
  editorialState.title = title || String(entity);
  editorialState.path = location.pathname;
  editorialState.submission = submission;
  editorialState.resolveOnSave = Boolean(submission);
  editorialState.resolveReply = '';
  editorialState.loading = true;
  editorialState.error = '';
  editorialState.message = '';
  editorialState.drawer = '';
  try {
    const params = new URLSearchParams({ kind, entity: String(entity) });
    const data = await accountRequest('/editorial?' + params);
    if (!editorActive(ticket) || editorialState.kind !== kind || editorialState.entity !== String(entity) ||
        editorialState.path !== location.pathname) return;
    editorialState.fields = data.allowedFields || [];
    editorialState.base = data.base || {};
    editorialState.overrides = data.overrides || {};
    editorialState.history = data.history || [];
    const draft = {};
    for (const field of editorialState.fields) {
      draft[field.key] = Object.hasOwn(editorialState.overrides, field.key)
        ? editorialState.overrides[field.key]
        : (editorialState.base[field.key] ?? '');
    }
    editorialState.draft = draft;
    await Vue.nextTick();
    if (editorActive(ticket)) bindInlineNodes(kind, editorialState.fields);
  } catch (failure) {
    if (editorActive(ticket)) editorialState.error = failure.message;
  } finally {
    if (editorActive(ticket)) editorialState.loading = false;
  }
}

export function registerEditorialDock(app) {
  app.component('editorial-dock', {
    setup() {
      const root = Vue.getCurrentInstance().proxy.$root;

      // Auto-close editorial session immediately whenever the user navigates away or switches entity.
      Vue.watch(
        () => [
          root.home,
          root.activeTab,
          root.charDetail?.id,
          root.voiceDetail?.id,
          root.songDetail?.id,
          root.albumDetail?.data?.id,
          root.eventDetail?.id,
          root.animeDetail?.id,
          root.horseDetail?.id,
          root.racingContent?.id,
          root.venueDetail?.id,
          root.newsDetail?.announce_id,
        ],
        () => {
          if (editorialState.open && location.pathname !== editorialState.path) {
            unbindInlineNodes(false);
            closeEditorial();
          }
        },
      );
      Vue.watch(() => [root.racingTab, root.racingRole], () => {
        if (editorialState.open && !editorialState.loading && isRacing(editorialState.kind)) {
          bindInlineNodes(editorialState.kind, editorialState.fields);
        }
      }, { flush: 'post' });

      const dirtyKeys = Vue.computed(() => {
        const changed = [];
        for (const field of editorialState.fields) {
          const current = Object.hasOwn(editorialState.overrides, field.key)
            ? editorialState.overrides[field.key]
            : (editorialState.base[field.key] ?? '');
          if ((editorialState.draft[field.key] ?? '') !== current) changed.push(field.key);
        }
        return changed;
      });

      const fieldLabel = (key) => editorialState.fields.find(f => f.key === key)?.label || key;

      function syncFieldToDom(key, value) {
        const node = boundNodes.find(item => item.key === key);
        if (node && node.el.isConnected && node.el !== document.activeElement) {
          node.el.textContent = value;
          const current = Object.hasOwn(editorialState.overrides, key)
            ? editorialState.overrides[key]
            : (editorialState.base[key] ?? '');
          node.el.classList.toggle('is-dirty', value !== current);
        }
      }

      function onFieldInput(key, value) {
        editorialState.draft[key] = value;
        syncFieldToDom(key, value);
      }

      function cancel() {
        unbindInlineNodes(true);
        closeEditorial();
      }

      function toggleDrawer(name) {
        editorialState.drawer = editorialState.drawer === name ? '' : name;
      }

      async function save() {
        if (editorialState.saving || !dirtyKeys.value.length) return;
        const ticket = editorRevision;
        editorialState.saving = true;
        editorialState.error = '';
        editorialState.message = '';
        try {
          const patch = {};
          for (const key of dirtyKeys.value) {
            const nextVal = editorialState.draft[key] ?? '';
            const baseVal = editorialState.base[key] ?? '';
            patch[key] = nextVal === baseVal ? null : nextVal;
          }
          const payload = { kind: editorialState.kind, entity: editorialState.entity, patch };
          if (editorialState.submission && editorialState.resolveOnSave) {
            payload.resolveSubmissionId = editorialState.submission.id;
            if (editorialState.resolveReply) payload.resolveReply = editorialState.resolveReply;
          }
          const result = await accountRequest('/editorial', { method: 'PUT', body: payload });
          if (!editorActive(ticket)) return;
          editorialState.overrides = result.overrides || {};
          editorialState.history = result.history || [];
          unbindInlineNodes(false);
          editorialState.message = '已保存';
          closeEditorial();
          window.location.reload();
        } catch (failure) {
          if (editorActive(ticket)) editorialState.error = failure.message;
        } finally {
          if (ticket === editorRevision) editorialState.saving = false;
        }
      }

      async function revert(auditId) {
        if (editorialState.saving) return;
        const ticket = editorRevision;
        editorialState.saving = true;
        editorialState.error = '';
        editorialState.message = '';
        try {
          const result = await accountRequest('/editorial/revert', {
            method: 'POST',
            body: { auditId },
          });
          if (!editorActive(ticket)) return;
          editorialState.overrides = result.overrides || {};
          editorialState.history = result.history || [];
          unbindInlineNodes(false);
          editorialState.message = '已回滚';
          closeEditorial();
          window.location.reload();
        } catch (failure) {
          if (editorActive(ticket)) editorialState.error = failure.message;
        } finally {
          if (ticket === editorRevision) editorialState.saving = false;
        }
      }

      Vue.watch(() => editorialState.open, (isOpen) => {
        if (!isOpen) unbindInlineNodes(false);
      });
      Vue.onUnmounted(() => unbindInlineNodes(false));

      return {
        editorialState, dirtyKeys, fieldLabel, onFieldInput, toggleDrawer, save, revert, cancel,
        formatDate: value => dateTime.format(new Date(value * 1000)),
      };
    },
    template: `
      <div v-if="editorialState.open" class="editorial-dock-wrap" role="region" aria-label="行内编辑">
        <div v-if="editorialState.drawer" class="editorial-drawer">
          <div class="editorial-drawer-head">
            <h3>{{ editorialState.drawer === 'history' ? '修订历史' : '字段面板' }}</h3>
            <button type="button" class="account-modal-close" aria-label="收起面板" @click="editorialState.drawer=''">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5"/></svg>
            </button>
          </div>
          <div class="editorial-drawer-body">
            <template v-if="editorialState.drawer === 'fields'">
              <div class="editorial-fields-grid">
                <label v-for="field in editorialState.fields" :key="field.key" class="account-field" :class="{'is-wide': field.multiline}">
                  <span class="account-label">
                    {{ field.label }}
                    <span v-if="editorialState.overrides && Object.prototype.hasOwnProperty.call(editorialState.overrides, field.key)" class="editorial-overridden-tag">已修订</span>
                  </span>
                  <textarea v-if="field.multiline" class="account-textarea" :maxlength="field.maxLength" :value="editorialState.draft[field.key] || ''" @input="onFieldInput(field.key, $event.target.value)"></textarea>
                  <input v-else class="account-input" type="text" :maxlength="field.maxLength" :value="editorialState.draft[field.key] || ''" @input="onFieldInput(field.key, $event.target.value)">
                </label>
              </div>
            </template>
            <template v-else-if="editorialState.drawer === 'history'">
              <p v-if="!editorialState.history.length" class="account-muted">暂无修订历史</p>
              <ul v-else class="editorial-history-list">
                <li v-for="item in editorialState.history" :key="item.id" class="editorial-history-item">
                  <div class="editorial-history-top">
                    <span class="account-type">{{ fieldLabel(item.field) }}</span>
                    <span class="account-meta-date">{{ item.editor_email }}</span>
                    <time class="account-meta-date">{{ formatDate(item.created) }}</time>
                    <button type="button" class="settings-action-btn" :disabled="editorialState.saving" @click="revert(item.id)">回滚</button>
                  </div>
                  <div class="editorial-diff">
                    <span class="editorial-diff-old">{{ item.old_value || '（空）' }}</span>
                    <span class="editorial-diff-sep">→</span>
                    <span class="editorial-diff-new">{{ item.new_value || '（清空）' }}</span>
                  </div>
                </li>
              </ul>
            </template>
          </div>
        </div>

        <div v-if="editorialState.submission" class="editorial-sub-bar">
          <span class="editorial-sub-tag">修订 #{{ editorialState.submission.id }}</span>
          <span class="editorial-sub-desc">{{ editorialState.submission.description }}</span>
          <label class="editorial-sub-check">
            <input type="checkbox" v-model="editorialState.resolveOnSave">
            <span>保存并采纳</span>
          </label>
        </div>

        <div class="editorial-bar">
          <div class="editorial-bar-info">
            <span class="editorial-live-dot" aria-hidden="true"></span>
            <span class="editorial-bar-title">{{ editorialState.title }}</span>
            <span v-if="dirtyKeys.length" class="editorial-dirty-badge">{{ dirtyKeys.length }} 处改动</span>
            <span v-if="editorialState.message" class="editorial-bar-msg">{{ editorialState.message }}</span>
            <span v-if="editorialState.error" class="editorial-bar-err" role="alert">{{ editorialState.error }}</span>
          </div>
          <div class="editorial-bar-actions">
            <button type="button" class="settings-action-btn" :class="{active: editorialState.drawer==='fields'}" :disabled="editorialState.loading" @click="toggleDrawer('fields')">字段</button>
            <button type="button" class="settings-action-btn" :class="{active: editorialState.drawer==='history'}" :disabled="editorialState.loading" @click="toggleDrawer('history')">历史 ({{ editorialState.history.length }})</button>
            <button type="button" class="settings-action-btn" :disabled="editorialState.saving" @click="cancel">取消</button>
            <button type="button" class="account-primary editorial-save-btn" :disabled="editorialState.loading || editorialState.saving || !dirtyKeys.length" @click="save">{{ editorialState.saving ? '保存中…' : '保存' }}</button>
          </div>
        </div>
      </div>`,
  });
}
