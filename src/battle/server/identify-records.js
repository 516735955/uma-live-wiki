'use strict';

// Persistent records for the knowledge game.  The game server owns question
// truth; this module only accepts the final, already scored result.
const FORMAL_TYPES = ['ears', 'ornament', 'tail', 'eyes', 'hair', 'shoes', 'silhouette', 'colors', 'history', 'profile', 'quote'];
const CASUAL_TYPES = ['match', 'reverse'];
const VISUAL_TYPES = ['ears', 'ornament', 'tail', 'eyes', 'hair', 'shoes', 'silhouette', 'colors'];
const ALL_TYPES = new Set([...FORMAL_TYPES, ...CASUAL_TYPES]);
const MAX_HISTORY = 100;
const MAX_DAYS = 120;

const { careerLevels: levels, careerValue: value } = require('../../web/frontend/battle/rating-and-achievements.js');

function integer(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min;
}

function score(value) { return integer(value, 0, 10000); }
function account(value) {
  const text = value == null ? '' : String(value).trim();
  return /^\d{1,20}$/.test(text) ? text : '';
}
function run(value) {
  const text = value == null ? '' : String(value).trim();
  return /^[A-Za-z0-9._:-]{1,200}$/.test(text) ? text : '';
}

function dateAt(at) {
  return new Date(Number(at) + 8*3600000).toISOString().slice(0,10);
}

function blank() {
  return { version: 1, types: {}, daily: {}, reservations: {}, history: [], collection: {}, badges: [], featured: [], bestStreak: 0, currentStreak: 0, roomWinStreak: 0, bestRoomWinStreak: 0, bestSevenDayByType: {} };
}

function normalized(raw) {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const result = { ...blank(), ...value, types: {}, daily: {}, reservations: {}, history: [], collection: {}, badges: [], featured: [], bestSevenDayByType: {} };
  for (const type of FORMAL_TYPES) {
    const row = value.types?.[type];
    result.types[type] = { best: score(row?.best), dailyBest: score(row?.dailyBest), score: score(row?.score), attempts: integer(row?.attempts), correct: integer(row?.correct), wins: integer(row?.wins) };
  }
  for (const [day, row] of Object.entries(value.daily || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !row || typeof row !== 'object') continue;
    result.daily[day] = {};
    for (const type of FORMAL_TYPES) if (row[type] != null) result.daily[day][type] = score(row[type]);
  }
  for (const [key, row] of Object.entries(value.reservations || {})) {
    if (/^\d{4}-\d{2}-\d{2}:.+:.+$/.test(key) && row && typeof row === 'object') result.reservations[key] = { runId: String(row.runId || '') };
  }
  result.history = (Array.isArray(value.history) ? value.history : []).filter(row => row && typeof row === 'object').slice(-MAX_HISTORY).map(row => ({
    runId: String(row.runId || ''), at: integer(row.at), type: ALL_TYPES.has(row.type) ? row.type : 'profile',
    score: score(row.score), daily: Boolean(row.daily), room: Boolean(row.room), completed: Boolean(row.completed),
    correct: integer(row.correct), played: integer(row.played), won: Boolean(row.won), bestChain: integer(row.bestChain)
  }));
  result.collection = Object.fromEntries(Object.entries(value.collection || {}).filter(([id, row]) => typeof id === 'string' && row && typeof row === 'object').slice(-500));
  result.badges = [...new Set((Array.isArray(value.badges) ? value.badges : []).filter(v => typeof v === 'string'))].slice(-100);
  result.featured = [...new Set((Array.isArray(value.featured) ? value.featured : []).filter(v => typeof v === 'string'))].slice(0, 3);
  result.bestStreak = integer(value.bestStreak, 0, MAX_DAYS);
  result.currentStreak = integer(value.currentStreak, 0, MAX_DAYS);
  result.hasFormal = Boolean(value.hasFormal) || result.history.some(row => row.completed && !row.room && FORMAL_TYPES.includes(row.type));
  result.roomWinStreak = integer(value.roomWinStreak, 0, MAX_HISTORY);
  result.bestRoomWinStreak = integer(value.bestRoomWinStreak, 0, MAX_HISTORY);
  for (const type of FORMAL_TYPES) result.bestSevenDayByType[type] = integer(value.bestSevenDayByType?.[type], 0, 7000);
  return result;
}

function trimDays(data, today) {
  const days = Object.keys(data.daily).sort();
  while (days.length > MAX_DAYS) delete data.daily[days.shift()];
  const reservations = Object.keys(data.reservations).sort();
  for (const key of reservations) if (key.slice(0, 10) < days[0] || key.slice(0, 10) < today.slice(0, 4) + '-01-01') delete data.reservations[key];
}

function typeScores(data) {
  const result = {};
  for (const type of FORMAL_TYPES) {
    const row = data.types[type] || {};
    const seven = Math.min(7000, data.bestSevenDayByType[type] || 0);
    result[type] = Math.round(score(row.best) * 0.6 + (seven / 7000) * 10000 * 0.4);
  }
  return result;
}

function sevenDayBestForType(data, type) {
  const days = Object.keys(data.daily).sort();
  let best = 0;
  for (const day of days) {
    const end = new Date(`${day}T00:00:00+08:00`);
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += score(data.daily[dateAt(end.getTime() - i * 86400000)]?.[type]);
    best = Math.max(best, Math.min(7000, sum));
  }
  return best;
}

function domainScores(data) {
  const types = typeScores(data);
  const avg = list => Math.round(list.reduce((sum, type) => sum + types[type], 0) / list.length);
  return {
    visual: avg(VISUAL_TYPES), quote: types.quote, profile: types.profile,
    history: types.history
  };
}

function publicProfile(data, at = Date.now()) {
  const domains = domainScores(data);
  const values = {
    visual: Math.round(domains.visual / 10), quote: Math.round(domains.quote / 10),
    profile: Math.round(domains.profile / 10), history: Math.min(1000, domains.history <= 7000 ? Math.round(domains.history * 970 / 7000) : 970 + Math.round((domains.history - 7000) * 30 / 3000))
  };
  const average = Math.round(Object.values(values).reduce((a, b) => a + b, 0) / 4);
  let level = levels[0]?.level || 'G';
  for (const row of levels) if (average >= row.threshold) level = row.level;
  const points = value(average, 'evaluation');
  const today = dateAt(at);
  return { level, points, domains: values, scores: domains,
    dailyTypes: Object.fromEntries(FORMAL_TYPES.map(type => {
      const reservation = Object.keys(data.reservations).some(key => key.startsWith(`${today}:${type}:`));
      return [type, { score: data.daily[today]?.[type] ?? null, reserved: reservation || data.daily[today]?.[type] != null }];
    })) };
}

function badgesFor(data) {
  const badges = new Set(data.badges);
  const attempts = FORMAL_TYPES.filter(type => data.types[type].attempts > 0).length;
  if (data.history.length) badges.add('identify-first');
  if (attempts === FORMAL_TYPES.length) badges.add('identify-all-types');
  if (consecutiveDays(data.daily) >= 7) badges.add('identify-seven-days');
  if (Object.values(data.types).some(row => row.best >= 9000)) badges.add('identify-master');
  if (data.bestStreak >= 10) badges.add('identify-ten-streak');
  if (data.history.some(row => row.won)) badges.add('identify-first-win');
  if (data.history.some(row => row.correct >= row.played && row.played >= 10)) badges.add('identify-perfect');
  if (data.bestRoomWinStreak >= 3) badges.add('identify-room-streak');
  return [...badges];
}

function createRecords(options = {}) {
  const store = options.store;
  if (!store || typeof store.syncProfile !== 'function' || typeof store.identificationProfile !== 'function') throw new TypeError('store_required');
  const now = options.now || (() => Date.now());

  function read(id) { return normalized(store.identificationProfile(id)); }
  function transaction(id, operation) {
    let output;
    store.syncProfile(id, profile => {
      profile.stats ??= {};
      const data = normalized(profile.stats.identify);
      output = operation(data);
      if (output?.save !== false) profile.stats.identify = data;
      return profile;
    });
    return output?.save === false ? output.value : output;
  }
  function reserveDaily(input = {}) {
    const id = account(input.accountId), type = input.type, runId = run(input.runId);
    if (!id || !FORMAL_TYPES.includes(type) || !runId || input.room) return false;
    const day = dateAt(input.startedAt ?? input.at ?? now()), key = `${day}:${type}:${runId}`;
    return transaction(id, data => {
      const sameDay = Object.keys(data.reservations).some(value => value.startsWith(`${day}:${type}:`));
      if (sameDay || Object.hasOwn(data.daily[day] || {}, type)) return false;
      data.reservations[key] = { runId };
      trimDays(data, day);
      return true;
    });
  }
  function finish(input = {}) {
    const id = account(input.accountId), type = input.type, runId = run(input.runId);
    if (!id || !runId || input.practice || !FORMAL_TYPES.includes(type) || input.completed !== true) return null;
    const at = integer(input.finishedAt ?? now()), startedAt = integer(input.startedAt ?? at), day = dateAt(startedAt);
    const formal = FORMAL_TYPES.includes(type), daily = Boolean(input.daily) && formal && !input.practice && !input.room;
    const points = integer(input.score,0,daily?1000:10000), rounds = Array.isArray(input.rounds) ? input.rounds : [];
    return transaction(id, data => {
      if (data.history.some(row => row.runId === runId)) return { save: false, value: publicProfile(data, at) };
      const reservation = Object.keys(data.reservations).find(key => key.endsWith(`:${runId}`));
      if (daily && (!reservation || reservation.slice(0, 10) !== day)) return null;
      const correct = rounds.filter(row => row && row.correct === true).length;
      let chain = 0, bestChain = 0;
      for (const round of rounds) { if (round?.correct === true) { chain++; bestChain = Math.max(bestChain, chain); } else chain = 0; }
      const row = { runId, at, type, score: points, daily, room: Boolean(input.room), completed: true, correct, played: rounds.length, won: Boolean(input.room && input.won), bestChain };
      data.history.push(row);
      const contributes = formal && !input.room;
      if (contributes) {
        const target = data.types[type] ??= { best: 0, dailyBest: 0, score: 0, attempts: 0, correct: 0, wins: 0 };
        target.attempts++; target.correct += correct; if (!daily) target.best = Math.max(target.best, points);
        if (daily) { data.daily[day] ??= {}; data.daily[day][type] = points; target.dailyBest = Math.max(target.dailyBest, points); }
        target.score = typeScores(data)[type];
        data.hasFormal = true;
      }
      if (reservation) delete data.reservations[reservation];

      for (const round of rounds) {
        if (!round?.correct) continue;
        const answers = Array.isArray(round.answer) ? round.answer : [round.answer];
        for (const answer of answers) {
          const characterId = answer && typeof answer === 'object' ? answer.id ?? answer.characterId ?? answer.character_id : answer;
          if (characterId != null && /^[a-z0-9:_-]{1,120}$/i.test(String(characterId))) data.collection[String(characterId)] = { seen: at, correct: true };
        }
      }
      data.history = data.history.slice(-MAX_HISTORY);
      data.bestStreak = Math.max(data.bestStreak, bestChain);
      data.currentStreak = bestChain;
      if (input.room) { data.roomWinStreak = input.won ? data.roomWinStreak + 1 : 0; data.bestRoomWinStreak = Math.max(data.bestRoomWinStreak, data.roomWinStreak); }
      if (daily) {
        data.bestSevenDayByType[type] = Math.max(data.bestSevenDayByType[type], sevenDayBestForType(data, type));
      }
      const prior=data.badges;
      data.badges = badgesFor(data); trimDays(data, day);
      return {...publicProfile(data, at),earned:data.badges.filter(b=>!prior.includes(b))};
    });
  }
  function profile(id) {
    const data = read(account(id));
    const result = publicProfile(data, now());
    return { ...result, typeScores: typeScores(data), winStreak: data.currentStreak, roomWinStreak: data.roomWinStreak,
      history: data.history.map(({ runId, at, type, score, daily, room, completed, correct, played, won, bestChain }) => ({ runId, at, type, score, daily, room, completed, correct, played, won, bestChain })),
      collection: Object.keys(data.collection), badges: data.badges, featured: data.featured };
  }
  function card(id) {
    const user = options.battlePlayers?.([id])?.[0] || {};
    const result = profile(id);
    return { accountId: account(id), nickname: user.nickname || '', characterId: user.oshi || '', level: result.level, points: result.points, domains: result.domains, badges: result.badges.filter(key => result.featured.includes(key)).slice(0, 3) };
  }
  function ranking(input = {}) {
    const type = input.type, board = input.board || 'overall', viewerId = account(input.viewerId);
    const ids = store.identifyAccounts?.() || store.careers?.()?.map(row => row[0]) || [];
    const rows = ids.map(id => ({ id: account(id), data: read(id) })).filter(row => row.id);
    const users = new Map((options.battlePlayers?.(rows.map(row => row.id)) || []).map(user => [String(user.id), user]));
    const day = input.date || dateAt(now());
    const scored = rows.map(row => {
      const p = publicProfile(row.data, now());
      const scoreValue = board === 'type' ? (FORMAL_TYPES.includes(type) ? typeScores(row.data)[type] : 0)
        : board === 'daily' ? score(row.data.daily[day]?.[type]) : p.points;
      return { ...row, score: scoreValue, level: p.level };
    }).filter(row => {
      const played = board === 'type' ? Boolean(FORMAL_TYPES.includes(type) && row.data.types[type]?.attempts)
        : board === 'daily' ? Object.hasOwn(row.data.daily[day] || {}, type)
        : Boolean(row.data.hasFormal);
      return played;
    }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const result = []; let rank = 0, previous;
    for (let i = 0; i < scored.length; i++) {
      const row = scored[i]; if (row.score !== previous) rank = i + 1; previous = row.score;
      if (i < 30 || row.id === viewerId) {
        const user = users.get(row.id) || {};
        result.push({ rank, accountId: row.id, nickname: user.nickname || '', characterId: user.oshi || '', score: row.score, level: row.level });
      }
    }
    return result;
  }
  function feature(id, ids) {
    const user = account(id); if (!user) return null;
    return transaction(user, data => {
      data.featured = [...new Set(ids.filter(key => data.badges.includes(key)))].slice(0, 3);
      return data.featured;
    });
  }
  return { reserveDaily, finish, profile, card, ranking, feature, types: FORMAL_TYPES.slice(), casualTypes: CASUAL_TYPES.slice() };
}

function consecutiveDays(daily) {
  const days = Object.keys(daily).sort(); let best = 0, run = 0, previous = null;
  for (const day of days) { const current = new Date(`${day}T00:00:00+08:00`).getTime(); if (previous != null && current - previous !== 86400000) run = 0; run++; best = Math.max(best, run); previous = current; }
  return best;
}

module.exports = { FORMAL_TYPES, CASUAL_TYPES, createRecords };
