export const ratingLevels = [
  ['G', 0], ['F', 100], ['E', 200], ['D', 300], ['C', 400], ['B', 500],
  ['A', 600], ['S', 700], ['SS', 790], ['UG', 860], ['UF', 920], ['UE', 970],
].map(([level, threshold]) => ({ level, threshold }));

const bounded = (value, max = 1) => Math.min(max, Math.max(0, Number.isFinite(value) ? value : 0));

const targets = {
  ten: [0,1,2,3,4,5,6,8,9,10,10,10],
  thirty: [0,3,6,9,12,15,18,24,27,29,30,30],
  one: [0,1,2,3,4,5,7,10,20,40,70,100],
  three: [0,2,4,6,8,10,15,20,40,70,110,150],
};

export function rateListening({ correct = 0, played = 0, elapsedMs = 0, correctElapsedMs, lives = 1,
  timeLimit = 10, answerMode = 'choice', play = 'standard', kind } = {}) {
  const accuracy = played ? bounded(correct / played) : 0;
  const averageMs = correct ? (correctElapsedMs ?? elapsedMs) / correct : null;
  if (!timeLimit || kind === 'room') return { level:'', index:0, accuracy, averageMs };
  const table = play === 'challenge' ? (lives === 3 ? targets.three : targets.one)
    : played >= 30 ? targets.thirty : targets.ten;
  const fast = answerMode === 'blind' ? 5000 : 2400;
  const elite = answerMode === 'blind' ? 3000 : 1200;
  let position = table.findLastIndex(count => correct >= count);
  const perfect = play !== 'challenge' && played === correct && [10,30].includes(played);
  const top = perfect && averageMs > 0 && averageMs <= elite;
  if (perfect) {
    position = top ? (played === 30 ? 11 : 10) :
      played === 30 && averageMs > 0 && averageMs <= fast ? 10 : 9;
  }
  const current = ratingLevels[position];
  const next = ratingLevels[position + 1];
  let nextGoal = next ? '再答对 ' + (table[position+1] - correct) + ' 题升至 ' + next.level : '';
  if (perfect && next) {
    const ms = played === 30 && position === 9 ? fast : elite;
    nextGoal = played === 10 && top ? '10 题最高评级 UF' : '平均 ' + (ms / 1000) + ' 秒内升至 ' + next.level;
  }
  return { level:current.level, index:current.threshold, accuracy, averageMs, nextGoal };
}

// Seven formats, each with two lengths or life counts, three clocks and two input methods.
export function personalRating(matches) {
  const boards = new Map();
  const dimensions = ['歌曲','独唱','语音','合唱','挑战','盲选'].map(label => ({label, value:0}));
  for (const match of matches) {
    const {mode,play,timeLimit,answerMode,count,lives,filters} = match.config;
    const axis = ['song','chara-solo','chara-voice'].indexOf(mode);
    const challenge = play === 'challenge';
    const chorus = play === 'race';
    if (axis < 0 || match.kind === 'room' || match.ranked === false || Object.keys(filters || {}).length ||
        ![2,5,10].includes(timeLimit) || !['choice','blind'].includes(answerMode) ||
        !(challenge || play === 'standard' || (chorus && axis === 1)) ||
        (challenge ? ![1,3].includes(lives) : ![10,30].includes(count) || match.played !== count)) continue;
    const key = [mode,play,timeLimit,answerMode,challenge ? lives : count].join(':');
    const {index,level} = rateListening({...match,...match.config});
    const value = level === 'UE' || (!challenge && count === 10 && level === 'UF') ? 1000 : index;
    boards.set(key, Math.max(value,boards.get(key) || 0));
    const axes = [chorus ? 3 : axis];
    if (challenge) axes.push(4);
    if (answerMode === 'blind') axes.push(5);
    for (const i of axes) dimensions[i].value = Math.max(dimensions[i].value,value);
  }
  const values = [...boards.values()];
  const total = 7 * 2 * 3 * 2;
  const specialty = dimensions.reduce((sum,d)=>sum+d.value,0) / dimensions.length;
  const breadth = values.reduce((sum,n)=>sum+n,0) / total;
  const qualified = boards.size === total && values.every(n=>n >= 920);
  const points = Math.min(qualified ? 1000 : 969, Math.floor((specialty * 3 + breadth * 2) / 5));
  const level = ratingLevels.findLast(row=>points >= row.threshold).level;
  return {level,points,dimensions,covered:boards.size,total};
}

export function listeningScore(correct, correctElapsedMs, longest, limitMs) {
  if (!correct) return 0;
  const speed = Math.round(69 * bounded(1 - correctElapsedMs / correct / limitMs));
  return 100 * correct + speed + Math.min(30, longest);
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

function oshiProgress(s) {
  return Math.max(s.oshiHits || 0, ...Object.values(s.support || {}).map(count => Math.floor(count / 10)));
}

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
  hard('perfect-50', '满分冲线', '两种不同题型常规赛30题全对', 2, setSize('perfectThirty')),
  hard('perfect-all', '全能训练员', '三种题型各完成常规赛10题全对', 3, setSize('perfectTen')),
  hard('short-chain','一瞬千里','2秒试听单局连对20题',20,at('shortChain')),
  hard('blind-chain','无需提示','盲选单局连对20题',20,at('blindChain')),
  hard('blind-sprint','耳力巅峰','2秒盲选常规赛10题全对',1,at('blindSprint')),
  hard('duet-30','双声绝配','合唱赛30题全对',1,at('duetPerfect')),
  hard('challenge-one30','不败的领跑者','1命挑战赛答对30题',30,at('oneBest')),
  hard('challenge-one50','无败之路','1命挑战赛答对50题',50,at('oneBest')),
  hard('challenge-three50','持久战专家','3命挑战赛答对50题',50,at('threeBest')),
  hard('challenge-century','百题连征','挑战赛单局答对100题',100,s=>Math.max(s.oneBest||0,s.threeBest||0)),
  hard('challenge-last','逆境追赶','3命挑战赛最后一命连对15题',15,at('lastChain')),
  hard('room-four','四方会战','完成四人赛',1,at('fourFinish')),
  hard('room-four-win','一马当先','四人赛独得第一',1,at('fourWin')),
  hard('room-lead','大逃成功','每轮独占第一并夺冠',1,at('ledEvery')),
  hard('room-overtake','末脚爆发','最后一题从落后反超夺冠',1,at('overtook')),
  fun('room-tie','难分伯仲','并列第一',1,at('sharedWin')),
  hard('room-50','常驻赛场','完成50场真人联机',50,at('roomFinishes')),
  hard('roles-100','特雷森通讯录','正确辨认100位不同角色',100,setSize('knownRoles')),
  hard('songs-100','旋律收藏家','答对100首不同歌曲',100,setSize('knownSongs')),
  fun('oshi-first','一听就知道','认出本命马娘或在同一本命应援下答对10题',1,oshiProgress),
  fun('oshi-twenty','心有灵犀','认出本命马娘20次或在同一本命应援下答对200题',20,oshiProgress),
  fun('photo-finish','奇迹的压线','最后0.1秒内答对',1,at('photoFinish')),
  fun('room-only','全场焦点','四人赛一题仅本人答对',1,at('soleHit')),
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
  hard('rating-s', 'S级听音', '获得S或以上评级', 700, best('ratingIndex')),
  hard('rating-ue', 'UE级听音', '获得UE评级', 970, best('ratingIndex')),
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
  if (run.ranked === false || run.practice || !run.config.timeLimit) return stats;
  const ratingIndex = rateListening({ ...run, ...run.config }).index;
  const { mode, play, lives, answerMode, timeLimit } = run.config;
  const result = { id: run.runId, ratingIndex, mode, play, lives, answerMode, timeLimit, played: run.played, correct: run.correct };
  const next = { ...stats, runs: [...previous, result].slice(-200) };
  if (ratingIndex > (stats.highestRating || 0) || (!stats.peakConfig && ratingIndex === stats.highestRating))
    next.peakConfig = run.config;
  next.highestRating = Math.max(stats.highestRating || 0, ratingIndex);
  return recordMilestones(next, run);
}

export function recordMilestones(stats, run) {
  const next = { ...stats };
  const { mode, play, lives, answerMode, timeLimit } = run.config;
  const max = (key, n) => { next[key] = Math.max(next[key] || 0, n || 0); };
  const add = (key, values) => { next[key] = [...new Set([...(next[key] || []), ...values])]; };
  if (run.kind !== 'room') {
    if (play === 'standard' && perfect(run,30)) add('perfectThirty',[mode]);
    if (play === 'standard' && perfect(run,10)) {
      add('perfectTen',[mode]);
      if (timeLimit === 2 && answerMode === 'blind') next.blindSprint = 1;
    }
    if (play === 'challenge') max(lives === 1 ? 'oneBest' : 'threeBest',run.correct);
    if (play === 'race' && perfect(run,30)) next.duetPerfect = 1;
  }
  const known = new Set();
  let chain = 0, misses = 0;
  for (const r of run.rounds || []) {
    if (!r.correct) { chain = 0; misses++; continue; }
    chain++;
    if (timeLimit === 2) max('shortChain',chain);
    if (answerMode === 'blind') max('blindChain',chain);
    if (play === 'challenge' && lives === 3 && misses === 2) max('lastChain',chain);
    const left = (timeLimit + (answerMode === 'blind' ? 10 : 0)) * 1000 - r.elapsedMs;
    if (left >= 0 && left <= 100) next.photoFinish = 1;
    const ids = (r.expected || []).map(a => a.id ?? a);
    for (const id of ids) known.add(id);
    if (run.oshi && mode !== 'song' && ids.includes(run.oshi)) next.oshiHits = (next.oshiHits || 0) + 1;
  }
  if (run.oshi) next.support = { ...next.support, [run.oshi]: (next.support?.[run.oshi] || 0) + run.correct };
  add(mode === 'song' ? 'knownSongs' : 'knownRoles',known);
  return next;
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
