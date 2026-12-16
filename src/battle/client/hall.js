import { games } from '/src/shared/game-catalog.js';
import { device } from './device.js';

const dialog = document.querySelector('dialog');
const settings = document.getElementById('settings');
const shelf = document.getElementById('shelf');
const shortcuts = document.getElementById('shortcuts');
for (const game of games) {
  const tile = document.getElementById('tile').content.firstElementChild.cloneNode(true);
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
document.getElementById('install').hidden = device.installed || !/iPad|iPhone|iPod/.test(navigator.userAgent);
settings.hidden = !device.android;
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
  if (checking || document.hidden || dialog.open) return;
  checking = true;
  try {
    const response = await fetch(location.pathname, { cache:'no-cache', signal:AbortSignal.timeout(8000) });
    if (!response.ok) return;
    const next = new DOMParser().parseFromString(await response.text(), 'text/html');
    const src = next.querySelector('script[type=module]')?.getAttribute('src');
    if (src && new URL(src, location.href).href !== import.meta.url && !document.hidden && !dialog.open) location.reload();
  } catch {} finally { checking = false; }
}
document.addEventListener('visibilitychange', refresh);
window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
setInterval(refresh, 60000);
