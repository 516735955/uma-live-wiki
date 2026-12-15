const assert = require('node:assert/strict');
const test = require('node:test');
const { botAbility, planBotAnswer } = require('./battle-rooms');
const { playableUma } = require('../data/battle/allowlists.json');

test('each companion has a stable C profile on the career scale', () => {
  const seen = new Set();
  for (const id of playableUma) {
    const profile = botAbility(id);
    assert.equal(profile.level, 'C');
    assert.ok(profile.points >= 3500 && profile.points < 6500);
    assert.equal(profile.dimensions.length, 5);
    assert.ok(profile.dimensions.every(d => d.value >= 400 && d.value < 600));
    assert.deepEqual(profile, botAbility(id));
    seen.add(profile.dimensions.map(d => d.value).join());
  }
  assert.equal(seen.size, playableUma.length);
});

const bot = id => ({ characterId:id, ability:botAbility(id), streak:0 });
const config = { count:10, timeLimit:10, mode:'chara-solo' };
const singer = bot('silencesuzuka');
const other = { id:'goldship' };

test('own voice, solo, chorus and credited songs are always answered correctly within one second', () => {
  for (const mode of ['chara-voice','chara-solo','chorus','song']) {
    const correct = mode === 'song' ? [{id:'track'}] : [{id:singer.characterId}];
    if (mode === 'chorus') correct.unshift(other);
    const picked = [{detail:{character_ids:['goldship','specialweek',singer.characterId]}}];
    const answer = planBotAnswer(singer, { correct, picked }, { ...config, mode }, 10, (_,max) => max);
    assert.deepEqual(answer.answers,correct.map(row => row.id));
    assert.equal(answer.correct,true);
    assert.ok(answer.elapsedMs > 0 && answer.elapsedMs < 1000);
  }
});

test('with equal luck, speed changes time and specialty changes correctness', () => {
  const answer = (coach,mode) => planBotAnswer(coach,
    { correct:[{id:'someone'}], picked:[{detail:{character_ids:['someone']}}] },
    { ...config,mode }, 1, (min,max) => min + (max-min)*.60);
  const gold = bot('goldship');
  assert.ok(answer(singer,'song').elapsedMs < answer(gold,'song').elapsedMs);
  assert.equal(answer(singer,'song').correct,false);
  assert.equal(answer(gold,'song').correct,true);
});
