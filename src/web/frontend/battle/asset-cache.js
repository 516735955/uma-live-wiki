import { cancellationReason, checkCancelled, timeoutSignal } from '../request-signal.js';

const storeName = 'assets';
const capacity = 120 * 1024 * 1024;
// Keep the active session's hottest GLB/UMAC buffers out of IndexedDB. This
// avoids a second structured-clone round trip when the lobby actor is reused
// for the first question or when the user returns from a result screen.
const memoryCapacity = 48 * 1024 * 1024;
const downloadLimit = 256 * 1024 * 1024;
const cacheable = url => /\.(?:glb|umac)(?:[?#]|$)/i.test(url) || /\/api\/battle\/model\?id=/.test(url);
const now = () => performance.timeOrigin + performance.now();
function revisionedKey(url) {
  const revision = new URL(url, document.baseURI).searchParams.get('v')
    || document.querySelector('meta[name="uma-release"]')?.content
    || globalThis.__UMA_BATTLE_RELEASE__ || 'local';
  return `${url}#battle-release=${encodeURIComponent(revision)}`;
}

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let blockedTimer;
    const request = indexedDB.open('uma-battle-3d', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      const metadata = db.createObjectStore('usage', { keyPath: 'url' });
      metadata.createIndex('lastUsed', ['lastUsed', 'size']);
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, { keyPath: 'url' });
        return;
      }
      const keys = request.transaction.objectStore(storeName).index('lastUsed').openKeyCursor();
      keys.onsuccess = () => {
        const cursor = keys.result;
        if (!cursor) return;
        metadata.put({ url: cursor.primaryKey, lastUsed: cursor.key[0], size: cursor.key[1] });
        cursor.continue();
      };
    };
    request.onsuccess = () => {
      clearTimeout(blockedTimer);
      if (settled) return request.result.close();
      settled = true;
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(blockedTimer);
      if (settled) return;
      settled = true;
      reject(request.error);
    };
    request.onblocked = () => {
      clearTimeout(blockedTimer);
      blockedTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('3D 资源缓存暂不可用'));
      }, 3000);
    };
  });
}

export class BattleAssetCache {
  constructor({ indexedDB, fetcher = globalThis.fetch?.bind(globalThis), maxBytes = capacity } = {}) {
    this.memoryCache = new Map();
    this.memoryBytes = 0;
    this.indexedDB = indexedDB;
    this.fetcher = fetcher;
    this.maxBytes = maxBytes;
    this.pending = new Map();
  }

  async transaction(work, mode = 'readonly') {
    this.database ??= openDatabase(this.indexedDB ?? globalThis.indexedDB);
    try {
      const db = await this.database;
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction([storeName, 'usage'], mode);
        const store = transaction.objectStore(storeName);
        let result;
        work(store, value => { result = value; }, transaction.objectStore('usage'));
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } catch (error) {
      this.database = null;
      throw error;
    }
  }

  get(url) {
    if (!cacheable(url)) return Promise.resolve(null);
    return this.transaction((store, finish, usage) => {
      const request = store.get(url);
      request.onsuccess = () => {
        const entry = request.result;
        if (!entry) return finish(null);
        const stamp = usage.get(url);
        stamp.onsuccess = () => finish({ buffer: entry.buffer, stale: !stamp.result || now() - stamp.result.lastUsed > 3600000 });
      };
    }).then(entry => {
      if (entry?.stale) void this.transaction((_, finish, usage) => {
        const stamp = usage.get(url);
        stamp.onsuccess = () => {
          if (stamp.result) usage.put({ ...stamp.result, lastUsed: now() });
        };
      }, 'readwrite').catch(() => {});
      return entry?.buffer ?? null;
    }).catch(() => null);
  }

  put(url, buffer) {
    if (!cacheable(url) || !(buffer instanceof ArrayBuffer) || buffer.byteLength > this.maxBytes) return Promise.resolve();
    return this.transaction((store, finish, usage) => {
      const total = usage.get('@bytes');
      const old = usage.get(url);
      old.onsuccess = () => {
        const commit = size => {
          usage.put({ url: '@bytes', size });
          store.put({ url, buffer });
          usage.put({ url, size: buffer.byteLength, lastUsed: now() });
        };
        const evict = bytes => {
          let size = bytes + buffer.byteLength - (old.result?.size || 0);
          if (size <= this.maxBytes) return commit(size);
          const oldest = usage.index('lastUsed').openKeyCursor();
          oldest.onsuccess = () => {
            const cursor = oldest.result;
            if (!cursor || size <= this.maxBytes) return commit(size);
            if (cursor.primaryKey !== url) {
              size -= cursor.key[1];
              store.delete(cursor.primaryKey);
              usage.delete(cursor.primaryKey);
            }
            cursor.continue();
          };
        };
        if (total.result) return evict(total.result.size);
        const all = usage.getAll();
        all.onsuccess = () => evict(all.result.reduce((sum, row) => sum + row.size, 0));
      };
    }, 'readwrite').catch(() => {});
  }

  async invalidate(url) {
    const key = revisionedKey(url);
    this.memoryBytes -= this.memoryCache.get(key)?.byteLength || 0;
    this.memoryCache.delete(key);
    await this.transaction((store, finish, usage) => {
      store.delete(key);
      usage.delete(key);
      usage.delete('@bytes');
    }, 'readwrite').catch(() => {});
  }

  promote(url) {
    const request = this.pending.get(revisionedKey(String(url)));
    if (request) request.priority = 'high';
  }

  async load(url, { signal, priority } = {}) {
    const key = revisionedKey(String(url));
    checkCancelled(signal);
    let request = this.pending.get(key);
    if (!request) {
      const controller = new AbortController();
      request = { controller, users: 0, priority };
      request.promise = this.loadUnshared(String(url), key, controller.signal, request);
      this.pending.set(key, request);
    }
    if (priority === 'high') request.priority = 'high';
    request.users++;
    let cancel;
    try {
      if (!signal) return await request.promise;
      const aborted = new Promise((_, reject) => {
        cancel = () => reject(cancellationReason(signal));
        signal.addEventListener('abort', cancel, { once: true });
      });
      return await Promise.race([request.promise, aborted]);
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
      if (--request.users === 0) {
        if (this.pending.get(key) === request) this.pending.delete(key);
        if (signal?.aborted) request.controller.abort();
      }
    }
  }

  async loadUnshared(url, key, signal, request) {
    const hot = this.memoryCache.get(key);
    if (hot) {
      this.memoryCache.delete(key);
      this.memoryCache.set(key, hot);
      return hot;
    }
    let timeout;
    const cached = await Promise.race([this.get(key), new Promise(resolve => {
      timeout = setTimeout(() => resolve(null), 500);
    })]).finally(() => clearTimeout(timeout));
    checkCancelled(signal);
    if (cached) {
      this.remember(key, cached);
      return cached;
    }
    const response = await this.fetcher(url, { signal, priority: request.priority });
    if (!response.ok) throw new Error('3D 资源加载失败');
    const announced = Number(response.headers?.get?.('content-length'));
    if (announced > downloadLimit) {
      await response.body?.cancel();
      throw new Error('3D 资源文件过大');
    }
    let buffer;
    const size = Number(new URL(url, document.baseURI).searchParams.get('v')?.split('-').pop());
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      const parts = [];
      let loaded = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.length;
        if (loaded > downloadLimit) {
          await reader.cancel();
          throw new Error('3D 资源文件过大');
        }
        if (size > 0 && request.priority === 'high')
          window.dispatchEvent(new CustomEvent('uma-model-progress', { detail: { url, fraction: Math.min(1, loaded / size) } }));
      }
      buffer = await new Blob(parts).arrayBuffer();
    } else buffer = await response.arrayBuffer();
    checkCancelled(signal);
    if (buffer.byteLength > downloadLimit) throw new Error('3D 资源文件过大');
    if (buffer.byteLength <= this.maxBytes) {
      this.remember(key, buffer);
      void this.put(key, buffer);
    }
    return buffer;
  }

  remember(key, buffer) {
    if (buffer.byteLength > memoryCapacity) return;
    this.memoryBytes -= this.memoryCache.get(key)?.byteLength || 0;
    this.memoryCache.delete(key);
    this.memoryCache.set(key, buffer);
    this.memoryBytes += buffer.byteLength;
    while (this.memoryBytes > memoryCapacity) {
      const oldest = this.memoryCache.keys().next().value;
      this.memoryBytes -= this.memoryCache.get(oldest).byteLength;
      this.memoryCache.delete(oldest);
    }
  }
}

const battleAssetCache = new BattleAssetCache();
export const prioritizeBattleAsset = url => battleAssetCache.promote(url);
export const invalidateBattleAsset = url => battleAssetCache.invalidate(url);
export const loadBattleAsset = (url, options) => battleAssetCache.load(url, options);
export function prefetchBattleAsset(url, { timeoutMs, ...options } = {}) {
  if (timeoutMs && !options.signal) options.signal = timeoutSignal(timeoutMs);
  return battleAssetCache.load(url, options).then(() => undefined);
}
