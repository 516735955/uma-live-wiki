'use strict';

const assert = require('node:assert/strict');
const { buildQuestions } = require('../../src/battle/server/identify-questions');
const { dailyQuestion } = require('../../src/battle/server/identify-daily');
const { TYPES } = require('../../src/battle/server/identify-visual');
const lines = require('../../data/sources/battle/identify-voice-lines.json');
const selfNames = {
  mayanotopgun:/マヤ|Maya|摩耶重炮/i,
  tokaiteio:/テイオー|帝王|东海帝王/i,
  mejiromcqueen:/マックイーン|麦昆|目白麦昆/i,
  twinturbo:/ターボ|涡轮|双涡轮/i,
  symbolirudolf:/ルドルフ|鲁道夫|象征鲁道夫/i,
  currenchan:/カレン|机伶/i,
  elcondorpasa:/(?<![ァ-ヴー])エル(?![ァ-ヴー])|小鹰/i,
  smartfalcon:/ファル子|飞鹰子/i,
  mihonobourbon:/バーボン|波旁/i,
};

const forbidden = /トップロード|Topload|托普罗德|カフェ|ブライアン|フラッシュ|ダイヤ|ファル子|ヘリオス|キング|ウララ|アヤベ|ダンツ|タクト|タキオン|タルマエ|オルフェ|ブエナ|ライス|ファイン|デジタル|ユキノ|ウインディ|マルゼン|マヤノ|グラス|スズカ|ロイス|フライト|クリスエス|メサイア|クラウン|シオン|ミラクル|チャリングバク|バブル|ナカヤマ|グラン|ドトウ/;
const seen = new Set();
for(const [id,bank] of Object.entries(lines))for(const line of bank){
  assert.ok(line.ja && line.zh && line.asset && line.id);
  assert.ok(!forbidden.test(line.ja+line.zh) && !selfNames[id]?.test(line.ja+line.zh));
  assert.ok(!seen.has(line.id));
  seen.add(line.id);
}
const first = buildQuestions({type:'quote', count:138, seed:'quote-quality'});
assert.equal(first.length, 138);
assert.equal(new Set(first.map(row => row.answer)).size, 138, 'a quote deck cannot repeat a character');
for (const row of first) {
  assert.equal(row.lines.length, 1);
  const line = row.lines[0];
  assert.ok(line.ja && line.zh && line.voiceId, 'quote has bilingual text and voice id');
  assert.ok(!forbidden.test(line.ja + line.zh), `quote leaks another character: ${line.ja}`);
  assert.equal(lines[row.answer].some(item => item.id === line.voiceId), true);
  if (selfNames[row.answer]) assert.ok(!selfNames[row.answer].test(line.ja + line.zh), `quote self-identifies: ${row.answer}`);
}
for (const type of ['match','reverse']) {
  const deck = buildQuestions({type, count:30, seed:`${type}-quality`});
  assert.equal(deck.length, 30);
  assert.equal(new Set(deck[0].choices).size, 4, `${type} keeps four distinct choices`);
  assert.deepEqual(deck.map(row => row.choices), deck.map(row => deck[0].choices), `${type} choices remain stable in a solo`);
  for (const row of deck) {
    assert.equal(typeof row.answer, 'string');
    assert.equal(row.lines.length, type === 'match' ? 1 : 4);
    if (type === 'match') assert.ok(row.choices.includes(row.answer));
    else {
      assert.deepEqual(row.choices, [0, 1, 2, 3]);
      assert.equal(row.choiceIds.length, 4);
      assert.equal(row.choiceIds[row.correctIndex], row.answer);
      assert.ok(row.lines.every(line => line.zh && line.ja && line.zh.length+line.ja.length<=100));
      assert.deepEqual(row.lines.map(line=>line.characterId),row.choiceIds);
    }
  }
}
assert.deepEqual(
  buildQuestions({type:'quote', count:30, seed:'same'}),
  buildQuestions({type:'quote', count:30, seed:'same'}),
  'same seed must reproduce the same quote deck',
);
for (const type of [...TYPES,'history','quote','profile']) {
  const recent=[];
  for (let i=-6;i<45;i++) {
    const date=new Date(Date.UTC(2026,11,23+i)).toISOString().slice(0,10);
    const q=dailyQuestion(type,date);
    assert.deepEqual(dailyQuestion(type,date),q);
    if(i>=0)assert.ok(!recent.includes(q.answer),type+' repeats on '+date);
    recent.push(q.answer);
    if(recent.length>6)recent.shift();
  }
}
console.log('identify question quality integration ok', first.length);
