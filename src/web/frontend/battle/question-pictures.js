import { checkCancelled } from '../request-signal.js';

// Keep the decoded bytes, so revealing an answer cannot trigger another network load.
export function createQuestionPictures() {
  const ready = new Map();
  const pending = new Map();
  const requests = new Set();
  let disposed = false;

  async function decode(url, reload) {
    const request = new AbortController();
    requests.add(request);
    const clue = url.includes('/battle/identify/stream?');
    const timer = setTimeout(() => request.abort(), clue ? 5200 : 2000);
    const image = new Image();
    let source;
    try {
      const response = await fetch(url, {
        priority: 'high', signal: request.signal, cache: reload ? 'reload' : 'default',
      });
      if (!response.ok) throw new Error('图片请求失败');
      const bytes = await response.blob();
      if (bytes.size > 32*1024*1024) throw new PictureLoadError();
      source = URL.createObjectURL(bytes);
      checkCancelled(request.signal);
      request.signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true });
      image.src = source;
      await image.decode();
      checkCancelled(request.signal);
      if (image.naturalWidth * image.naturalHeight > 24_000_000 || !image.naturalWidth || !image.naturalHeight) throw new Error('图片解码失败');
      return image;
    } catch (error) {
      if (source) URL.revokeObjectURL(source);
      throw error;
    } finally {
      requests.delete(request);
      clearTimeout(timer);
    }
  }

  async function load(url, characterId, retry) {
    const sources = retry ? [url] : [url, url];
    if (characterId) {
      const id = encodeURIComponent(characterId);
      sources.push('/media/characters/official/' + id + '.png', '/media/characters/avatars/' + id + '.png');
    }
    for (const [index, src] of sources.entries()) {
      if (disposed) break;
      try {
        const image = await decode(src, src === url && (retry || index > 0));
        ready.set(url, image);
        let pixels = 0;
        for (const item of ready.values()) pixels += item.naturalWidth * item.naturalHeight;
        while ((ready.size > 24 || pixels > 24_000_000) && ready.size > 1) {
          const oldest = ready.keys().next().value;
          pixels -= ready.get(oldest).naturalWidth * ready.get(oldest).naturalHeight;
          URL.revokeObjectURL(ready.get(oldest).src);
          ready.delete(oldest);
        }
        return image;
      } catch {
        // Try the same character's other artwork, never another character.
      }
    }
    throw new PictureLoadError();
  }

  function prepare(url, characterId, retry = false) {
    if (ready.has(url)) {
      const image = ready.get(url);
      ready.delete(url);
      ready.set(url, image);
      return Promise.resolve(image);
    }
    if (!pending.has(url)) {
      pending.set(url, load(url, characterId, retry).finally(() => pending.delete(url)));
    }
    return pending.get(url);
  }

  // Blind results and restored rounds may have no preloaded choices.
  function attrs(url, characterId) {
    if (!url) return null;
    const image = ready.get(url);
    if (image) return { src: image.src };
    return {
      src: url,
      async onError(event) {
        const element = event.currentTarget;
        if (element.getAttribute('src') !== url) return;
        const recovered = await prepare(url, characterId, true).catch(() => null);
        if (recovered && element.isConnected && element.getAttribute('src') === url) element.src = recovered.src;
      },
    };
  }

  function dispose() {
    disposed = true;
    for (const request of requests) request.abort();
    for (const image of ready.values()) URL.revokeObjectURL(image.src);
    ready.clear();
  }
  return { prepare, attrs, cached:url=>ready.get(url)?.src, dispose };
}

export class PictureLoadError extends Error {}
