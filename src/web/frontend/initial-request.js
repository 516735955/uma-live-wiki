import { routeRequest } from '/src/web/frontend/requests.js';
import { timeoutSignal } from './request-signal.js';

const route = routeRequest(location.href);
if (route && !document.getElementById('uma-album-entry') && window.UmaApi?.hasRequested?.(route.path) !== true) {
  const response = fetch(route.path, {
    headers: { Accept: 'application/json' },
    cache: 'no-cache',
    signal: timeoutSignal(8000)
  }).then(result => {
    if (!result.ok) return null;
    if (route.path.startsWith('/api/catalog/anime?') && new URLSearchParams(route.path.split('?')[1]).get('scope') === 'work-episodes') {
      const parsed = result.text().then(raw => ({ data: JSON.parse(raw), size: raw.length * 2 }));
      parsed.then(({ data }) => {
        const cover = data.works?.[0]?.cover;
        if (!/^\/media\/anime\/[\w/-]+\.(?:png|jpe?g|webp)$/.test(cover || '')) return;
        const asset = cover + (document.querySelector('meta[name="uma-release"]') ? '' : '?v=local');
        const link = document.createElement('link');
        link.rel = 'preload';
        link.as = 'image';
        link.fetchPriority = 'high';
        link.imageSrcset = [160, 480, 960, 1440].map(width =>
          '/api/image?path=' + encodeURIComponent(asset) + '&w=' + width + ' ' + width + 'w').join(', ');
        link.imageSizes = '(max-width: 700px) 240px, (max-width: 1280px) 30vw, 400px';
        document.head.append(link);
      }).catch(() => {});
      return parsed.then(({ data, size }) => ({ ok: true, size, json: () => data }));
    }
    return result;
  }).catch(() => null);
  window.UmaInitialRequest = { path: route.path, response };
}
