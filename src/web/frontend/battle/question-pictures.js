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
    const timer = setTimeout(() => request.abort(), 2000);
    const image = new Image();
    let source;
    try {
      const response = await fetch(url, {
        priority: 'high', signal: request.signal, cache: reload ? 'reload' : 'default',
      });
      if (!response.ok) throw new Error('图片请求失败');
      source = URL.createObjectURL(await response.blob());
      checkCancelled(request.signal);
      request.signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true });
      image.src = source;
      await image.decode();
      checkCancelled(request.signal);
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片解码失败');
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
      sources.push('/media/characters/official/' + id + '.png', '/media/battle/companions/' + id + '.webp');
    }
    for (const [index, src] of sources.entries()) {
      if (disposed) break;
      try {
        const image = await decode(src, src === url && (retry || index > 0));
        ready.set(url, image);
        if (ready.size > 24) {
          const oldest = ready.keys().next().value;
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
  return { prepare, attrs, dispose };
}

export class PictureLoadError extends Error {}
