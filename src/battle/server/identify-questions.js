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
function profile(character) {
  const height = String(character?.height || '').match(/\d{2,3}/)?.[0] || '';
  const birth = clean(character?.birth || character?.birthdate || '').replace(/^\d{4}年/, '');
  return { height, birth, weight: clean(character?.weight || '') };
}
function profileDistance(a, b) {
  const height=Math.abs(Number(a.height)-Number(b.height));
  const date=s=>{const [m,d]=s.match(/\d+/g)||[];return (m-1)*31+Number(d);};
  const days=Math.abs(date(a.birth)-date(b.birth));
  // Reward identical fields first, then nearby heights and calendar dates.
  return (height===0?5:3/(height+1))+(days===0?5:2/(1+Math.min(days,372-days)/10))+
    (a.weight===b.weight?4:0);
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
const previous=path.join(DATA,'generated/identify-previous-lines.json');
const previousLines=new Map(lines);
if(fs.existsSync(previous)){
  for(const [characterId,rows] of Object.entries(JSON.parse(fs.readFileSync(previous,'utf8')))){
    previousLines.set(characterId,rows.map(({id,ja,zh,asset})=>{
      audio.set(id,asset);
      return {characterId,ja,zh,voiceId:id};
    }));
  }
}
function chooseLine(lines, random) { return lines[Math.floor(random() * lines.length)]; }
const tokenCache = new WeakMap();
function lineTokens(line) {
  if(!tokenCache.has(line))tokenCache.set(line,new Set(clean(`${line.ja} ${line.zh}`).replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}a-zA-Z]/gu, '').split('')));
  return tokenCache.get(line);
}
function lineSimilarity(a, b) {
  const left = lineTokens(a), right = lineTokens(b);
  let common = 0; for (const token of left) if (right.has(token)) common++;
  return common / Math.max(1, left.size + right.size - common);
}
function fourChoices(target, eligible, random, score, excluded) {
  const candidates = shuffle(eligible.filter(id => id !== target),random);
  const ranked = candidates.map(id => ({ id, score: score(id) }))
    .sort((a, b) => b.score - a.score);
  // Shuffle only the plausible head so equal-score choices do not become a
  // stable roster bias, while preserving deterministic output for a seed.
  const fresh=excluded?ranked.filter(row=>!excluded.has(row.id)):ranked;
  const head = shuffle((fresh.length>=3?fresh:ranked).slice(0, 7), random);
  return shuffle([target, ...head.slice(0, 3).map(row => row.id)], random);
}
function compactLine(pool, random) {
  // Retain whole sentences. The bilingual banks deliberately include long lines.
  const length=line=>line.zh.length+line.ja.length;
  const shortest=Math.min(...pool.map(length));
  return chooseLine(pool.filter(line=>length(line)<=Math.max(shortest,78)),random);
}
function buildQuestions({ type = 'history', count = 10, seed = 1, feedback, legacyDaily = false, balance=count===10 } = {}) {
  if (!TYPES.has(type)) throw new Error(`Unknown identify question type: ${type}`);
  if (type === 'history') return historyDeck({ count, seed, legacyDaily, balance });
  const chars = characterMap();
  const all = [...chars.keys()];
  const eligible = type === 'profile' ? all : all.filter(id => lines.has(id));
  const random = rng(seed);
  const ids = shuffle(eligible, random).slice(0, Math.max(0, Math.min(eligible.length, Number(count) || 0)));
  // Match keeps one stable four-name roster for the whole solo. This avoids
  // eliminating a name from a later letter by looking at an earlier answer.
  const profiles=type==='profile'?new Map(all.map(id=>[id,profile(chars.get(id))])):null;
  const matchRoster = type === 'match' ? shuffle(eligible, random).slice(0, 4) : [];
  const matchTargets = [];
  if(type==='match'){
    for(let n=0;n<ids.length;n+=4)matchTargets.push(...shuffle(matchRoster,random));
  }
  const questionIds = type === 'match' ? matchTargets.slice(0, ids.length) : ids;
  return questionIds.map((target, n) => {
    const excluded=balance&&!legacyDaily?new Set(questionIds.slice(0,n)):null;
    const character = chars.get(target);
    const common = { id: `identify-${type}-${String(seed)}-${n + 1}`, type, answer: target, clues: [], choices: [], lines: [], target: null, correctIndex: null, reveal: {} };
    if (type === 'profile') {
      const choices = fourChoices(target,eligible,random,id=>
        profileDistance(profiles.get(target),profiles.get(id))+(feedback?.(type,target,id)||0)*.35,excluded);
      return { ...common, profile: profile(character), choices,
        correctIndex: choices.indexOf(target), reveal: {
          characterId: target, nameJa: character.ja, nameZh: character.zh,
          profiles: Object.fromEntries(choices.map(id => [id, profile(chars.get(id))])),
        } };
    }
    if (type === 'quote') {
      const pool=legacyDaily?previousLines:lines;
      const line = chooseLine(pool.get(target), random);
      const representatives = new Map(eligible.map(id => [id, chooseLine(pool.get(id), random)]));
      const choices = fourChoices(target, eligible, random, id => {
        const other = representatives.get(id);
        let value = lineSimilarity(line, other);
        if (typeof feedback === 'function') value += Math.max(0, Math.min(1, Number(feedback(type, target, id)) || 0)) * .25;
        return value;
      },excluded);
      return { ...common, choices, lines: [line], correctIndex: choices.indexOf(target) };
    }
    if (type === 'match') {
      const line = chooseLine(lines.get(target), random);
      return { ...common, answer: target, choices: matchRoster.slice(), lines: [line],
        reveal: { pair: [target] } };
    }
    const targetLine = compactLine(lines.get(target), random);
    const representatives = new Map(eligible.map(id => [id, compactLine(lines.get(id), random)]));
    const choices = fourChoices(target, eligible, random, id => lineSimilarity(targetLine, representatives.get(id)));
    const options = choices.map(id => ({ id, line: id === target ? targetLine : representatives.get(id) }));
    return { ...common, choices: [0, 1, 2, 3], choiceIds: choices, target,
      lines: options.map(option => option.line), correctIndex: choices.indexOf(target),
      reveal: { target, answer: targetLine, choiceIds: choices } };
  });
}
function getVoice(id) { return audio.get(id); }
module.exports = { buildQuestions, getVoice };
