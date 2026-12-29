const { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { fail, songAnswer, voiceFits } = require('./battle-store.js');

const tokenLifetime = 120_000;
const networkGrace = 750;
const minimumAnswerMs = 180;
const practiceTokenLifetime = 30 * 60_000;
const randomId = () => randomBytes(18).toString('base64url');
const answerLimit = config => config.timeLimit === 0 || config.mode?.startsWith('identify-')
  ? config.timeLimit : config.timeLimit + (config.answerMode === 'blind' ? 10 : 0);

const historyStep = (elapsedMs, stepMs) => Math.max(0, Math.min(4, Math.floor(elapsedMs / stepMs)));

// Split the existing speed budget between deduction (60%) and the clock (40%).
// Keep real input times for records, ties and ratings.
function scoringElapsed(config, elapsedMs) {
  if (config.mode !== 'identify-history' || !config.timeLimit) return elapsedMs;
  const limit = config.timeLimit * 1000;
  const stage = historyStep(elapsedMs, limit / 5);
  return Math.round(.6 * limit * stage / 4 + .4 * Math.min(limit, elapsedMs));
}

function shuffle(items) {
  const copies = [...items];
  for (let i = copies.length - 1; i > 0; i--) {
    const other = randomInt(i + 1);
    [copies[i], copies[other]] = [copies[other], copies[i]];
  }
  return copies;
}

// A practice track plays to the end, but needs as much usable lead-in as
// the longest timed question. Keep seeks away from both MP3 frame edges.
const soloLead = seconds => seconds || 10;
const edgeMs = 100;

function pickWindow(windows) {
  if (!windows.length) return null;
  let offset = randomInt(windows.reduce((sum, w) => sum + (w.end - w.start), 0));
  for (const { start, end, ids } of windows) {
    if (offset < end - start) return { startSec: (start + offset) / 1000, ids };
    offset -= end - start;
  }
  return null;
}

function playbackWindow(row, config, selected) {
  const durationSec = config.timeLimit + 2;
  const listenSec = config.timeLimit;
  let startSec = 0;
  const sample = (first, last) => first + (last - first) * randomInt(1_000_000) / 1_000_000;
  if (config.mode === 'chara-solo' || (config.mode === 'song' && row.activeSegments?.length)) {
    const window = selected || pickWindow(commonWindows([row], listenSec, 1));
    if (!window) return null;
    const { startSec } = window;
    return listenSec ? { startSec, durationSec, listenSec }
      : { startSec, durationSec: row.durationSec || null, playToEnd: true };
  }
  if (listenSec === 0) {
    if (config.mode === 'chara-voice') return { startSec: 0, durationSec: row.durationSec, playToEnd: true };
    const durationSec = Number(row.durationSec) || (row.lyrics.at(-1)?.t ?? 0);
    const first = Math.max(0, Number(row.firstAudibleSec) || 0);
    if (!(durationSec > first)) return null;
    startSec = sample(first, Math.max(first, durationSec * 0.65));
    return { startSec, durationSec: durationSec || null, playToEnd: true };
  }
  if (config.mode === 'song') {
    const first = Math.max(0, Number(row.firstAudibleSec) || 0);
    const end = row.durationSec || (row.lyrics.at(-1)?.t ?? 0);
    if (!(end - first > listenSec)) return null;
    startSec = sample(first, Math.max(first, end - config.timeLimit - 3));
  } else if (config.mode === 'chara-voice') {
    if (!voiceFits(row, listenSec)) return null;
    // Leave room for the browser to move past pauses without shortening the round.
    const first = row.firstAudibleSec || 0;
    startSec = sample(first, Math.max(first, row.durationSec - listenSec - .75));
  }
  return { startSec: Math.round(startSec * 1000) / 1000, durationSec, listenSec };
}


// Half-open start ranges in integer milliseconds prevent rounding a seek
// past the last safe sample in a shared window.
function commonWindows(rows, seconds, minimum) {
  const requiredMs = soloLead(seconds) * 1000;
  const events = new Map();
  for (const row of rows) {
    const merged = [];
    for (const [begin, end] of [...(row.activeSegments || [])].sort((a,b) => a[0]-b[0])) {
      const stop = Number.isFinite(row.durationSec) ? Math.min(end, row.durationSec) : end;
      const first = Math.ceil(begin * 1000) + edgeMs;
      const last = Math.floor(stop * 1000) - requiredMs - edgeMs;
      if (last < first) continue;
      const current = [first, last + 1];
      const previous = merged.at(-1);
      if (previous && current[0] <= previous[1]) previous[1] = Math.max(previous[1], current[1]);
      else merged.push(current);
    }
    for (const [begin, end] of merged) {
      if (!events.has(begin)) events.set(begin, { start: [], end: [] });
      if (!events.has(end)) events.set(end, { start: [], end: [] });
      events.get(begin).start.push(row.id);
      events.get(end).end.push(row.id);
    }
  }
  const points = [...events.keys()].sort((a, b) => a - b);
  const active = new Map();
  const windows = [];
  for (let index = 0; index + 1 < points.length; index++) {
    const point = points[index];
    const event = events.get(point);
    for (const id of event.end) {
      if (active.get(id) > 1) active.set(id, active.get(id) - 1);
      else active.delete(id);
    }
    for (const id of event.start) active.set(id, (active.get(id) || 0) + 1);
    const next = points[index + 1];
    if (next > point && active.size >= minimum) windows.push({ start: point, end: next, ids: [...active.keys()] });
  }
  return windows;
}

const deckIndexes = new WeakMap();
function createDeck(rows, config, extraAnswers = [], saved) {
  if (!deckIndexes.has(rows)) deckIndexes.set(rows, new Map());
  const variants = deckIndexes.get(rows);
  const variant = [config.mode, config.mode === 'chara-solo' && config.play === 'race', config.answerMode, config.timeLimit].join(':');
  if (!variants.has(variant)) variants.set(variant, indexDeck(rows, config));
  const { base, songCasts, songOptions, need, groupKey, groupOf, windowsByGroup, works, roleCounts, clips } = variants.get(variant);
  const answers = [...new Map([...extraAnswers, ...base].map(a => [a.id, a])).values()];
  if (answers.length < (config.answerMode === 'choice' ? 4 : need)) fail(409, 'pool_unavailable');
  const recent = (saved?.recent || []).map(ids => new Set(ids));
  let bag = (saved?.bag || []).filter(key => works.has(key)), previous = saved?.previous;
  const sameClips = saved && clips && saved.size === clips.length;
  const swaps = new Map(sameClips ? saved.swaps : []);
  let remaining = sameClips ? saved.remaining : 0;
  draw.snapshot = () => ({ bag, previous, size: clips?.length, swaps: [...swaps], remaining,
    recent: recent.map(ids => [...ids]) });
  return draw;

  function indexDeck(rows, config) {
    const base = [...new Map(rows.map(({ id, label }) => [id, { id, label }])).values()];
    const songCasts = new Map(config.mode === 'song' && config.answerMode === 'choice'
      ? rows.map(row => [row.id, [...new Set(row.detail?.character_ids ?? [])]]) : []);
    const songOptions = new Map(config.mode === 'song' && config.answerMode === 'choice' ?
      rows.map(row => [row.id, songAnswer(row)]) : []);
    const need = config.mode === 'chara-solo' && config.play === 'race' ? 2 : 1;
    const minimumWindowRows = config.mode === 'chara-solo' && config.answerMode === 'choice' ? 4 : need;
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
        ? voiceFits(row, config.timeLimit)
        : playbackWindow(row, config));
    if (!sourceRows.length) fail(409, 'pool_unavailable');
    const works = new Map(), roleCounts = new Map();
    for (const row of sourceRows) {
      const work = config.mode === 'chara-solo' ? row.detail?.song_id || groupKey(row) : row.id;
      if (!works.has(work)) works.set(work, new Map());
      const variants = works.get(work);
      if (config.mode === 'chara-solo') {
        variants.set(groupKey(row), row);
        roleCounts.set(row.id,(roleCounts.get(row.id)||0)+1);
      } else variants.set(row.source?.file || row.id, row);
    }
    for (const [key, byId] of works) works.set(key,[...byId.values()]);
    const clips = config.mode === 'chara-voice' && config.answerMode === 'blind' ? [...works.values()].flat() : null;
    return { base, songCasts, songOptions, need, groupKey, groupOf, windowsByGroup, works, roleCounts, clips };
  }

  function candidatesFor(rows, count) {
    return rows.map(row => {
      const recentWeight = config.answerMode === 'blind' ? 1 : recent[0]?.has(row.id) ? 0.6 : recent[1]?.has(row.id) ? 0.8 : 1;
      const weight = recentWeight / Math.sqrt(roleCounts.get(row.id) || 1);
      return { row, order: -Math.log((randomInt(1_000_000)+1)/1_000_001) / weight };
    }).sort((a,b) => a.order-b.order).slice(0,count).map(entry => entry.row);
  }

  function draw(excluded = []) {
    let first, selected, candidates, picked, work;
    const visible = config.answerMode === 'choice' ? 4 : need;
    if (config.mode === 'chara-voice' && config.answerMode === 'blind') {
      // Draw from a shared library without copying or shuffling every recording at start.
      if (!remaining) remaining = clips.length;
      const index = randomInt(remaining--);
      first = clips[swaps.get(index) ?? index];
      if (index !== remaining) swaps.set(index, swaps.get(remaining) ?? remaining);
      swaps.delete(remaining);
      picked = candidates = [first];
    } else if (config.mode === 'chara-voice') {
      const roles = candidatesFor([...works.keys()].map(id=>({id})),visible);
      candidates = roles.map(({id}) => { const clips=works.get(id); return clips[randomInt(clips.length)]; });
      picked = shuffle(candidates).slice(0,need);
      first = picked[0];
    } else {
      if (!bag.length) bag = shuffle([...works.keys()]);
      const allowed = key => key !== previous && !excluded.includes(key);
      let index = bag.findIndex(allowed);
      if (index < 0) {
        const alternatives = [...works.keys()].filter(allowed);
        if (alternatives.length) bag.push(alternatives[randomInt(alternatives.length)]);
        index = bag.findIndex(key => !excluded.includes(key) && (key !== previous || !alternatives.length));
      }
      if (index < 0) {
        const alternatives = [...works.keys()].filter(key => !excluded.includes(key));
        if (!alternatives.length && excluded.length && works.size > 1) fail(409,'pool_unavailable');
        work = alternatives.length ? alternatives[randomInt(alternatives.length)] : bag.pop();
      } else [work] = bag.splice(index,1);
      previous = work;
      const versions = works.get(work);
      first = versions[randomInt(versions.length)];
      selected = pickWindow(windowsByGroup.get(groupKey(first)) || []);
      if (selected) {
        const at = Math.round(selected.startSec * 1000);
        const roles = new Map();
        for (const row of groupOf(first)) {
          if (roles.has(row.id) || !selected.ids.includes(row.id)) continue;
          const fits = row.activeSegments.some(([begin,end]) =>
            Math.ceil(begin * 1000) + edgeMs <= at &&
            Math.floor(Math.min(end, row.durationSec ?? end) * 1000) - edgeMs >= at + soloLead(config.timeLimit) * 1000);
          if (fits) roles.set(row.id, row);
        }
        candidates = candidatesFor([...roles.values()],visible);
      } else candidates = [first];
      picked = shuffle(candidates).slice(0,need);
      first = picked[0];
    }
    recent.unshift(new Set(candidates.map(row=>row.id)));
    recent.length = 2;
    const window = playbackWindow(first, config, selected);
    if (!window) return null;
    const correct = picked.map(row => ({ id: row.id, label: row.label }));
    const distractors = config.answerMode !== 'choice' ? [] : shuffle(candidates.filter(row => !correct.some(answer => answer.id === row.id))
      .map(row => ({ id: row.id, label: row.label })));
    const fallbackDistractors = config.answerMode !== 'choice' || correct.length + distractors.length >= 4 ? [] :
      shuffle(answers.filter(row => !candidates.some(candidate => candidate.id === row.id)));
    const options = config.answerMode === 'choice' ? shuffle([
      ...correct, ...distractors.slice(0, 4 - correct.length),
      ...fallbackDistractors.slice(0, Math.max(0, 4 - correct.length - distractors.length)),
    ]) : [];
    const publicOptions = config.mode === 'song' ? options.map(option => songOptions.get(option.id) ?? option) : options;
    // Preload the same number of performers per visible option, regardless of the answer.
    const casts = new Map(options.map(({ id }) => [id, shuffle([...(songCasts.get(id) || [])]).slice(0, 2)]));
    return {
      id: randomUUID(), work, picked, correct, ...window,
      stageSingers: songCasts.size ? casts.get(correct[0].id) : undefined,
      stageCandidates: songCasts.size ? [...new Set([...casts.values()].flat())] : options.map(option => option.id),
      options: publicOptions,
    };
  };
}

function transcript(detail) {
  if (!detail?.recording || !detail.japanese || !detail.chinese) return;
  const {japanese,chinese,recording}=detail;
  const entry=require('../../../pipelines/battle_assets/voice-timings.json')[recording];
  const aligned=entry?.[2]===japanese.length && entry?.[3]===chinese.length;
  return {japanese,chinese,recording, ...(aligned ? {cuts:entry.slice(4)} : {})};
}

function createGuard({ now, audit }) {
  const secret = randomBytes(32);
  const streamKey = randomBytes(32);
  const capabilities = new Map();
  const traffic = new Map();
  const sign = key => createHmac('sha256', secret).update(key).digest('base64url');
  const anonymize = ip => createHash('sha256').update(secret).update(ip).digest('hex').slice(0, 20);

  function seal(key) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', streamKey, iv);
    const encrypted = Buffer.concat([cipher.update(key), cipher.final()]);
    return 'p.' + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
  }

  function tokenKey(token) {
    if (/^p\.[\w-]{70}$/.test(token ?? '')) {
      try {
        const data = Buffer.from(token.slice(2), 'base64url');
        if (data.toString('base64url') !== token.slice(2)) return null;
        const decipher = createDecipheriv('aes-256-gcm', streamKey, data.subarray(0, 12));
        decipher.setAuthTag(data.subarray(12, 28));
        return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString();
      } catch { return null; }
    }
    if (!/^[\w-]{24}\.[\w-]{43}$/.test(token ?? '')) return null;
    const [key, signed] = token.split('.');
    return timingSafeEqual(Buffer.from(signed), Buffer.from(sign(key))) ? key : null;
  }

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
    const { playToEnd, durationSec } = round.question;
    capabilities.set(key, { round, source, required, replay, startSec,
      playToEnd, durationSec: replay && !playToEnd ? Math.max(8, durationSec) : durationSec,
      expires: now() + (playToEnd ? practiceTokenLifetime : tokenLifetime) });
    if (!replay) round.capabilities.set(required, key);
    return playToEnd ? seal(key) : key + '.' + sign(key);
  }

  function reveal(round, detail) {
    if (!round.consumed) fail(409, 'round_still_open');
    const mintReplay = (source, startSec) => mint(round, source, null, true, startSec);
    const result = detail(round.config.mode, round.question, mintReplay);
    if (result.recording) Object.assign(result,transcript(result),{clipStart:round.question.startSec});
    const backing = round.question.picked.find(row => row.oke)?.oke;
    if (round.question.playToEnd && backing) result.okeToken = mintReplay(backing, round.question.startSec);
    return result;
  }

  function issue(question, config, owner, nonce, dormant = false, exposedStep = 0) {
    const round = { question, config, owner, nonce, issuedAt: null, anchors: new Map(), capabilities: new Map(),
      renewals: 0, consumed: false, answerLimitMs: answerLimit(config) * 1000 };
    const audioTokens = question.picked.map((row, index) =>
      row.source?.identify && !row.source.asset ? null : mint(round, row.source, index));
    const okeToken = question.picked.find(row => row.oke)?.oke;
    round.public = {
      questionId: question.id, roundNonce: nonce, options: question.options,
      answerCount: question.correct.length, audioToken: audioTokens[0], audioTokens,
      ...(question.orderedMatch ? { orderedMatch:true } : {}),
      answerLimitSec: round.answerLimitMs / 1000,
      ...(question.clue ? { clue: question.clue } : {}),
      ...(question.picked[0]?.tempo ? { tempo: question.picked[0].tempo } : {}),
      ...(okeToken ? { okeToken: mint(round, okeToken, null) } : {}),
      startSec: question.startSec, durationSec: question.durationSec,
      ...(question.playToEnd ? { playToEnd: true } : {}),
    };
    if (config.mode === 'identify-history') {
      round.maxExposedStep = exposedStep;
      exposeClue(round);
    }
    if (!dormant) activate(round);
    return round;
  }

  function exposeClue(round, requestedStep = 0) {
    if (!round || round.config.mode !== 'identify-history' || round.consumed) fail(409, 'stale_round');
    const { question, issuedAt } = round;
    const clues = question.item.clues;
    const stepMs = round.config.timeLimit * 1000 / clues.length;
    const unlocked = issuedAt === null ? 0 : stepMs
      ? historyStep(now() - issuedAt, stepMs) : Math.min(clues.length - 1, requestedStep);
    // A room shares the private question. Visibility always belongs to a single seat.
    const step = Math.max(round.maxExposedStep, unlocked);
    round.maxExposedStep = step;
    round.public.clue = { ...question.clue, clues:clues.slice(0, step + 1), clueCount:clues.length, stepMs };
    return round.public.clue;
  }

  function activate(round, at = now()) {
    round.issuedAt = at;
    for (const key of round.capabilities.values()) {
      const grant = capabilities.get(key);
      if (grant) grant.expires = round.issuedAt + (grant.playToEnd ? practiceTokenLifetime : tokenLifetime);
    }
    Object.assign(round.public, { issuedAt: round.issuedAt, deadlineAt: hardDeadline(round) });
    return round;
  }

  function hardDeadline(round) {
    return round.answerLimitMs === 0 ? null : round.issuedAt + round.answerLimitMs + networkGrace;
  }

  function prepared(round) {
    if (!round || round.consumed || round.issuedAt !== null) return false;
    return round.question.picked.length > 0 && round.question.picked.every((_, index) => {
      const grant = capabilities.get(round.capabilities.get(index));
      const {source} = round.question.picked[index];
      return source.identify && !source.asset || (grant?.prefetched && grant.expires > now());
    });
  }

  function activatePrepared(round, at) {
    if (!prepared(round)) fail(409, 'media_not_ready');
    // All required vocals share the scheduled start, independent of download order.
    round.question.picked.forEach((_, index) => round.anchors.set(index, at));
    round.public.minimumAnswerMs = minimumAnswerMs;
    return activate(round, at);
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
    const backing = round.question.picked.find(row => row.oke)?.oke;
    return { audioToken: tokens[0], audioTokens: tokens,
      ...(round.config.mode==='chara-voice' ? {transcript:transcript(round.question.picked[0].detail)} : {}),
      ...(backing ? { okeToken: mint(round, backing, null, true) } : {}),
      ...(round.question.playToEnd ? {
      playToEnd: true, startSec: round.question.startSec, durationSec: round.question.durationSec,
    } : {}) };
  }

  function compare(round, row, startSec, full = false) {
    if (!round?.consumed || !row?.source) fail(409, 'stale_round');
    const question = { ...round.question, picked:[row], startSec, playToEnd:full, durationSec:full ? row.durationSec : round.config.timeLimit + 2 };
    return replay({ ...round, question }, {questionId:question.id,roundNonce:round.nonce});
  }

  function refreshMedia(round) {
    if (round.consumed) return;
    for (const key of round.capabilities.values()) {
      const grant = capabilities.get(key);
      if (!grant || grant.expires <= now()) return false;
      if (grant.playToEnd) grant.expires = now() + practiceTokenLifetime;
      else if (grant.expires < now() + 20000) return false;
    }
    return true;
  }

  function renew(round, input) {
    const at = now();
    const anchored = round?.anchors.size === round?.question.correct.length;
    const timed = round?.answerLimitMs > 0;
    const anchorExpired = timed && anchored && (at - Math.max(...round.anchors.values())) > round.answerLimitMs + networkGrace;
    if (!round || round.issuedAt === null || round.consumed || (timed && at > round.issuedAt + tokenLifetime) || anchorExpired ||
        input.questionId !== round.question.id || input.roundNonce !== round.nonce) fail(409, 'stale_round');
    const sources = new Map(round.question.picked.map((row, index) => [index, row.source]));
    const backing = round.question.picked.find(row => row.oke)?.oke;
    if (backing) sources.set(null, backing);
    const all = input.track === 'all';
    const index = input.track === 'oke' ? null : input.track ?? 0;
    if (!all && !sources.has(index)) fail(400, 'invalid_audio_track');
    if (timed && round.renewals >= 2) fail(429, 'rate_limited');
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
    const key = tokenKey(token);
    if (!key) {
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
    } else if (!grant.replay && !grant.playToEnd) {
      capabilities.delete(key);
    }
    return {
      source: grant.source,
      startSec: grant.startSec, durationSec: grant.durationSec, playToEnd: grant.playToEnd,
      buffered: !grant.playToEnd && !loadingAhead && play && buffered && grant.prefetched,
      onFirstByte() {
        if (loadingAhead) {
          grant.prefetched = true;
          if (grant.source.identify && grant.playToEnd && !grant.round.anchors.has(grant.required))
            grant.round.anchors.set(grant.required, now());
          return;
        }
        if (grant.required !== null && !grant.round.consumed && !grant.round.anchors.has(grant.required)) {
          grant.round.anchors.set(grant.required, now());
        }
      },
    };
  }

  function submit(round, input, owner, run, persist) {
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

    const identify = round.config.mode?.startsWith('identify-');
    if (identify && (round.issuedAt == null || at < round.issuedAt)) fail(409, 'round_not_running');
    const noMedia = round.question.picked.length > 0 && round.question.picked.every(row => row.source?.identify && !row.source.asset);
    const anchored = noMedia || round.anchors.size === round.question.correct.length;
    const audioAt = noMedia ? round.issuedAt : anchored ? Math.max(...round.anchors.values()) : 0;
    const measuredMs = anchored ? Math.max(0, at - audioAt) : round.answerLimitMs;
    // An empty answer is the timer's timeout signal. Once the listening
    // window itself has elapsed, accept it immediately and record the exact
    // configured duration; transport grace applies only to answer packets.
    const timed = round.answerLimitMs > 0;
    const press = timed && anchored && picked.length && Number.isFinite(input.answerMs) &&
      input.answerMs >= minimumAnswerMs && input.answerMs <= round.answerLimitMs;
    const late = timed && at > hardDeadline(round);
    // The active nonce still identifies the answer after a network outage.
    // A client timestamp alone cannot extend the competitive scoring window.
    const expired = timed && (!picked.length
      ? (anchored ? measuredMs >= round.answerLimitMs : at >= round.issuedAt + round.answerLimitMs)
      : late && (identify || !press));
    const stepMs = round.public.clue?.stepMs;
    const exposedMs = stepMs ? round.maxExposedStep * stepMs : 0;
    const inputMs = press
      ? Math.min(round.answerLimitMs, Math.max(measuredMs - networkGrace, Math.round(input.answerMs)))
      : !picked.length && expired ? round.answerLimitMs : measuredMs;
    const elapsedMs = Math.max(exposedMs, inputMs);
    const partial = expired && !picked.length && round.question.correct.length === 2 &&
      typeof input.partial === 'string' && (round.config.answerMode === 'choice'
        ? round.question.options.some(o => o.id === input.partial) : /^[a-z0-9_-]{1,64}$/i.test(input.partial));
    if (!picked.length && !expired) fail(409, 'round_still_open');
    const rejection = !picked.length ? null : !anchored ? (identify ? 'image_required' : 'audio_required') :
      timed && (elapsedMs < minimumAnswerMs || identify && measuredMs < minimumAnswerMs) ? 'answer_too_fast' :
        expired ? 'answer_late' : null;
    const ordered = round.question.orderedMatch || round.config.mode === 'identify-match';
    const correct = Boolean(picked.length && !rejection && round.question.correct.every((answer, i) =>
      ordered ? picked[i] === answer.id : picked.includes(answer.id)));
    const result = round.pendingResult ?? { correct, elapsedMs, rejection,
      ...(round.config.mode === 'identify-history' ? { stage:stepMs ? historyStep(elapsedMs, stepMs) : round.maxExposedStep } : {}),
      answers: expired ? (partial ? [input.partial] : []) : picked, timedOut: expired };
    if (persist) {
      round.pendingResult = result;
      if (late && press && run) run.ranked = false;
      persist(result);
      delete round.pendingResult;
    }
    round.consumed = true;
    revoke(round);
    if (result.rejection && result.rejection !== 'answer_late') flag(owner, result.rejection, { elapsedMs: result.elapsedMs }, run);
    if (timed && result.answers.length && !result.rejection && run) {
      run.fastTimes = result.elapsedMs < 350 ? [...(run.fastTimes ?? []), result.elapsedMs].slice(-5) : [];
      if (run.fastTimes.length === 5 && Math.max(...run.fastTimes) - Math.min(...run.fastTimes) <= 20) {
        flag(owner, 'mechanical_timing', { elapsedMs: result.elapsedMs }, run);
      }
    }
    round.result = result;
    return result;
  }

  function sweep() {
    const at = now();
    for (const [key, slot] of traffic) if (slot.until <= at) traffic.delete(key);
    for (const [key, grant] of capabilities) if (grant.expires <= at) capabilities.delete(key);
  }
  return { compare, refreshMedia, issue, exposeClue, activate, activatePrepared, prepared, claim, submit, reveal, replay, flag, revoke, renew, sweep, limited };
}

module.exports = { commonWindows, playbackWindow, createGuard, createDeck, shuffle, randomId, answerLimit, scoringElapsed };
