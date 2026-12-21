import './anti-copy.js';
import { games } from '/src/shared/game-catalog.js';
import { androidVersionCode, androidVersion, androidDownload } from '/src/shared/tracen-install.js';
import { timeoutSignal } from '/src/web/frontend/request-signal.js';
import { device } from './device.js';

const dialog = document.querySelector('dialog');
const settings = document.getElementById('settings');
const shelf = document.getElementById('shelf');
const shortcuts = document.getElementById('shortcuts');
for (const game of games) {
  const tile = document.getElementById('tile').content.firstElementChild.cloneNode(true);
  tile.dataset.game = game.id;
  tile.href = game.path;
  tile.querySelector('.record i').style.setProperty('--game-mark', 'url("' + game.mark + '")');
  tile.querySelector('h2').textContent = game.name;
  tile.querySelector('p').textContent = game.description;
  shelf.append(tile);
  if (game.id === 'battle' && games.length === 1) {
    shortcuts.hidden = false;
    for (const link of shortcuts.children) link.href = game.path + '?tab=' + link.dataset.tab;
  }
}
shelf.classList.toggle('many', games.length > 1);
// Keep link navigation immediate, including on a fast connection.
let departing;
function clearDeparture() {
  clearTimeout(departing);
  departing = null;
  document.querySelector('[aria-busy="true"]')?.removeAttribute('aria-busy');
}
document.addEventListener('click', event => {
  const link = event.target.closest('.game, #shortcuts a');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (departing) return event.preventDefault();
  link.setAttribute('aria-busy', 'true');
  device.pulse('tap');
  departing = setTimeout(clearDeparture, 5000);
});
window.addEventListener('pageshow', clearDeparture);
const installBanner = document.getElementById('install');
const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (!device.installed && appleMobile) {
  const nonSafari = /CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger|QQ\//.test(navigator.userAgent);
  installBanner.textContent = nonSafari
    ? '用 Safari 打开本页，点按共享即可“添加到主屏幕”。'
    : '在 Safari 里点按共享，选择“添加到主屏幕”。';
  installBanner.hidden = false;
} else {
  installBanner.hidden = true;
}
settings.hidden = !device.android;
// Both original shells report protocol 1 without a build number.
const build = Number(navigator.userAgent.match(/\bTracenBuild\/(\d+)\b/)?.[1] || 0);
const nativeUpdates = device.android && build >= 4;
const newer = build < androidVersionCode;
const updateOpen = document.getElementById('update-open');
const automatic = document.getElementById('automatic');
const check = document.getElementById('check');
let updating = false;
let command = 'check';
function showUpdate({ phase, version, percent, automatic: enabled }) {
  const ready = phase === 'ready';
  const available = ready || phase === 'available' || (newer && phase !== 'current');
  updating = ['checking', 'downloading', 'installing'].includes(phase);
  updateOpen.hidden = !available && !updating;
  document.getElementById('updates').hidden = false;
  document.getElementById('version').textContent = '大厅 v' + version;
  automatic.setAttribute('aria-pressed', String(enabled));
  automatic.disabled = phase === 'installing';
  check.disabled = updating;
  check.textContent = ({
    current:'已是最新版', checking:'正在检查', ready:'安装更新',
    downloading:'下载 ' + percent + '%', installing:'正在安装',
    failed:'重新尝试', permission:'重试授权',
  })[phase] || (available ? '立即更新' : '检查更新');
  if (phase !== 'failed' && phase !== 'permission') command = available ? 'install' : 'check';
}
if (nativeUpdates) {
  updateOpen.onclick = () => dialog.showModal();
  automatic.onclick = () => device.post('update', automatic.getAttribute('aria-pressed') === 'true' ? 'disable' : 'enable');
  check.onclick = () => device.post('update', command);
} else if (device.android && newer) {
  const upgrade = document.getElementById('upgrade');
  upgrade.href = androidDownload;
  upgrade.setAttribute('aria-label', '升级至 ' + androidVersion);
  upgrade.hidden = false;
}
settings.onclick = () => dialog.showModal();
for (const field of dialog.querySelectorAll('fieldset')) {
  const key = field.dataset.pref;
  const paint = () => field.querySelectorAll('button').forEach(button =>
    button.setAttribute('aria-pressed', button.value === String(device.prefs[key])));
  field.onclick = event => {
    if (event.target.tagName !== 'BUTTON') return;
    device.set(key, key === 'haptic' ? event.target.value === 'true' : event.target.value);
    paint();
  };
  paint();
}
device.connect((type, value) => {
  if (nativeUpdates && type === 'connected' && newer) device.post('update', 'available');
  if (nativeUpdates && type === 'update') showUpdate(JSON.parse(value));
  if (type === 'back') {
    if (dialog.open) dialog.close();
    else device.post('background');
  }
  if (type === 'room' && /^[a-z0-9]{6}$/i.test(value)) {
    location.replace('/zh-Hans/music/battle?tab=multi&room=' + value);
  }
});

// Release builds name this module by content, including the catalog import.
// Only the idle hall may refresh itself. No active game is ever reloaded.
let checking = false;
async function refresh() {
  if (checking || updating || departing || document.hidden || dialog.open) return;
  checking = true;
  try {
    const response = await fetch(location.pathname, { cache:'no-cache', signal:timeoutSignal(8000) });
    if (!response.ok) return;
    const next = new DOMParser().parseFromString(await response.text(), 'text/html');
    const src = next.querySelector('script[type=module]')?.getAttribute('src');
    const css = next.querySelector('link[rel=stylesheet]')?.getAttribute('href');
    const changed = src && css && (new URL(src, location.href).href !== import.meta.url ||
      new URL(css, location.href).href !== document.querySelector('link[rel=stylesheet]').href);
    if (changed && !updating && !departing && !document.hidden && !dialog.open) location.reload();
  } catch {} finally { checking = false; }
}
document.addEventListener('visibilitychange', refresh);
window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
setInterval(refresh, 60000);
