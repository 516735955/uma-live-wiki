// Discover official releases and prepare NetEase matches for review.
// Usage: node pipelines/collectors/scrape.js
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ALBUMS_JSON = path.join(ROOT, 'data', 'sources/music/albums.json');
const PENDING_JSON = path.join(ROOT, 'data', 'overrides', 'pending.json');
const PREVIEW_MD = path.join(ROOT, 'data', 'overrides', 'pending-preview.md');

const MICROCMS_URL = 'https://6azuq3sitt-aw4monxblm4y4x0oos66.microcms.io/api/v1/goods';
const MICROCMS_KEY = 'xCZfLPNnbazeFHih87prlh1pomFsB1LFq6qZ';
const NETEASE_SEARCH = 'https://music.163.com/api/search/get/web';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, opts = {}, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(25000) });
      if (r.status === 200) return await r.json();
      if (r.status === 429) {
        if (i === tries) throw new Error('HTTP 429: source rate limit exhausted after ' + tries + ' attempts');
        await sleep(1200 * i); continue;
      }
      throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (i === tries) throw e;
      await sleep(800 * i);
    }
  }
}

function norm(s) {
  return String(s || '').replace(/[『』（）()\[\]「」・ー\u3000\s]/g, '').toLowerCase();
}
// Ignore packaging only. Keep season numbers and recording versions.
function normKey(s) {
  return norm(s).replace(/op主題歌|ed主題歌|【通常盤】|【bd付限定盤】|【bd版】/gi, '');
}
const versionKey = (title) => (norm(title).match(/season\d+|(?:20\d\d)?remaster(?:ed)?(?:version)?|remix/g) || []).join('|');
function scoreAlbum(title, name) {
  if (versionKey(title) !== versionKey(name)) return 0;
  if ((title.normalize('NFKC').match(/\d+/g) || []).join('|') !== (name.normalize('NFKC').match(/\d+/g) || []).join('|')) return 0;
  const target = normKey(title), candidate = normKey(name);
  if (target && candidate === target) return 100;
  return target.length >= 8 && candidate.length >= 8 && (target.includes(candidate) || candidate.includes(target)) ? 80 : 0;
}
function dateOf(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(d).map(({type, value}) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

async function getOfficialGoods() {
  const items = [];
  let offset = 0;
  const limit = 100;
  for (;;) {
    const q = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      fields: 'id,title,image',
      filters: 'category[equals]music'
    });
    const j = await fetchJson(MICROCMS_URL + '?' + q.toString(), {
      headers: { 'user-agent': UA, 'X-MICROCMS-API-KEY': MICROCMS_KEY }
    });
    items.push(...(j.contents || []));
    if (!j.contents || j.contents.length < limit || (Number.isInteger(j.totalCount) && items.length >= j.totalCount)) break;
    offset += limit;
  }
  return items;
}

// Retry NetEase throttling when HTTP 200 contains application code 405.
async function neteaseJson(url, opts) {
  for (let i = 0; i < 4; i++) {
    const j = await fetchJson(url, opts);
    if (j && j.code === 405) { await sleep(5000 + 3000 * i); continue; }
    return j;
  }
  return { code: 405 };
}

async function neteaseSearchAlbum(title) {
  const q = new URLSearchParams({ s: title, type: '10', limit: '5' });
  const j = await neteaseJson(NETEASE_SEARCH + '?' + q.toString(), {
    headers: { 'user-agent': UA, 'referer': 'https://music.163.com/' }
  });
  const albums = (j.result && j.result.albums) || [];
  let best = null, bestScore = 0, bestIds = new Set();
  for (const a of albums) {
    const score = scoreAlbum(title, a.name);
    if (score > bestScore) { bestScore = score; best = a; bestIds = new Set([a.id]); }
    else if (score === bestScore && score > 0) bestIds.add(a.id);
  }
  return bestIds.size === 1 ? { best, score: bestScore } : { best: null, score: 0 };
}

async function neteaseAlbumDetail(album) {
  const j = await neteaseJson('https://music.163.com/api/album/' + album.id, {
    headers: { 'user-agent': UA, 'referer': 'https://music.163.com/' }
  });
  if (!j || !j.album) return null;
  const tracks = (j.album.songs) || [];
  return {
    name: j.album.name || album.name,
    cover: (album.picUrl || album.blurPicUrl || ''),
    release: dateOf(j.album.publishTime),
    company: j.album.company || '',
    tracks: tracks.map((t) => ({
      name: t.name,
      artist: (t.ar || t.artists || []).map((a) => a.name).join('/'),
      id: t.id,
      duration: t.dt || t.duration || 0
    }))
  };
}

function buildCandidate(official, det) {
  const cover = det.cover || (official.image && official.image.url) || '';
  return {
    name: det.name,
    count: det.tracks.length + ' 曲',
    cover: cover,
    release: det.release || '',
    company: det.company || '',
    songs: det.tracks.map((t) => ({
      name: t.name,
      artist: t.artist,
      url: /^[1-9][0-9]*$/.test(String(t.id || '')) ? '/api/audio?track=' + t.id : '',
      ...(/^[1-9][0-9]*$/.test(String(t.id || '')) ? { netease_id: String(t.id) } : {}),
      ...(t.duration ? { duration_ms: t.duration } : {}),
      pic: cover
    }))
  };
}

async function main() {
  console.log('Reading the album source ...');
  const existing = JSON.parse(fs.readFileSync(ALBUMS_JSON, 'utf8'));
  const existingNames = existing.map((a) => normKey(a.name));

  console.log('Fetching official music releases ...');
  const goods = await getOfficialGoods();
  console.log('Official CD entries:', goods.length);

  const pending = [];
  const skipped = [];
  let found = 0, missing = 0;
  function isAlreadyInStock(key) {
    if (key.length < 12) return existingNames.includes(key);
    return existingNames.some((e) => {
      if (e === key || versionKey(e) !== versionKey(key)) return e === key;
      const index = e.indexOf(key);
      if (index < 0) return false;
      return !/[0-9]/.test(e[index - 1] || '') && !/[0-9]/.test(e[index + key.length] || '');
    });
  }
  for (const g of goods) {
    const title = g.title;
    if (!title) continue;
    const key = normKey(title);
    if (isAlreadyInStock(key)) { skipped.push(title); continue; }
    found++;
    console.log('New candidate:', title);
    let neteaseBest, det = null, lookupFailed = false;
    try {
      neteaseBest = await neteaseSearchAlbum(title);
      await sleep(300);
      if (neteaseBest.best && neteaseBest.score >= 50) {
        det = await neteaseAlbumDetail(neteaseBest.best);
        await sleep(300);
      }
    } catch (e) {
      lookupFailed = true;
      console.log('  NetEase lookup failed:', e.message);
    }
    if (det && det.tracks.length) {
      const candidate = buildCandidate(g, det);
      pending.push({
        source: '官网: ' + title,
        neteaseMatch: det.name,
        matchScore: neteaseBest.score,
        candidate: candidate
      });
    } else {
      missing++;
      pending.push({ source: '官网: ' + title, neteaseMatch: lookupFailed ? '(网易云请求失败，待重试)' : '(未匹配到网易云专辑)', retry: lookupFailed, matchScore: 0, candidate: null });
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    totalOfficial: goods.length,
    newFound: pending.length,
    skippedAlreadyExists: skipped.length,
    candidates: pending
  };
  fs.writeFileSync(PENDING_JSON, JSON.stringify(report, null, 2), 'utf8');

  // Write a review copy.
  let md = '# 待审核新专辑\n\n生成时间: ' + report.generatedAt + '\n';
  md += '官网CD总数: ' + report.totalOfficial + '，已在库: ' + report.skippedAlreadyExists + '，New candidates: ' + report.newFound + '\n\n';
  pending.forEach((p, i) => {
    md += '## ' + (i + 1) + '. ' + p.source.replace('官网: ', '') + '\n';
    md += '- 网易云匹配: ' + p.neteaseMatch + '（匹配度 ' + p.matchScore + '）\n';
    if (p.candidate) {
      const c = p.candidate;
      md += '- 发售: ' + (c.release || '?') + '　发行: ' + (c.company || '?') + '　曲数: ' + c.songs.length + '\n';
      md += '- 封面: ' + c.cover + '\n';
      md += '- 曲目: ' + c.songs.map((s) => s.name).join(' / ') + '\n';
    } else {
      md += '- ⚠ 无网易云条目，需人工补全\n';
    }
    md += '\n';
  });
  fs.writeFileSync(PREVIEW_MD, md, 'utf8');

  console.log('\n===== Results =====');
  console.log('Already present:', skipped.length);
  console.log('New candidates:', pending.length, '(matched:' + (pending.length - missing) + ', unmatched:' + missing + ')');
  console.log('Pending: ' + PENDING_JSON);
  console.log('Preview: ' + PREVIEW_MD);
}
module.exports = { normKey, scoreAlbum, buildCandidate, fetchJson, neteaseSearchAlbum };
if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
