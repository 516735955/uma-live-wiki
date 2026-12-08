const { randomInt } = require('node:crypto');
const { configFrom, fail } = require('./battle-store');
const { createDeck, randomId } = require('./battle-anti-cheat');

const roomTypes = ['race', 'relay', 'duel'];
const idleRoomMs = 30 * 60_000;
const queueMs = 35_000;
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function nickname(value) {
  return (typeof value === 'string' ? value.trim().replace(/[\p{Cc}\p{Cf}]/gu, '') : '').slice(0, 24) || '训练员';
}

function distanceFor(correct, elapsedMs, limit, streak, ace) {
  if (!correct) return 0;
  const speed = Math.round(80 * Math.max(0, 1 - elapsedMs / (limit * 1000)));
  return (120 + speed + (streak >= 3 ? 35 : 0)) * (ace ? 1.5 : 1);
}

function createRooms({ store, guard, now, random = Math.random }) {
  const rooms = new Map();
  const membership = new Map();
  const queue = new Map();

  function roomSettings(input, base = {}) {
    const kind = input.kind ?? base.kind ?? 'race';
    const capacity = input.capacity ?? base.capacity ?? (kind === 'duel' ? 2 : kind === 'relay' ? 4 : 8);
    if (!roomTypes.includes(kind) || !Number.isInteger(capacity) ||
        (kind === 'race' ? capacity < 2 || capacity > 8 : kind === 'duel' ? capacity !== 2 : ![4, 6].includes(capacity))) {
      fail(400, 'invalid_room_config');
    }
    for (const key of ['listed', 'open', 'aiFill']) {
      if (input[key] !== undefined && typeof input[key] !== 'boolean') fail(400, 'invalid_room_config');
    }
    const config = configFrom({ ...input, play: 'race' }, base.config);
    return { kind, capacity, config, listed: input.listed ?? base.listed ?? true,
      open: input.open ?? base.open ?? true, aiFill: input.aiFill ?? base.aiFill ?? false };
  }

  const players = room => [...room.members.values()].filter(member => member.role === 'player');
  const teamCount = (room, team) => players(room).filter(person => person.team === team).length;
  const newMember = (owner, name, role, team) => ({
    id: randomId(), owner, name: nickname(name), role, team,
    ready: false, meters: 0, wins: 0, streak: 0, ranked: true, ai: !owner,
  });

  function summary(room) {
    return { code: room.code, kind: room.kind, capacity: room.capacity, config: room.config, status: room.status,
      listed: room.listed, open: room.open, aiFill: room.aiFill, players: players(room).length,
      spectators: room.members.size - players(room).length };
  }

  function snapshot(room, owner) {
    const self = room.members.get(owner.key);
    const standings = players(room).sort((a, b) => room.kind === 'duel' ? b.wins - a.wins : b.meters - a.meters);
    const people = [...standings, ...[...room.members.values()].filter(person => person.role === 'spectator')];
    return {
      ...summary(room), version: room.version, hostId: room.members.get(room.host)?.id ?? null, clientId: self.id,
      round: room.index, roundCount: room.kind === 'duel' ? 7 : room.config.count, deadlineAt: room.deadline ?? null,
      lanes: people.map((person, index) => ({
        id: person.id, name: person.name, role: person.role, team: person.team, ready: person.ready,
        meters: person.meters, wins: person.wins, streak: person.streak, ai: person.ai,
        ace: room.aces.has(person.id), place: person.role === 'player' ? index + 1 : null,
        behindLengths: person.role === 'player' ? (standings[0].meters - person.meters) / 2.5 : null,
        answered: room.status === 'running' && Boolean(person.result),
      })),
      teams: room.kind === 'relay' ? ['red', 'blue'].map(team => ({
        team, meters: room.teamMeters[team],
      })) : [],
      question: room.status === 'running' && !self.result ? self.round?.public ?? null : null,
      answerStatus: self.result?.rejection ?? null,
      lastResult: self.lastResult ?? null,
      lastRound: room.lastRound ?? null, winner: room.winner ?? null,
    };
  }

  function publish(room) {
    room.version++;
    for (const [response, owner] of room.listeners) {
      if (!room.members.has(owner.key)) {
        response.end('event: removed\ndata: {}\n\n');
        room.listeners.delete(response);
      } else if (response.writableLength < 128 * 1024) {
        response.write('id: ' + room.version + '\nevent: room\ndata: ' + JSON.stringify(snapshot(room, owner)) + '\n\n');
      } else {
        response.destroy();
      }
    }
  }

  function get(code, owner) {
    const room = rooms.get(String(code ?? '').trim().toUpperCase());
    if (!room) fail(404, 'room_not_found');
    if (!room.members.has(owner.key)) fail(403, 'room_membership_required');
    room.touchedAt = now();
    return room;
  }

  function create(input, owner) {
    if (membership.has(owner.key)) fail(409, 'already_in_room');
    if (rooms.size >= 500 || guard.limited('room-create:' + owner.ip, 20, 60_000)) fail(429, 'rate_limited');
    const settings = roomSettings(input);
    let code;
    do { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); }
    while (rooms.has(code));
    const room = { ...settings, code, host: owner.key, members: new Map(), listeners: new Map(), status: 'waiting',
      version: 0, index: 0, aces: new Set(), teamMeters: { red: 0, blue: 0 }, touchedAt: now() };
    rooms.set(code, room);
    addMember(room, owner, input.nickname, 'player');
    return room;
  }

  function targetTeam(room, ownTeam) {
    const red = teamCount(room, 'red') - Number(ownTeam === 'red');
    const blue = teamCount(room, 'blue') - Number(ownTeam === 'blue');
    return red <= blue ? 'red' : 'blue';
  }

  function addMember(room, owner, name, role) {
    const member = newMember(owner, name, role, role === 'player' && room.kind === 'relay' ? targetTeam(room) : null);
    room.members.set(owner.key, member);
    membership.set(owner.key, room.code);
    queue.delete(owner.key);
    publish(room);
  }

  function join(input, owner) {
    if (guard.limited('room-join:' + owner.ip, 60, 60_000)) fail(429, 'rate_limited');
    const room = rooms.get(String(input.room ?? '').trim().toUpperCase());
    if (!room) fail(404, 'room_not_found');
    if (room.members.has(owner.key)) return room;
    if (membership.has(owner.key)) fail(409, 'already_in_room');
    const role = input.spectator === true ? 'spectator' : 'player';
    if (!room.open || (role === 'player' && (room.status !== 'waiting' || players(room).length >= room.capacity)) ||
        (role === 'spectator' && room.members.size - players(room).length >= 4)) fail(409, 'room_closed_or_full');
    addMember(room, owner, input.nickname, role);
    room.touchedAt = now();
    return room;
  }

  function remove(room, key) {
    const person = room.members.get(key);
    guard.revoke(person.round);
    room.members.delete(key);
    membership.delete(key);
    if (room.host === key) room.host = [...room.members].find(([, member]) => !member.ai && member.role === 'player')?.[0] ??
      [...room.members].find(([, member]) => !member.ai)?.[0];
    if (!room.host) {
      for (const member of room.members.values()) guard.revoke(member.round);
      rooms.delete(room.code);
    } else if (room.status === 'running' && person.role === 'player') {
      if (room.kind === 'duel') finish(room, players(room)[0]?.id ?? null);
      else if (players(room).every(member => member.result)) settle(room);
    }
    publish(room);
  }

  function start(room, matched = false) {
    const lineup = players(room);
    if (!matched && lineup.some(person => person.owner.key !== room.host && !person.ready)) fail(409, 'players_not_ready');
    if (lineup.length < 2 || (room.kind === 'duel' && lineup.length !== 2)) fail(409, 'not_enough_players');
    const deck = createDeck(store.pool(room.config), room.config, room.kind === 'duel');
    if (room.kind === 'relay') {
      const size = room.capacity / 2;
      if (!room.aiFill && ['red', 'blue'].some(team => teamCount(room, team) !== size)) fail(409, 'teams_incomplete');
      for (const team of ['red', 'blue']) {
        while (teamCount(room, team) < size) {
          const ai = newMember(null, '特雷森AI' + (teamCount(room, team) + 1), 'player', team);
          room.members.set(ai.id, ai);
        }
      }
    }
    room.deck = deck;
    room.status = 'running';
    nextRound(room);
  }

  function nextRound(room) {
    const question = room.deck();
    room.question = question;
    room.index++;
    room.aces.clear();
    if (room.kind === 'relay') {
      for (const team of ['red', 'blue']) {
        const lineup = players(room).filter(person => person.team === team);
        if (lineup.length) room.aces.add(lineup[Math.floor((room.index - 1) / 3) % lineup.length].id);
      }
    }
    const at = now();
    for (const person of players(room)) {
      person.result = null;
      if (person.ai) {
        const limit = room.config.timeLimit * 1000;
        const elapsedMs = Math.min(limit - 50, Math.round(350 + (random() + random() + random()) * limit / 4.5));
        const chance = (room.config.answerMode === 'blind' ? 0.58 : 0.78) - (room.config.timeLimit === 2 ? 0.13 : 0);
        person.simulated = { at: at + elapsedMs, elapsedMs, correct: random() < chance };
      } else {
        person.round = guard.issue(question, room.config, person.owner, room.index);
      }
    }
    room.deadline = Math.max(...players(room).map(person => person.round?.public.deadlineAt ?? person.simulated.at));
    publish(room);
  }

  function finish(room, winner) {
    room.status = 'finished';
    room.winner = winner;
    room.deadline = null;
    for (const member of players(room)) guard.revoke(member.round);
  }

  function settle(room) {
    const lineup = players(room);
    let roundWinner = null;
    const outcomes = lineup.map(person => {
      guard.revoke(person.round);
      const result = person.result ?? { correct: false, elapsedMs: room.config.timeLimit * 1000 };
      if (!person.ai) {
        person.lastResult = {
          questionId: room.question.id, ...result,
          ...(result.answers?.length && !result.rejection ? {
            expected: room.question.correct, detail: guard.reveal(person.round, store.detail),
          } : {}),
        };
      }
      person.streak = result.correct ? person.streak + 1 : 0;
      const ace = room.aces.has(person.id);
      const meters = room.kind === 'duel' ? 0 : distanceFor(result.correct, result.elapsedMs, room.config.timeLimit, person.streak, ace);
      person.meters += meters;
      if (room.kind === 'relay') room.teamMeters[person.team] += meters;
      return { id: person.id, correct: result.correct, elapsedMs: result.elapsedMs, meters, ace };
    });
    if (room.kind === 'duel') {
      const hits = outcomes.filter(result => result.correct).sort((a, b) => a.elapsedMs - b.elapsedMs);
      if (hits.length === 1 || (hits.length === 2 && hits[0].elapsedMs < hits[1].elapsedMs)) {
        roundWinner = hits[0].id;
        lineup.find(person => person.id === roundWinner).wins++;
      }
    }
    room.lastRound = { round: room.index, outcomes, winner: roundWinner };
    const done = room.kind === 'duel' ? room.index === 7 || lineup.some(person => person.wins === 4) :
      room.index === room.config.count;
    if (!done) return nextRound(room);
    const totals = room.kind === 'relay' ? ['red', 'blue'].map(team => ({
      id: team, value: room.teamMeters[team],
    })) : lineup.map(person => ({ id: person.id, value: room.kind === 'duel' ? person.wins : person.meters }));
    totals.sort((a, b) => b.value - a.value);
    const highest = totals[0];
    finish(room, highest && (room.kind === 'duel' ? highest.value === 4 : highest.value !== totals[1]?.value) ? highest.id : null);
    publish(room);
  }

  function advance(room) {
    if (room.status !== 'running') return;
    const at = now();
    let updated = false;
    for (const member of players(room)) {
      if (member.ai && !member.result && at >= member.simulated.at) {
        member.result = member.simulated;
        updated = true;
      }
    }
    if (at > room.deadline || players(room).every(member => member.result)) settle(room);
    else if (updated) publish(room);
  }

  function action(input, owner) {
    const room = get(input.room, owner);
    const member = room.members.get(owner.key);
    const isHost = room.host === owner.key;
    advance(room);
    switch (input.action) {
      case 'leave':
        remove(room, owner.key);
        return { left: true };
      case 'submit': {
        if (room.status !== 'running' || member.role !== 'player') fail(409, 'round_not_running');
        member.result = guard.submit(member.round, input, owner, member);
        if (players(room).every(person => person.result)) settle(room);
        else publish(room);
        return snapshot(room, owner);
      }
      case 'open':
        if (!isHost || typeof input.open !== 'boolean') fail(403, 'host_required');
        room.open = input.open;
        break;
      case 'kick': {
        if (!isHost || (room.status === 'running' && room.kind === 'duel')) fail(403, 'host_required');
        const target = [...room.members].find(([key, person]) => key !== owner.key && !person.ai && person.id === input.clientId);
        if (!target) fail(404, 'player_not_found');
        remove(room, target[0]);
        return snapshot(room, owner);
      }
      default:
        if (room.status !== 'waiting') fail(409, 'room_not_waiting');
        if (input.action === 'configure') {
          if (!isHost) fail(403, 'host_required');
          const settings = roomSettings(input, room);
          if (settings.kind !== room.kind || settings.capacity < players(room).length ||
              (room.kind === 'relay' && ['red', 'blue'].some(team => teamCount(room, team) > settings.capacity / 2))) fail(409, 'invalid_room_capacity');
          Object.assign(room, settings);
          for (const person of players(room)) person.ready = false;
        } else if (input.action === 'start') {
          if (!isHost) fail(403, 'host_required');
          start(room);
          return snapshot(room, owner);
        } else if (input.action === 'spectate') {
          if (typeof input.spectator !== 'boolean') fail(400, 'invalid_role');
          if (input.spectator && member.role === 'player') {
            if (room.members.size - players(room).length >= 4) fail(409, 'room_closed_or_full');
            Object.assign(member, { role: 'spectator', ready: false, team: null });
          } else if (!input.spectator && member.role === 'spectator') {
            if (players(room).length >= room.capacity || (!room.open && !isHost)) fail(409, 'room_closed_or_full');
            Object.assign(member, { role: 'player', ready: false, team: room.kind === 'relay' ? targetTeam(room) : null });
          }
        } else if (input.action === 'ready') {
          if (member.role !== 'player' || typeof input.ready !== 'boolean') fail(400, 'invalid_ready');
          member.ready = input.ready;
        } else if (input.action === 'team') {
          if (room.kind !== 'relay' || member.role !== 'player' || !['red', 'blue'].includes(input.team)) fail(400, 'invalid_team');
          if (input.team !== member.team && teamCount(room, input.team) >= room.capacity / 2) fail(409, 'team_full');
          Object.assign(member, { team: input.team, ready: false });
        } else fail(400, 'unknown_room_action');
    }
    publish(room);
    return snapshot(room, owner);
  }

  function match(input, owner) {
    const existing = membership.get(owner.key);
    if (existing) return { status: 'matched', room: snapshot(get(existing, owner), owner) };
    if (input.cancel === true) {
      queue.delete(owner.key);
      return { status: 'cancelled' };
    }
    if (guard.limited('duel-match:' + owner.ip, 100, 60_000)) fail(429, 'rate_limited');
    const settings = roomSettings({ ...input, kind: 'duel', listed: false, open: true });
    const config = settings.config;
    const key = JSON.stringify([config.mode, config.timeLimit, config.answerMode, config.filters, config.segment]);
    const opponent = [...queue.values()].find(entry => entry.owner.key !== owner.key && entry.key === key && entry.expires > now());
    const deck = createDeck(store.pool(config), config, true);
    if (!opponent) {
      if (queue.size >= 1000 && !queue.has(owner.key)) fail(429, 'rate_limited');
      queue.set(owner.key, { key, owner, name: input.nickname, expires: now() + queueMs });
      return { status: 'waiting', retryAfterMs: 1500 };
    }
    const room = create({ ...config, kind: 'duel', listed: false }, opponent.owner);
    room.members.get(opponent.owner.key).name = nickname(opponent.name);
    addMember(room, owner, input.nickname, 'player');
    Object.assign(room, { deck, status: 'running', open: false });
    nextRound(room);
    return { status: 'matched', room: snapshot(room, owner) };
  }

  function subscribe(code, owner, requestedClient, response) {
    const room = get(code, owner);
    const state = snapshot(room, owner);
    if (requestedClient && requestedClient !== state.clientId) fail(403, 'room_membership_required');
    if ([...room.listeners.values()].filter(viewer => viewer.key === owner.key).length >= 2) fail(429, 'rate_limited');
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no' });
    response.write('retry: 2000\nid: ' + room.version + '\nevent: room\ndata: ' + JSON.stringify(state) + '\n\n');
    room.listeners.set(response, owner);
    response.on('close', () => room.listeners.delete(response));
  }

  function tick(heartbeat = false) {
    const at = now();
    for (const room of rooms.values()) {
      advance(room);
      if (room.status !== 'running' && at - room.touchedAt > idleRoomMs) {
        for (const response of room.listeners.keys()) response.end('event: removed\ndata: {}\n\n');
        for (const member of room.members.values()) if (member.owner) membership.delete(member.owner.key);
        rooms.delete(room.code);
      } else if (heartbeat) {
        for (const response of room.listeners.keys()) response.write(': heartbeat\n\n');
      }
    }
    for (const [key, entry] of queue) if (entry.expires <= at) queue.delete(key);
  }

  return {
    create: (input, owner) => snapshot(create(input, owner), owner),
    join: (input, owner) => snapshot(join(input, owner), owner),
    get(code, owner) { const room = get(code, owner); advance(room); return snapshot(room, owner); },
    renew(input, owner) {
      const room = get(input.room, owner);
      advance(room);
      if (room.status !== 'running') fail(409, 'round_not_running');
      return guard.renew(room.members.get(owner.key).round, input);
    },
    list: () => [...rooms.values()].filter(room => room.listed && room.status !== 'finished').map(summary),
    action, match, subscribe, tick,
    close() { for (const room of rooms.values()) for (const response of room.listeners.keys()) response.end(); },
  };
}

module.exports = { createRooms, distanceFor, nickname };
