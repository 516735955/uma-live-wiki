'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildVisual, visualOptions, compareVisual, TYPES } = require('../../src/battle/server/identify-visual');
const { playableUma } = require('../../data/sources/battle/allowlists.json');

const layers = path.resolve(__dirname, '../../src/battle/server/identify-layers');
const layerIndex = require('../../src/battle/server/identify-layers/index.json');
const alternates = require('../../data/sources/battle/identify-alternates.json');
const palettes = require('../../data/sources/battle/identify-costumes.json');
const outfitIndex = require('../../src/battle/server/identify-layers/outfits/index.json');

for (const id of playableUma) {
  assert.ok(Object.keys(layerIndex[id]).some(part => part !== 'silhouette'), 'no isolated part for '+id);
}

for (const type of TYPES) {
  const rows = buildVisual({ type, count: playableUma.length, seed: `visual-${type}` });
  const expected = playableUma.filter(id=>visualOptions(id).parts.includes(type)).length;
  if (expected < 10) { console.warn(`skip ${type} asset assertions: only ${expected} eligible looks`); continue; }
  assert.ok(rows.length >= 10, type+' must support a full game');
  assert.equal(rows.length, expected, type+' should cover every eligible character');
  assert.equal(new Set(rows.map(row => row.answer)).size, rows.length, type+' repeated an answer');
  const sprites = new Set();
  for (const row of rows) {
    if (type === 'colors') {
      assert.notEqual(row.reveal.costumeId, 'school', 'school uniforms are not color clues');
      assert.ok(!row.reveal.modelUrl, 'color reveals do not expose model URLs');
      assert.equal(row.visual.kind, 'swatches');
      assert.equal(row.visual.colors.length, 7, 'color clues always have seven swatches');
      assert.equal(row.reveal.locator.samples.length, 7, 'color clues keep seven source samples');
      assert.deepEqual(row.reveal.locator.colors, row.visual.colors);
      continue;
    }
    assert.ok(row.reveal.costumeId != null);
    if (type === 'shoes') assert.notEqual(row.reveal.costumeId, 'school', 'school uniforms are not shoe clues');
    assert.ok(row.reveal.full);
    if (row.reveal.full.startsWith('/media/')) assert.ok(fs.existsSync(path.join(__dirname,'../..',row.reveal.full)));
    else assert.match(row.reveal.full, /^\/api\/character-gallery\/image\?path=/);
    assert.ok(!row.reveal.modelUrl);
    assert.equal(row.visual.kind, 'layer');
    const bytes = fs.readFileSync(path.join(layers,row.visual.asset));
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.ok(bytes.includes('ALPH') || bytes.includes('VP8L'), 'missing alpha: '+row.visual.asset);
    assert.ok(!sprites.has(bytes.toString('base64')), 'ambiguous sprite: '+row.visual.asset);
    sprites.add(bytes.toString('base64'));
  }
  if(type!=='colors')assert.equal(fs.readdirSync(path.join(layers,type)).filter(f=>f.endsWith('.webp')).length,playableUma.filter(id=>layerIndex[id]?.[type]).length);
}

// Four-choice candidate regression: every normal ten-round deck carries a
// costume-specific comparison look for each option, and a previous answer is
// not reused as a distractor later in the deck.
for (const type of TYPES) {
  if (playableUma.filter(id=>visualOptions(id).parts.includes(type)).length < 10) continue;
  const rows = buildVisual({ type, count: 10, seed: `four-choice-${type}` });
  const answers = new Set();
  for (const row of rows) {
    assert.equal(row.choices.length, 4, `${type} must have four choices`);
    assert.equal(new Set(row.choices).size, 4, `${type} choices must be unique`);
    assert.ok(row.choices.includes(row.answer));
    assert.deepEqual(Object.keys(row.choiceLooks).sort(), row.choices.slice().sort());
    if (type === 'colors' || type === 'shoes') {
      for (const id of row.choices) {
        assert.notEqual(row.choiceLooks[id], 'school', `${type} must exclude school distractors`);
        assert.notEqual(compareVisual(type, id, row.choiceLooks[id])?.costumeId, 'school',
          `${type} choice ${id} resolves to school uniform`);
      }
    }
    for (const prior of answers) assert.ok(!row.choices.includes(prior), `${type} reused prior answer ${prior}`);
    answers.add(row.answer);
  }
  assert.ok(new Set(rows.map(row=>row.choices.indexOf(row.answer))).size>1);
}

let feedbackCalls = 0;
if (playableUma.filter(id=>visualOptions(id).parts.includes('colors')).length >= 10) {
  buildVisual({ type: 'colors', count: 1, seed: 'feedback', feedback(type, answer, distractor) {
    feedbackCalls++;
    assert.equal(type, 'colors');
    assert.ok(answer && distractor);
    return 1;
  } });
  assert.ok(feedbackCalls >= 3, 'feedback should be consulted for distractors');
}

const root=process.env.UMA_CHARACTER_ASSETS_DIR||'/var/www/umamusume/shared/character_assets';
const metadata = process.env.UMA_IDENTIFY_HD_MANIFEST || path.join(root,'identify-hd-v2','candidate-manifest.json');
const reviewed = fs.existsSync(metadata) ? JSON.parse(fs.readFileSync(metadata)) : {};
assert.equal(Object.keys(outfitIndex).length,Object.values(alternates).flat().length);
for (const [costume, row] of Object.entries(outfitIndex)) {
  const look=alternates[row.owner].find(o=>o.id===costume);
  assert.ok(look && Object.keys(row.boxes).length>1,'missing isolation for '+costume);
  const key=row.owner+'/'+costume;
  const edit=reviewed.corrections?.[key];
  const available=fs.existsSync(path.join(root,look.path));
  assert.equal(visualOptions(row.owner).outfits.some(o=>o.id===costume),available);
  const palette=compareVisual('colors',row.owner,costume);
  if(available && costume !== 'school')assert.deepEqual(palette.colors,reviewed.metadata?.palettes?.[key]?.colors || look.colors);
  else assert.equal(palette,null);
  assert.ok(row.owner && row.boxes?.silhouette, 'outfit owner/box missing: '+costume);
  for (const type of Object.keys(row.boxes)) {
    const file=path.join(layers,'outfits',type,costume+'.webp');
    if(available){
      const entry=compareVisual(type,row.owner,costume);
      if (edit?.exclude?.includes(type)) {
        assert.equal(entry, null);
        continue;
      }
      assert.equal(entry.asset,'outfits/'+type+'/'+costume+'.webp');
      assert.equal(entry.full,palette.full);
      assert.deepEqual(entry.box,edit?.parts?.[type]?.normalizedBox || row.boxes[type]);
    }
    assert.ok(fs.existsSync(file), 'missing outfit layer: '+file);
    const bytes=fs.readFileSync(file);
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.ok(bytes.includes('ALPH') || bytes.includes('VP8L'), 'missing outfit alpha: '+file);
  }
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

// School uniforms are never a color/shoes fallback, including uniformOnly.
assert.equal(buildVisual({ type: 'colors', count: playableUma.length, seed: 'uniform-colors', uniformOnly: true }).length, 0);
assert.equal(buildVisual({ type: 'shoes', count: playableUma.length, seed: 'uniform-shoes', uniformOnly: true }).length, 0);
for (const id of playableUma) for (const type of ['colors','shoes']) assert.equal(compareVisual(type, id, 'school'), null);
console.log('identify visual decks cover the roster without repeats and use valid transparent assets');
