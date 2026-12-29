'use strict';

// Wiki/CI supplies the full media library. Text prompts run in every checkout.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createService } = require('../../src/server/server-battle.js');
const { kinds, visual } = require('../../src/web/frontend/identify/rules.js');
const { compareVisual, visualOptions } = require('../../src/battle/server/identify-visual.js');

const withMedia = process.env.UMA_RUN_HTTP_IDENTIFY_TESTS === '1';
const assetsDir = process.env.UMA_BATTLE_ASSETS_DIR;
if (withMedia) assert.ok(assetsDir && fs.statSync(assetsDir).isDirectory(), 'Wiki battle assets are required');
const root = path.resolve(__dirname, '../../data');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'identify-session-'));
const dbPath = process.env.UMA_IDENTIFY_TEST_DB || path.join(tmp,'test.sqlite');
let clock = Date.now();
const service = createService({ DATA_DIR:root, dbPath, assetsDir, now:()=>clock, release:'identify-http-test',
  resolveAccount:()=>({id:'505',nickname:'玩家'}) });
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://identify.test');
  Promise.resolve(service.handle(req, res, url.pathname, url.searchParams)).catch(error => {
    if (!res.headersSent) { res.writeHead(error.status || 500, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:error.code || 'test_error'})); }
  });
});
const cookies = new Map();
async function raw(route, options = {}) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    ...options, headers:{Cookie:[...cookies.values()].join('; '), ...options.headers},
  });
  for (const cookie of response.headers.getSetCookie?.() || []) cookies.set(cookie.split('=')[0], cookie.split(';')[0]);
  return response;
}
async function request(route, body, expected=200) {
  const response = await raw(route, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
  const value = await response.json();
  assert.equal(response.status, expected, JSON.stringify(value));
  return value;
}
async function media(route) {
  const response = await raw(route);
  assert.equal(response.status, 200, route);
  const type = response.headers.get('content-type') || '';
  assert.ok(type.startsWith('image/') || type.startsWith('audio/'), route);
  assert.ok((await response.arrayBuffer()).byteLength > 0, route);
}
function answersFor(question, pool) {
  const options = question.options.length ? question.options : question.clue.bank || pool.answers;
  return options.slice(0, question.answerCount).map(row => row.id);
}
function detailMedia(detail) {
  return [detail?.full, detail?.image, ...(detail?.alternatives || []).map(row=>row.asset), ...(detail?.lines || []).map(line => line.voiceUrl)].filter(Boolean);
}

async function collectColors() {
  const api = '/api/battle/identify/';
  const before = await request(api+'profile');
  clock += 60000;
  let state = await request(api+'solo/start',{mode:'identify-colors',timeLimit:10});
  const collected = [];
  while (state.status === 'running') {
    const {runId,question:{questionId,roundNonce,options,clue}} = state;
    const packet = {runId,questionId,roundNonce};
    const expected = options.find(({id}) => visualOptions(id).outfits.some(look =>
      compareVisual('colors',id,look.id)?.colors.join() === clue.colors.join()));
    assert.ok(expected);
    const ready = await request(api+'solo/ready',packet);
    clock = ready.question.issuedAt + 1200;
    state = await request(api+'solo/answer',{...packet,answers:[expected.id],answerMs:1200});
    assert.ok(state.lastResult.correct);
    collected.push(state.lastResult.detail);
  }
  assert.equal(collected.length,10);
  const profile = await request(api+'profile');
  assert.deepEqual(new Set(profile.collection),new Set([...before.collection,...collected.map(r=>r.answer)]));
  for (const {answer, costumeId} of collected) {
    const found = profile.discoveries[answer];
    assert.ok(found.parts.includes('colors') && found.outfits.includes(costumeId));
    assert.equal(found.lastByPart.colors,costumeId);
  }
  const {answer, costumeId} = collected[0];
  const demo = await request(api+'example?type=colors&character='+answer);
  assert.equal(demo.costumeId,costumeId);
  assert.equal(demo.samples.length,7);
  assert.deepEqual(demo.colors,collected[0].colors);
  await media(demo.full);
  const album = await request(api+'album?character='+answer);
  assert.ok(album.outfits.every(look => look.unlocked === Boolean(look.full)));
  await media(album.outfits.find(look => look.id===costumeId).full);
}

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const bootstrap = await request('/api/battle/identify/bootstrap?shape=compact&deferVoice=1');
    const types = Object.keys(kinds).filter(type => withMedia || !visual.includes(type));
    assert.equal(types.length, withMedia ? 13 : 5);
    const before = bootstrap.collection;
    const unavailable = types.filter(type => !bootstrap.pools?.['identify-' + type] || bootstrap.pools['identify-' + type].count < 4);
    assert.deepEqual(unavailable, [], 'all tested pools must be available');
    let exercised = 0;
    for (const type of types) for (const answerMode of ['choice', 'blind']) {
      clock += 4000;
      const mode = 'identify-' + type;
      const pool = bootstrap.pools[mode];
      const started = await request('/api/battle/identify/solo/start', {mode, answerMode, play:'standard', count:10, timeLimit:0});
      assert.equal(started.config.mode, mode);
      assert.equal(started.question.answerLimitSec, 0);
      const question = started.question;
      assert.ok(question.questionId && Number.isInteger(question.roundNonce));
      assert.equal(question.options.length, answerMode === 'blind' ? 0 : 4);
      assert.ok(question.clue, `${mode} clue missing`);
      // Image clues must be fetched before ready, matching the browser client.
      if (question.audioToken) await media('/api/battle/identify/stream?tok=' + encodeURIComponent(question.audioToken) + '&prefetch=1');
      const ready = await request('/api/battle/identify/solo/ready', {runId:started.runId, questionId:question.questionId, roundNonce:question.roundNonce, anchors:[]});
      assert.equal(ready.question.questionId, question.questionId);
      const answer = {runId:started.runId, questionId:question.questionId, roundNonce:question.roundNonce, answers:answersFor(question, pool), answerMs:1};
      if (answerMode === 'blind' && ['shoes','ornament','colors'].includes(type)) {
        const outside = bootstrap.umaRoster.find(row => !pool.answers.some(a=>a.id===row.id));
        assert.ok(outside);
        const bad = await request('/api/battle/identify/solo/answer', {...answer, answers:[outside.id]}, 400);
        assert.equal(bad.error, 'invalid_answers');
      }
      const answered = await request('/api/battle/identify/solo/answer', answer);
      assert.ok(answered.lastResult, `${mode} answer result missing`);
      const { detail, rejection, correct } = answered.lastResult;
      assert.ok(detail && !rejection, mode + ' missing reveal');
      if (type === 'match') {
        assert.equal(detail.lines.length, 3);
        assert.equal(new Set(detail.lines.map(line => line.voiceUrl)).size, 3);
        assert.deepEqual(detail.pairResults, detail.answer.map((id,i) => id === answer.answers[i]));
      }
      if (correct) assert.equal(detail.alternatives, undefined);
      if (withMedia) for (const url of detailMedia(detail)) await media(url);
      if (detail.full) {
        const invalid = new URL(detail.full, 'http://identify.test');
        invalid.searchParams.delete('ticket');
        assert.equal((await raw(invalid.pathname + invalid.search)).status, 404);
      }
      assert.equal((await request('/api/battle/identify/solo/answer', answer)).replayed, true);
      await request('/api/battle/identify/solo/finish', {runId:started.runId, abandon:true});
      exercised++;
    }
    assert.equal(exercised, types.length * 2);
    assert.deepEqual((await request('/api/battle/identify/profile')).collection,before);
    if (!withMedia) return console.log('identify HTTP integration ok (10 text runs, use Wiki assets for visual and media checks)');
    for (const type of ['shoes','ornament','colors','eyes','silhouette']) {
      const demo = await request('/api/battle/identify/example?type='+type);
      await media(demo.full);
      if (type !== 'colors') await media(demo.image);
    }
    await collectColors();
    console.log(`identify HTTP integration ok (${exercised} mode/answer-mode runs, examples and formal collection)`);
  } finally {
    await new Promise(resolve => server.close(resolve));
    service.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
