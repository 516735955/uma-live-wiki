import {
  acceptSession, account, accountItem, accountKinds, accountModal, accountRequest, accountQuestion, askAccount,
  closeAccountModal, editorialState, openAccountModal, refreshAccount, refreshSession,
  setEditMode, subscriptionKinds, submissionStatuses, unreadNotices, updateItem,
} from '/src/web/frontend/account-state.js';
import { openEditorial, registerEditorialDock } from '/src/web/frontend/account-editorial.js';
import { AccountSettingsPanel } from '/src/web/frontend/account-settings-view.js';

const favoriteKinds = new Set(Object.keys(accountKinds));
const subscriptionLabels = {
  ...Object.fromEntries([...subscriptionKinds].map(kind => [kind, accountKinds[kind]])),
  news: '新闻',
};
const panes = [
  ['', '收藏'],
  ['subscriptions', '订阅'],
  ['notifications', '提醒'],
  ['submissions', '修订记录'],
  ['settings', '账号设置'],
];
const placeholders = {
  notifications: '暂无近期提醒',
  submissions: '暂无修订记录',
  review: '暂无待处理订正',
};
const titles = { api: '开放 API', ...Object.fromEntries(panes), review: '订正处理' };
const dateTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' });

export function registerAccountControls(app, routes) {
  registerEditorialDock(app);
  const interestFeedback = Vue.ref('');
  let feedbackTimer;
  function showInterestFeedback(text) {
    clearTimeout(feedbackTimer);
    interestFeedback.value = text;
    feedbackTimer = setTimeout(() => interestFeedback.value='',1900);
  }

  app.component('interest-buttons', {
    props: { kind:String, entity:String, title:String },
    setup(props) {
      const news = Vue.computed(() => props.kind==='news');
      const item = Vue.computed(() => accountItem(props.kind,props.entity));
      const canSubscribe = Vue.computed(() => account.user?.subscriptionsEnabled &&
        (news.value || subscriptionKinds.has(props.kind)));
      const subscribed = Vue.computed(() => news.value ? account.newsSubscribed : !!item.value?.subscribed);
      const busy = Vue.ref(false);
      async function toggle(favorite) {
        if (busy.value || account.loading) return;
        const enabled = favorite ? !item.value?.favorite : !subscribed.value;
        const removingBoth = favorite && !enabled && subscribed.value;
        if (removingBoth && !await askAccount('取消收藏', '也将取消对「'+props.title+'」的订阅。', '取消收藏和订阅')) return;
        const autoFavorite = !favorite && enabled && !news.value && !item.value?.favorite;
        const id = account.user?.id;
        busy.value = true;
        try {
          if (favorite) await updateItem(props.kind, props.entity, props.title, 'favorite', enabled);
          else {
            const kind = news.value ? 'category' : props.kind;
            const entity = news.value ? 'all' : props.entity;
            await accountRequest('/subscriptions',{method:'PUT',body:{kind,entity,enabled}});
            if (id!==account.user?.id) return;
            await refreshAccount();
            if (account.dataError) throw Error(account.dataError);
          }
          if (id!==account.user?.id) return;
          const action = favorite ? '收藏' : news.value ? '订阅全部新闻' : '订阅';
          showInterestFeedback(removingBoth ? '已取消收藏和订阅' : autoFavorite ? '已收藏并订阅' : (enabled ? '已' : '已取消') + action);
        } catch (e) { showInterestFeedback(e.message); }
        finally { busy.value = false; }
      }
      return {account,news,item,subscribed,canSubscribe,busy,toggle};
    },
    template: `
      <div v-if="account.user && (!news || canSubscribe)" class="interest-buttons">
        <button v-if="!news" type="button" class="interest-icon is-favorite" :disabled="busy || account.loading"
          :aria-label="(item?.favorite?'取消收藏':'收藏')+title" :aria-pressed="!!item?.favorite" @click="toggle(true)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.8 2.9 5.9 6.5.95-4.7 4.6 1.1 6.45-5.8-3.05-5.8 3.05 1.1-6.45-4.7-4.6 6.5-.95Z"/></svg>
        </button>
        <button v-if="canSubscribe" type="button" class="interest-icon is-subscription" :disabled="busy || account.loading"
          :aria-label="(subscribed?'取消订阅':'订阅')+(news?'全部新闻':title)" :aria-pressed="subscribed" @click="toggle(false)">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="5.5" cy="18.5" r="2.2" stroke="none" fill="currentColor"/>
            <path d="M4.5 11a8.5 8.5 0 0 1 8.5 8.5M4.5 4a15.5 15.5 0 0 1 15.5 15.5"/>
          </svg>
        </button>
      </div>`,
  });

  app.component('account-collection', {
    props: { items: Array, subscriptions: Boolean },
    emits: ['navigate'],
    setup(props) {
      const kindFilter = Vue.ref('');
      const query = Vue.ref('');
      const labels = props.subscriptions ? subscriptionLabels : accountKinds;
      const name = props.subscriptions ? '订阅' : '收藏';
      const searchable = Vue.computed(() => props.subscriptions && props.items.length > 6);
      const matching = Vue.computed(() => {
        const text = searchable.value && query.value.trim().toLowerCase();
        return text ? props.items.filter(row => [row.title,row.subtitle].some(s => s?.toLowerCase().includes(text))) : props.items;
      });
      const counts = Vue.computed(() => {
        const result = { '': matching.value.length };
        for (const kind of Object.keys(labels)) result[kind] = 0;
        for (const row of matching.value) result[row.kind]++;
        return result;
      });
      const rows = Vue.computed(() => matching.value.filter(row => !kindFilter.value || row.kind === kindFilter.value));
      Vue.watch(searchable, enabled => { if (!enabled) query.value = ''; });
      return { account, name, labels, kindFilter, counts, rows, searchable, query };
    },
    template: `
      <div class="account-filter-pills account-favorite-types" role="group" :aria-label="'按类型筛选'+name">
        <button type="button" class="account-pill-chip" :class="{active: !kindFilter}" :aria-pressed="!kindFilter" @click="kindFilter=''">全部<span>{{ counts[''] }}</span></button>
        <button v-for="(label,kind) in labels" :key="kind" type="button" class="account-pill-chip"
          :class="{active:kindFilter===kind}" :aria-pressed="kindFilter===kind" @click="kindFilter=kind">{{ label }}<span>{{ counts[kind] }}</span></button>
      </div>
      <div v-if="searchable" class="sub-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input v-model="query" type="text" inputmode="search" placeholder="搜索订阅" aria-label="搜索订阅">
      </div>
      <p v-if="!rows.length && account.loading" class="account-muted" role="status">加载中…</p>
      <div v-else-if="!rows.length && !account.dataError" class="account-empty-state">
        <p>{{ query.trim() ? '没有匹配的订阅' : '暂无'+(labels[kindFilter] || '')+name }}</p>
      </div>
      <ul v-else-if="rows.length" class="account-fav-grid">
        <li v-for="row in rows" :key="row.kind+':'+row.entity" class="account-fav-card"
          @contextmenu="row.kind==='song' && $root.music.favoriteMenu($event,row.entity)">
          <a class="account-fav-main" :href="row.href || undefined" @click="row.href && $emit('navigate',$event,row.href)">
            <span class="account-fav-thumb" :class="'is-' + row.kind">
              <img v-if="row.image" :src="row.image" :alt="row.title" loading="lazy" decoding="async">
              <svg v-else-if="row.kind==='news'" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5zM9 8h6M9 12h6M9 16h3"/></svg>
              <span v-else class="account-fav-fallback">{{ row.title.slice(0, 1) }}</span>
            </span>
            <span class="account-fav-copy">
              <span class="account-fav-title">{{ row.title }}</span>
              <span class="account-fav-meta">
                <span class="account-type" :class="'kind-' + row.kind">{{ labels[row.kind] }}</span>
                <span v-if="row.subtitle" class="account-fav-sub">{{ row.subtitle }}</span>
              </span>
            </span>
          </a>
          <button type="button" class="music-more" v-if="row.kind==='song'" aria-label="歌曲操作" @click="$root.music.favoriteMenu($event,row.entity)"><music-icon name="more"/></button>
          <interest-buttons :kind="row.kind" :entity="row.entity" :title="row.title"></interest-buttons>
          <slot name="extra" :row="row"></slot>
        </li>
      </ul>`,
  });

  app.component('account-nav', {
    props: { routeReady: Boolean },
    setup() {
      function open(event) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openAccountModal(account.user ? '' : 'login');
      }
      return { account, unreadNotices, open, accountModal, href: routes.account() };
    },
    template: `
      <div class="account-nav" :class="{active: accountModal.open || $root.activeTab==='account'}">
        <a class="account-nav-pill" :href="href" role="button" aria-haspopup="dialog" :aria-expanded="accountModal.open" @click="open">
          <img v-if="account.user?.avatar" class="account-nav-avatar" :src="account.user.avatar" alt="" :style="account.user.oshi?.color ? { boxShadow: '0 0 0 1.5px ' + account.user.oshi.color } : null">
          <svg v-else class="account-nav-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/></svg>
          <span>{{ account.user ? '我的' : '登录' }}</span>
          <span v-if="account.user && unreadNotices" class="account-unread-dot" :aria-label="unreadNotices+' 条未读提醒'"></span>
        </a>
      </div>`,
  });

  app.component('account-actions', {
    props: { kind: String, entity: String, title: String, editOnly: Boolean },
    setup(props) {
      const root = Vue.getCurrentInstance().proxy.$root;
      const canFavorite = Vue.computed(() => !props.editOnly && favoriteKinds.has(props.kind));
      const canEdit = Vue.computed(() => Boolean(account.user?.maintainer && account.editMode));
      function startEdit() {
        void openEditorial(props.kind, props.entity, props.title);
      }

      // Auto-launch the inline editor when navigation came from the review queue.
      function checkPendingEdit() {
        const pending = editorialState.pendingTarget;
        if (!pending || !account.user?.maintainer) return;
        const isRacingTarget = root.racingAccountKind === props.kind && root.racingTargetId === pending.entity;
        if (pending.kind === props.kind && (String(pending.entity) === String(props.entity) || isRacingTarget)) {
          editorialState.pendingTarget = null;
          setEditMode(true);
          void openEditorial(props.kind, props.entity, props.title, pending.submission || null);
        }
      }
      Vue.onMounted(checkPendingEdit);
      Vue.watch(() => [props.kind, props.entity], checkPendingEdit);
      return { account, canFavorite, canEdit, startEdit };
    },
    template: `
      <div v-if="entity && account.user && (canFavorite || (kind==='news' && account.user.subscriptionsEnabled) || canEdit)" class="account-actions">
        <interest-buttons v-if="canFavorite || kind==='news'" :kind="kind" :entity="entity" :title="title"></interest-buttons>
        <button v-if="canEdit" class="account-button account-edit-trigger" type="button" title="编辑" aria-label="编辑" @click="startEdit">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M13.6 3.4a2.1 2.1 0 0 1 3 3L7.5 15.5l-4 1 1-4 9.1-9.1z"/></svg>
          <span>编辑</span>
        </button>
      </div>`,
  });

  app.component('account-modal', {
    components: { AccountSettingsPanel, SubscriptionPanel:Vue.defineAsyncComponent(() =>
      import('/src/web/frontend/subscription-panel.js').then(module => module.SubscriptionPanel)) },
    setup() {
      const root = Vue.getCurrentInstance().proxy.$root;
      const authMode = Vue.ref('password');
      const email = Vue.ref('');
      const password = Vue.ref('');
      const showPassword = Vue.ref(false);
      const code = Vue.ref('');
      const registerPassword = Vue.ref('');
      const codeInput = Vue.ref(null);
      const codeSent = Vue.ref(false);
      const queueStatus = Vue.ref('received');
      const queueCounts = Vue.ref({ all: 0, received: 0, checking: 0, needs_info: 0, accepted: 0, closed: 0 });
      const rows = Vue.ref([]);
      const cursor = Vue.ref(null);
      const edit = Vue.ref(null);
      const error = Vue.ref('');
      const message = Vue.ref('');
      const busy = Vue.ref(false);
      const turnstileToken = Vue.ref('');
      const turnstileMount = Vue.ref(null);
      let turnstileWidgetId = null;
      let requestRevision = 0;

      const tabs = Vue.computed(() => {
        const visible = panes.filter(([id]) => id !== 'subscriptions' || (account.user?.subscriptionsEnabled && !accountModal.battle));
        return account.user?.maintainer ? [...visible, ['review', '订正处理']] : visible;
      });
      const pane = Vue.computed(() => {
        if (accountModal.pane === 'api') return 'api';
        if (!account.user) return 'login';
        return tabs.value.some(([id]) => id === accountModal.pane) ? accountModal.pane : '';
      });
      const favorites = Vue.computed(() => (account.user ? account.items : []).filter(row => row.favorite && favoriteKinds.has(row.kind)));
      const subscriptions = Vue.computed(() => {
        if (!account.user?.subscriptionsEnabled) return [];
        const rows = favorites.value.filter(row => row.subscribed && subscriptionKinds.has(row.kind));
        if (account.newsSubscribed) rows.push({ kind:'news', entity:'all', title:'全部新闻', href:routes.news() });
        return rows;
      });
      const paneError = Vue.computed(() => ['submissions', 'review'].includes(pane.value) ? '' : account.dataError);
      Vue.onMounted(() => {
        const url = new URL(location.href);
        const topic = url.searchParams.get('subscriptions');
        if (!topic) return;
        url.searchParams.delete('subscriptions');
        history.replaceState(history.state, '', url);
        function showPanel() {
          if (topic === 'api' || topic === 'all') openAccountModal('api');
          else if (account.user?.subscriptionsEnabled) openAccountModal('subscriptions');
          else openAccountModal('settings');
        }
        if (account.ready) showPanel();
        else Vue.watch(() => account.ready, showPanel, { once:true });
      });
      const accountLoading = Vue.computed(() => account.loading && !['submissions', 'review', 'settings'].includes(pane.value));

      async function mountTurnstile() {
        if (!account.turnstileSiteKey || account.user || !accountModal.open) return;
        await Vue.nextTick();
        if (!turnstileMount.value) return;
        if (!window.turnstile && !document.querySelector('script[data-uma-turnstile]')) {
          const script = document.createElement('script');
          script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
          script.async = true;
          script.defer = true;
          script.dataset.umaTurnstile = '1';
          script.onload = () => void mountTurnstile();
          document.head.appendChild(script);
          return;
        }
        if (window.turnstile && turnstileWidgetId === null) {
          turnstileWidgetId = window.turnstile.render(turnstileMount.value, {
            sitekey: account.turnstileSiteKey,
            theme: document.body.classList.contains('ui-theme-dark') ? 'dark' : 'light',
            callback: token => { turnstileToken.value = token; },
            'expired-callback': () => { turnstileToken.value = ''; },
          });
        }
      }

      function resetTurnstile() {
        turnstileToken.value = '';
        if (window.turnstile && turnstileWidgetId !== null) {
          try { window.turnstile.reset(turnstileWidgetId); } catch {}
        }
      }

      async function run(action) {
        if (busy.value) return;
        busy.value = true;
        error.value = '';
        message.value = '';
        try { await action(); }
        catch (failure) {
          if (failure.name !== 'AbortError' && accountModal.open) error.value = failure.message;
        }
        finally { busy.value = false; }
      }

      async function loadRows(append = false) {
        const ticket = ++requestRevision;
        if (!accountModal.open || !account.user || !['submissions', 'review'].includes(pane.value)) return;
        if (pane.value === 'review' && !account.user.maintainer) return;
        const params = new URLSearchParams({ status: queueStatus.value });
        if (append && cursor.value) params.set('before', cursor.value);
        const result = await accountRequest(pane.value === 'submissions' ? '/submissions' : '/review?' + params);
        if (ticket === requestRevision && accountModal.open) {
          rows.value = append ? [...rows.value, ...result.items] : result.items;
          cursor.value = result.next || null;
          if (result.counts) queueCounts.value = result.counts;
        }
      }

      function reloadRows() {
        const request = loadRows();
        const ticket = requestRevision;
        void request.catch(failure => {
          if (ticket === requestRevision && accountModal.open) error.value = failure.message;
        });
      }

      function onKeydown(event) {
        if (event.key !== 'Escape' || !accountModal.open) return;
        if (accountQuestion.value) return accountQuestion.value.answer(false);
        const overlay = document.querySelector('.sub-panel .sub-overlay');
        if (overlay) return overlay.click();
        closeAccountModal();
      }

      Vue.watch(() => accountModal.open, (isOpen) => {
        document.body.classList.toggle('account-modal-open', isOpen);
        if (isOpen) {
          error.value = '';
          message.value = '';
          if (account.user && ['submissions', 'review'].includes(pane.value)) reloadRows();
          if (!account.user) void mountTurnstile();
          window.addEventListener('keydown', onKeydown);
        } else {
          requestRevision++;
          password.value = registerPassword.value = code.value = '';
          showPassword.value = codeSent.value = false;
          turnstileWidgetId = null;
          turnstileToken.value = '';
          window.removeEventListener('keydown', onKeydown);
        }
      });

      Vue.watch([() => account.user?.email, pane], () => {
        requestRevision += 1;
        rows.value = [];
        edit.value = null;
        error.value = '';
        message.value = '';
        if (pane.value !== 'subscriptions') accountModal.settingsSub = '';
        if (accountModal.open && pane.value === 'login') void mountTurnstile();
        if (accountModal.open && account.user && ['submissions', 'review'].includes(pane.value)) {
          reloadRows();
        }
      });

      Vue.onUnmounted(() => {
        document.body.classList.remove('account-modal-open');
        window.removeEventListener('keydown', onKeydown);
      });

      function setPane(nextPane) {
        accountModal.pane = nextPane;
        accountModal.settingsSub = '';
      }

      function switchAuthMode(mode) {
        authMode.value = mode;
        error.value = '';
        message.value = '';
      }

      const extraSecurity = () => turnstileToken.value ? { turnstileToken: turnstileToken.value } : {};

      const loginWithPassword = () => run(async () => {
        try {
          const result = await accountRequest('/login-password', {
            method: 'POST',
            body: { email: email.value, password: password.value, ...extraSecurity() },
          });
          acceptSession(result.user);
          password.value = '';
          closeAccountModal();
        } finally { resetTurnstile(); }
      });

      const sendCode = () => run(async () => {
        try {
          await accountRequest('/send-code', {
            method: 'POST',
            body: { email: email.value, ...extraSecurity() },
          });
          codeSent.value = true;
          code.value = '';
          message.value = '验证码已发送';
          await Vue.nextTick();
          codeInput.value?.focus();
        } finally { resetTurnstile(); }
      });

      const verify = () => run(async () => {
        try {
          const payload = { email: email.value, code: code.value, ...extraSecurity() };
          if (registerPassword.value) payload.password = registerPassword.value;
          const result = await accountRequest('/verify', { method: 'POST', body: payload });
          acceptSession(result.user);
          codeSent.value = false;
          code.value = '';
          registerPassword.value = '';
          closeAccountModal();
        } finally { resetTurnstile(); }
      });

      const logout = () => run(async () => {
        await accountRequest('/logout', { method: 'POST', body: {} });
        acceptSession(null);
        closeAccountModal();
      });

      const markRead = (item) => run(async () => {
        await accountRequest('/notifications/read', { method: 'POST', body: item ? { id: item.id, version: item.version } : { all: true } });
        await refreshAccount();
      });

      function beginEdit(row) {
        edit.value = { id: row.id, key: crypto.randomUUID(), description: '', source: '', status: row.status, reply: row.reply };
        error.value = '';
      }

      const saveEdit = () => run(async () => {
        const { id, key, description, source, status, reply } = edit.value;
        if (pane.value === 'review') await accountRequest('/review/' + id, { method: 'PUT', body: { status, reply } });
        else await accountRequest('/submissions/' + id + '/evidence', { method: 'POST', body: { key, description, source } });
        edit.value = null;
        await loadRows();
        message.value = pane.value === 'review' ? '已保存' : '已提交';
      });

      function goEditTarget(row) {
        if (!row.target) return;
        setEditMode(true);
        editorialState.pendingTarget = {
          kind: row.target.kind,
          entity: row.target.entity,
          submission: { id: row.id, description: row.description, entry: row.entry || '' },
        };
        closeAccountModal();
        const targetPath = row.page;
        if (location.pathname + location.search === targetPath) {
          editorialState.pendingTarget = null;
          void openEditorial(row.target.kind, row.target.entity, row.entry || row.target.entity, {
            id: row.id, description: row.description, entry: row.entry || '',
          });
        } else {
          root.navNavigate(targetPath);
        }
      }

      function changeQueue(value) {
        queueStatus.value = value;
        rows.value = [];
        cursor.value = null;
        return run(() => loadRows());
      }
      function retry() {
        if (account.sessionError) return run(refreshSession);
        return run(['submissions', 'review'].includes(pane.value) ? () => loadRows() : refreshAccount);
      }
      function go(event, path) {
        root.internalLink(event, () => {
          closeAccountModal();
          root.navNavigate(path);
        });
      }
      const statusText = status => ({ news:'订阅新闻', calendar:'订阅日程', cancelled: '已取消', partially_cancelled: '部分取消', postponed: '已延期' })[status] || '';

      return {
        interestFeedback, accountQuestion, account, accountModal, closeAccountModal, routes, pane, authMode, switchAuthMode, setPane,
        titles, placeholders, tabs, favorites, subscriptions, paneError, accountLoading,
        unreadNotices, statusText, submissionStatuses, go, goEditTarget,
        email, password, showPassword, code, registerPassword, codeInput, codeSent, turnstileMount,
        busy, error, message, rows, edit, cursor, queueStatus, queueCounts,
        loginWithPassword, sendCode, verify, logout, markRead, beginEdit, saveEdit, changeQueue, retry,
        nextPage: () => run(() => loadRows(true)),
        formatDate: value => dateTime.format(new Date(value * 1000)),
        editEmail: () => { codeSent.value = false; code.value = ''; error.value = ''; message.value = ''; },
      };
    },
    template: `
      <teleport to="body">
        <div v-if="interestFeedback" class="interest-feedback" role="status">{{interestFeedback}}</div>
        <div v-if="accountQuestion" class="account-modal-backdrop account-question" @click.self="accountQuestion.answer(false)"
          @keydown.esc.stop.prevent="accountQuestion.answer(false)">
          <div role="alertdialog" aria-modal="true" :aria-label="accountQuestion.title" class="account-modal-dialog">
            <strong>{{accountQuestion.title}}</strong>
            <p>{{accountQuestion.description}}</p>
            <div>
              <button class="settings-action-btn" @click="accountQuestion.answer(false)" @keydown.tab.prevent="$event.target.nextElementSibling.focus()">返回</button>
              <button class="settings-action-btn is-accent" @click="accountQuestion.answer(true)" @keydown.tab.prevent="$event.target.previousElementSibling.focus()">{{accountQuestion.action}}</button>
            </div>
          </div>
        </div>
      </teleport>
      <div v-if="accountModal.open" class="account-modal-backdrop" role="presentation" @click.self="closeAccountModal">
        <!-- Fixed-size Auth Modal -->
        <div v-if="pane==='login'" class="account-modal-dialog is-auth" role="dialog" aria-modal="true" aria-label="登录">
          <div class="account-sheet-handle" aria-hidden="true"><span></span></div>
          <header class="auth-head">
            <div class="auth-title-row">
              <h2>登录</h2>
              <button type="button" class="account-modal-close" aria-label="关闭窗口" @click="closeAccountModal">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5"/></svg>
              </button>
            </div>
            <div v-if="account.emailLogin" class="account-auth-switch" role="tablist" aria-label="登录方式">
              <button type="button" role="tab" :aria-selected="authMode==='password'" :class="{active:authMode==='password'}" @click="switchAuthMode('password')">密码登录</button>
              <button type="button" role="tab" :aria-selected="authMode==='code'" :class="{active:authMode==='code'}" @click="switchAuthMode('code')">验证码登录</button>
            </div>
          </header>

          <div class="auth-body" :aria-busy="busy">
            <p v-if="!account.ready" class="account-muted" role="status">正在连接…</p>
            <p v-else-if="!account.enabled && !account.sessionError" class="account-muted">账号服务暂未开放</p>
            <template v-else>
              <form v-if="authMode==='password' || !account.emailLogin" class="account-form" @submit.prevent="loginWithPassword">
                <div class="account-field">
                  <label class="account-label" for="modal-login-email">邮箱</label>
                  <input id="modal-login-email" class="account-input" v-model.trim="email" type="email" placeholder="name@example.com" autocomplete="email" required maxlength="254">
                </div>
                <div class="account-field">
                  <label class="account-label" for="modal-login-password">密码</label>
                  <div class="account-input-wrap">
                    <input id="modal-login-password" class="account-input" v-model="password" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" required maxlength="128">
                    <button type="button" class="account-eye-btn" :aria-label="showPassword ? '隐藏密码' : '显示密码'" @click="showPassword = !showPassword">
                      <svg v-if="showPassword" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3l14 14M8.5 8.5a2.2 2.2 0 0 0 3 3M5.3 6.2C3.7 7.3 2.6 8.8 2.2 10c1.3 3.2 4.3 5.2 7.8 5.2 1.4 0 2.7-.3 3.9-.9M8.3 4.9c.6-.1 1.1-.1 1.7-.1 3.5 0 6.5 2 7.8 5.2-.4 1-.9 1.9-1.7 2.7"/></svg>
                      <svg v-else viewBox="0 0 20 20" aria-hidden="true"><path d="M2.2 10C3.5 6.8 6.5 4.8 10 4.8s6.5 2 7.8 5.2c-1.3 3.2-4.3 5.2-7.8 5.2S3.5 13.2 2.2 10z"/><circle cx="10" cy="10" r="2.3"/></svg>
                    </button>
                  </div>
                </div>
                <div v-if="account.turnstileSiteKey" ref="turnstileMount" class="account-turnstile"></div>
                <button class="account-primary account-primary-full" type="submit" :disabled="busy">{{ busy ? '登录中…' : '登录' }}</button>
              </form>

              <form v-else class="account-form" @submit.prevent="codeSent ? verify() : sendCode()">
                <div class="account-field">
                  <label class="account-label" for="modal-code-email">邮箱</label>
                  <input id="modal-code-email" class="account-input" v-model.trim="email" type="email" placeholder="name@example.com" autocomplete="email" required maxlength="254" :readonly="codeSent">
                </div>
                <template v-if="codeSent">
                  <div class="account-field">
                    <label class="account-label" for="modal-code-value">验证码</label>
                    <input id="modal-code-value" ref="codeInput" class="account-input account-code-input" v-model.trim="code" inputmode="numeric" pattern="[0-9]{6}" placeholder="6 位数字" autocomplete="one-time-code" maxlength="6" required>
                  </div>
                  <div class="account-field">
                    <label class="account-label" for="modal-code-password">设置密码（选填）</label>
                    <input id="modal-code-password" class="account-input" v-model="registerPassword" type="password" placeholder="至少 6 位" autocomplete="new-password" minlength="6" maxlength="128">
                  </div>
                </template>
                <div v-if="account.turnstileSiteKey" ref="turnstileMount" class="account-turnstile"></div>
                <div class="account-actions">
                  <button class="account-primary" :class="{'account-primary-full': !codeSent}" type="submit" :disabled="busy">{{ busy ? '处理中…' : codeSent ? '登录' : '发送验证码' }}</button>
                  <button v-if="codeSent" class="account-button" type="button" :disabled="busy" @click="sendCode">重发</button>
                  <button v-if="codeSent" class="account-button" type="button" :disabled="busy" @click="editEmail">换邮箱</button>
                </div>
              </form>

              <p v-if="message" class="account-status" role="status">{{ message }}</p>
              <p v-if="error || account.sessionError" class="account-inline-error" role="alert">{{ error || account.sessionError }}
                <button v-if="account.sessionError" class="info-inline-action" type="button" @click="retry">重试</button>
              </p>
            </template>
          </div>

          <footer class="auth-foot">
            <a class="account-subtle-link" :href="routes.legal('privacy')" @click="go($event,routes.legal('privacy'))">隐私政策</a>
          </footer>
        </div>

        <!-- Fixed-size Split-Rail Logged-in Modal -->
        <div v-else class="account-modal-dialog is-hub" :class="{'subscription-guest':pane==='api'}" role="dialog" aria-modal="true" :aria-label="pane==='api'?'开放 API':'我的账号'">
          <div class="account-sheet-handle" aria-hidden="true"><span></span></div>

          <aside v-if="pane!=='api'" class="hub-sidebar">
            <div class="hub-identity">
              <button type="button" class="hub-avatar-btn" aria-label="更换头像" @click="setPane('settings'); accountModal.settingsSub='avatar'"
                :style="account.user.oshi?.color ? { '--oshi-ring': account.user.oshi.color } : null">
                <img v-if="account.user.avatar" :src="account.user.avatar" alt="">
                <span v-else>{{ account.user.email.slice(0, 1).toUpperCase() }}</span>
              </button>
              <div class="hub-identity-copy">
                <div class="hub-email" :title="account.user.email">{{ account.user.email }}</div>
                <div class="hub-badges">
                  <span v-if="account.user.oshi" class="hub-oshi-tag" :style="{ '--oshi-color': account.user.oshi.color || 'var(--accent-primary)' }">{{ account.user.oshi.zh }}</span>
                  <span v-if="account.user.maintainer" class="account-role-pill">维护者</span>
                </div>
              </div>
              <button type="button" class="account-modal-close hub-mobile-close" aria-label="关闭窗口" @click="closeAccountModal">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5"/></svg>
              </button>
            </div>

            <nav class="hub-nav" aria-label="我的栏目">
              <template v-for="[id,label] in tabs" :key="id">
              <button type="button" :class="{active:pane===id}" :aria-current="pane===id ? 'page' : null" @click="setPane(id)">
                <svg v-if="id===''" class="account-tab-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="m10 2.8 2.2 4.4 4.8.7-3.5 3.4.8 4.8L10 13.8l-4.3 2.3.8-4.8L3 7.9l4.8-.7z"/></svg>
                <svg v-else-if="id==='notifications'" class="account-tab-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M15 8a5 5 0 0 0-10 0c0 4-2 5.5-2 5.5h14S15 12 15 8M8.5 16.5a1.8 1.8 0 0 0 3 0"/></svg>
                <svg v-else-if="id==='submissions'" class="account-tab-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3.5h7l3 3v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z"/><path d="M7.5 10h5M7.5 13h3.5"/></svg>
                <svg v-else-if="id==='settings'" class="account-tab-icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="2.7"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2M5 5l1.4 1.4M13.6 13.6 15 15M15 5l-1.4 1.4M6.4 13.6 5 15"/></svg>
                <svg v-else-if="id==='subscriptions'" class="account-tab-icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.5" cy="15.5" r="1.25" fill="currentColor"/><path d="M3.5 9a7.5 7.5 0 0 1 7.5 7.5M3.5 3.5a13 13 0 0 1 13 13"/></svg>
                <svg v-else class="account-tab-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5.5h12M4 10h8M4 14.5h6M13.5 13l1.6 1.6 3-3.2"/></svg>
                <span class="hub-nav-label">{{ label }}</span>
                <span v-if="id==='' && favorites.length" class="account-tab-muted-count">{{ favorites.length }}</span>
                <span v-if="id==='subscriptions' && subscriptions.length" class="account-tab-muted-count">{{ subscriptions.length }}</span>
                <span v-if="id==='notifications' && unreadNotices" class="account-tab-count">{{ unreadNotices }}</span>
              </button>
              <button type="button" v-if="id===''" @click="closeAccountModal();$root.music.library.open()">
                <music-icon class="account-tab-icon" name="library"/><span class="hub-nav-label">歌单</span>
              </button>
              </template>
            </nav>

            <div class="hub-sidebar-foot">
              <button type="button" class="hub-logout-btn" :disabled="busy" @click="logout">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2v8M5.5 5a7 7 0 1 0 9 0"/></svg>
                <span>退出登录</span>
              </button>
            </div>
          </aside>

          <section class="hub-main">
            <header class="hub-main-head">
              <h2>{{ titles[pane] }}</h2>
              <div class="hub-main-head-right">
                <a v-if="pane==='submissions'" class="settings-action-btn" :href="routes.contribute('fix')" @click="go($event,routes.contribute('fix'))">提交修订</a>
                <button v-if="pane==='notifications' && unreadNotices" type="button" class="settings-action-btn" :disabled="busy" @click="markRead()">全部已读</button>
                <button type="button" class="account-modal-close hub-desktop-close" aria-label="关闭窗口" @click="closeAccountModal">
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5 14.5 14.5M14.5 5.5 5.5 14.5"/></svg>
                </button>
              </div>
            </header>

            <div class="hub-main-body" :class="{'has-subs':pane==='subscriptions' || pane==='api'}" :aria-busy="busy || accountLoading">
              <subscription-panel v-if="pane==='subscriptions' || pane==='api'" :key="pane+account.user?.id" :api-only="pane==='api'" :items="subscriptions" @navigate="go"></subscription-panel>
              <div v-if="error || paneError || account.sessionError" class="fix-feedback error" role="alert">
                {{ error || paneError || account.sessionError }}
                <button v-if="paneError || account.sessionError || ['submissions','review'].includes(pane)" type="button" class="info-inline-action" @click="retry">重试</button>
              </div>
              <p v-if="message" class="account-status" role="status">{{ message }}</p>

              <!-- Favorites -->
              <account-collection v-if="pane===''" :items="favorites" @navigate="go"></account-collection>

              <!-- Notifications -->
              <template v-else-if="pane==='notifications'">
                <p v-if="accountLoading && !account.notifications.length" class="account-muted" role="status">加载中…</p>
                <div v-else-if="!account.notifications.length" class="account-empty-state"><p>{{ placeholders.notifications }}</p></div>
                <ul v-else class="account-notice-list">
                  <li v-for="item in account.notifications" :key="item.id" class="account-notice-card" :class="{'is-unread': !item.read}">
                    <div class="account-notice-body">
                      <div class="account-notice-top">
                        <span class="account-type" :class="item.read ? 'status-read' : 'status-unread'">{{ item.read ? '已读' : '未读' }}</span>
                        <span class="account-meta-date">{{ item.date }} {{ statusText(item.status) }}</span>
                      </div>
                      <a class="account-item-link" :href="item.href" @click="go($event,item.href)">{{ item.title }}</a>
                    </div>
                    <button v-if="!item.read" type="button" class="settings-action-btn" :disabled="busy" @click="markRead(item)">标为已读</button>
                  </li>
                </ul>
              </template>

              <!-- Revisions & Maintainer Review -->
              <template v-else-if="pane==='submissions' || pane==='review'">
                <div v-if="pane==='review' && account.user.maintainer" class="account-filter-pills" role="group" aria-label="按状态筛选订正">
                  <button type="button" class="account-pill-chip" :class="{active: queueStatus===''}" @click="changeQueue('')">全部<span>{{ queueCounts.all || 0 }}</span></button>
                  <button v-for="(label, status) in submissionStatuses" :key="status" type="button" class="account-pill-chip" :class="{active: queueStatus===status}" @click="changeQueue(status)">{{ label }}<span>{{ queueCounts[status] || 0 }}</span></button>
                </div>
                <p v-if="busy && !rows.length" class="account-muted" role="status">加载中…</p>
                <div v-else-if="!error && !rows.length" class="account-empty-state"><p>{{ placeholders[pane] }}</p></div>
                <ul v-else class="account-list account-submissions">
                  <li v-for="row in rows" :key="row.id" class="account-submission-card">
                    <div class="account-row">
                      <div class="account-row-copy">
                        <a class="account-item-link" :href="row.page" @click="go($event,row.page)">#{{ row.id }}<span v-if="row.entry"> {{ row.entry }}</span></a>
                        <span class="account-type" :class="'sub-' + row.status">{{ submissionStatuses[row.status] }}</span>
                        <time class="account-meta-date">{{ formatDate(row.updated) }}</time>
                      </div>
                      <div class="account-row-actions">
                        <button v-if="pane==='review' && row.target" type="button" class="settings-action-btn is-accent" :disabled="busy" @click="goEditTarget(row)">去编辑</button>
                        <button v-if="pane==='review' || !['accepted','closed'].includes(row.status)" class="settings-action-btn" type="button" :disabled="busy" @click="beginEdit(row)">{{ pane==='review' ? '处理' : '补充' }}</button>
                      </div>
                    </div>
                    <p v-if="row.field" class="account-field-tag">{{ row.field }}</p>
                    <p class="account-description">{{ row.description }}</p>
                    <ul v-if="row.evidence.length" class="account-evidence">
                      <li v-for="item in row.evidence" :key="item.id">
                        <span v-if="item.description">{{ item.description }} </span>
                        <a v-if="item.source" class="account-inline-link" :href="item.source" target="_blank" rel="noopener noreferrer">查看来源</a>
                      </li>
                    </ul>
                    <div v-if="row.reply" class="account-reply-box">
                      <span class="account-reply-label">回复</span>
                      <p class="account-description">{{ row.reply }}</p>
                    </div>
                    <form v-if="edit?.id===row.id" class="account-form account-edit" @submit.prevent="saveEdit">
                      <template v-if="pane==='review'">
                        <div class="account-field">
                          <span class="account-label">状态</span>
                          <div class="account-filter-pills" role="group" aria-label="修订状态">
                            <button v-for="(label,status) in submissionStatuses" :key="status" type="button" class="account-pill-chip"
                              :class="{active:edit.status===status}" :aria-pressed="edit.status===status" @click="edit.status=status">{{ label }}</button>
                          </div>
                        </div>
                        <label class="account-field">
                          <span class="account-label">回复</span>
                          <textarea class="account-textarea" v-model.trim="edit.reply" maxlength="2000"></textarea>
                        </label>
                      </template>
                      <template v-else>
                        <label class="account-field">
                          <span class="account-label">补充说明</span>
                          <textarea class="account-textarea" v-model.trim="edit.description" maxlength="2000"></textarea>
                        </label>
                        <label class="account-field">
                          <span class="account-label">来源链接</span>
                          <input class="account-input" v-model.trim="edit.source" type="url" maxlength="1000">
                        </label>
                      </template>
                      <div class="account-actions">
                        <button class="account-primary" type="submit" :disabled="busy || pane==='submissions' && !(edit.description || edit.source)">保存</button>
                        <button class="account-button" type="button" :disabled="busy" @click="edit=null">取消</button>
                      </div>
                    </form>
                  </li>
                </ul>
                <button v-if="cursor" type="button" class="settings-action-btn" :disabled="busy" @click="nextPage">加载更多</button>
              </template>

              <!-- Settings (Progressive Disclosure) -->
              <account-settings-panel v-else-if="pane==='settings'" :busy="busy" @logout="logout"></account-settings-panel>
            </div>
          </section>
        </div>
      </div>`,
  });
}
