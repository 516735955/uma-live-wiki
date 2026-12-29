'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createStore } = require('../../src/battle/server/battle-store');
const { createGuard } = require('../../src/battle/server/battle-anti-cheat');
const { createProvider } = require('../../src/battle/server/identify-provider');
const { createRooms, planBotAnswer, botAbility } = require('../../src/battle/server/battle-rooms');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'identify-rooms-'));
const store = createStore(path.resolve(__dirname,'../../data'), {
  identify:true, allowSmallModelCatalog:true, dbPath:path.join(tmp,'test.sqlite'), assetsDir:tmp,
});
let clock = 100000;
const now = () => clock;
const owner = key => ({ key, accountId:key, account:{nickname:'玩家'+key}, ip:key });
const host = owner('1'), guest = owner('2'), viewer = owner('3');
const guard = createGuard({now, audit() {}});
const provider = createProvider({store, now});
let drawn;
const deck = provider.deck;
provider.deck = config => {
  const draw = deck(config);
  return excluded => (drawn = draw(excluded));
};
const rooms = createRooms({store, guard, now, identify:true, identifyProvider:() => provider});
let room;
const action = (action, player = host, body = {}) => rooms.action({room:room.code, action, ...body}, player);
const packet = () => ({questionId:room.question.questionId, roundNonce:room.question.roundNonce});
const submit = (player, answers, answerMs = 500) => action('submit', player, {...packet(), answers, answerMs});
function start(type, answerMode, bot = false) {
  room = rooms.create({mode:'identify-'+type, answerMode, count:10}, host, bot);
  if (!bot) {
    rooms.join({ room:room.code }, guest);
    action('ready', guest, {ready:true});
  }
  if (!bot) rooms.join({ room:room.code, spectator:true }, viewer);
  room = action('start');
}
function ready() {
  const players = room.practice ? [host] : [host,guest];
  for (const player of players) {
    const {audioToken} = rooms.get(room.code,player).question;
    if (audioToken) guard.claim(audioToken, player, {prefetch:true}).onFirstByte();
    room = action('media-ready', player, packet());
  }
  clock = room.startAt + 500;
}

try {
  const listening = createRooms({store, guard, now});
  for (const timeLimit of [0,2,5,10,15,20,30]) {
    const create = () => listening.create({mode:'song', timeLimit}, {...owner('clock'+timeLimit),accountId:null});
    if ([5,10].includes(timeLimit)) assert.equal(create().config.timeLimit,timeLimit);
    else assert.throws(create, {status:400});
  }
  listening.close();
  start('history','choice');
  assert.equal(room.config.timeLimit,20);
  assert.equal(room.question.clue.clues.length,1);
  ready();
  const coach = {characterId:'other', ability:botAbility('specialweek')};
  const fast = planBotAnswer(coach,drawn,room.config,1,min=>min);
  const slow = planBotAnswer(coach,drawn,room.config,1,(_,max)=>max);
  assert.ok(fast.correct && fast.elapsedMs < slow.elapsedMs && !slow.correct);
  assert.ok(drawn.item.choices.includes(slow.answers[0]));
  const frame = new EventEmitter();
  const pushed = [];
  frame.writableLength = 0;
  frame.writeHead = () => {};
  frame.write = value => pushed.push(JSON.parse(value.split('data: ')[1]));
  frame.end = () => {};
  rooms.subscribe(room.code,viewer,null,frame);
  clock = room.startAt + 3999;
  rooms.tick();
  assert.equal(pushed.length,1);
  clock++;
  rooms.tick();
  assert.equal(pushed.at(-1).question.clue.clues.length,2);
  rooms.tick();
  assert.equal(pushed.length,2);
  assert.throws(() => submit(viewer,[drawn.item.answer]), {status:409});
  const current = {room:room.code,...packet()};
  assert.throws(() => rooms.clue(current,owner('other')),{status:403});
  assert.equal(rooms.clue(current,host).maxExposedStep,1);
  const expected = [drawn.item.answer];
  assert.equal(submit(host,expected,3900).lastRound,null);
  // The other seat pressed before the boundary and received no step-two response.
  const result = submit(guest,expected,3900);
  assert.equal(result.lastResult.elapsedMs,3900);
  assert.equal(result.lastResult.stage,0);
  assert.equal(result.lastRound.outcomes[0].elapsedMs,4000);
  assert.ok(result.lastRound.outcomes[1].meters > result.lastRound.outcomes[0].meters);
  assert.equal(result.lastRound.detail.clues.length,5);
  assert.throws(() => rooms.clue(current,host), {status:409});
  frame.emit('close');
  action('leave', viewer);
  action('leave', guest);
  action('leave');

  for (const mode of ['choice','blind']) {
    clock += 60000;
    start('match',mode);
    for (let index = 1; index <= 10; ++index) {
      ready();
      assert.equal(room.question.answerCount,3);
      assert.equal(room.question.orderedMatch,true);
      assert.equal(room.question.options.length,mode === 'choice' ? 4 : 0);
      const [a,b,c] = drawn.item.answer;
      assert.throws(() => submit(host,[a,b,'outside']),{code:'invalid_answers'});
      assert.throws(() => submit(host,[a,b]),{code:'invalid_answers'});
      submit(host,[a,b,c]);
      room = submit(guest,[b,a,c]);
      assert.equal(room.lastResult.correct,false);
      assert.deepEqual(room.lastResult.detail.pairResults,[false,false,true]);
      assert.deepEqual(rooms.get(room.code,host).lastResult.detail.pairResults,[true,true,true]);
      assert.deepEqual(room.lastRound.outcomes.map(o=>o.correct),[true,false]);
    }
    assert.equal(room.status,'finished');
    for (const player of [host,guest]) {
      const saved = store.matches(player.key,0,store.matches(player.key,0)[0].runId);
      assert.equal(saved.rounds.length,10);
      assert.deepEqual(saved.rounds[9].clip.detail.pairResults,player===host ? [true,true,true] : [false,false,true]);
    }
    action('leave', viewer);
    action('leave', guest);
    action('leave');

    start('match',mode,true);
    ready();
    const [a,b,c] = drawn.item.answer;
    const bot = {characterId:a, ability:botAbility(a)};
    assert.deepEqual(planBotAnswer(bot,drawn,room.config,1).answers,[a,b,c]);
    const wrong = planBotAnswer({...bot,characterId:'other'},drawn,room.config,1,(_,max)=>max);
    assert.equal(wrong.correct,false);
    assert.notDeepEqual(wrong.answers,[a,b,c]);
    assert.deepEqual(new Set(wrong.answers),new Set([a,b,c]));
    room = submit(host,[a,b,c]);
    assert.equal(room.lastResult.correct,true);
    assert.ok(room.practice && !room.ranked);
    action('leave');
  }
  start('eyes','blind',true);
  for (let i = 0; i < 3; i++) room = action('media-failed',host,packet());
  assert.equal(room.finishReason,'image_unavailable');
  assert.deepEqual(store.profile(host.key).collection,[]);
  action('leave');

  clock += 60000;
  start('eyes','blind');
  const discoveries = new Map();
  for (let index=0; index<10; ++index) {
    ready();
    const {answer, choices, reveal} = drawn.item;
    discoveries.set(answer,reveal.costumeId);
    submit(host,[answer]);
    room = submit(guest,[choices.find(id => id !== answer)]);
  }
  assert.equal(room.status,'finished');
  const mine = store.profile(host.key);
  assert.deepEqual(new Set(mine.collection),new Set(discoveries.keys()));
  for (const [id,look] of discoveries) assert.equal(mine.discoveries[id].lastByPart.eyes,look);
  assert.deepEqual(store.profile(guest.key).collection,[]);
  assert.deepEqual(store.profile(viewer.key).collection,[]);
  console.log('identify room clocks, spectator stream, ordered play, coaching and replays ok');
} finally {
  rooms.close();
  store.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
