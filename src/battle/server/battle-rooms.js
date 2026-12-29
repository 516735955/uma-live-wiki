const { randomInt } = require('node:crypto');
const { configFrom, fail } = require('./battle-store.js');
const { createDeck, randomId, answerLimit, scoringElapsed } = require('./battle-anti-cheat.js');
const { timeLimitsFor } = require('../../web/frontend/identify/rules.js');

const idleRoomMs = 30 * 60_000;
const prepareWaitMs = 16_000;
const startLeadMs = 700;
const revealMs = 3200;
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const horseLengthMeters = 2.5;
const baseRoundMeters = 200;
const speedBudget = 69;
const streakBudget = 30;
const sample = (min, max) => min + (max - min) * randomInt(1_000_001) / 1_000_000;

const { publicAbility, distanceFor, displayAbility, identifyGroup } = require('../../web/frontend/battle/rating-and-achievements.js');
// First 3★ cards in https://github.com/mee1080/umasim/blob/master/data/chara.txt
const initialStats = require('../../shared/tool-data/battle-coach-stats.json');
const practiceDefaults = { foreveryoung: [94,95,97,83,81], marchelorraine: [82,90,92,98,88] };
const botLabels = ['速度', '耐力', '力量', '根性', '智力'];

function botAbility(id) {
  const stats = initialStats[id] ?? practiceDefaults[id] ?? [90,90,90,90,90];
  // Keep the card's relative strengths in the lower half of career grade C.
  const spread = Math.max(25, ...stats.map(n => Math.abs(n - 90)));
  const scores = stats.map(n => 272 + Math.round((n - 90) * 27 / spread));
  const mean = Math.round(scores.reduce((sum, n) => sum + n, 0) / scores.length);
  const [speed, stamina, power, guts, wisdom] = scores;
  // Song, Solo, voice and chorus favour different pairs of the original stats.
  const affinity = [power + speed, speed + guts, wisdom * 2, stamina + guts];
  const dimensions = scores.map((value, i) => ({
    label: botLabels[i], tested: true, value,
    parts: affinity.map(n => 100 + n - 2 * mean),
  }));
  return displayAbility(dimensions, mean);
}

function planBotAnswer(bot, question, config, index, roll = sample) {
  // Song credits may include performers who aren't shown on the stage. Match
  // questions are ordered triples, so a bot owns the prompt when it appears
  // in any of the three answer positions.
  const own = question.clue ? (Array.isArray(question.item.answer)
    ? question.item.answer.includes(bot.characterId) : question.item.answer === bot.characterId) : config.mode === 'song'
    ? question.picked.some(row => row.detail?.character_ids?.includes(bot.characterId))
    : question.correct.some(answer => answer.id === bot.characterId);
  const expected = question.correct.map(answer => answer.id);
  if (config.mode === 'identify-history') {
    const ratio = own ? roll(.13, .38) : roll(.24, .94);
    const elapsedMs = Math.round(answerLimit(config) * 1000 * ratio);
    // Later clues narrow the field, with less help from the blind roster.
    const stage = Math.min(4, Math.floor(ratio * 5));
    const chance = [.25, .38, .55, .70, .85][stage] - (config.answerMode === 'blind' ? .18 : 0);
    const correct = own || roll(0, 1) < chance;
    const others = question.item.choices.filter(id => id !== expected[0]);
    const answers = correct ? expected : [others[Math.min(others.length - 1, Math.floor(roll(0, others.length)))]];
    return { correct, elapsedMs, stage, rejection:null, timedOut:false, answers };
  }
  let correct = own;
  let elapsedMs;
  if (own) {
    // Allow for the room's 250 ms update interval.
    elapsedMs = Math.round(roll(420, 700));
  } else {
    // Room Solo questions have play=race too. Only multi-answer prompts are duets.
    const part = question.clue ? identifyGroup(config.mode) : config.mode === 'song' ? 0 : config.mode === 'chara-voice' ? 2 :
      config.mode === 'chorus' || question.correct.length > 1 ? 3 : 1;
    const [speed, stamina, power, guts, wisdom] = bot.ability.dimensions.map(d =>
      Math.max(-1, Math.min(1, (d.parts[part] - 113) / 55)));
    const fatigue = (index - 1) / Math.max(1, config.count - 1) * (1 - .55 * stamina);
    const recovery = index > 1 && !bot.streak ? .025 * guts : 0;
    const accuracy = .415 + .045 * power + .035 * wisdom - .042 * fatigue + recovery;
    correct = roll(0, 1) < Math.min(.46, accuracy);
    const ratio = roll(.845, .89) - .017 * speed + .007 * fatigue;
    elapsedMs = Math.round(answerLimit(config) * 1000 * ratio);
  }
  let answers = correct ? expected : [];
  if (question.orderedMatch) {
    elapsedMs = Math.round(answerLimit(config) * 1000 * (own ? roll(.31, .56) : roll(.52, .94)));
    // A wrong pairing still assigns three different writers, including in blind play.
    if (!correct) {
      const i = Math.min(2, Math.floor(roll(0, 3))), j = (i + 1) % 3;
      answers = expected.slice();
      [answers[i], answers[j]] = [answers[j], answers[i]];
    }
  }
  return { correct, elapsedMs, rejection: null, timedOut: false, answers };
}

function nickname(value) {
  const clean = typeof value === 'string' ? value.trim() : '';
  return require('../../web/frontend/nickname.js').nicknamePattern.test(clean) ? clean : '游客';
}


function formatMarginLabel(gapMeters) {
  const lengths = gapMeters / horseLengthMeters;
  if (!(lengths > 0)) return '';
  if (lengths > 10) return '大差';
  if (lengths < 0.1) return '鼻差';
  if (lengths < 0.2) return '头差';
  if (lengths < 0.375) return '颈差';
  if (lengths < 0.625) return '1/2马身';
  if (lengths < 0.875) return '3/4马身';
  return Math.max(1, Math.round(lengths * 2) / 2) + '马身';
}

function createRooms({ store, guard, now, identifyProvider, identify = false }) {
  const rooms = new Map();
  const membership = new Map();
  let publicRooms;
  const unsaved = new Set();

  function roomSettings(input, base = {}) {
    const kind = input.kind ?? 'race';
    const capacity = input.capacity ?? base.capacity ?? 4;
    if (kind !== 'race' || !Number.isInteger(capacity) || capacity < 2 || capacity > 4) {
      fail(400, 'invalid_room_config');
    }
    for (const key of ['listed', 'open']) {
      if (input[key] !== undefined && typeof input[key] !== 'boolean') fail(400, 'invalid_room_config');
    }
    const config = configFrom({ ...input, play: 'race' }, base.config);
    if (Boolean(/^identify-[a-z0-9_-]+$/i.test(config.mode)) !== identify) fail(400, 'invalid_room_config');
    const validRoomLimits = identify ? timeLimitsFor(config.mode, true) : [5, 10];
    if (!validRoomLimits.includes(config.timeLimit) || ![10, 30].includes(config.count)) fail(400, 'invalid_room_config');
    return { kind, capacity, config, goalMeters: config.count * baseRoundMeters + speedBudget + streakBudget,
      listed: base.legacyPractice ? false : (input.listed ?? base.listed ?? true),
      open: base.legacyPractice ? false : (input.open ?? base.open ?? true) };
  }

  const players = room => [...room.members.values()].filter(member => member.role === 'player');
  const humans = room => players(room).filter(member => !member.bot);
  const botEntry = room => [...room.members].find(([, member]) => member.bot);

  function summary(room) {
    return { code: room.code, kind: room.kind, capacity: botEntry(room) ? players(room).length : room.capacity, config: room.config, status: room.status,
      practice: room.practice, ranked: room.ranked, hasBot: Boolean(botEntry(room)), goalMeters: room.goalMeters,
      listed: room.listed, open: room.open, players: players(room).length,
      spectators: room.members.size - players(room).length };
  }

  function personalSnapshot(room, owner) {
    const self = room.members.get(owner.key);
    if (!self) fail(403, 'room_membership_required');
    if (room.config.mode === 'identify-history' && room.phase === 'playing' && !self.result)
      guard.exposeClue(self.round);
    return {
      clientId:self.id, awards:self.awards,
      question: room.status === 'running' && (self.role === 'spectator' || !self.result)
        ? self.round?.public ?? null : null,
      answerStatus: self.result?.rejection ?? null,
      lastResult: self.lastResult ?? null,
      personalReviews: identify && room.status === 'finished' ? self.personalReviews : undefined,
    };
  }

  function snapshot(room, owner, compact = false) {
    return {...sharedSnapshot(room,compact), ...personalSnapshot(room,owner)};
  }

  function sharedSnapshot(room, compact) {
    const standings = room.finalStandings ?? players(room).sort((a, b) => b.meters - a.meters);
    const roster = players(room);
    const people = [...standings, ...[...room.members.values()].filter(person => person.role === 'spectator')];
    return {
      ...summary(room), version: room.version, phase: room.phase ?? room.status, serverTime: now(),
      matchId:room.matchId, reconnectUntil:room.reconnectUntil,
      finishReason: room.finishReason ?? null,
      hostId: room.members.get(room.host)?.id ?? null,
      round: room.index, roundCount: room.config.count, deadlineAt: room.deadline ?? null,
      startAt: room.phase === 'playing' ? room.startAt : null,
      answerLimitSec: answerLimit(room.config),
      revealUntil: room.revealUntil ?? null,
      lanes: people.map(person => {
        const racing = person.role === 'player';
        const gap = racing ? Math.round((standings[0].meters - person.meters) * 100) / 100 : 0;
        return {
          id: person.id, name: person.name, role: person.role, ready: person.ready,
          ...(racing && room.status==='waiting' ? {ability:person.ability,guest:!person.owner.accountId && !person.bot} : {}),
          mediaReady: Boolean(person.mediaReady), mediaFailed: Boolean(person.mediaFailed),
          seat: person.seat ?? roster.indexOf(person), offline:person.offline != null, avatarUrl: person.avatarUrl, favoriteCharacterId: person.favoriteCharacterId, characterId: person.characterId,
          isBot: Boolean(person.bot), ...(person.bot ? {
            botTag: '陪练', avatar: person.avatarUrl, companionId: person.characterId,
          } : {}),
          meters: person.meters, streak: person.streak, deltaMeters: person.deltaMeters, spurt: person.spurt,
          place: racing ? 1 + standings.filter(other => other.meters > person.meters).length : null,
          behindLengths: racing ? gap / horseLengthMeters : null, behindLabel: formatMarginLabel(gap),
          tied: room.history.length > 0 && racing && standings.some(other => other !== person && other.meters === person.meters),
          answerOrder: person.answerOrder || null,
          answered: room.status === 'running' && Boolean(person.result),
        };
      }),
      lastRound: room.lastRound ?? null, roundHistory: compact && room.status === 'running' ? undefined : room.history ?? [], winner: room.winner ?? null,
    };
  }

  function publish(room) {
    if (room.status !== 'running') publicRooms = null;
    room.version++;
    // Serialize the standings and reveal once per event, keeping each listener's
    // audio grants, submitted answer and awards in a separate suffix.
    let prefix;
    for (const [response, owner] of room.listeners) {
      if (!room.members.has(owner.key)) {
        response.end('event: removed\ndata: {}\n\n');
        room.listeners.delete(response);
      } else if (response.writableLength < 128 * 1024) {
        prefix ??= 'id: ' + room.version + '\nevent: room\ndata: ' + JSON.stringify(sharedSnapshot(room,true)).slice(0,-1) + ',';
        try { response.write(prefix + JSON.stringify(personalSnapshot(room,owner)).slice(1) + '\n\n'); }
        catch { try { response.destroy(); } catch {} }
      } else {
        try { response.destroy(); } catch {}
      }
    }
  }

  function get(code, owner, clientId) {
    const room = rooms.get(String(code ?? '').trim().toUpperCase());
    if (!room) fail(404, 'room_not_found');
    if (!room.members.has(owner.key)) fail(403, 'room_membership_required');
    const member = room.members.get(owner.key);
    if (clientId && member.id !== clientId) fail(403, 'room_membership_required');
    const changed = member.owner.accountId !== owner.accountId;
    if (changed && room.status === 'running') member.switched = true;
    const updated = changed || owner.accountId && (owner.account?.nickname !== member.owner.account?.nickname ||
      owner.account?.avatarUrl !== member.owner.account?.avatarUrl ||
      owner.account?.favoriteCharacterId !== member.owner.account?.favoriteCharacterId);
    if (updated) {
      const favorite = favoriteFor(owner, {});
      if (changed) {
        member.ability = owner.accountId && member.role === 'player' ? publicAbility(store.ability(owner.accountId)) : null;
        member.awards = [];
      }
      member.name = nickname(owner.account?.nickname);
      member.avatarUrl = owner.account?.avatarUrl || '';
      member.favoriteCharacterId = favorite;
      if (room.status === 'waiting') member.characterId = favorite || store.randomCharacter(botEntry(room)?.[1].characterId);
      member.owner = owner;
    }
    member.seenAt = room.touchedAt = now();
    if (member.offline != null) {
      member.offline = null;
      if (!changed && room.status==='waiting' && member.role==='player' && owner.accountId)
        member.ability=publicAbility(store.ability(owner.accountId));
      if (!humans(room).some(p => p.offline != null)) room.reconnectUntil = null;
      publish(room);
    } else if (updated) publish(room);
    return room;
  }

  function favoriteFor(owner, input) {
    return store.stageFavorite(owner.account || owner.accountId ? owner.account?.favoriteCharacterId : input.guestFavorite);
  }

  function currentRoom(owner) {
    const room = rooms.get(membership.get(owner.key));
    return room?.members.has(owner.key) ? room : null;
  }

  function priorResults(owner) {
    const previous = currentRoom(owner);
    if (previous && previous.status !== 'finished') fail(409, 'already_in_room');
    return previous;
  }

  // Keep rematch and review available until the new seat has actually been secured.
  function moveSeat(owner, previous, room) {
    if (previous) remove(previous, owner.key);
    membership.set(owner.key, room.code);
  }

  function create(input, owner, legacyPractice = false) {
    const previous = priorResults(owner);
    if (rooms.size >= 500 || guard.limited('room-create:' + owner.ip, 20, 60_000)) fail(429, 'rate_limited');
    const settings = roomSettings(input, { legacyPractice });
    let code;
    do { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); }
    while (rooms.has(code));
    const room = { ...settings, code, host: owner.key, members: new Map(), listeners: new Map(), status: 'waiting',
      legacyPractice, practice: legacyPractice, ranked: !legacyPractice,
      viewers: new Set(), redraws: 0, version: 0, index: 0, history: [], touchedAt: now() };
    const favorite = favoriteFor(owner, input);
    const bot = legacyPractice ? pickBot(room, [favorite]) : null;
    addMember(room, owner, input.nickname, 'player', null, favorite, bot?.id);
    if (bot) addBot(room, bot);
    if (owner.accountId && !legacyPractice) store.syncProfile(owner.accountId, profile => {
      profile.stats.roomsHosted = (profile.stats.roomsHosted || 0) + 1;
      return profile;
    });
    rooms.set(code, room);
    moveSeat(owner, previous, room);
    return room;
  }

  function recordSpectator(room, owner) {
    if (!owner.accountId || room.viewers.has(owner.accountId)) return;
    store.syncProfile(owner.accountId, profile => {
      profile.stats.spectated = (profile.stats.spectated || 0) + 1;
      profile.stats.roomVisitsRecorded = true;
      return profile;
    });
    room.viewers.add(owner.accountId);
  }

  function addMember(room, owner, name, role, character = null, favoriteCharacterId = null, excludeId) {
    const bot = Boolean(character);
    const { avatarUrl = '' } = owner.account || {};
    const botId = excludeId ?? botEntry(room)?.[1].characterId;
    const member = {
      id: randomId(), seenAt: now(), owner, name: character?.name ?? nickname(owner.account?.nickname || name), role, ready: bot,
      ability: bot ? botAbility(character.id) :
        (!bot && role==='player' && owner.accountId ? publicAbility(store.ability(owner.accountId)) : null),
      avatarUrl: character?.avatar ?? avatarUrl, favoriteCharacterId,
      characterId: character?.id ?? favoriteCharacterId ?? store.randomCharacter(botId),
      meters: 0, deltaMeters: 0, spurt: false, streak: 0, ranked: !room.practice,
      bot, mediaReady: bot, mediaFailed: false,
    };
    if (role === 'spectator' && room.status === 'running') {
      member.round = guard.issue(room.question, room.config, owner, room.index, true);
      const active = humans(room).find(p => p.round?.issuedAt != null);
      if (active) guard.activate(member.round, active.round.issuedAt);
    }
    if (role === 'spectator' && room.status === 'running') recordSpectator(room, owner);
    room.members.set(owner.key, member);
    publicRooms = null;
    publish(room);
  }

  function pickBot(room, extra = []) {
    return store.botCharacter(new Set([...extra, ...[...room.members.values()].map(member => member.characterId)]));
  }

  function addBot(room, character) {
    if (botEntry(room)) return;
    if (players(room).length !== 1 || room.members.size >= 4) fail(409, 'room_closed_or_full');
    const identity = character ?? pickBot(room);
    room.practice = true;
    room.ranked = false;
    addMember(room, { key: 'bot:' + room.code }, identity.name, 'player', identity);
  }

  function join(input, owner) {
    if (guard.limited('room-join:' + owner.ip, 60, 60_000)) fail(429, 'rate_limited');
    const room = rooms.get(String(input.room ?? '').trim().toUpperCase());
    if (!room) fail(404, 'room_not_found');
    if (Boolean(/^identify-[a-z0-9_-]+$/i.test(room.config.mode)) !== identify) fail(404, 'room_not_found');
    if (room.members.has(owner.key)) return get(room.code,owner);
    if (room.status === 'finished') fail(409, 'room_closed_or_full');
    const previous = priorResults(owner);
    const role = input.spectator === true ? 'spectator' : 'player';
    if (!room.open || room.members.size >= 4 ||
        (role === 'player' && (room.status !== 'waiting' || players(room).length >= room.capacity || botEntry(room))))
      fail(409, 'room_closed_or_full');
    addMember(room, owner, input.nickname, role, null, favoriteFor(owner, input));
    moveSeat(owner, previous, room);
    room.touchedAt = now();
    return room;
  }

  function remove(room, key, batch = false) {
    const person = room.members.get(key);
    if (person?.round) guard.revoke(person.round);
    room.members.delete(key);
    publicRooms = null;
    membership.delete(key);
    if (person?.bot && room.status === 'waiting') {
      room.practice = room.legacyPractice;
      room.ranked = !room.practice;
    }
    if (room.host === key) room.host = room.status === 'waiting' ? null :
      (humans(room).find(p=>p.offline==null) || humans(room)[0])?.owner.key;
    if (!room.host) {
      for (const member of room.members.values()) {
        membership.delete(member.owner.key);
        guard.revoke(member.round);
      }
      room.members.clear();
      rooms.delete(room.code);
    } else if (!batch && person && room.status === 'running' && person.role === 'player') {
      if (humans(room).length < 2) {
        room.finishReason = 'not_enough_players';
        room.ranked = false;
        finish(room,null);
      }
      else if (room.phase === 'playing' && humans(room).every(member => member.result)) settle(room);
      else advance(room);
    }
    publish(room);
  }

  function start(room) {
    const lineup = players(room);
    if (lineup.length < 2) fail(409, 'not_enough_players');
    if (lineup.some(person => person.id !== room.members.get(room.host)?.id && !person.ready)) fail(409, 'players_not_ready');
    const identifyMode = /^identify-[a-z0-9_-]+$/i.test(room.config.mode);
    room.deck = identifyMode ? identifyProvider().deck({ ...room.config, play: 'standard' }) : createDeck(
      store.pool(room.config), { ...room.config, play: 'standard' }, room.config.mode === 'song' ? [] : store.umaAnswers());
    room.matchId = randomId();
    for (const [seat,person] of lineup.entries()) {
      person.seat = seat;
      person.ledEvery = true;
      if (person.owner.accountId) person.beforeAwards = require('./battle-records.js').honors(store.profile(person.owner.accountId), identify);
    }
    for (const member of room.members.values()) {
      if (member.role === 'spectator') recordSpectator(room, member.owner);
    }
    room.status = 'running';
    publicRooms = null;
    nextRound(room);
  }

  function nextRound(room) {
    const question = room.deck([room.previousWork].filter(Boolean));
    room.question = question;
    room.index++;
    for (const person of room.members.values()) {
      guard.revoke(person.round);
      person.answerOrder = null;
      person.result = null;
      person.mediaReady = person.bot;
      person.mediaFailed = false;
      person.round = person.bot ? null : guard.issue(question, room.config, person.owner, room.index, true);
    }
    room.phase = 'preparing';
    room.prepareDeadline = now() + prepareWaitMs;
    room.deadline = null;
    room.reconnectUntil = null;
    publish(room);
  }

  function startPrepared(room) {
    if (room.phase !== 'preparing') return;
    const racers = humans(room);
    if (racers.some(p => p.mediaFailed || !p.mediaReady || !guard.prepared(p.round))) {
      return redraw(room);
    }
    // Give every prepared client the same future playback instant, including
    // the client whose ready request completed the group.
    const at = Math.max(now() + startLeadMs, room.revealUntil || 0);
    room.startAt = at;
    for (const person of racers) guard.activatePrepared(person.round, at);
    for (const person of room.members.values()) {
      if (person.role === 'spectator' && person.round) guard.activate(person.round, at);
    }
    room.phase = 'playing';
    if (room.config.mode === 'identify-history') room.clueStep = 0;
    const bot = botEntry(room)?.[1];
    room.botAnswer = bot ? planBotAnswer(bot, room.question, room.config, room.index) : null;
    // Allow the last press one second in transit. The input clock itself
    // stays fixed, and a fully answered room still settles immediately.
    room.deadline = at + answerLimit(room.config) * 1000 + 1000;
    publish(room);
  }

  function finish(room, winner) {
    room.status = room.phase = 'finished';
    room.deck = null;
    room.winner = winner;
    room.reconnectUntil = null;
    room.touchedAt = now();
    room.finalStandings = players(room).map(person => ({ ...person, round: null, result: null }))
      .sort((a, b) => b.meters - a.meters);
    if (room.ranked && !room.finishReason && room.index === room.config.count && room.history.length === room.config.count) {
      for (const person of players(room)) {
        if (person.switched || !person.owner.accountId) continue;
        saveResult(room, person, room.touchedAt);
      }
    }
    room.deadline = null;
    for (const member of room.members.values()) if (member.round) guard.revoke(member.round);
  }

  function saveResult(room, person, at, attempt = 0) {
    try {
      require('./battle-records.js').finishRoom(store, room, person, at);
    } catch (error) {
      // Keep failed writes independent of other players and the shared tick.
      if (attempt >= 3 || unsaved.size >= 128) {
        console.error('[battle] room archive failed', error.code || error.name);
        return;
      }
      const snapshot = { ...room, members: null, listeners: null };
      const participant = { ...person };
      const timer = setTimeout(() => {
        unsaved.delete(timer);
        saveResult(snapshot, participant, at, attempt + 1);
      }, 1000 * 2 ** attempt);
      unsaved.add(timer);
      timer.unref();
    }
  }

  function redraw(room) {
    if (++room.redraws >= 3) {
      room.finishReason = identify ? 'image_unavailable' : 'audio_unavailable';
      finish(room, null);
      return publish(room);
    }
    room.index--;
    return nextRound(room);
  }

  function settle(room) {
    const lineup = players(room);
    const mediaFailureCode = identify ? 'image_unavailable' : 'audio_unavailable';
    const mediaFailures = lineup.filter(person => person.result?.rejection === mediaFailureCode);
    if (mediaFailures.length && lineup.every(person => person.bot || person.result?.rejection === mediaFailureCode)) {
      return redraw(room);
    }
    const limit = answerLimit(room.config);
    const bot = lineup.find(person => person.bot);
    if (bot && room.botAnswer) {
      bot.result = room.botAnswer;
      bot.answerOrder = 1 + Math.max(0, ...lineup.map(p => p.answerOrder || 0));
      room.botAnswer = null;
    }
    room.previousWork = room.question.work;
    room.redraws = 0;
    const previousBest = Math.max(...lineup.map(p=>p.meters));
    // Each settled question has a single public reveal, including a round where nobody answered.
    const identifyMode = /^identify-[a-z0-9_-]+$/i.test(room.config.mode);
    const revealDetail = identifyMode
      ? (mode, question) => identifyProvider().detail(mode, question)
      : store.detail;
    const raw = revealDetail(room.config.mode, room.question, () => null);
    const { replayToken, replayTokens, ...historyDetail } = raw;
    // The shared reveal has no player's picks. Each seat receives its own
    // positional result, and archives reconstruct it from that seat's picks.
    if (room.question.orderedMatch) delete historyDetail.pairResults;
    if (identifyMode) room.question.archivedDetail = historyDetail;
    (room.reviewQuestions ??= new Map()).set(room.index, room.question);
    const outcomes = lineup.map(person => {
      if (!person.bot) guard.revoke(person.round);
      const result = person.result ?? { correct: false, elapsedMs: limit * 1000, timedOut: true, answers: [] };
      person.lastResult = {
        questionId: room.question.id, ...result,
        ...(!person.bot && result.rejection !== mediaFailureCode ? {
          expected: room.question.correct,
          detail: person.result ? guard.reveal(person.round, identifyMode
            ? (mode, question) => identifyProvider().detail(mode, question, result.answers)
            : revealDetail) : raw.pairResults ? raw : historyDetail,
        } : {}),
      };
      (person.picks ??= {})[room.index] = result.answers;
      if (identifyMode && !person.bot) {
        // Only this seat may see its mistakes and the lines it selected.
        const detail = person.lastResult.detail;
        (person.personalReviews ??= {})[room.index] = {
          answers:result.answers, correct:result.correct, timedOut:result.timedOut,
          stage:result.stage, rejection:result.rejection, pairResults:detail?.pairResults,
          alternatives:detail?.alternatives, lines:detail?.type === 'reverse' ? detail.lines : undefined,
        };
      }
      const mediaFailed = result.rejection === mediaFailureCode;
      if (!mediaFailed) person.streak = result.correct ? person.streak + 1 : 0;
      person.spurt = person.streak >= 3;
      person.wasBehind = person.meters < previousBest;
      const scoredElapsed = scoringElapsed(room.config, result.elapsedMs);
      person.deltaMeters = Math.round(distanceFor(!mediaFailed && result.correct, scoredElapsed, limit, person.streak, room.config.count) * 100) / 100;
      person.meters = Math.round((person.meters + person.deltaMeters) * 100) / 100;
      return { id: person.id, name: person.name, answerOrder:person.answerOrder, correct: result.correct, timedOut: Boolean(result.timedOut), rejection: result.rejection ?? null, elapsedMs: result.elapsedMs,
        ...(room.config.mode === 'identify-history' ? { stage:Math.min(4, Math.floor(result.elapsedMs / room.question.clue.stepMs)) } : {}),
        meters: person.deltaMeters, deltaMeters: person.deltaMeters, spurt: person.spurt };
    });
    for (const person of lineup) person.ledEvery &&= lineup.every(p=>p===person || p.meters < person.meters);
    room.lastRound = { round: room.index, options: room.question.options?.map(({id,label,zh}) => ({id,label,zh})), expected: room.question.correct, detail: historyDetail, outcomes };
    room.history.push(room.lastRound);
    room.revealUntil = now() + revealMs;
    if (room.index < room.config.count) return nextRound(room);
    const [first, second] = lineup.sort((a, b) => b.meters - a.meters);
    finish(room, first && first.meters !== second?.meters ? first.id : null);
    publish(room);
  }

  function advance(room) {
    if (room.status !== 'running') return;
    if (room.phase === 'preparing') {
      const disconnected = humans(room).filter(p=>p.offline != null);
      if (disconnected.length) {
        if (!room.reconnectUntil) {
          room.reconnectUntil = now()+30000;
          room.prepareDeadline = Math.max(room.prepareDeadline,room.reconnectUntil+prepareWaitMs);
          publish(room);
        }
        if (now() < room.reconnectUntil) return;
        room.reconnectUntil = null;
        for (const [i, p] of disconnected.entries()) {
          if (room.members.has(p.owner.key)) remove(room, p.owner.key, i < disconnected.length - 1);
        }
        return;
      }
      const lineup = players(room);
      if (lineup.length && lineup.every(person => person.mediaReady || person.mediaFailed) || now() >= room.prepareDeadline) {
        startPrepared(room);
      }
    } else if (room.deadline !== null && now() >= room.deadline) settle(room);
    else if (room.botAnswer && now() >= room.startAt + room.botAnswer.elapsedMs) {
      const bot = botEntry(room)?.[1];
      if (bot) {
        bot.result = room.botAnswer;
        bot.answerOrder = 1;
        publish(room);
      }
      room.botAnswer = null;
    }
  }

  function action(input, owner) {
    const room = get(input.room, owner, input.action === 'kick' ? null : input.clientId);
    advance(room);
    const member = room.members.get(owner.key);
    if (!member) fail(403, 'room_membership_required');
    // During play the client renders the current reveal. Send the full review on finish.
    const view=()=>snapshot(room,owner,input.compact===true);
    const isHost = room.host === owner.key;
    switch (input.action) {
      case 'replay': {
        if (guard.limited('replay:' + owner.key, 120, 60_000)) fail(429, 'rate_limited');
        const question = room.reviewQuestions?.get(input.round);
        if (!question || (room.status !== 'finished' && (room.lastRound?.round !== input.round ||
          room.phase === 'playing' && now() >= room.startAt))) fail(409, 'stale_round');
        const round = { question, config: room.config, owner, consumed: true, nonce: input.round };
        if (input.compareId != null) return store.compare(round,input.compareId,guard);
        return guard.replay(round, { questionId: question.id, roundNonce: input.round });
      }
      case 'ping':
        return {serverTime:now(),version:room.version};
      case 'rematch':
        if (!isHost) fail(403,'host_required');
        if (room.status!=='finished' || room.finishReason) fail(409,'room_not_waiting');
        Object.assign(room,{status:'waiting',phase:'waiting',index:0,history:[],finalStandings:null,
          lastRound:null,reviewQuestions:null,question:null,winner:null,matchId:null,previousWork:null,revealUntil:null,reconnectUntil:null});
        for (const p of room.members.values()) {
          if (p.owner.accountId && p.role==='player') p.ability=publicAbility(store.ability(p.owner.accountId));
          Object.assign(p,{ready:p.bot,switched:false,round:null,result:null,lastResult:null,meters:0,streak:0,spurt:false,deltaMeters:0,
            picks:{},personalReviews:undefined,awards:[],mediaReady:false,mediaFailed:false,seat:undefined,answerOrder:null});
        }
        break;
      case 'leave':
        if (room.status === 'running' && room.index === room.config.count && member.result) fail(409, 'round_not_running');
        remove(room, owner.key);
        return { left: true };
      case 'submit': {
        // A slow acknowledgement may arrive after the last player has
        // advanced the room. Only acknowledge this player's exact prior pick.
        const last = member.lastResult;
        if (member.role === 'player' && last?.answers?.length && last.questionId === input.questionId &&
            room.lastRound?.round === input.roundNonce && Array.isArray(input.answers) &&
            last.answers.length === input.answers.length && last.answers.every((id,i) => input.answers[i] === id))
          return view();
        if (room.status !== 'running' || room.phase !== 'playing' || member.role !== 'player') fail(409, 'round_not_running');
        if (room.startAt > now()) fail(409, 'round_not_running');
        if (identify && room.config.answerMode === 'blind' &&
            (!Array.isArray(input.answers) || !input.answers.every(id => identifyProvider().validAnswer(room.question, id))))
          fail(400, 'invalid_answers');
        member.result = guard.submit(member.round, input, owner, member);
        if (!member.result.timedOut && !member.result.rejection && !member.answerOrder)
          member.answerOrder = 1 + Math.max(0,...players(room).map(p=>p.answerOrder || 0));
        if (humans(room).every(person => person.result)) settle(room);
        else publish(room);
        return view();
      }
      case 'media-ready': {
        if (room.status === 'running' && member.round?.public.questionId === input.questionId &&
            member.round.nonce === input.roundNonce && (member.role === 'spectator' || room.phase === 'playing')) return view();
        if (room.status !== 'running' || room.phase !== 'preparing' || member.role !== 'player') fail(409, 'round_not_running');
        if (input.questionId !== member.round.question.id || input.roundNonce !== member.round.nonce) fail(409, 'stale_round');
        if (!guard.prepared(member.round)) fail(409, 'media_not_ready');
        member.mediaReady = true;
        advance(room);
        if (room.phase === 'preparing') publish(room);
        return view();
      }
      case 'media-failed': {
        if (room.status !== 'running' || member.result || member.role !== 'player') fail(409, 'round_not_running');
        if (input.questionId !== member.round.question.id || input.roundNonce !== member.round.nonce) fail(409, 'stale_round');
        member.mediaFailed = true;
        member.result = { correct: false, elapsedMs: 0, rejection: identify ? 'image_unavailable' : 'audio_unavailable', answers: [], timedOut: false };
        const version = room.version;
        if (room.phase === 'playing' && humans(room).every(person => person.result)) settle(room);
        else advance(room);
        if (room.version === version) publish(room);
        return view();
      }
      case 'open':
        if (!isHost || typeof input.open !== 'boolean') fail(403, 'host_required');
        room.open = input.open;
        publicRooms = null;
        break;
      case 'kick': {
        if (!isHost || room.status === 'running') fail(403, 'host_required');
        const target = [...room.members].find(([key, person]) => key !== owner.key && person.id === input.clientId);
        if (!target) fail(404, 'player_not_found');
        remove(room, target[0]);
        return view();
      }
      default:
        if (room.status !== 'waiting') fail(409, 'room_not_waiting');
        if (input.action === 'add-bot' || input.action === 'remove-bot') {
          if (!isHost) fail(403, 'host_required');
          const existing = botEntry(room);
          if (input.action === 'add-bot' && !existing) addBot(room);
          if (input.action === 'remove-bot' && existing) remove(room, existing[0]);
          return view();
        } else if (input.action === 'configure') {
          if (!isHost) fail(403, 'host_required');
          const settings = roomSettings(input, room);
          if (settings.capacity < players(room).length) fail(409, 'invalid_room_capacity');
          Object.assign(room, settings);
          for (const person of players(room)) person.ready = Boolean(person.bot);
        } else if (input.action === 'start') {
          if (!isHost) fail(403, 'host_required');
          start(room);
          return view();
        } else if (input.action === 'spectate') {
          if (typeof input.spectator !== 'boolean') fail(400, 'invalid_role');
          if (input.spectator && member.role === 'player') {
            if (room.members.size - players(room).length >= 4) fail(409, 'room_closed_or_full');
            if (isHost) fail(409, 'host_required');
            Object.assign(member, { role: 'spectator', ready: false });
          } else if (!input.spectator && member.role === 'spectator') {
            if (players(room).length >= room.capacity || botEntry(room) || (!room.open && !isHost)) fail(409, 'room_closed_or_full');
            Object.assign(member, { role: 'player', ready: false,
              ability: member.owner.accountId ? publicAbility(store.ability(member.owner.accountId)) : null });
          }
        } else if (input.action === 'ready') {
          if (member.role !== 'player' || typeof input.ready !== 'boolean') fail(400, 'invalid_ready');
          if (member.ready === input.ready) return view();
          member.ready = input.ready;
        } else fail(400, 'unknown_room_action');
    }
    publish(room);
    return view();
  }

  function subscribe(code, owner, requestedClient, response) {
    const room = get(code, owner, requestedClient);
    const state = snapshot(room, owner, true);
    const clientId = state.clientId;
    if ([...room.listeners.values()].filter(viewer => viewer.key === owner.key).length >= 2) fail(429, 'rate_limited');
    response.on('error', () => { try { response.destroy(); } catch {} });
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no' });
    response.write('retry: 2000\nid: ' + room.version + '\nevent: room\ndata: ' + JSON.stringify(state) + '\n\n');
    room.listeners.set(response, owner);
    response.on('close', () => {
      room.listeners.delete(response);
      const person = room.members.get(owner.key);
      if (!person || person.id !== clientId || [...room.listeners.values()].some(v=>v.key===owner.key)) return;
      person.offline = now();
      publish(room);
    });
  }

  function tick(heartbeat = false) {
    const at = now();
    for (const room of rooms.values()) {
      advance(room);
      if (room.phase === 'playing' && room.config.mode === 'identify-history') {
        const step = Math.min(4, Math.floor((at - room.startAt) / room.question.clue.stepMs));
        if (step > room.clueStep) {
          room.clueStep = step;
          publish(room);
        }
      }
      if (room.status === 'waiting') {
        for (const viewer of room.listeners.values()) {
          const member = room.members.get(viewer.key);
          if (member) member.seenAt = room.touchedAt = at;
        }
        for (const [key, member] of room.members) {
          if (!member.bot && at - member.seenAt > idleRoomMs) remove(room, key);
        }
        if (!rooms.has(room.code)) continue;
      }
      if (room.status !== 'running' && at - room.touchedAt > idleRoomMs) {
        for (const response of room.listeners.keys()) response.end('event: removed\ndata: {}\n\n');
        for (const key of room.members.keys()) membership.delete(key);
        rooms.delete(room.code);
        publicRooms = null;
      } else if (heartbeat) {
        for (const response of room.listeners.keys()) {
          if (response.destroyed || response.writableEnded || response.writableLength >= 128 * 1024) {
            try { response.destroy(); } catch {}
            continue;
          }
          try { response.write(': heartbeat\n\n'); }
          catch { try { response.destroy(); } catch {} }
        }
      }
    }
  }

  return {
    create: (input, owner, practice = false) => snapshot(create(input, owner, practice === true), owner),
    join: (input, owner) => snapshot(join(input, owner), owner),
    get(code, owner, compact=false) { const room = get(code, owner); advance(room); return snapshot(room, owner, compact); },
    renew(input, owner) {
      const room = get(input.room, owner);
      advance(room);
      if (room.status !== 'running') fail(409, 'round_not_running');
      const round = room.members.get(owner.key)?.round;
      if (!round) fail(409, 'round_not_running');
      return guard.renew(round, input);
    },
    clue(input, owner) {
      const room = get(input.room, owner, input.clientId);
      advance(room);
      const member = room.members.get(owner.key);
      const round = member?.round;
      if (room.status !== 'running' || !round || member.result || input.questionId !== round.question.id ||
          input.roundNonce !== round.nonce) fail(409, 'stale_round');
      return { questionId: round.question.id, roundNonce: round.nonce, clue:guard.exposeClue(round),
        maxExposedStep: round.maxExposedStep };
    },
    recovery: owner => {
      const room = currentRoom(owner);
      return room && room.status !== 'finished' ? summary(room) : null;
    },
    hasRooms: () => rooms.size > 0,
    list() {
      if (publicRooms) return publicRooms;
      publicRooms = [...rooms.values()].filter(room => room.listed && room.status !== 'finished' &&
        Boolean(/^identify-[a-z0-9_-]+$/i.test(room.config.mode)) === identify).map(summary);
      return publicRooms;
    },
    action, subscribe, tick,
    close() {
      for (const timer of unsaved) clearTimeout(timer);
      unsaved.clear();
      for (const room of rooms.values()) for (const response of room.listeners.keys()) response.end();
    },
  };
}

module.exports = { createRooms, distanceFor, formatMarginLabel, nickname, botAbility, planBotAnswer };
