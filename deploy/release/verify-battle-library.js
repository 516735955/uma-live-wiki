'use strict';

// Run on a release or a local checkout. Reads the inventory without starting a game or opening a user database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createStore, configFrom, assetPath } = require('../../src/battle/server/battle-store.js');
const { createDeck, playbackWindow } = require('../../src/battle/server/battle-anti-cheat.js');
const { extend } = require('../../src/battle/server/battle-catalog.js');

const data = path.resolve(__dirname, '../../data');
const assetsDir = path.resolve(process.argv[2] || process.env.UMA_BATTLE_ASSETS_DIR || path.join(data, 'battle_assets'));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const published = path.join(assetsDir, '_manifests', 'published.json');
const additions = fs.existsSync(published) ? read(published) : {};
const catalog = extend(read(path.join(data, 'sources/battle', 'song-pool.json')), 'song', additions).songs;
const index = read(path.join(assetsDir, 'song', 'full', 'index.json'));
assert.equal(index.schema_version, 2);
const unavailable = catalog.filter(row => !index.tracks[row.track_id]);
for (const row of unavailable) {
  assert.ok(index.missing?.[row.track_id], 'Unaccounted track ' + row.track_id);
  console.log('未入库', row.track_id, row.title, index.missing[row.track_id]);
}
const store = createStore(data, { assetsDir, additions });
try {
  const rows = store.pool({mode:'song', timeLimit:0});
  assert.equal(rows.length, catalog.length - unavailable.length);
  assert.equal(rows.length, Object.keys(index.tracks).length);
  assert.ok(rows.length >= 4);
  let bytes = 0;
  for (const row of rows) {
    const id = row.detail.track_id;
    assert.equal(row.source.file, 'song/full/' + id + '.mp3');
    const file = assetPath(assetsDir, row.source.file);
    assert.ok(file, id);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v','error','-select_streams','a:0',
      '-show_entries','stream=duration,bit_rate,codec_name','-of','json', file.file], {timeout:15000}));
    const stream = probe.streams[0];
    assert.equal(stream.codec_name, 'mp3', id);
    assert.equal(Number(stream.bit_rate), 128000, id);
    assert.ok(Math.abs(Number(stream.duration) - row.durationSec) < 0.15, id);
    bytes += file.size;
  }
  let questions = 0;
  for (const timeLimit of [0, 2, 5, 10]) {
    const mode = 'song';
    for (const row of rows) {
      const window = playbackWindow(row, { mode, timeLimit });
      assert.ok(window && row.activeSegments.some(([begin, end]) => window.startSec >= begin &&
        window.startSec + (timeLimit || 10) <= end), row.id);
    }
    for (const answerMode of ['choice', 'blind']) {
      const config = configFrom({ mode, timeLimit, answerMode });
      const draw = createDeck(store.pool(config), config, []);
      const seen = new Set();
      for (let i=0; i<rows.length; i++) {
        const q = draw();
        assert.equal(q.options.length, answerMode === 'choice' ? 4 : 0);
        assert.equal(q.correct[0].id, q.picked[0].id);
        if (q.options.length) assert.ok(q.options.some(item => item.id === q.correct[0].id));
        seen.add(q.correct[0].id);
        questions++;
      }
      assert.equal(seen.size, rows.length);
    }
  }
  console.log({ catalog: catalog.length, full: rows.length, missing: unavailable.length,
    MiB: +(bytes/1048576).toFixed(2), questions });
} finally {
  store.close();
}
