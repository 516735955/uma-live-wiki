'use strict';

// Recovery and duplicate-submit contract over real HTTP. The Wiki release
// supplies the assets and database environment; local checkouts skip it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createService } = require('../../src/server/server-battle.js');

if (!process.env.UMA_RUN_HTTP_IDENTIFY_TESTS) {
  console.log('identify HTTP recovery skipped (set UMA_RUN_HTTP_IDENTIFY_TESTS=1 on Wiki/CI)');
  process.exit(0);
}
const assetsDir = process.env.UMA_BATTLE_ASSETS_DIR;
if (!assetsDir || !fs.statSync(assetsDir, {throwIfNoEntry:false})?.isDirectory()) {
  console.log('identify HTTP recovery skipped (Wiki battle assets are unavailable)');
  process.exit(0);
}
const root = path.resolve(__dirname, '../../data');
const dbPath = process.env.UMA_IDENTIFY_TEST_DB || path.join(os.tmpdir(), `uma-identify-recovery-http-${process.pid}.sqlite`);
const service = createService({DATA_DIR:root, dbPath, assetsDir, release:'identify-recovery-http-test'});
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

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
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
    console.log('identify HTTP recovery integration ok');
  } finally { await new Promise(resolve => server.close(resolve)); service.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
