import { transfer } from './connection.js';

const { ref, computed } = Vue;
const galleries = new Map();

async function pictures(id, signal) {
  const key = String(id);
  if (galleries.has(key)) return galleries.get(key);
  const response = await transfer('/api/character-gallery?id=' + encodeURIComponent(key) + '&view=stickers', { signal, limit: 5000, decode: r => r.json() });
  const rows = response.entries || [];
  if (galleries.size >= 12) galleries.delete(galleries.keys().next().value);
  galleries.set(key, rows);
  return rows;
}
function sticker(entries, costumeId) {
  if (!costumeId) return;
  const images = entries.filter(e => e.category === 'chibi' && String(e.costumeId) === String(costumeId));
  return images.find(e => String(e.pose) === '0011') || images[0];
}
export function useAlbum({ home, request, find, tell }) {
  const page = ref(null);
  const query = ref('');
  const mode = ref('all');
  const preview = ref(null);
  const albums = ref(null);
  const loading = ref(false);
  const failed = ref(false);
  const photoLoaded = ref(false);
  const photoFailed = ref(false);
  const photoRetry = ref(0);
  const sample = ref(0);
  const active = ref(null);
  const demoController = ref(null);
  const unlocked = computed(() => home.value?.mine?.discoveries || {});
  const entry = computed(() => unlocked.value[page.value] || {});
  const progress = computed(() => Object.values(unlocked.value).reduce((progress, row) => {
    progress.parts += row.parts?.length || 0;
    progress.looks += row.outfits?.length || 0;
    return progress;
  }, { parts: 0, looks: 0 }));
  const roster = computed(() => {
    const rows = query.value.trim()
      ? find(query.value).map(hit => hit.row)
      : (home.value?.roster || []);
    return rows.filter(c => mode.value === 'all' || (mode.value === 'found') === !!unlocked.value[c.id]);
  });
  const outfits = computed(() => (albums.value?.outfits || []).flatMap(o => {
    if (!Array.isArray(entry.value.outfits) || !entry.value.outfits.some(id => String(id) === String(o.id))) return [];
    const image = sticker(albums.value.photos || [], String(o.id))?.url || o.full;
    return [{ ...o, got: true, thumb: image, image }];
  }));
  function resetPhoto() { photoLoaded.value = false; photoFailed.value = false; photoRetry.value = 0; }
  function openPhoto(url, thumb = '') { if (url) { resetPhoto(); preview.value = { kind: 'photo', url, thumb: thumb && thumb !== url ? thumb : '' }; } }
  function onPhotoLoad({ target }) { if (target?.isConnected && target.naturalWidth) { photoLoaded.value = true; photoFailed.value = false; } }
  function onPhotoError() { photoLoaded.value = false; photoFailed.value = true; }
  function retryPreview() {
    if (preview.value?.kind === 'part') {
      demonstrate(preview.value.type, preview.value.character);
      return;
    }
    if (preview.value?.url) {
      photoFailed.value = false;
      photoLoaded.value = false;
      photoRetry.value++;
    }
  }
  function clearFilters() { query.value = ''; mode.value = 'all'; }
  function closePreview() {
    demoController.value?.abort();
    demoController.value = null;
    preview.value = null;
    resetPhoto();
  }
  async function demonstrate(type, character) {
    if (!entry.value.parts?.some(part => String(part) === String(type))) return;
    demoController.value?.abort();
    const controller = demoController.value = new AbortController();
    sample.value = 0;
    preview.value = { kind: 'part', type, character, loading: true };
    try {
      const result = await request('example', { type, character }, null, controller.signal);
      if (controller.signal.aborted) return;
      preview.value = { kind: 'part', type, character, sample: 0, ...result };
    } catch (error) {
      if (!controller.signal.aborted) {
        preview.value = null;
        tell?.(error.message || '部位预览加载失败，请重试');
      }
    }
  }
  function close() { active.value?.abort(); active.value = null; closePreview(); page.value = null; albums.value = null; }
  async function open(id) {
    close(); page.value = id; const controller = active.value = new AbortController(); loading.value = true; failed.value = false;
    try {
      const [options, photos] = await Promise.all([
        request('album', { character: id }, null, controller.signal),
        pictures(id, controller.signal).catch(() => []),
      ]);
      if (!controller.signal.aborted) albums.value = { ...options, photos };
    } catch (error) {
      if (!controller.signal.aborted) { failed.value = true; tell?.(error.message || '图鉴加载失败，请重试'); }
    } finally { if (!controller.signal.aborted) loading.value = false; }
  }
  return Vue.reactive({
    page, query, mode, preview, albums, loading, failed,
    entry, progress, roster, outfits, sample,
    photoLoaded, photoFailed, photoRetry,
    open, close, demonstrate,
    openPhoto, closePreview,
    onPhotoLoad, onPhotoError, retryPreview, clearFilters,
  });
}
