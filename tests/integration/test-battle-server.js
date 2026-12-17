const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const { execFileSync, spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream');
const { DatabaseSync } = require('node:sqlite');
const { createService } = require('../../src/server/server-battle.js');
const { createService: createApplication } = require('../../src/server/server-application.js');
const { createAccountService } = require('../../src/server/server-account.js');
const { solveAccountChallenge } = require('../../src/server/account-challenge.js');
const { createStore } = require('../../src/battle/server/battle-store.js');
const { createGuard, createDeck, commonWindows } = require('../../src/battle/server/battle-anti-cheat.js');
const { formatMarginLabel, distanceFor } = require('../../src/battle/server/battle-rooms.js');
const { createService: createStatic } = require('../../src/server/server-static.js');
const zlib = require('node:zlib');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-battle-'));
const manifests = path.join(dataDir, 'sources/battle');
const assets = path.join(dataDir, 'battle_assets');
const dbPath = path.join(dataDir, 'runtime.sqlite');
fs.mkdirSync(manifests, { recursive: true });
fs.mkdirSync(assets, { recursive: true });
let now = 20_000_000;
const charactersById = new Map(Array.from({ length: 4 }, (_, index) => {
  const id = 'c' + (index + 1);
  return [id, { id, zh: '角色' + (index + 1), av: '/avatars/' + id + '.png', role_type: 'uma' }];
}));
fs.mkdirSync(path.join(dataDir, 'sources/characters'), { recursive: true });
fs.mkdirSync(path.join(dataDir, 'generated'), { recursive: true });
fs.writeFileSync(path.join(dataDir, 'sources/characters/character-index-data.js'), 'window.CHAR_INDEX = ' + JSON.stringify([...charactersById.values()]) + ';');
fs.writeFileSync(path.join(dataDir, 'generated/horses-list.js'), 'window.HORSES = [{"id":"horse1","cids":["c1","c2","c3","c4"]}];');
fs.writeFileSync(path.join(dataDir, 'generated/voice-actor-profiles.json'), JSON.stringify({ voice_actors: [{
  id: 'va1', identity: { zh: '声优' }, roles: [...charactersById.keys()].map(character_id => ({ character_id })),
}] }));
const codes = new Map();
const origin = 'http://127.0.0.1';
const account = createAccountService({
  config: { file: path.join(dataDir, 'accounts.sqlite'), origin, secret: 'offline-battle-account-test-secret',
    secure: false, maintainers: new Set() },
  dataDir, catalogStore: { get: async () => ({ charactersById }) },
  sendCode: async (email, code) => codes.set(email, code),
});
const battle = createService({
  DATA_DIR: dataDir, dbPath, devAssets: true, allowSmallModelCatalog: true, now: () => now,
  resolveAccount: account.resolveAccount,
  nameTaken: account.nameTaken, battlePlayers: account.battlePlayers,
});
const root = path.resolve(__dirname, '..', '..');
const staticFiles = createStatic({ ROOT: root, fs, path, pipeline, zlib: require('node:zlib') });
const app = createApplication({
  http, path, fs, ROOT: root, PORT: 0, AUTO_CRAWL_DISABLED: true,
  INDEX_FILE: 'src/web/index.html', reloadLantis() {},
  handleBattle: battle.handle, initialBattlePageData: battle.initialPageData,
  serveBattleAsset: battle.staticAsset, handleAccount: account.handle,
  isInsideRoot: staticFiles.isInsideRoot, serveFile: staticFiles.serveFile,
  sendJson(res, status, data) { res.writeHead(status); res.end(JSON.stringify(data)); },
});
app.start();
const tick = (ms = 600) => { now += ms; };

function seed() {
  const solo = [], voice = [], song = [], recordedSongs = [];
  for (let n = 1; n <= 4; n++) {
    const character = 'c' + n;
    const track = 'voice-secret-' + n + '.wav';
    fs.writeFileSync(path.join(assets, track), character + ':private-audio');
    solo.push({ character_id: character, name: '角色' + n, audio_path: track,
      active_segments: [[5, 16], [30, 40]], filters: { group: 'A' } });
    voice.push({ character_id: character, label: '角色' + n, audio_path: track, category: 'story',
      duration_sec: [2, '5', 10, 16][n - 1],
      japanese: '台詞' + n, chinese: '台词' + n });
    const songFile = 'song-secret-' + n + '.wav';
    fs.writeFileSync(path.join(assets, songFile), 's' + n + ':private-audio');
    const metadata = { song_id: 's' + n, title: '歌曲' + n, cover: '/cover.jpg', album_id: 'album1',
      cover_preview: n === 1 ? '/preview.webp' : undefined,
      album_name: '专辑', release_series: 'single', tier: 'solo', year: '2024',
      character_ids: [character], voice_actor_ids: ['va1'], creator_ids: ['creator1'], performance_count: 2,
      first_audible_sec: 4, duration_sec: 40,
      creators: [{ id: 'creator1', name: '作家', role: 'composer' }],
      live_events: [{ id: 'event1', title: '演出', date: '2024-01-01' }],
      timed_lyrics: Array.from({ length: 40 }, (_, t) => ({ t, text: '歌詞 ' + t })) };
    song.push({ ...metadata, file: songFile });
    recordedSongs.push({ ...metadata, track_id: '999' + n, audio_url: '/api/audio?track=999' + n });
  }
  fs.writeFileSync(path.join(assets, 'oke.wav'), 'accompaniment');
  fs.writeFileSync(path.join(assets, 'model.glb'), 'glTF');
  for (const [file, data] of [
    ['3d/anims/dance.umac', 'UMAC-test'], ['3d/props/jukebox.glb', 'glTF-test'],
    ['solo/1001/oke.mp3', 'ID3-accompaniment'], ['voice/1001/story/v-1001-1.mp3', 'ID3-dialogue'],
  ]) {
    const dest = path.join(assets, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
  const input = {
    'song-pool': { songs: song },
    'solo-manifest': { songs: [{ live_id: '1001', song_id: 'secret-song', title: '测试曲', oke_path: 'oke.wav', singers: solo }] },
    'voice-manifest': { voices: voice },
    'model-manifest': {
      models: [{ character_id: 'c1', variants: [{ path: 'model.glb', outfit: '决胜服' }] }],
      animations: [{ id: 'dance', path: '3d/anims/dance.umac', downloaded: true }],
      props: [{ id: 'jukebox', path: '3d/props/jukebox.glb', downloaded: true }],
    },
  };
  for (const [name, payload] of Object.entries(input)) {
    fs.writeFileSync(path.join(manifests, name + '.json'), JSON.stringify(payload));
  }
  return recordedSongs;
}

function client(session = []) {
  const cookies = new Map(session);
  const base = 'http://127.0.0.1:' + app.server.address().port;
  async function raw(route, options = {}) {
    const res = await fetch(base + route, { ...options,
      headers: { Cookie: [...cookies.values()].join('; '), ...options.headers } });
    for (const cookie of res.headers.getSetCookie()) cookies.set(cookie.split('=')[0], cookie.split(';')[0]);
    return res;
  }
  async function request(endpoint, body, status = 200) {
    const res = await raw('/api/battle/' + endpoint, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data));
    return data;
  }
  async function audio(tok, headers = {}, status = 200, query = '') {
    const streamPath = tok.startsWith('p.') ? '/api/battle/audio/' : '/api/battle/stream?tok=';
    const res = await raw(streamPath + encodeURIComponent(tok) + query, { headers });
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(res.status, status, bytes.toString());
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.equal(res.headers.has('content-disposition'), false);
    assert.equal(res.headers.has('location'), false);
    return { res, bytes };
  }
  return { request, raw, audio, anotherDevice: () => client([...cookies].filter(([name]) => name !== 'uma_battle_guest')) };
}

function assertPublic(question, count, blind = false) {
  assert.ok(question.questionId);
  assert.ok(Number.isInteger(question.roundNonce));
  assert.equal(question.answerCount, count);
  assert.equal(question.audioTokens.length, count);
  assert.equal(question.options.length, blind ? 0 : 4);
  assert.equal(new Set(question.options.map(option => option.id)).size, question.options.length);
  for (const token of question.audioTokens) assert.match(token, /^[\w-]{24}\.[\w-]{43}$/);
  assert.equal(question.audioToken, question.audioTokens[0]);
  const fields = ['questionId', 'roundNonce', 'options', 'answerCount', 'audioToken', 'audioTokens',
    'startSec', 'durationSec', 'answerLimitSec'];
  if (question.okeToken) fields.push('okeToken');
  assert.deepEqual(Object.keys(question).sort(), fields.sort());
  for (const option of question.options) assert.deepEqual(Object.keys(option).sort(),
    option.id.startsWith('s') ? ['album_name', 'cover', 'id', 'label'] : ['id', 'label']);
}

async function identify(who, question) {
  return Promise.all(question.audioTokens.map(async tok => (await who.audio(tok)).bytes.toString().split(':')[0]));
}

async function readySolo(who, run) {
  const state = await who.request('solo/ready', { runId: run.runId, ...payload(run.question, []) });
  tick(state.question.issuedAt - state.serverTime);
  run.question = state.question;
}

async function listen(who, run) {
  const answers = await identify(who, run.question);
  await readySolo(who, run);
  return answers;
}

const opposite = id => id[0] + (Number(id[1]) % 4 + 1);
const payload = (question, answers) => ({ questionId: question.questionId, roundNonce: question.roundNonce, answers });
const soloAnswer = (who, run, answers, status = 200) => who.request('solo/answer', {
  runId: run.runId, ...payload(run.question, answers),
}, status);
const action = (who, room, verb, extra, status = 200) => who.request('rooms/action', { room, action: verb, ...extra }, status);
const poll = (who, code) => who.request('room?room=' + code);
const submit = (who, room, answers) => action(who, room.code, 'submit', payload(room.question, answers));

async function testRoutesAndPools(recordedSongs) {
  const who = client();
  const boot = await who.request('bootstrap');
  assert.equal(boot.identity.kind, 'guest');
  assert.deepEqual(boot.roomTypes, ['race']);
  assert.deepEqual(Object.keys(boot.rankIcons), ['G', 'F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'UG', 'UF', 'UE']);
  for (const [rank, url] of Object.entries(boot.rankIcons)) {
    assert.equal(url, '/media/battle/ranks/' + rank.toLowerCase() + '.png');
    const response = await who.raw(url);
    assert.equal(response.status, 200);
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(png.readUInt32BE(16) >= 148 && png.readUInt32BE(20) >= 148);
    assert.equal(png[25], 6);
  }
  assert.equal(boot.pools.song.recordings, 4);
  const compactBoot = await who.request('bootstrap?shape=compact');
  const entry='bootstrap?shape=compact&deferVoice=1';
  const [first,other]=await Promise.all([who.request(entry),client().request(entry)]);
  assert.deepEqual(first.models,other.models);
  assert.equal(first.identity.guest_id,boot.identity.guest_id);
  assert.notEqual(first.identity.guest_id,other.identity.guest_id);
  assert.equal(first.pools['chara-voice'].pending,true);
  assert.deepEqual(compactBoot.pools.song.answers, boot.pools.song.answers);
  assert.equal(compactBoot.pools['chara-voice'].answers, undefined);
  assert.deepEqual(compactBoot.umaRoster, boot.umaRoster);
  assert.deepEqual(boot.pools.song.answers[0], { id: 's1', label: '歌曲1', cover: '/preview.webp', album_name: '专辑' });
  assert.deepEqual(boot.umaRoster.map(row => row.id), [...charactersById.keys()]);
  assert.deepEqual(boot.pools['chara-solo'].filters.group, ['A']);
  assert.deepEqual(boot.pools['chara-voice'].filters.category, ['story']);
  assert.equal(boot.models.length, 1);
  let modelUrl = boot.models[0].assetUrl;
  assert.match(modelUrl, /[?&]stage=1(?:&|$)/);
  assert.match(modelUrl, /[?&]v=[^&]+/);
  const model = await who.raw(modelUrl, { headers: { 'Accept-Encoding': 'gzip' }, signal: AbortSignal.timeout(5000) });
  assert.equal(model.headers.get('content-type'), 'model/gltf-binary');
  assert.equal(model.headers.get('content-encoding'), 'gzip');
  assert.equal(await model.text(), 'glTF');
  const brotli = await who.raw(modelUrl, { headers: { 'Accept-Encoding': 'gzip;q=0, *;q=1' } });
  assert.equal(brotli.headers.get('content-encoding'), 'br');
  assert.equal(await brotli.text(), 'glTF');
  assert.notEqual(brotli.headers.get('etag'), model.headers.get('etag'));
  const plain = await who.raw(modelUrl, { headers: { 'Accept-Encoding': 'gzip;q=0, br;q=0, *;q=1' } });
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(await plain.text(), 'glTF');
  assert.notEqual(plain.headers.get('etag'), model.headers.get('etag'));
  const head = await client().raw(modelUrl, {method: 'HEAD', headers: {'Accept-Encoding':'identity'}});
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('set-cookie'), null);
  assert.equal(head.headers.get('content-length'), '4');
  const weak = await who.raw(modelUrl, {headers:{
    'Accept-Encoding':'identity', 'If-None-Match':'"old", W/' + plain.headers.get('etag'),
  }});
  assert.equal(weak.status, 304);
  const changed = await who.raw(modelUrl, {headers:{Range:'bytes=0-1','If-Range':'"old"'}});
  assert.equal(changed.status, 200);
  assert.equal(await changed.text(), 'glTF');
  const unchanged = await who.raw(modelUrl, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': model.headers.get('etag') } });
  assert.equal(unchanged.status, 304);
  const partial = await who.raw(modelUrl, { headers: { Range: 'bytes=0-1', 'Accept-Encoding': 'gzip' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-encoding'), null);
  assert.equal(await partial.text(), 'gl');
  const stageFile = path.join(assets, 'model.stage.glb');
  const stageSidecar = stageFile + '.br';
  fs.writeFileSync(stageFile, 'glTF-stage');
  fs.writeFileSync(stageSidecar, zlib.brotliCompressSync(Buffer.from('glTF-stage')));
  const stageUrl = (await who.request('bootstrap')).models[0].assetUrl;
  modelUrl = stageUrl;
  const staged = await who.raw(stageUrl, { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(staged.headers.get('content-encoding'), 'br');
  assert.equal(await staged.text(), 'glTF-stage');
  fs.writeFileSync(stageFile, 'glTF-stage-new');
  fs.writeFileSync(stageSidecar, Buffer.from('truncated-sidecar'));
  fs.utimesSync(stageSidecar, new Date(), new Date(Date.now() + 1000));
  modelUrl = (await who.request('bootstrap')).models[0].assetUrl;
  const corruptStage = await who.raw(modelUrl, { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(corruptStage.headers.get('content-encoding'), 'br');
  assert.equal(await corruptStage.text(), 'glTF-stage-new');
  assert.deepEqual(boot.animations, ['/api/battle/stage/dance.umac']);
  assert.equal(await (await who.raw(boot.animations[0])).text(), 'UMAC-test');
  assert.equal(await (await who.raw(boot.jukebox)).text(), 'glTF-test');
  await who.request('stage/other.umac', undefined, 404);
  assert.doesNotMatch(JSON.stringify(boot), /secret|(?<!\d)999[1-4](?!\d)/);
  for (const route of ['/zh-Hans/music/battle?room=TEST', '/battle', '/battle/']) {
    const html = await who.raw(route);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('cache-control'), /private,\s*no-store/);
    assert.match(html.headers.get('vary'), /Cookie/);
    const entry = JSON.parse((await html.text()).match(/id="uma-battle-entry"[^>]*>([^<]+)/)[1]);
    assert.equal(entry.modelUrl, modelUrl);
    assert.equal((await who.raw(route, { method: 'HEAD' })).status, 200);
  }
  assert.doesNotMatch(await (await who.raw('/zh-Hans/')).text(), /battle\.css|<battle-page/);
  const manifest = await who.raw('/src/battle/client/manifest.webmanifest');
  assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json/);
  assert.match(manifest.headers.get('cache-control'), /no-cache/);
  assert.deepEqual(await manifest.json(), {
    name: '托雷纳听音挑战', short_name: '听音挑战', lang: 'zh-Hans',
    start_url: '/zh-Hans/music/battle', display: 'standalone',
    background_color: '#060b18', theme_color: '#f3f5fa', icons: [
      { src: '/media/battle/mark-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/media/battle/mark-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      { src: '/media/battle/mark.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
    ],
  });
  assert.match(await (await who.raw('/data/pinyin_dict.js')).text(), /^window\.UmaSearchPronunciations =/);
  const dev = await who.raw('/assets/battle/voice-secret-1.wav', { headers: { Range: 'bytes=0-1' } });
  assert.equal(dev.status, 206);
  assert.equal(await dev.text(), 'c1');
  for (const [file, type, prefix] of [
    ['3d/anims/dance.umac', 'application/octet-stream', 'UMAC'],
    ['3d/props/jukebox.glb', 'model/gltf-binary', 'glTF'],
    ['solo/1001/oke.mp3', 'audio/mpeg', 'ID3-'],
    ['voice/1001/story/v-1001-1.mp3', 'audio/mpeg', 'ID3-'],
  ]) {
    const route = '/assets/battle/' + file;
    for (const headers of [{}, { Range: 'bytes=0-3' }]) {
      const asset = await who.raw(route, { headers });
      assert.equal(asset.status, headers.Range ? 206 : 200);
      assert.equal(asset.headers.get('content-type'), type);
      assert.equal(asset.headers.get('accept-ranges'), 'bytes');
      const bytes = await asset.text();
      assert.equal(headers.Range ? bytes : bytes.slice(0, 4), prefix);
    }
  }
  for (const route of ['/data/sources/battle/song-pool.json', '/data/battle_assets/voice-secret-1.wav']) {
    const response = await who.raw(route);
    assert.equal(response.status, 404);
    await response.text();
  }
  const tooBig = await who.raw('/api/battle/solo/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname: 'a'.repeat(64 * 1024) }),
  });
  assert.equal(tooBig.status, 413);
  assert.equal((await tooBig.json()).error, 'body_too_large');
  const crossSite = await who.raw('/api/battle/bootstrap', { headers: { Origin: 'https://external.example' } });
  assert.equal(crossSite.status, 403);
  await crossSite.text();
  const file = path.join(manifests, 'song-pool.json');
  fs.writeFileSync(file, '');
  assert.equal((await who.request('bootstrap')).pools.song.recordings, 0);
  fs.writeFileSync(file, JSON.stringify(recordedSongs));
  assert.equal((await who.request('bootstrap')).pools.song.recordings, 0);
  const full = path.join(assets, 'song', 'full');
  fs.mkdirSync(full, { recursive: true });
  const tracks = {};
  for (const [i, row] of recordedSongs.entries()) {
    const file = 'song/full/' + row.track_id + '.mp3';
    fs.copyFileSync(path.join(assets, 'song-secret-' + (i + 1) + '.wav'), path.join(assets, file));
    tracks[row.track_id] = { file, complete: true, bitrate: 128000, bytes: fs.statSync(path.join(assets, file)).size,
      duration_sec: 40, first_audible_sec: 4, active_segments: [[4, 26]] };
  }
  fs.writeFileSync(path.join(full, 'index.json'), JSON.stringify({ schema_version: 2, tracks }));
  const run = await who.request('solo/start', { mode: 'song' });
  assert.equal(run.lastResult, null);
  assert.deepEqual(run.question.options.toSorted((a, b) => a.id.localeCompare(b.id)), boot.pools.song.answers);
  const answers = await listen(who, run);
  tick();
  const { lastResult } = await soloAnswer(who, run, answers);
  const suffix = answers[0].slice(1);
  const expectedSongDetail = {
    cover: '/cover.jpg', album_id: 'album1', album_name: '专辑', release_series: 'single', tier: 'solo',
    year: '2024', character_ids: ['c' + suffix], voice_actor_ids: ['va1'], creator_ids: ['creator1'],
    performance_count: 2, lyric_snippet: '歌詞 ' + (Math.ceil(run.question.startSec) - 1) + '\n歌詞 ' + Math.ceil(run.question.startSec),
    characters: [{ character_id: 'c' + suffix, label: '角色' + suffix, av: '/avatars/c' + suffix + '.png',
      main: '', sub: '', voice_actor_id: 'va1', voice_actor_name: '声优' }],
    creators: [{ id: 'creator1', name: '作家', role: 'composer' }],
    live_events: [{ id: 'event1', title: '演出', date: '2024-01-01' }],
    track_id: '999' + suffix,
    relations: [
      { kind: 'character', id: 'c' + suffix, label: '角色' + suffix, avatar: '/avatars/c' + suffix + '.png' },
      { kind: 'voice', id: 'va1', label: '声优' },
      { kind: 'song', id: 's' + suffix, label: '歌曲详情' },
      { kind: 'album', id: 'album1', label: '专辑详情' },
    ],
  };
  if (lastResult.detail.cover_preview) expectedSongDetail.cover_preview = lastResult.detail.cover_preview;
  assert.deepEqual(lastResult.detail, expectedSongDetail);
  await who.request('solo/finish', { runId: run.runId, abandon: true });

  const timed = await who.request('solo/start', { mode: 'song', timeLimit: 2, clock: 'ready' });
  const q = timed.question;
  const pick = [q.options[0].id];
  const round = { runId: timed.runId, questionId: q.questionId, roundNonce: q.roundNonce };
  await soloAnswer(who, timed, pick, 409);
  await who.request('solo/ready', round, 409);
  await who.audio(q.audioToken, {}, 200, '&prefetch=1');
  tick(5000);
  const ready = await who.request('solo/ready', round);
  assert.ok(ready.question.issuedAt > ready.serverTime);
  await soloAnswer(who, timed, pick, 409);
  assert.equal((await who.request('solo/ready', round)).question.issuedAt, ready.question.issuedAt);
  tick(ready.question.issuedAt - ready.serverTime + 100);
  const fast = await soloAnswer(who, timed, pick);
  assert.equal(fast.lastResult.rejection, 'answer_too_fast');
  assert.equal(fast.score, 0);
  assert.equal(fast.played, 1);
  const { history } = await who.request('solo/state?runId=' + timed.runId);
  assert.ok(history[0].expected[0].label && history[0].detail.cover && history[0].replayTokens.length);
  await who.audio((await who.request('solo/replay', round)).audioToken);
  const answer = await listen(who, fast);
  const packet = { runId: fast.runId, ...payload(fast.question, answer), answerMs: 1999 };
  tick(22_000);
  const delayed = await who.request('solo/answer', packet);
  assert.equal(delayed.lastResult.correct, true);
  assert.equal(delayed.lastResult.timedOut, false);
  assert.equal(delayed.lastResult.elapsedMs, 2000);
  const duplicate = await who.request('solo/answer', packet);
  assert.equal(duplicate.replayed, true);
  assert.equal(duplicate.played, delayed.played);
  assert.equal(duplicate.score, delayed.score);
  await who.request('solo/finish', { runId: timed.runId, abandon: true });
}

function testSoloSeekWindows() {
  const duplicate = [
    { id: 'a', activeSegments: [[0, 6]] },
    { id: 'a', activeSegments: [[13, 30], [0, 10]] },
    { id: 'b', activeSegments: [[0, 30]], durationSec: 21 },
  ];
  const windows = commonWindows(duplicate, 2, 2);
  assert.ok(windows.some(w => w.start < 6000 && w.end > 6000));
  assert.ok(windows.some(w => w.start > 13000));
  assert.ok(windows.every(w => w.end <= 19001 && new Set(w.ids).size === 2));
  // Never Looking Back: a vocal fades before a long break and the MP3
  // container reports a further 24 ms after the last decoded sample.
  const rows = [13.826, 14.055, 13.46, 13.84].map((begin, index) => ({
    id: String(index), label: 'voice' + index, group: '1004', durationSec: 126.62,
    activeSegments: [[begin, 31.4], [44.8, 57.1], [126.6, 126.624]],
  }));
  for (const timeLimit of [0, 2, 5, 10]) {
    const span = timeLimit || 10;
    const windows = commonWindows(rows, timeLimit, 4);
    assert.equal(windows.length, 2);
    for (const { start, end } of windows) {
      assert.ok(rows.every(row => row.activeSegments.some(([a, b]) =>
        start / 1000 >= a && (end - 1) / 1000 + span <= b)));
    }
    for (const answerMode of ['blind', 'choice']) {
      const draw = createDeck(rows, { mode: 'chara-solo', play: 'race', answerMode, timeLimit });
      const q = draw();
      assert.equal(q.picked.length, 2);
      for (const row of q.picked) assert.ok(row.activeSegments.some(([a, b]) =>
        q.startSec >= a && q.startSec + span <= b));
      assert.equal(Boolean(q.playToEnd), !timeLimit);
    }
  }
}

async function testSolo() {
  const who = client();
  await signIn(who, 'scores@example.invalid');
  assert.equal((await who.request('credits')).cards.length,3);
  await who.request('solo/start', {mode:'song',count:50},400);
  for (const count of [10, 30]) {
    tick(2000);
    let run = await who.request('solo/start', { mode: 'song', count, nickname: '常规赛' + count });
    const starts = new Set();
    for (let round = 1; round <= count; round++) {
      assertPublic(run.question, 1);
      assert.equal(run.question.roundNonce, round);
      assert.ok(run.question.startSec >= 4 && run.question.startSec <= 27);
      starts.add(run.question.startSec);
      const answers = await listen(who, run);
      tick();
      run = await soloAnswer(who, run, answers);
      assert.equal(run.lastResult.correct, true);
    }
    assert.equal(run.played, count);
    assert.ok(starts.size >= 5);
    assert.equal(run.correct, count);
    assert.equal(run.correctElapsedMs, count * 600);
    assert.equal(run.status, 'finished');
    assert.equal(run.question, null);
    const record = await who.request('solo/finish', { runId: run.runId });
    assert.equal(record.recorded, true);
    assert.equal(record.rankRow.runId, run.runId);
    const retried=await who.request('solo/finish', { runId: run.runId });
    assert.deepEqual(retried.rankRow,record.rankRow);
    assert.deepEqual(retried.careerChange,record.careerChange);
    const {before,after}=record.careerChange;
    if (count===10) assert.equal(before,null);
    assert.ok(after.points>(before?.points||0));
    const board=await who.request('leaderboard?mode=overall');
    assert.equal(board.mine.score,after.points);
    assert.equal(board.rows.filter(x=>x.mine).length,1);
  }
  for (const count of [10, 30]) {
    assert.equal((await client().request(`leaderboard?mode=song&count=${count}&lives=1`)).rows.length, 1);
  }

  for (const lives of [1, 3]) {
    let run = await who.request('solo/start', { mode: 'chara-voice', play: 'challenge', lives,
      answerMode: 'blind', timeLimit: 5 });
    await who.request('solo/finish', { runId: run.runId }, 409);
    assertPublic(run.question, 1, true);
    assert.equal(run.question.answerLimitSec, 15);
    for (let round = 0; round <= lives; round++) {
      const answers = await listen(who, run);
      tick();
      run = await soloAnswer(who, run, round ? [opposite(answers[0])] : answers);
      if (!round) {
        const { replayToken, characters, relations, av, label, main, sub, ...detail } = run.lastResult.detail;
        const suffix = answers[0].slice(1);
        assert.deepEqual(detail, { japanese: '台詞' + suffix, chinese: '台词' + suffix,
          category: 'story', character_id: answers[0], voice_actor_id: 'va1', voice_actor_name: '声优' });
        assert.deepEqual(characters, [{ character_id: answers[0], label, av, main, sub,
          voice_actor_id: 'va1', voice_actor_name: '声优' }]);
        assert.deepEqual(relations.map(({ kind, id }) => [kind, id]), [['character', answers[0]], ['voice', 'va1']]);
        await client().audio(replayToken, {}, 403);
        assert.equal((await who.audio(replayToken, { Range: 'bytes=0-1' }, 206)).bytes.toString(), answers[0]);
        assert.equal((await who.audio(replayToken)).bytes.toString(), answers[0] + ':private-audio');
      }
      assert.equal(run.livesLeft, lives - round);
    }
    assert.equal(run.status, 'finished');
    assert.equal((await who.request('solo/finish', { runId: run.runId })).recorded, true);
  }

  let chorus = await who.request('solo/start', { mode: 'chara-solo', play: 'race', timeLimit: 2,
    filters: { group: 'A' }, segment: 'random' });
  for (let round = 0; round < 10; round++) {
    assertPublic(chorus.question, 2);
    assert.ok([[5, 15], [30, 39]].some(([begin, end]) => chorus.question.startSec >= begin && chorus.question.startSec < end));
    assert.ok(chorus.question.okeToken);
    const answers = await listen(who, chorus);
    if (!round) {
      const request = { runId: chorus.runId, ...payload(chorus.question, []), track: 'all' };
      for (let i = 0; i < 2; i++) {
        const old = [...chorus.question.audioTokens, chorus.question.okeToken];
        const renewed = await who.request('stream/token', request);
        assert.equal(renewed.audioToken, renewed.audioTokens[0]);
        assert.equal(new Set([...old, ...renewed.audioTokens, renewed.okeToken]).size, 6);
        for (const token of old) await who.audio(token, {}, 403);
        Object.assign(chorus.question, renewed);
      }
      await who.request('stream/token', request, 429);
      assert.equal((await who.audio(chorus.question.okeToken)).bytes.toString(), 'accompaniment');
    }
    const options = chorus.question.options;
    // Choice rounds must be drawn from a four-way common audible window.
    assert.equal(options.length, 4);
    tick();
    chorus = await soloAnswer(who, chorus, [...answers].reverse());
    const { compareOptions, characters, relations, label, av, main, sub, ...detail } = chorus.lastResult.detail;
    assert.deepEqual(detail, { live_id: '1001', song_id: 'secret-song', song_title: '测试曲',
      character_id: answers[0], voice_actor_id: 'va1', voice_actor_name: '声优' });
    assert.deepEqual(characters, answers.map(id => ({
      character_id: id, label: charactersById.get(id).zh, av: charactersById.get(id).av, main, sub,
      voice_actor_id: 'va1', voice_actor_name: '声优',
    })));
    assert.deepEqual(relations.filter(entry => entry.kind === 'character').map(entry => entry.id), answers);
    assert.equal(relations.filter(entry => entry.kind === 'voice').length, 1);
    assert.equal(relations.some(entry => entry.kind === 'song'), false);
    assert.deepEqual(compareOptions.map(({ id, label }) => ({ id, label })), options);
    if (!round) {
      for (const { id, audioToken } of compareOptions) {
        assert.equal((await who.audio(audioToken)).bytes.toString(), id + ':private-audio');
      }
    }
  }
  assert.equal(chorus.correct, 10);
  assert.equal((await who.request('solo/finish', { runId: chorus.runId })).recorded, true);
  const reload = createStore(dataDir, { dbPath });
  assert.equal(reload.leaderboard({ mode: 'song', play: 'standard', timeLimit: 10, answerMode: 'choice', count: 10, lives: 1 }, 10).length, 1);
  reload.close();
  const comparison = chorus.lastResult.detail.compareOptions[0].audioToken;
  tick(119_999);
  await who.audio(comparison);
  tick(1);
  await who.audio(comparison, {}, 403);
  const { questionId, roundNonce } = chorus.lastResult;
  const compareId = chorus.lastResult.detail.compareOptions[0].id;
  const replay = { runId: chorus.runId, questionId, roundNonce, compareId };
  const fresh = await who.request('solo/replay', replay);
  assert.equal((await who.audio(fresh.audioTokens[0])).bytes.toString(), compareId + ':private-audio');
  await who.request('solo/replay', { ...replay, compareId: 'not-an-option' }, 400);
}

function testModelRoster() {
  const productionData = path.join(root, 'data');
  const catalog = JSON.parse(fs.readFileSync(path.join(productionData, 'sources/battle/model-manifest.json')));
  const modelAssets = path.join(dataDir, 'offline-models');
  for (const { variants } of catalog.models) {
    const file = path.join(modelAssets, variants[0].path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(assets, 'model.glb'), file);
  }
  const production = createStore(productionData, { assetsDir: modelAssets }).bootstrap();
  assert.equal(production.umaRoster.length, 138);
  const expected = [...new Set(catalog.models.map(row => row.character_id))]
    .filter(id => id !== 'hayakawatazuna').sort();
  assert.deepEqual(production.umaRoster.map(row => row.id).sort(), expected);
  assert.deepEqual(production.models.map(row => row.characterId).sort(), expected);
  for (const row of production.umaRoster) {
    assert.deepEqual(Object.keys(row), ['id', 'aliases', 'zh', 'ja', 'en', 'cv_zh', 'cv', 'av', 'main', 'sub', 'stand']);
    assert.ok(row.main && row.sub && row.av && fs.existsSync(path.join(root, row.av)), row.id);
  }
  // This fixture has models but no battle portraits. All favorites still have official art.
  for (const row of production.selfPickRoster) {
    assert.ok(row.stand?.startsWith('/media/characters/') && fs.existsSync(path.join(root, row.stand)), row.id);
  }
  fs.copyFileSync(path.join(root, 'media/characters/avatars/daringtact.png'), path.join(modelAssets, 'default.png'));
  const dressed = createStore(productionData, { assetsDir: modelAssets,
    additions: { portraits: { daringtact: 'default.png' } } }).bootstrap();
  const extras = dressed.selfPickRoster.filter(row => !expected.includes(row.id));
  assert.ok(extras.length);
  for (const row of extras) {
    assert.equal(row.stand, '/api/battle/portrait?id=daringtact');
    assert.equal(row.av, production.selfPickRoster.find(c => c.id === row.id).av);
  }

  const fixture = path.join(dataDir, 'strict-roster');
  const manifestDir = path.join(fixture, 'sources/battle');
  fs.mkdirSync(manifestDir, { recursive: true });
  fs.mkdirSync(path.join(fixture, 'sources/characters'), {recursive:true});
  const write = (file, data) => fs.writeFileSync(path.join(manifestDir, file + '.json'), JSON.stringify(data));
  const characters = [...charactersById.values(), ...[
    ['non-uma', 'staff'], ['without-model', 'uma'], ['invalid-model', 'uma'],
  ].map(([id, role_type]) => ({ id, role_type }))];
  fs.writeFileSync(path.join(fixture, 'sources/characters/character-index-data.js'), 'window.CHAR_INDEX = ' + JSON.stringify(characters));
  const models = characters.filter(row => row.id !== 'without-model').map(({ id }) => ({
    character_id: id, variants: [{ path: id === 'invalid-model' ? '../unusable.glb' : 'model.glb' }],
  }));
  write('model-manifest', { models });
  const recordings = characters.map(({ id }) => ({
    character_id: id, audio_path: 'voice-secret-1.wav', active_segments: [[1, 10]],
  }));
  write('solo-manifest', recordings);
  write('voice-manifest', recordings);
  const store = createStore(fixture, { assetsDir: assets });
  const boot = store.bootstrap();
  for (const actual of [boot.umaRoster.map(row => row.id), boot.models.map(row => row.characterId),
    store.umaAnswers().map(row => row.id), ...['chara-solo', 'chara-voice'].map(mode => {
      const pool = store.pool({ mode, timeLimit: mode === 'chara-voice' ? 0 : 10, filters: {} });
      if (mode === 'chara-voice') assert.ok(pool.every(row => row.durationSec === null));
      return pool.map(row => row.id);
    })]) {
    assert.deepEqual(actual.sort(), [...charactersById.keys()]);
  }
}

async function testVoiceTiming() {
  tick(130_000);
  const store = createStore(dataDir, { assetsDir: assets, allowSmallModelCatalog: true });
  for (const [timeLimit, durations] of [[0, [2, 5, 10, 16]], [2, [5, 10, 16]], [5, [10, 16]], [10, [16]]]) {
    assert.deepEqual(store.pool({ mode: 'chara-voice', timeLimit, filters: {} }).map(row => row.durationSec), durations);
  }
  const who = client();
  for (const timeLimit of [2, 5, 10]) {
    const run = await who.request('solo/start', { mode: 'chara-voice', play: 'challenge', answerMode: 'blind', timeLimit });
    assert.equal(run.question.answerLimitSec, timeLimit + 10);
    const answers = await listen(who, run);
    assert.equal(run.question.deadlineAt - run.question.issuedAt, (timeLimit + 10) * 1000 + 750);
    const duration = [2, 5, 10, 16][Number(answers[0][1]) - 1];
    assert.ok(duration > timeLimit);
    assert.ok(run.question.startSec >= 0 && run.question.startSec <= duration - timeLimit);
    const elapsed = (timeLimit + 5) * 1000;
    tick(elapsed);
    await soloAnswer(who, run, [], 409);
    const result = await soloAnswer(who, run, answers);
    assert.equal(result.lastResult.correct, true);
    assert.equal(result.score, 101 + Math.round(69 * (1 - elapsed / ((timeLimit + 10) * 1000))));
    await who.request('solo/finish', { runId: run.runId, abandon: true });
  }
  const late = await who.request('solo/start', { mode: 'chara-voice', answerMode: 'blind', timeLimit: 2 });
  await listen(who, late);
  tick(12_751);
  assert.equal((await soloAnswer(who, late, [])).lastResult.timedOut, true);
  await who.request('solo/finish', { runId: late.runId, abandon: true });
}

async function testGuard() {
  tick(130_000);
  const who = client(), outsider = client();
  const practice = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 0 });
  const absent = await soloAnswer(who, practice, [practice.question.options[0].id]);
  assert.equal(absent.lastResult.rejection, 'audio_required');
  assert.equal(absent.lastResult.expected, undefined);
  assert.equal(absent.lastResult.detail, undefined);
  await who.request('solo/finish', { runId: practice.runId, abandon: true });
  let run = await who.request('solo/start', { mode: 'chara-solo', timeLimit: 2 });
  assertPublic(run.question, 1);
  assert.equal(run.ranked, false);
  const token = run.question.audioToken;
  const fake = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
  assert.equal(JSON.parse((await who.audio(fake, {}, 403)).bytes).error, 'invalid_audio_token');
  await outsider.audio(token, {}, 403);
  await soloAnswer(who, run, [run.question.options[0].id], 409);
  const sample = await who.audio(token, { Range: 'bytes=0-1' }, 206);
  assert.match(sample.res.headers.get('content-range'), /^bytes 0-1\/\d+$/);
  await readySolo(who, run);
  await who.audio(token, {}, 204, '&play=1&buffered=1');
  await who.audio(token, {}, 403);
  tick(179);
  const fast = await soloAnswer(who, run, [sample.bytes.toString()]);
  assert.equal(fast.lastResult.rejection, 'answer_too_fast');
  assert.equal(fast.lastResult.correct, false);
  assert.equal(fast.lastResult.expected[0].id, sample.bytes.toString());
  assert.ok(fast.lastResult.detail);
  const replayFast = await who.request('solo/replay', {
    runId: fast.runId, questionId: run.question.questionId, roundNonce: run.question.roundNonce,
  });
  await who.audio(replayFast.audioToken);
  const replay = await soloAnswer(who, run, [sample.bytes.toString()]);
  assert.equal(replay.replayed, true);
  await listen(who, fast);
  const renewal = { runId: fast.runId, ...payload(fast.question, []), track: 0 };
  const refreshed = await who.request('stream/token', renewal);
  await who.audio(fast.question.audioToken, {}, 403);
  const second = await who.request('stream/token', renewal);
  await who.audio(refreshed.audioToken, {}, 403);
  await who.request('stream/token', renewal, 429);
  fast.question.audioTokens[0] = second.audioToken;
  const valid = await identify(who, fast.question);
  tick(2751);
  const late = await soloAnswer(who, fast, valid);
  assert.equal(late.lastResult.rejection, 'answer_late');
  await listen(who, late);
  tick(120_001);
  await who.audio(late.question.audioToken, {}, 403);
  run = await soloAnswer(who, late, []);
  assert.equal(run.lastResult.timedOut, true);
  const refreshedReplay = await who.request('solo/replay', {
    runId: run.runId, questionId: late.question.questionId, roundNonce: late.question.roundNonce,
  });
  assert.equal(refreshedReplay.audioTokens.length, 1);
  await who.audio(refreshedReplay.audioToken);
  await who.request('solo/replay', {
    runId: run.runId, questionId: run.question.questionId, roundNonce: run.question.roundNonce,
  }, 409);
  await client().request('solo/replay', {
    runId: run.runId, questionId: late.question.questionId, roundNonce: late.question.roundNonce,
  }, 404);
  await who.request('solo/finish', { runId: run.runId, abandon: true });

  let bot = await who.request('solo/start', { mode: 'chara-voice' });
  for (let round = 0; round < 10; round++) {
    const answers = await listen(who, bot);
    tick(200);
    bot = await soloAnswer(who, bot, answers);
  }
  assert.equal(bot.correct, 10);
  assert.equal(bot.ranked, false);
  assert.equal((await who.request('solo/finish', { runId: bot.runId })).recorded, false);
  let old = await who.request('solo/start', {});
  const oldAnswers = await listen(who, old);
  tick();
  old = await soloAnswer(who, old, oldAnswers);
  const parallel = await who.request('solo/start', {}, 409);
  assert.equal(parallel.error, 'solo_recovery_required');
  assert.equal((await who.request('solo/finish', { runId: old.runId, abandon: true })).recorded, false);
  const database = new DatabaseSync(dbPath, { readOnly: true });
  const audit = database.prepare('SELECT event FROM battle_audits').all();
  database.close();
  for (const event of ['invalid_audio_token', 'audio_required', 'answer_too_fast',
    'expired_audio_token', 'mechanical_timing', 'parallel_session']) assert.ok(audit.some(row => row.event === event), event);
  tick(130_000);
  assert.equal((await who.request('leaderboard?mode=chara-voice&play=standard')).rows.length, 0);
}

async function testSoloRecovery() {
  tick(130_000);
  const who = client();
  const auth = await signIn(who, 'solo-recovery@example.invalid');
  const empty = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  assert.deepEqual((await who.request('solo/state?recover=1')).recovery, null);
  assert.deepEqual((await who.request('bootstrap?shape=compact&deferVoice=1')).soloRecovery, null);
  await who.request('solo/state?resume=1&runId=' + empty.runId, undefined, 404);
  const replacement = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  assert.notEqual(replacement.runId, empty.runId);
  await who.request('solo/finish', { runId: replacement.runId, abandon: true });
  let run = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  const outsider = client();
  assert.deepEqual((await outsider.request('solo/state?recover=1')).recovery, null);
  const initial = await who.request('solo/state?runId=' + run.runId);
  assert.equal(initial.lastResult, null);
  assert.equal(initial.lastQuestion, undefined);
  assert.equal((await who.request('solo/state?recover=1&runId=' + run.runId)).recovery, null);
  await who.request('solo/state?runId=' + empty.runId, undefined, 404);
  await outsider.request('solo/state?runId=' + run.runId, undefined, 404);

  const answers = await listen(who, run);
  tick();
  run = await soloAnswer(who, run, answers);
  const state = await who.request('solo/state?runId=' + run.runId);
  assert.equal(state.lastQuestion.questionId, state.lastResult.questionId);
  assert.equal(state.lastQuestion.roundNonce, state.lastResult.roundNonce);
  const recovery = await who.request('solo/state?recover=1');
  assert.equal(recovery.recovery.runId, run.runId);
  assert.equal(recovery.recovery.status, 'running');
  assert.deepEqual((await who.request('bootstrap?shape=compact&deferVoice=1')).soloRecovery, recovery.recovery);
  assert.equal(recovery.recovery.hasResult, true);
  assert.equal(recovery.recovery.played, 1);
  assert.equal(recovery.recovery.question.questionId, run.question.questionId);

  const blocked = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 2 }, 409);
  assert.equal(blocked.error, 'solo_recovery_required');
  assert.equal((await who.request('solo/state?resume=1&runId=' + run.runId)).ranked, true);
  const progress = recovery.recovery;
  const question = progress.question;
  await who.request('solo/finish', {
    runId: run.runId, abandon: true, discard: true, played: progress.played,
    questionId: question.questionId + '-stale', roundNonce: question.roundNonce, issuedAt: question.issuedAt,
  }, 409);
  assert.equal((await who.request('solo/state?recover=1')).recovery.runId, run.runId);
  await outsider.request('solo/finish', { runId: run.runId, abandon: true, discard: true }, 404);
  const discarded = await who.request('solo/finish', {
    runId: run.runId, abandon: true, discard: true, played: progress.played,
    questionId: question.questionId, roundNonce: question.roundNonce, issuedAt: question.issuedAt,
  });
  assert.equal(discarded.discarded, true);
  await who.request('solo/state?runId=' + run.runId, undefined, 404);
  assert.deepEqual((await who.request('solo/state?recover=1')).recovery, null);
  const fresh = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  assert.equal(fresh.ranked, true);
  const freshAnswers = await listen(who, fresh);
  tick();
  await soloAnswer(who, fresh, freshAnswers);
  await auth('logout', 'POST', {});
  assert.equal((await who.request('solo/state?recover=1&runId=' + fresh.runId)).recovery, null);
  await who.request('solo/state?resume=1&runId=' + fresh.runId, undefined, 404);
  await who.request('solo/finish', { runId: fresh.runId, abandon: true, discard: true }, 404);

  const expiring = client();
  await signIn(expiring, 'solo-recovery-expiring@example.invalid');
  let expiringRun = await expiring.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  const expiringAnswers = await listen(expiring, expiringRun);
  tick();
  expiringRun = await soloAnswer(expiring, expiringRun, expiringAnswers);
  tick(24 * 60 * 60_000 - 100);
  battle.hasSessions();
  assert.equal((await expiring.request('solo/state?recover=1')).recovery.runId, expiringRun.runId);
  tick(101);
  assert.deepEqual((await expiring.request('solo/state?recover=1')).recovery, null);
  await expiring.request('solo/state?runId=' + expiringRun.runId, undefined, 404);

  const completedWho = client();
  let completed = await completedWho.request('solo/start', {
    mode: 'chara-voice', play: 'challenge', lives: 1, timeLimit: 0, answerMode: 'blind',
  });
  for (let round = 0; round <= 1; round++) {
    const completedAnswers = await listen(completedWho, completed);
    tick();
    completed = await soloAnswer(completedWho, completed, round ? [opposite(completedAnswers[0])] : completedAnswers);
  }
  assert.equal(completed.status, 'finished');
  await completedWho.request('solo/finish', { runId: completed.runId });
  await completedWho.request('solo/finish', {
    runId: completed.runId, abandon: true, discard: true,
  }, 409);
}

async function testSoloDeviceTransfer() {
  const firstDevice = client();
  await signIn(firstDevice, 'solo-device-transfer@example.invalid');
  const secondDevice = firstDevice.anotherDevice();
  let run = await firstDevice.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  const answered = await listen(firstDevice, run);
  tick();
  run = await soloAnswer(firstDevice, run, answered);
  await listen(firstDevice, run);
  const startedAt = run.question.issuedAt;
  tick(31 * 60_000);
  battle.hasSessions();
  const disk = new DatabaseSync(dbPath, { readOnly: true });
  const parked = disk.prepare('SELECT count(*) AS n FROM battle_paused WHERE run_id=?');
  assert.equal(parked.get(run.runId).n, 1);
  assert.equal((await firstDevice.request('solo/state?check=1&runId=' + run.runId)).status, 'running');
  await secondDevice.request('solo/start', { mode: 'chara-voice', timeLimit: 2 }, 409);

  const firstSnapshot = await secondDevice.request('solo/state?recover=1');
  assert.equal(firstSnapshot.recovery.runId, run.runId);
  assert.equal(firstSnapshot.recovery.otherDevice, true);
  assert.equal(firstSnapshot.recovery.question.issuedAt, startedAt);
  assert.equal(Number.isInteger(firstSnapshot.recovery.handoffs), true);
  const oldSnapshot = firstSnapshot.recovery;
  const oldQuestion = oldSnapshot.question;
  const taken = await secondDevice.request('solo/state', {
    runId: run.runId, takeOver: true, played: oldSnapshot.played, handoffs: oldSnapshot.handoffs,
    questionId: oldQuestion.questionId, roundNonce: oldQuestion.roundNonce, issuedAt: oldQuestion.issuedAt,
  });
  assert.equal(taken.runId, run.runId);
  assert.equal(taken.history.length, 1);
  assert.equal(taken.lastQuestion.questionId, taken.lastResult.questionId);
  assert.equal(taken.question.issuedAt, startedAt);
  assert.equal(parked.get(run.runId).n, 0);
  disk.close();
  assert.equal(taken.ranked, true);
  assert.equal(taken.question.questionId, run.question.questionId);

  await firstDevice.request('solo/state?check=1&runId=' + run.runId, undefined, 409);
  await firstDevice.request('solo/ready', {
    runId: run.runId, questionId: run.question.questionId, roundNonce: run.question.roundNonce,
  }, 409);
  const latest = await firstDevice.request('solo/state?recover=1');
  assert.equal(latest.recovery.runId, run.runId);
  assert.ok(latest.recovery.handoffs > oldSnapshot.handoffs);
  const latestQuestion = latest.recovery.question;
  await firstDevice.request('solo/finish', {
    runId: run.runId, abandon: true, discard: true, played: oldSnapshot.played,
    handoffs: oldSnapshot.handoffs, questionId: oldQuestion.questionId,
    roundNonce: oldQuestion.roundNonce, issuedAt: oldQuestion.issuedAt,
  }, 409);
  const discarded = await firstDevice.request('solo/finish', {
    runId: run.runId, abandon: true, discard: true, played: latest.recovery.played,
    handoffs: latest.recovery.handoffs, questionId: latestQuestion.questionId,
    roundNonce: latestQuestion.roundNonce, issuedAt: latestQuestion.issuedAt,
  });
  assert.equal(discarded.discarded, true);
  await secondDevice.request('solo/state?check=1&runId=' + run.runId, undefined, 410);

  const fresh = await secondDevice.request('solo/start', { mode: 'chara-voice', timeLimit: 2 });
  assert.equal(fresh.ranked, true);
  await secondDevice.request('solo/finish', { runId: fresh.runId, abandon: true });
  // A completed run remains readable/finishable after transfer machinery is used elsewhere.
  let completed = await firstDevice.request('solo/start', {
    mode: 'chara-voice', play: 'challenge', lives: 1, timeLimit: 2, answerMode: 'blind',
  });
  for (let round = 0; round <= 1; round++) {
    const answers = await listen(firstDevice, completed);
    tick();
    completed = await soloAnswer(firstDevice, completed, round ? [opposite(answers[0])] : answers);
  }
  assert.equal(completed.status, 'finished');
  assert.equal((await firstDevice.request('solo/finish', { runId: completed.runId })).recorded, true);
}

function testSharedReadyAnchor() {
  let at = 1_000;
  const guard = createGuard({ now: () => at, audit() {} });
  const config = { timeLimit: 10, answerMode: 'choice' };
  const question = { id: 'shared', picked: [{ id: 'c1', label: '角色1', source: { file: 'fixture' } }],
    correct: [{ id: 'c1', label: '角色1' }], options: [{ id: 'c1', label: '角色1' }], startSec: 0, durationSec: 12 };
  const first = guard.issue(question, config, { key: 'first' }, 1, true);
  const second = guard.issue(question, config, { key: 'second' }, 1, true);
  for (const [round, owner] of [[first, { key: 'first' }], [second, { key: 'second' }]]) {
    const grant = guard.claim(round.public.audioToken, owner, { prefetch: true });
    grant.onFirstByte();
  }
  assert.equal(guard.prepared(first), true);
  assert.equal(guard.prepared(second), true);
  at += 3_000;
  guard.activatePrepared(first, at);
  guard.activatePrepared(second, at);
  assert.equal(first.issuedAt, second.issuedAt);
  assert.equal(first.anchors.get(0), second.anchors.get(0));
  const soloOwner = { key: 'solo', ip: 'local' };
  const solo = guard.issue(question, config, soloOwner, 2, true);
  guard.claim(solo.public.audioToken, soloOwner, { prefetch: true }).onFirstByte();
  guard.activatePrepared(solo, at);
  at += 700;
  const answer = guard.submit(solo, { questionId: question.id, roundNonce: 2, answers: ['c1'] }, soloOwner);
  assert.equal(answer.correct, true);
  assert.equal(answer.elapsedMs, 700);
  const expired = guard.issue(question, config, soloOwner, 3, true);
  guard.claim(expired.public.audioToken, soloOwner, { prefetch:true }).onFirstByte();
  at += 121_000;
  assert.equal(guard.prepared(expired), false);
}

async function openSse(who, code, id, route) {
  const abort = new AbortController();
  const response = await who.raw('/api/battle/' + route + '?room=' + code + '&clientId=' + id, { signal: abort.signal });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  const reader = response.body.getReader();
  let buffer = '';
  return {
    async next() {
      while (!buffer.includes('\n\n')) {
        const { value, done } = await reader.read();
        assert.equal(done, false);
        buffer += Buffer.from(value).toString();
      }
      const end = buffer.indexOf('\n\n');
      const event = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      return JSON.parse(event.split('\n').find(line => line.startsWith('data: ')).slice(6));
    },
    close() { abort.abort(); },
  };
}

async function testRace() {
  const host = client(), guest = client(), fan = client(), outsider = client();
  const room = await host.request('rooms/create', { kind: 'race', mode: 'chara-voice', capacity: 2, nickname: '房主', guestFavorite: 'c1' });
  assert.equal(room.lanes[0].characterId, 'c1');
  assert.equal((await outsider.request('rooms')).rooms.some(entry => entry.code === room.code), true);
  await action(host, room.code, 'open', { open: false });
  await guest.request('rooms/join', { room: room.code }, 409);
  await action(host, room.code, 'configure', { listed: false, open: true });
  assert.equal((await outsider.request('rooms')).rooms.some(entry => entry.code === room.code), false);
  const peer = await guest.request('rooms/join', { room: room.code, nickname: '选手', guestFavorite: 'c2' });
  assert.equal(peer.lanes.find(lane => lane.name === '选手')?.favoriteCharacterId, 'c2');
  assert.ok(peer.lanes.every(lane => charactersById.has(lane.characterId)));
  const spectator = await fan.request('rooms/join', { room: room.code, spectator: true });
  assert.equal(spectator.spectators, 1);
  assert.equal((await client().request('rooms/join', { room: room.code, spectator: true })).spectators, 2);
  await outsider.request('rooms/join', { room: room.code, spectator: true }, 409);
  await action(host, room.code, 'start', {}, 409);
  const sse = await openSse(host, room.code, room.clientId, 'rooms/stream');
  const spectatorStream = await openSse(fan, room.code, spectator.clientId, 'room/stream');
  try {
    assert.equal((await sse.next()).status, 'waiting');
    assert.equal((await host.request('rooms/create', { listed: false }, 409)).error, 'already_in_room');
    assert.equal((await host.request('rooms')).recovery.code, room.code);
    assert.equal((await spectatorStream.next()).question, null);
    await action(guest, room.code, 'ready', { ready: true });
    assert.equal((await sse.next()).lanes.find(lane => lane.id === peer.clientId).ready, true);
    let state = await action(host, room.code, 'start', {});
    assert.equal((await host.request('rooms/create', {}, 409)).error, 'already_in_room');
    const streamed = await sse.next();
    assert.equal(streamed.question.questionId, state.question.questionId);
    const listening = await poll(fan, room.code);
    assert(listening.question?.audioTokens[0], 'spectators receive their own current question audio');
    await host.audio(listening.question.audioTokens[0], {}, 403);
    assert.equal((await fan.audio(listening.question.audioTokens[0])).res.status, 200);
    for (let round = 1; round <= 10; round++) {
      const second = await poll(guest, room.code);
      assert.equal(state.question.startSec, second.question.startSec);
      const firstAnswers = await identify(host, state.question);
      const secondAnswers = await identify(guest, second.question);
      await action(host, room.code, 'media-ready', payload(state.question, []));
      const live = await action(guest, room.code, 'media-ready', payload(second.question, []));
      tick(live.startAt - live.serverTime);
      tick(500);
      const pending = await submit(host, state, firstAnswers);
      assert.equal(pending.lastRound?.round ?? 0, round - 1);
      assert.notEqual(pending.lastResult?.questionId, state.question.questionId);
      tick(100);
      await submit(guest, second, [opposite(secondAnswers[0])]);
      state = await poll(host, room.code);
      assert.equal(state.lastResult.detail.character_id, firstAnswers[0]);
      if (round === 1) {
        const token = state.lastResult.detail.replayToken;
        await guest.audio(token, {}, 403);
        assert.equal((await host.audio(token)).bytes.toString(), firstAnswers[0] + ':private-audio');
      }
      const expectedMeters = Math.round(distanceFor(true,500,10,round, state.roundCount)*100)/100;
      assert.equal(state.lastRound.outcomes.find(item => item.id === room.clientId).meters, expectedMeters);
      assert.equal(state.lanes[0].place, 1);
      assert.equal(state.lanes[1].meters,0);
      assert.deepEqual(state.lastRound.outcomes.map(o=>o.answerOrder),[1,2]);
      assert.equal(state.lanes[0].deltaMeters, expectedMeters);
      assert.equal(state.lanes[0].spurt, round >= 3);
      const gap = Math.round((state.lanes[0].meters - state.lanes[1].meters) * 100) / 100;
      assert.equal(state.lanes[1].behindLengths, gap / 2.5);
      assert.equal(state.lanes[1].behindLabel, formatMarginLabel(gap));
      assert.ok(state.lanes[0].meters < state.goalMeters);
    }
    assert.equal(state.status, 'finished');
    assert.equal(state.winner, room.clientId);
    await action(guest, room.code, 'leave', { clientId: 'former-seat' }, 403);
    assert.equal((await poll(guest, room.code)).clientId, peer.clientId);
    await action(host, room.code, 'kick', { clientId: peer.clientId });
    assert.equal((await guest.request('room?room=' + room.code, undefined, 403)).error, 'room_membership_required');
    const lobby = await host.request('rooms');
    assert.equal(lobby.recovery, null);
    assert.ok(!lobby.rooms.some(r => r.code === room.code));
    await host.request('rooms/create', { capacity: 5 }, 400);
    assert.equal((await poll(host, room.code)).status, 'finished');
    const other = await guest.request('rooms/create', { listed: false });
    await fan.request('rooms/join', { room: other.code });
    assert.equal((await fan.request('rooms')).recovery.code, other.code);
    const next = await host.request('rooms/create', { listed: false });
    assert.equal((await host.request('rooms')).recovery.code, next.code);
    await action(host, room.code, 'leave', { clientId: room.clientId }, 404);
    assert.equal((await poll(host, next.code)).status, 'waiting');
    assert.equal((await fan.request('rooms')).recovery.code, other.code);
    await action(guest, other.code, 'leave', {});
    await action(host, next.code, 'leave', {});
  } finally { sse.close(); spectatorStream.close(); }
}

async function testRaceConfigs() {
  tick(130_000);
  const host = client();
  for (const kind of ['relay', 'duel']) {
    await host.request('rooms/create', { kind }, 400);
  }
  await host.request('duel/match', {}, 404);
  await host.request('rooms/create', { count: 50 }, 400);
  await host.request('rooms/create', { capacity: 5 }, 400);
  for (const [mode, timeLimit] of [['chara-solo', 5], ['song', 5]]) {
    const room = await host.request('rooms/create', { mode, timeLimit, capacity: 4, count: 30, answerMode: 'blind' });
    const peer = client();
    await peer.request('rooms/join', { room: room.code });
    await action(peer, room.code, 'ready', { ready: true });
    const state = await action(host, room.code, 'start', {});
    assert.equal(state.roundCount, 30);
    assert.equal(state.config.timeLimit, timeLimit);
    assertPublic(state.question, 1, true);
    await action(host, room.code, 'leave', {});
    await action(peer, room.code, 'leave', {});
  }
}

async function testPrefetch() {
  tick(130_000);
  const who = client();
  let run = await who.request('solo/start', { mode: 'chara-solo', timeLimit: 2 });
  assert.deepEqual(run.stageCandidates, run.question.options.map(item => item.id));
  assert.deepEqual(Object.keys(run.nextPrefetch).sort(), ['audioTokens', 'okeToken']);
  const next = run.nextPrefetch.audioTokens[0];
  assert.notEqual(next, run.question.audioToken);
  await client().audio(next, {}, 403, '&prefetch=1');
  await who.audio(next, {}, 409, '&play=1&buffered=1');
  const cached = await who.audio(next, {}, 200, '&prefetch=1');
  assert.equal((await who.audio(run.nextPrefetch.okeToken, {}, 200, '&prefetch=1')).bytes.toString(), 'accompaniment');
  const current = await listen(who, run);
  tick();
  run = await soloAnswer(who, run, current);
  assert.equal(run.question.audioToken, next);
  const skipped = run.nextPrefetch.audioTokens[0];
  await who.audio(skipped, {}, 200, '&prefetch=1');
  tick(3000);
  await readySolo(who, run);
  await who.audio(next, {}, 204, '&play=1&buffered=1');
  tick();
  run = await soloAnswer(who, run, [cached.bytes.toString().split(':')[0]]);
  assert.equal(run.lastResult.correct, true);
  assert.equal(run.lastResult.elapsedMs, 600);
  assert.equal(run.question.audioToken, skipped);
  await soloAnswer(who, run, [run.question.options[0].id], 409);
  const replacement = await who.request('solo/skip', { runId: run.runId, ...payload(run.question, []) });
  assert.equal(replacement.played, 2);
  assert.equal(replacement.question.roundNonce, 3);
  assert.notEqual(replacement.question.questionId, run.question.questionId);
  assert.deepEqual(replacement.nextPrefetch, run.nextPrefetch);
  const answers = await listen(who, replacement);
  tick();
  const following = await soloAnswer(who, replacement, answers);
  assert.equal(following.question.roundNonce, 4);
  assert.equal(following.question.audioToken, run.nextPrefetch.audioTokens[0]);
  // Staying on a reveal can outlive both the next question and the following prefetch grants.
  tick(360_000);
  const resumed = await who.request('solo/state?runId=' + run.runId);
  assert.equal(resumed.question.questionId, following.question.questionId);
  assert.equal(resumed.question.roundNonce, 4);
  assert.deepEqual(resumed.question.options, following.question.options);
  assert.notEqual(resumed.question.audioToken, following.question.audioToken);
  assert.notDeepEqual(resumed.nextPrefetch.audioTokens, following.nextPrefetch.audioTokens);
  await who.audio(resumed.nextPrefetch.audioTokens[0], {}, 200, '&prefetch=1');
  await who.audio(resumed.nextPrefetch.okeToken, {}, 200, '&prefetch=1');
  const resumedAnswer = await listen(who, resumed);
  tick();
  const continued = await soloAnswer(who, resumed, resumedAnswer);
  assert.equal(continued.question.audioToken, resumed.nextPrefetch.audioTokens[0]);
  assert.equal(continued.question.roundNonce, 5);
  await who.request('solo/finish', { runId: run.runId, abandon: true });
}

async function testPracticeStreams(recordedSongs) {
  tick(130_000);
  const who = client();
  const outsider = client();
  await signIn(who, 'practice@example.invalid');
  let practice = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 0, answerMode: 'blind', clock: 'ready' });
  assert.equal(practice.practice, true);
  assert.equal(practice.ranked, false);
  assert.equal(practice.nextPrefetch, null);
  assert.deepEqual(practice.stageCandidates, []);
  const ranked = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 10 });
  assert.equal(ranked.ranked, true);
  const chorus = await who.request('solo/start', { mode: 'chara-solo', play: 'race', timeLimit: 0 });
  assert.equal((await who.request('solo/state?runId=' + ranked.runId)).ranked, true);
  assert.equal(chorus.question.audioTokens.length, 2);
  assert.ok((chorus.question.startSec >= 5 && chorus.question.startSec < 16) ||
    (chorus.question.startSec >= 30 && chorus.question.startSec < 40));
  assert.equal((await who.audio(chorus.question.okeToken, { Range: 'bytes=0-5' }, 206)).bytes.toString(), 'accomp');
  const duet = await identify(who, chorus.question);
  await soloAnswer(who, chorus, duet);
  const duetReplay = await who.request('solo/replay', { runId: chorus.runId, ...payload(chorus.question, []) });
  assert.equal(duetReplay.playToEnd, true);
  assert.equal(duetReplay.startSec, chorus.question.startSec);
  assert.equal((await who.audio(duetReplay.okeToken)).bytes.toString(), 'accompaniment');
  assert.equal(duetReplay.audioTokens.length, 2);
  const voiceDurations = new Set();
  for (let i = 0; i < 10; i++) {
    const q = practice.question;
    assert.equal(q.deadlineAt, null);
    assert.equal(q.answerLimitSec, 0);
    assert.equal(q.startSec, 0);
    assert.equal(q.playToEnd, true);
    assert.match(q.audioToken, /^p\.[\w-]{70}$/);
    assert.equal(q.options.length, 0);
    voiceDurations.add(q.durationSec);
    const start = await who.audio(q.audioToken, { Range: 'bytes=0-1' }, 206);
    const tail = await who.audio(q.audioToken, { Range: 'bytes=2-' }, 206);
    const full = await who.audio(q.audioToken);
    assert.deepEqual(Buffer.concat([start.bytes, tail.bytes]), full.bytes);
    assert.equal(full.res.headers.get('x-battle-sliced'), null);
    const answer = full.bytes.toString().split(':')[0];
    if (i === 0) {
      await outsider.audio(q.audioToken, {}, 403);
      const replacement = q.audioToken[2] === 'A' ? 'B' : 'A';
      await who.audio(q.audioToken.slice(0, 2) + replacement + q.audioToken.slice(3), {}, 403);
      tick(150_000);
      await who.audio(q.audioToken, { Range: 'bytes=0-1' }, 206);
      await soloAnswer(who, practice, [], 409);
    }
    practice = await soloAnswer(who, practice, [answer]);
    assert.equal(practice.lastResult.correct, true);
    assert.equal(practice.lastResult.timedOut, false);
    assert.equal(practice.score, 500 * (i + 1));
    await who.audio(q.audioToken, {}, 403);
    if (i === 0) await who.audio(practice.lastResult.replayTokens[0]);
  }
  assert.deepEqual([...voiceDurations].sort((a, b) => a - b), [2, 5, 10, 16]);
  const done = await who.request('solo/finish', { runId: practice.runId });
  assert.equal(done.recorded, false);
  assert.equal(done.rankRow, null);
  assert.deepEqual((await who.request('leaderboard?timeLimit=0&mode=chara-voice')).rows, []);

  const manifest = path.join(manifests, 'song-pool.json');
  const originPool = fs.readFileSync(manifest);
  const sliceDir = path.join(assets, 'song');
  fs.writeFileSync(path.join(sliceDir, 'slice.mp3'), 'legacy-slice-fixture');
  fs.writeFileSync(path.join(sliceDir, 'index.json'), JSON.stringify({ tracks: Object.fromEntries(recordedSongs.map(row =>
    [row.track_id, { file: 'song/slice.mp3', duration_sec: 12, first_audible_sec: 0 }])) }));
  try {
    fs.writeFileSync(manifest, JSON.stringify([...recordedSongs,
      { ...recordedSongs[0], song_id: 'marked', track_id: '9998', year: '2025', preview: true },
      { ...recordedSongs[0], song_id: 'upstream-preview', track_id: '9999', year: '2026' }]));
    let song = await who.request('solo/start', { mode: 'song', timeLimit: 0, filters: { year: '2024' } });
    assert.ok(song.question.startSec >= 4 && song.question.startSec < 26);
    assert.equal(song.question.durationSec, 40);
    assert.equal(song.question.track_id, undefined);
    assert.ok(song.question.options.every(option => option.trackId === undefined && option.track_id === undefined));
    const token = song.question.audioToken;
    const part = await who.audio(token, { Range: 'bytes=0-1' }, 206);
    assert.equal(part.res.headers.get('accept-ranges'), 'bytes');
    assert.match(part.res.headers.get('content-range'), /^bytes 0-1\/\d+$/);
    const original = await who.audio(token);
    assert.match(original.bytes.toString(), /^s[1-4]:private-audio$/);
    assert.equal(original.res.headers.get('x-battle-sliced'), null);
    const unsatisfiable = await who.audio(token, { Range: 'bytes=10000-' }, 416);
    assert.equal(unsatisfiable.res.headers.get('content-range'), 'bytes */' + original.bytes.length);
    song = await soloAnswer(who, song, [part.bytes.toString()]);
    assert.equal(song.lastResult.correct, true);
    assert.equal(song.lastResult.detail.relations.length, 4);
    assert.equal((await who.request('solo/start', { mode: 'song', timeLimit: 0, answerMode: 'blind',
      filters: { year: '2025' } }, 409)).error, 'pool_unavailable');
    assert.equal((await who.request('solo/start', { mode: 'song', timeLimit: 0, answerMode: 'blind',
      filters: { year: '2026' } }, 409)).error, 'pool_unavailable');
  } finally {
    fs.writeFileSync(manifest, originPool);
    fs.unlinkSync(path.join(sliceDir, 'index.json'));
    fs.unlinkSync(path.join(sliceDir, 'slice.mp3'));
  }
}

async function testInvitedBot() {
  tick(130_000);
  const host = client(), peer = client(), outsider = client();
  assert.equal((await host.request('rooms/create', { timeLimit: 0 }, 400)).error, 'invalid_room_config');
  assert.equal((await host.request('rooms/create', { timeLimit: 2 }, 400)).error, 'invalid_room_config');
  let room = await host.request('rooms/create', { mode: 'chara-voice', capacity: 3 });
  await action(host, room.code, 'configure', { timeLimit: 0 }, 400);
  await peer.request('rooms/join', { room: room.code });
  const botAction = (who, action, status) => who.request('rooms/' + room.code + '/action', { action }, status);
  await botAction(outsider, 'add-bot', 403);
  await botAction(peer, 'add-bot', 403);
  await action(host, room.code, 'configure', { capacity: 2 });
  await botAction(host, 'add-bot', 409);
  await action(host, room.code, 'configure', { capacity: 3 });
  await botAction(host, 'add-bot', 409);
  await action(peer, room.code, 'leave', {});
  const simultaneous = await Promise.all([botAction(host, 'add-bot'), botAction(host, 'add-bot')]);
  assert.deepEqual(simultaneous[0].lanes, simultaneous[1].lanes);
  room = simultaneous[0];
  const bot = room.lanes.find(lane => lane.isBot);
  assert.equal(bot.botTag, '陪练');
  assert.equal(bot.ability.level, 'C');
  assert.equal(bot.ability.dimensions.length, 5);
  assert.equal(bot.characterId, bot.companionId);
  assert.equal(bot.name, charactersById.get(bot.characterId).zh);
  assert.equal(bot.avatar, charactersById.get(bot.characterId).av);
  assert.ok(room.lanes.filter(lane => !lane.isBot).every(lane => lane.characterId !== bot.characterId));
  assert.equal(room.practice, true);
  assert.equal(room.ranked, false);
  assert.equal(room.capacity, 2);
  await peer.request('rooms/join', {room:room.code}, 409);
  assert.equal((await botAction(host, 'remove-bot')).ranked, true);
  assert.equal((await botAction(host, 'remove-bot')).players, 1);
  room = await botAction(host, 'add-bot');
  room = await action(host, room.code, 'start', {});
  await botAction(host, 'remove-bot', 409);
  const hostAnswer = await identify(host, room.question);
  const live = await action(host, room.code, 'media-ready', payload(room.question, []));
  tick(live.startAt - live.serverTime + 800);
  const settled = await action(host, room.code, 'submit', payload(room.question, hostAnswer));
  assert.equal(settled.lastRound.outcomes.length, 2);
  const coach = settled.lanes.find(lane => lane.isBot);
  const botResult = settled.lastRound.outcomes.find(item => item.id === coach.id);
  const selfVoice = settled.lastRound.expected.some(answer => answer.id === coach.characterId);
  if (selfVoice) {
    assert.equal(botResult.correct, true);
    assert.ok(botResult.elapsedMs < 1000);
    assert.equal(botResult.answerOrder, 1);
  } else {
    assert.ok(botResult.elapsedMs >= 6800 && botResult.elapsedMs <= 9200);
    assert.equal(botResult.answerOrder, 2);
  }
  await identify(host, settled.question);
  const next = await action(host, room.code, 'media-ready', payload(settled.question, []));
  tick(next.startAt - next.serverTime + 11_000);
  const timedOut = await host.request('room?room=' + room.code);
  assert.equal(timedOut.lastRound.round, 2);
  assert.equal(timedOut.lastRound.outcomes.filter(item => item.timedOut).length, 1);
  await action(host, room.code, 'leave', {});

  room = await host.request('rooms/create', {mode:'chara-voice'});
  const lineup = [peer,outsider,client()];
  const seats = await Promise.all(lineup.map(player=>player.request('rooms/join', {room:room.code})));
  await client().request('rooms/join', {room:room.code},409);
  const full = await host.request('room?room='+room.code);
  assert.equal(full.players,4);
  assert.equal(new Set(full.lanes.map(l => l.seat)).size,4);
  await action(host,room.code,'leave',{});
  assert.ok(seats.some(s=>s.clientId === full.lanes[1].id));
  for(const player of lineup) await player.request('room?room='+room.code, undefined,404);
  await peer.request('room?room=' + room.code, undefined, 404);
}

function testRaceMargins() {
  for (const [gap, label] of [
    [0, ''], [0.05, '鼻差'], [0.3, '头差'], [0.75, '颈差'], [1.25, '1/2马身'], [1.875, '3/4马身'],
    [2.5, '1马身'], [3.75, '1.5马身'], [5, '2马身'], [25, '10马身'], [25.01, '大差'],
  ]) assert.equal(formatMarginLabel(gap), label);
  for (const n of [10,30]) assert.ok(distanceFor(true,0,10,3,n)*(n-1) < distanceFor(true,10000,10,0,n)*n);
  assert.equal(distanceFor(false, 1_000, 10, 0), 0);
}

async function testSlicing() {
  if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) return;
  const file = path.join(assets, 'slice.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', file]);
  const { sliceAudio } = require('../../src/battle/server/battle-audio-slice.js');
  const input = { file, speech: true, revision: 'a' };
  const range = { startSec: 1, durationSec: 2 };
  const clip = sliceAudio(input, null, range);
  assert.equal(sliceAudio(input, null, range), clip);
  assert.equal((await clip).toString('ascii', 0, 4), 'fLaC');
  assert.notEqual(sliceAudio({ ...input, revision:'b' }, null, range), clip);
  assert.ok(!await sliceAudio(input, null, { ...range, startSec: 30 }));
  const filename = path.join(manifests, 'song-pool.json');
  const original = fs.readFileSync(filename);
  const who = client();
  {
    fs.writeFileSync(filename, JSON.stringify([{ song_id: 'slice', duration_sec: 18, first_audible_sec: 7, file: 'slice.wav' }]));
    const run = await who.request('solo/start', { mode: 'song', timeLimit: 5, answerMode: 'blind' });
    const { res, bytes } = await who.audio(run.question.audioToken);
    assert.equal(res.headers.get('x-battle-sliced'), '1');
    assert.equal(Number(res.headers.get('x-battle-start-sec')), run.question.startSec);
    assert.ok(run.question.startSec >= 7 && run.question.startSec <= 10);
    assert.ok(bytes.length >= 110_000 && bytes.length <= 116_000);
    await who.request('solo/finish', { runId: run.runId, abandon: true });
  }
  fs.writeFileSync(filename, original);
}

async function testAccount() {
  const who = client();
  const signedOut = await who.request('profile');
  assert.deepEqual(signedOut, { kind: 'guest' });
  await who.request('profile/sync', { stats: { correct: 20 } }, 401);
  const auth = await signIn(who, 'battle@example.invalid');
  const renamed = await auth('profile', 'PUT', { nickname: '青空', gameNickname: '小栗帽' });
  assert.equal(renamed.user.nickname, '小栗帽');
  assert.equal(renamed.user.gameNickname, renamed.user.nickname);
  const visitor = client();
  for (const nickname of ['小栗帽','ＡＤＭＩＮ','a1dmin','ѕystem','博彩1','sh4bi','shábí','刷單返利','加威信','代開票','煽動暴亂','艹妳媽'])
    await visitor.request('nickname/check', {nickname}, 409);
  await visitor.request('nickname/check', {nickname:'星空123'}, 200);
  await auth('profile', 'PUT', { gameNickname: '青空' });
  await checkSignedInAccount(who, auth);
}

async function signIn(who, email) {
  const auth = async (route, method, body) => {
    const response = await who.raw('/api/account/' + route, {
      method, headers: { Origin: origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };
  const prove = async () => solveAccountChallenge(await auth('challenge', 'GET'));
  await auth('send-code', 'POST', { email, proof: await prove() });
  await auth('verify', 'POST', { email, code: codes.get(email), proof: await prove() });
  return auth;
}

async function checkSignedInAccount(who, auth) {
  const { user } = await auth('profile', 'PUT', { oshi: 'c1', avatarCharacter: 'c1', gameNickname: '小星' });
  const { identity } = await who.request('bootstrap');
  assert.equal(identity.kind, 'account');
  assert.equal(identity.nickname, '小星');
  assert.equal(identity.account_id, String(user.id));
  assert.equal(identity.favoriteCharacterId, 'c1');
  assert.equal(identity.avatarUrl, '/avatars/c1.png');
  assert.equal(identity.email, undefined);
  const entryResponse = await who.raw('/zh-Hans/music/battle');
  assert.equal(entryResponse.headers.get('cache-control'), 'private, no-store');
  const entryHtml = await entryResponse.text();
  const entryJson = JSON.parse(entryHtml.match(/<script id="uma-battle-entry" type="application\/json">(.*?)<\/script>/s)[1]);
  const favoriteModel = (await who.request('bootstrap')).models.find(row => row.characterId === 'c1');
  assert.equal(entryJson.companionCharacterId, 'c1');
  assert.equal(entryJson.modelUrl, favoriteModel.assetUrl);
  const room = await who.request('rooms/create', { guestFavorite: 'c2' });
  assert.equal(room.lanes[0].favoriteCharacterId, 'c1');
  assert.equal(room.lanes[0].avatarUrl, '/avatars/c1.png');
  await action(who, room.code, 'leave', {});
  const first = {
    achievements: { dash: { unlocked: true, progress: 2 } },
    stats: { correct: 10, roundIds: ['a'], runs: [{ id: 'one', correct: 8 }] }, collection: ['a'],
    confusion: { c1: { c2: 3 } }, best: { song: 100 },
  };
  const second = {
    achievements: { dash: { unlocked: false, progress: 5 }, voice: { unlocked: true } },
    stats: { correct: 7, roundIds: ['b', 'a'], runs: [{ id: 'one', correct: 9 }] }, collection: ['b', 'a'],
    confusion: { c1: { c2: 1, c3: 2 } }, best: { song: 110 },
  };
  const merged = await who.request('profile');
  assert.deepEqual(await who.request('profile/sync', first), merged);
  assert.deepEqual(await who.request('profile/sync', { ...second, guestBatch: 'a'.repeat(36) }), merged);
  await who.request('profile/sync', { ...second, accountId: '999999' }, 409);
  assert.deepEqual(await who.request('profile'), merged);
  assert.deepEqual(await who.request('profile/sync', second), merged);
  tick(130_000);
  const practice = await who.request('solo/start', { mode: 'chara-voice', timeLimit: 0, play: 'challenge' });
  const hit = await soloAnswer(who, practice, await identify(who, practice.question));
  const [next] = await identify(who, hit.question);
  const practiceDone = await soloAnswer(who, hit, [opposite(next)]);
  assert.equal(practiceDone.status, 'finished');
  assert.equal((await who.request('solo/finish', { runId: practice.runId })).recorded, false);
  assert.deepEqual(await who.request('profile'), merged);
  await who.request('profile/sync', { stats: { roundIds: ['hit'], streak: 4, missStreak: 0 } });
  await who.request('profile/sync', { stats: { roundIds: ['miss'], streak: 0, missStreak: 1 } });
  const stale = await who.request('profile/sync', { stats: { roundIds: ['hit'], streak: 4, missStreak: 0 } });
  assert.deepEqual(stale, merged);
  assert.equal((await who.request('history')).rows.length, 0);
  await auth('logout', 'POST', {});
  assert.deepEqual(await who.request('profile'), { kind: 'guest' });
}

async function testAlgorithms() {
  const { BattleApiClient } = await import('../../src/web/frontend/battle/api-client.js');
  const streams = [];
  class Stream extends EventTarget {
    constructor() { super(); streams.push(this); }
    close() {}
  }
  const api = new BattleApiClient({
    EventSourceClass: Stream, fetcher: async () => Response.json({version:1}),
  });
  let received = 0, removed = 0;
  const stop = api.subscribeRoom({room:'TEST01', onRemoved: () => removed++,
    onState() { if (++received === 1) throw new Error('retry snapshot'); }});
  try {
    streams[0].dispatchEvent(new MessageEvent('room', {data:'{"version":1}'}));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(received, 2);
    streams[0].dispatchEvent(new Event('removed'));
    assert.equal(removed, 0);
  } finally { stop(); }
  const clips = Array.from({length:20}, (_, i) => ({
    id:'c' + i%4, label:'v' + i, durationSec:15, firstAudibleSec:1, source:{file:'clip' + i},
  }));
  const draw = createDeck(clips, {mode:'chara-voice',answerMode:'blind',timeLimit:5,play:'standard'});
  for (let cycle=0; cycle<3; cycle++)
    assert.equal(new Set(clips.map(() => draw().picked[0].source.file)).size, clips.length);
  global.Vue = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../src/web/vendor/vue.global.prod.js'), 'utf8') + '\nVue');
  const { rateListening, personalRating, careerValue, careerLevels, ratingLevels, evaluateAchievements, recordVoiceConfusion, recordListeningRound } =
    await import('../../src/web/frontend/battle/rating-and-achievements.js');
  const { BattleIdentityAdapter } = await import('../../src/web/frontend/battle/identity-adapter.js');
  const { account: accountState, accountModal } = await import('../../src/web/frontend/account-state.js');
  const { selectAudibleSegment, normalizationGain, BattleAudioEngine } =
    await import('../../src/web/frontend/battle/audio-engine.js');
  assert.deepEqual(ratingLevels.map(row => row.level), ['G','F','E','D','C','B','A','S','SS','UG','UF','UE']);
  assert.equal(rateListening().level, 'G');
  const rate = rateListening({ correct: 10, played: 10, correctElapsedMs: 1800, timeLimit: 2,
    mode: 'chara-voice', play: 'race', answerMode: 'blind' });
  assert.equal(rateListening({correct:53,played:54,play:'challenge',lives:1}).level,'UG');
  assert.equal(rateListening({correct:100,played:101,play:'challenge',lives:1}).level,'UE');
  assert.equal(rateListening({correct:30,played:30,correctElapsedMs:290000}).level,'UG');
  assert.equal(rate.level, 'UF');
  const all = [];
  for (const mode of ['song','chara-voice','chara-solo'])
    for (const play of ['standard','challenge',...(mode==='chara-solo'?['race']:[])])
      for (const timeLimit of [2,5,10]) for (const answerMode of ['choice','blind']) for (const count of [10,30]) {
        const correct = play==='challenge'?150:count;
        all.push({config:{mode,play,timeLimit,answerMode,count,lives:count===10?1:3},correct,played:correct,elapsedMs:1000*correct});
      }
  const runs=all.map((m,i)=>({...m,runId:String(i),finishedAt:i,rounds:Array.from({length:m.played},(_,j)=>({
    correct:true,elapsedMs:1000,expected:[{id:'c'+(i*150+j)},{id:'d'+j}],
  }))}));
  for (const scale of ['stat','evaluation']) {
    for (const row of careerLevels) assert.equal(careerValue(row.threshold,scale),row[scale]);
    for (let i=1;i<=1000;i++) {
      const delta=careerValue(i,scale)-careerValue(i-1,scale);
      assert.ok(scale==='stat'?delta>=0:delta>0);
      assert.equal(careerLevels.findLast(row=>row[scale]<=careerValue(i,scale)),careerLevels.findLast(row=>row.threshold<=i));
    }
  }
  assert.equal(careerValue(970,'evaluation'),28800);
  assert.equal(careerValue(860),1201);
  assert.equal(personalRating(runs).level,'UE');
  assert.equal(personalRating(runs.filter(m=>m.config.play!=='race')).points,careerValue(600,'evaluation'));
  assert.equal(personalRating(runs.filter(m=>m.config.play==='race')).points,careerValue(400,'evaluation'));
  assert.equal(personalRating(Array(84).fill(runs[0])).points,personalRating([runs[0]]).points);
  assert.equal(personalRating([{...runs[0],ranked:false},{...runs[1],kind:'room'}]).level,'');
  assert.equal(personalRating([all[0]]).dimensions[0].tested,false);
  const career=personalRating(runs);
  assert.equal(career.dimensions.length,5);
  assert.equal(personalRating([...runs,{...runs[0],runId:'miss',finishedAt:999,correct:0,
    rounds:runs[0].rounds.map(()=>({correct:false}))}]).reachedAt,career.reachedAt);
  const {ranking} = require('../../src/battle/server/battle-records.js').records(null,{});
  const board = [1000,950,950,950].map((elapsedMs,i)=>({account_id:String(i),elapsedMs,correct:9,played:10,score:i===0?975:970}));
  board[3].elapsedMs = 980;
  assert.deepEqual(ranking(board, '3', 1, 3, {}).rows.map(r=>r.rank),[2,2,4]);
  const result = { questionId: '1', correct: false, expected: [{ id: 'c1' }], answers: ['c2'] };
  let profile = {};
  for (let n = 0; n < 3; n++) profile = recordVoiceConfusion(profile, { ...result, questionId: String(n) }, { mode: 'chara-solo' });
  profile = recordVoiceConfusion(profile, { ...result, questionId: '2' }, { mode: 'chara-solo' });
  assert.equal(profile.confusion.c1.c2, 3);
  assert.equal(profile.mistakes.length, 3);
  const awards = evaluateAchievements({ ...profile, correct: 10, runs: [{ play: 'standard', played: 10, correct: 10 }] });
  assert.equal(awards.length, 78);
  assert.ok(awards.find(item => item.id === 'perfect-10').unlocked);
  assert.ok(!awards.some(a=>a.id==='pair-3'));
  assert.ok(evaluateAchievements({ability:career}).find(a=>a.id==='career-ue').unlocked);
  const tied=ranking(Array.from({length:31},(_,i)=>({account_id:String(i),level:'A',score:600})), '30',0,30,{mode:'overall'});
  assert.equal(tied.rows.length,30);
  assert.equal(tied.mine.rank,1);
  assert.equal(tied.rows.some(row=>row.mine),false);
  const roundConfig = { mode: 'chara-voice', timeLimit: 2, answerMode: 'blind' };
  const correctRound = { questionId: 'round', correct: true, elapsedMs: 600 };
  const totals = recordListeningRound({}, correctRound, roundConfig);
  assert.equal(totals.shortCorrect, 1);
  assert.equal(totals.blindCorrect, 1);
  assert.equal(recordListeningRound(totals, correctRound, roundConfig).correct, 1);
  const storage = new Map();
  const syncs = [];
  const identityOptions = { storage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    api: { async request() {}, async profile() {
      const id = String(accountState.user.id);
      syncs.push(id);
      return { account_id: id, stats: { correct: 7 }, confusion: profile.confusion };
    } } };
  const identity = new BattleIdentityAdapter(identityOptions);
  await identity.setNickname(' 耳力 ', 'c2');
  identity.save(profile);
  const local = identity.load();
  identity.openAccount();
  assert.equal(accountModal.open, true);
  accountState.user = { id: 77, avatar: '/avatar.png', oshi: { id: 'c1' } };
  await identity.flush();
  assert.ok(syncs.every(id => id === '77'));
  assert.equal(local.stats.correct, 7);
  assert.equal(identity.identity().avatarUrl, '/avatar.png');
  assert.equal(identity.identity().favoriteCharacterId, 'c1');
  accountState.user = null;
  assert.equal(local.nickname, '耳力');
  assert.equal(identity.identity().favoriteCharacterId, 'c2');
  identity.save({ stats: { correct: 3 } });
  accountState.user = { id: 77 };
  await identity.flush();
  assert.equal(local.stats.correct, 7);
  accountState.user = null;
  assert.deepEqual(Object.keys(local.stats), []);
  identity.stopWatching();
  const data = new Float32Array(4000);
  data.fill(0.4, 1000, 3500);
  const buffer = { length: data.length, duration: 4, sampleRate: 1000, numberOfChannels: 1, getChannelData: () => data };
  assert.deepEqual(selectAudibleSegment([buffer], { seconds: 1 }), { offset: 1, duration: 1 });
  assert.ok(selectAudibleSegment([buffer], { seconds: 1, segment: 'random', random: () => 0.99 }).offset > 1);
  assert.ok(Math.abs(normalizationGain(buffer) - 0.4) < 1e-6);
  const tone = (...samples) => ({ numberOfChannels: 1, getChannelData: () => samples });
  assert.equal(normalizationGain(tone(0.001, 0)), 1);
  assert.equal(normalizationGain(tone(0.02)), 3.2);
  assert.equal(normalizationGain(tone(-1)), 0.35);
  assert.equal(normalizationGain(tone(-1, ...Array(100).fill(0.011))), 0.94);
  assert.equal(normalizationGain({ numberOfChannels: 2, getChannelData: index => index ? [0, 0] : [0, 0.4] }),
    0.16 / Math.sqrt(0.4 ** 2 / 2));
  const starts = [], pans = [], sources = [], compressors = [], notes = [];
  const node = () => ({ connect() {}, disconnect() {} });
  const context = { state: 'running', currentTime: 12, destination: {}, close: async () => {},
    createAnalyser: () => ({ ...node(), frequencyBinCount: 1024, getByteFrequencyData() {}, getByteTimeDomainData() {} }),
    createGain: () => ({ ...node(), gain: { setTargetAtTime(value) { assert.equal(value, 0.5); },
      setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } }),
    createDynamicsCompressor() {
      const compressor = { ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} };
      compressors.push(compressor);
      return compressor;
    },
    createStereoPanner() {
      const pan = {};
      pans.push(pan);
      return { ...node(), pan };
    },
    createBufferSource() {
      const source = { ...node(), start: (...args) => starts.push(args), stop() {} };
      sources.push(source);
      return source;
    },
    createOscillator() {
      const oscillator = { ...node(), frequency: {}, start() {}, stop() {} };
      notes.push(oscillator);
      return oscillator;
    },
  };
  const audio = new BattleAudioEngine({ context });
  let ended = 0;
  await audio.play({ tracks: [buffer, buffer], oke: buffer, seconds: 1, onEnded: () => ended++ });
  assert.deepEqual(pans.map(pan => pan.value), [-0.35, 0.35]);
  assert.deepEqual(starts, Array(3).fill([12.02, 1, 1]));
  audio.setOkeVolume(0.5);
  assert.equal(audio.getFrequencyData().length, 1024);
  assert.equal(audio.getWaveformData().length, 2048);
  assert.equal(compressors[0].ratio.value, 2);
  sources[0].onended();
  assert.equal(ended, 1);
  await audio.play({ tracks: [buffer], seconds: 4, segment: 'window', onEnded: () => ended++ });
  assert.deepEqual(starts.at(-1), [12.02, 0, 4]);
  const stopped = sources.at(-1).onended;
  audio.stop();
  stopped();
  assert.equal(ended, 1);
  assert.equal(notes.length, 0);
  await audio.dispose();
  const calls = [];
  let finishActivation;
  const cached = new BattleAudioEngine({ context: { ...context, decodeAudioData: async () => buffer },
    fetcher: async url => {
      calls.push(url);
      if (url.includes('play=1')) return new Promise(resolve => { finishActivation = resolve; });
      return new Response(new ArrayBuffer(1), { headers: { 'X-Battle-Start-Sec': '27', 'X-Battle-Sliced': '1' } });
    } });
  const url = '/api/battle/stream?tok=mock';
  cached.prefetch([url]);
  await cached.load(url);
  starts.length = 0;
  const playing = cached.play({ tracks: [url], seconds: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(starts, [[12.02, 1, 1]]);
  assert.deepEqual(calls, [url + '&prefetch=1', url + '&play=1&buffered=1']);
  finishActivation(new Response(null, { status: 204 }));
  await playing;
  await cached.dispose();
  const signals = [];
  const interrupted = new BattleAudioEngine({ context, fetcher: (_url, { signal }) => {
    signals.push(signal);
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const load = interrupted.play({ tracks: [url], oke: url + '-oke' });
  await new Promise(resolve => setImmediate(resolve));
  interrupted.prefetch([url + '-next']);
  interrupted.stop();
  assert.equal(await load, null);
  assert.equal(signals.length, 3);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(interrupted.cache.size, 0);
  await interrupted.dispose();
}

async function testNativeAudioEngine() {
  const { BattleAudioEngine } = await import('../../src/web/frontend/battle/audio-engine.js');
  const media = [], connected = [], progress = [];
  let ended = 0;
  class Media extends EventTarget {
    constructor(duration) {
      super();
      Object.assign(this, { duration, readyState: 0, position: 0, paused: true, ended: false });
      media.push(this);
    }
    set src(value) {
      this.url = value;
      queueMicrotask(() => {
        if (!this.url) return;
        if (value.startsWith('https:') && this.crossOrigin) return this.dispatchEvent(new Event('error'));
        this.readyState = 1;
        this.dispatchEvent(new Event('loadedmetadata'));
      });
    }
    set currentTime(value) {
      this.position = value;
      this.seeking = true;
      queueMicrotask(() => {
        this.seeking = false;
        this.dispatchEvent(new Event('seeked'));
      });
    }
    get currentTime() { return this.position; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    load() {}
    removeAttribute(key) {
      if (key === 'src') this.url = '';
      if (key === 'crossorigin') this.crossOrigin = null;
    }
    finish() {
      this.position = this.duration;
      this.ended = true;
      this.pause();
      this.dispatchEvent(new Event('ended'));
    }
  }
  const node = () => ({ connect() {}, disconnect() {} });
  const context = { state: 'running', currentTime: 0, destination: {},
    createAnalyser: node, createGain: () => ({ ...node(), gain: { setTargetAtTime() {} } }),
    createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createMediaElementSource: element => { connected.push(element); return node(); },
    decodeAudioData: () => assert.fail('streaming must not decode the whole file'),
  };
  const engine = new BattleAudioEngine({ context, createMedia: () => new Media([60, 120, 150][media.length % 3]),
    fetcher: () => assert.fail('the media element owns range requests') });
  const clip = { tracks: ['/voice-a', '/voice-b'], oke: '/oke', startSec: 25, playToEnd: true,
    onProgress: value => progress.push(value), onEnded: () => ended++ };
  await engine.prepare(clip);
  assert.deepEqual(await engine.play(clip), { offset: 25, duration: 95 });
  assert.equal(connected.length, 3);
  assert.deepEqual(media.map(element => element.position), [25, 25, 25]);
  assert.ok(media.every(element => !element.paused));
  media[1].position = 45;
  media[1].dispatchEvent(new Event('timeupdate'));
  assert.deepEqual(media.map(element => element.position), [45, 45, 45]);
  assert.equal(progress.at(-1).positionSec, 20);
  media[0].finish();
  assert.equal(ended, 0);
  assert.equal(media[2].paused, false);
  media[1].finish();
  assert.equal(ended, 1);
  assert.equal(progress.at(-1).progress, 1);
  assert.ok(media.every(element => element.paused && !element.url));
  await engine.play(clip);
  assert.equal(engine.cacheBytes, 0);
  engine.stop();
  const interrupted = engine.play(clip);
  engine.stop();
  assert.equal(await interrupted, null);
  const previous = globalThis.location;
  globalThis.location = new URL('https://local.example');
  try {
    const before = connected.length;
    const playback = await engine.play({ tracks: ['https://external.example/voice'], playToEnd: true });
    assert.ok(playback);
    assert.equal(connected.length, before);
    assert.equal(media.at(-1).crossOrigin, null);
  } finally {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
    engine.stop();
  }
}

function testNativeStorage() {
  const runtimeDir = path.join(dataDir, 'isolated-runtime');
  const config = { mode: 'song', play: 'standard', timeLimit: 10, answerMode: 'choice' };
  const row = { account_id: '1', guest_id: 'guest', nickname: '本地榜单', score: 970,
    correct: 10, elapsedMs: 6000, finishedAt: now };
  const writer = createStore(dataDir, { runtimeDir });
  writer.addScore('seed', config, row);
  writer.addScore('seed', config, row);
  writer.addScore('guest', config, { ...row, account_id: null, score: 1000 });
  writer.addScore('again', config, { ...row, score: 990, correct: 9 });
  writer.addScore('better', config, { ...row, score: 980 });
  assert.equal(writer.scoreForRun('better').personalBest, true);
  assert.equal(writer.scoreForRun('again').personalBest, false);
  writer.addScore('a-tie', config, { ...row, score: 980 });
  assert.equal(writer.scoreForRun('a-tie').personalBest, false);
  writer.archive('1', { kind: 'solo', runId: 'better', finishedAt: now, rounds: [{ index: 1 }] });
  assert.equal(writer.matches('1', 0, 'better').rounds.length, 1);
  assert.equal(writer.matches('2', 0, 'better'), undefined);
  writer.addScore('second', config, { ...row, account_id: '2', score: 999, correct: 9 });
  writer.addScore('third', config, { ...row, account_id: '3', score: 940 });
  writer.audit({ event: 'test', at: now, account_id: null, guest_id: 'guest' });
  writer.syncProfile('1', { best: { score: 80 } });
  writer.close();
  const reader = createStore(dataDir, { runtimeDir });
  assert.deepEqual(reader.leaderboard(config, 10).map(({ score }) => score), [980, 940, 999]);
  assert.deepEqual(reader.leaderboard(config, 2).map(row => row.account_id), ['1', '3']);
  assert.equal(reader.scoreForRun('guest'), null);
  assert.deepEqual(reader.profile('1').best, { score: 80 });
  const other = createStore(dataDir, { runtimeDir });
  const api = require('../../src/battle/server/battle-records.js').records(reader, {});
  const owner = { accountId: '1', account: { nickname:'本人' } };
  assert.equal(api.mine(owner).result, null);
  assert.equal(reader.leaderboard(config, -1)[0].score, 980);
  other.addScore('new', config, { ...row, score: 1000 });
  other.archive('1', { kind:'solo', runId:'new', ranked:true, finishedAt:now, config,
    correct:10, played:10, rounds:[{ index:1 }] });
  other.syncProfile('1', p => { p.stats.card = {runId:'new'}; return p; });
  assert.equal(reader.leaderboard(config, -1)[0].score, 1000);
  assert.equal(api.mine(owner).result.score, 1000);
  owner.account.nickname = '改名';
  assert.equal(api.mine(owner).nickname, '改名');
  assert.equal(reader.matchSummary('1', 'new').rounds, undefined);
  assert.equal(reader.matches('1', 0, 'new').rounds.length, 1);
  other.close();
  reader.close();

  const legacy = path.join(dataDir, 'legacy');
  fs.mkdirSync(legacy, { recursive:true });
  fs.writeFileSync(path.join(legacy, 'battle_runtime.json'), JSON.stringify({
    scores: [], profiles: {}, matches: { '1': { old: { kind:'room', runId:'old', finishedAt: now, rounds:[{index:1}] } } },
  }));
  for (let i=0; i<2; i++) {
    const migrated = createStore(dataDir, { runtimeDir: legacy });
    assert.equal(migrated.matches('1', 0, 'old').rounds.length, 1);
    assert.equal(migrated.matches('1', 0).length, 1);
    migrated.close();
  }
}

(async () => {
  if (!app.server.listening) await once(app.server, 'listening');
  const empty = await client().request('bootstrap');
  assert.equal(empty.pools.song.recordings, 0);
  assert.equal(empty.models.length, 0);
  assert.deepEqual(empty.umaRoster.map(row => row.id), [...charactersById.keys()]);
  const recordedSongs = seed();
  const cacheCheck = createStore(dataDir, { assetsDir: assets, allowSmallModelCatalog: true });
  try {
    const voice = { mode: 'chara-voice', timeLimit: 0 };
    await cacheCheck.prepareVoice();
    const rows = cacheCheck.pool(voice);
    assert.ok(rows.length);
    await cacheCheck.prepareVoice();
    assert.equal(cacheCheck.pool(voice), rows, 'voice summary and questions must reuse the worker result');
  } finally { cacheCheck.close(); }
  await testRoutesAndPools(recordedSongs);
  testModelRoster();
  testSoloSeekWindows();
  await testSolo();
  await testGuard();
  testSharedReadyAnchor();
  await testVoiceTiming();
  await testPracticeStreams(recordedSongs);
  await testRace();
  await testRaceConfigs();
  await testInvitedBot();
  testRaceMargins();
  await testPrefetch();
  await testSlicing();
  await testAccount();
  await testSoloRecovery();
  await testSoloDeviceTransfer();
  await testAlgorithms();
  await testNativeAudioEngine();
  testNativeStorage();
  console.log('battle server and engine regressions passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  battle.close();
  account.close();
  app.server.close();
  app.server.closeAllConnections();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
