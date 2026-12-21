'use strict';

const assert = require('assert');
const { isCodeOnly, sameDependencyInputs } = require('../../deploy/release/release-scope');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

assert.equal(isCodeOnly({ source_changed: ['src/web/app.js', 'deploy/scripts/update.sh', 'README.md'] }), true);
assert.equal(isCodeOnly({ source_changed: ['src/web/app.js', 'data/sources/events/live-data.json'] }), false);
assert.equal(isCodeOnly({ source_changed: ['src/server/index.js'] }), false);
assert.equal(isCodeOnly({ source_changed: [] }), false);
assert.equal(isCodeOnly({}), false);
const dependencyNext = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-dependency-next-'));
const dependencyPrevious = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-dependency-previous-'));
try {
  for (const directory of [dependencyNext, dependencyPrevious]) {
    fs.mkdirSync(path.join(directory, 'data/generated'), { recursive: true });
    fs.mkdirSync(path.join(directory, 'media'), { recursive: true });
    fs.writeFileSync(path.join(directory, 'data/generated/catalog.json'), '{"build":"same"}');
    fs.writeFileSync(path.join(directory, 'media/cover.webp'), 'same');
  }
  assert.equal(sameDependencyInputs(dependencyNext, dependencyPrevious), true);
  fs.mkdirSync(path.join(dependencyNext, 'pipelines'));
  fs.writeFileSync(path.join(dependencyNext, 'pipelines/builder.py'), 'pass');
  assert.equal(sameDependencyInputs(dependencyNext, dependencyPrevious), false);
  fs.mkdirSync(path.join(dependencyPrevious, 'pipelines'));
  fs.writeFileSync(path.join(dependencyPrevious, 'pipelines/builder.py'), 'pass');
  assert.equal(sameDependencyInputs(dependencyNext, dependencyPrevious), true);
  fs.writeFileSync(path.join(dependencyNext, 'data/generated/catalog.json'), '{"build":"changed"}');
  assert.equal(sameDependencyInputs(dependencyNext, dependencyPrevious), false);
} finally {
  fs.rmSync(dependencyNext, { recursive: true, force: true });
  fs.rmSync(dependencyPrevious, { recursive: true, force: true });
}
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-fast-catalog-'));
try {
  for (const name of [
    'generated/catalog-manifest.json', 'generated/events-catalog.json',
    'generated/song-catalog.json', 'generated/creator-catalog.json',
    'generated/appearance-index.json', 'generated/voice-actor-profiles.json',
    'sources/events/venues.json',
  ]) {
    const target = path.join(data, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '../../data', name), target);
  }
  const result = spawnSync('python3', ['pipelines/builders/catalog_database.py', data], {
    cwd: path.join(__dirname, '../..'), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert(fs.statSync(path.join(data, '.catalog.sqlite3')).size > 0);
} finally {
  fs.rmSync(data, { recursive: true, force: true });
}
console.log('release scope fast path and fallback checks passed');
