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
fs.mkdirSync(assetsDir, { recursive: true });
const players = ids => ids.map(id => ({ id: String(id), nickname: `训练员${id}`, oshi: 'specialweek' }));
const storeA = createStore(dataDir, { dbPath: db, assetsDir });
const storeB = createStore(dataDir, { dbPath: db, assetsDir });
const at = Date.parse('2026-01-01T01:00:00+08:00');
const recordsA = createRecords({ store: storeA, now: () => at, battlePlayers: players });
const recordsB = createRecords({ store: storeB, now: () => at, battlePlayers: players });

try {
  assert.equal(recordsA.reserveDaily({ accountId: '9001', runId: 'identify-1', type: 'quote', startedAt: at }), true);
  assert.equal(recordsB.reserveDaily({ accountId: '9001', runId: 'identify-2', type: 'quote', startedAt: at }), false);
  assert.equal(recordsA.finish({ accountId: '9001', runId: 'identify-1', startedAt: at, finishedAt: at + 1000,
    type: 'quote', score: 1000, daily: true, completed: true,
    rounds: [{ answer: 'specialweek', correct: true, score: 1000 }] }).scores.quote, 571);
  assert.deepEqual(storeB.identifyAccounts('identifyV2'), ['9001']);
  assert.equal(recordsB.ranking({ board: 'type', type: 'quote' })[0].accountId, '9001');
  assert.deepEqual(recordsB.profile('9001').collection, ['specialweek']);
  const discovery = {accountId:'9011',runId:'first-look',startedAt:at,finishedAt:at+1000,type:'eyes',completed:true,
    rounds:[{answer:'specialweek',correct:true,costumeId:'100102'},{answer:'silencesuzuka',correct:false,costumeId:'100201'}]};
  assert.deepEqual(recordsA.finish(discovery).discoveries,[{id:'specialweek',part:'eyes',outfit:'100102'}]);
  assert.deepEqual(recordsB.finish(discovery).discoveries,[{id:'specialweek',part:'eyes',outfit:'100102'}]);
  assert.ok(!('identifyV2' in storeA.profile('9011').stats));
  const rev=storeA.writeIdentifyState('sample',at,at+2000,{step:1});
  assert.equal(storeB.writeIdentifyState('sample',at,at+4000,{step:2}),null);
  const nextRev=storeB.writeIdentifyState('sample',at,at+5000,{step:3},rev);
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
  assert.equal(recordsB.profile('9001').badges.includes('identify-seven-days'), false);

  // Room finishes are retained for the player but never raise formal type
  // scores or enter the public ranking; three room wins unlock the room streak.
  for (let i = 1; i <= 3; i++) recordsA.finish({ accountId: '9002', runId: `room-${i}`, startedAt: at + i,
    finishedAt: at + i, type: 'profile', score: 9000, room: true, won: true, completed: true,
    rounds: [{ answer: 'specialweek', correct: true, score: 9000 }] });
  assert.equal(recordsB.profile('9002').typeScores.profile, 0);
  assert.equal(recordsB.profile('9002').badges.includes('identify-room-streak'), true);
  assert.equal(recordsB.ranking({ board: 'overall' }).some(row => row.accountId === '9002'), false);

  // A reserved but unfinished attempt is consumed, but has no score and no
  // ranking row. A completed zero-point daily attempt remains visible on the
  // daily board.
  assert.equal(recordsA.reserveDaily({ accountId: '9003', runId: 'reserved-only', type: 'ears', startedAt: at }), true);
  assert.equal(recordsB.ranking({ board: 'overall' }).some(row => row.accountId === '9003'), false);
  assert.equal(recordsA.reserveDaily({ accountId: '9004', runId: 'zero', type: 'ears', startedAt: at }), true);
  recordsA.finish({ accountId: '9004', runId: 'zero', startedAt: at, finishedAt: at + 2,
    type: 'ears', score: 0, daily: true, completed: true, rounds: [{ correct: false }] });
  assert.equal(recordsB.ranking({ board: 'daily', type: 'ears' }).some(row => row.accountId === '9004'), true);

  // An identify-only account is enumerated for the knowledge board but does not
  // create a listening career row.
  assert.equal(storeB.careers().some(row => row[0] === '9001'), false);
  for (let i=1; i<7; i++) {
    const startedAt=at+i*86400000, runId='test-'+i;
    recordsA.reserveDaily({accountId:'9001',type:'quote',startedAt,runId});
    recordsB.finish({accountId:'9001',type:'quote',startedAt,runId,daily:true,score:1000,completed:true});
  }
  assert.equal(recordsB.profile('9001').typeScores.quote,4000);
  assert.ok(recordsA.profile('9001').badges.includes('identify-seven-days'));
  const growth=recordsA.finish({accountId:'9001',type:'quote',runId:'-solo',completed:true,score:9000});
  assert.ok(growth.best && growth.gain > 0);
  assert.equal(recordsB.profile('9001').typeScores.quote,9400);
  assert.equal(recordsB.ranking({board:'type',type:'quote'})[0].score,9400);
  assert.equal(recordsA.ranking({board:'overall'})[0].nickname,'训练员9001');
  const night=Date.parse('2026-12-31T23:59:59+08:00');
  recordsA.reserveDaily({accountId:'9005',type:'ears',startedAt:night,runId:'before'});
  recordsB.reserveDaily({accountId:'9005',type:'tail',startedAt:night+2000,runId:'after'});
  assert.ok(recordsA.finish({accountId:'9005',type:'ears',daily:true,startedAt:night,finishedAt:night+3000,score:700,completed:true,runId:'before'}));
  assert.equal(recordsB.ranking({board:'daily',date:'2026-12-31',type:'ears'})[0].score,700);
  assert.equal(recordsB.ranking({board:'daily',date:'2027-01-01',type:'ears'}).length,0);
  for(let i=0;i<32;i++) recordsA.finish({accountId:String(5000+i),type:'history',runId:'leader-'+i,
    score:i===1?8500:8500-i*100,completed:true});
  const board=recordsB.ranking({board:'type',type:'history',viewerId:'5031'});
  assert.equal(board.length,31);
  assert.deepEqual(board.slice(0,3).map(r=>r.rank),[1,1,3]);
  assert.equal(board.at(-1).rank,32);
  assert.equal(recordsB.ranking({board:'type',type:'history',viewerId:'5001'}).length,30);
  assert.equal(recordsB.ranking({board:'type',type:'history'}).length,30);

  // Cumulative 10-answer streak across games unlocks identify-ten-streak
  // without unlocking single-game perfect (identify-perfect).
  const halfWrongHalfRight = [
    ...Array.from({length:5}, (_,i)=>({answer:'specialweek',correct:false,score:0})),
    ...Array.from({length:5}, (_,i)=>({answer:'specialweek',correct:true,score:800})),
  ];
  const halfRightHalfWrong = [
    ...Array.from({length:5}, (_,i)=>({answer:'specialweek',correct:true,score:800})),
    ...Array.from({length:5}, (_,i)=>({answer:'specialweek',correct:false,score:0})),
  ];
  recordsA.finish({accountId:'9012',runId:'streak-1',startedAt:at,finishedAt:at+1000,
    type:'profile',score:4000,completed:true,rounds:halfWrongHalfRight});
  assert.equal(recordsB.profile('9012').badges.includes('identify-ten-streak'),false);
  assert.equal(recordsB.profile('9012').badges.includes('identify-perfect'),false);
  recordsA.finish({accountId:'9012',runId:'streak-2',startedAt:at+2000,finishedAt:at+3000,
    type:'profile',score:4000,completed:true,rounds:halfRightHalfWrong});
  assert.equal(recordsB.profile('9012').badges.includes('identify-ten-streak'),true);
  assert.equal(recordsB.profile('9012').badges.includes('identify-perfect'),false);
  const allRight = Array.from({length:10}, ()=>({answer:'specialweek',correct:true,score:800}));
  recordsA.finish({accountId:'9012',runId:'streak-3',startedAt:at+4000,finishedAt:at+5000,
    type:'profile',score:8000,completed:true,rounds:allRight});
  assert.equal(recordsB.profile('9012').badges.includes('identify-perfect'),true);

  // Streaks past 120 (MAX_DAYS) and room win streaks past 100 must never be truncated.
  for (let i = 0; i < 13; i++) {
    recordsA.finish({accountId:'9020',runId:`long-streak-${i}`,startedAt:at+i*1000,finishedAt:at+i*1000+500,
      type:'profile',score:8000,completed:true,rounds:allRight});
  }
  assert.equal(recordsB.profile('9020').winStreak, 130);
  for (let i = 0; i < 105; i++) {
    recordsA.finish({accountId:'9021',runId:`long-room-${i}`,startedAt:at+i*1000,finishedAt:at+i*1000+500,
      type:'profile',score:5000,room:true,won:true,completed:true,rounds:[{answer:'specialweek',correct:true,score:5000}]});
  }
  assert.equal(recordsB.profile('9021').roomWinStreak, 105);
  recordsB.finish({accountId:'9021',runId:'long-room-0',type:'profile',score:5000,
    room:true,won:true,completed:true,rounds:[{answer:'specialweek',correct:true,score:5000}]});
  assert.equal(recordsB.profile('9021').roomWinStreak,105,'a retried result outlives the 100-entry shelf');
  recordsB.finish({accountId:'9022',runId:'unknown-look',type:'eyes',completed:true,
    rounds:[{answer:'specialweek',correct:true}]});
  assert.deepEqual(recordsA.profile('9022').discoveries.specialweek.outfits,[]);

  // Cache isolation: duplicate reserveDaily, no-op feature, and listening-game
  // profile writes must not bump storeA.identifyRevision().
  const revBefore = storeA.identifyRevision();
  assert.equal(recordsA.reserveDaily({ accountId: '9001', runId: 'dup-check', type: 'quote', startedAt: at }), false);
  assert.equal(storeA.identifyRevision(), revBefore, 'duplicate reserveDaily must not invalidate identify standings');
  recordsA.feature('9001', ['identify-first']);
  const revAfterFeature = storeA.identifyRevision();
  recordsA.feature('9001', ['identify-first']);
  assert.equal(storeA.identifyRevision(), revAfterFeature, 'unchanged feature() must not bump identifyRevision');
  storeA.syncProfile('9001', p => ({ ...p, stats: { ...p.stats, highestRating: 777 } }));
  assert.equal(storeA.identifyRevision(), revAfterFeature, 'listening-game syncProfile must not invalidate identify standings');

  // v2 is an isolated competitive ledger. The old ledger remains available
  // for the wardrobe/history shelf, but contributes no score, badge, feature,
  // streak, or ranking state to the new ledger.
  storeA.syncProfile('9030', p => ({ ...p, stats: { ...p.stats, identify: {
    version: 1, history: [{ runId: 'legacy-run', at, type: 'eyes', score: 9999, completed: true, correct: 10, played: 10 }],
    collection: { specialweek: { seen: at, correct: true, parts: ['eyes'], outfits: ['legacy-costume'], lastByPart: { eyes: 'legacy-costume' } } },
    badges: ['identify-master'], featured: ['identify-master'], bestStreak: 88, currentStreak: 88,
    types: { eyes: { best: 9999, attempts: 10 } }, daily: {}, reservations: {}, bestSevenDayByType: {}
  } } }));
  const isolated = recordsA.profile('9030');
  assert.deepEqual(isolated.collection, ['specialweek']);
  assert.equal(isolated.history.some(row => row.runId === 'legacy-run'), true);
  assert.equal(isolated.badges.includes('identify-master'), false);
  assert.equal(isolated.featured.includes('identify-master'), false);
  assert.equal(isolated.winStreak, 0);
  assert.equal(isolated.typeScores.eyes, 0);
  const v2 = recordsA.finish({ accountId: '9030', runId: 'new-run', type: 'eyes', score: 8000,
    completed: true, rounds: [{ answer: 'specialweek', correct: true, costumeId: 'new-costume' }] });
  assert.equal(v2.earned.includes('identify-master'), false, 'legacy score cannot re-award a v2 badge');
  assert.equal(recordsA.profile('9030').discoveries.specialweek.outfits.includes('legacy-costume'), true);
  assert.equal(recordsA.profile('9030').discoveries.specialweek.outfits.includes('new-costume'), true);

  // P2 feedback is anonymous and aggregate-only. The game may send pick and
  // timeout aliases; neither call stores a player, run, or round identity.
  assert.equal(recordsA.observe({ type: 'eyes', question: { answer: 'right', choices: ['right', 'wrong-a'] }, rows: [
    { pick: 'wrong-a', correct: false, elapsedMs: 1200 },
    { pick: 'right', correct: true, elapsedMs: 500 },
    { pick: 'wrong-b', correct: false, timeout: true, stage: 2 },
  ] }), true);
  for (let i = 0; i < 24; i++) recordsA.observe({ type: 'eyes', question: { answer: 'right', choices:['right','wrong-a'] }, rows: [{ pick: 'wrong-a', correct: false }] });
  assert.equal(recordsA.feedback('eyes', 'right', 'wrong-a'), 25/26);
  for (const source of ['guest','daily']) {
    recordsA.observe({source,type:'eyes',question:{answer:'other',choices:['other','d']},rows:[{pick:'d'}]});
    assert.equal(storeB.readIdentifyFeedback(source+'-eyes')[0].offered.d,1);
  }
  assert.equal(storeA.readIdentifyFeedback('eyes').some(row=>row.question==='other'),false);

  console.log('identify records integration ok');
} finally {
  storeA.close();
  storeB.close();
  try { fs.rmdirSync(assetsDir); } catch {}
  removeDb();
}
