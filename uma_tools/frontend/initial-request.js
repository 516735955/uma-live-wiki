import { routeRequest } from '/uma_tools/frontend/requests.js';

const route = routeRequest(location.href);
if (route && !document.getElementById('uma-album-entry') && window.UmaApi?.hasRequested?.(route.path) !== true) {
  const response = fetch(route.path, {
    headers: { Accept: 'application/json' },
    cache: 'no-cache',
    signal: AbortSignal.timeout(8000)
  }).then(async result => {
    if (!result.ok) return null;
    if (route.path.startsWith('/api/catalog/albums?')) {
      const data = await result.clone().json();
      const previews = data.items?.[0]?.cover_previews;
      if (previews) {
        const preload = document.createElement('link');
        preload.rel = 'preload';
        preload.as = 'image';
        preload.href = previews['320'];
        preload.imageSrcset = Object.entries(previews).map(([width, url]) => url + ' ' + width + 'w').join(', ');
        preload.imageSizes = '(max-width: 600px) 46vw, (max-width: 1024px) 31vw, 280px';
        document.head.append(preload);
      }
    }
    return result;
  }).catch(() => null);
  window.UmaInitialRequest = { path: route.path, response };
}
