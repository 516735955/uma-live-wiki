'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildVisual, TYPES } = require('../../src/battle/server/identify-visual');
const { playableUma } = require('../../data/sources/battle/allowlists.json');

const layers = path.resolve(__dirname, '../../src/battle/server/identify-layers');
const layerIndex = require('../../src/battle/server/identify-layers/index.json');
const alternates = require('../../data/sources/battle/identify-alternates.json');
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
      assert.ok(!row.reveal.modelUrl, 'color reveals do not expose model URLs');
      assert.equal(row.visual.kind, 'swatches');
      assert.equal(row.visual.colors.length, 7, 'color clues always have seven swatches');
      assert.equal(row.reveal.locator.samples.length, 7, 'color clues keep seven source samples');
      assert.deepEqual(row.reveal.locator.colors, row.visual.colors);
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
for(const id of playableUma) {
  for(const {colors,samples} of [palettes[id],...(alternates[id]||[])]) {
    assert.equal(colors.length,7);
    assert.equal(samples.length,7);
    assert.ok(samples.every(point=>point.length===2 && point.every(v=>v>=0&&v<=1)));
    const key=JSON.stringify(colors);
    assert.ok(!paletteOwners.has(key)||paletteOwners.get(key)===id,'ambiguous palette for '+id);
    paletteOwners.set(key,id);
  }
}
console.log('identify visual decks cover the roster without repeats and use valid transparent assets');
