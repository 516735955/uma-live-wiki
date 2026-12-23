'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const data = require('../../deploy/release/data-sync');
const media = require('../../deploy/release/media-sync');
const previousResult = {entrants: [
  {source_horse_id: 'ahonoora-golden_horn', number: 1, place: '1', horse: {name: 'Golden Horn'}, trainer: 'old trainer', earnings: 2857000},
  {source_horse_id: 'ahonoora-flintshire', number: 2, place: '2', horse: {name: 'Flintshire'}, earnings: 1143000},
]};
const incomingResult = structuredClone(previousResult);
incomingResult.entrants.forEach(row => { row.earnings = null; });
const liveResult = structuredClone(previousResult);
liveResult.entrants[0].trainer = 'live corrected trainer';
const mergedResult = data.merge(previousResult, incomingResult, liveResult);
assert.strictEqual(mergedResult.entrants.length, 2, 'an updated result and a live correction keep one row per source horse');
assert.deepStrictEqual(mergedResult.entrants.map(row => [row.source_horse_id, row.number, row.place, row.earnings]), [
  ['ahonoora-golden_horn', 1, '1', null], ['ahonoora-flintshire', 2, '2', null],
]);
assert.strictEqual(mergedResult.entrants[0].trainer, 'live corrected trainer', 'an unchanged Git field retains the live trainer correction');
assert.deepStrictEqual(data.merge(incomingResult, incomingResult, mergedResult), mergedResult, 'repeated publication preserves the merged result');
assert.deepStrictEqual(data.merge([{name:'Song',artist:'A',url:''}], [{name:'Song',artist:'A',url:'new'}], [{name:'Song',artist:'B',url:''}]),
  [{name:'Song',artist:'B',url:'new'}], 'a link update and a live singer correction merge into one track');
assert.deepStrictEqual(data.merge(
  [{name:'Theme',artist:'A',version:'live'}, {name:'Theme',artist:'B',version:'live'}],
  [{name:'Theme',artist:'B',version:'live'}, {name:'Theme',artist:'A',version:'live'}],
  [{name:'Theme',artist:'A',version:'live',runtime:'a'}, {name:'Theme',artist:'B',version:'live',runtime:'b'}]
).map(row => [row.artist, row.runtime]),
  [['B','b'], ['A','a']], 'same-title artist variants remain isolated when source order changes');

const before = [{ id: 'old', title: 'typo', count: 1, accepted: 'original' }];
const incoming = [{ id: 'old', title: 'correct', count: 1, accepted: 'original' }, { id: 'new', title: 'new' }];
const live = [{ id: 'old', title: 'typo', count: 9, accepted: 'runtime correction', extra: 'live only' }, { id: 'automatic', title: 'live addition' }];
const merged = data.merge(before, incoming, live);
assert.deepStrictEqual(merged, [
  { id: 'old', title: 'correct', count: 9, accepted: 'runtime correction', extra: 'live only' },
  { id: 'new', title: 'new' }, { id: 'automatic', title: 'live addition' },
]);
assert.deepStrictEqual(data.merge(before, incoming, merged), merged, 'repeating publication is idempotent');
assert.deepStrictEqual(data.merge({ obsolete: 1, keep: 2 }, { keep: 2 }, { obsolete: 1, keep: 3, extra: 4 }), { keep: 3, extra: 4 });
assert.deepStrictEqual(data.merge([{id:'remove'}], [], [{id:'remove'},{id:'runtime'}]), [{id:'runtime'}]);
assert.deepStrictEqual(data.merge([{id:'restore',title:'old'}], [{id:'restore',title:'new'}], []),
  [{id:'restore',title:'new'}], 'Git-restored changed records retain their identity');
assert.deepStrictEqual(data.merge(['repeat','repeat','old'],['repeat','repeat','new'],['repeat','repeat','old','runtime']),['repeat','repeat','new','runtime']);
const staff = ['anime-s1','anime-s2'].map(work_id => ({work_id,role:'原作',name:'Cygames'}));
assert.deepStrictEqual(data.merge(staff, [...staff].reverse(), staff.map(row => ({...row,note:row.work_id}))).map(row => [row.work_id,row.note]),
  [['anime-s2','anime-s2'],['anime-s1','anime-s1']], 'staff corrections follow the work identity after reordering');
const oldSolo = { schema_version: 1, songs: [{ live_id: 'live-1', song_id: 'song-1', title: '旧标题', singers: [
  { character_id: 'c1', audio_path: 'solo/c1.mp3', active_segments: [[0, 2]], note: 'old' },
] }] };
const newSolo = { schema_version: 1, songs: [{ live_id: 'live-1', song_id: 'song-1', title: '新标题', singers: [
  { character_id: 'c1', audio_path: 'solo/c1.mp3', active_segments: [[1, 4]] },
  { character_id: 'c2', audio_path: 'solo/c2.mp3', active_segments: [[2, 5]] },
] }] };
const liveSolo = { schema_version: 1, songs: [{ live_id: 'live-1', song_id: 'song-1', title: '运行时标题', extra: 'keep', singers: [
  { character_id: 'c1', audio_path: 'solo/c1.mp3', active_segments: [[9, 10]], runtime: true },
  { character_id: 'c3', audio_path: 'solo/c3.mp3', active_segments: [[3, 6]], production_only: true },
] }] };
const mergedSolo = data.mergeSoloManifest(oldSolo, newSolo, liveSolo);
assert.deepStrictEqual(mergedSolo.songs[0].singers.map(row => [row.audio_path, row.active_segments]), [
  ['solo/c1.mp3', [[1, 4]]], ['solo/c2.mp3', [[2, 5]]], ['solo/c3.mp3', [[3, 6]]],
], 'solo singers use live_id + audio_path identity and replace segments as a whole');
assert.equal(mergedSolo.songs[0].extra, 'keep', 'live-only song fields survive solo manifest refresh');
assert.equal(mergedSolo.songs[0].singers[0].runtime, true, 'live-only singer fields survive solo manifest refresh');
assert.deepStrictEqual(data.mergeSoloManifest(oldSolo, newSolo, mergedSolo), mergedSolo, 'solo manifest refresh is idempotent');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-data-publish-'));
try {
  const directories = ['previous', 'incoming', 'live', 'candidate', 'backup', 'media-backup'].map(name=>path.join(root,name));
  const [previousRoot,incomingRoot,liveRoot,candidateRoot,backupRoot,mediaBackup] = directories;
  for (const directory of directories) fs.mkdirSync(path.join(directory,'data'),{recursive:true});
  function write(directory, file, value) { const target=path.join(directory,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,value); }
  write(previousRoot,'data/sources/music/albums.json','\uFEFF'+JSON.stringify(before));
  write(previousRoot,'data/obsolete.json','{"old":true}');
  write(liveRoot,'data/obsolete.json','{"old":true}');
  write(incomingRoot,'data/sources/music/albums.json',JSON.stringify(incoming));
  write(liveRoot,'data/sources/music/albums.json',JSON.stringify(live));
  write(liveRoot,'data/sources/news/news-snapshot.json','{"live":true}');
  write(incomingRoot,'data/sources/news/news-snapshot.json','{"old":true}');
  write(previousRoot,'media/interface/a.jpg','old image');
  write(incomingRoot,'media/interface/a.jpg','corrected image');
  write(liveRoot,'media/interface/a.jpg','old image');
  write(liveRoot,'media/interface/runtime.jpg','runtime image');
  const horse = row => 'window.HORSES_DETAIL = ' + JSON.stringify({h:row}) + ';';
  write(previousRoot, 'data/sources/horses/horses-details.js', horse({intro:['馬の概要','競走の記録…']}));
  write(incomingRoot, 'data/sources/horses/horses-details.js', horse({intro:['競走の記録を復元。','馬の概要']}));
  write(liveRoot, 'data/sources/horses/horses-details.js', horse({
    intro:['马匹简介','旧赛绩节选','后来补录的经历'], intro_ja:['馬の概要','競走の記録…'], intro_zh:['马匹简介','旧赛绩节选'],
  }));
  write(liveRoot,'data/.catalog.sqlite3','live only');
  write(liveRoot,'data/.catalog.sqlite3-wal','live only');
  write(liveRoot,'data/.catalog-pending.json','{}');
  const stageData = () => data.stage(path.join(incomingRoot,'data'),path.join(previousRoot,'data'),path.join(liveRoot,'data'),path.join(candidateRoot,'data'));
  assert.throws(stageData, /publication is incomplete/);
  fs.unlinkSync(path.join(liveRoot,'data/.catalog-pending.json'));
  stageData();
  assert(!fs.existsSync(path.join(candidateRoot,'data/.catalog.sqlite3')));
  assert(!fs.existsSync(path.join(candidateRoot,'data/.catalog.sqlite3-wal')));
  const staged = fs.readFileSync(path.join(candidateRoot, 'data/sources/horses/horses-details.js'), 'utf8');
  const recovered = JSON.parse(staged.slice(staged.indexOf('=')+1).trim().replace(/;$/, '')).h;
  assert.deepStrictEqual(recovered.intro, ['競走の記録を復元。','马匹简介','后来补录的经历']);
  assert.deepStrictEqual(recovered.intro_zh, [null,'马匹简介',null]);
  media.stage(incomingRoot,previousRoot,liveRoot,candidateRoot);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(candidateRoot,'data/sources/music/albums.json'))),merged);
  assert.strictEqual(fs.readFileSync(path.join(candidateRoot,'data/sources/news/news-snapshot.json'),'utf8'),'{"live":true}');
  assert.strictEqual(fs.readFileSync(path.join(candidateRoot,'media/interface/a.jpg'),'utf8'),'corrected image');
  assert.strictEqual(fs.readFileSync(path.join(candidateRoot,'media/interface/runtime.jpg'),'utf8'),'runtime image');
  assert.strictEqual(data.publish(path.join(candidateRoot,'data'),path.join(liveRoot,'data'),backupRoot),3);
  assert(!fs.existsSync(path.join(liveRoot,'data/obsolete.json')));
  assert.strictEqual(media.publish(candidateRoot,liveRoot,mediaBackup),2);
  assert.strictEqual(data.publish(path.join(candidateRoot,'data'),path.join(liveRoot,'data'),path.join(root,'repeat')),0);
  data.rollback(path.join(liveRoot,'data'),backupRoot);
  assert(fs.existsSync(path.join(liveRoot,'data/obsolete.json')));
  media.rollback(liveRoot,mediaBackup);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(liveRoot,'data/sources/music/albums.json'))),live);
  assert.strictEqual(fs.readFileSync(path.join(liveRoot,'media/interface/a.jpg'),'utf8'),'old image');
  write(previousRoot,'media/interface/retired.jpg','retired');
  write(liveRoot,'media/interface/retired.jpg','retired');
  media.stage(incomingRoot,previousRoot,liveRoot,candidateRoot);
  media.publish(candidateRoot,liveRoot,path.join(root,'retirement-start'));
  assert(fs.existsSync(path.join(liveRoot,'media/interface/retired.jpg')), 'deleted Git media remains available during the retention period');
  const retiredFile = path.join(liveRoot,'.media-retired.json');
  const retired = JSON.parse(fs.readFileSync(retiredFile,'utf8'));
  retired['media/interface/retired.jpg'].at -= 8 * 86400000;
  write(liveRoot,'.media-retired.json',JSON.stringify(retired));
  const referenceFile = 'data/retained-media.json';
  write(candidateRoot,referenceFile,JSON.stringify({cover:'/media/interface/retired.jpg'}));
  media.stage(incomingRoot,previousRoot,liveRoot,candidateRoot);
  assert(fs.existsSync(path.join(candidateRoot,'media/interface/retired.jpg')), 'current data references retain retired media after its deadline');
  fs.unlinkSync(path.join(candidateRoot,referenceFile));
  const hallManifest = 'src/battle/client/hall.webmanifest';
  write(candidateRoot,hallManifest,JSON.stringify({icons:[{src:'/media/interface/retired.jpg'}]}));
  media.stage(incomingRoot,previousRoot,liveRoot,candidateRoot);
  assert(fs.existsSync(path.join(candidateRoot,'media/interface/retired.jpg')), 'game hall manifest references retain retired media after its deadline');
  fs.unlinkSync(path.join(candidateRoot,hallManifest));
  media.stage(incomingRoot,previousRoot,liveRoot,candidateRoot);
  const retiredBackup = path.join(root,'retirement-backup');
  media.publish(candidateRoot,liveRoot,retiredBackup);
  assert(!fs.existsSync(path.join(liveRoot,'media/interface/retired.jpg')), 'unreferenced retired Git media is eventually reclaimed');
  media.rollback(liveRoot,retiredBackup);
  assert(fs.existsSync(path.join(liveRoot,'media/interface/retired.jpg')), 'media reclamation is included in rollback');
  const sheet = 'sources/events/setlists.csv';
  const sheetTarget = path.join(root, 'sheet-candidate');
  for (const [directory, contents] of [[previousRoot, 'old,song\n'], [incomingRoot, 'Google,new song\n'], [liveRoot, 'old,song\n']])
    write(directory, 'data/' + sheet, contents);
  data.stage(path.join(incomingRoot,'data'),path.join(previousRoot,'data'),path.join(liveRoot,'data'),sheetTarget);
  assert.strictEqual(fs.readFileSync(path.join(sheetTarget,sheet),'utf8'), 'Google,new song\n', 'a changed Google source reaches the release');
  write(previousRoot, 'data/' + sheet, 'Google,new song\n');
  write(liveRoot, 'data/' + sheet, 'Google,newer runtime song\n');
  const runtimeSheet = path.join(root, 'sheet-runtime');
  data.stage(path.join(incomingRoot,'data'),path.join(previousRoot,'data'),path.join(liveRoot,'data'),runtimeSheet);
  assert.strictEqual(fs.readFileSync(path.join(runtimeSheet,sheet),'utf8'), 'Google,newer runtime song\n', 'an unchanged Git export retains the live Google refresh');
  const previousSetlists = '2026-01-01,Show,,\n,,M1. Song,Original Cast\n';
  const incomingSetlists = '2026-01-01,Show,,\n,,M1. Song,Original Cast\n,,M2. New Song,Sheet Cast\n';
  const liveSetlists = '2026-01-01,Show,,\n,,M1. Song,Production Cast\n,,M9. Production Song,Production Cast\n2026-02-02,Production-only Show,,\n,,M1. Runtime Song,Production Cast\n';
  write(previousRoot, 'data/' + sheet, previousSetlists);
  write(incomingRoot, 'data/' + sheet, incomingSetlists);
  write(liveRoot, 'data/' + sheet, liveSetlists);
  const mergedSheetRoot = path.join(root, 'sheet-merged');
  data.stage(path.join(incomingRoot,'data'),path.join(previousRoot,'data'),path.join(liveRoot,'data'),mergedSheetRoot);
  assert.strictEqual(fs.readFileSync(path.join(mergedSheetRoot,sheet),'utf8'),
    '2026-01-01,Show,,\n,,M1. Song,Production Cast\n,,M2. New Song,Sheet Cast\n,,M9. Production Song,Production Cast\n2026-02-02,Production-only Show,,\n,,M1. Runtime Song,Production Cast\n',
    'a production CSV refresh keeps live performer edits, additions and newly captured sessions');
  console.log('field publication, independent runtime facts, media replacement, idempotency and rollback passed');
} finally {fs.rmSync(root,{recursive:true,force:true});}
