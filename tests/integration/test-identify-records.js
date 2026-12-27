'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../../src/battle/server/battle-store.js');
const { createRecords } = require('../../src/battle/server/identify-records.js');

const db = path.join(os.tmpdir(), `uma-identify-test-${process.pid}-${Date.now()}.sqlite`);
const dataDir = path.resolve(__dirname, '../../data');
const assetsDir = path.join(os.tmpdir(), `uma-identify-assets-${process.pid}`);
const removeDb = () => { for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(db + suffix); } catch {} } };
removeDb();
fs.mkdirSync(assetsDir, {recursive:true});
const players = ids => ids.map(id => ({id:String(id),nickname:`训练员${id}`,oshi:'specialweek'}));
const storeA = createStore(dataDir, {dbPath:db,assetsDir});
const storeB = createStore(dataDir, {dbPath:db,assetsDir});
const at = Date.parse('2026-01-01T01:00:00+08:00');
const recordsA = createRecords({store:storeA,now:()=>at,battlePlayers:players});
const recordsB = createRecords({store:storeB,now:()=>at,battlePlayers:players});

try {
  assert.equal(recordsA.reserveDaily,undefined,'retired reservation API is absent');
  const solo = {accountId:'9001',runId:'solo-1',startedAt:at,finishedAt:at+1000,type:'quote',score:1000,completed:true,
    rounds:[{answer:'specialweek',correct:true,score:1000}]};
  assert.equal(recordsA.finish(solo).scores.quote,1000);
  assert.deepEqual(storeB.identifyAccounts('identifyV2'),['9001']);
  assert.equal(recordsB.ranking({board:'type',type:'quote'})[0].accountId,'9001');
  assert.deepEqual(recordsB.profile('9001').collection,['specialweek']);

  const discovery = {accountId:'9011',runId:'first-look',startedAt:at,finishedAt:at+1000,type:'eyes',completed:true,
    rounds:[{answer:'specialweek',correct:true,costumeId:'100102'},{answer:'silencesuzuka',correct:false,costumeId:'100201'}]};
  assert.deepEqual(recordsA.finish(discovery).discoveries,[{id:'specialweek',part:'eyes',outfit:'100102'}]);
  assert.deepEqual(recordsB.finish(discovery).discoveries,[{id:'specialweek',part:'eyes',outfit:'100102'}]);
  assert.ok(!('identifyV2' in storeA.profile('9011').stats));
  const rev = storeA.writeIdentifyState('sample',at,at+2000,{step:1});
  assert.equal(storeB.writeIdentifyState('sample',at,at+4000,{step:2}),null);
  const nextRev = storeB.writeIdentifyState('sample',at,at+5000,{step:3},rev);
  assert.ok(nextRev);
  assert.equal(storeA.writeIdentifyState('sample',at,at,null,rev),null);
  assert.equal(storeA.readIdentifyState('sample',at).value.step,3);
  assert.equal(storeA.readIdentifyState('sample',at+5000),null);
  storeA.purgeIdentifyState(at+5000);
  assert.equal(storeB.readIdentifyState('sample',at),null);
  recordsA.finish({...discovery,type:'ears',runId:'new-ear'});
  assert.deepEqual(recordsB.profile('9011').discoveries.specialweek.parts,['eyes','ears']);
  assert.deepEqual(recordsA.profile('9011').discoveries.specialweek.outfits,['100102']);
  assert.deepEqual(recordsB.profile('9011').collection,['specialweek']);

  for (let i=1;i<=3;i++) recordsA.finish({accountId:'9002',runId:`room-${i}`,startedAt:at+i,finishedAt:at+i,
    type:'profile',score:9000,room:true,won:true,completed:true,rounds:[{answer:'specialweek',correct:true,score:9000}]});
  assert.equal(recordsB.profile('9002').typeScores.profile,0);
  assert.equal(recordsB.profile('9002').badges.includes('identify-room-streak'),true);
  assert.equal(recordsB.ranking({board:'overall'}).some(row=>row.accountId==='9002'),false);

  assert.deepEqual(recordsB.ranking({board:'daily',type:'ears'}),[],'daily board is removed');
  const revisionBeforeDaily = storeA.identifyRevision();
  assert.equal(recordsA.finish({...solo,runId:'daily-legacy',daily:true}),null,'daily writes are rejected');
  assert.equal(storeA.identifyRevision(),revisionBeforeDaily,'rejected daily write is side-effect free');
  assert.equal(storeB.careers().some(row=>row[0]==='9001'),false);

  const growth = recordsA.finish({...solo,runId:'solo-best',score:9000,finishedAt:at+2000});
  assert.ok(growth.best && growth.gain>0);
  assert.equal(recordsB.profile('9001').typeScores.quote,9000);
  assert.equal(recordsB.ranking({board:'type',type:'quote'})[0].score,9000);
  assert.equal(recordsA.ranking({board:'overall'})[0].nickname,'训练员9001');

  for(let i=0;i<32;i++) recordsA.finish({accountId:String(5000+i),type:'history',runId:`leader-${i}`,
    score:i===1?8500:8500-i*100,completed:true});
  const board = recordsB.ranking({board:'type',type:'history',viewerId:'5031'});
  assert.equal(board.length,31);
  assert.deepEqual(board.slice(0,3).map(r=>r.rank),[1,1,3]);
  assert.equal(board.at(-1).rank,32);
  assert.equal(recordsB.ranking({board:'type',type:'history',viewerId:'5001'}).length,30);
  assert.equal(recordsB.ranking({board:'type',type:'history'}).length,30);

  const halfWrongHalfRight = [...Array.from({length:5},()=>({correct:false})),...Array.from({length:5},()=>({correct:true}))];
  const halfRightHalfWrong = [...Array.from({length:5},()=>({correct:true})),...Array.from({length:5},()=>({correct:false}))];
  recordsA.finish({accountId:'9012',runId:'streak-1',startedAt:at,type:'profile',score:4000,completed:true,rounds:halfWrongHalfRight});
  assert.equal(recordsB.profile('9012').badges.includes('identify-ten-streak'),false);
  assert.equal(recordsB.profile('9012').badges.includes('identify-perfect'),false);
  recordsA.finish({accountId:'9012',runId:'streak-2',startedAt:at+2000,type:'profile',score:4000,completed:true,rounds:halfRightHalfWrong});
  assert.equal(recordsB.profile('9012').badges.includes('identify-ten-streak'),true);
  assert.equal(recordsB.profile('9012').badges.includes('identify-perfect'),false);
  const allRight = Array.from({length:10},()=>({correct:true}));
  recordsA.finish({accountId:'9012',runId:'streak-3',startedAt:at+4000,type:'profile',score:8000,completed:true,rounds:allRight});
  assert.equal(recordsB.profile('9012').badges.includes('identify-perfect'),true);

  for(let i=0;i<13;i++) recordsA.finish({accountId:'9020',runId:`long-streak-${i}`,startedAt:at+i*1000,
    type:'profile',score:8000,completed:true,rounds:allRight});
  assert.equal(recordsB.profile('9020').winStreak,130);
  for(let i=0;i<105;i++) recordsA.finish({accountId:'9021',runId:`long-room-${i}`,startedAt:at+i*1000,
    type:'profile',score:5000,room:true,won:true,completed:true,rounds:[{correct:true}]});
  assert.equal(recordsB.profile('9021').roomWinStreak,105);
  recordsB.finish({accountId:'9021',runId:'long-room-0',type:'profile',score:5000,room:true,won:true,completed:true,rounds:[{correct:true}]});
  assert.equal(recordsB.profile('9021').roomWinStreak,105,'a retried result outlives the 100-entry shelf');
  recordsB.finish({accountId:'9022',runId:'unknown-look',type:'eyes',completed:true,rounds:[{answer:'specialweek',correct:true}]});
  assert.deepEqual(recordsA.profile('9022').discoveries.specialweek.outfits,[]);

  storeA.syncProfile('9040',p=>({...p,stats:{...p.stats,identifyV2:{version:2,types:{quote:{best:2000,score:6400,attempts:1}},history:[],collection:{},badges:[],featured:[]}}}));
  assert.equal(recordsA.profile('9040').typeScores.quote,6400,'published score is retained as a floor');
  const belowFloor = recordsA.finish({accountId:'9040',runId:'published-floor',type:'quote',score:5000,completed:true});
  assert.equal(belowFloor.best,false,'a new result below the published floor is not a personal high');
  assert.equal(recordsB.profile('9040').typeScores.quote,6400,'ordinary result cannot lower published score');

  const revBeforeFeature = storeA.identifyRevision();
  recordsA.feature('9001',['identify-first']);
  const revAfterFeature = storeA.identifyRevision();
  recordsA.feature('9001',['identify-first']);
  assert.equal(storeA.identifyRevision(),revAfterFeature,'unchanged feature() must not bump identifyRevision');
  storeA.syncProfile('9001',p=>({...p,stats:{...p.stats,highestRating:777}}));
  assert.equal(storeA.identifyRevision(),revAfterFeature,'listening-game syncProfile must not invalidate standings');
  assert.ok(revAfterFeature>=revBeforeFeature);

  storeA.syncProfile('9030',p=>({...p,stats:{...p.stats,identify:{version:1,
    history:[{runId:'legacy-run',at,type:'eyes',score:9999,completed:true,correct:10,played:10}],
    collection:{specialweek:{seen:at,correct:true,parts:['eyes'],outfits:['legacy-costume'],lastByPart:{eyes:'legacy-costume'}}},
    badges:['identify-master'],featured:['identify-master'],bestStreak:88,currentStreak:88,
    types:{eyes:{best:9999,attempts:10}},daily:{},reservations:{},bestSevenDayByType:{}}}}));
  const isolated = recordsA.profile('9030');
  assert.deepEqual(isolated.collection,['specialweek']);
  assert.equal(isolated.history.some(row=>row.runId==='legacy-run'),true);
  assert.equal(isolated.badges.includes('identify-master'),false);
  assert.equal(isolated.featured.includes('identify-master'),false);
  assert.equal(isolated.winStreak,0);
  assert.equal(isolated.typeScores.eyes,0);
  const v2 = recordsA.finish({accountId:'9030',runId:'new-run',type:'eyes',score:8000,completed:true,
    rounds:[{answer:'specialweek',correct:true,costumeId:'new-costume'}]});
  assert.equal(v2.earned.includes('identify-master'),false);
  assert.equal(recordsA.profile('9030').discoveries.specialweek.outfits.includes('legacy-costume'),true);
  assert.equal(recordsA.profile('9030').discoveries.specialweek.outfits.includes('new-costume'),true);

  assert.equal(recordsA.observe({type:'eyes',question:{answer:'right',choices:['right','wrong-a']},rows:[
    {pick:'wrong-a',correct:false,elapsedMs:1200},{pick:'right',correct:true,elapsedMs:500},{pick:'wrong-b',correct:false,timeout:true,stage:2}]}),true);
  for(let i=0;i<24;i++) recordsA.observe({type:'eyes',question:{answer:'right',choices:['right','wrong-a']},rows:[{pick:'wrong-a',correct:false}]});
  assert.equal(recordsA.feedback('eyes','right','wrong-a'),25/26);
  recordsA.observe({source:'daily',type:'eyes',question:{answer:'other',choices:['other','d']},rows:[{pick:'d'}]});
  assert.equal(storeB.readIdentifyFeedback('daily-eyes').length,0,'retired daily telemetry is not written');
  console.log('identify records integration ok');
} finally {
  storeA.close();
  storeB.close();
  try { fs.rmdirSync(assetsDir); } catch {}
  removeDb();
}
