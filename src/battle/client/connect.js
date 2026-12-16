// The native side can finish loading before the application module is mounted.
if (/\bTracenMobile\/1\b/.test(navigator.userAgent)) {
  document.documentElement.dataset.client = 'android';
  window.addEventListener('message', event => {
    if (event.source || event.data !== 'tracen' || !event.ports[0]) return;
    window.tracenPort = event.ports[0];
    window.dispatchEvent(new Event('tracen-connect'));
  });
} else if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) {
  document.documentElement.dataset.client = 'standalone';
}
