const android = /\bTracenMobile\/1\b/.test(navigator.userAgent);
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
export const installed = android || !!standalone;
// Keep the return path local to this game visit, including after a reload.
const preview = '/zh-Hans/games/preview';
const fromPreview = /^\/zh-Hans\/(music\/battle|games\/identify)\/?$/.test(location.pathname) &&
  (history.state?.fromPreview === true ||
    [location.origin + preview, location.origin + preview + '/'].includes(document.referrer.split(/[?#]/, 1)[0]));
if (fromPreview && !history.state?.fromPreview) {
  history.replaceState({ ...history.state, fromPreview: true }, '');
}
export const hallPath = fromPreview ? preview : '/src/battle/client/hall.html';
let channel;
let prefs = { orientation:'auto', haptic:true };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('tracen.device'))); } catch {}

function post(type, value = '') {
  channel?.postMessage(JSON.stringify({ type, value }));
}
function set(name, value) {
  prefs[name] = value;
  try { localStorage.setItem('tracen.device', JSON.stringify(prefs)); } catch {}
  if (name === 'orientation') post(name, value);
  if (prefs.haptic) post('haptic', 'tap');
}
export function external(path) {
  const url = new URL(path, location.href);
  if (!['https:', 'http:', 'mailto:'].includes(url.protocol)) return;
  if (channel) post('external', url.href);
  else if (android) location.assign(url.href);
  else window.open(url.href, '_blank', 'noopener,noreferrer');
}
function applyInsets(raw) {
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data || typeof data !== 'object') return;
    const root = document.documentElement.style;
    const clean = {};
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const px = Math.max(0, Math.round(Number(data[side]) || 0));
      clean[side] = px;
      root.setProperty('--native-safe-' + side, px + 'px');
    }
    try { sessionStorage.setItem('tracen.insets', JSON.stringify(clean)); } catch {}
  } catch {}
}
function connect(callback) {
  if (!android) return () => {};
  const open = () => {
    channel = window.tracenPort;
    if (!channel) return;
    channel.onmessage = ({data}) => {
      try {
        const { type, value } = JSON.parse(data);
        if (type === 'insets') { applyInsets(value); return; }
        callback(type, value);
      } catch {}
    };
    post('orientation', prefs.orientation);
    post('ready');
    callback('connected');
  };
  if (window.tracenPort) open();
  window.addEventListener('tracen-connect', open);
  return () => {
    window.removeEventListener('tracen-connect', open);
    if (channel) channel.onmessage = null;
  };
}
async function poster(url, action) {
  const image = await (await fetch(url)).blob();
  const reader = new FileReader();
  reader.onload = () => post(action, reader.result.split(',')[1]);
  reader.readAsDataURL(image);
}
export const device = {
  android, prefs, connect, post, set, poster, installed, hallPath, fromPreview,
  pulse: value => { if (prefs.haptic) post('haptic', value); },
};
if (installed) {
  document.addEventListener('click', event => {
    const a = event.target.closest('a[href]');
    if (!android && a?.protocol === 'mqqwpa:') return;
    if (event.defaultPrevented || !a || a.hasAttribute('download') || a.getAttribute('href').startsWith('#')) return;
    if (a.origin === location.origin && [hallPath, '/zh-Hans/music/battle', '/zh-Hans/games/identify', '/battle'].includes(a.pathname)) return;
    if (a.origin === location.origin && /^\/zh-Hans\/games\/[a-z0-9-]+$/.test(a.pathname)) return;
    event.preventDefault();
    external(a.href);
  }, true);
}
