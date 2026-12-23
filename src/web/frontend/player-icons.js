// Use the same artwork in precompiled templates and reactive controls.
const fifteen = 'M8 11l1.7-1.2V16 M16.7 10h-3.5l-.3 2.8a2.2 2.2 0 1 1-.1 2.7';
export const paths = {
  more: 'M4 12h.1 M12 12h.1 M20 12h.1',
  filter: 'M3 5h18M6 12h12M9 19h6',
  edit: 'M15 5l4 4M4 20l4.5-1L21 6.5a2.8 2.8 0 0 0-4-4L4.5 15z',
  select: 'M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9M9 11l3 3 9-10',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zm-2 5 6 6',
  play: 'M6 4l14 8-14 8z',
  next: 'M4 5l11 7-11 7z M19 5v14',
  heart: 'M12 21C7 17 2 14 2 8.6A5.3 5.3 0 0112 6a5.3 5.3 0 0110 2.6C22 14 17 17 12 21z',
  save: 'M3 5h13M3 11h9M3 17h6M17 13v8m-4-4h8',
  queue: 'M3 5h16M3 11h9M3 17h5M19 10v7a2.75 2.5 0 1 1-2.75-2.5H19M19 10l3 1.5',
  comment: 'M21 11a9 8 0 01-9 8H9l-6 2 1.6-5.5A9 8 0 1121 11z',
  share: 'M5 10v10h14V10M12 15V3M7.5 7.5 12 3l4.5 4.5',
  copy: 'M9 8h11v13H9z M15 5V3H4v13h2',
  song: 'M9 18V5l11-2v13M9 18a3.5 3 0 11-7 0 3.5 3 0 117 0 M20 16a3.5 3 0 11-7 0 3.5 3 0 117 0',
  album: 'M22 12a10 10 0 11-20 0 10 10 0 1120 0 M15 12a3 3 0 11-6 0 3 3 0 116 0',
  person: 'M16 7a4 4 0 11-8 0 4 4 0 118 0 M4 21a8 7 0 0116 0',
  show: 'M5 8H2v13h20V8h-3M7 6v5a5 5 0 0010 0V6a5 5 0 00-10 0zM12 16v5',
  remove: 'M4 6h16M10 3h4M6 6l1 15h10l1-15M10 10v7m4-7v7',
  close: 'M5 5l14 14M19 5L5 19',
  check: 'M3 12l6 6L21 6',
  minimize: 'M5 12h14',
  fullscreen: 'M8 4H4v4M16 4h4v4M20 16v4h-4M8 20H4v-4',
  restore: 'M4 8h4V4m8 0v4h4m0 8h-4v4M8 20v-4H4',
  grip: 'M4 8h16M4 12h16M4 16h16',
  locate: 'M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 2v3m0 14v3M2 12h3m14 0h3',
  mute: 'M4 9v6h4l5 4V5L8 9zM17 10l5 5m0-5-5 5',
  volume: 'M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  back15: 'M8 1.6 4.5 5 8 8.4M5 5h8a8.5 8.5 0 1 1-9.5 8.5 '+fifteen,
  forward15: 'M16 1.6 19.5 5 16 8.4M19 5h-8a8.5 8.5 0 1 0 9.5 8.5 '+fifteen,
  prev: 'M20 5 9 12l11 7z M5 5v14',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  list: 'M3 10V8a3 3 0 0 1 3-3h14l-3-3m3 3-3 3M21 14v2a3 3 0 0 1-3 3H4l3 3m-3-3 3-3',
  one: 'M3 10V8a3 3 0 0 1 3-3h14l-3-3m3 3-3 3M21 14v2a3 3 0 0 1-3 3H4l3 3m-3-3 3-3M10 10l2.5-1.5V15',
  shuffle: 'M3 6h3q3 0 6 6t6 6h3l-3 3m3-3-3-3M3 18h3q2 0 4-3m4-6q2-3 4-3h3l-3-3m3 3-3 3',
  sliders: 'M3 6h3m4 0h11M3 12h11m4 0h5M3 18h6m4 0h8M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M13 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  language: 'M2 5h12M8 2v3m4 0c-1 6-4 10-9 13m2-9q2 4 6 6m1 6 4.8-12L22 21m-8.5-4h7',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  timer: 'M20 13.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0M10 2h4M12 2v3m6.2 2.7 1.9-2M12 13.5V9',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  speed: 'M5 18a9 9 0 1 1 14 0H5zm7-4 5-6',
  quality: 'M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4',
  plus: 'M12 4v16M4 12h16',
  reply: 'M10 5 3 12l7 7v-4c6 0 9 1 11 4-1-7-5-10-11-10z',
  send: 'M3 3l18 9-18 9 3-9zM6 12h15',
  flag: 'M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0',
  library: 'M4 4v16M9 4v16M14 5l5 15',
};
export const icon = (name) => {
  const path = paths[name];
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"' +
    (['next','prev','play','pause'].includes(name) ? ' fill="currentColor"' : name === 'more' ? ' stroke-width="3.5"' : '') + '/></svg>';
};
export const clock = (seconds) =>
  Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

const dialogs = [];
export function createDialogFocusTrap() {
  let root = null;
  let previous = null;
  let listener = null;
  const selector = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const focusables = () => root && typeof root.querySelectorAll === 'function' ? Array.from(root.querySelectorAll(selector)).filter((node) => {
    const style = getComputedStyle(node);
    return style.display !== 'none' && style.visibility !== 'hidden' && node.getClientRects().length;
  }) : [];
  const onKeydown = (event) => {
    if (!root || event.key !== 'Tab' || dialogs.at(-1) !== root || document.querySelector('.music-context')) return;
    const items = focusables();
    if (!items.length) { event.preventDefault(); root.focus?.(); return; }
    if (event.shiftKey && (document.activeElement === items[0] || !root.contains(document.activeElement))) {
      event.preventDefault(); items[items.length - 1].focus();
    } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
      event.preventDefault(); items[0].focus();
    }
  };
  return {
    activate(nextRoot) {
      this.deactivate(false);
      root = nextRoot && typeof nextRoot.querySelectorAll === 'function' ? nextRoot : null;
      if (!root) return;
      dialogs.push(root);
      previous = document.activeElement;
      listener = onKeydown;
      document.addEventListener('keydown', listener, true);
      requestAnimationFrame(() => {
        if (root && dialogs.at(-1) === root && !root.contains(document.activeElement))
          (root.hasAttribute('tabindex') ? root : focusables()[0])?.focus({ preventScroll: true });
      });
    },
    deactivate(restore = true) {
      if (listener) document.removeEventListener('keydown', listener, true);
      listener = null;
      const target = previous;
      if (root && dialogs.includes(root)) dialogs.splice(dialogs.lastIndexOf(root), 1);
      root = null;
      previous = null;
      if (restore && target && document.contains(target)) requestAnimationFrame(() => target.focus?.({ preventScroll: true }));
    },
  };
}
