import { groups as identifyGroups, timeLimitsFor, visual } from '../identify/rules.js';

export const ratingLevels = [
  ['G', 0], ['F', 100], ['E', 200], ['D', 300], ['C', 400], ['B', 500],
  ['A', 600], ['S', 700], ['SS', 790], ['UG', 860], ['UF', 920], ['UE', 970],
].map(([level, threshold]) => ({ level, threshold }));

const bounded = (value, max = 1) => Math.min(max, Math.max(0, Number.isFinite(value) ? value : 0));

function thresholdIndex(table, value) {
  for (let i = table.length - 1; i >= 0; i--) {
    if (value >= (table[i].threshold ?? table[i])) return i;
  }
  return 0;
}

const targets = {
  ten: [0,1,2,3,4,5,6,8,9,10,10,10],
  thirty: [0,3,6,9,12,15,18,24,27,29,30,30],
  one: [0,1,2,3,4,5,7,10,20,40,70,100],
  three: [0,2,4,6,8,10,15,20,40,70,110,150],
};

export function rateListening(result = {}) {
  const config = isIdentifyConfig(result.config) ? { ...result, ...result.config } : result;
  const { correct = 0, played = 0, elapsedMs = 0, correctElapsedMs, lives = 1,
    timeLimit = 10, answerMode = 'choice', play = 'standard', kind } = config;
  const accuracy = played ? bounded(correct / played) : 0;
  const averageMs = correct ? (correctElapsedMs ?? elapsedMs) / correct : null;
  if (!timeLimit || kind === 'room' || (isIdentifyConfig(config) && !identifyLimits.includes(timeLimit)))
    return { level:'', index:0, accuracy, averageMs };
  const table = play === 'challenge' ? (lives === 3 ? targets.three : targets.one)
    : played >= 30 ? targets.thirty : targets.ten;
  const fast = answerMode === 'blind' ? 5000 : 2400;
  const elite = answerMode === 'blind' ? 3000 : 1200;
  let position = thresholdIndex(table, correct);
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

export const careerLevels = [0,30,80,150,240,360,500,670,790,860,920,970]
  .map((threshold,i)=>({threshold,level:ratingLevels[i].level,
    stat:[0,100,200,300,400,600,800,1000,1100,1201,1301,1401][i],
    evaluation:[0,600,1300,2300,3500,6500,10000,14500,17500,19600,23900,28800][i]}));

// Interpolate only after scoring. Both scales preserve grades. Only the aggregate determines leaderboard ties.
export function careerValue(value,scale='stat') {
  const index=thresholdIndex(careerLevels, value);
  const start=careerLevels[index], end=careerLevels[index+1]||{threshold:1000,stat:1500,evaluation:34399};
  return start[scale]+Math.round((value-start.threshold)*(end[scale]-start[scale])/(end.threshold-start.threshold));
}
const axes = ['速度','耐力','力量','根性','智力'];
const weights = [[200,200,150,250,200],[400,400,550,250,400]];
const modes = ['song','chara-solo','chara-voice','chorus'];
// Archived matches include the original 2/5/10-second clocks on every type.
const identifyLimits = [2,5,10,15,20,30];
const shortest = new Map(identifyGroups.flatMap(group => group.types.map(type =>
  ['identify-'+type, Math.min(...timeLimitsFor(type).filter(seconds => seconds > 0))])));
export const isIdentifyConfig = config => String(config?.mode || '').startsWith('identify-');
const isIdentifyStats = stats => (stats?.modesPlayed || []).some(mode => isIdentifyConfig({mode})) ||
  (stats?.runs || []).some(isIdentifyConfig);
export function identifyGroup(mode) {
  const type = String(mode).replace(/^identify-/, '');
  return identifyGroups.findIndex(group => group.types.includes(type));
}

function shortClock({ mode, timeLimit }) {
  return timeLimit > 0 && timeLimit <= shortest.get(mode);
}

function identifiedRoles(round, mode) {
  const expected = round.expected || [];
  const detail = round.clip?.detail || round.detail;
  if (mode === 'identify-reverse') {
    const line = expected[0];
    const id = line?.characterId || detail?.target || detail?.answer ||
      detail?.lines?.find(item => item.id === (line?.id ?? line))?.characterId;
    return typeof id === 'string' && !id.startsWith('line-') ? [id] : [];
  }
  const answers = expected.length ? expected : [detail?.answer].flat();
  return answers.map(a => a?.id ?? a?.characterId ?? a).filter(id => typeof id === 'string' && id);
}

function photoFinish(round, config) {
  const identify = isIdentifyConfig(config);
  const extra = !identify && config.answerMode === 'blind' ? 10 : 0;
  const left = (config.timeLimit + extra) * 1000 - round.elapsedMs;
  return (!identify || Number.isFinite(round.elapsedMs)) && left >= 0 && left <= 100;
}

function survival(correct,lives) {
  const x = lives===1 ? targets.one : targets.three;
  const i = x.findIndex(n=>n>correct);
  if (i<0) return 1;
  const a = ratingLevels[i-1].threshold, b = ratingLevels[i].threshold;
  return (a+(b-a)*(correct-x[i-1])/(x[i]-x[i-1]))/1000;
}

// The same observations feed two windows. Keep counts for career and only the last 100 observations.
function stream(type, duo) {
  const recent = [], known = new Set();
  let n=0, hits=0, chance=0, extra=0, best=0;
  function measure(size,c,b,s,unique) {
    const r = Math.min(1,1.08*size/(size+8));
    if (type==='survival') return s/size*r;
    const value = Math.max(0,(c-b-(type==='recovery'?s*.5:0))/(size-b))*r;
    if (type==='speed') return c ? value*s/c : 0;
    if (type==='breadth') return value*bounded(unique/(duo?60:30));
    return value;
  }
  return {
    add(rows) {
      for (const t of rows) {
        n++; hits+=t.hit; chance+=t.chance; extra+=t.extra;
        for (const id of t.ids) known.add(id);
        recent.push(t);
        if (recent.length>100) recent.shift();
      }
      const all=measure(n,hits,chance,extra,known.size);
      let current=all;
      if (n>100) {
        let c=0,b=0,s=0;
        const ids=new Set();
        for (const t of recent) {
          c+=t.hit; b+=t.chance; s+=t.extra;
          for (const id of t.ids) ids.add(id);
        }
        current=measure(100,c,b,s,ids.size);
      }
      best=Math.max(best,(current+all)/2);
    },
    get value() { return best; },
  };
}

export function personalRating(matches) {
  const groups=modes.map(()=>new Map()), seen=new Set(), singers=new Set(), familiar=new Set();
  const feats={chorusHits:0,chorusChain:0,chorusBlind:0,chorusFast:0};
  let points=0, reachedAt=null, dimensions, played=false, identifying=false;
  function calculate() {
    const values=axes.map(()=>[]);
    const tested=axes.map(()=>false);
    groups.forEach((group,i)=>{
      const duo=!identifying && i===3;
      const get=key=>group.get(key)?.value||0;
      const mix=[
        [['speed',.75],['rapid',.25]],
        [['late',.65],['long',.35]],
        [['power',1]],
        duo ? [['recovery',1]] : [['recovery',.4],['one',.3],['three',.3]],
        [['breadth',.6],['blind',.4]],
      ];
      mix.forEach((terms,j)=>{
        if (terms.some(([key])=>group.has(key))) tested[j]=true;
        values[j].push((identifying ? 250 : weights[Number(duo)][j])*terms.reduce((sum,[key,k])=>sum+get(key)*k,0));
      });
    });
    return axes.map((label,j)=>({label, tested:tested[j],value:Math.round(values[j].reduce((a,b)=>a+b,0)),
      parts:values[j]}));
  }
  for (const m of [...matches].sort((a,b)=>a.finishedAt-b.finishedAt || String(a.runId).localeCompare(String(b.runId)))) {
    const {mode,play,timeLimit,answerMode,count,lives,filters}=m.config||{};
    const identify = isIdentifyConfig(m.config);
    const duo=!identify && play==='race', challenge=play==='challenge', blind=answerMode==='blind';
    const i=identify ? identifyGroup(mode) : modes.indexOf(duo?'chorus':mode);
    if (i<0 || (!identify && duo && mode!=='chara-solo') || (!identify && !duo && i===3) || m.kind==='room' || m.ranked===false ||
        m.practice || m.abandoned || Object.keys(filters||{}).length || !(identify ? identifyLimits : [2,5,10]).includes(timeLimit) ||
        !['choice','blind'].includes(answerMode) || !['standard','challenge','race'].includes(play) ||
        !Number.isSafeInteger(m.played) || m.played<1 || !Number.isInteger(m.correct) || m.correct<0 || m.correct>m.played ||
        (challenge ? ![1,3].includes(lives) : ![10,30].includes(count) || m.played!==count) ||
        (m.runId && seen.has(m.runId))) continue;
    if (identify) identifying=true;
    if (m.runId) seen.add(m.runId);
    const group=groups[i], chance=blind?0:duo?1/6:1/4;
    function add(key,rows,type=key) {
      if (!rows.length) return;
      if (!group.has(key)) group.set(key,stream(type,duo));
      group.get(key).add(rows);
    }
    const details=Array.isArray(m.rounds) && m.rounds.length===m.played;
    const base=duo?(blind?5000:2400):(blind?3000:1200);
    const rows=Array.from({length:m.played},(_,j)=>{
      const r=details?m.rounds[j]:null;
      const hit=details?Number(Boolean(r?.correct && !r.timedOut && !r.rejection)):m.correct/m.played;
      let ids=[];
      if (hit && r) {
        if (identify) ids=identifiedRoles(r,mode);
        else ids=(r.expected||[]).map(a=>a.id??a).filter(Boolean);
      }
      // Three ordered picks from four candidates have 24 possible outcomes.
      const triple = mode==='identify-match' && r?.expected?.length===3;
      return {hit,chance:triple && !blind ? 1/24 : chance,ids,extra:0};
    });
    add('power',rows);
    if (blind) add('blind',rows);
    if (challenge) add(lives===1?'one':'three',rows.map(t=>({...t,extra:survival(m.correct,lives)})),'survival');
    if (m.correct>=5) familiar.add(i);
    if (duo) {
      feats.chorusHits+=m.correct;
      if (count===10 && timeLimit===5) feats.chorusFast=Math.max(feats.chorusFast,m.correct);
    }
    if (details) {
      const timed=rows.map((t,j)=>{
        const ms=m.rounds[j].elapsedMs;
        return {...t,extra:t.hit && Number.isFinite(ms) && ms>0 ? bounded((base/ms)**.6) : 0};
      });
      add('speed',timed);
      // Keep the 2s/5s speed samples and include the shortest reasoning clocks.
      if (timeLimit<=5 || (identify && shortClock(m.config))) add('rapid',timed,'speed');
      if (!challenge) {
        const late=rows.slice(count/2);
        add('late',late);
        if (count===30) add('long',late);
        add('recovery',rows.map((t,j)=>({...t,extra:Number(j>0 && !t.hit && !rows[j-1].hit)})));
      }
      add('breadth',rows);
      if (duo) {
        let chain=0;
        for (const t of rows) {
          chain=t.hit?chain+1:0;
          for (const id of t.ids) singers.add(id);
          feats.chorusChain=Math.max(feats.chorusChain,chain);
          if (blind) feats.chorusBlind=Math.max(feats.chorusBlind,chain);
        }
      }
    }
    dimensions=calculate();
    const score=Math.round(dimensions.reduce((n,d)=>n+d.value,0)/5);
    if (!played || score>points) reachedAt=m.finishedAt;
    played=true; points=score;
  }
  return {...displayAbility(dimensions||calculate(), played ? points : null), reachedAt,
    feats:{...feats,chorusRoles:singers.size,familiar:familiar.size}};
}

export function displayAbility(dimensions, points) {
  const level=points==null?'':careerLevels[thresholdIndex(careerLevels, points)].level;
  const shown=dimensions.map(d=>{
    const value=careerValue(d.value);
    const total=d.parts.reduce((a,b)=>a+b,0);
    let cumulative=0, allocated=0;
    const parts=d.parts.map(part=>{
      cumulative+=part;
      const next=total?Math.round(value*cumulative/total):0;
      const share=next-allocated;
      allocated=next;
      return share;
    });
    return {label:d.label,tested:d.tested,level:d.tested?careerLevels[thresholdIndex(careerLevels, d.value)].level:'',
      value,parts};
  });
  return {level,points:careerValue(points??0,'evaluation'),dimensions:shown};
}

export function publicAbility(value) {
  if (!value?.level) return null;
  const {level,points,dimensions}=value;
  return {level,points,dimensions};
}

export function distanceFor(correct, elapsedMs, limit, streak, count = 10) {
  const speed = bounded(1 - elapsedMs / (limit * 1000));
  return correct ? 200 + (69 * speed + (streak >= 3 ? 30 : 0)) / count : 0;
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
  hard('rating-s', 'S级听音', '单局获得 S 或以上评级', 700, best('ratingIndex')),
  hard('rating-ue', 'UE级听音', '单局获得 UE 评级', 970, best('ratingIndex')),
  hard('collect-30', '图鉴收藏家', '图鉴解锁30个条目', 30, setSize('collected')),
  ...['抢拍','长程','分声','重整','博闻'].flatMap((name,i)=>[200,500,850].map((goal,j)=>
    hard('axis-'+i+'-'+j,name+' '+['Ⅰ','Ⅱ','Ⅲ'][j],axes[i]+'达到 '+careerValue(goal)+' 分',careerValue(goal),s=>s.ability?.dimensions[i]?.value||0))),
  hard('harmony-first','听见彼此','合唱首次双人全中',1,s=>s.ability?.feats?.chorusHits||0),
  hard('harmony-five','和声渐稳','合唱单局连中 5 题',5,s=>s.ability?.feats?.chorusChain||0),
  hard('harmony-roles','声部分明','合唱正确识别 30 位不同角色',30,s=>s.ability?.feats?.chorusRoles||0),
  hard('harmony-fast','双声速写','5 秒合唱 10 题答对至少 8 题',8,s=>s.ability?.feats?.chorusFast||0),
  hard('harmony-blind','不看谱','合唱盲选单局连中 5 题',5,s=>s.ability?.feats?.chorusBlind||0),
  hard('career-four','四面来声','四类各有一局答对至少 5 题',4,s=>s.ability?.feats?.familiar||0),
  ...[300,700].map((goal,i)=>hard('career-'+goal,['平衡步调','全能主将'][i],'五维全部达到 '+careerValue(goal)+' 分',careerValue(goal),
    s=>Math.min(...(s.ability?.dimensions?.map(d=>d.value)||[0])))),
  hard('career-ue','巅峰训练员','个人综合达到 UE',28800,s=>s.ability?.points||0),
  fun('spectator', '看台观众', '首次观战', 1, at('spectated')),
  fun('spectator-5', '看台常客', '累计观战5场', 5, at('spectated')),
  fun('room-host', '训练赛召集人', '首次创建房间', 1, at('roomsHosted')),
  fun('voice-solo-dual', '双修耳力', '同时答对Solo与语音题', 2, stats => Number((stats.soloCorrect ?? 0) > 0) + Number((stats.voiceCorrect ?? 0) > 0)),
  fun('all-modes', '题库巡游', '体验3种题库', 3, setSize('modesPlayed')),
];

// Only explicitly named entries appear in the observation room. Shared IDs keep
// existing unlocks, progress, featured badges and tier thresholds intact.
const identifyCopy = {
  'first-hit':['初露眼力','首次答对识马题'],
  'hits-50':['观察室常客','累计答对50题'],
  'hits-250':['明察秋毫','累计答对250题'],
  'hits-1000':['特雷森名侦探','累计答对1000题'],
  'streak-3':['接连看穿','连续答对3题'],
  'streak-10':['目不转睛','连续答对10题'],
  'streak-30':['势不可挡','连续答对30题'],
  'perfect-10':['十拿十稳','常规赛10题全对'],
  'perfect-30':['一题不漏','常规赛30题全对'],
  'perfect-50':['双料满分','在两种不同题型的常规赛中各答对全部30题'],
  'perfect-all':['举一反三','在三种不同题型的常规赛中各答对全部10题'],
  'short-chain':['眼疾手快','选用题型的最短时限，单局连对20题'],
  'blind-chain':['过目不忘','盲选单局连对20题'],
  'blind-sprint':['盲识神眼','选用题型的最短时限，盲选常规赛10题全对'],
  'challenge-one30':['一命到底','1命挑战赛单局答对30题'],
  'challenge-one50':['眼力过人','1命挑战赛单局答对50题'],
  'challenge-three50':['长途健将','3命挑战赛单局答对50题'],
  'challenge-century':['百题不倦','挑战赛单局答对100题'],
  'challenge-last':['背水一战','3命挑战赛只剩最后一命时连对15题'],
  'room-four':['四人齐聚','完成一场四人冲线赛'],
  'room-four-win':['一马当先','在四人冲线赛中独得第一'],
  'room-lead':['一路领放','冲线赛从首题到终点始终独占第一'],
  'room-overtake':['末脚爆发','冲线赛在最后一题反超夺冠'],
  'room-tie':['并肩冲线','冲线赛并列第一'],
  'room-50':['赛场熟面孔','累计完成50场真人冲线赛'],
  'roles-100':['特雷森百人册','认出100位不同的马娘'],
  'oshi-first':['一眼就是她','认出本命马娘，或在同一位本命马娘的应援下答对10题'],
  'oshi-twenty':['心有灵犀','认出本命马娘20次，或在同一位本命马娘的应援下答对200题'],
  'photo-finish':['压线命中','在倒计时最后0.1秒内答对'],
  'room-only':['只有我知道','四人冲线赛中有一题只有自己答对'],
  'blind-20':['不看选项','盲选累计答对20题'],
  'short-20':['转瞬识马','选用题型的最短时限，累计答对20题'],
  'fast-10':['一眼锁定','用时不到1秒答对，累计10次'],
  'challenge-10':['独闯十关','1命挑战赛单局答对10题'],
  'challenge-30':['耐力试炼','3命挑战赛单局答对30题'],
  'race-win':['率先冲线','首次获得冲线赛第一名'],
  'race-wins-5':['常胜骑手','累计5次获得冲线赛第一名'],
  'blind-perfect':['火眼金睛','盲选常规赛10题全对'],
  'short-perfect':['电光石火','选用题型的最短时限，常规赛10题全对'],
  'rating-s':['王牌观察员','单局评级达到S或以上'],
  'rating-ue':['识马达人','单局获得UE评级'],
  'collect-30':['我的马娘图鉴','在图鉴中收集30位不同的马娘'],
  'career-four':['四域通晓','造型、细节、资料、台词四类各有一局答对至少5题'],
  'career-300':['全面开花','五维能力均达到'+careerValue(300)+'分'],
  'career-700':['全能主将','五维能力均达到'+careerValue(700)+'分'],
  'career-ue':['首席观察员','个人综合评级达到UE'],
  'spectator':['看台初体验','首次观战冲线赛'],
  'spectator-5':['看台常客','累计观战5场冲线赛'],
  'room-host':['好友召集令','首次创建冲线赛房间'],
  'all-modes':['初探特雷森','体验3种不同的识马题型'],
};
const identifyAxes = ['先人一步','长程不倦','洞若观火','逆境突围','博闻强记'];
const identifyAchievements = achievements.flatMap(item => {
  if (item.id.startsWith('axis-')) {
    const [,axis,tier] = item.id.split('-');
    return [{ ...item, name:identifyAxes[axis]+' '+['Ⅰ','Ⅱ','Ⅲ'][tier], desc:axes[axis]+'达到'+item.target+'分' }];
  }
  const copy = identifyCopy[item.id];
  if (!copy) return [];
  const progress = item.id === 'short-perfect'
    ? runCount(run => run.play === 'standard' && shortClock(run) && perfect(run, 10))
    : item.progress;
  return [{ ...item, name:copy[0], desc:copy[1], progress }];
});

export function evaluateAchievements(stats = {}, previous = {}, isIdentify = isIdentifyStats(stats)) {
  return (isIdentify ? identifyAchievements : achievements).map(({ progress: measure, ...item }) => {
    const progress = bounded(Math.max(measure(stats), previous[item.id]?.progress ?? 0), item.target);
    return { ...item, progress, unlocked: progress >= item.target || previous[item.id]?.unlocked === true };
  });
}

export function recordListeningRound(stats = {}, result, config) {
  const previous = stats.roundIds ?? [];
  if (result.rejection || previous.includes(result.questionId)) return stats;
  const identify = isIdentifyConfig(config);
  if (identify && (config.practice || !identifyLimits.includes(config.timeLimit))) return stats;
  const next = { ...stats, roundIds: [...previous, result.questionId].slice(-200),
    modesPlayed: [...new Set([...(stats.modesPlayed ?? []), config.mode])] };
  function increment(key) { next[key] = (next[key] ?? 0) + 1; }
  if (result.correct && !(identify && result.timedOut)) {
    increment('correct');
    increment('streak');
    next.missStreak = 0;
    next.bestStreak = Math.max(next.streak, next.bestStreak ?? 0);
    const mode = { 'chara-solo': 'soloCorrect', 'chara-voice': 'voiceCorrect', song: 'songCorrect' }[config.mode];
    if (mode) increment(mode);
    if (config.answerMode === 'blind') increment('blindCorrect');
    if (identify ? shortClock(config) : config.timeLimit === 2) increment('shortCorrect');
    if (result.elapsedMs < 1000 && (!identify || result.elapsedMs > 0)) increment('fastCorrect');
    if (identify && photoFinish(result, config)) next.photoFinish = 1;
    if (!identify && config.play === 'race' && result.expected?.length === 2) increment('chorusCorrect');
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
  if (isIdentifyConfig(run.config) && (!identifyLimits.includes(run.config.timeLimit) || run.abandoned)) return stats;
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
  const identify = isIdentifyConfig(run.config);
  if (identify && (!identifyLimits.includes(timeLimit) || run.practice || run.abandoned || run.ranked === false)) return stats;
  const short = identify ? shortClock(run.config) : timeLimit === 2;
  const max = (key, n) => { next[key] = Math.max(next[key] || 0, n || 0); };
  const add = (key, values) => { next[key] = [...new Set([...(next[key] || []), ...values])]; };
  if (identify) add('modesPlayed',[mode]);
  if (run.kind !== 'room') {
    if (play === 'standard' && perfect(run,30)) add('perfectThirty',[mode]);
    if (play === 'standard' && perfect(run,10)) {
      add('perfectTen',[mode]);
      if (short && answerMode === 'blind') next.blindSprint = 1;
    }
    if (play === 'challenge') max(lives === 1 ? 'oneBest' : 'threeBest',run.correct);
    if (!identify && play === 'race' && perfect(run,30)) next.duetPerfect = 1;
  }
  const known = new Set();
  let chain = 0, misses = 0;
  for (const r of run.rounds || []) {
    if (!r.correct || (identify && (r.timedOut || r.rejection))) { chain = 0; misses++; continue; }
    chain++;
    if (short) max('shortChain',chain);
    if (answerMode === 'blind') max('blindChain',chain);
    if (play === 'challenge' && lives === 3 && misses === 2) max('lastChain',chain);
    if (photoFinish(r,run.config)) next.photoFinish = 1;
    const ids = identify ? identifiedRoles(r,mode) : (r.expected || []).map(a => a.id ?? a);
    for (const id of ids) known.add(id);
    if (run.oshi && mode !== 'song' && ids.includes(run.oshi)) next.oshiHits = (next.oshiHits || 0) + 1;
  }
  if (run.oshi) next.support = { ...next.support, [run.oshi]: (next.support?.[run.oshi] || 0) + run.correct };
  add(mode === 'song' ? 'knownSongs' : 'knownRoles',known);
  if (identify && visual.includes(mode.slice('identify-'.length))) add('collected',known);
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
