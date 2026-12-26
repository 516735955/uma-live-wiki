'use strict';
const horses = require('../../../data/sources/battle/identify-races.json');
const { playableUma } = require('../../../data/sources/battle/allowlists.json');
const { shuffle, rng } = require('./identify-random');
const ids = playableUma.filter(id => horses[id]);
if (ids.length !== playableUma.length || Object.keys(horses).some(id => !playableUma.includes(id)))
  throw new Error('identify history roster does not match playableUma');
const index = new Map();
const legacyIndex = new Map();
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
function evidenceFor(id,text,lookup=index) {
  const h=horses[id];
  if(lookup.has(text))return lookup.get(text).has(id);
  if(text===record(h))return true;
  if(text.includes('年获得'))return !!h.award && text===h.award.year+' 年获得「'+awardName(h.award.title)+'」';
  if(text.startsWith('赢过'))return h.races.some(r=>r.place===1&&text==='赢过《'+raceName(r.name)+'》，生涯共 '+h.wins+' 胜');
  return text==='生涯共出赛 '+h.runs+' 次，曾战分级赛 '+(lookup===legacyIndex?h.races:(h.starts||h.races)).length+' 场'
    || text==='生涯 '+h.runs+' 战未尝一胜' && h.wins===0;
}
for (const [id,h] of Object.entries(horses)) {
  // New generated files carry all verified starts. Older files remain readable
  // and use the eligible placing pool as a conservative fallback.
  const starts = h.starts || h.races;
  const hints = new Set([h.year+' 年出生','毛色为'+coatName(h.coat),'出生于'+h.country+'的'+h.sex,h.month+' 月出生']);
  for(const race of starts) {
    if(race.course && placeName(race.course))hints.add('曾在'+placeName(race.course)+'出战分级赛');
    if(race.distance)hints.add('曾出赛 '+race.distance+' 米的'+race.surface+'分级赛');
  }
  clues.set(id, [...hints]);
  const legacyHints = new Set([h.year+' 年出生','毛色为'+coatName(h.coat),'出生于'+h.country+'的'+h.sex,h.month+' 月出生']);
  for (const race of h.races) {
    if (race.course && placeName(race.course)) legacyHints.add('曾在'+placeName(race.course)+'出战分级赛');
    if (race.distance) legacyHints.add('曾出赛 '+race.distance+' 米的'+race.surface+'分级赛');
  }
  for(const hint of [...hints,...h.races.map(result),born(h)]) {
    if(!index.has(hint))index.set(hint,new Set());
    index.get(hint).add(id);
  }
  for(const hint of [...legacyHints,...h.races.map(result),born(h)]) {
    if(!legacyIndex.has(hint))legacyIndex.set(hint,new Set());
    legacyIndex.get(hint).add(id);
  }
}

// Precompute only valid two-clue intersections; no enumeration of the
// entire roster on the request path, even when several rooms start together.
function buildOpenings(factMap,lookup) {
  const output = new Map();
  for(const [id,facts] of factMap) {
  const pairs=[];
  for (const a of facts) for (const b of facts) {
    if (a===b || (a.includes('出生')&&b.includes('出生') && !a.includes('出生于')&&!b.includes('出生于'))) continue;
    const group=lookup.get(a), shared=lookup.get(b);
    if(group.size<4)continue;
    let same=0,different=0;
    for(const k of group){
      if(k===id)continue;
      if(shared.has(k))same++;else different++;
      if(same>=2&&different>=2)break;
    }
    if(same && different)pairs.push({a,b});
  }
  const preferred=pairs.filter(pair=>/出生|毛色/.test(pair.a));
    output.set(id,preferred.length?preferred:pairs);
  }
  return output;
}
const openings = buildOpenings(clues,index);
const legacyClues = new Map();
for (const [id,h] of Object.entries(horses)) {
  const hints = new Set([h.year+' 年出生','毛色为'+coatName(h.coat),'出生于'+h.country+'的'+h.sex,h.month+' 月出生']);
  for (const race of h.races) {
    if (race.course) hints.add('曾在'+placeName(race.course)+'出战分级赛');
    if (race.distance) hints.add('曾出赛 '+race.distance+' 米的'+race.surface+'分级赛');
  }
  legacyClues.set(id,[...hints]);
}
const legacyOpenings = buildOpenings(legacyClues,legacyIndex);
const tier={G1:1,'JpnⅠ':1,G2:2,'JpnⅡ':2,G3:3,'JpnⅢ':3};
function question(id,rnd,{legacyDaily=false,excluded}={}) {
  const h=horses[id];
  const starts=legacyDaily ? legacyOpenings.get(id) : openings.get(id);
  const lookup=legacyDaily ? legacyIndex : index;
  if(!starts.length)throw new Error('Missing history intersection: '+id);
  const start=Math.floor(rnd()*starts.length);
  let {a,b}=starts[start];
  let eligible;
  if(excluded?.size){
    for(let offset=0;offset<starts.length;offset++){
      const pair=starts[(start+offset)%starts.length];
      const pool=[...lookup.get(pair.a)].filter(k=>k!==id&&!excluded.has(k));
      const same=pool.filter(k=>lookup.get(pair.b).has(k)).length;
      if(pool.length<3||!same||same===pool.length)continue;
      a=pair.a;b=pair.b;eligible=pool;break;
    }
  }
  const others=shuffle(eligible||[...lookup.get(a)].filter(k=>k!==id),rnd);
  const same=others.filter(k=>lookup.get(b).has(k));
  const different=others.filter(k=>!lookup.get(b).has(k));
  const n=different.length<2?2:same.length<2?1:rnd()<.5?1:2;
  const choices=shuffle([id,...same.slice(0,n),...different.slice(0,3-n)],rnd);
  const unique=text=>choices.filter(k=>lookup.get(text)?.has(k)).length===1;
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
  if(!unique(thirdText))throw new Error('Ambiguous third clue: '+id);
  const fourthText=fourth ? result(fourth) : record(h);
  const fifthCandidates=[
    h.award && awardName(h.award.title) ? h.award.year+' 年获得「'+awardName(h.award.title)+'」' : null,
    freshBest.length ? '赢过《'+raceName(freshBest[0].name)+'》，生涯共 '+h.wins+' 胜' : null,
    fourth ? record(h) : null,
    g1Wins.length ? '赢过《'+raceName(g1Wins[0].name)+'》，生涯共 '+h.wins+' 胜' : null,
    born(h),
    !legacyDaily&&!h.wins?'生涯 '+h.runs+' 战未尝一胜':null,
    '生涯共出赛 '+h.runs+' 次，曾战分级赛 '+(legacyDaily?h.races:(h.starts||h.races)).length+' 场',
  ].filter(Boolean);
  const fifthText=fifthCandidates.find(text=>text!==thirdText && text!==fourthText && text!==a && text!==b) || fifthCandidates[0];
  const clueList=[a,b,thirdText,fourthText,fifthText];
  return {type:'history',answer:id,choices,clues:clueList,
    reveal:{horseId:id,raceId:third?.id,
      evidence:Object.fromEntries(choices.map(choice=>[choice,clueList.map(text=>evidenceFor(choice,text,lookup))]))}};
}

function historyDeck({count=10,seed,legacyDaily=false,balance=count===10}){
  const rnd=rng(seed);
  const deck=shuffle(ids,rnd).slice(0,count);
  return deck.map((id,i)=>question(id,rnd,{legacyDaily,
    excluded:balance&&!legacyDaily?new Set(deck.slice(0,i)):null}));
}
module.exports={historyDeck, raceName, placeName, gradeName, awardName, coatName};
