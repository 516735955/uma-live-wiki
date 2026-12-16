'use strict';

// Daily reconciliation for the frozen 138-character game roster. It only adds
// unique outfits (racewear + signature), portraits, and inactive animation
// inventory for allowlisted characters. Public outfit designs, new characters,
// and new models for the 17 self-pick-only characters are reported, never
// silently promoted into the game.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { writeOne } = require('./prepare-stage-models.js');

const ASSETS = process.env.UMA_BATTLE_ASSETS_DIR || '/var/www/umamusume/shared/assets/battle';
const DATA = path.resolve(__dirname, '../../data/sources/battle');
const MANIFESTS = path.join(ASSETS, '_manifests');
const UA = { 'User-Agent': 'uma-live-wiki/battle-assets' };
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => {
  const tmp = file + '.new';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
  fs.renameSync(tmp, file);
};
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const log = (...args) => console.log(new Date().toISOString(), ...args);

async function getJson(url) {
  const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + url);
  return response.json();
}

async function download(url, target, validate) {
  if (fs.existsSync(target) && fs.statSync(target).size > 0 && (!validate || validate(target))) return false;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const part = target + '.part';
  const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body) throw new Error('HTTP ' + response.status + ' ' + url);
  const chunks = [];
  for await (const chunk of response.body) chunks.push(chunk);
  await fsp.writeFile(part, Buffer.concat(chunks));
  if (validate && !validate(part)) { await fsp.unlink(part); throw new Error('invalid ' + url); }
  await fsp.rename(part, target);
  return true;
}

function validGlb(file, character) {
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'glTF') return false;
    const json = JSON.parse(buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12)));
    return json.extras?.chara === character && Number.isInteger(json.extras.dress) &&
      Math.floor(json.extras.dress / 100) === character;
  } catch { return false; }
}

function validPng(file) {
  try {
    const buffer = fs.readFileSync(file);
    return buffer.toString('ascii', 1, 4) === 'PNG' && buffer.readUInt32BE(16) === 512 && buffer.readUInt32BE(20) === 512;
  } catch { return false; }
}

function validUmach(file) {
  try { const buffer = fs.readFileSync(file); return buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'UMAC'; }
  catch { return false; }
}

async function main() {
  await fsp.mkdir(MANIFESTS, { recursive: true });
  const allow = read(path.join(DATA, 'allowlists.json'));
  const manifest = read(path.join(DATA, 'model-manifest.json'));
  const portraits = read(path.join(DATA, 'portrait-sources.json'));
  const published = fs.existsSync(path.join(MANIFESTS, 'published.json')) ? read(path.join(MANIFESTS, 'published.json')) : {};
  const additionsFile = path.join(MANIFESTS, 'additions.json');
  const additions = fs.existsSync(additionsFile) ? read(additionsFile) : {};
  const stateFile = path.join(MANIFESTS, 'catalog-state.json');
  const state = fs.existsSync(stateFile) ? read(stateFile) : { version: 1, entries: {} };
  const allowPlayable = new Set(allow.playableUma);
  const allowSelf = new Set(allow.selfPickUma);
  const [models, anims, live, version] = await Promise.all([
    getJson('https://umadle.me/models/index.json'), getJson('https://umadle.me/anims/index.json'),
    getJson('https://uma.0xcjy.top/data/live/catalog.json'),
    getJson('https://uma.0xcjy.top/data/_version.json').catch(() => ({ version: '' })),
  ]);
  const counts = new Map();
  const parsed = [];
  for (const name of models) {
    const match = /^([0-9]{4}) (.+?) - (.+)$/.exec(name);
    if (!match || /[\\/]/.test(name)) continue;
    counts.set(match[3], (counts.get(match[3]) || 0) + 1);
    parsed.push({ num: Number(match[1]), outfit: match[3], name });
  }
  const unique = new Set([...counts].filter(([, count]) => count < 100).map(([outfit]) => outfit));
  const numToId = new Map(manifest.characters.map(row => [row.chara_num_id, row.character_id]));
  const present = new Set();
  for (const row of manifest.models) for (const variant of row.variants) present.add(row.character_id + '\u0000' + variant.outfit);
  for (const row of published.models || []) for (const variant of row.variants) present.add(row.character_id + '\u0000' + variant.outfit);
  const publishedCount = present.size;
  // Keep pending downloads, but never append a new outfit to an already published batch.
  const additionsRows = (additions.models || []).map(row => ({ ...row, variants: row.variants.filter(
    variant => !present.has(row.character_id + '\u0000' + variant.outfit)) })).filter(row => row.variants.length);
  for (const row of additionsRows) for (const variant of row.variants) present.add(row.character_id + '\u0000' + variant.outfit);
  const report = { time: new Date().toISOString(), sourceVersion: version.version || '', stock: {}, discovered: 0,
    added: 0, replaced: 0, failed: 0, missing: 0, outside: [], netBytes: 0, diskFree: 0, duration: 0 };
  const started = Date.now();
  const failures = [];
  const outside = [];
  let missingModels = 0;
  for (const item of parsed) {
    const id = numToId.get(item.num);
    if (!id) { outside.push({ kind: 'model', character: null, charaNumId: item.num, outfit: item.outfit, reason: 'outside-playable-roster' }); continue; }
    if (!allowPlayable.has(id)) {
      outside.push({ kind: 'model', character: id, charaNumId: item.num, outfit: item.outfit,
        reason: allowSelf.has(id) ? 'missing-model-self-pick' : 'outside-playable-roster' });
      continue;
    }
    if (!unique.has(item.outfit)) continue;
    const key = id + '\u0000' + item.outfit;
    if (present.has(key)) continue;
    report.discovered++;
    const target = path.join(ASSETS, '3d', 'models', item.name + '.glb');
    try {
      await download('https://umadle.me/models/' + encodeURIComponent(item.name) + '.glb', target, file => validGlb(file, item.num));
      writeOne(target, target.slice(0, -4) + '.stage.glb');
      let row = additionsRows.find(row => row.character_id === id);
      if (!row) { row = { chara_num_id: item.num, character_id: id, variants: [] }; additionsRows.push(row); }
      row.variants.push({ outfit: item.outfit, path: '3d/models/' + item.name + '.glb' });
      present.add(key);
      report.added++;
      state.entries['model:' + item.num + ':' + item.outfit] = { source: 'https://umadle.me/models/' + item.name + '.glb',
        sha256: sha(target), bytes: fs.statSync(target).size, status: 'staged', updated: new Date().toISOString() };
    } catch (error) { missingModels++; report.failed++; failures.push(['model', item.name, error.message]); }
  }
  additions.models = additionsRows;
  if (report.added) write(additionsFile, additions);

  // Portraits for the 138 playable characters; update-catalog publishes the files.
  let portraitAdded = 0;
  for (const [id, info] of Object.entries(portraits)) {
    if (!allowPlayable.has(id)) continue;
    if (published.portraits?.[id] && fs.existsSync(path.join(ASSETS, published.portraits[id]))) continue;
    const target = path.join(ASSETS, 'portraits', String(info.charaNumId) + '01.png');
    try {
      if (await download(info.source, target, validPng)) {
        portraitAdded++;
        state.entries['portrait:' + info.charaNumId] = { source: info.source, sha256: sha(target),
          bytes: fs.statSync(target).size, status: 'staged', updated: new Date().toISOString() };
      }
    } catch (error) { report.failed++; failures.push(['portrait', id, error.message]); }
  }
  report.added += portraitAdded;

  // Inactive animation inventory only; the 13 active ids are frozen by allowlist.
  const active = new Set(allow.activeAnims);
  const knownAnimations = new Set(manifest.animations.map(row => row.id));
  const animationAdditions = [];
  for (const id of anims) {
    if (knownAnimations.has(id) || !/^[a-zA-Z0-9_-]+$/.test(id)) continue;
    const target = path.join(ASSETS, '3d', 'anims', id + '.umac');
    try {
      await download('https://umadle.me/anims/' + encodeURIComponent(id) + '.umac', target, validUmach);
      animationAdditions.push({ id, path: '3d/anims/' + id + '.umac', active: active.has(id) });
      state.entries['anim:' + id] = { source: 'https://umadle.me/anims/' + id + '.umac', sha256: sha(target),
        bytes: fs.statSync(target).size, status: 'inventory', updated: new Date().toISOString() };
    } catch (error) { report.failed++; failures.push(['animation', id, error.message]); }
  }
  if (animationAdditions.length) write(path.join(MANIFESTS, 'animation-additions.json'), { animations: animationAdditions });

  // Retired public outfits are kept for seven days so in-flight games can finish.
  let retiredPurged = 0;
  const retiredDir = path.join(ASSETS, '_retired');
  if (fs.existsSync(retiredDir)) {
    for (const entry of fs.readdirSync(retiredDir)) {
      const target = path.join(retiredDir, entry);
      try {
        if (Date.now() - fs.statSync(target).mtimeMs > 7 * 86400 * 1000) {
          fs.rmSync(target, { recursive: true, force: true });
          retiredPurged++;
        }
      } catch (error) { failures.push(['retired', entry, error.message]); }
    }
  }
  report.retiredPurged = retiredPurged;

  // Read-only coverage checks. Missing entries are reported; release data is not rewritten here.
  const songIndex = fs.existsSync(path.join(ASSETS, 'song', 'full', 'index.json')) ? read(path.join(ASSETS, 'song', 'full', 'index.json')) : { tracks: {} };
  const liveRows = read(path.join(DATA, 'solo-manifest.json')).songs;
  const voiceCount = read(path.join(DATA, 'voice-manifest.json')).voices.length;
  report.stock = {
    models: publishedCount,
    portraits: Object.keys(published.portraits || {}).length,
    animations: knownAnimations.size + animationAdditions.length,
    live: liveRows.length,
    songs: Object.keys(songIndex.tracks || {}).length,
    voice: voiceCount,
  };
  const portraitMissing = Object.entries(portraits).filter(([id, info]) => allowPlayable.has(id) &&
    !fs.existsSync(path.join(ASSETS, published.portraits?.[id] || 'portraits/' + info.costumeId + '.png'))).length;
  const liveMissing = allow.liveIds.filter(id => !liveRows.some(row => String(row.live_id) === String(id))).length;
  const songMissing = allow.songIds.filter(id => !Object.hasOwn(songIndex.tracks || {}, String(id))).length;
  const voiceMissing = Math.max(0, allow.voiceCount - voiceCount);
  const liveIds = new Set(allow.liveIds.map(String));
  for (const stub of live.songs) if (!liveIds.has(String(stub.musicId))) outside.push({ kind: 'live', id: String(stub.musicId), reason: 'not-in-frozen-live-set' });
  report.missing = missingModels + portraitMissing + liveMissing + songMissing + voiceMissing;
  const { bavail, bsize } = fs.statfsSync(ASSETS);
  report.diskFree = bavail * bsize;
  report.duration = Date.now() - started;
  report.outside = outside.slice(0, 200);
  write(path.join(MANIFESTS, 'last-run.json'), report);
  write(path.join(MANIFESTS, 'catalog-state.json'), state);
  write(path.join(MANIFESTS, 'outside-allowlist.json'), { time: report.time, entries: outside });
  if (failures.length) write(path.join(MANIFESTS, 'ingest-failures.json'), { time: report.time, failures });
  log(JSON.stringify(report));
  if (failures.length) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
