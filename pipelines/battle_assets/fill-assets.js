'use strict';

// Fill the shared battle directory for the frozen 138-character game roster.
// Models, portraits and the full animation inventory are additive; the playable
// manifest is what the release exposes, so public outfits and the retired staff
// model can stay in place until the old release has drained.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { writeOne } = require('./prepare-stage-models.js');

const ASSETS = process.argv[2] || '/var/www/umamusume/shared/assets/battle';
const PLAN = process.argv[3] || '/tmp/battle-plan';
const CONCURRENCY = 4;
const UA = { 'User-Agent': 'Mozilla/5.0 uma-live-wiki/battle-assets' };

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const log = (...args) => console.log(new Date().toISOString(), ...args);

async function download(url, target, validate) {
  if (fs.existsSync(target) && fs.statSync(target).size > 0 && (!validate || validate(target))) return false;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const part = target + '.part';
  const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120000) });
  if (!response.ok || !response.body) throw new Error('HTTP ' + response.status + ' ' + url);
  const chunks = [];
  for await (const chunk of response.body) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  await fsp.writeFile(part, body);
  if (validate && !validate(part)) { await fsp.unlink(part); throw new Error('invalid ' + url); }
  await fsp.rename(part, target);
  return true;
}

function validGlb(file) {
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'glTF') return false;
    const jsonLength = buffer.readUInt32LE(12);
    const json = JSON.parse(buffer.toString('utf8', 20, 20 + jsonLength));
    return !!(json.extras && Number.isInteger(json.extras.chara) && Number.isInteger(json.extras.dress));
  } catch { return false; }
}

function validUmach(file) {
  try {
    const buffer = fs.readFileSync(file);
    return buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'UMAC';
  } catch { return false; }
}

function validPng(file) {
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.toString('ascii', 1, 4) !== 'PNG') return false;
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return width === 512 && height === 512;
  } catch { return false; }
}

async function pool(items, worker) {
  let index = 0;
  const results = [];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (true) {
      const at = index++;
      if (at >= items.length) return;
      try { results.push([at, await worker(items[at])]); }
      catch (error) { results.push([at, { error: error.message }]); }
    }
  }));
  return results;
}

async function main() {
  const manifest = read(path.join(PLAN, 'model-manifest.json'));
  const portraits = read(path.join(PLAN, 'portrait-sources.json'));
  const models = manifest.models.flatMap(row => row.variants.map(variant => ({ ...variant, charaNumId: row.chara_num_id, characterId: row.character_id })));
  const modelDir = path.join(ASSETS, '3d', 'models');
  const portraitDir = path.join(ASSETS, 'portraits');
  const animDir = path.join(ASSETS, '3d', 'anims');
  const failures = [];
  let added = 0, kept = 0, stages = 0;

  log('models', models.length, 'portraits', Object.keys(portraits).length, 'animations', manifest.animations.length);
  const modelResults = await pool(models, async model => {
    const target = path.join(ASSETS, model.path);
    const fresh = await download(model.source_url, target, validGlb);
    if (fresh) added++; else kept++;
    const stage = target.slice(0, -4) + '.stage.glb';
    const stageBr = stage + '.br';
    if (!fs.existsSync(stage) || fs.statSync(stage).mtimeMs < fs.statSync(target).mtimeMs || !fs.existsSync(stageBr)) {
      writeOne(target, stage);
      stages++;
    }
    return { path: model.path, fresh };
  });
  for (const [, result] of modelResults) if (result?.error) failures.push(['model', result.error]);

  const portraitResults = await pool(Object.entries(portraits), async ([id, info]) => {
    const target = path.join(portraitDir, String(info.charaNumId) + '01.png');
    await download(info.source, target, validPng);
    return { id };
  });
  for (const [, result] of portraitResults) if (result?.error) failures.push(['portrait', result.error]);

  const animResults = await pool(manifest.animations, async anim => {
    const target = path.join(ASSETS, anim.path);
    await download(anim.source_url, target, validUmach);
    return { id: anim.id };
  });
  for (const [, result] of animResults) if (result?.error) failures.push(['animation', result.error]);

  log(JSON.stringify({ added, kept, stages, failures: failures.length }));
  for (const [kind, message] of failures) console.error(kind, message);
  if (failures.length) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
