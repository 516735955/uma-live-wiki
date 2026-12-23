const path = require('node:path');
const fs = require('node:fs');

const DEFAULT_ROOT = '/var/www/umamusume/shared/character_assets';
const CATEGORIES = new Set(['stand', 'support', 'story', 'valentines', '1koma', 'socials', 'anime', 'chibi', 'stamp']);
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
    version: /(?:\(\s*en\s*\)|[-_]en(?:[-_.]|$))/i.test(`${entry.source_file || ''} ${entry.caption || ''}`) ? 'en' : 'original',
    variantKey: String(entry.source_file || entry.caption || entry.source_key || entry.path || '').replace(/\s*\(\s*en\s*\)\s*/ig, ' ').replace(/\.[a-z0-9]+$/i, '').trim().toLowerCase(),
    // Thumb requests use the existing bounded local preview cache; full-size
    // lightbox requests keep the original immutable source.
    thumb: imageUrl(entry.path, 480),
    url: imageUrl(entry.path),
  };
}

exports.createService = function createCharacterGalleryService(options = {}) {
  const root = path.resolve(options.root || process.env.UMA_CHARACTER_ASSETS_DIR || DEFAULT_ROOT);
  const previewImage = options.previewImage;
  const manifestFile = path.join(root, 'manifest.json');
  let cache = { stamp: '', data: null, approved: new Map(), byCharacter: new Map() };
  async function manifest() {
    const stat = await fs.promises.stat(manifestFile);
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    if (cache.data && cache.stamp === stamp) return cache;
    const parsed = JSON.parse(await fs.promises.readFile(manifestFile, 'utf8'));
    const data = parsed && parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
    const approved = new Map();
    const byCharacter = new Map();
    for (const entry of Object.values(data)) {
      const relative = entry && typeof entry.path === 'string' ? entry.path : '';
      const extension = path.extname(relative).slice(1).toLowerCase();
      if (!relative || !Array.isArray(entry.char_ids) || !entry.char_ids.length || !MIME[extension]) continue;
      // Anniversary story stills are also supplied as generic game assets.
      if (entry.category === 'stand' && /anniversary story/i.test(entry.source_file)) entry.category = 'story';
      approved.set(relative, entry);
      for (const characterId of entry.char_ids) {
        const key = String(characterId).toLowerCase();
        if (!byCharacter.has(key)) byCharacter.set(key, []);
        byCharacter.get(key).push(entry);
      }
    }
    cache = { stamp, data, approved, byCharacter };
    return cache;
  }
  function imageUrl(relative, width) { return '/api/character-gallery/image?path=' + encodeURIComponent(relative) + (width ? '&w=' + encodeURIComponent(width) : ''); }
  async function handle(req, res, params, sendJson) {
    try {
      if (params.has('path')) {
        const file = safeAssetPath(root, params.get('path'));
        const gallery = await manifest();
        const relative = params.get('path');
        const approvedEntry = gallery.approved.get(relative);
        if (!file || !approvedEntry || !fs.existsSync(file)) return sendJson(res, 404, { error: 'gallery image not found' });
        const extension = path.extname(file).slice(1).toLowerCase();
        const stat = await fs.promises.lstat(file);
        if (!stat.isFile()) return sendJson(res, 404, { error: 'gallery image not found' });
        const width = params.get('w');
        if (width && previewImage) {
          const preview = await previewImage(approvedEntry.sha256 || relative, width, () => fs.promises.readFile(file), { ifNoneMatch: req.headers['if-none-match'] });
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
      const entries = (gallery.byCharacter.get(id) || []).filter(entry => !category || entry.category === category);
      return sendJson(res, 200, { characterId: id, entries: entries.map(entry => entryView(entry, imageUrl)) }, { cacheControl: 'public, max-age=300, must-revalidate' });
    } catch (error) {
      if (/invalid preview width/i.test(error.message || '')) return sendJson(res, 400, { error: 'invalid preview width' });
      if (params.has('path')) return sendJson(res, error.code === 'ENOENT' ? 404 : 503, { error: 'gallery image unavailable' });
      if (error.code === 'ENOENT') return sendJson(res, 200, { characterId: params.get('id') || '', entries: [] }, { cacheControl: 'public, max-age=60' });
      return sendJson(res, 503, { error: 'character gallery unavailable' });
    }
  }
  return { handle };
};
