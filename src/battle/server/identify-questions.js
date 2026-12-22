'use strict';
const fs = require('fs');
const path = require('path');
const { historyDeck } = require('./identify-history');
const DATA = path.resolve(__dirname, '../../../data');
const TYPES = new Set(['history', 'profile', 'quote', 'match', 'reverse']);
const playableUma = require(path.join(DATA, 'sources/battle/allowlists.json')).playableUma.slice();
const clean = value => String(value == null ? '' : value).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
function readCharacterIndex() {
  const file = fs.readFileSync(path.join(DATA, 'sources/characters/character-index-data.js'), 'utf8');
  return JSON.parse(file.replace(/^window\.CHAR_INDEX\s*=\s*/, '').replace(/;\s*$/, ''));
}
let characters;
function characterMap() {
  if (!characters) characters = new Map(readCharacterIndex().filter(row => playableUma.includes(row.id)).map(row => [row.id, row]));
  return characters;
}
const { rng,shuffle }=require('./identify-random');
function distinct(pool, excluded, count, random) {
  return shuffle(pool.filter(id => !excluded.includes(id)), random).slice(0, count);
}
function profile(character) {
  const height = String(character?.height || '').match(/\d{2,3}/)?.[0] || '';
  const birth = clean(character?.birth || character?.birthdate || '').replace(/^\d{4}年/, '');
  return { height, birth, weight: clean(character?.weight || '') };
}
// The offline builder filters, anonymizes and de-duplicates the bilingual pool.
const bank = require('../../../data/sources/battle/identify-voice-lines.json');
const lines = new Map(), audio = new Map();
for (const [characterId, rows] of Object.entries(bank)) {
  lines.set(characterId, rows.map(({id,ja,zh,asset})=>{
    audio.set(id,asset);
    return {characterId,ja,zh,voiceId:id};
  }));
}
function chooseLine(lines, random) { return lines[Math.floor(random() * lines.length)]; }
function buildQuestions({ type = 'history', count = 10, seed = 1 } = {}) {
  if (!TYPES.has(type)) throw new Error(`Unknown identify question type: ${type}`);
  if (type === 'history') return historyDeck({ count, seed });
  const chars = characterMap();
  const all = [...chars.keys()];
  const eligible = type === 'profile' ? all : all.filter(id => lines.has(id));
  const random = rng(seed);
  const ids = shuffle(eligible, random).slice(0, Math.max(0, Math.min(eligible.length, Number(count) || 0)));
  // A three-question feature has nine distinct speakers. Otherwise the
  // previous reveal can identify a subsequent answer by elimination.
  const guests = ['match','reverse'].includes(type)?distinct(eligible,ids,ids.length*2,random):[];
  return ids.map((target, n) => {
    const character = chars.get(target);
    const common = { id: `identify-${type}-${String(seed)}-${n + 1}`, type, answer: target, clues: [], choices: [], lines: [], target: null, correctIndex: null, reveal: {} };
    if (type === 'profile') return { ...common, profile: profile(character), reveal: { characterId: target, nameJa: character.ja, nameZh: character.zh } };
    if (type === 'quote') {
      const line = chooseLine(lines.get(target), random);
      return { ...common, lines: [line] };
    }
    if (type === 'match') {
      const lineIds = [target, ...(guests.length>=2?guests.splice(0,2):distinct(eligible,[target],2,random))];
      const lineSet = lineIds.map(id => chooseLine(lines.get(id), random));
      return { ...common, answer: lineIds, choices: shuffle(lineIds, random), lines: lineSet, reveal: { pair: lineIds } };
    }
    const targetLine = chooseLine(lines.get(target), random);
    const decoyIds = guests.length>=2?guests.splice(0,2):distinct(eligible,[target],2,random);
    const options = shuffle([{ id: target, line: targetLine }, ...decoyIds.map(id => ({ id, line: chooseLine(lines.get(id), random) }))], random);
    return { ...common, choices: [], target, lines: options.map(option => option.line), correctIndex: options.findIndex(option => option.id === target), reveal: { target, answer: targetLine } };
  });
}
function getVoice(id) { return audio.get(id); }
module.exports = { buildQuestions, getVoice };
