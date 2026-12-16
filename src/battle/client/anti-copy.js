// The editor keeps its caret, selection, paste and IME. Explicit game actions
// (room invites, saving a poster) use separate APIs and need no DOM selection.
const editor = 'input,textarea,[contenteditable="true"],[contenteditable="plaintext-only"]';
for (const type of ['copy', 'cut', 'dragstart', 'contextmenu', 'selectstart']) {
  document.addEventListener(type, event => {
    if ((type === 'selectstart' || type === 'contextmenu') && event.target.closest?.(editor)) return;
    event.preventDefault();
  }, true);
}
document.addEventListener('keydown', event => {
  if (event.isComposing || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === 'c' || key === 'x' || (key === 'a' && !event.target.closest?.(editor))) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);
