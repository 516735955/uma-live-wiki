'use strict';

// HTTP coverage for every identify type and both answer modes. Wiki/CI
// supplies the release assets; a normal checkout intentionally skips this.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createService } = require('../../src/server/server-battle.js');
const { kinds } = require('../../src/web/frontend/identify/rules.js');

if (!process.env.UMA_RUN_HTTP_IDENTIFY_TESTS) {
  console.log('identify HTTP integration skipped (set UMA_RUN_HTTP_IDENTIFY_TESTS=1 on Wiki/CI)');
  process.exit(0);
}
const assetsDir = process.env.UMA_BATTLE_ASSETS_DIR;
if (!assetsDir || !fs.statSync(assetsDir, {throwIfNoEntry:false})?.isDirectory()) {
  console.log('identify HTTP integration skipped (Wiki battle assets are unavailable)');
  process.exit(0);
}
const root = path.resolve(__dirname, '../../data');
const dbPath = process.env.UMA_IDENTIFY_TEST_DB || path.join(os.tmpdir(), `uma-identify-http-${process.pid}.sqlite`);
let clock = Date.now();
const service = createService({ DATA_DIR:root, dbPath, assetsDir, now:()=>clock, release:'identify-http-test' });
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
function answerFor(question, pool) {
  return question.options?.[0]?.id || question.clue?.bank?.[0]?.id || pool.answers[0].id;
}
function detailMedia(detail) {
  return [detail?.full, detail?.image, ...(detail?.alternatives || []).map(row=>row.asset), ...(detail?.lines || []).map(line => line.voiceUrl)].filter(Boolean);
}

(async () => {
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const bootstrap = await request('/api/battle/identify/bootstrap?shape=compact&deferVoice=1');
    const types = Object.keys(kinds);
    assert.equal(types.length, 13);
    const unavailable = types.filter(type => !bootstrap.pools?.['identify-' + type] || bootstrap.pools['identify-' + type].count < 4);
    assert.deepEqual(unavailable, [], 'all 13 pools must be available');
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
      const answer = {runId:started.runId, questionId:question.questionId, roundNonce:question.roundNonce, answers:[answerFor(question, pool)], answerMs:1};
      if (answerMode === 'blind' && !question.clue.bank) {
        const outside = bootstrap.umaRoster.find(person => !pool.answers.some(row => row.id === person.id));
        if (outside) {
          const rejected = await request('/api/battle/identify/solo/answer', {...answer, answers:[outside.id]}, 400);
          assert.equal(rejected.error, 'invalid_answers');
        }
      }
      const answered = await request('/api/battle/identify/solo/answer', answer);
      assert.ok(answered.lastResult, `${mode} answer result missing`);
      const { detail, rejection, correct } = answered.lastResult;
      assert.ok(detail && !rejection, mode + ' missing reveal');
      if (correct) assert.equal(detail.alternatives, undefined);
      for (const url of detailMedia(detail)) await media(url);
      if (detail.full) {
        const invalid = new URL(detail.full, 'http://identify.test');
        invalid.searchParams.delete('ticket');
        assert.equal((await raw(invalid.pathname + invalid.search)).status, 404);
      }
      assert.equal((await request('/api/battle/identify/solo/answer', answer)).replayed, true);
      await request('/api/battle/identify/solo/finish', {runId:started.runId, abandon:true});
      exercised++;
    }
    assert.equal(exercised, 26, `expected ordinary and blind coverage for all 13 modes (got ${exercised})`);
    console.log(`identify HTTP integration ok (${exercised} mode/answer-mode runs)`);
  } finally { await new Promise(resolve => server.close(resolve)); service.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
