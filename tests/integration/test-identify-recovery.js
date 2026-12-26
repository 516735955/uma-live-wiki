'use strict';

// Recreate the game service over the same SQLite store to exercise the
// interaction between reservations, receipts and unfinished games.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../src/battle/server/battle-store');
const { createGame } = require('../../src/battle/server/identify-game');

const root = path.resolve(__dirname, '../../data');
const db = path.join(os.tmpdir(), `uma-identify-recovery-${process.pid}-${Date.now()}.sqlite`);
const assets = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-identify-recovery-assets-'));
const store = createStore(root, { dbPath: db, assetsDir: assets });
let clock = Date.parse('2026-01-04T12:00:00Z');
const guard = { limited() { return false; } };
const release = 'identify-recovery-test';
const json = (res, status, value) => { res.status = status; res.value = value; res.end(); };
const readBody = async req => req.body;
const validateGuest = () => {};
const makeGame = () => createGame({ store, guard, now: () => clock, json, readBody,
  validateGuest, release, audio: () => path.join(assets, 'missing.mp3'),
  serveAsset() { throw new Error('asset not expected'); } });
function request(game, method, op, owner, params = {}, body) {
  const req = { method, body };
  const res = { destroyed:false, status:0, headers:{}, value:undefined,
    end(data) { this.done = true; if (data !== undefined) this.raw = data; },
    writeHead(status, headers) { this.status = status; if (headers) Object.assign(this.headers, headers); },
    setHeader(k, v) { this.headers[k] = v; }, once() {} };
  return Promise.resolve(game.handle(req, res, op, owner, new URLSearchParams(params))).then(() => res);
}
const advance = ms => { clock += ms; };
async function finishInstant(game, owner, type = 'profile', practiceDate) {
  const started = (await request(game, 'POST', 'begin', owner, {}, { rules:2, type, mode:'daily', instantResult:true, preload:true, client:'finish',practiceDate })).value;
  await request(game, 'POST', 'act', owner, {}, { id:started.id, index:0, action:'ready', client:'finish', phase:'load', done:false });
  advance(400);
  const live = (await request(game, 'GET', 'state', owner, { client:'finish' })).value;
  const result = (await request(game, 'POST', 'act', owner, {}, {
    id:started.id, index:0, action:'answer', value:live.choices[0], ms:Math.max(0, live.now-live.start),
    client:'finish', seat:live.seat, phase:'play', done:false,
  })).value;
  return { started, result };
}

(async () => {
  const games = [];
  try {
    // A loading game survives a process replacement. Its original loading
    // deadline is never turned into a fresh answer clock after restart.
    const owner = { guestId:'recover-load', accountId:null, account:null };
    const first = makeGame(); games.push(first);
    const begun = (await request(first, 'POST', 'begin', owner, {}, { rules:2, type:'profile', mode:'solo', preload:true, client:'tab-a' })).value;
    assert.equal(begun.phase, 'load');
    advance(13000);
    const restarted = makeGame(); games.push(restarted);
    const recovered = (await request(restarted, 'GET', 'state', owner, { client:'tab-a' })).value;
    assert.ok(recovered && recovered.id === begun.id, 'a loading session must remain recoverable after a restart');
    assert.equal(recovered.phase, 'load');
    await request(restarted, 'POST', 'act', owner, {}, { id:begun.id, index:0, action:'ready', client:'tab-a', phase:'load', done:false });
    const afterReady = (await request(restarted, 'GET', 'state', owner, { client:'tab-a' })).value;
    assert.equal(afterReady.phase, 'play');
    assert.equal(afterReady.until, afterReady.start + 12000);
    assert.ok(afterReady.start >= clock, 'recovery must establish a new shared start only after ready');

    // An answer arriving after the common start never receives a new clock
    // because a second server instance read the same session.
    advance(afterReady.start-clock+1000);
    const before = (await request(restarted, 'GET', 'state', owner, { client:'tab-a' })).value;
    const answered = (await request(restarted, 'POST', 'act', owner, {}, {
      id:begun.id, index:0, action:'answer', value:before.choices[0], ms:before.now-before.start,
      client:'tab-a', seat:before.seat, phase:'play', done:false,
    })).value;
    assert.equal(answered.result.elapsed, 1000);

    // A write failure leaves an end snapshot that can be retried idempotently.
    const saveOwner = { guestId:'save-retry', accountId:'90001', account:{ nickname:'保存重试', favoriteCharacterId:'specialweek' } };
    const originalSync = store.syncProfile.bind(store);
    let writes=0;
    store.syncProfile = (...args) => {
      // First reserve the daily attempt, then fail just its settlement.
      if (++writes===2) throw Object.assign(new Error('storage_busy'), { code:'storage_busy' });
      return originalSync(...args);
    };
    const failed = await finishInstant(first, saveOwner);
    assert.equal(failed.result.phase, 'end');
    assert.equal(failed.result.saveStatus, 'failed');
    store.syncProfile = originalSync;
    const retryServer = makeGame(); games.push(retryServer);
    const failedState = (await request(retryServer, 'GET', 'state', saveOwner, { client:'finish' })).value;
    assert.equal(failedState.phase, 'end');
    const saved = (await request(retryServer, 'POST', 'act', saveOwner, {}, {
      id:failed.started.id, index:0, action:'save', client:'finish', seat:failedState.seat,
      phase:'end', done:true,
    })).value;
    assert.equal(saved.saved, true, 'the end result must be recoverable without re-answering');
    assert.equal(saved.saveStatus, 'saved');

    // A second tab gets a no-question takeover summary and cannot mutate until
    // the user explicitly hands it the seat.
    const takeoverOwner = { guestId:'takeover', accountId:null, account:null };
    const takeoverServer = makeGame(); games.push(takeoverServer);
    const tabA = (await request(takeoverServer, 'POST', 'begin', takeoverOwner, {}, { rules:2, type:'profile', mode:'solo', preload:true, client:'tab-a' })).value;
    const tabB = (await request(takeoverServer, 'GET', 'state', takeoverOwner, { client:'tab-b' })).value;
    assert.equal(tabB.takeover, true);
    assert.equal(tabB.choices, undefined);
    const rejected = await request(takeoverServer, 'POST', 'act', takeoverOwner, {}, { id:tabA.id, index:0, action:'ready', client:'tab-b', phase:'load', done:false });
    assert.equal(rejected.status, 409);
    const taken = (await request(takeoverServer, 'POST', 'act', takeoverOwner, {}, { id:tabA.id, index:tabA.index, action:'takeover', client:'tab-b', version:tabA.version })).value;
    assert.equal(taken.client, 'tab-b');
    const old = await request(takeoverServer, 'POST', 'act', takeoverOwner, {}, { id:taken.id, index:taken.index, action:'ready', client:'tab-a', phase:taken.phase, done:taken.submitted });
    assert.equal(old.status, 409);

    // The server accepts a press made before the deadline when the request
    // arrives within the single 350ms confirmation budget. A new press at the
    // deadline is rejected, while an old history stage cannot be claimed back
    // across its already exposed clue boundary.
    const timedAnswer = async (type, pressMs, arrivalMs, exposeStage = false, omitMs = false) => {
      const owner = { guestId:`timing-${type}-${pressMs}-${arrivalMs}`, accountId:null, account:null };
      const game = makeGame(); games.push(game);
      const begun = (await request(game, 'POST', 'begin', owner, {}, { rules:2, type, mode:'solo', preload:true, client:'timing' })).value;
      const ready = (await request(game, 'POST', 'act', owner, {}, { id:begun.id, index:0, action:'ready', client:'timing', phase:'load', done:false })).value;
      if (clock < ready.start) advance(ready.start-clock);
      const initial = (await request(game, 'GET', 'state', owner, { client:'timing' })).value;
      advance(arrivalMs);
      const live = exposeStage
        ? (await request(game, 'GET', 'state', owner, { client:'timing' })).value
        : initial;
      if (exposeStage) assert.ok(live.clues?.length >= 2, 'the second history clue must be exposed before the boundary check');
      const input = { id:begun.id, index:0, action:'answer', value:live.choices[0],
        client:'timing', seat:live.seat, phase:'play', done:false };
      if (!omitMs) input.ms = pressMs;
      const response = await request(game, 'POST', 'act', owner, {}, input);
      return { state:response.value, response, game, owner, begun };
    };
    const prepOwner = { guestId:'timing-prep', accountId:null, account:null };
    const prepGame = makeGame(); games.push(prepGame);
    const prep = (await request(prepGame, 'POST', 'begin', prepOwner, {}, { rules:2, type:'profile', mode:'solo', preload:true, client:'prep' })).value;
    const prepReady = (await request(prepGame, 'POST', 'act', prepOwner, {}, { id:prep.id, index:0, action:'ready', client:'prep', phase:'load', done:false })).value;
    const prepAnswer = await request(prepGame, 'POST', 'act', prepOwner, {}, { id:prep.id, index:0, action:'answer', value:prepReady.choices[0], ms:0, client:'prep', seat:prepReady.seat, phase:'play', done:false });
    assert.equal(prepAnswer.status, 409, 'a press before the common start must not establish a valid answer');
    const inBudget = await timedAnswer('eyes', 7980, 8150);
    assert.equal(inBudget.state.result.timeout, false, 'a 7980ms press arriving at 8150ms remains valid');
    assert.equal(inBudget.state.result.elapsed, 7980);
    const atDeadline = await timedAnswer('eyes', 8000, 8100);
    assert.equal(atDeadline.state.result.timeout, true, 'a new press at 8000ms cannot be clipped into the window');
    const lateUntimestamped = await timedAnswer('eyes', null, 8100, false, true);
    assert.equal(lateUntimestamped.state.result.timeout, true, 'a late request without a trusted press timestamp cannot gain time');
    const withinBudget = await timedAnswer('eyes', 7990, 8040);
    assert.equal(withinBudget.state.result.timeout, false, 'a press before the deadline may arrive within the confirmation budget');
    const beyondBudget = await timedAnswer('eyes', 7990, 8490);
    assert.equal(beyondBudget.state.result.timeout, true, 'a press arriving beyond the aggregate budget is not scored');
    const historyBoundary = await timedAnswer('history', 3950, 4070, true);
    assert.equal(historyBoundary.state.result.timeout, false);
    assert.equal(historyBoundary.state.result.elapsed, 4000, 'history timing cannot move behind an exposed clue stage');
    const duplicate = await request(withinBudget.game, 'POST', 'act', withinBudget.owner, {}, {
      id:withinBudget.begun.id, index:0, action:'answer', value:withinBudget.state.result.pick, ms:7990,
      client:'timing', seat:withinBudget.state.seat, phase:'reveal', done:true,
    });
    assert.equal(duplicate.status, 200, 'a lost answer response can be retried idempotently');
    assert.equal(duplicate.value.result.pick, withinBudget.state.result.pick);

    // Daily reservation is one attempt per account, per Beijing day. A same
    // day retry becomes practice, while the next day gets a new formal attempt.
    const dailyServer = makeGame(); games.push(dailyServer);
    const dailyAccount = { guestId:'daily-cross-account', accountId:'90002', account:{ nickname:'跨日训练员', favoriteCharacterId:'specialweek' } };
    const formalDayOne = await finishInstant(dailyServer, dailyAccount);
    assert.equal(formalDayOne.result.practice, false);
    await request(dailyServer, 'POST', 'act', dailyAccount, {}, { id:formalDayOne.started.id, index:0, action:'leave', client:'finish' });
    const duplicateDayOne = await finishInstant(dailyServer, dailyAccount);
    assert.equal(duplicateDayOne.result.practice, true, 'same-day retry must not consume another formal attempt');
    await request(dailyServer, 'POST', 'act', dailyAccount, {}, { id:duplicateDayOne.started.id, index:0, action:'leave', client:'finish' });
    advance(86400000 + 1000);
    const oldPractice=await finishInstant(dailyServer,dailyAccount,'profile',formalDayOne.result.date);
    assert.equal(oldPractice.result.practice,true);
    assert.deepEqual(oldPractice.result.result.choices,formalDayOne.result.result.choices);
    assert.equal(oldPractice.result.date,formalDayOne.result.date);
    await request(dailyServer,'POST','act',dailyAccount,{},{id:oldPractice.started.id,index:0,action:'leave',client:'finish'});
    const formalDayTwo = await finishInstant(dailyServer, dailyAccount);
    assert.equal(formalDayTwo.result.practice, false, 'the next Beijing day must allow a new formal attempt');

    // Review retention is independent from the short answer clock.
    for (const delay of [149000, 151000, 299000, 301000]) {
      const reviewOwner = { guestId:`review-${delay}`, accountId:null, account:null };
      const review = await finishInstant(takeoverServer, reviewOwner);
      advance(delay);
      const got = await request(takeoverServer, 'GET', 'review', reviewOwner, { id:review.started.id, index:'0' });
      if (delay < 300000) assert.equal(got.status, 200, `${delay}ms review must remain available`);
      else assert.equal(got.status, 409, `${delay}ms review must be expired`);
    }

    // A guest's daily puzzle is yesterday's practice card on both sides of
    // Beijing midnight and never reserves today's ranked attempt.
    const dailyGuest = { guestId:'cross-day-guest', accountId:null, account:null };
    const dayOne = await finishInstant(takeoverServer, dailyGuest);
    const answerOne = dayOne.result.result.answer;
    advance(86400000 + 1000);
    const dayTwo = await finishInstant(takeoverServer, dailyGuest);
    assert.equal(dayOne.result.practice, true);
    assert.equal(dayTwo.result.practice, true);
    assert.notEqual(dayTwo.result.result.answer, undefined);
    assert.notEqual(answerOne, undefined);
  } finally {
    for (const game of games) { try { game.close(); } catch {} }
    store.close();
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(db + suffix); } catch {} }
    try { fs.rmSync(assets, { recursive:true, force:true }); } catch {}
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
