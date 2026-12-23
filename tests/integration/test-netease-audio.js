'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createNetEaseAudio } = require('../../src/server/netease-audio.js');

const TRACK = '2688761896';
const DURATION = 300373;
const CDN = (id) => `https://m10.music.126.net/test/${id}.mp3`;

function radioFile() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'uma-radio-')), 'radio.json');
  test.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  fs.writeFileSync(file, JSON.stringify({ radio: '968692409', count: 1, tracks: {
    [TRACK]: { track: '999999999', program: '3072779422', seconds: 300 },
  }}));
  return file;
}

function row(id, level = 'exhigh', extra = {}) {
  return { id: Number(id), code: 200, url: CDN(id), level, type: 'mp3', time: DURATION, ...extra };
}

function audio(fetchJson) {
  return createNetEaseAudio({ radioFile: radioFile(), fetchJson }).lookup(TRACK, 'auto', DURATION, false, false);
}

test('auto selects the supported exhigh stream without network access', async () => {
  const calls = [];
  const result = await audio(async (endpoint, params) => {
    calls.push({ endpoint, level: params.get('level'), id: params.get('ids') });
    return { code: 200, data: [row(TRACK, params.get('level'))] };
  });
  assert.equal(result.status, 'full');
  assert.equal(result.actual, 'exhigh');
  assert.equal(calls[0].level, 'exhigh');
});

test('preview rows are refused and a full radio alternative is accepted', async () => {
  const result = await audio(async (endpoint, params) => {
    const id = JSON.parse(params.get('ids'))[0];
    if (String(id) === TRACK) return { code: 200, data: [row(id, 'exhigh', { freeTrialInfo: { end: 30 }, time: 30000 })] };
    return { code: 200, data: [row(id, 'exhigh', { br: 320000, size: Math.round(DURATION * 320000 / 8000) })] };
  });
  assert.equal(result.status, 'full');
  assert.equal(result.program, true);
  assert.equal(result.url, CDN('999999999'));
});

test('wrong-duration station fallback does not masquerade as a full stream', async () => {
  const result = await audio(async (endpoint, params) => {
    const id = JSON.parse(params.get('ids'))[0];
    return { code: 200, data: [row(id, 'exhigh', { time: DURATION - 8000, br: 320000, size: 12000000 })] };
  });
  assert.equal(result.status, 'preview');
  assert.notEqual(result.status, 'full');
});

test('a single source is fetched again after a CDN failure', async () => {
  let requests = 0;
  const client = createNetEaseAudio({ fetchJson: async (endpoint, params) => {
    requests += 1;
    return { code: 200, data: [row(JSON.parse(params.get('ids'))[0], params.get('level'))] };
  }});
  const first = await client.lookup(TRACK, 'auto', DURATION, false, false);
  assert.equal(first.status, 'full');
  client.failed(first);
  const second = await client.lookup(TRACK, 'auto', DURATION, false, false);
  assert.equal(second.status, 'full');
  assert.equal(requests, 2);
});

test('a failed primary falls back to all three MP3 rates, including programs without time or level', async () => {
  const client = createNetEaseAudio({ radioFile: radioFile(), fetchJson: async (endpoint, params) => {
    const id = JSON.parse(params.get('ids'))[0];
    const level = params.get('level');
    if (String(id) === TRACK) return { code: 200, data: level === 'exhigh' ? [row(id)] : [] };
    const br = { standard: 128000, higher: 192000, exhigh: 320000 }[level];
    return { code: 200, data: [row(id, null, { br, size: Math.round(DURATION * br / 8000), time: 0 })] };
  }});
  const first = await client.lookup(TRACK, 'exhigh', DURATION, false, false);
  client.failed(first);
  const next = await client.lookup(TRACK, 'exhigh', DURATION, true, true);
  assert.equal(next.program, true);
  assert.equal(next.status, 'full');
  assert.deepEqual(next.levels, ['standard', 'higher', 'exhigh']);
});
