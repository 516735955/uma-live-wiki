'use strict';
// Keep only usable facts in the game process. The racing catalog is read one event at a time.
const fs = require('node:fs');
const path = require('node:path');
// A release data-sync job passes an isolated candidate data directory. With
// no argument this keeps the historical repository-local invocation intact.
const root = path.resolve(process.argv[2] || path.resolve(__dirname, '../../data'));
const ids = require(path.join(root,'sources/battle/allowlists.json')).playableUma;
const range = require(path.join(root,'generated/racing/detail-index.json')).ranges.races;
const names = require(path.join(root,'sources/battle/identify-history-names.json')).races;
const details = JSON.parse(fs.readFileSync(path.join(root, 'sources/horses/horses-details.js'),'utf8')
  .replace(/^window\.HORSES_DETAIL\s*=\s*/, '').replace(/;\s*$/, ''));
const coat = {'鹿毛':'鹿毛','棗':'鹿毛','黒鹿毛':'黑鹿毛','深棗':'黑鹿毛','灰':'芦毛','栗':'栗毛','棕':'棕毛'};
const rows = {};
for (const id of ids) {
  const h = details[id];
  const [year,month,day] = h.birthdate.match(/\d+/g).map(Number);
  const records = [...h.facts.record.matchAll(/(\d+)[戦戰](\d+)[勝冠]/g)];
  if (!year || !month || !day || !records.length) throw new Error(id);
  rows[id] = {
    year,month,day,coat:coat[h.colour] || h.colour,sex:h.sex==='male'?'牡马':'牝马',
    country:{JPN:'日本',USA:'美国',IRE:'爱尔兰'}[h.country],
    runs:records.reduce((n,r)=>n+Number(r[1]),0), wins:records.reduce((n,r)=>n+Number(r[2]),0),
    award:h.awards?.find(a=>a.title.includes('年度代表')) || h.awards?.[0],
    // Keep every verified start separately. Only `races` is eligible for a
    // displayed placing clue, while `starts` proves that the horse appeared.
    starts:[], races:[],
  };
}
const grades={GI:'G1',GII:'G2',GIII:'G3',JpnI:'JpnⅠ',JpnII:'JpnⅡ',JpnIII:'JpnⅢ'};
const file = fs.openSync(path.join(root,'generated/racing/catalog.json'),'r');
for(const [id,[offset,bytes]] of Object.entries(range)){
  const buffer=Buffer.alloc(bytes);
  fs.readSync(file,buffer,0,bytes,offset);
  const race=JSON.parse(buffer);
  const grade=grades[race.grade];
  if(!grade)continue;
  for(const entry of race.entrants){
    const horse=rows[entry.prototype_id];
    const place=Number(entry.place);
    if(!horse || !Number.isInteger(place) || place<=0)continue;
    const fact={id,date:race.date,name:race.name.replace(/[（(【](?![春秋][）)]).*$/,''),grade,place,course:race.course,distance:race.distance,surface:race.surface};
    horse.starts.push(fact);
    if(!names[fact.name] || (place!==1 && race.grade.endsWith('III')))continue;
    horse.races.push(fact);
  }
}
fs.closeSync(file);
// Horses without graded starts use biographical evidence instead.
if(!Object.keys(range).length || !Object.values(rows).some(h=>h.races.length))
  throw new Error('Missing graded results');
const output=path.join(root,'sources/battle/identify-races.json');
const pending=output+'.'+process.pid;
try {
  fs.writeFileSync(pending,JSON.stringify(rows)+'\n');
  fs.renameSync(pending,output);
} finally { fs.rmSync(pending,{force:true}); }
