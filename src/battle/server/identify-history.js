'use strict';
const horses = require('../../../data/sources/battle/identify-races.json');
const { shuffle, rng } = require('./identify-random');
const ids = Object.keys(horses);
const index = new Map();
const clues = new Map();
const born = h => h.year+' 年 '+h.month+' 月 '+h.day+' 日出生';
const record = h => '生涯共出赛 '+h.runs+' 次，取得 '+h.wins+' 胜';
// Display names come from the racing catalogue plus race-specific translations.
// Use the same display string for uniqueness checks and the actual clues.
const { races, courses } = require('../../../data/sources/battle/identify-history-names.json');
const raceName = value => races[value];
const placeName = value => courses[value];
const awards = {
  '年度代表馬':'年度代表马','最優秀４歳以上牡馬':'最佳四岁及以上牡马','最優秀４歳以上牝馬':'最佳四岁及以上牝马',
  '最優秀３歳牡馬':'最佳三岁牡马','最優秀３歳牝馬':'最佳三岁牝马',
  '最優秀２歳牡馬':'最佳两岁牡马','最優秀２歳牝馬':'最佳两岁牝马',
  '最優秀スプリンター':'最佳短途马','最優秀短距離馬':'最佳短距离马','最優秀ダートホース':'最佳泥地马',
  '最優秀父内国産馬':'最佳父系国产马','特別賞':'特别奖',
  'Ｄグレード競走特別賞馬':'泥地分级赛特别奖','ＮＡＲ特別表彰馬':'地方赛马特别表彰',
  'ＮＡＲ年度代表馬':'地方赛马年度代表马','ＮＡＲ３歳最優秀馬':'地方赛马最佳三岁马'
};
const awardName = value => awards[value.split('/')[0]];
const coatName = value => value==='栃栗毛'?'深栗毛':value;
const gradeName = value => ({
  G1:'一级赛', G2:'二级赛', G3:'三级赛',
  JpnI:'日本地方一级赛', JpnII:'日本地方二级赛', JpnIII:'日本地方三级赛',
}[String(value || '').replaceAll('Ⅰ','I').replaceAll('Ⅱ','II').replaceAll('Ⅲ','III')] || '分级赛');
const result = r => r.date.slice(0,4)+' 年《'+raceName(r.name)+'》'+gradeName(r.grade)+' 第 '+r.place+' 名';
const landmark = {
  haruurara:[born(horses.haruurara)+'，在高知出道','从未尝过胜利的滋味','在高知出赛 113 次，因连败而走红'],
  maruzensky:[born(horses.maruzensky)+'，在中山出道','在朝日杯三岁锦标大差冲线','生涯八战全胜，八场合计领先约 61 个马身'],
};
for (const [id,h] of Object.entries(horses)) {
  const hints = new Set([h.year+' 年出生','毛色为'+coatName(h.coat),'出生于'+h.country+'的'+h.sex,h.month+' 月出生']);
  for(const race of h.races) {
    if(race.course)hints.add('曾在'+placeName(race.course)+'出战分级赛');
    if(race.distance)hints.add('曾出赛 '+race.distance+' 米的'+race.surface+'分级赛');
  }
  clues.set(id, [...hints]);
  for(const hint of [...hints,...h.races.map(result),born(h)]) {
    if(!index.has(hint))index.set(hint,new Set());
    index.get(hint).add(id);
  }
}

// Precompute only valid two-clue intersections; no enumeration of the
// entire roster on the request path, even when several rooms start together.
const openings = new Map();
for(const [id,facts] of clues) {
  const pairs=[];
  for (const a of facts) for (const b of facts) {
    if (a===b || (a.includes('出生')&&b.includes('出生') && !a.includes('出生于')&&!b.includes('出生于'))) continue;
    const candidates=[...index.get(a)].filter(k=>index.get(b).has(k));
    if(candidates.length>=2 && candidates.length<index.get(a).size)pairs.push({a,b,candidates});
  }
  const preferred=pairs.filter(pair=>pair.candidates.length<=12&&/出生|毛色/.test(pair.a));
  openings.set(id,preferred.length?preferred:pairs);
}
const tier={G1:1,'JpnⅠ':1,G2:2,'JpnⅡ':2,G3:3,'JpnⅢ':3};
function question(id,rnd) {
  const h=horses[id];
  const starts=openings.get(id);
  const fallbackFacts=clues.get(id)||[h.year+' 年出生','毛色为'+coatName(h.coat)];
  const opening=starts?.length ? starts[Math.floor(rnd()*starts.length)]
    : {a:fallbackFacts[0],b:fallbackFacts[1]||born(h),candidates:ids};
  const {a,b,candidates}=opening;
  const unique=text=>candidates.filter(k=>index.get(text)?.has(k)).length===1;
  const races=shuffle(h.races,rnd);
  // Save a signature win for the easier fourth clue. Break ties by race
  // grade, with the seeded shuffle choosing among equally strong results.
  const highlights=races.slice().sort((l,r)=>l.place-r.place || tier[l.grade]-tier[r.grade]);
  const third=races.find(r=>r!==highlights[0]&&unique(result(r)))||races.find(r=>unique(result(r)));
  const fourth=highlights.find(r=>r!==third);
  const g1Wins=h.races.filter(r=>r.place===1&&['G1','JpnⅠ'].includes(r.grade));
  // Prefer a G1/JpnI victory with a distinct race name not already revealed in clues #3 or #4.
  const freshBest=g1Wins.filter(r=>r!==third && r!==fourth && r.name!==third?.name && r.name!==fourth?.name);
  const thirdText=third ? result(third) : born(h);
  const fourthText=fourth ? result(fourth) : record(h);
  const fifthCandidates=[
    h.award && awardName(h.award.title) ? h.award.year+' 年获得「'+awardName(h.award.title)+'」' : null,
    freshBest.length ? '赢过《'+raceName(freshBest[0].name)+'》，生涯共 '+h.wins+' 胜' : null,
    fourth ? record(h) : null,
    g1Wins.length ? '赢过《'+raceName(g1Wins[0].name)+'》，生涯共 '+h.wins+' 胜' : null,
    born(h),
    '生涯共出赛 '+h.runs+' 次，曾战分级赛 '+h.races.length+' 场',
  ].filter(Boolean);
  const fifthText=fifthCandidates.find(text=>text!==thirdText && text!==fourthText && text!==a && text!==b) || fifthCandidates[0];
  const hints=landmark[id] || [thirdText, fourthText, fifthText];
  const plausible=shuffle(candidates.filter(k=>k!==id),rnd);
  const others=shuffle([...index.get(a)].filter(k=>!candidates.includes(k)),rnd);
  const pool=[...plausible,...others];
  if(pool.length<3)pool.push(...shuffle(ids.filter(k=>!index.get(a).has(k)),rnd));
  const choices=shuffle([id,...pool.slice(0,3)],rnd);
  return {type:'history',answer:id,choices,clues:[a,b,...hints],
    reveal:{horseId:id,raceId:third?.id||fourth?.id}};
}

function historyDeck({count=10,seed}){
  const rnd=rng(seed);
  return shuffle(ids,rnd).slice(0,count).map(id=>question(id,rnd));
}
module.exports={historyDeck, raceName, placeName, gradeName, awardName, coatName};
