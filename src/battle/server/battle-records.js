'use strict';

const { evaluateAchievements, recordListeningRun, recordMilestones, rateListening, publicAbility } = require('../../web/frontend/battle/rating-and-achievements.js');
const { fail } = require('./battle-store.js');

function honors(profile, identify) {
  const items = evaluateAchievements({ ...profile.stats, confusion: profile.confusion }, profile.achievements, identify);
  return items.filter(item => item.unlocked).map(item => item.id);
}

function clipFor(q, mode) {
  if (/^identify-[a-z0-9_-]+$/i.test(mode)) {
    return { key: q.id, at: 0, detail: q.archivedDetail || null };
  }
  const row = q.picked[0];
  const key = mode === 'chara-solo' ? row.group : mode === 'song' ? row.id : row.source.file.split('/').at(-1);
  return { key, at: Math.round(q.startSec * 1000) };
}

function finishSolo(store, run) {
  const id = run.owner.accountId;
  if (!id || run.practice || run.abandoned || run.switched || run.archived || !run.done) return;
  const { config, score, played, correct, elapsedMs, correctElapsedMs, finishedAt, personalBest } = run;
  const summary = { kind: 'solo', runId: run.id, config, score, played, correct, elapsedMs, correctElapsedMs,
    finishedAt, personalBest, ranked: run.recorded === true };
  let streak = 0;
  const rounds = run.history.map(({ expected, answers, correct, elapsedMs, timedOut, options, rejection, stage }, index) => {
    streak = correct ? streak + 1 : 0;
    summary.bestStreak = Math.max(summary.bestStreak || 0, streak);
    return { clip: run.clips?.[index], index: index + 1, correct, elapsedMs, timedOut, expected, answers, options, rejection, stage };
  });
  store.archive(id, { ...summary, rounds });
  store.syncProfile(id, profile => {
    const peak = profile.stats.highestRating;
    profile.stats = recordListeningRun(profile.stats, { ...summary, rounds,
      oshi:run.owner.account?.favoriteCharacterId, status: 'finished' });
    run.improvedRating = peak != null && profile.stats.highestRating > peak;
    const current = honors({...profile,stats:{...profile.stats,ability:store.ability(id)}}, config.mode.startsWith('identify-'));
    run.awards = current.filter(key => !run.beforeAwards?.includes(key));
    for (const key of current) profile.achievements[key] ??= { unlocked: true };
    return profile;
  });
  run.archived = true;
}

function finishRoom(store, room, person, now) {
  if (!person.owner.accountId || room.practice || room.hasBot || room.finishReason) return;
  const rounds = room.history.map(({ round, expected, outcomes, options }) => {
    const mine = outcomes.find(x => person.id === x.id);
    const clip = clipFor(room.reviewQuestions.get(round),room.config.mode);
    const answers = person.picks?.[round];
    const own = person.personalReviews?.[round];
    if (own && clip.detail) clip.detail = { ...clip.detail, alternatives:own.alternatives, lines:own.lines || clip.detail.lines };
    if (room.config.mode === 'identify-match' && clip.detail)
      clip.detail = { ...clip.detail, pairResults:expected.map(({id}, i) => id === answers?.[i]) };
    return { index: round, clip, expected, options, rejection:mine?.rejection, correct: mine?.correct, elapsedMs: mine?.elapsedMs, timedOut: mine?.timedOut,
      answers, stage:mine?.stage, opponents: outcomes.filter(x => x.id !== person.id).map(x => x.correct) };
  });
  const lanes = room.finalStandings.map(({ id, name, meters }) => ({ mine: person.id === id, name, meters }));
  const match = { kind:'room', ranked:true, runId:'room-' + room.matchId + '-' + person.id,
    config:room.config, finishedAt:now, lanes, correct:rounds.filter(row=>row.correct).length, played:rounds.length, rounds };
  store.archive(person.owner.accountId, match);
  store.syncProfile(person.owner.accountId, profile => {
    const stats = profile.stats = recordMilestones(profile.stats, { ...match, oshi:person.owner.account?.favoriteCharacterId });
    stats.roomFinishes = (stats.roomFinishes || 0) + 1;
    if (person.meters === lanes[0].meters) stats.raceWins = (stats.raceWins || 0) + 1;
    else if (person.meters === lanes.at(-1).meters) stats.lastPlaces = (stats.lastPlaces || 0) + 1;
    const win = room.winner === person.id;
    if (lanes.length === 4) {
      stats.fourFinish = 1;
      if (win) stats.fourWin = 1;
      if (rounds.some(r=>r.correct && r.opponents.length === 3 && !r.opponents.some(Boolean))) stats.soleHit = 1;
    }
    if (win && person.ledEvery) stats.ledEvery = 1;
    if (win && person.wasBehind) stats.overtook = 1;
    if (!room.winner && person.meters === lanes[0].meters) stats.sharedWin = 1;
    const keys = honors(profile, room.config.mode.startsWith('identify-'));
    person.awards = keys.filter(key => !person.beforeAwards?.includes(key));
    for (const key of keys) profile.achievements[key] = {unlocked:true};
    return profile;
  });
}

function records(store, options) {
  const requireId = owner => owner.accountId || fail(401, 'account_required');
  const cards = new Map();
  let lastRevision;
  function card(id, user, revision = store.revision?.()) {
    if (revision !== lastRevision) {
      cards.clear();
      lastRevision = revision;
    }
    const avatarUrl = user.avatarUrl || (user.avatarKind === 'upload' && /^[a-f0-9]{32}\.webp$/i.test(user.avatarValue || '')
      ? '/api/account/avatar/' + user.avatarValue : '');
    const identity = { nickname: user.nickname, oshi: user.oshi, avatarUrl,
      avatarKind: user.avatarKind || '', avatarValue: user.avatarValue || '' };
    if (revision != null && cards.has(id)) return { ...identity, ...cards.get(id) };
    const profile = store.profile(id);
    const item = profile.stats.card || {};
    const unlocked = honors(profile, options.identify);
    const ability = publicAbility(profile.stats.ability);
    const featured = item.runId && store.matchSummary(id, item.runId);
    const result = featured?.kind === 'solo' && featured.ranked ? { config: featured.config, correct: featured.correct, played: featured.played, score: store.scoreForRun(featured.runId)?.score ?? featured.score } : null;
    const details = { level:ability?.level || '', ability, result,
      badges: (item.badges || unlocked).filter(key => unlocked.includes(key)).slice(0,3) };
    if (revision != null) {
      if (cards.size >= 256) cards.delete(cards.keys().next().value);
      cards.set(id, details);
    }
    return { ...identity, ...details };
  }
  function rated(match) {
    if (!match || match.kind === 'room' || !match.config) return match;
    const score = match.ranked ? store.scoreForRun(match.runId)?.score ?? match.score : match.score;
    return { ...match, score, level:rateListening({...match,...match.config}).level };
  }
  function history(input, owner) {
    const id = requireId(owner);
    if (input.runId) return rated(store.matches(id, 0, String(input.runId))) || fail(404, 'run_not_found');
    const offset = Math.max(0, Math.min(100000, Number.parseInt(input.offset, 10) || 0));
    const rows = store.matches(id, offset);
    return { rows: rows.slice(0,20).map(rated), more: rows.length > 20 };
  }
  function mine(owner) {
    return card(requireId(owner), { nickname: owner.account.nickname, oshi: owner.account.favoriteCharacterId,
      avatarUrl: owner.account.avatarUrl, avatarKind: owner.account.avatarKind, avatarValue: owner.account.avatarValue });
  }
  function save(input, owner) {
    const id = requireId(owner);
    if (input.runId != null) {
      const match = typeof input.runId === 'string' && input.runId && store.matchSummary(id, input.runId);
      if (!match?.ranked || match.kind !== 'solo') fail(400, 'invalid_config');
    }
    store.syncProfile(id, profile => {
      const unlocked = honors({...profile,stats:{...profile.stats,ability:store.ability(id)}}, options.identify);
      const settings = profile.stats.card ??= {};
      if (Array.isArray(input.badges)) settings.badges = [...new Set(input.badges)].filter(key => unlocked.includes(key)).slice(0,3);
      if (Object.hasOwn(input, 'runId')) settings.runId = input.runId || null;
      return profile;
    });
    return mine(owner);
  }
  function ranking(rows, viewer, offset, limit, config) {
    const revision = store?.revision?.();
    const people = new Map(options.battlePlayers?.(rows.map(row => row.account_id)).map(user => [user.id,user]) || []);
    const overall=config.mode==='overall';
    const page = [];
    let total = 0, last, rank, mine;
    for (const row of rows) {
      const id = String(row.account_id);
      const user = people.get(id);
      if (!user && options.battlePlayers) continue;
      if (!last || row.score !== last.score || (!overall && (row.correct !== last.correct || row.elapsedMs !== last.elapsedMs))) rank = total + 1;
      last = row;
      total++;
      const visible=total>offset && page.length<Math.min(30,limit);
      if (!visible && id!==viewer) continue;
      const entry={rank,level:overall?row.level:rateListening({...row,...config}).level,
        mine:id===viewer,nickname:user?.nickname || row.nickname,score:row.score,
        correct:row.correct,played:row.played,elapsedMs:row.elapsedMs,finishedAt:row.finishedAt,
        ...(user ? {card:card(id,user,revision)} : {})};
      if (entry.mine) mine=entry;
      if (visible) page.push(entry);
    }
    return { rows:page, mine, total, more:total > offset + page.length };
  }
  function credits() {
    // Public credits follow account identities across renames. Keep the lookup closed to caller input.
    const ids=['2','1','6'];
    const players=new Map((options.battlePlayers?.(ids)||[]).map(user=>[user.id,user]));
    return {cards:ids.map(id=>players.has(id)?card(id,players.get(id)):null)};
  }
  return { history, mine, save, ranking, credits };
}
module.exports = { records, finishSolo, finishRoom, honors, clipFor };
