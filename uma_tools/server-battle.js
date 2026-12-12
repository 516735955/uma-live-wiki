const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { pipeline } = require('node:stream');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { createStore, configFrom, assetPath, assetTypes, fail } = require('./battle-store');
const { createGuard, createDeck, randomId } = require('./battle-anti-cheat');
const { createRooms, nickname } = require('./battle-rooms');
const { sliceAudio, sendSlice } = require('./battle-audio-slice');

const bodyLimit = 64 * 1024;
const modelRepresentations = new Map();
const modelInFlight = new Map();
const compressGzip = promisify(zlib.gzip);
const compressBrotli = promisify(zlib.brotliCompress);
const decompressBrotli = promisify(zlib.brotliDecompress);
const runLifetime = 30 * 60_000;
const messages = {
  invalid_config: '比赛设置无效', invalid_filters: '筛选条件无效', pool_unavailable: '当前题库不足',
  rate_limited: '操作过于频繁，请稍后重试',
  invalid_audio_token: '试听已过期', expired_audio_token: '试听已过期',
  audio_unavailable: '音频暂不可用', invalid_audio_track: '音轨不存在', audio_required: '请先播放本题音频',
  answer_too_fast: '答题用时过短，本题不计分', answer_late: '本题答题时间已结束',
  stale_round: '本题已提交或已切换', invalid_answers: '答案格式无效',
  round_still_open: '本题仍可作答', run_not_found: '对局不存在或已过期',
  nickname_unavailable: '该昵称不可用，请换一个。',
  run_not_finished: '请完成当前对局', already_in_room: '请先退出当前房间',
  invalid_room_config: '房间设置无效', room_not_found: '房间不存在或已关闭',
  room_membership_required: '请先加入房间', room_closed_or_full: '房间已满或已关闭',
  players_not_ready: '请等队友准备', not_enough_players: '参赛人数不足',
  host_required: '当前操作仅房主可用',
  player_not_found: '找不到该成员', room_not_waiting: '当前房间无法调整设置',
  invalid_room_capacity: '无法调整到该房间容量', invalid_role: '房间身份无效',
  invalid_ready: '准备状态无效', account_required: '请先登录账号',
  unknown_room_action: '房间操作无效', round_not_running: '当前没有可作答的回合',
  body_too_large: '请求内容不能超过64KB', json_required: '请使用JSON提交',
  invalid_json: '请求内容须为JSON对象', cross_site_request: '请从本站发起请求',
  method_not_allowed: '请求方法不受支持', unknown_endpoint: '接口不存在',
};

function json(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  if (Number(req.headers['content-length']) > bodyLimit) {
    req.resume();
    fail(413, 'body_too_large');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    req.resume();
    fail(415, 'json_required');
  }
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks = [];
    req.on('data', chunk => {
      length += chunk.length;
      if (length > bodyLimit) {
        chunks.length = 0;
        reject(Object.assign(new Error('body_too_large'), { status: 413, code: 'body_too_large' }));
      } else chunks.push(chunk);
    });
    req.once('error', reject);
    req.once('end', () => {
      if (length > bodyLimit) return;
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'invalid_json');
        resolve(data);
      } catch { reject(Object.assign(new Error('invalid_json'), { status: 400, code: 'invalid_json' })); }
    });
  });
}

async function clientContext(req, res, resolveAccount) {
  const address = req.socket.remoteAddress ?? '';
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  const ip = loopback && process.env.NODE_ENV === 'production' ? req.headers['x-uma-battle-ip'] || address : address;
  const secure = req.socket.encrypted || (loopback && req.headers['x-forwarded-proto'] === 'https');
  let cookie = /(?:^|;\s*)uma_battle_guest=([\w-]{24})(?=;|$)/.exec(req.headers.cookie ?? '')?.[1];
  if (!cookie) {
    cookie = randomId();
    res.setHeader('Set-Cookie', 'uma_battle_guest=' + cookie + '; Path=/api/battle; HttpOnly; SameSite=Lax; Max-Age=31536000' +
      (secure ? '; Secure' : ''));
  }
  const guestId = createHash('sha256').update(cookie).digest('base64url').slice(0, 24);
  const account = await resolveAccount?.(req);
  return { key: guestId, guestId, account, accountId: account?.id == null ? null : String(account.id), ip };
}

function identityFor(owner) {
  return { kind: owner.accountId ? 'account' : 'guest', account_id: owner.accountId, guest_id: owner.guestId,
    nickname: owner.account?.nickname || '游客', avatarUrl: owner.account?.avatarUrl ?? '',
    favoriteCharacterId: owner.account?.favoriteCharacterId ?? null };
}
function modelEncoding(header) {
  const preferences = new Map();
  for (const token of String(header || '').toLowerCase().split(',')) {
    const [coding, ...params] = token.trim().split(/\s*;\s*/);
    const q = params.find(param => /^q\s*=/.test(param));
    preferences.set(coding, q ? Number(q.split('=')[1]) : 1);
  }
  const weight = coding => preferences.get(coding) ?? preferences.get('*') ?? 0;
  const br = weight('br'), gzip = weight('gzip');
  if (preferences.get('identity') > Math.max(br, gzip)) return '';
  if (br > 0 && br >= gzip) return 'br';
  return gzip > 0 ? 'gzip' : '';
}

async function compressedModel(asset, encoding) {
  const key = [asset.file, asset.size, asset.mtimeMs, encoding].join(':');
  if (modelRepresentations.has(key)) return modelRepresentations.get(key);
  if (modelInFlight.has(key)) return modelInFlight.get(key);
  const pending = fs.promises.readFile(asset.file).then(async buffer => {
    if (encoding === 'br' && asset.file.endsWith('.stage.glb')) {
      try {
        const sidecar = asset.file + '.br';
        const [sidecarStat, compressed] = await Promise.all([
          fs.promises.stat(sidecar), fs.promises.readFile(sidecar),
        ]);
        if (sidecarStat.isFile() && sidecarStat.size > 0 && sidecarStat.mtimeMs >= asset.mtimeMs) {
          const decoded = await decompressBrotli(compressed, { maxOutputLength: buffer.length });
          if (decoded.equals(buffer)) return compressed;
        }
      } catch (_) { /* stale, missing, or truncated sidecar: recompress below */ }
    }
    return encoding === 'br'
      ? compressBrotli(buffer, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } })
      : compressGzip(buffer, { level: 6 });
  }).then(buffer => ({
    buffer,
    etag: '"' + encoding + '-' + createHash('sha256').update(buffer).digest('hex') + '"',
  }));
  modelInFlight.set(key, pending);
  try {
    const result = await pending;
    modelRepresentations.set(key, result);
    if (modelRepresentations.size > 24) modelRepresentations.delete(modelRepresentations.keys().next().value);
    return result;
  } finally { modelInFlight.delete(key); }
}

function serveAsset(req, res, asset, onFirstByte, options = {}) {
  if (!asset) fail(404, 'audio_unavailable');
  const { file, size, type } = asset;
  const headers = { 'Content-Type': type, 'Cache-Control': options.cacheControl || 'private, no-store', 'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
  const encoding = options.compress && !req.headers.range ? modelEncoding(req.headers['accept-encoding']) : '';
  const etag = options.etag && !encoding && asset.mtimeMs
    ? '"' + asset.size.toString(16) + '-' + Math.round(asset.mtimeMs).toString(16) + '-identity"' : '';
  if (etag) headers.ETag = etag;
  if (options.compress) headers.Vary = 'Accept-Encoding';
  if (etag && req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  let start = 0;
  let end = size - 1;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2] && Number(match[2]) > 0) {
      start = Math.max(0, size - Number(match[2]));
    } else start = size;
    if (start > end) {
      res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + size });
      return res.end();
    }
    headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  }
  if (encoding) {
    headers['Content-Encoding'] = encoding;
    return compressedModel(asset, encoding).then(({ buffer, etag: encodedTag }) => {
      headers.ETag = encodedTag;
      if (req.headers['if-none-match'] === encodedTag) {
        res.writeHead(304, headers);
        return res.end();
      }
      headers['Content-Length'] = buffer.length;
      if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
      res.writeHead(200, headers);
      if (onFirstByte) onFirstByte();
      res.end(buffer);
    }).catch(() => { if (!res.headersSent) json(res, 404, { error: 'audio_unavailable', message: messages.audio_unavailable }); });
  }
  headers['Content-Length'] = end - start + 1;
  if (req.method === 'HEAD') {
    res.writeHead(range ? 206 : 200, headers);
    return res.end();
  }
  const source = fs.createReadStream(file, { start, end });
  res.once('close', () => source.destroy());
  source.once('error', () => {
    if (!res.headersSent && !res.destroyed) json(res, 404, { error: 'audio_unavailable', message: messages.audio_unavailable });
  });
  source.once('open', () => {
    if (res.destroyed) return source.destroy();
    res.writeHead(range ? 206 : 200, headers);
    if (onFirstByte) source.once('data', onFirstByte);
    pipeline(source, res, () => {});
  });
}

function createService(options) {
  const now = options.now ?? Date.now;
  const store = createStore(options.DATA_DIR, options);
  const guard = createGuard({ now, audit: row => store.audit(row) });
  const archive = require('./battle-records');
  const records = archive.records(store, options);
  const rooms = createRooms({ store, guard, now });
  function validateGuest(input, owner) {
    if (owner.accountId || !input.nickname || input.nickname === '游客') return;
    if (!require('./display-name').validName(input.nickname) || options.nameTaken?.(input.nickname)) fail(409, 'nickname_unavailable');
  }
  const runs = new Map();
  const unavailable = new Map();
  const missingKey = (track, full) => (full ? 'full:' : 'clip:') + track;
  function missing(question) {
    return unavailable.get(missingKey(question.picked[0].source.track, question.playToEnd)) > now();
  }

  function draw(run) {
    let question = run.deck();
    if (run.config.mode !== 'song') return question;
    for (let attempt = 0; attempt < 12; attempt++) {
      if (!missing(question)) break;
      question = run.deck();
    }
    return question;
  }

  function next(run, activate = true) {
    if (run.prefetch && run.config.mode === 'song' && missing(run.prefetch.question)) {
      guard.revoke(run.prefetch);
      run.prefetch = null;
    }
    run.round = run.prefetch ? (activate ? guard.activate(run.prefetch) : run.prefetch) :
      guard.issue(draw(run), run.config, run.owner, run.played + 1, !activate);
    const hasNext = !run.practice && (run.lives !== null || run.played + 1 < run.config.count);
    run.prefetch = hasNext ? guard.issue(draw(run), run.config, run.owner, run.played + 2, true) : null;
  }

  function runView(run) {
    return {
      personalBest: run.personalBest, runId: run.id, nickname: run.name, finishedAt: run.finishedAt, config: run.config, played: run.played, correct: run.correct, score: run.score,
      elapsedMs: run.elapsedMs, correctElapsedMs: run.correctElapsedMs,
      livesLeft: run.lives, ranked: run.ranked, practice: run.practice, status: run.done ? 'finished' : 'running',
      question: run.done ? null : run.round.public, lastResult: run.lastResult ?? null,
      stageCandidates: run.done ? [] : run.round.question.stageCandidates,
      nextPrefetch: run.prefetch ? {
        audioTokens: run.prefetch.public.audioTokens, okeToken: run.prefetch.public.okeToken ?? null,
      } : null,
    };
  }

  function complete(run) {
    guard.revoke(run.prefetch);
    run.prefetch = null;
    run.deck = null;
    run.done = true;
    run.finishedAt = now();
    recordScore(run);
  }

  function startSolo(input, owner) {
    if (guard.limited('solo-create:' + owner.ip, 40, 60_000) || runs.size >= 3000) fail(429, 'rate_limited');
    const config = configFrom(input);
    const extra = config.mode === 'song' ? [] : store.umaAnswers();
    const deck = createDeck(store.pool(config), config, extra);
    const practice = config.timeLimit === 0;
    const running = practice ? [] : [...runs.values()].filter(run => !run.practice && !run.done && now() - run.touchedAt <= runLifetime);
    const old = running.find(run => run.owner.key === owner.key);
    if (old) {
      guard.flag(owner, 'parallel_session', {}, old);
    }
    const sameNetwork = new Set(running.filter(run => run.owner.ip === owner.ip).map(run => run.owner.key)).size;
    const eligible = Boolean(owner.accountId) && !practice && !old;
    const ranked = eligible && sameNetwork < 4 && !guard.limited('ranked-start:' + owner.ip, 12, 60_000);
    const run = { id: randomUUID(), owner, config, deck, played: 0, correct: 0, points: 0, score: 0, elapsedMs: 0,
      correctElapsedMs: 0, lives: config.play === 'challenge' ? config.lives : null,
      name: nickname(owner.account?.nickname || input.nickname), practice, ranked, touchedAt: now(),
      readyProtocol: !practice && input.clock === 'ready' };
    if (eligible && !ranked) guard.flag(owner, 'multi_session_rate');
    next(run, !run.readyProtocol);
    runs.set(run.id, run);
    return runView(run);
  }

  function soloRun(input, owner) {
    const run = runs.get(input.runId);
    if (!run || run.owner.key !== owner.key || now() - run.touchedAt > runLifetime) fail(404, 'run_not_found');
    if (!run.recorded && owner.accountId !== run.owner.accountId) { run.ranked = false; run.switched = true; }
    run.touchedAt = now();
    return run;
  }

  function answerSolo(input, owner) {
    const run = soloRun(input, owner);
    if (run.lastAnswer && run.lastAnswer.questionId === input.questionId && run.lastAnswer.roundNonce === input.roundNonce) {
      if (run.done) recordScore(run);
      return { ...runView(run), replayed: true, lastResult: run.lastAnswer.result ?? run.lastResult };
    }
    // Compatibility for clients predating /solo/ready: a dormant prefetched
    // round may be submitted directly. New clients always activate explicitly.
    if (run.round.issuedAt === null) guard.activate(run.round);
    const { id, correct } = run.round.question;
    const result = guard.submit(run.round, input, owner, run, row => {
      if (!run.practice && owner.accountId && run.owner.accountId === owner.accountId && !row.rejection) {
        store.syncProfile(owner.accountId, profile => require('./battle-profile').recordRound(profile, id, { ...row, expected: correct }, run.config));
      }
    });
    if (result.replayed) return { ...runView(run), replayed: true };
    run.played++;
    const limitMs = run.round.answerLimitMs;
    run.elapsedMs += run.practice ? result.elapsedMs : Math.min(limitMs, result.elapsedMs);
    if (result.correct) {
      run.correct++;
      run.correctElapsedMs += result.elapsedMs;
      run.points += 500 + (run.practice ? 0 : Math.round(500 * Math.max(0, 1 - result.elapsedMs / limitMs)));
    } else if (run.lives !== null) run.lives--;
    run.score = run.practice || run.config.play === 'challenge' ? run.points : Math.round(run.points / run.config.count);
    const canReveal = (!result.rejection && (result.answers.length || result.timedOut)) || result.rejection === 'answer_late';
    let revealedDetail;
    let replayTokens;
    if (canReveal) {
      revealedDetail = guard.reveal(run.round, store.detail);
      replayTokens = revealedDetail.replayTokens || (revealedDetail.replayToken ? [revealedDetail.replayToken] : []);
      delete revealedDetail.replayTokens;
      // Keep the established live-reveal voice token for compatibility; the
      // complete replay set lives on the result and is copied into history.
      if (run.config.mode !== 'chara-voice') delete revealedDetail.replayToken;
      (run.replayRounds ??= new Map()).set(id + ':' + run.round.nonce, run.round);
    }
    run.lastResult = { questionId: id, roundNonce: run.round.nonce, ...result,
      ...(run.practice ? { playToEnd: true, startSec: run.round.question.startSec, durationSec: run.round.question.durationSec,
        ...(revealedDetail?.okeToken ? { okeToken: revealedDetail.okeToken } : {}) } : {}),
      ...(result.rejection ? { message: messages[result.rejection] } : {}),
      ...(canReveal ? { expected: correct, detail: revealedDetail, replayTokens } : {}) };
    (run.history ??= []).push({ ...run.lastResult, index: run.played, options: run.round.question.options?.map(({ id, label }) => ({ id, label })) });
    run.lastAnswer = { questionId: input.questionId, roundNonce: input.roundNonce, result: run.lastResult };
    if (run.lives === 0 || (run.lives === null && run.played >= run.config.count)) complete(run);
    else next(run, !run.readyProtocol);
    return runView(run);
  }

  function replaySolo(input, owner) {
    const run = soloRun(input, owner);
    if (guard.limited('replay:' + owner.key, 120, 60_000)) fail(429, 'rate_limited');
    const key = String(input.questionId || '') + ':' + String(input.roundNonce || '');
    const round = run.replayRounds?.get(key);
    if (!round) fail(409, 'stale_round');
    if (input.compareId != null) {
      const detail = guard.reveal(round, store.detail);
      const option = detail.compareOptions?.find(item => item.id === input.compareId);
      if (!option) fail(400, 'invalid_audio_track');
      return { audioTokens: [option.audioToken], ...(round.question.playToEnd ? {
        playToEnd: true, startSec: round.question.startSec, okeToken: detail.okeToken,
      } : {}) };
    }
    return guard.replay(round, input);
  }

  function stateSolo(input, owner) {
    const run = soloRun(input, owner);
    if (run.practice && !run.done && now() - (run.renewedAt ?? run.round.issuedAt) >= 20 * 60_000) {
      if (!guard.refreshMedia(run.round)) guard.renew(run.round, { questionId: run.round.question.id, roundNonce: run.round.nonce, track: 'all' });
      run.renewedAt = now();
    }
    if (!run.done && run.round.issuedAt === null && !guard.refreshMedia(run.round)) {
      guard.revoke(run.round);
      run.round = guard.issue(run.round.question, run.config, run.owner, run.round.nonce, true);
    }
    return { ...runView(run), history: input.pulse ? undefined : run.history || [], serverTime: now() };
  }

  function readySolo(input, owner) {
    const run = soloRun(input, owner);
    if (input.questionId !== run.round.question.id || input.roundNonce !== run.round.nonce) fail(409, 'stale_round');
    if (!run.practice) {
      run.readyProtocol = true;
      guard.ready(run.round, { clock: 'ready' });
    }
    return runView(run);
  }

  function skipSolo(input, owner) {
    const run = soloRun(input, owner);
    if (run.lastSkip && run.lastSkip.questionId === input.questionId && run.lastSkip.roundNonce === input.roundNonce) {
      return runView(run);
    }
    if (input.questionId !== run.round.question.id || input.roundNonce !== run.round.nonce) fail(409, 'stale_round');
    // Skipping is scoped to the current round. A run may recover from a
    // transient media failure on every later round, but repeated retries for
    // one broken round remain bounded.
    if (run.skipRoundNonce !== run.round.nonce) {
      run.skipRoundNonce = run.round.nonce;
      run.mediaSkips = 0;
    }
    run.mediaSkips++;
    if (run.mediaSkips > 3) fail(429, 'rate_limited');
    run.lastSkip = { questionId: input.questionId, roundNonce: input.roundNonce };
    guard.revoke(run.round);
    next(run, !run.readyProtocol);
    return runView(run);
  }

  function finishSolo(input, owner) {
    const run = soloRun(input, owner);
    if (!run.done) {
      if (input.abandon !== true) fail(409, 'run_not_finished');
      guard.revoke(run.round);
      run.ranked = false;
      run.abandoned = true;
      complete(run);
    }
    recordScore(run);
    return resultView(run);
  }

  function recordScore(run) {
    if (!run.practice && run.ranked && !run.recorded) {
      const saved = store.addScore(run.id, run.config, {
        account_id: run.owner.accountId, guest_id: run.owner.guestId, nickname: run.name,
        score: run.score, correct: run.correct, played: run.played, elapsedMs: run.elapsedMs, finishedAt: run.finishedAt,
      });
      run.personalBest = Boolean(saved?.personalBest);
      run.recorded = true;
    }
    archive.finishSolo(store, run);
  }

  function resultView(run) {
    const persisted = run.recorded ? store.scoreForRun(run.id) : null;
    const rankRow = persisted && {
      runId: run.id, nickname: persisted.nickname, score: persisted.score, correct: persisted.correct,
      played: persisted.played, elapsedMs: persisted.elapsedMs, finishedAt: persisted.finishedAt,
    };
    return { ...runView(run), recorded: Boolean(run.recorded), rankRow };
  }

  const get = {
    history: records.history,
    card: (_, owner) => records.mine(owner),
    bootstrap: (input, owner) => ({ ...store.bootstrap({ compact: input.shape === 'compact', deferVoice: input.deferVoice === '1' }), identity: identityFor(owner), roomTypes: ['race'], serverTime: now() }),
    profile: (input, owner) => owner.accountId ?
      { kind: 'account', account_id: owner.accountId, ...store.profile(owner.accountId) } : { kind: 'guest' },
    'solo/state': stateSolo,
    rooms: () => ({ rooms: rooms.list() }),
    room: (input, owner) => rooms.get(input.room, owner),
    leaderboard(input) {
      let filters;
      if (input.filters) {
        try { filters = JSON.parse(input.filters); } catch { fail(400, 'invalid_filters'); }
      }
      const config = configFrom({ ...input, filters,
        timeLimit: input.timeLimit === undefined ? undefined : Number(input.timeLimit),
        count: input.count === undefined ? undefined : Number(input.count),
        lives: input.lives === undefined ? undefined : Number(input.lives),
      });
      const limit = Math.min(100, Math.max(1, parseInt(input.limit, 10) || 20));
      return { rows: records.ranking(store.leaderboard(config, limit)) };
    },
  };
  const timings = new Map();
  const post = {
    timing({ step, ms }) {
      if (!['stage','clip','replay','room','action'].includes(step) || !Number.isInteger(ms) || ms < 1200 || ms > 120000)
        fail(400, 'invalid_config');
      const sample = timings.get(step) || { count:0, max:0, last:-Infinity };
      sample.count++;
      sample.max = Math.max(ms, sample.max);
      if (now() - sample.last > 60000) {
        console.info('[battle-wait]', step, sample.count, sample.max);
        sample.last = now();
        sample.count = sample.max = 0;
      }
      timings.set(step, sample);
      return {ok:true};
    },
    card: records.save,
    'nickname/check': (input, owner) => { validateGuest(input, owner); return { ok: true }; },
    'solo/start': startSolo, 'solo/ready': readySolo, 'solo/answer': answerSolo, 'solo/replay': replaySolo, 'solo/skip': skipSolo, 'solo/finish': finishSolo,
    'rooms/create': rooms.create, 'rooms/practice': (input, owner) => rooms.create({ ...input, capacity: 2 }, owner, true), 'rooms/join': rooms.join, 'rooms/action': rooms.action,
    'profile/sync': (input, owner) => {
      if (!owner.accountId) fail(401, 'account_required');
      if (input.accountId != null && String(input.accountId) !== owner.accountId) fail(409, 'account_required');
      return { kind: 'account', account_id: owner.accountId, ...store.profile(owner.accountId) };
    },
    'stream/token': (input, owner) => input.room ? rooms.renew(input, owner) : guard.renew(soloRun(input, owner).round, input),
  };

  async function handle(req, res, urlPath, params) {
    try {
      const endpoint = urlPath.slice('/api/battle/'.length);
      const audioToken = /^audio\/([\w.-]+)$/.exec(endpoint)?.[1];
      const roomCode = /^rooms\/([a-z0-9]{6})\/action$/i.exec(endpoint)?.[1];
      if (options.release) res.setHeader('X-Uma-Battle-Release', options.release);
      let origin;
      try { if (req.headers.origin) origin = new URL(req.headers.origin); }
      catch { fail(403, 'cross_site_request'); }
      if (req.headers['sec-fetch-site'] === 'cross-site' ||
          (req.headers.origin && origin?.host !== req.headers.host)) fail(403, 'cross_site_request');
      const owner = await clientContext(req, res, options.resolveAccount);
      if (req.method === 'GET') {
        if (endpoint === 'portrait') return serveAsset(req, res, store.portrait(params.get('id')), null, {
          cacheControl:'public, max-age=3600', etag:true,
        });
        if (endpoint === 'model') return serveAsset(req, res, store.model(params.get('id'), params.get('stage') === '1'), null, {
          cacheControl: 'private, max-age=0, stale-while-revalidate=86400', etag: true, compress: true,
        });
        if (endpoint.startsWith('stage/')) return serveAsset(req, res, store.stageAsset(endpoint.slice('stage/'.length)));
        if (endpoint === 'stream' || audioToken) {
          const grant = guard.claim(audioToken ?? params.get('tok'), owner, {
            prefetch: params.get('prefetch') === '1', play: params.get('play') === '1', buffered: params.get('buffered') === '1',
          });
          if (grant.buffered) {
            grant.onFirstByte();
            res.writeHead(204, { 'Cache-Control': 'no-store' });
            return res.end();
          }
          res.setHeader('X-Battle-Start-Sec', grant.startSec);
          const trySlice = grant.playToEnd || req.headers.range ? undefined : input => sliceAudio(input, res, grant);
          const sliced = bytes => sendSlice(res, bytes, grant.startSec, grant.onFirstByte);
          if (grant.source.track) {
            res.once('finish', () => {
              const key = missingKey(grant.source.track, grant.playToEnd);
              if ([404, 410].includes(res.statusCode)) unavailable.set(key, now() + 15 * 60_000);
              else if (res.statusCode < 300) unavailable.delete(key);
            });
            return await options.handleAudioProxy(req, res, new URLSearchParams({ track: grant.source.track }),
              { privateStream: true, playToEnd: grant.playToEnd, durationSec: grant.durationSec,
                onFirstByte: grant.onFirstByte, trySlice, sliced });
          }
          const asset = assetPath(store.assetsDir, grant.source.file);
          const bytes = asset && await trySlice?.({ file: asset.file });
          if (res.destroyed) return;
          return bytes ? sliced(bytes) : serveAsset(req, res, asset, grant.onFirstByte);
        }
        if (endpoint === 'room/stream' || endpoint === 'rooms/stream') {
          return rooms.subscribe(params.get('room'), owner, params.get('clientId'), res);
        }
        if (endpoint === 'voice-summary') {
          await store.prepareVoice();
          return json(res, 200, store.summarizePool('chara-voice'));
        }
        if (endpoint === 'bootstrap' && params.get('deferVoice') !== '1') await store.prepareVoice();
        if (Object.hasOwn(get, endpoint)) return json(res, 200, get[endpoint](Object.fromEntries(params), owner));
      }
      const postEndpoint = roomCode ? 'rooms/action' : endpoint;
      if (req.method === 'POST' && Object.hasOwn(post, postEndpoint)) {
        const input = await readBody(req);
        if (roomCode) input.room = roomCode;
        if (['rooms/create','rooms/join','rooms/practice','solo/start'].includes(postEndpoint)) validateGuest(input, owner);
        if ((endpoint === 'solo/start' && input.mode === 'chara-voice') ||
            (postEndpoint === 'rooms/action' && input.action === 'start' && rooms.get(input.room, owner).config.mode === 'chara-voice')) {
          await store.prepareVoice();
        }
        if (!res.destroyed) {
          const result = post[postEndpoint](input, owner);
          if (options.release && ['rooms/create', 'rooms/practice', 'rooms/join'].includes(endpoint)) {
            const release = options.release;
            if (/^[a-f0-9]{40}$/.test(release)) res.appendHeader('Set-Cookie',
              'uma_battle_room_release=' + release + '; Path=/api/battle; HttpOnly; SameSite=Lax; Max-Age=7200');
          }
          return json(res, 200, result);
        }
        return;
      }
      const methods = Object.hasOwn(post, postEndpoint) ? 'POST' :
        audioToken || Object.hasOwn(get, endpoint) || ['model', 'portrait', 'stream', 'rooms/stream', 'room/stream'].includes(endpoint) ? 'GET' : null;
      if (methods) return json(res, 405, { error: 'method_not_allowed', message: messages.method_not_allowed }, { Allow: methods });
      fail(404, 'unknown_endpoint');
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) return res.destroy();
      if (!error.status) {
        console.error('[battle] request failed', error.code ?? error.name);
        return json(res, 503, { error: 'service_unavailable', message: '托雷纳听音挑战暂不可用' });
      }
      if (error.status === 413) res.setHeader('Connection', 'close');
      return json(res, error.status, { error: error.code, message: messages[error.code] ?? '服务暂不可用' });
    }
  }

  let ticks = 0;
  const timer = setInterval(() => {
    rooms.tick(++ticks % 60 === 0);
    if (ticks % 60 !== 0) return;
    guard.sweep();
    for (const [id, run] of runs) {
      if (now() - run.touchedAt <= runLifetime) continue;
      guard.revoke(run.round);
      guard.revoke(run.prefetch);
      runs.delete(id);
    }
  }, 250);
  timer.unref();
  return {
    handle,
    // Data needed by the battle document before the full bootstrap arrives.
    // It is deliberately limited to the first usable model per character and
    // the current user's favorite; the application layer marks the document
    // private so this never enters a shared cache.
    async initialPageData(req) {
      const account = await options.resolveAccount?.(req);
      return store.initialCompanion(account?.favoriteCharacterId);
    },
    staticAsset(req, res, urlPath) {
      try {
        const asset = options.devAssets && assetPath(store.assetsDir, urlPath.slice('/assets/battle/'.length), assetTypes);
        if (!asset) return json(res, 404, { error: 'asset_not_found', message: '资源不存在' });
        return serveAsset(req, res, asset);
      } catch (error) {
        if (!res.headersSent) json(res, error.status ?? 503, { error: 'asset_unavailable', message: '资源暂不可用' });
        else res.destroy();
      }
    },
    close() { clearInterval(timer); rooms.close(); store.close(); },
  };
}

module.exports = { createService };
