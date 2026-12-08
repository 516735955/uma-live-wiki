const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createService } = require('./server-battle');
const { createService: createApplication } = require('./server-application');
const { createStore } = require('./battle-store');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-battle-'));
const manifests = path.join(dataDir, 'battle');
const assets = path.join(dataDir, 'battle_assets');
const dbPath = path.join(dataDir, 'runtime.json');
fs.mkdirSync(manifests);
fs.mkdirSync(assets);
let now = 20_000_000;
let upstreamCalls = 0;
const battle = createService({
  DATA_DIR: dataDir, dbPath, devAssets: true, now: () => now, random: () => 0.2,
  handleAudioProxy(req, res, params, { privateStream, onFirstByte }) {
    assert.equal(privateStream, true);
    assert.match(params.get('track'), /^999[1-4]$/);
    upstreamCalls++;
    const bytes = Buffer.from('s' + params.get('track').at(-1) + ':opaque-upstream');
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store' });
    onFirstByte();
    res.end(bytes);
  },
});
const app = createApplication({
  http, path, fs, ROOT: path.dirname(__dirname), PORT: 0, AUTO_CRAWL_DISABLED: true,
  INDEX_FILE: '赛马娘LIVE相关.html', reloadLantis() {},
  handleBattle: battle.handle, serveBattleAsset: battle.staticAsset,
  isInsideRoot: () => true, serveFile: (file, req, res) => fs.createReadStream(file).pipe(res),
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
    solo.push({ character_id: character, name: '角色' + n, audio_path: track, filters: { group: 'A' } });
    voice.push({ character_id: character, label: '角色' + n, audio_path: track, category: 'story',
      japanese: '台詞' + n, chinese: '台词' + n });
    const songFile = 'song-secret-' + n + '.wav';
    fs.writeFileSync(path.join(assets, songFile), 's' + n + ':private-audio');
    const metadata = { song_id: 's' + n, title: '歌曲' + n, cover: '/cover.jpg', album_id: 'album1',
      album_name: '专辑', release_series: 'single', tier: 'solo', year: '2024',
      character_ids: [character], voice_actor_ids: ['va1'], creator_ids: ['creator1'], performance_count: 2,
      lyric_snippets: [{ text: '歌詞その一' }, { text: '歌詞その二' }, { text: '歌詞その三' }] };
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
    song_pool: { songs: song },
    solo_manifest: { songs: [{ live_id: '1001', song_id: 'secret-song', title: '测试曲', oke_path: 'oke.wav', singers: solo }] },
    voice_manifest: { voices: voice },
    model_manifest: { models: [{ character_id: 'c1', variants: [{ path: 'model.glb', outfit: '决胜服' }] }] },
  };
  for (const [name, payload] of Object.entries(input)) {
    fs.writeFileSync(path.join(manifests, name + '.json'), JSON.stringify(payload));
  }
  return recordedSongs;
}

function client() {
  let cookie;
  const base = 'http://127.0.0.1:' + app.server.address().port;
  async function raw(route, options = {}) {
    const res = await fetch(base + route, { ...options, headers: { ...(cookie ? { Cookie: cookie } : {}), ...options.headers } });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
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
  async function audio(tok, headers = {}, status = 200) {
    const res = await raw('/api/battle/stream?tok=' + encodeURIComponent(tok), { headers });
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(res.status, status, bytes.toString());
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.equal(res.headers.has('content-disposition'), false);
    assert.equal(res.headers.has('location'), false);
    return { res, bytes };
  }
  return { request, raw, audio };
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
    'segment', 'issuedAt', 'deadlineAt'];
  if (question.okeToken) fields.push('okeToken');
  assert.deepEqual(Object.keys(question).sort(), fields.sort());
  for (const option of question.options) assert.deepEqual(Object.keys(option).sort(), ['id', 'label']);
}

async function identify(who, question) {
  return Promise.all(question.audioTokens.map(async tok => (await who.audio(tok)).bytes.toString().split(':')[0]));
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
  assert.equal(boot.pools.song.recordings, 4);
  assert.deepEqual(boot.pools['chara-solo'].filters.group, ['A']);
  assert.deepEqual(boot.pools['chara-voice'].filters.category, ['story']);
  assert.equal(boot.models.length, 1);
  const model = await who.raw(boot.models[0].assetUrl);
  assert.equal(model.headers.get('content-type'), 'model/gltf-binary');
  assert.equal(await model.text(), 'glTF');
  assert.doesNotMatch(JSON.stringify(boot), /secret|999[1-4]/);
  const html = await who.raw('/zh-Hans/music/battle');
  assert.equal(html.status, 200);
  assert.match(await html.text(), /<battle-page><\/battle-page>/);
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
  for (const route of ['/data/battle/song_pool.json', '/data/battle_assets/voice-secret-1.wav']) {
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
  const file = path.join(manifests, 'song_pool.json');
  fs.writeFileSync(file, '');
  assert.equal((await who.request('bootstrap')).pools.song.recordings, 0);
  fs.writeFileSync(file, JSON.stringify(recordedSongs));
  const run = await who.request('solo/start', { mode: 'song' });
  assert.equal(run.lastResult, null);
  const answers = await identify(who, run.question);
  tick();
  const { lastResult } = await soloAnswer(who, run, answers);
  const suffix = answers[0].slice(1);
  assert.deepEqual(lastResult.detail, {
    cover: '/cover.jpg', album_id: 'album1', album_name: '专辑', release_series: 'single', tier: 'solo',
    year: '2024', character_ids: ['c' + suffix], voice_actor_ids: ['va1'], creator_ids: ['creator1'],
    performance_count: 2, lyric_snippet: '歌詞その一\n歌詞その二', audio_url: '/api/audio?track=999' + suffix,
    track_id: '999' + suffix,
  });
  await who.request('solo/finish', { runId: run.runId, abandon: true });
  assert.equal(upstreamCalls, 1);
}

async function testSolo() {
  const who = client();
  for (const count of [10, 30, 50]) {
    tick(2000);
    let run = await who.request('solo/start', { mode: 'song', count, nickname: '常规赛' + count });
    for (let round = 1; round <= count; round++) {
      assertPublic(run.question, 1);
      assert.equal(run.question.roundNonce, round);
      const answers = await identify(who, run.question);
      tick();
      run = await soloAnswer(who, run, answers);
      assert.equal(run.lastResult.correct, true);
    }
    assert.equal(run.played, count);
    assert.equal(run.correct, count);
    assert.equal(run.correctElapsedMs, count * 600);
    assert.equal(run.status, 'finished');
    assert.equal(run.question, null);
    const record = await who.request('solo/finish', { runId: run.runId });
    assert.equal(record.recorded, true);
    assert.equal((await who.request('solo/finish', { runId: run.runId })).recorded, true);
  }
  assert.equal((await who.request('leaderboard?mode=song')).rows.length, 3);

  for (const lives of [1, 3]) {
    let run = await who.request('solo/start', { mode: 'chara-voice', play: 'challenge', lives,
      answerMode: 'blind', timeLimit: 5 });
    await who.request('solo/finish', { runId: run.runId }, 409);
    assertPublic(run.question, 1, true);
    for (let round = 0; round <= lives; round++) {
      const answers = await identify(who, run.question);
      tick();
      run = await soloAnswer(who, run, round ? [opposite(answers[0])] : answers);
      if (!round) {
        const { replayToken, ...detail } = run.lastResult.detail;
        const suffix = answers[0].slice(1);
        assert.deepEqual(detail, { japanese: '台詞' + suffix, chinese: '台词' + suffix,
          category: 'story', character_id: answers[0] });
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
    assert.ok(chorus.question.okeToken);
    const options = chorus.question.options;
    const answers = await identify(who, chorus.question);
    assert.equal(new Set(answers).size, 2);
    tick();
    chorus = await soloAnswer(who, chorus, answers.reverse());
    const { compareOptions, ...detail } = chorus.lastResult.detail;
    assert.deepEqual(detail, { live_id: '1001', song_id: 'secret-song', song_title: '测试曲' });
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
  assert.equal(reload.leaderboard({ mode: 'song', play: 'standard', timeLimit: 10, answerMode: 'choice' }, 10).length, 3);
  reload.close();
  const comparison = chorus.lastResult.detail.compareOptions[0].audioToken;
  tick(119_999);
  await who.audio(comparison);
  tick(1);
  await who.audio(comparison, {}, 403);
}

async function testGuard() {
  tick(130_000);
  const who = client(), outsider = client();
  let run = await who.request('solo/start', { mode: 'chara-solo', timeLimit: 2 });
  assertPublic(run.question, 1);
  const token = run.question.audioToken;
  const fake = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
  assert.equal(JSON.parse((await who.audio(fake, {}, 403)).bytes).error, 'invalid_audio_token');
  await outsider.audio(token, {}, 403);
  const absent = await soloAnswer(who, run, [run.question.options[0].id]);
  assert.equal(absent.lastResult.rejection, 'audio_required');
  assert.equal(absent.lastResult.expected, undefined);
  assert.equal(absent.lastResult.detail, undefined);
  assert.equal(absent.ranked, false);
  const sample = await who.audio(absent.question.audioToken, { Range: 'bytes=0-1' }, 206);
  assert.match(sample.res.headers.get('content-range'), /^bytes 0-1\/\d+$/);
  await who.audio(absent.question.audioToken, {}, 403);
  tick(179);
  const fast = await soloAnswer(who, absent, [sample.bytes.toString()]);
  assert.equal(fast.lastResult.rejection, 'answer_too_fast');
  assert.equal((await soloAnswer(who, absent, [sample.bytes.toString()], 409)).error, 'stale_round');
  const renewal = { runId: fast.runId, ...payload(fast.question, []), track: 0 };
  const refreshed = await who.request('stream/token', renewal);
  await who.audio(fast.question.audioToken, {}, 403);
  await who.request('stream/token', renewal, 429);
  fast.question.audioTokens[0] = refreshed.audioToken;
  const valid = await identify(who, fast.question);
  tick(2751);
  const late = await soloAnswer(who, fast, valid);
  assert.equal(late.lastResult.rejection, 'answer_late');
  tick(120_001);
  await who.audio(late.question.audioToken, {}, 403);
  run = await soloAnswer(who, late, []);
  assert.equal(run.lastResult.timedOut, true);
  await who.request('solo/finish', { runId: run.runId, abandon: true });

  let bot = await who.request('solo/start', { mode: 'chara-voice' });
  for (let round = 0; round < 10; round++) {
    const answers = await identify(who, bot.question);
    tick(200);
    bot = await soloAnswer(who, bot, answers);
  }
  assert.equal(bot.correct, 10);
  assert.equal(bot.ranked, false);
  assert.equal((await who.request('solo/finish', { runId: bot.runId })).recorded, false);
  const old = await who.request('solo/start', {});
  const parallel = await who.request('solo/start', {});
  assert.equal((await who.request('solo/finish', { runId: old.runId, abandon: true }, 404)).error, 'run_not_found');
  assert.equal(parallel.ranked, false);
  const audit = JSON.parse(fs.readFileSync(dbPath, 'utf8')).audits;
  for (const event of ['invalid_audio_token', 'audio_required', 'answer_too_fast', 'round_replay',
    'expired_audio_token', 'mechanical_timing', 'parallel_session']) assert.ok(audit.some(row => row.event === event), event);
  tick(130_000);
  assert.equal((await who.request('leaderboard?mode=chara-voice&play=standard')).rows.length, 0);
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
  const room = await host.request('rooms/create', { kind: 'race', mode: 'chara-voice', capacity: 2, nickname: '房主' });
  assert.equal((await outsider.request('rooms')).rooms.some(entry => entry.code === room.code), true);
  await action(host, room.code, 'open', { open: false });
  await guest.request('rooms/join', { room: room.code }, 409);
  await action(host, room.code, 'configure', { listed: false, open: true });
  assert.equal((await outsider.request('rooms')).rooms.some(entry => entry.code === room.code), false);
  const peer = await guest.request('rooms/join', { room: room.code, nickname: '选手' });
  const spectator = await fan.request('rooms/join', { room: room.code, spectator: true });
  assert.equal(spectator.spectators, 1);
  await action(host, room.code, 'start', {}, 409);
  const sse = await openSse(host, room.code, room.clientId, 'rooms/stream');
  const spectatorStream = await openSse(fan, room.code, spectator.clientId, 'room/stream');
  try {
    assert.equal((await sse.next()).status, 'waiting');
    assert.equal((await spectatorStream.next()).question, null);
    await action(guest, room.code, 'ready', { ready: true });
    assert.equal((await sse.next()).lanes.find(lane => lane.id === peer.clientId).ready, true);
    let state = await action(host, room.code, 'start', {});
    const streamed = await sse.next();
    assert.equal(streamed.question.questionId, state.question.questionId);
    for (let round = 1; round <= 10; round++) {
      const second = await poll(guest, room.code);
      const firstAnswers = await identify(host, state.question);
      const secondAnswers = await identify(guest, second.question);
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
      assert.equal(state.lastRound.outcomes.find(item => item.id === room.clientId).meters, round >= 3 ? 231 : 196);
      assert.equal(state.lanes[0].place, 1);
      assert.equal(state.lanes[1].behindLengths, state.lanes[0].meters / 2.5);
    }
    assert.equal(state.status, 'finished');
    assert.equal(state.winner, room.clientId);
    await action(host, room.code, 'kick', { clientId: peer.clientId });
    assert.equal((await guest.request('room?room=' + room.code, undefined, 403)).error, 'room_membership_required');
  } finally { sse.close(); spectatorStream.close(); }
}

async function testRelay() {
  tick(130_000);
  const host = client(), guest = client();
  const room = await host.request('rooms/create', { kind: 'relay', mode: 'chara-solo', capacity: 6, aiFill: true });
  const peer = await guest.request('rooms/join', { room: room.code });
  await action(guest, room.code, 'team', { team: 'red' });
  await action(guest, room.code, 'team', { team: 'blue' });
  await action(guest, room.code, 'ready', { ready: true });
  let state = await action(host, room.code, 'start', {});
  assert.equal(state.players, 6);
  assert.equal(state.lanes.filter(lane => lane.ai).length, 4);
  for (let round = 1; round <= 10; round++) {
    const second = await poll(guest, room.code);
    const picks = await identify(host, state.question);
    const other = await identify(guest, second.question);
    tick(600);
    await submit(host, state, picks);
    await submit(guest, second, other);
    tick(1500);
    state = await poll(host, room.code);
    assert.equal(state.lastRound.round, round);
    const hostLast = state.lastRound.outcomes.find(item => item.id === room.clientId);
    assert.equal(hostLast.ace, round <= 3 || round === 10);
    assert.equal(hostLast.meters, (195 + (round >= 3 ? 35 : 0)) * (hostLast.ace ? 1.5 : 1));
    assert.equal(state.lastRound.outcomes.filter(item => ![room.clientId, peer.clientId].includes(item.id) && item.correct).length, 4);
    for (const team of state.teams) {
      assert.equal(team.meters, state.lanes.filter(lane => lane.team === team.team).reduce((sum, lane) => sum + lane.meters, 0));
    }
  }
  assert.equal(state.status, 'finished');
}

async function testDuel() {
  tick(130_000);
  const first = client(), second = client();
  const config = { mode: 'song', answerMode: 'blind', timeLimit: 2 };
  assert.equal((await first.request('duel/match', config)).status, 'waiting');
  const paired = await second.request('duel/match', config);
  assert.equal(paired.status, 'matched');
  let state = (await first.request('duel/match', config)).room;
  assert.equal(state.code, paired.room.code);
  for (let round = 1; round <= 7; round++) {
    const opponent = await poll(second, state.code);
    assertPublic(state.question, 2, true);
    const a = await identify(first, state.question);
    const b = await identify(second, opponent.question);
    assert.deepEqual(a.slice().sort(), b.slice().sort());
    tick(500);
    if (round % 2) await submit(first, state, a);
    else await submit(second, opponent, b);
    tick(150);
    if (round % 2) await submit(second, opponent, b);
    else await submit(first, state, a);
    state = await poll(first, state.code);
    assert.equal(state.lastRound.winner, round % 2 ? state.clientId : opponent.clientId);
  }
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, state.clientId);
  assert.deepEqual(state.lanes.map(lane => lane.wins), [4, 3]);
}

async function testAlgorithms() {
  const { rateListening, ratingLevels, evaluateAchievements, recordVoiceConfusion, recordListeningRound } =
    await import('./frontend/battle/rating-and-achievements.js');
  const { BattleIdentityAdapter } = await import('./frontend/battle/identity-adapter.js');
  const { selectAudibleSegment, BattleAudioEngine } = await import('./frontend/battle/audio-engine.js');
  assert.deepEqual(ratingLevels.map(row => row.level), ['G','F','E','D','C','B','A','S','SS','UG','UF','UE']);
  assert.equal(rateListening().level, 'G');
  const rate = rateListening({ correct: 10, played: 10, correctElapsedMs: 1800, timeLimit: 2,
    mode: 'chara-voice', play: 'race', answerMode: 'blind' });
  assert.deepEqual(rate.points, { accuracy: 500, speed: 273, difficulty: 200 });
  assert.equal(rate.index, 973);
  assert.equal(rate.level, 'UE');
  const result = { questionId: '1', correct: false, expected: [{ id: 'c1' }], answers: ['c2'] };
  let profile = {};
  for (let n = 0; n < 3; n++) profile = recordVoiceConfusion(profile, { ...result, questionId: String(n) }, { mode: 'chara-solo' });
  profile = recordVoiceConfusion(profile, { ...result, questionId: '2' }, { mode: 'chara-solo' });
  assert.equal(profile.confusion.c1.c2, 3);
  assert.equal(profile.mistakes.length, 3);
  const awards = evaluateAchievements({ ...profile, correct: 10, runs: [{ play: 'standard', played: 10, correct: 10 }] });
  assert.equal(awards.length, 45);
  assert.ok(awards.find(item => item.id === 'perfect-10').unlocked);
  assert.ok(awards.find(item => item.id === 'pair-3').unlocked);
  assert.ok(!awards.find(item => item.id === 'pair-10').unlocked);
  const roundConfig = { mode: 'chara-voice', timeLimit: 2, answerMode: 'blind' };
  const correctRound = { questionId: 'round', correct: true, elapsedMs: 600 };
  const totals = recordListeningRound({}, correctRound, roundConfig);
  assert.equal(totals.shortCorrect, 1);
  assert.equal(totals.blindCorrect, 1);
  assert.equal(recordListeningRound(totals, correctRound, roundConfig).correct, 1);
  const storage = new Map();
  let merged = 0;
  const identityOptions = { storage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    account: () => ({ id: 'account' }), merge: data => { merged++; assert.equal(data.nickname, '耳力'); } };
  const identity = new BattleIdentityAdapter(identityOptions);
  identity.setNickname(' 耳力 ');
  identity.save(profile);
  await Promise.all([identity.mergeGuestDataToAccount(), identity.mergeGuestDataToAccount()]);
  assert.equal((await new BattleIdentityAdapter(identityOptions).mergeGuestDataToAccount()).status, 'already_merged');
  assert.equal(merged, 1);
  const data = new Float32Array(4000);
  data.fill(0.4, 1000, 3500);
  const buffer = { length: data.length, duration: 4, sampleRate: 1000, numberOfChannels: 1, getChannelData: () => data };
  assert.deepEqual(selectAudibleSegment([buffer], { seconds: 1 }), { offset: 1, duration: 1 });
  assert.ok(selectAudibleSegment([buffer], { seconds: 1, segment: 'random', random: () => 0.99 }).offset > 1);
  const starts = [], pans = [];
  const node = () => ({ connect() {}, disconnect() {} });
  const context = { state: 'running', currentTime: 12, destination: {}, close: async () => {},
    createAnalyser: () => ({ ...node(), frequencyBinCount: 1024, getByteFrequencyData() {}, getByteTimeDomainData() {} }),
    createGain: () => ({ ...node(), gain: { setTargetAtTime(value) { assert.equal(value, 0.5); } } }),
    createStereoPanner() {
      const pan = {};
      pans.push(pan);
      return { ...node(), pan };
    },
    createBufferSource: () => ({ ...node(), start: (...args) => starts.push(args), stop() {} }),
  };
  const audio = new BattleAudioEngine({ context });
  await audio.play({ tracks: [buffer, buffer], oke: buffer, seconds: 1 });
  assert.deepEqual(pans.map(pan => pan.value), [-0.35, 0.35]);
  assert.deepEqual(starts, Array(3).fill([12.02, 1, 1]));
  audio.setOkeVolume(0.5);
  assert.equal(audio.getFrequencyData().length, 1024);
  assert.equal(audio.getWaveformData().length, 2048);
  await audio.dispose();
}

function testNativeStorage() {
  const runtimeDir = path.join(dataDir, 'isolated-runtime');
  const config = { mode: 'song', play: 'standard', timeLimit: 10, answerMode: 'choice' };
  const row = { account_id: null, guest_id: 'guest', nickname: '本地榜单', score: 970,
    correct: 10, elapsedMs: 6000, finishedAt: now };
  const writer = createStore(dataDir, { runtimeDir });
  writer.addScore('seed', config, row);
  writer.addScore('seed', config, row);
  writer.audit({ event: 'test', at: now, account_id: null, guest_id: 'guest' });
  writer.close();
  const reader = createStore(dataDir, { runtimeDir });
  assert.deepEqual(reader.leaderboard(config, 10).map(({ score }) => score), [970]);
  reader.close();
}

(async () => {
  if (!app.server.listening) await once(app.server, 'listening');
  const empty = await client().request('bootstrap');
  assert.equal(empty.pools.song.recordings, 0);
  assert.equal(empty.models.length, 0);
  const recordedSongs = seed();
  await testRoutesAndPools(recordedSongs);
  await testSolo();
  await testGuard();
  await testRace();
  await testRelay();
  await testDuel();
  await testAlgorithms();
  testNativeStorage();
  console.log('battle server and engine regressions passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  battle.close();
  app.server.close();
  app.server.closeAllConnections();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
