const fs = require('fs');
const path = require('path');
const { stableAlbumId: albumId } = require('./catalog-store');
const { replaceCurrent } = require('./replace-current');
const { spawnSync } = require('child_process');

// apply.js - 把待审核(pending.json)中已确认的候选并入 albums.json
// 用法: 先审阅 uma_tools/pending.json（删掉不要的项，或把 candidate 留空即跳过），再运行:
//   node uma_tools/apply.js
const ROOT = path.resolve(__dirname, '..');
const ALBUMS_JSON = path.join(ROOT, 'data', 'albums.json');
const PENDING_JSON = path.join(__dirname, 'pending.json');

const norm = (s) => String(s || '').replace(/[『』（）()\[\]「」・ー\u3000\s]/g, '').toLowerCase();

const originalAlbumsJson = fs.readFileSync(ALBUMS_JSON, 'utf8');
const albums = JSON.parse(originalAlbumsJson);
if (!fs.existsSync(PENDING_JSON)) { console.error('未找到 pending.json，先运行 scrape.js'); process.exit(1); }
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
    if (!replaceCurrent(file, temporary, expected)) throw new Error(file + ' 已更新，请重新应用');
  } finally { fs.rmSync(temporary, { force: true }); }
  return serialized;
}
if (added) {
  const writtenAlbumsJson = writeJson(ALBUMS_JSON, albums, originalAlbumsJson);
  const python = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
  const build = spawnSync(python, [path.join(__dirname, 'update_events.py'), '--music-only'], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  if (build.error || build.status !== 0) {
    if (fs.readFileSync(ALBUMS_JSON, 'utf8') === writtenAlbumsJson) {
      const restored = ALBUMS_JSON + '.rollback-' + process.pid;
      fs.writeFileSync(restored, originalAlbumsJson, 'utf8');
      try {
        if (!replaceCurrent(ALBUMS_JSON, restored, writtenAlbumsJson)) throw new Error('专辑已更新，保留新内容');
      } finally { fs.rmSync(restored, { force: true }); }
      console.error('目录重建失败，已回滚 albums.json，待审核记录保留以便重试。');
    } else {
      console.error('目录重建失败，但 albums.json 已被其他进程修改，保留协作者更新并等待重试。');
    }
    process.exitCode = 1;
    return;
  }
}
// 标记已应用并落盘
if (added || !report.appliedAt) {
  report.appliedAt = new Date().toISOString();
  report.applied = added;
  writeJson(PENDING_JSON, report, originalReport);
}

console.log('已并入新专辑:', added);
console.log('跳过(无候选):', skippedEmpty, ' 跳过(已存在):', skippedDup);
console.log('albums.json 现有专辑:', albums.length, '曲目:', albums.reduce((n, a) => n + (a.songs || []).length, 0));
console.log('音乐目录已同步，刷新专辑页面即可查看。');
