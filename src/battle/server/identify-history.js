'use strict';
const horses = require('../../../data/sources/battle/identify-races.json');
const { shuffle, rng } = require('./identify-random');
const ids = Object.keys(horses);
const index = new Map();
const clues = new Map();
const born = h => h.year+' 年 '+h.month+' 月 '+h.day+' 日出生';
const record = h => '生涯共出赛 '+h.runs+' 次，取得 '+h.wins+' 胜';
const result = r => r.date.slice(0,4)+' 年「'+r.name+'」'+r.grade+' 第 '+r.place+' 名';
const landmark = {
  haruurara:[born(horses.haruurara)+'，在高知出道','从未尝过胜利的滋味','在高知出赛 113 次，因连败而走红'],
  maruzensky:[born(horses.maruzensky)+'，在中山出道','在朝日杯三岁锦标大差冲线','生涯八战全胜，八场合计领先约 61 个马身'],
};
for (const [id,h] of Object.entries(horses)) {
  const hints = new Set([h.year+' 年出生','毛色为'+h.coat,'出生于'+h.country+'的'+h.sex,h.month+' 月出生']);
  for(const race of h.races) {
    if(race.course)hints.add('曾在'+race.course+'出战分级赛');
    if(race.distance)hints.add('曾出赛 '+race.distance+' 米的'+race.surface+'分级赛');
  }
  clues.set(id, [...hints]);
  for(const hint of [...hints,...h.races.map(result),born(h)]) {
    if(!index.has(hint))index.set(hint,new Set());
    index.get(hint).add(id);
  }
}

function question(id,rnd) {
  const h=horses[id];
  const facts=shuffle(clues.get(id),rnd);
  const pairs=[];
  for (const a of facts) for (const b of facts) {
    if (a===b || (a.includes('出生')&&b.includes('出生') && !a.includes('出生于')&&!b.includes('出生于'))) continue;
    const candidates=[...index.get(a)].filter(k=>index.get(b).has(k));
    if(candidates.length>=2 && candidates.length<index.get(a).size)pairs.push({a,b,candidates});
  }
  const {a,b,candidates}=pairs.find(pair=>pair.candidates.length<=12&&/出生|毛色/.test(pair.a))||pairs[0];
  const unique=text=>candidates.filter(k=>index.get(text).has(k)).length===1;
  const races=shuffle(h.races,rnd);
  const third=races.find(r=>unique(result(r)));
  const highlights=races.filter(r=>r!==third).sort((l,r)=>l.place-r.place);
  const fourth=highlights[0];
  const best=h.races.filter(r=>r.place===1&&['G1','JpnⅠ'].includes(r.grade));
  const hints=landmark[id] || [
    third ? result(third) : born(h),
    fourth ? result(fourth) : record(h),
    h.award ? h.award.year+' 年获评「'+h.award.title.split('/')[0]+'」' :
      best.length ? '赢过「'+best[0].name+'」，生涯共 '+h.wins+' 胜' : fourth ? record(h) : born(h)
  ];
  const choices=shuffle([id,...shuffle(ids.filter(k=>k!==id),rnd).slice(0,3)],rnd);
  return {type:'history',answer:id,choices,clues:[a,b,...hints],
    reveal:{horseId:id,raceId:third?.id||fourth?.id}};
}

function historyDeck({count=10,seed}){
  const rnd=rng(seed);
  return shuffle(ids,rnd).slice(0,count).map(id=>question(id,rnd));
}
module.exports={historyDeck};
