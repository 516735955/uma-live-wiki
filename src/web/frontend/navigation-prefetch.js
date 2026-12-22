import { preloadPage } from '/src/web/frontend/pages.js';
import { routeRequest } from '/src/web/frontend/requests.js';

export const prefetchRequest = routeRequest;

export function installNavigationPrefetch(api) {
  const queued = new Map();
  const waiting = [];
  let active = 0, hoverTimer;
  const warmedGames = new Set();
  const connection = navigator.connection;
  const slow = () => connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '');
  function enqueue(anchor) {
    if (slow() || !anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/zh-Hans/')) return;
    // The game boots in a separate document. Only warm static files on intent.
    const identify = url.pathname === '/zh-Hans/games/identify';
    if (identify || window.UmaRoutes.isBattlePath(url.pathname)) {
      if (warmedGames.has(url.pathname)) return;
      warmedGames.add(url.pathname);
      const files = identify
        ? ['/src/web/frontend/identify/game.js', '/src/web/frontend/identify/game.css']
        : ['/src/battle/client/boot.js', '/src/battle/client/battle.css', '/src/web/frontend/styles/challenge.css'];
      for (const href of files) {
        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.href = href;
        link.onload = link.onerror = () => link.remove();
        document.head.append(link);
      }
      return;
    }
    const path = url.pathname + url.search;
    if (Date.now() - (queued.get(path) || 0) < 3000) return;
    queued.set(path, Date.now()); waiting.push(path);
    if (waiting.length > 16) queued.delete(waiting.shift());
    if (queued.size > 64) queued.delete(queued.keys().next().value);
    pump();
  }
  function pump() {
    if (slow()) {
      for (const path of waiting.splice(0)) queued.delete(path);
      return;
    }
    while (active < 2 && waiting.length) {
      const path = waiting.shift(); active++;
      const request = prefetchRequest(path);
      Promise.allSettled([preloadPage(path, { prefetch: true }), request ? api.request(request.path, request.news ? {prefetch:true,maxAge:3000} : {prefetch:true}) : null])
        .then(results => { if (results.some(item => item.status === 'rejected')) queued.delete(path); })
        .finally(() => { active--; pump(); });
    }
  }
  const link = event => event.target.closest?.('a[href]');
  const hover = event => {
    clearTimeout(hoverTimer);
    if (event.pointerType !== 'touch' && !slow()) hoverTimer = setTimeout(() => enqueue(link(event)), 90);
  };
  const cancelHover = () => clearTimeout(hoverTimer);
  const focus = event => enqueue(link(event));
  const touch = event => { if (event.pointerType === 'touch') enqueue(link(event)); };
  document.addEventListener('pointerover', hover);
  document.addEventListener('pointerout', cancelHover);
  document.addEventListener('focusin', focus);
  document.addEventListener('pointerup', touch, {passive:true});
  return () => {
    cancelHover(); waiting.length = 0;
    document.removeEventListener('pointerover',hover); document.removeEventListener('pointerout',cancelHover);
    document.removeEventListener('focusin',focus); document.removeEventListener('pointerup',touch);
  };
}
