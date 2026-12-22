'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildVisual, TYPES } = require('../../src/battle/server/identify-visual');
const { playableUma } = require('../../data/sources/battle/allowlists.json');

const layers = path.resolve(__dirname, '../../src/battle/server/identify-layers');
const layerIndex = require('../../src/battle/server/identify-layers/index.json');
const costumes = require('../../data/sources/battle/model-manifest.json').models;
const palettes = require('../../data/sources/battle/identify-costumes.json');

for (const type of TYPES) {
  const rows = buildVisual({ type, count: playableUma.length, seed: `visual-${type}` });
  // A small set of characters has no reliable bare-ear or ornament mesh in
  // the source model. They are deliberately excluded instead of showing an
  // incorrect crop.
  const expected = { ears: 125, ornament: 129 }[type] || playableUma.length;
  assert.equal(rows.length, expected, `${type} should cover every eligible character`);
  assert.equal(new Set(rows.map(row => row.answer)).size, rows.length, `${type} must not repeat an answer in one deck`);
  for (const row of rows) {
    if (type === 'silhouette') assert.ok(row.reveal.full, 'silhouette reveal uses the matching transparent full-body illustration');
    else assert.ok(row.reveal.modelUrl, `${type} reveal must use the 3D model`);
    if (type === 'colors') {
      assert.equal(row.visual.kind, 'swatches');
      assert.equal(row.visual.colors.length, 7, 'color clues always have seven swatches');
    } else {
      assert.equal(row.visual.kind, 'layer');
      assert.ok(fs.existsSync(path.join(layers, row.visual.asset)), `${type} clue asset exists`);
    }
  }
}

// A local mesh or palette can be shared by costumes of one character, but a
// clue must never be identical across two different answers. This keeps a
// visual question from having two correct names.
for (const type of ['ears', 'ornament', 'tail', 'eyes', 'hair', 'shoes']) {
  const owners = new Map();
  for (const model of costumes) {
    if (!playableUma.includes(model.character_id)) continue;
    for (const variant of model.variants) {
      const asset = layerIndex[variant.costumeId]?.[type];
      if (asset) (owners.get(asset) || owners.set(asset, new Set()).get(asset)).add(model.character_id);
    }
  }
  assert.equal([...owners.values()].filter(ids => ids.size > 1).length, 0, `${type} layer reused across answers`);
}
const paletteOwners = new Map();
for (const model of costumes) {
  if (!playableUma.includes(model.character_id)) continue;
  for (const variant of model.variants) {
    const colors = palettes[variant.costumeId];
    if (colors) (paletteOwners.get(JSON.stringify(colors)) || paletteOwners.set(JSON.stringify(colors), new Set()).get(JSON.stringify(colors))).add(model.character_id);
  }
}
assert.equal([...paletteOwners.values()].filter(ids => ids.size > 1).length, 0, 'color spectrum reused across answers');

console.log('identify visual decks cover the roster without repeats and use valid transparent assets');
