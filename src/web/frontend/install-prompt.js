/* Mobile "Add to Home Screen" guidance.
 * Android Chromium gets a one-tap native install prompt through
 * beforeinstallprompt. iOS Safari and other browsers receive step-by-step
 * instructions. The bottom card appears automatically with a cooldown, and a
 * persistent top-bar "安装" button opens it again after dismissal.
 * Installed launches never see either entry point.
 */

const STORAGE_KEY = 'uma.installPrompt.v1';
const SHOW_DELAY_MS = 1400;
const READY_RETRY_MS = 300;
const READY_RETRIES = 20;
const IGNORED_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;
const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
const CARD_ID = 'uma-install-prompt';
const DISPLAY_MODES = ['standalone', 'fullscreen', 'minimal-ui'];

const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4m0 0L8 8m4-4 4 4M6 13v5a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-5"/></svg>';
const ADD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M12 8v8m-4-4h8"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
const MENU_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>';
const HOME_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 11 8-7 8 7v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M9.5 20v-6h5v6"/></svg>';

function step(icon, text) {
  return '<li><span class="install-step-icon">' + icon + '</span><span>' + text + '</span></li>';
}

const IOS_STEPS = [
  step(SHARE_ICON, '点按 Safari 的<strong>「分享」</strong>按钮'),
  step(ADD_ICON, '在菜单中向下滑动，选择<strong>「添加到主屏幕」</strong>'),
  step(CHECK_ICON, '点按右上角的<strong>「添加」</strong>即可'),
].join('');

const GUIDES = {
  ios: '<ol class="install-prompt-steps">' + IOS_STEPS + '</ol>',
  'ios-other': '<p class="install-prompt-note">请先用 <strong>Safari</strong> 打开本站，再按下面步骤添加：</p>' +
    '<ol class="install-prompt-steps">' + IOS_STEPS + '</ol>',
  android: '<ol class="install-prompt-steps">' +
    step(MENU_ICON, '点按浏览器右上角的<strong>菜单</strong>按钮') +
    step(HOME_ICON, '选择<strong>「添加到主屏幕」</strong>或<strong>「安装应用」</strong>') +
    step(CHECK_ICON, '按提示确认，桌面就会出现图标') +
    '</ol>',
  generic: '<ol class="install-prompt-steps">' +
    step(MENU_ICON, '打开浏览器菜单') +
    step(HOME_ICON, '选择<strong>「添加到主屏幕」</strong>或<strong>「安装应用」</strong>') +
    step(CHECK_ICON, '按提示确认即可') +
    '</ol>',
};

const ACTIONS = {
  native: '<button type="button" class="install-prompt-primary" data-install-action="install">添加到主屏幕</button>' +
    '<button type="button" class="install-prompt-secondary" data-install-action="dismiss">暂不</button>',
  'ios-other': '<button type="button" class="install-prompt-primary" data-install-action="copy">复制网址</button>' +
    '<button type="button" class="install-prompt-secondary" data-install-action="dismiss">暂不</button>',
  manual: '<button type="button" class="install-prompt-primary" data-install-action="dismiss">知道了</button>',
};

let initialized = false;
let deferredPrompt = null;
let card = null;
let cardMode = '';
let showTimer = 0;
let hideTimer = 0;

function readState() {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch (_) {
    return {};
  }
}

function updateState(patch) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readState(), ...patch }));
  } catch (_) {
    // Private browsing or disabled storage: the prompt still works for this page.
  }
}

function standaloneQueries() {
  if (typeof window.matchMedia !== 'function') return [];
  return DISPLAY_MODES.map(mode => {
    try { return window.matchMedia('(display-mode: ' + mode + ')'); } catch (_) { return null; }
  }).filter(Boolean);
}

function isStandalone() {
  return window.navigator.standalone === true || standaloneQueries().some(query => query.matches);
}

function isMobileDevice() {
  const ua = window.navigator.userAgent || '';
  const iPadOS = /Macintosh/i.test(ua) && (window.navigator.maxTouchPoints || 0) > 1;
  if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS|OpenHarmony/i.test(ua) || iPadOS) return true;
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(max-width: 900px)').matches;
}

function isIOS() {
  const ua = window.navigator.userAgent || '';
  return /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && (window.navigator.maxTouchPoints || 0) > 1);
}

function isIOSNonSafari() {
  return isIOS() && /CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|DuckDuckGo/i.test(window.navigator.userAgent || '');
}

function manualMode() {
  if (isIOS()) return isIOSNonSafari() ? 'ios-other' : 'ios';
  if (/Android/i.test(window.navigator.userAgent || '')) return 'android';
  return 'generic';
}

function entryAvailable() {
  return !isStandalone();
}

function syncEntryVisibility() {
  if (!document.body) return;
  document.body.classList.toggle('install-entry-enabled', entryAvailable());
}

function canPrompt() {
  if (isStandalone()) return false;
  const state = readState();
  if (state.installed) return false;
  const now = Date.now();
  if (Number(state.snoozedUntil) > now) return false;
  const shownAt = Number(state.shownAt) || 0;
  return !(shownAt > 0 && now - shownAt < IGNORED_COOLDOWN_MS);
}

function markInstalled() {
  deferredPrompt = null;
  updateState({ installed: true, snoozedUntil: 0 });
  hideCard();
  syncEntryVisibility();
}

function buildCard() {
  const el = document.createElement('aside');
  el.id = CARD_ID;
  el.className = 'install-prompt';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'false');
  el.setAttribute('aria-labelledby', CARD_ID + '-title');
  el.setAttribute('aria-describedby', CARD_ID + '-desc');
  el.innerHTML =
    '<div class="install-prompt-head">' +
      '<img class="install-prompt-icon" src="/media/interface/live-mark-192.png" width="52" height="52" alt="">' +
      '<div class="install-prompt-copy">' +
        '<span class="install-prompt-kicker">赛马娘演出综合站</span>' +
        '<h2 id="' + CARD_ID + '-title">添加到主屏幕</h2>' +
        '<p class="install-prompt-desc" id="' + CARD_ID + '-desc">像 App 一样全屏打开，没有地址栏，下次一点即达。</p>' +
      '</div>' +
    '</div>' +
    '<div class="install-prompt-guide" data-install-guide hidden></div>' +
    '<div class="install-prompt-actions" data-install-actions></div>' +
    '<button type="button" class="install-prompt-close" data-install-action="dismiss" aria-label="关闭添加到主屏幕提示">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>' +
    '</button>';
  el.addEventListener('click', onCardClick);
  return el;
}

function renderCard(mode) {
  if (!card) return;
  cardMode = mode;
  card.dataset.mode = mode;
  const guide = card.querySelector('[data-install-guide]');
  const actions = card.querySelector('[data-install-actions]');
  const guideHtml = GUIDES[mode] || '';
  const actionsHtml = mode === 'native' || mode === 'ios-other' ? ACTIONS[mode] : ACTIONS.manual;
  if (guide.innerHTML !== guideHtml) guide.innerHTML = guideHtml;
  guide.hidden = !guideHtml;
  if (actions.innerHTML !== actionsHtml) actions.innerHTML = actionsHtml;
}

function showCard(mode, force = false) {
  if (!force && !canPrompt()) return;
  if (!card) {
    card = buildCard();
    document.body.appendChild(card);
  }
  renderCard(mode);
  card.hidden = false;
  if (!force) updateState({ shownAt: Date.now() });
}

function hideCard() {
  clearTimeout(hideTimer);
  hideTimer = 0;
  if (!card) return;
  card.hidden = true;
}

function snoozeAndHide() {
  updateState({ snoozedUntil: Date.now() + SNOOZE_MS });
  hideCard();
}

async function promptNativeInstall(button) {
  const promptEvent = deferredPrompt;
  if (!promptEvent) {
    renderCard(manualMode());
    return;
  }
  deferredPrompt = null;
  button.disabled = true;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice && choice.outcome === 'accepted') {
      markInstalled();
    } else {
      snoozeAndHide();
    }
  } catch (_) {
    renderCard(manualMode());
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

async function installFromEntry(entry) {
  if (!entryAvailable()) return;
  if (!deferredPrompt) {
    if (card && !card.hidden) hideCard();
    else showCard(manualMode(), true);
    return;
  }
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  entry.disabled = true;
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice && choice.outcome === 'accepted') markInstalled();
  } catch (_) {
    showCard(manualMode(), true);
  } finally {
    if (entry.isConnected) entry.disabled = false;
    syncEntryVisibility();
  }
}

async function copyCurrentUrl(button) {
  const url = window.location.href;
  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url);
      copied = true;
    }
  } catch (_) {
    copied = false;
  }
  if (!copied) {
    try {
      const field = document.createElement('textarea');
      field.value = url;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.top = '-1000px';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      copied = document.execCommand('copy');
      field.remove();
    } catch (_) {
      copied = false;
    }
  }
  button.disabled = true;
  if (copied) {
    button.textContent = '已复制，请到 Safari 粘贴';
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => snoozeAndHide(), 1800);
  } else {
    button.textContent = '请复制地址栏网址到 Safari 打开';
  }
}

function onCardClick(event) {
  const button = event.target.closest('[data-install-action]');
  if (!button || !card || !card.contains(button)) return;
  const action = button.dataset.installAction;
  if (action === 'install') {
    promptNativeInstall(button);
  } else if (action === 'copy') {
    copyCurrentUrl(button);
  } else if (action === 'dismiss') {
    snoozeAndHide();
  }
}

function onDocumentClick(event) {
  const target = event.target;
  const entry = target && target.closest ? target.closest('[data-install-entry]') : null;
  if (!entry || !entryAvailable()) return;
  event.preventDefault();
  installFromEntry(entry);
}

function onDocumentKeydown(event) {
  if (event.key !== 'Escape' || event.defaultPrevented || !card || card.hidden) return;
  // Yield to any real modal dialog that is currently open above the page.
  if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')) return;
  event.preventDefault();
  snoozeAndHide();
}

function onBeforeInstallPrompt(event) {
  event.preventDefault();
  deferredPrompt = event;
  if (readState().installed) {
    updateState({ installed: false });
    syncEntryVisibility();
  }
  if (card && !card.hidden && cardMode !== 'native') renderCard('native');
}

function onAppInstalled() {
  markInstalled();
}

function waitForApp(attempt) {
  showTimer = 0;
  if (!canPrompt()) return;
  const booting = document.getElementById('app-boot') && !window.__uma_app;
  if (booting && attempt < READY_RETRIES) {
    showTimer = window.setTimeout(() => waitForApp(attempt + 1), READY_RETRY_MS);
    return;
  }
  if (booting) return;
  showCard(deferredPrompt ? 'native' : manualMode());
}

export function installInstallPrompt() {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return;
  initialized = true;
  if (!isMobileDevice()) return;

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
  standaloneQueries().forEach(query => {
    const syncStandalone = () => {
      if (isStandalone()) {
        deferredPrompt = null;
        hideCard();
      }
      syncEntryVisibility();
    };
    if (query.addEventListener) query.addEventListener('change', syncStandalone);
    else if (query.addListener) query.addListener(syncStandalone);
  });

  syncEntryVisibility();
  if (isStandalone() || !canPrompt()) return;
  showTimer = window.setTimeout(() => waitForApp(0), SHOW_DELAY_MS);
}
