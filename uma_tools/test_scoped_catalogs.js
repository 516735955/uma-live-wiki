'use strict';
const assert = require('assert');
const path = require('path');
const {AnimeStore} = require('./anime-store');
const {CatalogStore} = require('./catalog-store');
const {HorseStore} = require('./horse-store');
const {RacingStore} = require('./racing-store');
const fs = require('fs');
const os = require('os');

(async () => {
  const directory = path.join(__dirname, '..', 'data');
  const anime = new AnimeStore(directory), catalog = new CatalogStore(directory), horses = new HorseStore(directory);
  const unit = await anime.response('unit', 'anime-s1-e01');
  assert(unit.units.find(row => row.id === 'anime-s1-e01').summary_zh);
  assert(unit.staff.every(row => !row.unit_id || row.unit_id === 'anime-s1-e01'));
  assert(unit.units.length > 1, 'adjacent episodes remain navigable');
  const entity = await anime.response('entity', 'voice_actor:va-0001');
  assert(entity.relations.every(row => row.voice_actor_id === 'va-0001' || row.target_id === 'va-0001'));
  const source = await anime.load();
  const cueCreator = source.units.flatMap(unit => (unit.music_cues || []).flatMap(cue =>
    (cue.credits || []).flatMap(credit => credit.creator_ids || [])))[0];
  assert(cueCreator, 'fixture includes a creator credited in episode music');
  const creatorCues = await anime.response('entity', 'creator:' + cueCreator);
  assert(creatorCues.units.some(unit => unit.music_cues?.some(cue =>
    cue.credits.some(credit => credit.creator_ids?.includes(cueCreator)))), 'direct creator responses include music cue credits');
  const horse = await horses.detail('specialweek');
  assert(horse.horse.races.length > 0, 'entity projection retains the complete career');
  assert(Buffer.byteLength(JSON.stringify(horse)) < 100 * 1024);
  const first = await horses.index(new URLSearchParams('page=1'));
  const second = await horses.index(new URLSearchParams('page=2'));
  assert(first.total > 30 && second.page === 2 && first.items[0].id !== second.items[0].id);
  assert.strictEqual(await horses.detail('not-a-horse'), null);
  assert.strictEqual(await horses.detail('__proto__'), null);
  assert.strictEqual(await horses.detail('constructor'), null);
  const racing=new RacingStore(directory);
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'people',id:'person-takahisatezuka'}))).item.id,'person-手塚貴久');
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'events',id:'event-ミモザ賞1勝クラス'}))).item.id,'event-ミモザ賞');
  for(const kind of ['events','races','people','farms','clubs','courses','cards','horses']) {
    for(const id of ['constructor','__proto__','toString'])assert.strictEqual(await racing.query(new URLSearchParams({kind,id})),null);
  }
  assert.strictEqual(await racing.metadata('/zh-Hans/database/races/constructor'),null);
  assert.strictEqual(await racing.query(new URLSearchParams({kind:'cards',node:'constructor'})),null);
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'uma-racing-catalog-'));
  try {
    fs.mkdirSync(path.join(temporary,'racing'));
    const file=path.join(temporary,'racing','catalog.json');
    const value=Object.fromEntries(['events','races','people','farms','clubs','courses','cards','horses'].map(kind=>[kind,{}]));
    value.people.rider={id:'rider',zh:'骑手甲',en:'O’Brien・A',ja:'レーン'};
    value.courses.course={id:'course',zh:'东京赛马场',ja:'東京'};
    fs.writeFileSync(file,JSON.stringify(value));
    const store=new RacingStore(temporary), accepted=await store.read();
    assert.strictEqual((await store.query(new URLSearchParams({kind:'people',q:"O'BRIEN·A"}))).total,1);
    assert.strictEqual((await store.query(new URLSearchParams({kind:'people',q:'騎手甲'}))).total,1);
    assert.strictEqual((await store.query(new URLSearchParams({kind:'people',q:'騎師'}))).total,1);
    assert.strictEqual((await store.query(new URLSearchParams({kind:'courses',q:'競馬場'}))).total,1);
    assert.strictEqual((await store.query(new URLSearchParams({kind:'courses',q:'tokyo'}))).total,1);
    assert.strictEqual((await store.query(new URLSearchParams({kind:'courses',q:'Tōkyō'}))).total,1);
    assert.strictEqual((await store.query(new URLSearchParams({kind:'people',q:'ren'}))).total,1);
    fs.writeFileSync(file,JSON.stringify({...value,people:[]}));
    assert.strictEqual(await store.read(),accepted,'a corrupt but parseable refresh keeps the last usable catalog');
    fs.writeFileSync(file,JSON.stringify({...value,people:{wrong:{id:'different'}}}));
    assert.strictEqual(await store.read(),accepted,'an entity keyed under another identity cannot replace accepted data');
    await assert.rejects(()=>new RacingStore(temporary).read(),/Invalid racing catalog/);
    const cardsFile=path.join(temporary,'racing','cards.json');
    fs.writeFileSync(cardsFile,JSON.stringify({version:1,items:{runner:{id:'runner',zh:'参赛马'}}}));
    fs.writeFileSync(file,JSON.stringify({...value,cards_file:'cards.json',cards_version:1}));
    const split=await store.read();
    assert.strictEqual((await store.query(new URLSearchParams({kind:'cards',id:'runner'}))).item.zh,'参赛马');
    fs.writeFileSync(cardsFile,JSON.stringify({version:2,items:{runner:{id:'runner',zh:'待发布版本'}}}));
    assert.strictEqual(await store.read(),split,'a partial two-file update keeps the accepted catalog and card pair');
    await assert.rejects(()=>new RacingStore(temporary).read(),/Invalid racing cards version/);
  } finally {fs.rmSync(temporary,{recursive:true,force:true});}
  for (let index = 0; index < 300; index++) await anime.response('entity', 'character:absent-' + index);
  assert(anime.responses.size <= 256, 'empty arbitrary entities cannot grow the response cache');
  const snapshot = await catalog.get();
  const rows = Array.from({length:601}, (_, index) => ({id:'album-fixture-'+index,name:'Fixture '+String(index).padStart(4,'0'),type:index%2?'单曲':'专辑',work:'other',release:'2026-10-14'}));
  catalog.get = async () => ({...snapshot,albums:rows,albumRows:rows.map(data => ({data,summary:data}))});
  const page = await catalog.albums(new URLSearchParams('page=21&page_size=30'));
  assert.strictEqual(page.items[0].id, 'album-fixture-600', 'records after 500 remain reachable');
  assert.strictEqual(page.total, 601);
  const filtered = await catalog.albums(new URLSearchParams('type=单曲&page_size=30'));
  assert.strictEqual(filtered.total, 300);
  assert(filtered.types.includes('专辑') && filtered.types.includes('单曲'), 'filter metadata covers the entire source');
  console.log('scoped anime/horse details and albums beyond 500 passed');
})().catch(error => { console.error(error); process.exitCode=1; });
