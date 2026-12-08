const { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } = require('node:crypto');
const { fail } = require('./battle-store');

const tokenLifetime = 120_000;
const networkGrace = 750;
const audioLoadGrace = 8000;
const minimumAnswerMs = 180;
const randomId = () => randomBytes(18).toString('base64url');

function shuffle(items) {
  const copies = [...items];
  for (let i = copies.length - 1; i > 0; i--) {
    const other = randomInt(i + 1);
    [copies[i], copies[other]] = [copies[other], copies[i]];
  }
  return copies;
}

function createDeck(rows, config, dual) {
  const answers = [...new Map(rows.map(({ id, label }) => [id, { id, label }])).values()];
  if (answers.length < (config.answerMode === 'choice' ? 4 : dual ? 2 : 1)) fail(409, 'pool_unavailable');
  const groups = new Map();
  const groupKey = row => config.mode === 'chara-solo' ? row.group || row.id : '';
  for (const row of rows) {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const sourceKey = row => row.source.track ?? row.source.file;
  const groupOf = row => groups.get(groupKey(row));
  const pool = dual ? rows.filter(row => groupOf(row).some(other =>
    other.id !== row.id && sourceKey(other) !== sourceKey(row))) : rows;
  if (!pool.length) fail(409, 'dual_pool_unavailable');
  let bag = [];
  let previous = null;
  return () => {
    if (!bag.length) bag = shuffle(pool);
    const different = bag.findIndex(row => row.id !== previous);
    const [first] = bag.splice(Math.max(0, different), 1);
    previous = first.id;
    const picked = dual ? shuffle([first, shuffle(groupOf(first).filter(row =>
      row.id !== first.id && sourceKey(row) !== sourceKey(first)))[0]]) : [first];
    const correct = picked.map(row => ({ id: row.id, label: row.label }));
    const distractors = shuffle(answers.filter(row => !correct.some(answer => answer.id === row.id)));
    if (config.mode === 'chara-solo' && config.answerMode === 'choice') {
      const sameSong = new Set(groupOf(first).map(row => row.id));
      distractors.sort((a, b) => Number(sameSong.has(b.id)) - Number(sameSong.has(a.id)));
    }
    return {
      id: randomUUID(), picked, correct,
      options: config.answerMode === 'choice' ? shuffle([...correct, ...distractors.slice(0, 4 - correct.length)]) : [],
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

  function mint(round, source, required, replay = false) {
    const key = randomId();
    capabilities.set(key, { round, source, required, replay,
      expires: (replay ? now() : round.issuedAt) + tokenLifetime });
    if (!replay) round.capabilities.set(required, key);
    return key + '.' + sign(key);
  }

  function reveal(round, detail) {
    if (!round.consumed) fail(409, 'round_still_open');
    return detail(round.config.mode, round.question, source => mint(round, source, null, true));
  }

  function issue(question, config, owner, nonce) {
    const issuedAt = now();
    const round = { question, config, owner, nonce, issuedAt, anchors: new Map(), capabilities: new Map(),
      renewed: new Set(), consumed: false };
    const audioTokens = question.picked.map((row, index) => mint(round, row.source, index));
    const okeToken = question.picked.find(row => row.oke)?.oke;
    round.public = {
      questionId: question.id, roundNonce: nonce, options: question.options,
      answerCount: question.correct.length, audioToken: audioTokens[0], audioTokens,
      ...(okeToken ? { okeToken: mint(round, okeToken, null) } : {}),
      segment: config.segment, issuedAt, deadlineAt: hardDeadline(round),
    };
    return round;
  }

  function hardDeadline(round) {
    return round.issuedAt + audioLoadGrace + round.config.timeLimit * 1000 + networkGrace;
  }

  function revoke(round) {
    if (!round) return;
    for (const key of round.capabilities.values()) capabilities.delete(key);
  }

  function renew(round, input) {
    if (!round || round.consumed || now() > hardDeadline(round) ||
        input.questionId !== round.question.id || input.roundNonce !== round.nonce) fail(409, 'stale_round');
    const index = input.track === 'oke' ? null : input.track ?? 0;
    const source = index === null ? round.question.picked.find(row => row.oke)?.oke :
      Number.isInteger(index) && round.question.picked[index]?.source;
    if (!source) fail(400, 'invalid_audio_track');
    if (round.renewed.has(index)) fail(429, 'rate_limited');
    round.renewed.add(index);
    capabilities.delete(round.capabilities.get(index));
    const audioToken = mint(round, source, index);
    if (index === null) round.public.okeToken = audioToken;
    else {
      round.public.audioTokens[index] = audioToken;
      round.public.audioToken = round.public.audioTokens[0];
    }
    return { audioToken };
  }

  function claim(token, owner) {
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
    if (!grant.replay) capabilities.delete(key);
    return {
      source: grant.source,
      onFirstByte() {
        if (grant.required !== null && !grant.round.consumed && !grant.round.anchors.has(grant.required)) {
          grant.round.anchors.set(grant.required, now());
        }
      },
    };
  }

  function submit(round, input, owner, run) {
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
    const elapsedMs = anchored ? Math.max(0, at - audioAt) : round.config.timeLimit * 1000;
    const expired = at > hardDeadline(round) || (anchored && elapsedMs > round.config.timeLimit * 1000 + networkGrace);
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
    const correct = Boolean(picked.length && !rejection && round.question.correct.every(answer => picked.includes(answer.id)));
    return { correct, elapsedMs, rejection, answers: picked, timedOut: expired && !picked.length };
  }

  function sweep() {
    const at = now();
    for (const [key, slot] of traffic) if (slot.until <= at) traffic.delete(key);
    for (const [key, grant] of capabilities) if (grant.expires <= at) capabilities.delete(key);
  }
  return { issue, claim, submit, reveal, flag, revoke, renew, sweep, limited };
}

module.exports = { createGuard, createDeck, shuffle, randomId };
