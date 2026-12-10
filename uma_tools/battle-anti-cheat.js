const { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { fail, songAnswer } = require('./battle-store');

const tokenLifetime = 120_000;
const networkGrace = 750;
const audioLoadGrace = 8000;
const minimumAnswerMs = 180;
const randomId = () => randomBytes(18).toString('base64url');
const answerLimit = config => config.timeLimit + (config.answerMode === 'blind' ? 10 : 0);

function shuffle(items) {
  const copies = [...items];
  for (let i = copies.length - 1; i > 0; i--) {
    const other = randomInt(i + 1);
    [copies[i], copies[other]] = [copies[other], copies[i]];
  }
  return copies;
}

function playbackWindow(row, config) {
  const durationSec = config.timeLimit + 2;
  const listenSec = config.timeLimit;
  let startSec = 0;
  const sample = (first, last) => first + (last - first) * randomInt(1_000_000) / 1_000_000;
  if (config.mode === 'chara-solo') {
    const candidates = (row.activeSegments || []).filter(([first, last]) => last - first > listenSec);
    if (!candidates.length) return null;
    const [first, last] = candidates[randomInt(candidates.length)];
    startSec = sample(first, last - listenSec);
  } else if (config.mode === 'song') {
    const first = Math.max(0, Number(row.firstAudibleSec) || 0);
    const end = row.durationSec || (row.lyrics.at(-1)?.t ?? 0);
    if (!(end - first > listenSec)) return null;
    startSec = sample(first, Math.max(first, end - config.timeLimit - 3));
  } else if (config.mode === 'chara-voice') {
    if (!(row.durationSec > listenSec)) return null;
    startSec = sample(0, row.durationSec - listenSec);
  }
  return { startSec: Math.round(startSec * 1000) / 1000, durationSec, listenSec };
}

function overlapSegments(a = [], b = []) {
  const out = [];
  for (const [a0, a1] of a) {
    for (const [b0, b1] of b) {
      const start = Math.max(a0, b0), end = Math.min(a1, b1);
      if (end > start) out.push([start, end]);
    }
  }
  return out;
}

function commonWindows(rows, seconds, minimum) {
  const intervals = new Map();
  const events = new Map();
  for (const row of rows) {
    const merged = [];
    for (const [begin, end] of row.activeSegments || []) {
      if (!(end - begin > seconds)) continue;
      const current = [begin, end - seconds];
      const previous = merged.at(-1);
      if (previous && current[0] <= previous[1]) previous[1] = Math.max(previous[1], current[1]);
      else merged.push(current);
    }
    intervals.set(row.id, merged);
    for (const [begin, end] of merged) {
      if (!events.has(begin)) events.set(begin, { start: [], end: [] });
      if (!events.has(end)) events.set(end, { start: [], end: [] });
      events.get(begin).start.push(row.id);
      events.get(end).end.push(row.id);
    }
  }
  const points = [...events.keys()].sort((a, b) => a - b);
  const active = new Set();
  const windows = [];
  for (let index = 0; index + 1 < points.length; index++) {
    const point = points[index];
    const event = events.get(point);
    for (const id of event.end) active.delete(id);
    for (const id of event.start) active.add(id);
    const next = points[index + 1];
    if (next > point && active.size >= minimum) windows.push({ start: point, end: next, ids: [...active] });
  }
  return windows;
}

function createDeck(rows, config, extraAnswers = []) {
  const answers = [...new Map([...extraAnswers, ...rows.map(({ id, label }) => ({ id, label }))].map(a => [a.id, a])).values()];
  const songOptions = new Map(config.mode === 'song' && config.answerMode === 'choice' ?
    rows.map(row => [row.id, songAnswer(row)]) : []);
  const need = config.mode === 'chara-solo' && config.play === 'race' ? 2 : 1;
  const minimumWindowRows = config.mode === 'chara-solo' && config.answerMode === 'choice' ? 4 : need;
  if (answers.length < (config.answerMode === 'choice' ? 4 : need)) fail(409, 'pool_unavailable');
  const groups = new Map();
  const groupKey = row => config.mode === 'chara-solo' ? row.group || row.id : '';
  for (const row of rows) {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const groupOf = row => groups.get(groupKey(row)) ?? [];
  const windowsByGroup = config.mode === 'chara-solo'
    ? new Map([...groups].map(([group, members]) => [group,
      commonWindows(members, config.timeLimit, minimumWindowRows)])) : new Map();
  const eligibleGroups = new Set([...windowsByGroup]
    .filter(([, windows]) => windows.length).map(([group]) => group));
  const sourceRows = config.mode === 'chara-solo'
    ? rows.filter(row => eligibleGroups.has(groupKey(row)))
    : rows.filter(row => config.mode === 'chara-voice'
      ? row.durationSec > config.timeLimit
      : playbackWindow(row, config));
  if (!sourceRows.length) fail(409, 'pool_unavailable');
  let bag = [];
  let previous = null;
  return () => {
    if (!bag.length) bag = shuffle(sourceRows);
    const different = bag.findIndex(row => row.id !== previous);
    let [first] = bag.splice(Math.max(0, different), 1);
    const windows = windowsByGroup.get(groupKey(first)) || [];
    const selected = windows.length ? windows[randomInt(windows.length)] : null;
    const candidates = selected ? groupOf(first).filter(row => selected.ids.includes(row.id)) : [first];
    first = candidates[randomInt(candidates.length)];
    previous = first.id;
    const picked = [first];
    if (need === 2) {
      const second = shuffle(candidates.filter(row => row.id !== first.id))[0];
      if (!second) return null;
      picked.push(second);
    }
    const windowRow = selected ? { ...first, activeSegments: [[selected.start, selected.end + config.timeLimit]] } : first;
    const window = playbackWindow(windowRow, config);
    if (!window) return null;
    const correct = picked.map(row => ({ id: row.id, label: row.label }));
    const distractors = shuffle(candidates.filter(row => !correct.some(answer => answer.id === row.id))
      .map(row => ({ id: row.id, label: row.label })));
    const fallbackDistractors = shuffle(answers.filter(row => !correct.some(answer => answer.id === row.id)));
    const options = config.answerMode === 'choice' ? shuffle([
      ...correct, ...distractors.slice(0, 4 - correct.length),
      ...fallbackDistractors.slice(0, Math.max(0, 4 - correct.length - distractors.length)),
    ]) : [];
    const publicOptions = config.mode === 'song' ? options.map(option => songOptions.get(option.id) ?? option) : options;
    return {
      id: randomUUID(), picked, correct, ...window,
      options: publicOptions,
    };
  };
}

function createGuard({ now, audit }) {
  const secret = randomBytes(32);
  const capabilities = new Map();
  const traffic = new Map();
  const sign = key => createHmac('sha256', secret).update(key).digest('base64url');
  const anonymize = ip => createHash('sha256').update(secret).update(ip).digest('hex').slice(0, 20);

  function limited(key, max, span) {
    const at = now();
    let slot = traffic.get(key);
    if (!slot || at >= slot.until) {
      if (!slot && traffic.size >= 50_000) return true;
      slot = { until: at + span, count: 0 };
      traffic.set(key, slot);
    }
    return ++slot.count > max;
  }

  function flag(owner, event, details = {}, run) {
    if (run) run.ranked = false;
    if (!limited('audit:' + owner.ip, 24, 60_000)) {
      try {
        audit({ at: now(), event, account_id: owner.accountId, guest_id: owner.guestId,
          network: anonymize(owner.ip), ...details });
      } catch (error) {
        console.error('[battle] audit unavailable', error.code ?? error.name);
      }
    }
  }

  function mint(round, source, required, replay = false, startSec = round.question.startSec) {
    const key = randomId();
    capabilities.set(key, { round, source, required, replay, startSec,
      durationSec: replay ? Math.max(8, round.question.durationSec) : round.question.durationSec,
      expires: now() + tokenLifetime });
    if (!replay) round.capabilities.set(required, key);
    return key + '.' + sign(key);
  }

  function reveal(round, detail) {
    if (!round.consumed) fail(409, 'round_still_open');
    return detail(round.config.mode, round.question, (source, startSec) => mint(round, source, null, true, startSec));
  }

  function issue(question, config, owner, nonce, dormant = false) {
    const round = { question, config, owner, nonce, issuedAt: null, anchors: new Map(), capabilities: new Map(),
      renewals: 0, consumed: false, answerLimitMs: answerLimit(config) * 1000 };
    const audioTokens = question.picked.map((row, index) => mint(round, row.source, index));
    const okeToken = question.picked.find(row => row.oke)?.oke;
    round.public = {
      questionId: question.id, roundNonce: nonce, options: question.options,
      answerCount: question.correct.length, audioToken: audioTokens[0], audioTokens,
      answerLimitSec: round.answerLimitMs / 1000,
      ...(okeToken ? { okeToken: mint(round, okeToken, null) } : {}),
      startSec: question.startSec, durationSec: question.durationSec,
    };
    if (!dormant) activate(round);
    return round;
  }

  function activate(round) {
    return activateAt(round, now());
  }

  function activateAt(round, at) {
    round.issuedAt = at;
    for (const key of round.capabilities.values()) {
      const grant = capabilities.get(key);
      if (grant) grant.expires = round.issuedAt + tokenLifetime;
    }
    Object.assign(round.public, { issuedAt: round.issuedAt, deadlineAt: hardDeadline(round) });
    return round;
  }

  function hardDeadline(round) {
    return round.issuedAt + round.answerLimitMs + networkGrace;
  }

  function prepared(round) {
    if (!round || round.consumed || round.issuedAt !== null) return false;
    const required = [...round.capabilities.values()]
      .map(key => capabilities.get(key))
      .filter(grant => grant && grant.required !== null);
    return required.length > 0 && required.every(grant => grant.prefetched);
  }

  function ready(round, input = {}) {
    if (!round || round.consumed || round.issuedAt !== null) return round;
    if (input.clock !== 'ready') fail(400, 'round_not_ready');
    return activatePrepared(round, now());
  }

  function activatePrepared(round, at) {
    if (!prepared(round)) fail(409, 'media_not_ready');
    const required = [...round.capabilities.values()]
      .map(key => capabilities.get(key))
      .filter(grant => grant && grant.required !== null);
    // The ready edge is the authoritative listening anchor.  This avoids
    // counting a background prefetch as elapsed play time while still making
    // all comparison tracks share one absolute start instant.
    for (const grant of required) {
      if (!round.anchors.has(grant.required)) round.anchors.set(grant.required, at);
    }
    return activateAt(round, at);
  }

  function revoke(round) {
    if (!round) return;
    for (const key of round.capabilities.values()) capabilities.delete(key);
  }

  // Re-issue only already-revealed source tracks. Replay grants do not affect
  // answer timing or the consumed round.
  function replay(round, input = {}) {
    if (!round || !round.consumed || input.questionId !== round.question.id || input.roundNonce !== round.nonce) {
      fail(409, 'stale_round');
    }
    const tokens = round.question.picked.map(row => mint(round, row.source, null, true, round.question.startSec));
    return { audioToken: tokens[0], audioTokens: tokens };
  }

  function renew(round, input) {
    const at = now();
    const anchored = round?.anchors.size === round?.question.correct.length;
    const anchorExpired = anchored && (at - Math.max(...round.anchors.values())) > round.answerLimitMs + networkGrace;
    if (!round || round.issuedAt === null || round.consumed || at > round.issuedAt + tokenLifetime || anchorExpired ||
        input.questionId !== round.question.id || input.roundNonce !== round.nonce) fail(409, 'stale_round');
    const sources = new Map(round.question.picked.map((row, index) => [index, row.source]));
    const backing = round.question.picked.find(row => row.oke)?.oke;
    if (backing) sources.set(null, backing);
    const all = input.track === 'all';
    const index = input.track === 'oke' ? null : input.track ?? 0;
    if (!all && !sources.has(index)) fail(400, 'invalid_audio_track');
    if (round.renewals >= 2) fail(429, 'rate_limited');
    round.renewals++;
    for (const track of all ? sources.keys() : [index]) {
      capabilities.delete(round.capabilities.get(track));
      const token = mint(round, sources.get(track), track);
      if (track === null) round.public.okeToken = token;
      else round.public.audioTokens[track] = token;
    }
    const { audioTokens, okeToken } = round.public;
    round.public.audioToken = audioTokens[0];
    return { audioToken: all ? audioTokens[0] : index === null ? okeToken : audioTokens[index],
      audioTokens, okeToken: okeToken ?? null };
  }

  function claim(token, owner, { prefetch, play, buffered } = {}) {
    if (limited('stream:' + owner.ip, 360, 60_000)) fail(429, 'rate_limited');
    if (!/^[\w-]{24}\.[\w-]{43}$/.test(token ?? '')) {
      flag(owner, 'invalid_audio_token');
      fail(403, 'invalid_audio_token');
    }
    const [key, signed] = token.split('.');
    if (!timingSafeEqual(Buffer.from(signed), Buffer.from(sign(key)))) {
      flag(owner, 'invalid_audio_token');
      fail(403, 'invalid_audio_token');
    }
    const grant = capabilities.get(key);
    if (!grant || grant.round.owner.key !== owner.key) fail(403, 'invalid_audio_token');
    if (now() >= grant.expires || (!grant.replay && grant.round.consumed)) {
      capabilities.delete(key);
      flag(owner, 'expired_audio_token');
      fail(403, 'expired_audio_token');
    }
    const dormant = grant.round.issuedAt === null;
    if (play && dormant) fail(409, 'round_not_running');
    const loadingAhead = !grant.replay && (prefetch || dormant);
    if (loadingAhead) {
      // A failed transfer must be retryable before ready.  The token remains
      // valid until its normal expiry and readiness still requires a byte.
      grant.prefetchRequested = true;
    } else if (!grant.replay) {
      capabilities.delete(key);
    }
    return {
      source: grant.source,
      startSec: grant.startSec, durationSec: grant.durationSec,
      buffered: !loadingAhead && play && buffered && grant.prefetched,
      onFirstByte() {
        if (loadingAhead) {
          grant.prefetched = true;
          return;
        }
        if (grant.required !== null && !grant.round.consumed && !grant.round.anchors.has(grant.required)) {
          grant.round.anchors.set(grant.required, now());
        }
      },
    };
  }

  function submit(round, input, owner, run) {
    if (round?.consumed && round.result && input.questionId === round.question.id && input.roundNonce === round.nonce) {
      return { ...round.result, replayed: true };
    }
    const at = now();
    const clientLimited = limited('client-submit:' + owner.key, 25, 10_000);
    const networkLimited = limited('ip-submit:' + owner.ip, 120, 10_000);
    if (clientLimited || networkLimited) {
      flag(owner, 'submit_rate', {}, run);
      fail(429, 'rate_limited');
    }
    if (!round || round.consumed || input.questionId !== round.question.id || input.roundNonce !== round.nonce) {
      flag(owner, 'round_replay', {}, run);
      fail(409, 'stale_round');
    }
    const picked = input.answers;
    if (!Array.isArray(picked) || ![0, round.question.correct.length].includes(picked.length) ||
        new Set(picked).size !== picked.length ||
        picked.some(id => typeof id !== 'string' || id.length > 180 ||
          (round.config.answerMode === 'choice' && !round.question.options.some(option => option.id === id)))) fail(400, 'invalid_answers');

    const anchored = round.anchors.size === round.question.correct.length;
    const audioAt = anchored ? Math.max(...round.anchors.values()) : 0;
    const measuredMs = anchored ? Math.max(0, at - audioAt) : round.answerLimitMs;
    // An empty answer is the timer's timeout signal. Once the listening
    // window itself has elapsed, accept it immediately and record the exact
    // configured duration; transport grace applies only to answer packets.
    const expired = !picked.length
      ? (anchored ? measuredMs >= round.answerLimitMs : at >= round.issuedAt + round.answerLimitMs)
      : (anchored ? measuredMs > round.answerLimitMs + networkGrace : at > hardDeadline(round));
    const elapsedMs = !picked.length && expired ? round.answerLimitMs : measuredMs;
    if (!picked.length && !expired) fail(409, 'round_still_open');
    round.consumed = true;
    revoke(round);
    const rejection = !picked.length ? null : !anchored ? 'audio_required' : elapsedMs < minimumAnswerMs ?
      'answer_too_fast' : expired ? 'answer_late' : null;
    if (rejection && rejection !== 'answer_late') flag(owner, rejection, { elapsedMs }, run);
    if (picked.length && !rejection && run) {
      run.fastTimes = elapsedMs < 350 ? [...(run.fastTimes ?? []), elapsedMs].slice(-5) : [];
      if (run.fastTimes.length === 5 && Math.max(...run.fastTimes) - Math.min(...run.fastTimes) <= 20) {
        flag(owner, 'mechanical_timing', { elapsedMs }, run);
      }
    }
    const result = { correct: Boolean(picked.length && !rejection && round.question.correct.every(answer => picked.includes(answer.id))),
      elapsedMs, rejection, answers: picked, timedOut: expired && !picked.length };
    round.result = result;
    return result;
  }

  function sweep() {
    const at = now();
    for (const [key, slot] of traffic) if (slot.until <= at) traffic.delete(key);
    for (const [key, grant] of capabilities) if (grant.expires <= at) capabilities.delete(key);
  }
  return { issue, activate, activatePrepared, prepared, ready, claim, submit, reveal, replay, flag, revoke, renew, sweep, limited };
}

module.exports = { createGuard, createDeck, shuffle, randomId, answerLimit };
