const path = require('node:path');
const fs = require('node:fs');
const { createLabels } = require('./gallery-labels.js');

const DEFAULT_ROOT = '/var/www/umamusume/shared/character_assets';
const CATEGORIES = new Set(['stand', 'support', 'story', 'valentines', '1koma', 'socials', 'anime', 'chibi', 'stamp', 'merch', 'other']);
const MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif' };

function safeAssetPath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\0')) return null;
  const clean = relative.replaceAll('\\', '/');
  if (clean.startsWith('/') || clean.split('/').some(part => !part || part === '.' || part === '..')) return null;
  const resolved = path.resolve(root, clean);
  const base = path.resolve(root) + path.sep;
  return resolved.startsWith(base) ? resolved : null;
}

function entryView(entry, imageUrl) {
  const category = CATEGORIES.has(entry.category) ? entry.category : 'other';
  const stem = String(entry.asset_stem || '');
  const costumeMatch = stem.match(/_(\d{6})(?:_(\d{4}))?$/);
  return {
    id: entry.source_key || entry.path,
    category,
    charIds: Array.isArray(entry.char_ids) ? entry.char_ids : [],
    costumeId: costumeMatch?.[1] || null,
    pose: costumeMatch?.[2] || null,
    caption: entry.caption || '',
    width: entry.width || 0,
    height: entry.height || 0,
    format: entry.format || entry.orig_format || '',
    spoiler: category === 'story',
    source: entry.source || '',
    sourceUrl: entry.source_url || (entry.source === 'umamusu' && entry.source_file
      ? 'https://umamusu.wiki/File:' + encodeURIComponent(entry.source_file.replaceAll(' ', '_')) : ''),
    sourceFile: entry.source_file || '',
    version: /(?:\(\s*en\s*\)|[ _-]en[._-]|\dgl\.)/i.test(`${entry.source_file || ''} ${entry.caption || ''}`) ? 'en' : 'original',
    variantKey: String(entry.source_file || entry.caption || entry.source_key || entry.path || '').replace(/\s*\(\s*en\s*\)\s*/ig, ' ').replace(/\.[a-z0-9]+$/i, '').trim().toLowerCase(),
    // Thumb requests use the existing bounded local preview cache; full-size
    // lightbox requests keep the original immutable source.
    thumb: imageUrl(entry, category === 'stamp' && entry.width <= 160 ? 160 : 480),
    url: imageUrl(entry),
  };
}

exports.createService = function createCharacterGalleryService(options = {}) {
  const root = path.resolve(options.root || process.env.UMA_CHARACTER_ASSETS_DIR || DEFAULT_ROOT);
  const previewImage = options.previewImage;
  const manifestFile = path.join(root, 'manifest.json');
  let cache = { stamp: '', approved: new Map(), byCharacter: new Map() };
  let pending;
  async function manifest() {
    if (pending) return pending;
    pending = refresh().catch(error => {
      if (cache.stamp) return cache;
      throw error;
    }).finally(() => { pending = null; });
    return pending;
  }
  async function refresh() {
    const stat = await fs.promises.stat(manifestFile);
    const stamp = [stat.ino, stat.mtimeMs, stat.size].join(':');
    if (cache.stamp === stamp) return cache;
    const parsed = JSON.parse(await fs.promises.readFile(manifestFile, 'utf8'));
    const data = parsed?.entries;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('invalid gallery manifest');
    const approved = new Map();
    const byCharacter = new Map();
    for (const entry of Object.values(data)) {
      const relative = entry && typeof entry.path === 'string' ? entry.path : '';
      const extension = path.extname(relative).slice(1).toLowerCase();
      if (!relative || !Array.isArray(entry.char_ids) || !entry.char_ids.length || !MIME[extension]) continue;
      // Anniversary story stills are also supplied as generic game assets.
      if (entry.category === 'stand' && /anniversary story/i.test(entry.source_file)) entry.category = 'story';
      approved.set(relative, entry);
      // A cached gallery can still request the previous edition after an upgrade.
      if (entry.source === 'official' && entry.previous_path && !approved.has(entry.previous_path)) {
        approved.set(entry.previous_path, entry);
      }
      for (const characterId of entry.char_ids) {
        const key = String(characterId).toLowerCase();
        if (!byCharacter.has(key)) byCharacter.set(key, []);
        byCharacter.get(key).push(entry);
      }
    }
    cache = { stamp, approved, byCharacter, labels: new WeakMap(), describe: createLabels(parsed) };
    return cache;
  }
  function imageUrl(entry, width) {
    return '/api/character-gallery/image?path=' + encodeURIComponent(entry.path)
      + (entry.sha256 ? '&v=' + entry.sha256.slice(0, 12) : '') + (width ? '&w=' + width : '');
  }
  async function standPortraits() {
    const gallery = await manifest();
    if (gallery.portraits) return gallery.portraits;
    const portraits = new Map();
    for (const [id, entries] of gallery.byCharacter) {
      const looks = {};
      for (const entry of entries) {
        if (entry.category !== 'stand' || entry.char_ids.length !== 1 || entry.approved === false) continue;
        const match = /^chara_stand_(\d{4})_(\d{6})$/.exec(entry.asset_stem);
        if (!match) continue;
        const [, character, outfit] = match;
        // Use the summer uniform when both seasons are present.
        if (outfit === '000002' || (outfit === '000005' && !looks.schoolHD)) looks.schoolHD = imageUrl(entry);
        if (outfit === character + '01') looks.costumeHD = imageUrl(entry);
      }
      portraits.set(id, looks);
    }
    gallery.portraits = portraits;
    return portraits;
  }
  function galleryView(entry, gallery) {
    let label = gallery.labels.get(entry);
    if (!label) {
      label = gallery.describe(entry);
      gallery.labels.set(entry, label);
    }
    const { id, category, sourceUrl, version, width, height, thumb, url, spoiler } = entryView(entry, imageUrl);
    return { id, category, sourceUrl, version, width, height, thumb, url, spoiler,
      ...(entry.visual_kind ? { visual: entry.visual_kind } : {}), ...label };
  }
  async function handle(req, res, params, sendJson) {
    try {
      if (params.has('path')) {
        const gallery = await manifest();
        const relative = params.get('path');
        const approvedEntry = gallery.approved.get(relative);
        const file = safeAssetPath(root, approvedEntry?.path);
        if (!file) return sendJson(res, 404, { error: 'gallery image not found' });
        const extension = path.extname(file).slice(1).toLowerCase();
        const stat = await fs.promises.lstat(file);
        if (!stat.isFile()) return sendJson(res, 404, { error: 'gallery image not found' });
        const width = params.get('w');
        if (width && previewImage) {
          const controller = new AbortController();
          const cancel = () => controller.abort();
          res.once('close', cancel);
          const preview = await previewImage(approvedEntry.sha256 || relative, width, () => fs.promises.readFile(file), {
            ifNoneMatch: req.headers['if-none-match'], signal: controller.signal,
          }).finally(() => res.off('close', cancel));
          if (res.destroyed) return;
          if (preview.etag && req.headers['if-none-match'] === preview.etag) {
            res.writeHead(304, { ETag: preview.etag, 'Cache-Control': 'public, max-age=86400, immutable' });
            return res.end();
          }
          res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': preview.bytes.length, ETag: preview.etag, 'Cache-Control': 'public, max-age=86400, immutable' });
          return res.end(preview.bytes);
        }
        res.writeHead(200, { 'Content-Type': MIME[extension] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'public, max-age=86400, immutable' });
        const stream = fs.createReadStream(file);
        stream.on('error', () => { if (!res.writableEnded) res.destroy(); });
        return stream.pipe(res);
      }
      const id = String(params.get('id') || '').toLowerCase();
      if (!/^[a-z0-9_-]{1,80}$/.test(id)) return sendJson(res, 400, { error: 'invalid character id' });
      const category = params.get('category');
      if (category && !CATEGORIES.has(category)) return sendJson(res, 400, { error: 'invalid gallery category' });
      const gallery = await manifest();
      const view = params.get('view');
      const rows = (gallery.byCharacter.get(id) || []).filter(entry =>
        (!category || entry.category === category) && (view !== 'stickers' || ['stamp', 'chibi'].includes(entry.category)));
      const entries = view === 'gallery'
        ? rows.map(row => galleryView(row, gallery)).sort((a,b) =>
          (b.published || '').localeCompare(a.published || '') ||
          a.title.localeCompare(b.title, 'zh-Hans') ||
          Number(a.version === 'en') - Number(b.version === 'en') || a.id.localeCompare(b.id))
        : rows.map(row => entryView(row, imageUrl));
      return sendJson(res, 200, { characterId: id, entries }, { cacheControl: 'public, max-age=300, must-revalidate' });
    } catch (error) {
      if (res.destroyed) return;
      if (/invalid preview width/i.test(error.message || '')) return sendJson(res, 400, { error: 'invalid preview width' });
      if (params.has('path')) return sendJson(res, error.code === 'ENOENT' ? 404 : 503, { error: 'gallery image unavailable' });
      if (error.code === 'ENOENT') return sendJson(res, 200, { characterId: params.get('id') || '', entries: [] }, { cacheControl: 'public, max-age=60' });
      return sendJson(res, 503, { error: 'character gallery unavailable' });
    }
  }
  return { handle, standPortraits };
};
