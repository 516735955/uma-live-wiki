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

for (const id of playableUma) {
  assert.ok(Object.keys(layerIndex[id]).some(part => part !== 'silhouette'), 'no isolated part for '+id);
}

for (const type of TYPES) {
  const rows = buildVisual({ type, count: playableUma.length, seed: `visual-${type}` });
  const expected = type === 'colors' ? playableUma.length : playableUma.filter(id=>layerIndex[id]?.[type]).length;
  assert.ok(rows.length >= 10, type+' must support a full game');
  assert.equal(rows.length, expected, type+' should cover every eligible character');
  assert.equal(new Set(rows.map(row => row.answer)).size, rows.length, type+' repeated an answer');
  const sprites = new Set();
  for (const row of rows) {
    if (type === 'colors') {
      assert.ok(row.reveal.modelUrl);
      assert.equal(row.visual.kind, 'swatches');
      assert.equal(row.visual.colors.length, 7, 'color clues always have seven swatches');
      continue;
    }
    const source = layerIndex[row.answer][type];
    assert.ok(['official','illustrations'].includes(source));
    assert.equal(row.reveal.full, '/media/characters/'+source+'/'+row.answer+'.png');
    assert.ok(fs.existsSync(path.join(__dirname,'../..',row.reveal.full)));
    assert.equal(row.reveal.fullBody, source==='illustrations');
    assert.ok(!row.reveal.modelUrl);
    assert.equal(row.visual.kind, 'layer');
    const bytes = fs.readFileSync(path.join(layers,row.visual.asset));
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.ok(bytes.includes('ALPH') || bytes.includes('VP8L'), 'missing alpha: '+row.visual.asset);
    assert.ok(!sprites.has(bytes.toString('base64')), 'ambiguous sprite: '+row.visual.asset);
    sprites.add(bytes.toString('base64'));
  }
  if(type!=='colors')assert.equal(fs.readdirSync(path.join(layers,type)).filter(f=>f.endsWith('.webp')).length,expected);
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
