const fs = require('fs');
const path = require('path');
const { stableAlbumId: albumId } = require('../../src/server/catalog-store.js');
const { replaceCurrent } = require('../../src/server/replace-current.js');
const { spawnSync } = require('child_process');

// Apply reviewed entries to the music source.
// Review data/overrides/pending.json. Remove rejected entries or leave their candidate blank.
//   node pipelines/maintenance/apply.js
const ROOT = path.resolve(__dirname, '../..');
const ALBUMS_JSON = path.join(ROOT, 'data', 'sources/music/albums.json');
const PENDING_JSON = path.join(ROOT, 'data/overrides/pending.json');

const norm = (s) => String(s || '').replace(/[『』（）()\[\]「」・ー\u3000\s]/g, '').toLowerCase();

const originalAlbumsJson = fs.readFileSync(ALBUMS_JSON, 'utf8');
const albums = JSON.parse(originalAlbumsJson);
if (!fs.existsSync(PENDING_JSON)) { console.error('Missing pending.json. Run npm run scrape first.'); process.exit(1); }
const originalReport = fs.readFileSync(PENDING_JSON, 'utf8');
const report = JSON.parse(originalReport);

const names = new Set(albums.map((a) => norm(a.name)));
let added = 0, skippedEmpty = 0, skippedDup = 0;

for (const p of report.candidates || []) {
  const c = p.candidate;
  if (!c || !c.name) { skippedEmpty++; continue; }
  if (names.has(norm(c.name))) { skippedDup++; continue; }
  c.id = albumId(c);
  albums.push(c);
  names.add(norm(c.name));
  added++;
}

function writeJson(file, value, expected) {
  const temporary = file + '.tmp-' + process.pid;
  const serialized = JSON.stringify(value, null, 2);
  fs.writeFileSync(temporary, serialized, { encoding: 'utf8', mode: 0o644 });
  try {
    if (!replaceCurrent(file, temporary, expected)) throw new Error(file + ' changed. Reapply the update.');
  } finally { fs.rmSync(temporary, { force: true }); }
  return serialized;
}
if (added) {
  const writtenAlbumsJson = writeJson(ALBUMS_JSON, albums, originalAlbumsJson);
  const python = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
  const build = spawnSync(python, [path.join(__dirname, '..', 'builders', 'update_events.py'), '--music-only'], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  if (build.error || build.status !== 0) {
    if (fs.readFileSync(ALBUMS_JSON, 'utf8') === writtenAlbumsJson) {
      const restored = ALBUMS_JSON + '.rollback-' + process.pid;
      fs.writeFileSync(restored, originalAlbumsJson, 'utf8');
      try {
        if (!replaceCurrent(ALBUMS_JSON, restored, writtenAlbumsJson)) throw new Error('Kept concurrent album edits');
      } finally { fs.rmSync(restored, { force: true }); }
      console.error('Build failed. Restored the album source and kept pending entries for retry.');
    } else {
      console.error('Build failed. Kept concurrent album edits for retry.');
    }
    process.exitCode = 1;
    return;
  }
}
// Record the completed application.
if (added || !report.appliedAt) {
  report.appliedAt = new Date().toISOString();
  report.applied = added;
  writeJson(PENDING_JSON, report, originalReport);
}

console.log('New albums added:', added);
console.log('跳过(无候选):', skippedEmpty, ' 跳过(已存在):', skippedDup);
console.log('Total albums:', albums.length, 'Tracks:', albums.reduce((n, a) => n + (a.songs || []).length, 0));
console.log('音乐目录已同步，刷新专辑页面即可查看。');
