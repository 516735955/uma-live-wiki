import { checkCancelled } from './request-signal.js';

const prefix = '/api/account';
export const accountKinds = { character: '角色', voice: '声优', event: '活动' };
export const subscriptionKinds = new Set(['character','voice','event']);
export const accountQuestion = Vue.shallowRef(null);
export function askAccount(title, description, action) {
  if (accountQuestion.value) return Promise.resolve(false);
  return new Promise(resolve => {
    const origin = document.activeElement;
    accountQuestion.value = { title, description, action, answer(ok) {
      accountQuestion.value = null;
      origin?.focus({ preventScroll: true });
      resolve(ok);
    }};
    Vue.nextTick(() => document.querySelector('.account-question button')?.focus());
  });
}
export const submissionStatuses = { received: '已收到', checking: '核实中', needs_info: '待补资料', accepted: '已采纳', closed: '已关闭' };
const keyOf = (kind, entity) => kind + ':' + entity;
const routes = () => window.UmaRoutes;
const challengePaths = new Set(['/send-code', '/login-password', '/verify']);
const editModeStorageKey = 'uma-editorial-mode-v1';

function savedEditMode() {
  try { return localStorage.getItem(editModeStorageKey) === '1'; } catch { return false; }
}

export const account = Vue.reactive({
  enabled: false, emailLogin: false, user: null, ready: false, sessionError: '',
  items: [], likedSongs: [], notifications: [], newsSubscribed: false,
  loading: false, dataError: '', message: '', turnstileSiteKey: '',
  editMode: savedEditMode(),
  characters: [], charactersLoaded: false,
});

export function setEditMode(enabled) {
  const next = Boolean(enabled);
  account.editMode = next;
  try {
    if (next) localStorage.setItem(editModeStorageKey, '1');
    else localStorage.removeItem(editModeStorageKey);
  } catch {}
}

export const accountModal = Vue.reactive({ open: false, pane: '', settingsSub: '' });

export function openAccountModal(pane = '', settingsSub = '', battle = null) {
  accountModal.battle = battle;
  accountModal.pane = pane;
  accountModal.settingsSub = settingsSub;
  accountModal.open = true;
  if (account.user && !account.loading) void refreshAccount();
}

let verification;
export function closeAccountModal() {
  verification?.abort();
  accountModal.open = false;
  accountModal.battle = null;
  accountModal.settingsSub = '';
}

export const editorialState = Vue.reactive({
  open: false, kind: '', entity: '', title: '', path: '',
  loading: false, saving: false, error: '', message: '',
  fields: [], base: {}, overrides: {}, draft: {}, history: [],
  drawer: '', // '' | 'fields' | 'history'
  submission: null, // { id, description, entry } | null
  resolveOnSave: true,
  resolveReply: '',
  pendingTarget: null, // { kind, entity, path, submission }
});

export function closeEditorial() {
  editorialState.open = false;
  editorialState.drawer = '';
  editorialState.error = '';
  editorialState.message = '';
  editorialState.submission = null;
  editorialState.resolveReply = '';
}

const itemsByKey = Vue.computed(() => new Map((account.user ? account.items : [])
  .map(row => [keyOf(row.kind, row.entity), row])));
let identityRevision = 0;
let sessionRevision = 0;
let stateRevision = 0;
let lastRefresh = 0;
export const unreadNotices = Vue.computed(() => account.notifications.filter(item => !item.read).length);

function setUser(user) {
  if (user?.email !== account.user?.email || user?.id !== account.user?.id) {
    identityRevision++;
    stateRevision += 1;
    account.items = [];
    account.likedSongs = [];
    account.newsSubscribed = false;
    account.notifications = [];
    account.loading = false;
    account.dataError = '';
  }
  account.user = user;
  if (!user?.maintainer) closeEditorial();
}

export async function solveAccountChallenge(challenge, signal) {
  const { token, salt, difficulty } = challenge || await accountRequest('/challenge', { signal });
  const encoder = new TextEncoder();
  const digest = nonce => crypto.subtle.digest('SHA-256', encoder.encode(salt + ':' + nonce));
  const matches = hash => {
    const bytes = new Uint8Array(hash);
    const full = Math.floor(difficulty / 8);
    return bytes.subarray(0, full).every(byte => byte === 0) && bytes[full] >> (8 - difficulty % 8) === 0;
  };
  for (let start = 0; ; start += 256) {
    checkCancelled(signal);
    const hashes = await Promise.all(Array.from({ length: 256 }, (_, index) => digest(start + index)));
    checkCancelled(signal);
    const index = hashes.findIndex(matches);
    if (index >= 0) return { token, nonce: start + index };
  }
}

export async function accountRequest(path, { method = 'GET', body, signal: parent, timeoutMs = 20_000 } = {}) {
  checkCancelled(parent);
  // One controller covers the challenge, submission and response on older WebViews too.
  const request = new AbortController();
  const verifying = method === 'POST' && challengePaths.has(path);
  if (verifying) {
    verification?.abort();
    verification = request;
  }
  const cancel = () => request.abort();
  parent?.addEventListener('abort', cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    request.abort();
  }, timeoutMs);
  try {
    return await sendAccountRequest(path, method, body, request.signal, verifying);
  } catch (error) {
    if (timedOut) throw new Error('账号请求超时，请重试。');
    checkCancelled(request.signal);
    throw error;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
    if (verification === request) verification = null;
  }
}

async function sendAccountRequest(path, method, body, signal, verifying) {
  const requestSession = sessionRevision;
  const payload = verifying
    ? { ...body, proof: body?.proof || await solveAccountChallenge(null, signal) }
    : body;
  checkCancelled(signal);
  const response = await fetch(prefix + path, {
    method, credentials: 'same-origin', cache: 'no-store', signal,
    ...(payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  let data;
  try { data = await response.json(); } catch { throw new Error('暂时无法连接账号服务，请重试。'); }
  checkCancelled(signal);
  if (response.status === 401 && requestSession === sessionRevision && path !== '/login-password') setUser(null);
  if (!response.ok) throw Object.assign(new Error(data.error || '操作失败，请重试。'), { status: response.status });
  return data;
}

let charactersRequest;
export async function loadAccountCharacters() {
  if (account.charactersLoaded && account.characters.length) return account.characters;
  const data = await (charactersRequest ??= accountRequest('/characters').finally(() => { charactersRequest = null; }));
  account.characters = data.items || [];
  account.charactersLoaded = true;
  return account.characters;
}

export async function refreshAccount() {
  if (!account.user) return;
  const ticket = ++stateRevision;
  const likes = account.likedSongs;
  account.loading = true;
  account.dataError = '';
  try {
    const data = await accountRequest('/state');
    if (ticket !== stateRevision) return;
    account.items = data.items;
    if (likes === account.likedSongs) account.likedSongs = data.likedSongs || [];
    account.newsSubscribed = !!data.newsSubscribed;
    account.notifications = data.notifications;
  } catch (error) {
    if (ticket === stateRevision) account.dataError = error.message;
  } finally {
    if (ticket === stateRevision) account.loading = false;
  }
}

export async function refreshSession() {
  const ticket = ++sessionRevision;
  lastRefresh = Date.now();
  try {
    const session = await accountRequest('/session');
    if (ticket !== sessionRevision) return;
    account.enabled = session.enabled;
    account.emailLogin = session.emailLogin;
    account.turnstileSiteKey = session.turnstileSiteKey || '';
    setUser(session.user);
    account.sessionError = '';
    void refreshAccount();
  } catch {
    if (ticket === sessionRevision) account.sessionError = '账号服务暂时无法连接。';
  } finally {
    if (ticket === sessionRevision) account.ready = true;
  }
}

export function startAccount() {
  const session = refreshSession();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRefresh > 12_000) void refreshSession();
  });
  return session;
}

export function acceptSession(user) {
  sessionRevision += 1;
  setUser(user);
  account.enabled = true;
  account.ready = true;
  account.sessionError = '';
  void refreshAccount();
}

export function safeReturn(raw) {
  try {
    const next = new URL(raw, location.origin);
    if (next.origin === location.origin && (routes().isPagePath(next.pathname) || next.pathname === '/zh-Hans/developers') &&
        next.pathname !== routes().account('login')) return next.pathname + next.search + next.hash;
  } catch {}
  return routes().home();
}

export function loginHref(next = location.pathname + location.search + location.hash) {
  return routes().query(routes().account('login'), { next: safeReturn(next) });
}

export function accountItem(kind, entity) {
  return itemsByKey.value.get(keyOf(kind, entity));
}

let itemWrites = 0;
export async function updateItem(kind, entity, title, field, value) {
  if (!account.user) throw new Error('请先登录。');
  const identity = identityRevision;
  const revision = stateRevision;
  itemWrites++;
  try {
    const result = await accountRequest('/item', { method: 'PUT', body: { kind, entity, field, value } });
    if (identity !== identityRevision) return;
    if (itemWrites > 1 || account.loading || revision !== stateRevision || !Object.prototype.hasOwnProperty.call(result, 'item'))
      return await refreshAccount();
    stateRevision++;
    const rest = account.items.filter(row => keyOf(row.kind, row.entity) !== keyOf(kind, entity));
    account.items = result.item ? [result.item, ...rest] : rest;
    account.notifications = result.notifications;
  } finally { itemWrites--; }
}

let profileRequest = 0;
export async function saveAccountChange(path, options) {
  const ticket = ++profileRequest;
  const revision = identityRevision;
  const user = account.user;
  const data = await accountRequest(path, options);
  if (!user || revision !== identityRevision || ticket !== profileRequest || account.user?.id !== user.id ||
      data.user?.id !== user.id) throw new Error('账户状态已更新，请刷新后确认。');
  acceptSession(data.user);
  return data.user;
}

export async function updateAccountProfile(patch) {
  if (!account.user) throw new Error('请先登录。');
  return saveAccountChange('/profile', { method: 'PUT', body: patch });
}
