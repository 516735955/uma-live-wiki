const fs = require('node:fs');
const { randomUUID, createHash } = require('node:crypto');
const { pipeline } = require('node:stream');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const { createStore, configFrom, assetPath, assetTypes, fail } = require('../battle/server/battle-store.js');
const { createGuard, createDeck, randomId, scoringElapsed } = require('../battle/server/battle-anti-cheat.js');
const { createRooms, nickname } = require('../battle/server/battle-rooms.js');
const { listeningScore, publicAbility } = require('../web/frontend/battle/rating-and-achievements.js');
const { sliceAudio, sendSlice } = require('../battle/server/battle-audio-slice.js');

const bodyLimit = 64 * 1024;
const modelRepresentations = new Map();
const modelInFlight = new Map();
const modelCacheLimit = 48 * 1024 * 1024;
let cachedBytes = 0;
const compressGzip = promisify(zlib.gzip);
const compressBrotli = promisify(zlib.brotliCompress);
const decompressBrotli = promisify(zlib.brotliDecompress);
const runLifetime = 30 * 60_000;
const recoveryLifetime = 24 * 60 * 60_000;
const messages = {
  image_not_ready: '题图尚未准备好，请稍后重试', image_unavailable: '题图暂不可用，请重试',
  image_required: '请先加载本题图片', media_unavailable: '回看资源暂不可用',
  invalid_character: '请选择有效角色', part_locked: '该部位尚未点亮', pool_too_small: '当前题库不足',
  media_not_ready: '音频尚未准备好，请稍后重试',
  storage_busy: '战绩保存繁忙，请稍后重试', sqlite_unavailable: '战绩存储暂不可用',
  invalid_config: '比赛设置无效', invalid_filters: '筛选条件无效', pool_unavailable: '当前题库不足',
  rate_limited: '操作过于频繁，请稍后重试',
  invalid_audio_token: '试听已过期', expired_audio_token: '试听已过期',
  audio_unavailable: '音频暂不可用', invalid_audio_track: '音轨不存在', audio_required: '请先播放本题音频',
  answer_too_fast: '答题用时过短，本题不计分', answer_late: '本题答题时间已结束',
  stale_round: '本题已提交或已切换', invalid_answers: '答案格式无效',
  round_still_open: '本题仍可作答', run_not_found: '对局不存在或已过期',
  nickname_unavailable: '该昵称不可用，请换一个。',
  run_not_finished: '请完成当前对局', already_in_room: '请先退出当前房间',
  solo_recovery_required: '还有未完成的对局，请先选择继续或放弃',
  solo_progress_changed: '这局的进度已更新，请重新确认',
  solo_transferred: '这局已在另一台设备上继续，请在那台设备上完成。',
  solo_discarded_elsewhere: '这局已在另一台设备上放弃，已完成的成绩不受影响。',
  solo_discarded: '这局已在其他页面放弃，已完成的成绩不受影响。',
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

async function compressedModel(asset, encoding, key) {
  if (modelRepresentations.has(key)) return modelRepresentations.get(key);
  if (modelInFlight.has(key)) return modelInFlight.get(key);
  const pending = fs.promises.readFile(asset.file).then(async buffer => {
    if (encoding === 'br' && asset.file.endsWith('.stage.glb')) {
      try {
        const sidecar = asset.file + '.br';
        const sidecarStat = await fs.promises.stat(sidecar);
        if (sidecarStat.isFile() && sidecarStat.size > 0 && sidecarStat.size <= buffer.length &&
            sidecarStat.mtimeMs >= asset.mtimeMs) {
          const compressed = await fs.promises.readFile(sidecar);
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
    cachedBytes += result.buffer.length;
    while (modelRepresentations.size > 24 || cachedBytes > modelCacheLimit) {
      const oldest = modelRepresentations.keys().next().value;
      cachedBytes -= modelRepresentations.get(oldest).buffer.length;
      modelRepresentations.delete(oldest);
    }
    return result;
  } finally { modelInFlight.delete(key); }
}

function matchesTag(header, tag) {
  return header && header.split(',').some(value => {
    const token = value.trim();
    return token === '*' || token.replace(/^W\//, '') === tag;
  });
}

function serveAsset(req, res, asset, onFirstByte, options = {}) {
  const unavailable = options.unavailable || 'audio_unavailable';
  if (!asset) fail(404, unavailable);
  const { file, size, type } = asset;
  const headers = { 'Content-Type': type, 'Cache-Control': options.cacheControl || 'private, no-store', 'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' };
  let encoding = options.compress && !req.headers.range ? modelEncoding(req.headers['accept-encoding']) : '';
  const key = [asset.file, asset.revision, encoding].join(':');
  // Stream large or excess cold misses directly instead of retaining one buffer per player.
  if (encoding && !modelRepresentations.has(key) && !modelInFlight.has(key) &&
      (asset.size > 16 * 1024 * 1024 || modelInFlight.size >= 4)) encoding = '';
  const etag = options.etag && !encoding ? '"' + asset.revision + '-identity"' : '';
  if (etag) headers.ETag = etag;
  if (options.compress) headers.Vary = 'Accept-Encoding';
  if (etag && matchesTag(req.headers['if-none-match'], etag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  let start = 0;
  let end = size - 1;
  const range = !req.headers['if-range'] || req.headers['if-range'] === etag ? req.headers.range : null;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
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
    return compressedModel(asset, encoding, key).then(({ buffer, etag: encodedTag }) => {
      if (res.destroyed) return;
      headers.ETag = encodedTag;
      if (matchesTag(req.headers['if-none-match'], encodedTag)) {
        res.writeHead(304, headers);
        return res.end();
      }
      headers['Content-Length'] = buffer.length;
      if (req.method === 'HEAD') { res.writeHead(200, headers); return res.end(); }
      res.writeHead(200, headers);
      if (onFirstByte) onFirstByte();
      res.end(buffer);
    }).catch(() => { if (!res.headersSent) json(res, 404, { error: unavailable, message: messages[unavailable] }); });
  }
  headers['Content-Length'] = end - start + 1;
  if (req.method === 'HEAD') {
    res.writeHead(range ? 206 : 200, headers);
    return res.end();
  }
  const source = fs.createReadStream(file, { start, end });
  res.once('close', () => source.destroy());
  source.once('error', () => {
    if (res.destroyed) return;
    if (res.headersSent) res.destroy();
    else json(res, 404, { error: unavailable, message: messages[unavailable] });
  });
  source.once('end', () => {
    if (source.bytesRead !== end - start + 1 && !res.destroyed) res.destroy();
  });
  source.once('open', () => {
    if (res.destroyed) return source.destroy();
    res.writeHead(range ? 206 : 200, headers);
    if (onFirstByte) source.once('data', onFirstByte);
    pipeline(source, res, () => {});
  });
}

function createServiceInstance(options) {
  const now = options.now ?? Date.now;
  const store = createStore(options.DATA_DIR, options);
  let club, identifyProvider;
  const guard = createGuard({ now, audit: row => store.audit(row) });
  function provider() {
    identifyProvider ??= require('../battle/server/identify-provider').createProvider({
      ...options, store, options, now, guard, json, readBody, serveAsset,
    });
    return identifyProvider;
  }
  const archive = require('../battle/server/battle-records.js');
  const records = archive.records(store, options);
  const rooms = createRooms({ store, guard, now, identifyProvider: provider, identify: Boolean(options.identify) });
  function validateGuest(input, owner) {
    if (owner.accountId || !input.nickname || input.nickname === '游客') return;
    if (!require('../shared/display-name.js').validName(input.nickname) || options.nameTaken?.(input.nickname)) fail(409, 'nickname_unavailable');
  }
  const runs = new Map();
  const byPlayer = new Map(), byNetwork = new Map();
  const discarded = new Map();
  function playerKey(owner) {
    return owner.accountId ? 'account:' + owner.accountId : 'guest:' + owner.key;
  }
  function trackRun(run, active) {
    for (const [index, key] of [[byPlayer, playerKey(run.owner)], [byNetwork, run.owner.ip]]) {
      if (run.practice && index === byNetwork) continue;
      if (active) {
        if (!index.has(key)) index.set(key, new Set());
        index.get(key).add(run);
      } else {
        const group = index.get(key);
        if (group?.delete(run) && !group.size) index.delete(key);
      }
    }
  }
  function dropRun(run) {
    trackRun(run, false);
    guard.revoke(run.round);
    guard.revoke(run.prefetch);
    for (const round of run.replayRounds?.values() || []) guard.revoke(round);
    runs.delete(run.id);
  }

  function discardRun(run, owner) {
    if (discarded.size >= 3000) discarded.delete(discarded.keys().next().value);
    discarded.set(run.id, { key: run.owner.key, accountId: run.owner.accountId,
      at: now(), otherDevice: run.owner.key !== owner.key });
    dropRun(run);
  }

  function expired(run) {
    return now() - run.touchedAt >= (run.played && !run.done ? recoveryLifetime : runLifetime);
  }

  function pauseKey(owner, practice) {
    return (practice ? 'practice:' : '') + playerKey(owner);
  }

  function paused(owner, runId, timedOnly = false) {
    const at = now();
    const summary = store.pausedSolo(pauseKey(owner, false), at, runId) ||
      (!timedOnly && store.pausedSolo(pauseKey(owner, true), at, runId));
    if (!summary) return null;
    const { device, ...view } = summary;
    return { ...view, otherDevice: device !== owner.key };
  }

  // Only idle games go to disk. Do not store account sessions, network addresses or live grants.
  function park(run) {
    const { owner, round, prefetch, deck, replayRounds, ...progress } = run;
    const key = pauseKey(owner, run.practice);
    const payload = {
      progress, deck: deck.snapshot(), question: round.question, prefetch: prefetch?.question,
      maxExposedStep: round.maxExposedStep,
      device: owner.key, issuedAt: round.issuedAt, anchors: [...round.anchors], renewals: round.renewals,
      replays: [...(replayRounds || [])].map(([id, r]) => [id, r.question, r.nonce]),
    };
    store.pauseSolo(key, run.touchedAt + recoveryLifetime, { ...summaryFor(run, owner), device: owner.key }, payload);
    dropRun(run);
  }

  async function loadPaused(owner, runId) {
    if (!runId || runs.has(runId)) return;
    const view = paused(owner, runId);
    if (!view) return;
    if (view.config.mode === 'chara-voice') await store.prepareVoice();
    if (runs.has(runId)) return;
    if (runs.size >= 3000) reapRuns(true);
    if (runs.size >= 3000) fail(429, 'rate_limited');
    const key = pauseKey(owner, view.practice);
    const saved = store.takePausedSolo(key, now(), runId);
    if (!saved) return;
    const run = { ...saved.progress };
    try {
      const config = run.config;
      if (options.identify) for (const row of run.history || []) provider().remember(row.detail);
      run.owner = { ...owner, key: saved.device, guestId: saved.device };
      run.deck = /^identify-[a-z0-9_-]+$/i.test(config.mode)
        ? provider().deck(config, saved.deck)
        : createDeck(store.pool(config), config, config.mode === 'song' ? [] : store.umaAnswers(), saved.deck);
      // Older saved history questions exposed their entire clue list on issue.
      const exposed = saved.maxExposedStep ?? (saved.question.clue?.clues?.length || 1) - 1;
      run.round = guard.issue(saved.question, config, run.owner, run.played + 1, true, exposed);
      if (saved.issuedAt != null) guard.activate(run.round, saved.issuedAt);
      run.round.anchors = new Map(saved.anchors);
      run.round.renewals = saved.renewals;
      run.prefetch = saved.prefetch ? guard.issue(saved.prefetch, config, run.owner, run.played + 2, true) : null;
      run.replayRounds = new Map(saved.replays.map(([id, question, nonce]) => [id,
        { question, nonce, config, owner: run.owner, consumed: true, capabilities: new Map() }]));
      runs.set(run.id, run);
      trackRun(run, true);
    } catch (error) {
      guard.revoke(run.round);
      guard.revoke(run.prefetch);
      store.pauseSolo(key, saved.progress.touchedAt + recoveryLifetime, { ...view, device: saved.device }, saved);
      throw error;
    }
  }

  function reapRuns(underPressure = false) {
    const cutoff = now() - runLifetime;
    let budget = 32;
    for (const [id, notice] of discarded) if (notice.at < cutoff) discarded.delete(id);
    for (const run of runs.values()) {
      if (expired(run) || (underPressure && (run.abandoned || run.dismissed))) dropRun(run);
      else if (budget && run.touchedAt <= cutoff && run.played && !run.done && !run.switched) {
        budget--;
        park(run);
      }
    }
  }

  function canRecover(run, owner) {
    return run && run.played > 0 && run.owner.accountId === owner.accountId &&
      (run.owner.key === owner.key || (owner.accountId && !run.done)) &&
      !run.switched && !run.abandoned && !run.dismissed && !expired(run);
  }

  function unfinishedSolo(owner, timedOnly = false) {
    let practice;
    for (const run of byPlayer.get(playerKey(owner)) || []) {
      if (!canRecover(run, owner)) continue;
      if (!run.practice) return run;
      if (!timedOnly && (!practice || practice.touchedAt < run.touchedAt)) practice = run;
    }
    return practice;
  }

  // Discovery never activates a round, extends its lifetime or exposes audio grants.
  function recoveryView(owner, runId) {
    const saved = runs.get(runId);
    if (canRecover(saved, owner)) return summaryFor(saved, owner);
    const exact = runId && paused(owner, runId);
    if (exact) return exact;
    const run = unfinishedSolo(owner);
    if (!run) return paused(owner);
    if (run.practice) return paused(owner, undefined, true) || summaryFor(run, owner);
    return summaryFor(run, owner);
  }

  function summaryFor(run, owner) {
    return {
      runId: run.id, config: run.config, played: run.played, correct: run.correct, score: run.score,
      otherDevice: run.owner.key !== owner.key, handoffs: run.handoffs ?? 0,
      practice: run.practice, status: run.done ? 'finished' : 'running', hasResult: Boolean(run.lastResult),
      question: run.done ? null : {
        questionId: run.round.question.id, roundNonce: run.round.nonce, issuedAt: run.round.issuedAt,
      },
    };
  }

  // Refresh only unopened media. Keep the selected recording, window and nonce.
  function refreshPending(round) {
    if (!round || round.issuedAt !== null || guard.refreshMedia(round)) return round;
    guard.revoke(round);
    return guard.issue(round.question, round.config, round.owner, round.nonce, true);
  }

  function next(run) {
    run.mediaSkips = 0;
    run.round = refreshPending(run.prefetch) ?? guard.issue(run.deck(), run.config, run.owner, run.played + 1, !run.practice);
    const hasNext = !run.practice && (run.lives !== null || run.played + 1 < run.config.count);
    run.prefetch = hasNext ? guard.issue(run.deck([run.round.question.work].filter(Boolean)), run.config, run.owner, run.played + 2, true) : null;
  }

  function runView(run) {
    if (!run.done && run.config.mode === 'identify-history') guard.exposeClue(run.round);
    return {
      firstResult: run.firstResult, awards: run.awards, improvedRating: run.improvedRating,
      reason: run.ranked ? null : run.practice ? '练习模式' : !run.owner.accountId ? '游客对局' :
        run.reason || (run.switched ? '账号已切换' : '本局作答异常'),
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
    trackRun(run, false);
    guard.revoke(run.prefetch);
    run.prefetch = null;
    run.deck = null;
    run.done = true;
    run.finishedAt = now();
    recordScore(run);
  }

  function startSolo(input, owner) {
    if (runs.size >= 3000) reapRuns(true);
    if (guard.limited('solo-create:' + owner.ip, 40, 60_000) || runs.size >= 3000) fail(429, 'rate_limited');
    const config = configFrom(input);
    if (config.play === 'race' && config.mode !== 'chara-solo') fail(400, 'invalid_config');
    if (config.count === 50 && config.play !== 'challenge') fail(400, 'invalid_config');
    const practice = config.timeLimit === 0;
    if (!practice && (unfinishedSolo(owner, true) || paused(owner, undefined, true))) {
      guard.flag(owner, 'parallel_session');
      fail(409, 'solo_recovery_required');
    }
    const identifyMode = /^identify-[a-z0-9_-]+$/i.test(config.mode);
    if (Boolean(options.identify) !== identifyMode) fail(400, 'invalid_config');
    const deck = identifyMode ? provider().deck(config) : createDeck(
      store.pool(config), config, config.mode === 'song' ? [] : store.umaAnswers());
    // Leave the first page intact until the replacement can actually start.
    if (!practice) for (const empty of byPlayer.get(playerKey(owner)) || []) {
      if (!empty.played && !empty.practice && empty.owner.accountId === owner.accountId) discardRun(empty, owner);
    }
    const cutoff = now() - runLifetime;
    const eligible = Boolean(owner.accountId) && !practice;
    const network = new Set();
    if (eligible) for (const other of byNetwork.get(owner.ip) || []) {
      if (other.touchedAt >= cutoff) network.add(other.owner.key);
      if (network.size === 4) break;
    }
    const ranked = eligible && network.size < 4 && !guard.limited('ranked-start:' + owner.ip, 12, 60_000);
    const run = { id: randomUUID(), owner, config, deck, played: 0, correct: 0, points: 0, score: 0, elapsedMs: 0,
      correctElapsedMs: 0, lives: config.play === 'challenge' ? config.lives : null,
      name: nickname(owner.account?.nickname || input.nickname), practice, ranked, touchedAt: now() };
    if (eligible && !ranked) run.reason = '开局过于频繁';
    if (eligible && !ranked) guard.flag(owner, 'multi_session_rate');
    if (owner.accountId && !practice) run.beforeAwards = archive.honors(store.profile(owner.accountId), options.identify);
    next(run);
    runs.set(run.id, run);
    trackRun(run, true);
    return runView(run);
  }

  function soloRun(input, owner, live = false, inspect = false) {
    const run = runs.get(input.runId);
    if (!run) {
      const notice = discarded.get(input.runId);
      if (notice?.key === owner.key && notice.accountId === owner.accountId && now() - notice.at <= runLifetime)
        fail(notice.otherDevice ? 410 : 404, notice.otherDevice ? 'solo_discarded_elsewhere' : 'solo_discarded');
    }
    if (run && run.owner.key !== owner.key && owner.accountId && run.owner.accountId === owner.accountId &&
        run.handoffs && !expired(run)) fail(409, 'solo_transferred');
    if (!run || run.owner.key !== owner.key || expired(run)) fail(404, 'run_not_found');
    if (inspect) return run;
    if (live && run.done) fail(409, 'stale_round');
    if (!run.recorded && owner.accountId !== run.owner.accountId) { run.ranked = false; run.switched = true; }
    run.touchedAt = now();
    return run;
  }

  function answerSolo(input, owner, timing) {
    const run = soloRun(input, owner);
    if (run.lastAnswer && run.lastAnswer.questionId === input.questionId && run.lastAnswer.roundNonce === input.roundNonce) {
      if (run.done) recordScore(run);
      return { ...runView(run), replayed: true, lastResult: run.lastAnswer.result ?? run.lastResult };
    }
    if (run.done) fail(409, 'stale_round');
    // A delayed answer from an older tab must not invalidate an accepted round.
    if (Number.isInteger(input.roundNonce) && input.roundNonce <= run.played &&
        run.history?.[input.roundNonce - 1]?.questionId === input.questionId) fail(409, 'stale_round');
    if (run.round.issuedAt === null || run.round.issuedAt > now()) fail(409, 'round_not_running');
    const { id, correct } = run.round.question;
    if (options.identify && run.config.answerMode === 'blind' &&
        (!Array.isArray(input.answers) || !input.answers.every(id => provider().validAnswer(run.round.question, id))))
      fail(400, 'invalid_answers');
    const result = guard.submit(run.round, input, owner, run, row => {
      if (!run.practice && !run.switched && owner.accountId && run.owner.accountId === owner.accountId && !row.rejection) {
        const started = performance.now();
        store.syncProfile(owner.accountId, profile => require('../battle/server/battle-profile.js').recordRound(profile, id, { ...row, expected: correct }, run.config));
        if (timing) timing.profile = performance.now() - started;
      }
    });
    if (result.replayed) return { ...runView(run), replayed: true };
    run.previousWork = run.round.question.work;
    run.played++;
    const limitMs = run.round.answerLimitMs;
    run.elapsedMs += run.practice ? result.elapsedMs : Math.min(limitMs, result.elapsedMs);
    if (result.correct) {
      run.correct++;
      if (run.config.mode === 'identify-history') {
        run.scoringMs = (run.scoringMs ?? run.correctElapsedMs) + scoringElapsed(run.config, result.elapsedMs);
      }
      run.correctElapsedMs += result.elapsedMs;
      run.streak = (run.streak || 0) + 1;
      run.longest = Math.max(run.longest || 0, run.streak);
    } else {
      run.streak = 0;
      if (run.lives !== null) run.lives--;
    }
    run.score = run.practice ? run.correct * 500 : listeningScore(run.correct, run.scoringMs ?? run.correctElapsedMs, run.longest, limitMs);
    // A timing rejection affects scoring, but the listened round is already closed.
    const canReveal = !result.rejection || result.rejection === 'answer_late' || result.rejection === 'answer_too_fast';
    let revealedDetail;
    let replayTokens;
    if (canReveal) {
      const revealDetail = /^identify-[a-z0-9_-]+$/i.test(run.config.mode)
        ? (mode, question) => provider().detail(mode, question, result.answers)
        : store.detail;
      revealedDetail = guard.reveal(run.round, revealDetail);
      replayTokens = revealedDetail.replayTokens || (revealedDetail.replayToken ? [revealedDetail.replayToken] : []);
      delete revealedDetail.replayTokens;
      if (/^identify-[a-z0-9_-]+$/i.test(run.config.mode)) run.round.question.archivedDetail = revealedDetail;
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
    if (!run.practice && !run.switched && owner.accountId) (run.clips ??= []).push(archive.clipFor(run.round.question, run.config.mode));
    (run.history ??= []).push({ ...run.lastResult, index: run.played, options: run.round.question.options?.map(({ id, label }) => ({ id, label })) });
    run.lastQuestion = run.round.public;
    run.lastAnswer = { questionId: input.questionId, roundNonce: input.roundNonce, result: run.lastResult };
    if (run.lives === 0 || (run.lives === null && run.played >= run.config.count)) complete(run);
    else next(run);
    return runView(run);
  }

  function replaySolo(input, owner) {
    const run = soloRun(input, owner);
    if (guard.limited('replay:' + owner.key, 120, 60_000)) fail(429, 'rate_limited');
    const key = String(input.questionId || '') + ':' + String(input.roundNonce || '');
    const round = run.replayRounds?.get(key);
    if (!round) fail(409, 'stale_round');
    if (input.compareId != null) return store.compare(round, input.compareId, guard);
    return guard.replay(round, input);
  }

  function stateSolo(input, owner) {
    if (input.recover === '1') {
      const event = discarded.get(input.runId);
      const notice = event?.otherDevice && event.key === owner.key && event.accountId === owner.accountId &&
        now() - event.at <= runLifetime ? messages.solo_discarded_elsewhere : undefined;
      return { recovery: recoveryView(owner, input.runId), notice };
    }
    if (input.check === '1') {
      if (!runs.has(input.runId) && input.runId) {
        const view = paused(owner, input.runId);
        if (view?.otherDevice) fail(409, 'solo_transferred');
        if (view) return { status: 'running' };
      }
      const run = soloRun(input, owner, false, true);
      if (run.owner.accountId !== owner.accountId) fail(404, 'run_not_found');
      return { status: run.done ? 'finished' : 'running' };
    }
    if (input.resume === '1' && !canRecover(runs.get(input.runId), owner)) fail(404, 'run_not_found');
    const run = soloRun(input, owner, false, input.pulse === '1');
    if (run.practice && !run.done && now() - (run.renewedAt ?? run.round.issuedAt) >= 20 * 60_000) {
      if (!guard.refreshMedia(run.round)) guard.renew(run.round, { questionId: run.round.question.id, roundNonce: run.round.nonce, track: 'all' });
      run.renewedAt = now();
    }
    if (!run.done) {
      run.round = refreshPending(run.round);
      run.prefetch = refreshPending(run.prefetch);
    }
    return { ...runView(run), history: input.pulse === '1' ? undefined : run.history || [],
      lastQuestion: input.pulse === '1' ? undefined : run.lastQuestion, serverTime: now() };
  }

  function readySolo(input, owner) {
    const run = soloRun(input, owner, true);
    if (input.questionId !== run.round.question.id || input.roundNonce !== run.round.nonce) fail(409, 'stale_round');
    // Leave time for the ready acknowledgement and Web Audio scheduling.
    if (!run.practice && run.round.issuedAt === null) guard.activatePrepared(run.round, now() + 250);
    return { ...runView(run), serverTime: now() };
  }

  function skipSolo(input, owner) {
    const run = soloRun(input, owner, true);
    if (run.lastSkip && run.lastSkip.questionId === input.questionId && run.lastSkip.roundNonce === input.roundNonce) {
      return runView(run);
    }
    if (input.questionId !== run.round.question.id || input.roundNonce !== run.round.nonce) fail(409, 'stale_round');
    if (!run.practice && run.round.issuedAt !== null) fail(409, 'round_not_running');
    // A replacement belongs to the same round. Keep the next round's prefetch intact.
    if (run.mediaSkips >= 3) fail(429, 'rate_limited');
    const replacement = guard.issue(run.deck([run.previousWork,run.prefetch?.question.work].filter(Boolean)), run.config, run.owner, run.round.nonce, !run.practice);
    run.mediaSkips++;
    run.lastSkip = { questionId: input.questionId, roundNonce: input.roundNonce };
    guard.revoke(run.round);
    run.round = replacement;
    return runView(run);
  }

  function confirmedProgress(input, owner) {
    const run = runs.get(input.runId);
    if (!canRecover(run, owner)) fail(404, 'run_not_found');
    if (run.done || input.played !== run.played || input.questionId !== run.round.question.id ||
        input.roundNonce !== run.round.nonce || input.issuedAt !== run.round.issuedAt ||
        (input.handoffs ?? 0) !== (run.handoffs ?? 0)) fail(409, 'solo_progress_changed');
    return run;
  }

  function transferSolo(input, owner) {
    if (input.takeOver !== true || !owner.accountId) fail(400, 'invalid_config');
    const run = confirmedProgress(input, owner);
    if (run.owner.key !== owner.key) {
      trackRun(run, false);
      // Issued media grants share this owner. Move them without restarting the clock or redrawing the deck.
      Object.assign(run.owner, owner);
      run.handoffs = (run.handoffs ?? 0) + 1;
      trackRun(run, true);
    }
    return stateSolo({ runId: run.id }, owner);
  }

  function finishSolo(input, owner) {
    if (input.discard === true && input.abandon === true) {
      const run = confirmedProgress(input, owner);
      // Keep only a bounded notification for the previous page, never the abandoned game.
      discardRun(run, owner);
      return { discarded: true };
    }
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
      if (run.owner.accountId && !Object.keys(run.config.filters||{}).length)
        run.careerBefore = publicAbility(store.ability(run.owner.accountId));
      const saved = store.addScore(run.id, run.config, {
        scoring:2, correctElapsedMs:run.correctElapsedMs, account_id: run.owner.accountId, guest_id: run.owner.guestId, nickname: run.name,
        score: run.score, correct: run.correct, played: run.played, elapsedMs: run.elapsedMs, finishedAt: run.finishedAt,
      });
      run.personalBest = Boolean(saved?.personalBest);
      run.firstResult = Boolean(saved?.firstResult);
      run.recorded = true;
    }
    archive.finishSolo(store, run);
    if (run.archived && run.careerBefore!==undefined && !run.careerChange) {
      run.careerChange={before:run.careerBefore,after:publicAbility(store.ability(run.owner.accountId))};
    }
  }

  function resultView(run) {
    const persisted = run.recorded ? store.scoreForRun(run.id) : null;
    const rankRow = persisted && {
      runId: run.id, nickname: persisted.nickname, score: persisted.score, correct: persisted.correct,
      played: persisted.played, elapsedMs: persisted.elapsedMs, finishedAt: persisted.finishedAt,
    };
    return { ...runView(run), careerChange:run.careerChange, recorded: Boolean(run.recorded), rankRow };
  }

  let compactCatalog;
  let roomDirectory;
  function collectionFor(owner) {
    if (!options.identify) return {};
    const discoveries = owner.accountId ? store.discoveries(owner.accountId) : {};
    return { discoveries, collection:Object.keys(discoveries) };
  }

  async function clueView(input, owner) {
    if (guard.limited('clue:' + owner.key, 360, 60000)) fail(429, 'rate_limited');
    input.roundNonce = Number(input.roundNonce);
    if (input.room) return { ...rooms.clue(input, owner), serverTime:now() };
    await loadPaused(owner, input.runId);
    const run = soloRun(input, owner, true);
    const { round } = run;
    if (run.owner.accountId !== owner.accountId || input.questionId !== round.question.id ||
        input.roundNonce !== round.nonce) fail(409, 'stale_round');
    const step = Number(input.step ?? (input.next === '1' ? round.maxExposedStep + 1 : 0));
    if (!Number.isInteger(step) || step < 0) fail(400, 'invalid_config');
    const clue = guard.exposeClue(round, step);
    return { questionId:round.question.id, roundNonce:round.nonce, clue,
      maxExposedStep:round.maxExposedStep, serverTime:now() };
  }
  function sendRooms(res, owner) {
    const items = rooms.list();
    if (roomDirectory?.items !== items) {
      roomDirectory = { items, prefix: Buffer.from('{"rooms":' + JSON.stringify(items) + ',"recovery":') };
    }
    const tail = Buffer.from(JSON.stringify(rooms.recovery(owner)) + '}');
    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
      'Content-Length':roomDirectory.prefix.length + tail.length });
    res.write(roomDirectory.prefix);
    res.end(tail);
  }
  function sendLobby(res, owner) {
    const data=store.bootstrap({compact:true,deferVoice:true});
    if (compactCatalog?.data!==data) {
      // Reuse the large JSON prefix, never cookies, account data or clocks.
      const payload = options.identify ? { ...data, pools:provider().pools() } : data;
      compactCatalog={data,prefix:Buffer.from(JSON.stringify(payload).slice(0,-1)+',')};
    }
    const tail=Buffer.from(JSON.stringify({identity:identityFor(owner),roomTypes:['race'],serverTime:now(),
      soloRecovery:recoveryView(owner), ...collectionFor(owner)}).slice(1));
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'Content-Length':compactCatalog.prefix.length+tail.length});
    res.write(compactCatalog.prefix);
    res.end(tail);
  }
  const get = {
    history: records.history,
    credits: records.credits,
    card: (_, owner) => records.mine(owner),
    bootstrap: (input, owner) => ({ ...store.bootstrap({ compact: input.shape === 'compact', deferVoice: input.deferVoice === '1' }), identity: identityFor(owner), roomTypes: ['race'], serverTime: now(), soloRecovery: recoveryView(owner) }),
    profile: (input, owner) => owner.accountId ?
      { kind: 'account', account_id: owner.accountId, ...store.profile(owner.accountId) } : { kind: 'guest', ...collectionFor(owner) },
    'solo/state': stateSolo,
    room: (input, owner) => rooms.get(input.room, owner, input.compact==='1'),
    leaderboard(input, owner) {
      const limit = Math.min(30, Math.max(1, parseInt(input.limit, 10) || 30));
      const offset = Math.max(0,parseInt(input.offset,10) || 0);
      if (input.mode==='overall') return records.ranking(store.careers(),String(owner.accountId),offset,limit,{mode:'overall'});
      let filters;
      if (input.filters) {
        try { filters = JSON.parse(input.filters); } catch { fail(400, 'invalid_filters'); }
      }
      const config = configFrom({ ...input, filters,
        timeLimit: input.timeLimit === undefined ? undefined : Number(input.timeLimit),
        count: input.count === undefined ? undefined : Number(input.count),
        lives: input.lives === undefined ? undefined : Number(input.lives),
      });
      return records.ranking(store.leaderboard(config, -1), String(owner.accountId), offset, limit, config);
    },
  };
  const timings = new Map();
  const post = {
    timing({ step, ms }) {
      if (!['stage','lobby','clip','replay','room','action'].includes(step) || !Number.isInteger(ms) || ms < 1200 || ms > 120000)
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
    'history/replay': async (input, owner) => {
      if (!owner.accountId) fail(401,'account_required');
      if (guard.limited('replay:'+owner.key,120,60000)) fail(429,'rate_limited');
      const match = store.matches(owner.accountId,0,String(input.runId));
      const row = match?.rounds?.find(r=>r.index===input.round);
      if (!row?.clip) fail(404,'audio_unavailable');
      if (match.config.mode === 'chara-voice') await store.prepareVoice();
      const question = store.rebuild(match.config,row);
      const round = {question,config:match.config,owner,consumed:true,nonce:row.index};
      return guard.replay(round,{questionId:question.id,roundNonce:row.index});
    },
    'solo/start': startSolo, 'solo/state': transferSolo, 'solo/ready': readySolo, 'solo/answer': answerSolo, 'solo/replay': replaySolo, 'solo/skip': skipSolo, 'solo/finish': finishSolo,
    'solo/dismiss'(input, owner) {
      const run = soloRun(input, owner);
      if (!run.done) fail(409, 'run_not_finished');
      run.dismissed = true;
      return { ok:true };
    },
    'rooms/create': rooms.create, 'rooms/practice': (input, owner) => rooms.create({ ...input, capacity: 2 }, owner, true), 'rooms/join': rooms.join, 'rooms/action': rooms.action,
    'profile/sync': (input, owner) => {
      if (!owner.accountId) fail(401, 'account_required');
      if (input.accountId != null && String(input.accountId) !== owner.accountId) fail(409, 'account_required');
      return { kind: 'account', account_id: owner.accountId, ...store.profile(owner.accountId) };
    },
    'stream/token': (input, owner) => input.room ? rooms.renew(input, owner) : guard.renew(soloRun(input, owner, true).round, input),
  };

  async function handle(req, res, urlPath, params) {
    try {
      const identifyNamespace = options.identify;
      const endpoint = urlPath.slice(identifyNamespace ? '/api/battle/identify/'.length : '/api/battle/'.length);
      const audioToken = /^audio\/([\w.-]+)$/.exec(endpoint)?.[1];
      const roomCode = /^rooms\/([a-z0-9]{6})\/action$/i.exec(endpoint)?.[1];
      if (options.release) res.setHeader('X-Uma-Battle-Release', options.release);
      let origin;
      try { if (req.headers.origin) origin = new URL(req.headers.origin); }
      catch { fail(403, 'cross_site_request'); }
      if (req.headers['sec-fetch-site'] === 'cross-site' ||
          (req.headers.origin && origin?.host !== req.headers.host)) fail(403, 'cross_site_request');
      // Parallel asset preloads must not race bootstrap to set the guest identity.
      const publicAsset = endpoint === 'model' || endpoint === 'portrait' || endpoint.startsWith('stage/');
      if (publicAsset && (req.method === 'GET' || req.method === 'HEAD')) {
        if (endpoint === 'portrait') return serveAsset(req, res, store.portrait(params.get('id')), null, {
          cacheControl:'public, max-age=3600', etag:true,
        });
        if (endpoint === 'model') return serveAsset(req, res, store.model(params.get('id'), params.get('stage') === '1'), null, {
          cacheControl: 'private, max-age=0, stale-while-revalidate=86400', etag: true, compress: true,
        });
        const asset = store.stageAsset(endpoint.slice('stage/'.length));
        return serveAsset(req, res, asset, null, {
          cacheControl: asset && params.get('v') === asset.revision ? 'private, max-age=86400' : 'private, no-cache',
          etag: true,
        });
      }
      const owner = await clientContext(req, res, options.resolveAccount);
      if (identifyNamespace && endpoint === 'stream') {
        if (req.method !== 'GET') fail(405, 'method_not_allowed');
        const grant = guard.claim(params.get('tok'), owner, {
          prefetch: params.get('prefetch') === '1', play: params.get('play') === '1',
          buffered: params.get('buffered') === '1',
        });
        const source = grant.source;
        if (source?.identify) return await provider().media(req, res, source, grant);
        fail(404, 'image_unavailable');
      }
      if (identifyNamespace && (endpoint === 'art' || endpoint === 'voice'))
        return await provider().handle(req, res, endpoint, params, owner);
      if (identifyNamespace && ['example', 'album', 'clue'].includes(endpoint)) {
        if (req.method !== 'GET') fail(405, 'method_not_allowed');
        const input = Object.fromEntries(params);
        if (endpoint === 'clue') return json(res, 200, await clueView(input, owner));
        if (guard.limited(endpoint + ':' + owner.ip, 90, 60000)) fail(429, 'rate_limited');
        return json(res, 200, provider()[endpoint](input, owner));
      }
      if (identifyNamespace && (audioToken || ['history/replay','solo/replay','voice-summary','stream/token'].includes(endpoint)))
        fail(404, 'unknown_endpoint');
      if (!identifyNamespace && endpoint.startsWith('club/')) {
        club ??= require('./server-club').createClub({ ...options, store, json, readBody });
        return await club.handle(req, res, endpoint.slice(5), owner, playerKey(owner));
      }
      if (req.method === 'GET') {
        if (endpoint === 'solo/state' && params.get('recover') !== '1' && params.get('check') !== '1')
          await loadPaused(owner, params.get('runId'));
        if (endpoint === 'rooms') return sendRooms(res, owner);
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
          const asset = assetPath(store.assetsDir, grant.source.file);
          const bytes = asset && await trySlice?.({ file: asset.file, revision: asset.revision, speech: grant.source.file.startsWith('voice/') });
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
        if (endpoint === 'bootstrap' && params.get('shape')==='compact' && params.get('deferVoice')==='1')
          return sendLobby(res,owner);
        if (!identifyNamespace && endpoint === 'bootstrap' && params.get('deferVoice') !== '1') await store.prepareVoice();
        if (Object.hasOwn(get, endpoint)) {
          const queryInput = Object.fromEntries(params);
          if (endpoint === 'leaderboard' && queryInput.mode && queryInput.mode !== 'overall' &&
              identifyNamespace !== queryInput.mode.startsWith('identify-')) fail(400,'invalid_config');
          const result = get[endpoint](queryInput, owner);
          if (identifyNamespace && endpoint === 'bootstrap') Object.assign(result, { pools:provider().pools() }, collectionFor(owner));
          if (identifyNamespace && endpoint === 'history')
            for (const row of result.rounds || []) provider().remember(row.clip?.detail);
          return json(res, 200, result);
        }
      }
      const postEndpoint = roomCode ? 'rooms/action' : endpoint;
      if (req.method === 'POST' && Object.hasOwn(post, postEndpoint)) {
        const input = await readBody(req);
        if (identifyNamespace && postEndpoint === 'rooms/action' && input.action === 'replay') fail(404,'unknown_endpoint');
        if ((postEndpoint.startsWith('solo/') || postEndpoint === 'stream/token') && input.runId)
          await loadPaused(owner, input.runId);
        if (roomCode) input.room = roomCode;
        if (['rooms/create','rooms/join','rooms/practice','solo/start'].includes(postEndpoint)) validateGuest(input, owner);
        if ((endpoint === 'solo/start' && input.mode === 'chara-voice') ||
            (postEndpoint === 'rooms/action' && input.action === 'start' && rooms.get(input.room, owner).config.mode === 'chara-voice')) {
          await store.prepareVoice();
        }
        if (!res.destroyed) {
          const timing = postEndpoint === 'solo/answer' ? {start:performance.now(),profile:0} : null;
          const result = await post[postEndpoint](input, owner, timing);
          if (res.destroyed) return;
          if (timing) res.setHeader('Server-Timing',
            'answer;dur=' + (performance.now()-timing.start).toFixed(2) + ', profile;dur=' + timing.profile.toFixed(2));
          if (options.release && ['rooms/create', 'rooms/practice', 'rooms/join'].includes(endpoint)) {
            const release = options.release;
            if (/^[a-f0-9]{40}$/.test(release)) res.appendHeader('Set-Cookie',
              'uma_battle_room_release=' + release + '; Path=/api/battle; HttpOnly; SameSite=Lax; Max-Age=7200');
          }
          return json(res, 200, result);
        }
        return;
      }
      const methods = publicAsset ? 'GET, HEAD' : [
        (audioToken || Object.hasOwn(get, endpoint) || ['rooms','voice-summary','stream','rooms/stream','room/stream'].includes(endpoint)) && 'GET',
        Object.hasOwn(post, postEndpoint) && 'POST',
      ].filter(Boolean).join(', ');
      if (methods) return json(res, 405, { error: 'method_not_allowed', message: messages.method_not_allowed }, { Allow: methods });
      fail(404, 'unknown_endpoint');
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) return res.destroy();
      if (!error.status) {
        console.error('[battle] request failed', error.code ?? error.name);
        const label = urlPath.startsWith('/api/battle/club/') ? '特雷森暂时没有响应，请稍后重试' :
          urlPath.startsWith('/api/battle/identify/') ? '托雷纳识马挑战暂不可用' : '托雷纳听音挑战暂不可用';
        return json(res, 503, { error: 'service_unavailable', message: label });
      }
      if (error.status === 413) res.setHeader('Connection', 'close');
      const code = options.identify && ({
        media_not_ready:'image_not_ready', audio_unavailable:'image_unavailable',
        invalid_audio_token:'image_unavailable', expired_audio_token:'image_unavailable',
        invalid_audio_track:'image_unavailable', audio_required:'image_required',
      })[error.code] || error.code;
      return json(res, error.status, { error: code, message: messages[code] ?? '服务暂不可用' });
    }
  }

  let ticks = 0;
  const timer = setInterval(() => {
    rooms.tick(++ticks % 60 === 0);
    if (ticks % 60 !== 0) return;
    guard.sweep();
    identifyProvider?.sweep();
    try {
      reapRuns();
      if (ticks % 240 === 0) store.purgePausedSolo(now());
    } catch (error) { console.error('[battle] solo cleanup failed', error.code ?? error.name); }
  }, 250);
  timer.unref();
  return {
    handle,
    // A paused game or an open results screen can replay without a live socket.
    hasSessions() {
      if (runs.size) reapRuns();
      if (rooms.hasRooms()) return true;
      for (const run of runs.values()) {
        if (!run.abandoned && !run.dismissed) return true;
      }
      return false;
    },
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
    close() {
      clearInterval(timer);
      identifyProvider?.close?.();
      club?.close();
      rooms.close();
      try {
        for (const run of runs.values()) {
          if (run.played && !run.done && !run.switched && !expired(run)) park(run);
        }
      } finally { store.close(); }
    },
  };
}

function createService(options = {}) {
  const hearing = createServiceInstance({ ...options, identify: false });
  let identify;
  const identifyService = () => identify ??= createServiceInstance({ ...options, identify: true });
  const dispatch = (req, res, urlPath, params) => {
    if (urlPath === '/api/battle/identify' || urlPath.startsWith('/api/battle/identify/'))
      return identifyService().handle(req, res, urlPath, params);
    return hearing.handle(req, res, urlPath, params);
  };
  return {
    handle: dispatch,
    hasSessions() { return hearing.hasSessions() || identify?.hasSessions() || false; },
    async initialPageData(req) { return hearing.initialPageData(req); },
    staticAsset(req, res, urlPath) { return hearing.staticAsset(req, res, urlPath); },
    close() { identify?.close(); hearing.close(); },
  };
}

module.exports = { createService };
