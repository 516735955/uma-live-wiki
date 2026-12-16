const android = /\bTracenMobile\/1\b/.test(navigator.userAgent);
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
export const installed = android || !!standalone;
export const hallPath = '/src/battle/client/hall.html';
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
function connect(callback) {
  if (!android) return () => {};
  const open = () => {
    channel = window.tracenPort;
    channel.onmessage = ({data}) => {
      const { type, value } = JSON.parse(data);
      callback(type, value);
    };
    post('orientation', prefs.orientation);
    post('ready');
    callback('connected');
  };
  if (window.tracenPort) open();
  window.addEventListener('tracen-connect', open);
  return () => window.removeEventListener('tracen-connect', open);
}
async function poster(url, action) {
  const image = await (await fetch(url)).blob();
  const reader = new FileReader();
  reader.onload = () => post(action, reader.result.split(',')[1]);
  reader.readAsDataURL(image);
}
export const device = {
  android, prefs, connect, post, set, poster, installed, hallPath,
  pulse: value => { if (prefs.haptic) post('haptic', value); },
};
if (installed) {
  document.addEventListener('click', event => {
    const a = event.target.closest('a[href]');
    if (!android && a?.protocol === 'mqqwpa:') return;
    if (event.defaultPrevented || !a || a.hasAttribute('download') || a.getAttribute('href').startsWith('#')) return;
    if (a.origin === location.origin && [hallPath, '/zh-Hans/music/battle', '/battle'].includes(a.pathname)) return;
    if (a.origin === location.origin && /^\/zh-Hans\/games\/[a-z0-9-]+$/.test(a.pathname)) return;
    event.preventDefault();
    external(a.href);
  }, true);
}
