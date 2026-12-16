'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { applyDelta } = require('../../deploy/release/release-delta');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-release-delta-'));
const delta = path.join(root, 'delta');
const base = path.join(root, 'base');
fs.mkdirSync(delta, { recursive: true });
fs.mkdirSync(base, { recursive: true });
const BASE = '1'.repeat(40), COMMIT = '2'.repeat(40);
function write(directory, name, value) {
  const file = path.join(directory, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}
try {
  write(delta, 'release.json', JSON.stringify({ commit: COMMIT }));
  write(delta, 'release-delta.json', JSON.stringify({
    schema_version: 1, kind: 'release-delta', commit: COMMIT, base: BASE,
    changed: ['data/new.json', 'media/interface/new.webp'],
    deleted: ['data/removed.json'],
    fill: ['data/unchanged.json', 'media/music/albums/old.webp'],
  }));
  write(delta, 'data/new.json', 'new');
  write(delta, 'media/interface/new.webp', 'new image');
  write(delta, 'data/removed.json', 'stale');
  write(delta, 'media/music/albums/old.webp', 'new package media');
  write(base, 'release.json', JSON.stringify({ commit: BASE }));
  write(base, 'data/unchanged.json', 'preserved source');
  write(base, 'media/music/albums/old.webp', 'old media');
  const result = applyDelta(delta, base);
  assert.deepStrictEqual(result.copied, ['data/unchanged.json']);
  assert.deepStrictEqual(result.removed, ['data/removed.json']);
  assert.strictEqual(fs.readFileSync(path.join(delta, 'data/unchanged.json'), 'utf8'), 'preserved source');
  assert.strictEqual(fs.readFileSync(path.join(delta, 'media/music/albums/old.webp'), 'utf8'), 'new package media');
  assert(!fs.existsSync(path.join(delta, 'data/removed.json')));
  assert.throws(() => applyDelta(delta, base, '3'.repeat(40)), /does not match/);
  const raw = path.join(root, 'raw');
  fs.mkdirSync(raw);
  fs.unlinkSync(path.join(delta, 'data/unchanged.json'));
  assert.throws(() => applyDelta(delta, raw, BASE), /missing required path/);
  write(delta, 'data/unchanged.json', 'preserved source');
  write(delta, 'data/overlap.json', 'overlap');
  const metadata = JSON.parse(fs.readFileSync(path.join(delta, 'release-delta.json'), 'utf8'));
  metadata.changed.push('data/unchanged.json');
  fs.writeFileSync(path.join(delta, 'release-delta.json'), JSON.stringify(metadata));
  assert.throws(() => applyDelta(delta, base), /overlaps/);
  metadata.changed.pop();
  metadata.changed.push('data/missing.json');
  fs.writeFileSync(path.join(delta, 'release-delta.json'), JSON.stringify(metadata));
  assert.throws(() => applyDelta(delta, base), /missing from delta/);
  metadata.changed.pop();
  metadata.changed.push('data/overlap.json');
  metadata.fill.push('data/overlap.json');
  fs.writeFileSync(path.join(delta, 'release-delta.json'), JSON.stringify(metadata));
  assert.throws(() => applyDelta(delta, base), /overlaps/);
  console.log('release delta fill, deletion, no-overwrite and base validation passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
