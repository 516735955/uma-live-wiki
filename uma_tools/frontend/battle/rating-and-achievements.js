export const ratingLevels = [
  ['G', 0], ['F', 100], ['E', 200], ['D', 300], ['C', 400], ['B', 500],
  ['A', 600], ['S', 700], ['SS', 790], ['UG', 860], ['UF', 920], ['UE', 970],
].map(([level, threshold]) => ({ level, threshold }));

const bounded = (value, max = 1) => Math.min(max, Math.max(0, Number.isFinite(value) ? value : 0));

export function rateListening({ correct = 0, played = 0, elapsedMs = 0, correctElapsedMs,
  timeLimit = 10, answerMode = 'choice', mode = 'song', play = 'standard' } = {}) {
  const limit = [2, 5, 10].includes(timeLimit) ? timeLimit : 10;
  const limitMs = (limit + (answerMode === 'blind' ? 10 : 0)) * 1000;
  const accuracy = played > 0 ? bounded(correct / played) : 0;
  const averageMs = correct > 0 ? (correctElapsedMs ?? elapsedMs) / correct : null;
  if (timeLimit === 0) {
    const index = Math.round(500 * accuracy);
    return { level: '', index, accuracy, averageMs, speed: 0, difficulty: 0, factors: {},
      points: { accuracy: index, speed: 0, difficulty: 0 },
      caps: { accuracy: 500, speed: 0, difficulty: 0 }, nextLevel: null };
  }
  const speed = averageMs == null ? 0 : accuracy * (1 - bounded(averageMs / limitMs));
  const factors = {
    time: { 10: 0, 5: 0.15, 2: 0.25 }[limit],
    answer: answerMode === 'blind' ? 0.45 : 0,
    material: mode === 'chara-voice' ? 0.15 : mode === 'chara-solo' ? 0.1 : 0,
    play: play === 'race' ? 0.15 : play === 'challenge' ? 0.1 : 0,
  };
  const difficulty = bounded(Object.values(factors).reduce((sum, value) => sum + value, 0));
  const accuracyPoints = Math.round(500 * accuracy);
  const speedPoints = Math.round(300 * speed);
  const difficultyPoints = Math.round(200 * difficulty * accuracy);
  const index = accuracyPoints + speedPoints + difficultyPoints;
  const current = ratingLevels.findLast(entry => index >= entry.threshold);
  return { level: current.level, index, accuracy, averageMs, speed, difficulty, factors,
    points: { accuracy: accuracyPoints, speed: speedPoints, difficulty: difficultyPoints },
    caps: { accuracy: 500, speed: 300, difficulty: 200 }, nextLevel: ratingLevels[ratingLevels.indexOf(current) + 1] ?? null };
}

const at = key => stats => stats[key] ?? 0;
const setSize = key => stats => new Set(stats[key] ?? []).size;
const perfect = (run, count) => run.played === count && run.correct === count;
const runCount = condition => stats => (stats.runs ?? []).filter(condition).length;
const best = key => stats => Math.max(key === "ratingIndex" ? Number(stats.highestRating) || 0 : 0, ...(stats.runs ?? []).map(run => Number(run[key]) || 0));
const pairCount = stats => Math.max(0, ...Object.values(stats.confusion ?? {}).flatMap(row => Object.values(row)));
const fact = (id, name, desc, kind, target, progress) => ({ id, name, desc, kind, target, progress });
const hard = (...args) => fact(...args.slice(0, 3), 'hardcore', ...args.slice(3));
const fun = (...args) => fact(...args.slice(0, 3), 'fun', ...args.slice(3));

export const achievements = [
  hard('first-hit', '初试耳力', '累计答对1题', 1, at('correct')),
  hard('hits-50', '听音常客', '累计答对50题', 50, at('correct')),
  hard('hits-250', '听音训练家', '累计答对250题', 250, at('correct')),
  hard('hits-1000', '特雷森名耳', '累计答对1000题', 1000, at('correct')),
  hard('streak-3', '三连中', '连续答对3题', 3, at('bestStreak')),
  hard('streak-10', '连中不停', '连续答对10题', 10, at('bestStreak')),
  hard('streak-30', '一路领放', '连续答对30题', 30, at('bestStreak')),
  hard('perfect-10', '十全十美', '常规赛10题全对', 1, runCount(run => run.play === 'standard' && perfect(run, 10))),
  hard('perfect-30', '三十连中', '常规赛30题全对', 1, runCount(run => run.play === 'standard' && perfect(run, 30))),
  hard('perfect-50', '满分冲线', '常规赛50题全对', 1, runCount(run => run.play === 'standard' && perfect(run, 50))),
  hard('solo-25', '独唱鉴赏家', '累计答对25道Solo题', 25, at('soloCorrect')),
  hard('voice-25', '辨声入门', '累计答对25道语音题', 25, at('voiceCorrect')),
  hard('song-25', '旋律备忘录', '累计答对25道歌曲题', 25, at('songCorrect')),
  hard('blind-20', '闭眼也会', '盲选累计答对20题', 20, at('blindCorrect')),
  hard('short-20', '两秒识音', '2秒限时累计答对20题', 20, at('shortCorrect')),
  hard('fast-10', '起跑反应', '累计10次在1秒内答对', 10, at('fastCorrect')),
  hard('challenge-10', '一命闯关', '1命挑战赛答对至少10题', 1, runCount(run => run.play === 'challenge' && run.lives === 1 && run.correct >= 10)),
  hard('challenge-30', '耐力试炼', '3命挑战赛答对至少30题', 1, runCount(run => run.play === 'challenge' && run.lives === 3 && run.correct >= 30)),
  hard('duet-10', '两道声线', '合唱赛累计全中10题', 10, at('chorusCorrect')),
  hard('race-win', '率先冲线', '首次获得冲线赛第一', 1, at('raceWins')),
  hard('race-wins-5', '冲线常胜', '累计获得5次冲线赛第一', 5, at('raceWins')),
  hard('chorus-perfect', '双声共鸣', '合唱赛单局全对', 1, runCount(run => run.mode === 'chara-solo' && run.play === 'race' && run.played >= 10 && run.correct === run.played)),
  hard('blind-perfect', '盲听神耳', '盲选常规赛10题全对', 1, runCount(run => run.play === 'standard' && run.answerMode === 'blind' && perfect(run, 10))),
  hard('short-perfect', '两秒制霸', '2秒限时常规赛10题全对', 1, runCount(run => run.play === 'standard' && run.timeLimit === 2 && perfect(run, 10))),
  hard('rating-s', 'S级听音', '听音评级指数达到700', 700, best('ratingIndex')),
  hard('rating-ue', 'UE级听音', '听音评级指数达到970', 970, best('ratingIndex')),
  hard('collect-30', '图鉴收藏家', '图鉴解锁30个条目', 30, setSize('collected')),
  fun('first-miss', '听岔了', '首次答错', 1, at('wrong')),
  fun('misses-10', '错题积累中', '累计答错10题', 10, at('wrong')),
  fun('misses-100', '错题收藏家', '累计答错100题', 100, at('wrong')),
  fun('timeout', '听到忘了答', '首次超时', 1, at('timeouts')),
  fun('timeouts-10', '沉浸聆听', '累计超时10次', 10, at('timeouts')),
  fun('miss-streak-3', '耳朵在热身', '连续答错3题', 3, at('worstStreak')),
  fun('miss-streak-7', '今天耳朵放假', '连续答错7题', 7, at('worstStreak')),
  fun('zero-10', '全程陪跑', '常规赛10题全部答错', 1, runCount(run => run.play === 'standard' && run.played === 10 && run.correct === 0)),
  fun('first-exit', '开场即退场', '1命挑战赛首题失误', 1, runCount(run => run.play === 'challenge' && run.lives === 1 && run.played === 1 && run.correct === 0)),
  fun('pair-3', '又把你俩认反了', '同一对声线误认3次', 3, pairCount),
  fun('pair-10', '听成了老熟人', '同一对声线误认10次', 10, pairCount),
  fun('spectator', '看台观众', '首次观战', 1, at('spectated')),
  fun('spectator-5', '看台常客', '累计观战5场', 5, at('spectated')),
  fun('room-host', '训练赛召集人', '首次创建房间', 1, at('roomsHosted')),
  fun('last-place', '压轴登场', '首次获得冲线赛末位', 1, at('lastPlaces')),
  fun('voice-solo-dual', '双修耳力', '同时答对Solo与语音题', 2, stats => Number((stats.soloCorrect ?? 0) > 0) + Number((stats.voiceCorrect ?? 0) > 0)),
  fun('all-modes', '题库巡游', '体验3种题库', 3, setSize('modesPlayed')),
];

export function evaluateAchievements(stats = {}, previous = {}) {
  return achievements.map(({ progress: measure, ...item }) => {
    const progress = bounded(Math.max(measure(stats), previous[item.id]?.progress ?? 0), item.target);
    return { ...item, progress, unlocked: progress >= item.target || previous[item.id]?.unlocked === true };
  });
}

export function recordListeningRound(stats = {}, result, config) {
  const previous = stats.roundIds ?? [];
  if (result.rejection || previous.includes(result.questionId)) return stats;
  const next = { ...stats, roundIds: [...previous, result.questionId].slice(-200),
    modesPlayed: [...new Set([...(stats.modesPlayed ?? []), config.mode])] };
  function increment(key) { next[key] = (next[key] ?? 0) + 1; }
  if (result.correct) {
    increment('correct');
    increment('streak');
    next.missStreak = 0;
    next.bestStreak = Math.max(next.streak, next.bestStreak ?? 0);
    const mode = { 'chara-solo': 'soloCorrect', 'chara-voice': 'voiceCorrect', song: 'songCorrect' }[config.mode];
    if (mode) increment(mode);
    if (config.answerMode === 'blind') increment('blindCorrect');
    if (config.timeLimit === 2) increment('shortCorrect');
    if (result.elapsedMs < 1000) increment('fastCorrect');
    if (config.play === 'race' && result.expected?.length === 2) increment('chorusCorrect');
  } else {
    increment('missStreak');
    increment(result.timedOut ? 'timeouts' : 'wrong');
    next.streak = 0;
    next.worstStreak = Math.max(next.missStreak, next.worstStreak ?? 0);
  }
  return next;
}

export function recordListeningRun(stats = {}, run) {
  const previous = stats.runs ?? [];
  if (!run.runId || run.status !== 'finished' || previous.some(item => item.id === run.runId)) return stats;
  const ratingIndex = rateListening({ ...run, ...run.config }).index;
  const { mode, play, lives, answerMode, timeLimit } = run.config;
  const result = { id: run.runId, ratingIndex, mode, play, lives, answerMode, timeLimit, played: run.played, correct: run.correct };
  return { ...stats, highestRating: Math.max(stats.highestRating || 0, ratingIndex, ...previous.map(r => Number(r.ratingIndex) || 0)), runs: [...previous, result].slice(-200) };
}

export function recordVoiceConfusion(profile, result, { mode, at: timestamp = Date.now() } = {}) {
  if (!['chara-solo', 'chara-voice'].includes(mode) || result.correct || result.rejection) return profile;
  const expected = (result.expected ?? []).map(entry => String(entry.id ?? entry));
  const picked = (result.answers ?? []).map(String);
  if (!expected.length || !picked.length) return profile;
  if ((profile.mistakes ?? []).some(item => item.questionId && item.questionId === result.questionId)) return profile;
  const confusion = Object.assign(Object.create(null), profile.confusion);
  for (const actual of expected.filter(id => !picked.includes(id))) {
    const row = Object.assign(Object.create(null), confusion[actual]);
    for (const mistaken of picked.filter(id => !expected.includes(id))) {
      row[mistaken] = (row[mistaken] ?? 0) + 1;
    }
    confusion[actual] = row;
  }
  const mistakes = [...(profile.mistakes ?? []), { mode, questionId: result.questionId, expected, picked, at: timestamp }].slice(-200);
  return { ...profile, confusion, mistakes };
}
