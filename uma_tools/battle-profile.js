const profileFields = ['achievements', 'stats', 'confusion', 'collection', 'best'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function mergeValue(previous, next, depth = 0) {
  if (depth > 8 || next === null || next === undefined) return previous;
  if (typeof next === 'number' && Number.isFinite(next)) {
    return typeof previous === 'number' ? Math.max(previous, next) : next;
  }
  if (typeof next === 'boolean') return previous === true || next;
  if (typeof next === 'string') return typeof previous === 'string' ? previous : next;
  if (Array.isArray(next)) {
    const items = new Map((Array.isArray(previous) ? previous : []).map(item => [itemKey(item), item]));
    for (const item of next) {
      const key = itemKey(item);
      const merged = mergeValue(items.get(key), item, depth + 1);
      if (merged !== undefined) items.set(key, merged);
    }
    return [...items.values()];
  }
  if (isRecord(next)) {
    const values = Object.assign(Object.create(null), isRecord(previous) ? previous : {});
    for (const [key, value] of Object.entries(next)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      const merged = mergeValue(values[key], value, depth + 1);
      if (merged !== undefined) values[key] = merged;
    }
    return values;
  }
  return previous;
}

function itemKey(item) {
  return isRecord(item) && typeof item.id === 'string' ? 'id:' + item.id : JSON.stringify(item);
}

function mergeProfile(previous = {}, next = {}) {
  const result = Object.fromEntries(profileFields.map(field => [
    field, isRecord(next[field]) || Array.isArray(next[field]) ?
      mergeValue(previous[field], next[field]) : previous[field] ?? {},
  ]));
  const stats = { ...result.stats };
  if (previous.stats?.roomVisitsRecorded) stats.spectated = previous.stats.spectated;
  for (const key of ['roundIds', 'runs']) {
    if (Array.isArray(stats[key])) stats[key] = stats[key].slice(-200);
  }
  // Only a client reporting a newer listening round may replace the live streaks.
  const latest = next.stats?.roundIds?.at(-1);
  const fresh = !previous.stats?.roundIds?.length || (latest && !previous.stats.roundIds.includes(latest));
  for (const key of ['streak', 'missStreak']) {
    if (fresh && Number.isSafeInteger(next.stats?.[key])) stats[key] = next.stats[key];
    else if (Number.isSafeInteger(previous.stats?.[key])) stats[key] = previous.stats[key];
  }
  if (typeof next.guestBatch === 'string' && /^[a-f0-9-]{36}$/.test(next.guestBatch)) {
    const batches = Array.isArray(previous.stats?.guestBatches) ? previous.stats.guestBatches : [];
    if (!batches.includes(next.guestBatch)) {
      for (const key of ['correct', 'wrong', 'timeouts', 'soloCorrect', 'voiceCorrect', 'songCorrect',
        'blindCorrect', 'shortCorrect', 'fastCorrect', 'chorusCorrect', 'roomsHosted', 'spectated', 'trophyPosters']) {
        const total = next.stats?.[key];
        const baseline = next.guestBaseline?.[key] || 0;
        if (Number.isSafeInteger(total) && Number.isSafeInteger(baseline) && total > baseline) {
          stats[key] = (previous.stats?.[key] || 0) + total - baseline;
        }
      }
      stats.guestBatches = [...batches, next.guestBatch].slice(-200);
    }
  }
  result.stats = stats;
  return result;
}

function recordRound(profile, id, result, config) {
  if (config.timeLimit === 0 || config.practice) return profile;
  const stats = profile.stats;
  if (stats.roundIds?.includes(id)) return profile;
  stats.roundIds = [...(stats.roundIds || []), id].slice(-200);
  stats.modesPlayed = [...new Set([...(stats.modesPlayed || []), config.mode])];
  const increment = key => { stats[key] = (stats[key] || 0) + 1; };
  if (result.correct) {
    increment('correct');
    increment('streak');
    stats.bestStreak = Math.max(stats.streak, stats.bestStreak || 0);
    stats.missStreak = 0;
    increment({ song: 'songCorrect', 'chara-voice': 'voiceCorrect', 'chara-solo': 'soloCorrect' }[config.mode]);
    if (config.answerMode === 'blind') increment('blindCorrect');
    if (config.timeLimit === 2) increment('shortCorrect');
    if (result.elapsedMs < 1000) increment('fastCorrect');
    if (config.play === 'race' && result.expected?.length === 2) increment('chorusCorrect');
  } else {
    increment(result.timedOut ? 'timeouts' : 'wrong');
    increment('missStreak');
    stats.worstStreak = Math.max(stats.missStreak, stats.worstStreak || 0);
    stats.streak = 0;
  }
  return profile;
}

module.exports = { mergeProfile, recordRound };
