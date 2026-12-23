'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { legacyUrl, stage, migrateCache } = require('../../deploy/release/layout');
const root = path.resolve(__dirname, '../..');

// A case-insensitive checkout can hide a broken reference until Linux deploys it.
const tracked = new Set(execFileSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8'}).split('\0').filter(Boolean));
const names = new Set();
const linked = new Set();
for (const file of tracked) {
  assert.match(file, /^[\w@./-]+$/, file);
  const key = file.toLowerCase();
  assert(!names.has(key), 'Case collision: ' + file);
  names.add(key);
  if (!/^(?:data|src|pipelines)\/.*\.(?:json|js|html|css|py)$/.test(file) || file.includes('/vendor/')) continue;
  const content = fs.readFileSync(path.join(root, file), 'utf8');
  // A closing HTML attribute quote is escaped inside serialized setlist tables.
  for (const match of content.matchAll(/["'(= ]\/?(media\/[\w./+-]+\.(?:png|jpe?g|webp|gif|svg|ico|avif|woff2?))(?=\\?["'?#) ])/gi)) {
    assert(tracked.has(match[1]), file + ' references untracked media: ' + match[1]);
    linked.add(match[1]);
  }
}
const catalog = require('../../data/generated/events-catalog.json');
for (const event of catalog.events) {
  for (const session of event.sessions || []) {
    assert.doesNotMatch(session.setlist_html || '', /<img\b[^>]*?\s+src\s*=\s*["'](?:\.\/)?media\//i, session.id);
  }
}
assert.equal(legacyUrl('/uma_va/va_和气杏未.jpg'), '/media/voice-actors/portraits/va-0040.jpg');
assert.equal(legacyUrl('/uma_avatars/SpecialWeek.png'), '/media/characters/avatars/specialweek.png');
assert.equal(legacyUrl('/uma_avatars/BikoPegasus.png'), '/media/characters/avatars/bikopegasus.png');
assert.equal(legacyUrl('/media/characters/avatars/BikoPegasus.png'), '/media/characters/avatars/bikopegasus.png');
assert.equal(legacyUrl('/uma_avatars/specialweek.png'), '/media/characters/avatars/alternate/specialweek.png');
for (const [old, current] of [
  ['uma_avatars/DesertEagle.png', 'avatars/zennorobroy.png'],
  ['uma_avatars/细江纯子.png', 'avatars/hosoejunko.png'],
  ['uma_avatars/赤坂美聪.png', 'avatars/akasakamisato.png'],
  ['media/characters/avatars/misato-akasaka.png', 'avatars/akasakamisato.png'],
  ['uma_official/kitaharajo.svg', 'official/kitaharajo.png'],
  ['media/characters/official/fujimasamarch.svg', 'official/fujimasamarch.png'],
]) {
  const target = 'media/characters/' + current;
  assert.equal(legacyUrl('/' + old), '/' + target);
  assert(tracked.has(target));
  assert.equal(legacyUrl('/' + target), null);
}
assert.equal(legacyUrl('/data/events_catalog.json'), '/data/generated/events-catalog.json');
assert.equal(legacyUrl('/uma_tools/img/event-cache/extra.webp'), '/media/events/cache/extra.webp');
for (const url of ['/uma_va/../secret.jpg', '/uma_tools/server.js', '/data/auto_update/news.sqlite', '/data/battle/song_pool.json']) {
  assert.equal(legacyUrl(url), null);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-layout-'));
try {
  const data = path.join(dir, 'data');
  const runtime = path.join(data, 'auto_update');
  const output = path.join(dir, 'stage');
  fs.mkdirSync(runtime, {recursive: true});
  const raw = JSON.stringify({id: 'event-1', image: '/uma_tools/img/event-cache/extra.webp', source: 'https://example.org/uma_avatars/SpecialWeek.png'});
  fs.writeFileSync(path.join(data, 'events_catalog.json'), raw);
  fs.writeFileSync(path.join(runtime, 'event_images.json'), raw);
  const pending = path.join(runtime, 'catalog_pending.json');
  fs.writeFileSync(pending, '{}');
  assert.throws(() => stage(dir, output), /incomplete/);
  fs.unlinkSync(pending);
  stage(dir, output);
  migrateCache(runtime);
  const expected = {...JSON.parse(raw), image: '/media/events/cache/extra.webp'};
  for (const file of [path.join(output, 'data/generated/events-catalog.json'), path.join(runtime, 'event-images.json')]) {
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), expected);
  }
  assert.equal(fs.readFileSync(path.join(runtime, 'event_images.json'), 'utf8'), raw);
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
console.log('Verified', tracked.size, 'tracked paths and', linked.size, 'local media references');
