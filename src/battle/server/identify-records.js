'use strict';

// Persistent records for the knowledge game.  The game server owns question
// truth; this module only accepts the final, already scored result.
const FORMAL_TYPES = ['ears', 'ornament', 'tail', 'eyes', 'hair', 'shoes', 'silhouette', 'colors', 'history', 'profile', 'quote'];
const CASUAL_TYPES = ['match', 'reverse'];
const VISUAL_TYPES = ['ears', 'ornament', 'tail', 'eyes', 'hair', 'shoes', 'silhouette', 'colors'];
const ALL_TYPES = new Set([...FORMAL_TYPES, ...CASUAL_TYPES]);
const MAX_HISTORY = 100;
const MAX_DAYS = 120;
const MAX_STREAK = 100000;
const SCORE_VERSION = 2;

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
  return { version: SCORE_VERSION, types: {}, daily: {}, reservations: {}, history: [], collection: {}, badges: [], featured: [], bestStreak: 0, currentStreak: 0, roomWinStreak: 0, bestRoomWinStreak: 0, bestSevenDayByType: {} };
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
    const cleaned = {};
    for (const type of FORMAL_TYPES) if (row[type] != null) cleaned[type] = integer(row[type], 0, 1000);
    if (Object.keys(cleaned).length) result.daily[day] = cleaned;
  }
  for (const [key, row] of Object.entries(value.reservations || {})) {
    if (/^\d{4}-\d{2}-\d{2}:.+:.+$/.test(key) && row && typeof row === 'object') result.reservations[key] = { runId: String(row.runId || '') };
  }
  result.history = (Array.isArray(value.history) ? value.history : []).filter(row => row && typeof row === 'object').slice(-MAX_HISTORY).map(row => ({
    runId: String(row.runId || ''), at: integer(row.at), type: ALL_TYPES.has(row.type) ? row.type : 'profile',
    score: score(row.score), daily: Boolean(row.daily), room: Boolean(row.room), completed: Boolean(row.completed),
    correct: integer(row.correct), played: integer(row.played), won: Boolean(row.won), bestChain: integer(row.bestChain),
    ...(Number.isFinite(row.startedAt) && {startedAt:integer(row.startedAt)}),
    ...(Number.isFinite(row.elapsed) && {elapsed:integer(row.elapsed)})
  }));
  result.collection = Object.fromEntries(Object.entries(value.collection || {}).filter(([id, row]) => typeof id === 'string' && row && typeof row === 'object').slice(-500).map(([id,row]) => [id, {
    ...row,
    parts: [...new Set(Array.isArray(row.parts) ? row.parts.filter(v => typeof v === 'string') : [])],
    outfits: [...new Set(Array.isArray(row.outfits) ? row.outfits.map(String) : [])],
    lastByPart: Object.fromEntries(Object.entries(row.lastByPart || {}).filter(([type, value]) =>
      VISUAL_TYPES.includes(type) && typeof value==='string'))
  }]));
  result.badges = [...new Set((Array.isArray(value.badges) ? value.badges : []).filter(v => typeof v === 'string'))].slice(-100);
  result.featured = [...new Set((Array.isArray(value.featured) ? value.featured : []).filter(v => typeof v === 'string'))].slice(0, 3);
  result.bestStreak = integer(value.bestStreak, 0, MAX_STREAK);
  result.currentStreak = integer(value.currentStreak, 0, MAX_STREAK);
  result.hasFormal = Boolean(value.hasFormal) || result.history.some(row => row.completed && !row.room && FORMAL_TYPES.includes(row.type));
  result.roomWinStreak = integer(value.roomWinStreak, 0, MAX_STREAK);
  result.bestRoomWinStreak = integer(value.bestRoomWinStreak, 0, MAX_STREAK);
  for (const type of FORMAL_TYPES) result.bestSevenDayByType[type] = integer(value.bestSevenDayByType?.[type], 0, 7000);
  return result;
}

// The v2 profile is deliberately a new scoring ledger.  Only the read-only
// history and wardrobe views are merged with v1; competitive state is never
// migrated, so an old badge or streak cannot be re-awarded by a new finish.
function mergedView(current, legacy) {
  const data = normalized(current);
  const old = normalized(legacy);
  const seen = new Set(data.history.map(row => row.runId));
  data.history = [...old.history.filter(row => !seen.has(row.runId)).map(row=>({...row,legacy:true})), ...data.history]
    .sort((a,b)=>a.at-b.at || a.runId.localeCompare(b.runId)).slice(-MAX_HISTORY);
  for (const [id, row] of Object.entries(old.collection)) {
    const next = data.collection[id];
    if (!next) { data.collection[id] = row; continue; }
    data.collection[id] = {
      ...row, ...next,
      parts: [...new Set([...(row.parts || []), ...(next.parts || [])])],
      outfits: [...new Set([...(row.outfits || []), ...(next.outfits || [])])],
      lastByPart: { ...(row.lastByPart || {}), ...(next.lastByPart || {}) },
      seen: Math.max(Number(row.seen) || 0, Number(next.seen) || 0),
    };
  }
  return data;
}

function trimDays(data, today) {
  const days = Object.keys(data.daily).sort();
  while (days.length > MAX_DAYS) delete data.daily[days.shift()];
  // A player can still be finishing yesterday's last attempt across midnight.
  const yesterday = dateAt(Date.parse(today+'T00:00:00+08:00') - 86400000);
  for (const key of Object.keys(data.reservations)) if (key.slice(0,10) < yesterday) delete data.reservations[key];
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

  // New deployments use the isolated ledger by default.  An old draining
  // process keeps writing `identify`, while an operator can force either
  // schema explicitly during a rollback with identifyVersion/recordVersion.
  const version = integer(options.identifyVersion ?? options.recordVersion ?? SCORE_VERSION, 1, SCORE_VERSION);
  const profileKey = version === SCORE_VERSION ? 'identifyV2' : 'identify';
  const feedbackCache = new Map();
  const identities = new Map((store.identificationFavorites?.() || []).map(row=>[row.id,row.av]));
  function publicIdentity(user) {
    const avatar = user?.avatarKind==='upload' && /^[a-f0-9]{32}\.webp$/i.test(user.avatarValue)
      ? '/api/account/avatar/'+user.avatarValue
      : user?.avatarKind==='character' ? identities.get(user.avatarValue) : '';
    return {nickname:user?.nickname || '',characterId:user?.oshi || '',avatar:avatar || identities.get(user?.oshi) || ''};
  }
  function read(id) { return store.identificationProfile(id, profileKey); }
  function readLegacy(id) {
    if (version !== SCORE_VERSION || typeof store.identificationProfile !== 'function') return blank();
    return store.identificationProfile(id, 'identify');
  }
  function view(id) { return mergedView(read(id), readLegacy(id)); }
  function transaction(id, operation) {
    let output;
    store.syncProfile(id, (profile,receipt) => {
      profile.stats ??= {};
      const data = normalized(profile.stats[profileKey]);
      output = operation(data,profile.stats.identify,receipt);
      if (output?.save === false) return null;
      profile.stats[profileKey] = data;
      return profile;
    });
    return output?.save === false ? output.value : output;
  }
  function reserveDaily(input = {}) {
    const id = account(input.accountId), type = input.type, runId = run(input.runId);
    if (!id || !FORMAL_TYPES.includes(type) || !runId || input.room) return false;
    const day = dateAt(input.startedAt ?? input.at ?? now()), key = `${day}:${type}:${runId}`;
    return transaction(id, (data,legacy,receipt) => {
      const sameDay = Object.keys(data.reservations).some(value => value.startsWith(`${day}:${type}:`));
      if (sameDay || Object.hasOwn(data.daily[day] || {}, type)) return { save: false, value: false };
      if(input.snapshot && receipt)input.snapshot(receipt);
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
    return transaction(id, (data,legacy,receipt) => {
      const receiptKey = 'receipt:'+profileKey+':'+id+':'+runId;
      const original = receipt?.get(receiptKey,now());
      if (original) return {save:false,value:original};
      if (data.history.some(row => row.runId === runId)) return { save: false, value: publicProfile(data, at) };
      const reservation = `${day}:${type}:${runId}`;
      if (daily && !data.reservations[reservation]) return {save:false,value:null};
      // A player can earn a competitive badge again, but a familiar costume
      // must never be announced as a first discovery after a rules change.
      if(version===SCORE_VERSION && legacy)data.collection=mergedView(data,legacy).collection;
      const before = publicProfile(data,at).points;
      const oldCount = Object.keys(data.collection).length;
      const best = !daily && !input.room && points > data.types[type].best;
      const correct = rounds.filter(row => row && row.correct === true).length;
      let chain = 0, bestChain = 0, running = data.currentStreak || 0, peakRunning = data.bestStreak || 0;
      for (const round of rounds) {
        if (round?.correct === true) {
          chain++; bestChain = Math.max(bestChain, chain);
          running++; peakRunning = Math.max(peakRunning, running);
        } else {
          chain = 0; running = 0;
        }
      }
      const row = { runId, at, type, score: points, daily, room: Boolean(input.room), completed: true, correct, played: rounds.length, won: Boolean(input.room && input.won), bestChain };
      row.startedAt = startedAt;
      if (rounds.length && rounds.every(r=>Number.isFinite(r?.elapsed)))
        row.elapsed = rounds.reduce((sum,r)=>sum+integer(r.elapsed),0);
      data.history.push(row);
      const contributes = formal && !input.room;
      if (contributes) {
        const target = data.types[type] ??= { best: 0, dailyBest: 0, score: 0, attempts: 0, correct: 0, wins: 0 };
        target.attempts++; target.correct += correct; if (!daily) target.best = Math.max(target.best, points);
        if (daily) { data.daily[day] ??= {}; data.daily[day][type] = points; target.dailyBest = Math.max(target.dailyBest, points); }
        data.hasFormal = true;
      }
      if (daily) delete data.reservations[reservation];

      const discoveries=[];
      for (const round of rounds) {
        if (!round?.correct) continue;
        const answers = Array.isArray(round.answer) ? round.answer : [round.answer];
        for (const answer of answers) {
          const characterId = answer && typeof answer === 'object' ? answer.id ?? answer.characterId ?? answer.character_id : answer;
          if (!characterId || !/^[a-z0-9][a-z0-9_-]{0,119}$/i.test(characterId)) continue;
          const previous=data.collection[characterId];
          const parts=new Set(previous?.parts || []);
          const outfits=new Set(previous?.outfits || []);
          const lastByPart={...(previous?.lastByPart || {})};
          const item={id:characterId};
          if (VISUAL_TYPES.includes(type)) {
            if (!parts.has(type)) { parts.add(type); item.part=type; }
            if (round.costumeId != null && String(round.costumeId)) {
              const costumeId=String(round.costumeId);
              if (!outfits.has(costumeId)) {
                outfits.add(costumeId);
                item.outfit=costumeId;
              }
              lastByPart[type]=costumeId;
            }
          }
          if (!previous || item.part || item.outfit) discoveries.push(item);
          data.collection[characterId] = { seen: at, correct: true, parts:[...parts], outfits:[...outfits], lastByPart };
        }
      }
      data.history = data.history.sort((a,b)=>a.at-b.at || a.runId.localeCompare(b.runId)).slice(-MAX_HISTORY);
      data.bestStreak = Math.max(data.bestStreak, bestChain, peakRunning);
      data.currentStreak = running;
      if (input.room) { data.roomWinStreak = input.won ? data.roomWinStreak + 1 : 0; data.bestRoomWinStreak = Math.max(data.bestRoomWinStreak, data.roomWinStreak); }
      if (daily) {
        data.bestSevenDayByType[type] = Math.max(data.bestSevenDayByType[type], sevenDayBestForType(data, type));
      }
      if (contributes) data.types[type].score = typeScores(data)[type];
      const prior=data.badges;
      data.badges = badgesFor(data); trimDays(data, day);
      const result=publicProfile(data,at);
      const response = {...result,earned:data.badges.filter(b=>!prior.includes(b)),best,
        discoveries,gain:result.points-before,collected:Object.keys(data.collection).length-oldCount};
      receipt?.put(receiptKey,now()+2*86400000,response);
      return response;
    });
  }
  function profile(id) {
    const data = view(account(id));
    const result = publicProfile(data, now());
    return { ...result, typeScores: typeScores(data), winStreak: data.currentStreak, roomWinStreak: data.roomWinStreak,
      records: Object.fromEntries(FORMAL_TYPES.map(type=>[type,{best:data.types[type].best,week:data.bestSevenDayByType[type]}])),
      history: data.history,
      collection: Object.keys(data.collection), discoveries:data.collection, badges: data.badges, featured: data.featured };
  }
  const cardCache = new Map();
  let cardRevision;
  function card(id) {
    const user = options.battlePlayers?.([id])?.[0] || {};
    const revision = store.identifyRevision?.();
    if (revision == null || revision!==cardRevision) { cardCache.clear(); cardRevision=revision; }
    if (!cardCache.has(id)) {
      const data = normalized(read(account(id)));
      const {level,points,domains} = publicProfile(data,now());
      if(cardCache.size>=256)cardCache.delete(cardCache.keys().next().value);
      cardCache.set(id,{level,points,domains,badges:data.featured.filter(key=>data.badges.includes(key)).slice(0,3)});
    }
    return { accountId: account(id), ...publicIdentity(user), ...cardCache.get(id) };
  }
  // Only the numerical standings are stable. Resolve names and favorites for
  // the visible rows at request time, including after a profile edit.
  let standings;
  function ranking(input = {}) {
    const {type, board = 'overall'} = input;
    const viewerId = account(input.viewerId), at = now(), day = input.date || dateAt(at);
    const revision = store.identifyRevision?.() ?? store.revision?.();
    if (revision == null || revision !== standings?.revision || day !== standings.day) {
      const rows = store.identificationRows?.(profileKey) ??
        (store.identifyAccounts?.(profileKey) || store.careers?.()?.map(row => row[0]) || []).map(id => [id,store.identificationProfile(id, profileKey)]);
      const players = [];
      for (const [id,raw] of rows) {
        const data = normalized(raw);
        if (!account(id) || !data.hasFormal) continue;
        const {level,points} = publicProfile(data,at);
        const scores = typeScores(data);
        for (const key of FORMAL_TYPES) if (!data.types[key].attempts) delete scores[key];
        players.push({id:String(id),level,points,scores,daily:data.daily[day] || {}});
      }
      standings = {revision,day,players,boards:new Map()};
    }
    const key = board==='overall' ? board : board+':'+type;
    if (!standings.boards.has(key)) {
      const rows = [];
      for (const p of standings.players) {
        const n = board==='overall' ? p.points : board==='daily' ? p.daily[type] : p.scores[type];
        if (Number.isFinite(n)) rows.push({accountId:p.id,level:p.level,score:n});
      }
      rows.sort((a,b)=>b.score-a.score || a.accountId.localeCompare(b.accountId));
      rows.forEach((row,i)=>{row.rank = row.score===rows[i-1]?.score ? rows[i-1].rank : i+1;});
      standings.boards.set(key,rows);
    }
    const sorted = standings.boards.get(key);
    const visible = sorted.slice(0,30);
    const own = viewerId && sorted.find(row=>row.accountId===viewerId);
    if (own && !visible.includes(own)) visible.push(own);
    const users = new Map((options.battlePlayers?.(visible.map(row=>row.accountId)) || []).map(user=>[String(user.id),user]));
    return visible.map(row=>{
      const user = users.get(row.accountId);
      return {...row,...publicIdentity(user)};
    });
  }
  function feature(id, ids) {
    const user = account(id); if (!user) return null;
    return transaction(user, data => {
      const next = [...new Set(ids.filter(key => data.badges.includes(key)))].slice(0, 3);
      if (next.length === data.featured.length && next.every((v, i) => v === data.featured[i])) {
        return { save: false, value: data.featured };
      }
      data.featured = next;
      return data.featured;
    });
  }
  function observe(input = {}) {
    if (typeof store.observeIdentify !== 'function'||!FORMAL_TYPES.includes(input.type)) return false;
    const question = input.question && typeof input.question === 'object' ? input.question.answer : input.question;
    if (typeof question !== 'string' || !question) return false;
    const rows = (Array.isArray(input.rows) ? input.rows : []).map(row => ({
      ...row, elapsedMs: row?.elapsedMs ?? row?.elapsed ?? row?.time,
      timedOut: row?.timedOut ?? row?.timeout,
      stage: row?.stage ?? (input.type==='history'?Math.min(5,1+Math.floor(row.elapsed/4000)):0),
      offered: (input.question.choices||[]).filter(id=>typeof id==='string'&&id!==question),
    }));
    const source = ['guest','daily'].includes(input.source) ? input.source+'-' : '';
    const event=input.runId && Number.isInteger(input.index) ? input.runId+':'+input.index : null;
    return store.observeIdentify({ type:source+input.type, question, rows, event, at:now() });
  }
  function feedback(type, correctId, distractorId) {
    if (typeof store.readIdentifyFeedback !== 'function') return 0;
    const nowMs = now();
    let cache = feedbackCache.get(type);
    if (!cache || nowMs - cache.at >= 120000) {
      cache = { at: nowMs, rows: new Map((store.readIdentifyFeedback(type)||[]).filter(row=>!row.stage).map(row=>[row.question,row])) };
      feedbackCache.set(type, cache);
    }
    const row = cache.rows.get(String(correctId));
    const offered = Number(row?.offered?.[distractorId] || 0);
    const wrong = Number(row?.wrong?.[distractorId] || 0);
    const attempts = Number(row?.attempts || 0);
    return attempts >= 25 && offered >= 25 ? Math.max(0, Math.min(1, wrong / offered)) : 0;
  }
  return { reserveDaily, finish, profile, card, ranking, feature, observe, feedback,
    version, types: FORMAL_TYPES.slice(), casualTypes: CASUAL_TYPES.slice() };
}

function consecutiveDays(daily) {
  const days = Object.keys(daily).sort(); let best = 0, run = 0, previous = null;
  for (const day of days) { const current = new Date(`${day}T00:00:00+08:00`).getTime(); if (previous != null && current - previous !== 86400000) run = 0; run++; best = Math.max(best, run); previous = current; }
  return best;
}

module.exports = { FORMAL_TYPES, CASUAL_TYPES, SCORE_VERSION, createRecords };
