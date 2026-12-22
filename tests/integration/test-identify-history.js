'use strict';

const assert = require('node:assert/strict');
const { historyDeck } = require('../../src/battle/server/identify-history');

const first = historyDeck({ count: 138, seed: 'history-audit' });
assert.equal(first.length,138);
const {ranges}=require('../../data/generated/racing/detail-index.json');
const horses=require('../../data/sources/battle/identify-races.json');
assert.equal(first.length, new Set(first.map(row => row.answer)).size, 'a deck cannot repeat a character');
for (const row of first) {
  assert.equal(row.type, 'history');
  assert.equal(row.clues.length, 5);
  assert.equal(new Set(row.clues).size,5);
  assert.ok(!row.clues.join('').includes('undefined'));
  assert.equal(row.choices.length, 4);
  assert.equal(new Set(row.choices).size, 4);
  assert.ok(row.choices.includes(row.answer));
  assert.equal(row.reveal.horseId, row.answer);
  if (row.reveal.raceId) {
    assert.ok(ranges.races[row.reveal.raceId]);
    const race=horses[row.answer].races.find(r=>r.id===row.reveal.raceId);
    assert.ok(race);
    assert.ok(row.clues[2].includes(race.date.slice(0,4)));
    assert.ok(row.clues[2].includes(race.name));
    assert.ok(row.clues[2].includes(race.grade));
    if (['JpnⅢ','G3'].includes(race.grade))assert.equal(race.place,1);
  }
}
const runners = Object.entries(horses);
function matches(h, hint) {
  return [
    h.year+' 年出生','毛色为'+h.coat,'出生于'+h.country+'的'+h.sex,h.month+' 月出生',
    ...h.races.map(r=>'曾出赛 '+r.distance+' 米的'+r.surface+'分级赛'),
    ...h.races.map(r=>'曾在'+r.course+'出战分级赛'),
    ...h.races.map(r=>r.date.slice(0,4)+' 年「'+r.name+'」'+r.grade+' 第 '+r.place+' 名'),
  ].includes(hint) || hint.replace(/ /g,'').startsWith(h.year+'年'+h.month+'月'+h.day+'日出生');
}
for (const row of first) {
  const afterTwo=runners.filter(([,h])=>matches(h,row.clues[0])&&matches(h,row.clues[1]));
  assert.ok(afterTwo.length>=2,row.answer);
  assert.ok(afterTwo.some(([id])=>id!==row.answer && row.choices.includes(id)));
  assert.deepEqual(afterTwo.filter(([,h])=>matches(h,row.clues[2])).map(([id])=>id),[row.answer]);
}
for(const run of [first,historyDeck({count:138,seed:'alternate'})])for(const row of run){
  const h=horses[row.answer];
  if (h.races.length>1 && h.races.some(r=>r.place===1 && ['G1','JpnⅠ'].includes(r.grade)))
    assert.match(row.clues[3],/(G1|JpnⅠ) 第 1 名/);
}
assert.deepEqual(
  historyDeck({ count: 30, seed: 'same' }),
  historyDeck({ count: 30, seed: 'same' }),
  'the same seed must reproduce the same daily deck',
);
assert.notDeepEqual(
  historyDeck({ count: 30, seed: 'alpha' }).map(row => row.answer),
  historyDeck({ count: 30, seed: 'beta' }).map(row => row.answer),
  'different seeds must produce a different order',
);
console.log('identify history integration ok', first.length);
