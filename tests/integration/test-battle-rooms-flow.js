const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { createService } = require("../../src/server/server-battle.js");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "uma-room-flow-")),
  bd = path.join(root, "sources", "battle"),
  assets = path.join(root, "battle_assets");
fs.mkdirSync(bd, { recursive: true });
fs.mkdirSync(assets, { recursive: true });
fs.mkdirSync(path.join(root, "sources/characters"), { recursive: true });
const voices = Array.from({ length: 40 }, (_, i) => ({
  character_id: "c" + (i + 1),
  label: "角色" + (i + 1),
  audio_path: "v" + (i + 1) + ".wav",
  duration_sec: 20,
  category: "story",
  japanese: "台词",
  chinese: "台词",
}));
for (const row of voices)
  fs.writeFileSync(path.join(assets, row.audio_path), Buffer.alloc(32));
fs.writeFileSync(
  path.join(bd, "voice-manifest.json"),
  JSON.stringify({ voices }),
);
fs.writeFileSync(
  path.join(root, "sources/characters/character-index-data.js"),
  "window.CHAR_INDEX=" +
    JSON.stringify(
      voices.map((row) => ({
        id: row.character_id,
        zh: row.label,
        role_type: "uma",
      })),
    ) +
    ";",
);
let observed429 = 0;
let clock = 10_000_000;
const battle = createService({
  DATA_DIR: root,
  allowSmallModelCatalog: true,
  now: () => clock,
  resolveAccount: async req => {
    const account = req.headers['x-test-account'];
    if (!account) return null;
    return {
      id: 'test-' + account,
      nickname: '账号' + account,
      favoriteCharacterId: 'c1',
      avatarUrl: '',
    };
  },
});
const server = http
  .createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    battle.handle(req, res, u.pathname, u.searchParams);
  })
  .listen(0, "127.0.0.1");
const listening = new Promise((resolve) => server.once("listening", resolve));
const base = () => `http://127.0.0.1:${server.address().port}`;
function client() {
  const cookies = new Map();
  let account;
  return {
    setAccount(value) { account = value; },
    async request(ep, body) {
      const init =
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            };
      const res = await fetch(base() + "/api/battle/" + ep, {
        ...init,
        headers: {
          ...(init.headers || {}),
          Cookie: [...cookies.values()].join("; "),
          ...(account && { "x-test-account": account }),
        },
      });
      for (const v of res.headers.getSetCookie())
        cookies.set(v.split("=")[0], v.split(";")[0]);
      if (res.status === 429) observed429++;
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      return data;
    },
    async media(tok, q) {
      const res = await fetch(
        base() + "/api/battle/stream?tok=" + encodeURIComponent(tok) + q,
        { headers: { Cookie: [...cookies.values()].join("; ") } },
      );
      const bytes = await res.arrayBuffer();
      if (res.status === 429) observed429++;
      assert.equal(res.status, 200, Buffer.from(bytes).toString());
    },
    async stream(room, clientId) {
      const controller = new AbortController();
      const res = await fetch(
        base() + "/api/battle/rooms/stream?room=" + room + "&clientId=" + encodeURIComponent(clientId),
        { headers: { Cookie: [...cookies.values()].join("; ") }, signal: controller.signal },
      );
      assert.equal(res.status, 200);
      return { close: () => controller.abort() };
    },
  };
}
const action = (who, room, a, extra = {}) =>
  who.request("rooms/action", {
    room: room.code,
    action: a,
    ...(a === "start" ? { clock: "ready" } : {}),
    ...extra,
  });
async function ready(who, state) {
  for (const token of state.question.audioTokens)
    await who.media(token, "&prefetch=1");
  await action(who, state, "media-ready", {
    questionId: state.question.questionId,
    roundNonce: state.question.roundNonce,
    clock: "ready",
  });
}
async function round(host, guest, state, timeout) {
  await ready(host, state);
  const peer = await guest.request("room?room=" + state.code);
  await ready(guest, peer);
  const playing = await host.request("room?room=" + state.code);
  assert.equal(playing.phase, "playing");
  const guestPlaying = await guest.request("room?room=" + state.code);
  assert.equal(playing.question.issuedAt, guestPlaying.question.issuedAt);
  assert.equal(playing.question.deadlineAt, guestPlaying.question.deadlineAt);
  assert.ok(playing.startAt > clock);
  assert.ok(!playing.revealUntil || playing.startAt >= playing.revealUntil);
  clock = playing.startAt;
  if (timeout) {
    clock += 11_000;
    return host.request("room?room=" + state.code);
  }
  await host.media(playing.question.audioTokens[0], "&play=1");
  await guest.media(guestPlaying.question.audioTokens[0], "&play=1");
  clock += 1_000;
  for (const [who, s] of [
    [host, playing],
    [guest, guestPlaying],
  ])
    await action(who, s, "submit", {
      questionId: s.question.questionId,
      roundNonce: s.question.roundNonce,
      answers: [s.question.options[0].id],
    });
  const settled = await host.request("room?room=" + state.code);
  if (state.round === 1 || settled.status === 'finished') {
    const retry = await action(host,playing,"submit",{
      questionId: playing.question.questionId, roundNonce: playing.question.roundNonce,
      answers: [playing.question.options[0].id],
    });
    assert.equal(retry.version, settled.version);
    assert.deepEqual(retry.lanes, settled.lanes);
    assert.deepEqual(retry.lastResult, settled.lastResult);
  }
  return settled;
}
async function run(count, signedIn = false) {
  const host = client(),
    guest = client();
  if (signedIn) {
    host.setAccount('host');
    guest.setAccount('peer');
  }
  let room = await host.request("rooms/create", {
    kind: "race",
    mode: "chara-voice",
    count,
    capacity: 2,
    timeLimit: 10,
  });
  await guest.request("rooms/join", { room: room.code });
  await action(guest, room, "ready", { ready: true });
  room = await action(host, room, "start");
  for (let i = 1; i <= count; i++) {
    const before = new Map(room.lanes.map((lane) => [lane.id, lane.meters]));
    room = await round(host, guest, room, i === 3);
    const players = room.lanes.filter((lane) => lane.role === "player");
    assert.deepEqual(
      players.map((lane) => lane.id),
      [...players].sort((a, b) => b.meters - a.meters).map((lane) => lane.id),
    );
    for (const lane of players) {
      assert.ok(lane.meters >= before.get(lane.id));
      const outcome = room.lastRound.outcomes.find(
        (item) => item.id === lane.id,
      );
      assert.equal(Math.round((lane.meters - before.get(lane.id)) * 100) / 100, outcome.deltaMeters);
      if (i === 3) {
        assert.equal(outcome.timedOut, true);
        assert.equal(outcome.deltaMeters, 0);
        assert.ok(room.lastRound.expected.length);
        assert.ok(room.lastRound.detail.characters.length);
      }
    }
    if (i < count) {
      assert.equal(room.status, "running");
      assert.equal(room.round, i + 1);
    }
  }
  assert.equal(room.status, "finished");
  assert.equal(room.roundHistory.length, count);
  assert.ok(room.lanes.every((l) => Number.isFinite(l.meters)));
  assert.equal(room.phase, 'finished');
  assert.equal(
    (await host.request("room?room=" + room.code)).status,
    "finished",
  );
  return room;
}
(async () => {
  await listening;
  const observer = client(), owner = client(), peer = client(), third = client();
  let stalled = await owner.request('rooms/create', { mode: 'chara-voice', count: 10, capacity: 3 });
  const listedRooms = await observer.request('rooms');
  assert.ok(listedRooms.rooms.some(room => room.code === stalled.code));
  stalled = await action(owner, stalled, 'configure', { count: 30 });
  assert.equal(stalled.goalMeters, 6099);
  await peer.request('rooms/join', { room: stalled.code });
  await action(peer, stalled, 'ready', { ready: true });
  await third.request('rooms/join', { room: stalled.code });
  await action(third, stalled, 'ready', { ready: true });
  stalled = await action(owner, stalled, 'start');
  const viewing = await observer.request('rooms/join', { room: stalled.code, spectator: true });
  assert.equal(viewing.question.questionId, stalled.question.questionId);
  await ready(observer, viewing);
  await ready(owner, stalled);
  await ready(peer, await peer.request('room?room=' + stalled.code));
  for (let attempt = 0; attempt < 3; attempt++) {
    clock += 17_000;
    stalled = await owner.request('room?room=' + stalled.code);
    if (!attempt) {
      assert.equal(stalled.phase, 'preparing');
      assert.equal(stalled.round, 1);
      assert.notEqual(stalled.question.questionId, viewing.question.questionId);
      assert.ok(stalled.lanes.every(lane => !lane.meters));
    }
  }
  assert.equal(stalled.status, 'finished');
  assert.equal(stalled.finishReason, 'audio_unavailable');
  assert.equal(stalled.roundHistory.length, 0);
  // An old SSE connection must not mark a same-key replacement member offline.
  const reconnectHost = client(), reconnectPeer = client();
  let reconnectRoom = await reconnectHost.request('rooms/create', {
    mode: 'chara-voice', count: 10, capacity: 2,
  });
  await reconnectPeer.request('rooms/join', { room: reconnectRoom.code });
  const reconnectPeerState = await reconnectPeer.request('room?room=' + reconnectRoom.code);
  const staleStream = await reconnectPeer.stream(reconnectRoom.code, reconnectPeerState.clientId);
  await action(reconnectPeer, reconnectRoom, 'leave');
  await reconnectPeer.request('rooms/join', { room: reconnectRoom.code });
  staleStream.close();
  await new Promise(resolve => setTimeout(resolve, 25));
  const replacement = await reconnectPeer.request('room?room=' + reconnectRoom.code);
  assert.equal(replacement.lanes.find(lane => lane.id === replacement.clientId).offline, false);
  // A cookie-stable account switch must update the member owner before results are saved.
  const switching = client();
  switching.setAccount('A');
  const switchRoom = await switching.request('rooms/create', {
    mode: 'chara-voice', count: 10, capacity: 2,
  });
  switching.setAccount('B');
  const switched = await switching.request('room?room=' + switchRoom.code);
  assert.equal(switched.lanes.find(lane => lane.id === switched.clientId).name, '账号B');
  const ten = await run(10),
    thirty = await run(30),
    practice = client();
  // One player's archive failure must not abort finish() or block later players.
  const records = require('../../src/battle/server/battle-records.js');
  const originalFinishRoom = records.finishRoom;
  let archiveAttempts = 0;
  records.finishRoom = (...args) => {
    if (++archiveAttempts === 1) {
      throw new Error('injected_archive_failure');
    }
    return originalFinishRoom(...args);
  };
  try {
    const isolated = await run(10, true);
    assert.ok(archiveAttempts >= 2);
    assert.equal(isolated.status, 'finished');
    assert.equal(isolated.roundHistory.length, 10);
  } finally {
    records.finishRoom = originalFinishRoom;
  }
  let room = await practice.request("rooms/practice", {
    kind: "race",
    mode: "chara-voice",
    count: 10,
    timeLimit: 10,
  });
  assert.equal(room.ranked, false);
  assert.equal(room.players, 2);
  room = await action(practice, room, 'configure', { count: 10 });
  room = await action(practice, room, "start");
  for (let i = 0; i < 10; i++) {
    await ready(practice, room);
    room = await practice.request("room?room=" + room.code);
    assert.equal(room.phase, "playing");
    await practice.media(room.question.audioTokens[0], "&play=1");
    clock = room.startAt + 1_000;
    room = await action(practice, room, "submit", {
      questionId: room.question.questionId,
      roundNonce: room.question.roundNonce,
      answers: [room.question.options[0].id],
    });
  }
  assert.equal(room.status, "finished");
  assert.equal(room.roundHistory.length, 10);
  console.log(
    JSON.stringify({
      ten: ten.roundHistory.length,
      thirty: thirty.roundHistory.length,
      practice: room.roundHistory.length,
      normal429: observed429,
      rankedPractice: room.ranked,
    }),
  );
})().finally(() => {
  battle.close();
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});
