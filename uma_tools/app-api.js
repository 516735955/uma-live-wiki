(function () {
  'use strict';

  const resolved = new Map();
  const pending = new Map();
  const cacheCapacity = 64;
  const cacheBytes = 16 * 1024 * 1024;
  let catalogBuild = '', catalogGeneration = 0;
  const musicCatalog = path => /^\/api\/catalog\/(?:songs?|albums?|creators?|events?|venues?|voice-actors|character|appearance|anime-media)(?:\?|$)/.test(path);
  const racingCatalog = path => /^\/api\/catalog\/(?:racing|horses?)(?:\?|$)/.test(path);
  let total = 0;
  function discard(key) {
    total -= resolved.get(key)?.size || 0;
    resolved.delete(key);
  }
  function retain(key, data, maxAge, size) {
    discard(key);
    if (maxAge <= 0) return;
    if (size > cacheBytes) return;
    resolved.set(key, { at: Date.now(), expiresAt: Date.now() + maxAge, data, size });
    total += size;
    while (resolved.size > cacheCapacity || total > cacheBytes) {
      const oldest = resolved.keys().next().value;
      total -= resolved.get(oldest).size;
      resolved.delete(oldest);
    }
  }

  function query(params) {
    const search = new URLSearchParams();
    Object.keys(params || {}).forEach(function (key) {
      const value = params[key];
      if (value !== undefined && value !== null && value !== '' && (value !== 'all' || key === 'q' || key === 'id')) search.set(key, value);
    });
    const text = search.toString();
    return text ? '?' + text : '';
  }

  function requestKey(path) {
    const queryAt = path.indexOf('?');
    if (queryAt < 0) return path;
    const search = new URLSearchParams(path.slice(queryAt + 1));
    search.sort();
    return path.slice(0, queryAt) + '?' + search;
  }

  function request(path, options) {
    const settings = options || {};
    const pathKey = requestKey(path);
    const cacheKey = settings.cacheKey || pathKey;
    const maxAge = Number.isFinite(settings.maxAge) ? settings.maxAge :
      (musicCatalog(path) || path === '/api/home-summary' ? 60 * 1000 : 5 * 60 * 1000);
    const now = Date.now();
    if (settings.signal && settings.signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    resolved.forEach(function (entry, key) {
      if (now >= entry.expiresAt) discard(key);
    });
    const cached = resolved.get(cacheKey);
    if (!settings.fresh && cached && Date.now() - cached.at < maxAge) {
      resolved.delete(cacheKey);
      resolved.set(cacheKey, cached);
      return Promise.resolve(cached.data);
    }
    if (!settings.fresh && pending.has(cacheKey) && !pending.get(cacheKey).controller.signal.aborted) {
      const existing = pending.get(cacheKey);
      const shared = subscribe(existing, settings.signal);
      return existing.prefetch && !settings.prefetch ? shared.catch(error => {
        if (settings.signal?.aborted) throw error;
        return request(path, settings);
      }) : shared;
    }
    const controller = new AbortController();
    const startedGeneration = catalogGeneration;
    const timeout = new DOMException('Request timed out', 'TimeoutError');
    const timer = setTimeout(() => controller.abort(timeout), 25000);
    const entry = { controller: controller, subscribers: 0, settled: false, promise: null, prefetch: !!settings.prefetch };
    const fetchPath = settings.prefetch ? path + (path.includes('?') ? '&' : '?') + 'prefetch=1' : path;
    const initial = window.UmaInitialRequest;
    const matchingInitial = initial && requestKey(initial.path) === pathKey;
    if (matchingInitial && !settings.prefetch) delete window.UmaInitialRequest;
    const embedded = !settings.fresh && !settings.prefetch &&
      pathKey === '/api/catalog/albums?page=1&page_size=30&sort=newest'
      ? document.getElementById?.('uma-album-entry') : null;
    const responsePromise = embedded
      ? Promise.resolve().then(() => {
        let data;
        try { data = JSON.parse(embedded.textContent); } catch (_) {}
        return data?.page === 1 && Array.isArray(data.items) && data.build_id
          ? { ok: true, json: () => data, size: embedded.textContent.length * 2 } : fetchResponse();
      })
      : !settings.fresh && !settings.prefetch && matchingInitial
        ? initial.response.then(response => response || fetchResponse())
        : fetchResponse();
    if (embedded) embedded.remove();
    function fetchResponse() {
      return fetch(fetchPath, {
        headers: { Accept: 'application/json' },
        cache: settings.fresh || musicCatalog(path) || racingCatalog(path) || /^\/api\/(?:news-detail|lantis-detail)(?:\?|$)/.test(path) ? 'no-cache' : 'default',
        signal: controller.signal
      });
    }
    let responseSize;
    const promise = responsePromise.then(async function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      if (typeof response.text === 'function') {
        const raw = await response.text();
        responseSize = raw.length * 2;
        return JSON.parse(raw);
      }
      responseSize = response.size ?? 0;
      return response.json();
    }).then(function (data) {
      const musicBuild = path.indexOf('/api/catalog/anime-media') === 0
        ? data.music_build_id
        : data.build_id;
      if (musicCatalog(path) && musicBuild) {
        if (startedGeneration !== catalogGeneration && musicBuild !== catalogBuild)
          return request(path, { ...settings, fresh: true });
        if (catalogBuild && musicBuild !== catalogBuild) {
          const current = pending.get(cacheKey) === entry;
          invalidate('/api/catalog/');
          invalidate('/api/home-summary');
          if (current) pending.set(cacheKey, entry);
          catalogGeneration += 1;
          if (window.dispatchEvent && typeof CustomEvent !== 'undefined') window.dispatchEvent(new CustomEvent('uma-catalog-change'));
        }
        catalogBuild = musicBuild;
      }
      if (pending.get(cacheKey) === entry) {
        retain(cacheKey, data, maxAge, responseSize);
        pending.delete(cacheKey);
      }
      return data;
    }).catch(function (error) {
      if (pending.get(cacheKey) === entry) pending.delete(cacheKey);
      throw error;
    });
    entry.promise = promise.finally(function () {
      entry.settled = true;
      clearTimeout(timer);
    });
    pending.set(cacheKey, entry);
    return subscribe(entry, settings.signal);
  }

  // Each consumer owns its cancellation. The wire is shared until no consumers remain.
  function subscribe(entry, signal) {
    entry.subscribers += 1;
    return new Promise(function (resolve, reject) {
      let done = false;
      function finish(callback, value) {
        if (done) return;
        done = true;
        if (signal) signal.removeEventListener('abort', cancel);
        entry.subscribers -= 1;
        callback(value);
        if (!entry.subscribers && !entry.settled) entry.controller.abort();
      }
      function cancel() { finish(reject, new DOMException('Aborted', 'AbortError')); }
      if (signal) signal.addEventListener('abort', cancel, { once: true });
      entry.promise.then(function (data) { finish(resolve, data); }, function (error) { finish(reject, error); });
    });
  }

  function invalidate(prefix) {
    Array.from(resolved.keys()).forEach(function (key) {
      if (!prefix || String(key).indexOf(prefix) === 0) discard(key);
    });
    // Existing callers may finish; detaching prevents their obsolete result entering the cache.
    Array.from(pending.keys()).forEach(function (key) {
      if (!prefix || String(key).indexOf(prefix) === 0) pending.delete(key);
    });
  }

  window.UmaApi = Object.freeze({
    request, query, invalidate,
    hasRequested(path) {
      const key = requestKey(path);
      return pending.has(key) || resolved.has(key);
    }
  });
})();
