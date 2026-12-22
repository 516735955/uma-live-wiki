// The native side can finish loading before the application module is mounted.
if (/\bTracenMobile\/1\b/.test(navigator.userAgent)) {
  document.documentElement.dataset.client = 'android';
  try {
    const cached = JSON.parse(sessionStorage.getItem('tracen.insets') || 'null');
    if (cached && typeof cached === 'object') {
      const root = document.documentElement.style;
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const px = Number(cached[side]);
        if (Number.isFinite(px) && px >= 0) root.setProperty('--native-safe-' + side, px + 'px');
      }
    }
  } catch {}
  window.addEventListener('message', event => {
    if (event.source || event.data !== 'tracen' || !event.ports[0]) return;
    window.tracenPort = event.ports[0];
    window.dispatchEvent(new Event('tracen-connect'));
  });
} else if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) {
  document.documentElement.dataset.client = 'standalone';
}

// Only the installed hall and its games opt in to cross-document transitions.
if (document.documentElement.dataset.client) {
  const transition = document.createElement('style');
  transition.media = '(prefers-reduced-motion:no-preference)';
  transition.textContent = '@view-transition { navigation:auto }';
  document.head.appendChild(transition);
}
