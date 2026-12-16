'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { parseManifest } = require('./battle-store.js');

const { file, assetsDir, characters } = workerData;
const raw = require('./battle-catalog.js').extend(JSON.parse(fs.readFileSync(file, 'utf8')), 'chara-voice', { 'chara-voice': workerData.extra });
const rows = Array.isArray(raw) ? raw : raw.voices ?? raw.items ?? raw.entries ?? raw.tracks ?? raw.songs ?? [];
const directories = new Set();
for (let i = 0; i < rows.length; i += 256) {
  const batch = rows.slice(i, i + 256);
  for (const row of batch) {
    const name = row?.file ?? row?.path ?? row?.asset ?? row?.audio_path;
    if (typeof name === 'string') directories.add(path.dirname(name));
  }
  parentPort.postMessage({ items: parseManifest(batch, 'chara-voice', assetsDir, characters) });
}
parentPort.postMessage({ directories: [...directories] });
