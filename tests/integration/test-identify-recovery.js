'use strict';

// Real HTTP, including server restarts. Text rounds need no media installation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createService } = require('../../src/server/server-battle.js');
const { createStore, configFrom } = require('../../src/battle/server/battle-store.js');
const { createProvider } = require('../../src/battle/server/identify-provider.js');
const { timeLimitsFor, defaultTimeLimitFor, kinds, groups, visual } = require('../../src/web/frontend/identify/rules.js');
const { scoringElapsed, answerLimit } = require('../../src/battle/server/battle-anti-cheat.js');
const { compareVisual } = require('../../src/battle/server/identify-visual.js');
const bank = require('../../data/sources/battle/identify-voice-lines.json');
const speakers = new Map(Object.entries(bank).flatMap(([id,lines])=>lines.map(line=>[line.ja,id])));

const root = path.resolve(__dirname, '../../data');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'identify-http-'));
const dbPath = path.join(tmp,'battle.sqlite');
let clock = Date.now(), accountId = '101';
const options = {DATA_DIR:root, dbPath, assetsDir:tmp, release:'identify-recovery-http-test', now:()=>clock,
  resolveAccount:()=>accountId && ({id:accountId,nickname:'玩家'})};
let service = createService(options);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://identify.test');
  Promise.resolve(service.handle(req, res, url.pathname, url.searchParams)).catch(error => {
    if (!res.headersSent) { res.writeHead(error.status || 500, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:error.code || 'test_error'})); }
  });
});
const cookies = new Map();
async function request(route, body, expected=200) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, body === undefined ? {
    headers:{Cookie:[...cookies.values()].join('; ')},
  } : {method:'POST', headers:{Cookie:[...cookies.values()].join('; '),'Content-Type':'application/json'}, body:JSON.stringify(body)});
  for (const cookie of response.headers.getSetCookie?.() || []) cookies.set(cookie.split('=')[0], cookie.split(';')[0]);
  const value = await response.json();
  assert.equal(response.status, expected, JSON.stringify(value));
  return value;
}
function answerFor(question) { return question.options?.[0]?.id || question.clue?.bank?.[0]?.id || 'specialweek'; }
const api = '/api/battle/identify/';
const roundOf = ({runId,question}) => ({runId, questionId:question.questionId, roundNonce:question.roundNonce});
const clue = (round,step) => request(api+'clue?'+new URLSearchParams({...round,step}));
const finish = run => request(api+'solo/finish',{runId:run.runId, abandon:true});

function clocks() {
  assert.deepEqual(groups.map(g=>g.label),['造型','细节','资料','台词']);
  assert.deepEqual(groups.flatMap(g=>g.types).sort(), Object.keys(kinds).sort());
  for (const type of Object.keys(kinds)) for (const room of [false,true]) {
    const mode = 'identify-'+type;
    const solo = visual.includes(type) ? [10,5,2,0] : type === 'history' ? [20,10,0] :
      ['match','reverse'].includes(type) ? [30,20,10,0] : [15,10,5,0];
    const valid = room ? solo.filter(t=>t>=5) : solo;
    const config = {mode, play:room ? 'race':'standard', answerMode:'blind'};
    assert.deepEqual(timeLimitsFor(type,room),valid);
    assert.deepEqual(timeLimitsFor(mode,room),valid);
    assert.equal(defaultTimeLimitFor(type,room),solo.includes(20) ? 20 : 10);
    assert.equal(configFrom(config).timeLimit, defaultTimeLimitFor(type,room));
    for (const timeLimit of [0,2,5,10,15,20,30,60]) {
      const build = () => configFrom({...config,timeLimit});
      if (valid.includes(timeLimit)) assert.equal(answerLimit(build()),timeLimit);
      else assert.throws(build,{code:'invalid_config'});
    }
  }
  for (const mode of ['song','chara-solo','chara-voice']) for (const timeLimit of [0,2,5,10,15,20,30]) {
    const build = () => configFrom({mode, timeLimit,answerMode:'blind'});
    if ([0,2,5,10].includes(timeLimit)) assert.equal(answerLimit(build()),timeLimit ? timeLimit+10 : 0);
    else assert.throws(build,{code:'invalid_config'});
  }
}

async function history() {
  for (const timeLimit of [20,10,0]) {
    clock += 60000;
    const config = {mode:'identify-history', timeLimit, answerMode:'blind'};
    let state = await request(api+'solo/start',config);
    const step = timeLimit * 200;
    const first = roundOf(state);
    assert.equal(state.question.clue.clueCount,5);
    assert.equal(state.question.clue.stepMs,step);
    assert.equal(state.question.clue.clues.length,1);
    assert.equal(state.question.clue.evidence,undefined);
    assert.deepEqual(state.stageCandidates,[]);
    if (timeLimit) {
      assert.equal((await clue(first,4)).clue.clues.length,1);
      state = await request(api+'solo/ready',first);
      clock = state.question.issuedAt + step - 1;
      assert.equal((await clue(first,4)).clue.clues.length,1);
      clock++;
      assert.ok(scoringElapsed(config,step)-scoringElapsed(config,step-1) > 1000);
    }
    const second = await clue(first,1);
    assert.equal(second.clue.clues.length,2);
    assert.equal(second.maxExposedStep,1);
    const next = await request(api+'solo/answer',{...first,answers:['specialweek'],answerMs:step-100});
    assert.equal(next.lastResult.stage,1);
    if (timeLimit) assert.equal(next.lastResult.elapsedMs,step);
    const {detail} = next.lastResult;
    assert.deepEqual(detail.clues.slice(0,2),second.clue.clues);
    assert.equal(detail.clues.length,5);
    assert.equal(Object.keys(detail.evidence).length,4);
    assert.ok(detail.raceId && detail.horseId);
    await request(api+'clue?'+new URLSearchParams(first),undefined,409);
    const current = roundOf(next);
    const ready = await request(api+'solo/ready',current);
    clock = ready.question.issuedAt + 3 * step;
    assert.equal((await clue(current,3)).clue.clues.length,4);
    service.close();
    service = createService(options);
    const restored = await request(api+'solo/state?resume=1&runId='+next.runId);
    assert.deepEqual(roundOf(restored),current);
    assert.equal(restored.question.clue.clues.length,4);
    assert.equal((await clue(current,1)).maxExposedStep,3);
    clock += step;
    assert.equal((await clue(current,4)).clue.clues.length,5);
    const last = await request(api+'solo/answer',{...current,answers:['specialweek'],answerMs:200});
    assert.equal(last.lastResult.stage,4);
    if (timeLimit) assert.equal(last.lastResult.elapsedMs,step*4);
    await finish(last);
  }
}

async function letters() {
  for (const answerMode of ['choice','blind']) {
    clock += 60000;
    let state = await request(api+'solo/start',{mode:'identify-match', answerMode});
    for (let n=0; n<2; n++) {
      const round = roundOf(state);
      const {question:q} = await request(api+'solo/ready',round);
      clock = q.issuedAt + 900;
      assert.equal(q.answerCount,3);
      assert.ok(q.orderedMatch);
      assert.equal(q.clue.lines.length,3);
      for (const line of q.clue.lines) assert.deepEqual(Object.keys(line).sort(),['ja','zh']);
      const ids = q.clue.lines.map(line=>speakers.get(line.ja));
      const [a,b,c] = ids;
      for (const bad of [[a],[a,b],[a,a,c],[a,b,'outside']])
        await request(api+'solo/answer',{...round, answers:bad},400);
      state = await request(api+'solo/answer',{...round, answers:n ? [a,b,c] : [b,a,c]});
      const {detail, correct} = state.lastResult;
      assert.equal(correct,!!n);
      assert.deepEqual(detail.pairResults,[!!n,!!n,true]);
      assert.deepEqual(detail.answer,ids);
      assert.deepEqual(detail.lines.map(l=>l.characterId),ids);
      assert.ok(detail.lines.every(l=>l.ja && l.zh && l.voiceUrl.startsWith(api+'voice?ticket=')));
    }
    await finish(state);
  }
  const reverse = await request(api+'solo/start',{mode:'identify-reverse',answerMode:'blind'});
  assert.deepEqual(reverse.stageCandidates,[]);
  const {umaRoster} = await request(api+'bootstrap?shape=compact&deferVoice=1');
  const roster = new Map(umaRoster.map(row=>[row.id,row]));
  for (const row of reverse.question.clue.bank) {
    assert.deepEqual(Object.keys(row).sort(),['id','ja','zh']);
    assert.match(row.id,/^line-\d+$/);
    const writer = roster.get(speakers.get(row.ja));
    assert.ok(writer);
    for (const name of [writer.ja,writer.zh].filter(Boolean)) assert.ok(!(row.ja+row.zh).includes(name));
    assert.ok(!row.ja.includes('/voice/') && !row.zh.includes('/voice/'));
  }
  await finish(reverse);
}

async function wardrobe(bootstrap) {
  const store = createStore(root,{...options,identify:true});
  const provider = createProvider({store});
  try {
    for (const type of visual) {
      const pool = bootstrap.pools['identify-'+type].answers.map(row=>row.id);
      for (const {id} of store.identificationRoster()) {
        assert.equal(pool.includes(id),!!compareVisual(type,id));
        assert.equal(provider.validAnswer({clue:{type}},id),pool.includes(id));
      }
    }
    const sample = await request(api+'example?type=eyes');
    const {id, costumeId} = sample;
    const picture = await request(api+'solo/start',{mode:'identify-eyes'});
    const unprepared = await request(api+'solo/ready',roundOf(picture),409);
    assert.equal(unprepared.error,'image_not_ready');
    assert.ok(!unprepared.message.includes('音频'));
    await finish(picture);
    assert.equal((await request(api+'example?type=eyes')).id,id);
    const personal = api+'example?type=eyes&character='+id;
    await request(personal,undefined,403);
    await request(api+'example?type=history',undefined,400);
    const url = api+'album?character='+id;
    assert.ok((await request(url)).outfits.every(o=>!o.unlocked && !o.full));
    const match = {kind:'solo',runId:'collection',config:{mode:'identify-eyes',timeLimit:10},finishedAt:clock,
      rounds:[{correct:true,clip:{detail:{answer:id,costumeId}}},{correct:false,clip:{detail:{answer:'other',costumeId}}}]};
    store.archive(accountId,{...match,runId:'practice',practice:true});
    assert.deepEqual((await request(api+'profile')).discoveries,{});
    store.archive(accountId,match);
    store.archive(accountId,match);
    const profile = await request(api+'profile');
    assert.deepEqual(profile.collection,[id]);
    assert.deepEqual(profile.discoveries[id],{parts:['eyes'], outfits:[costumeId], lastByPart:{eyes:costumeId}});
    assert.deepEqual((await request(api+'bootstrap')).discoveries,profile.discoveries);
    assert.deepEqual((await request(api+'bootstrap?shape=compact&deferVoice=1')).collection,[id]);
    const found = await request(personal);
    assert.equal(found.costumeId,costumeId);
    assert.ok(found.full && found.image && found.box.length===4);
    const album = await request(url);
    assert.deepEqual(album.unlockedParts,['eyes']);
    assert.deepEqual(album.outfits.filter(o=>o.unlocked && o.full).map(o=>o.id),[costumeId]);
    accountId = '102';
    await request(personal,undefined,403);
    assert.deepEqual((await request(api+'bootstrap?shape=compact&deferVoice=1')).collection,[]);
    assert.equal((await request(found.full,undefined,404)).error,'media_unavailable');
    // Old archive rows carried a display name and the signed portrait URL.
    // The look from the URL is the only reliable identifier in that format.
    const old = new DatabaseSync(path.join(tmp,'battle.identify.sqlite'));
    try {
      const rounds = [{correct:true,clip:{detail:{answer:id,outfit:sample.outfit,full:sample.full}}}];
      old.prepare('INSERT INTO battle_matches VALUES (?,?,?,?,?)').run(accountId,'old',clock,
        JSON.stringify({config:match.config,kind:'solo',runId:'old',finishedAt:clock}),JSON.stringify(rounds));
    } finally { old.close(); }
    assert.equal((await request(personal)).costumeId,costumeId);
    const after = await request(api+'profile');
    assert.equal(after.discoveries[id].lastByPart.eyes,costumeId);
    assert.deepEqual(after.discoveries[id].outfits,[costumeId]);
    assert.equal((await request(api+'history?runId=old')).rounds[0].clip.detail.full,sample.full);
    accountId = null;
    await request(personal,undefined,401);
    accountId = '101';
    assert.equal((await request('/api/battle/profile')).discoveries,undefined);
    assert.equal((await request(api+'stream?tok=bad',undefined,403)).error,'image_unavailable');
  } finally { store.close(); }
}

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    clocks();
    const bootstrap = await request('/api/battle/identify/bootstrap?shape=compact&deferVoice=1');
    assert.ok(bootstrap.pools['identify-profile'].count >= 4);
    const started = await request('/api/battle/identify/solo/start', {mode:'identify-profile', play:'standard', count:10, timeLimit:0, answerMode:'choice'});
    assert.equal(started.status, 'running');
    assert.ok(started.runId && started.question?.questionId);
    const round = {runId:started.runId, questionId:started.question.questionId, roundNonce:started.question.roundNonce, anchors:[]};
    const ready = await request('/api/battle/identify/solo/ready', round);
    const packet = {...round, answers:[answerFor(ready.question)], answerMs:1};
    const answered = await request('/api/battle/identify/solo/answer', packet);
    assert.ok(answered.lastResult?.detail, 'answer reveals identify detail');
    const duplicate = await request('/api/battle/identify/solo/answer', packet);
    assert.equal(duplicate.replayed, true, 'duplicate answer is idempotent');
    assert.deepEqual(duplicate.lastResult, answered.lastResult, 'duplicate answer returns the original result');
    const state = await request('/api/battle/identify/solo/state?recover=1&runId=' + encodeURIComponent(started.runId));
    assert.equal(state.recovery.runId, started.runId);
    assert.equal(state.recovery.status, 'running');
    assert.ok(state.recovery.question?.questionId, 'recovery keeps the next unanswered question');
    const again = await request('/api/battle/identify/solo/state?recover=1&runId=' + encodeURIComponent(started.runId));
    assert.deepEqual(again.recovery, state.recovery, 'recovery is stable and repeatable');
    await request('/api/battle/identify/solo/dismiss', {runId:started.runId}, 409);
    await request('/api/battle/identify/solo/finish', {runId:started.runId, abandon:true});
    await history();
    await letters();
    await wardrobe(bootstrap);
    console.log('identify HTTP recovery, timing, clue exposure, ordered letters and collection ok');
  } finally {
    await new Promise(resolve => server.close(resolve));
    service.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
