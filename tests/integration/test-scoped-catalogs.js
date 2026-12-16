'use strict';
const assert = require('assert');
const path = require('path');
const {AnimeStore} = require('../../src/server/anime-store.js');
const {CatalogStore} = require('../../src/server/catalog-store.js');
const {HorseStore} = require('../../src/server/horse-store.js');
const {RacingStore} = require('../../src/server/racing-store.js');
const fs = require('fs');
const os = require('os');

(async () => {
  const directory = path.join(__dirname, '../..', 'data');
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
  assert.strictEqual(await racing.query(new URLSearchParams({kind:'horses',id:'unknown-horse-id'})), null);
  assert.strictEqual(racing.snapshot, null, 'a missing prototype does not load both full catalogs');
  const horseParams = new URLSearchParams({kind:'horses',id:'naritatoproad'});
  const directPrototype = await racing.query(horseParams);
  const prototypeProse = directPrototype.item.paragraphs.map(part => part.text).join('\n');
  assert(prototypeProse.includes('佐佐木牧场'), 'the detailed early life remains');
  assert(prototypeProse.includes('春季天皇赏均获第三名'), 'the editorial race results remain');
  assert(prototypeProse.includes('膀胱结石'), 'the detailed retirement remains');
  assert(!prototypeProse.includes('成田路活跃于中长距离路线'), 'the duplicate synopsis is omitted');
  assert.deepStrictEqual(directPrototype.item.paragraphs.map(part => part.title).filter(Boolean),
    ['简介', '竞赛生涯', '退役后的生活', '繁育记录', '血统背景']);
  const raceId = 'jbis-19991107-108-11';
  const directRace = await racing.query(new URLSearchParams({kind:'races',id:raceId}));
  assert.strictEqual(directRace.item.id,raceId);
  const runner = directRace.item.entrants.find(row => row.horse_id && !row.prototype_id);
  const directCard = await racing.query(new URLSearchParams({kind:'cards',id:runner.horse_id}));
  assert.strictEqual(directCard.item.id,runner.horse_id);
  const awardCard = await racing.query(new URLSearchParams({kind:'cards',id:'japan-award-ダブルシャープ'}));
  assert.strictEqual(awardCard.item.ja,'ダブルシャープ','an old award link resolves to the registered runner');
  const hubParams = new URLSearchParams({kind:'hub'}), awardParams = new URLSearchParams({kind:'awards',category:'hall'});
  const hub = await racing.query(hubParams), awards = await racing.query(awardParams);
  const corrected = await racing.query(new URLSearchParams({kind:'races',id:'jbis-20100502-108-11'}));
  assert.strictEqual(corrected.item.id,'jbis-20100502-108-10','an old spring Tenno Sho link opens the correct 10th race');
  assert.strictEqual(racing.snapshot,null,'a direct race URL reads one result without parsing both catalogs');
  const directoryQueries = ['kind=races&page=2','kind=races&q=1999+菊花赏','kind=events&grade=GI',
    'kind=people&role=trainer','kind=people&role=jockey','kind=courses&surface=草地','kind=farms&sort=name','kind=clubs'];
  const lists = await Promise.all(directoryQueries.map(query => racing.query(new URLSearchParams(query))));
  const park = await racing.query(new URLSearchParams({kind:'farms',q:'北方马匹公园'}));
  assert.match(park.items[0].cover_tint, /^\d+,\d+,\d+$/, 'external photographs keep their sampled palette on directory cards');
  const datedParams = new URLSearchParams({kind:'races',view:'directory',q:'1999 菊花赏',year:'1999'});
  const dated = await racing.query(datedParams);
  assert.deepStrictEqual(dated.items.map(r => r.id), ['jbis-19991107-108-11']);
  const emptyYear = new URLSearchParams({kind:'races',view:'directory',year:'1800'});
  assert.deepStrictEqual((await racing.query(emptyYear)).filters, dated.filters);
  assert.strictEqual(racing.snapshot,null,'searching and filtering directories do not require the full catalog');
  const fullRace = await racing.read();
  const people = Object.values(fullRace.value.people);
  assert.strictEqual(hub.counts.jockeys, people.filter(person => person.roles.includes('jockey') && person.records.length).length);
  assert.strictEqual(hub.counts.trainers, people.filter(person => person.identities.trainer?.related_horses.length).length);
  for (const person of people) {
    assert.deepStrictEqual(person.roles, Object.keys(person.identities));
    if (person.roles.includes('jockey')) assert(person.records.some(row => row.started !== false &&
      !['取消','除外','未出赛','退赛','出走取消'].includes(row.place)), person.id + ' needs a prototype ride');
    if (person.roles.includes('trainer')) assert(person.identities.trainer.related_horses.length, person.id + ' needs a trained prototype');
  }
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'people',role:'jockey',q:'铃木胜太郎'}))).total, 0);
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'people',role:'trainer',q:'铃木胜太郎'}))).items[0].id, 'person-鈴木勝太郎');
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'people',role:'trainer',q:'和田龙二'}))).total, 0);
  const oldTrainerUrl = await racing.metadata('/zh-Hans/database/trainers/person-和田竜二');
  assert(oldTrainerUrl.title.includes(' · 骑手 · '));
  assert(new URL(oldTrainerUrl.url).searchParams.get('role') === 'jockey');
  assert.strictEqual(await racing.query(new URLSearchParams({kind:'people',id:'person-山中初'})), null);
  const withdrawal = await racing.query(new URLSearchParams({kind:'races',id:'jbis-19951126-212-08'}));
  const withdrawnHorse = withdrawal.item.entrants.find(row => row.prototype_id === 'twinturbo');
  assert.strictEqual(withdrawnHorse.jockey_name, '山中初');
  assert(!withdrawnHorse.jockey_id, 'the scheduled rider remains named without a published profile link');
  const redirects = new RacingStore(directory);
  for (const [id, expected] of Object.entries(fullRace.value.legacy_cards)) {
    const result = await redirects.query(new URLSearchParams({kind:'horses',id}));
    if (Object.hasOwn(fullRace.value.horses, id)) assert.equal(result.item.id, id);
    else assert.deepStrictEqual(result, {build_id:fullRace.signature, ...expected});
  }
  assert.strictEqual(redirects.snapshot, null, 'old prototype addresses still use the small index');
  assert.deepStrictEqual(directPrototype.item, fullRace.value.horses.naritatoproad,
    'cold indexed prototype detail contains the same paragraphs as the full catalog');
  for (const kind of ['horses','people','events','races','courses','farms','clubs']) {
    for (const item of Object.values(fullRace.value[kind])) {
      for (const profile of [item, ...Object.values(item.identities || {})]) {
        const paragraphs = profile.paragraphs || [];
        const titles = paragraphs.map(part => part.title?.trim()).filter(Boolean);
        assert.strictEqual(new Set(titles).size, titles.length, kind + '/' + item.id + ' has duplicate headings');
        const texts = paragraphs.map(part => typeof part === 'string' ? part : part.text)
          .filter(Boolean).map(text => text.normalize('NFKC').replace(/[\s\p{P}]/gu, ''));
        assert.strictEqual(new Set(texts).size, texts.length, kind + '/' + item.id + ' has duplicate prose');
      }
    }
  }
  assert.deepStrictEqual(await racing.query(datedParams), dated);
  const nodeStore = new RacingStore(directory);
  for (const prototype of [true,false]) {
    const [node] = Object.entries(fullRace.value.lookup).find(([,v]) =>
      Boolean(v.prototype_id) === prototype && (prototype || Object.hasOwn(fullRace.value.cards,v.horse_id)));
    const params = new URLSearchParams({kind:'cards',node});
    assert.deepStrictEqual(await nodeStore.query(params),await racing.query(params));
  }
  assert.strictEqual(nodeStore.snapshot,null,'old pedigree links also use the small index');
  for (const [index, query] of directoryQueries.entries()) {
    assert.deepStrictEqual(lists[index], await racing.query(new URLSearchParams(query)), query);
  }
  assert.deepStrictEqual(hub,await racing.query(hubParams),'all portal covers, featured horses and counts are preserved');
  assert.deepStrictEqual(awards,await racing.query(awardParams),'all years, organizations and honors are preserved');
  assert.deepStrictEqual(directRace.item,fullRace.value.races[raceId],'byte ranges retain the entire Unicode result');
  assert.deepStrictEqual(directCard.item,fullRace.value.cards[runner.horse_id],'opening a runner card preserves its full pedigree');
  assert.strictEqual(directRace.build_id,fullRace.signature);
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'people',id:'person-takahisatezuka'}))).item.id,'person-手塚貴久');
  assert.strictEqual((await racing.query(new URLSearchParams({kind:'events',id:'event-ミモザ賞1勝クラス'}))).item.id,'event-ミモザ賞');
  for(const kind of ['events','races','people','farms','clubs','courses','cards','horses']) {
    for(const id of ['constructor','__proto__','toString'])assert.strictEqual(await racing.query(new URLSearchParams({kind,id})),null);
  }
  assert.strictEqual(await racing.metadata('/zh-Hans/database/races/constructor'),null);
  assert.strictEqual(await racing.query(new URLSearchParams({kind:'cards',node:'constructor'})),null);
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'uma-racing-catalog-'));
  try {
    fs.mkdirSync(path.join(temporary,'generated/racing'), {recursive:true});
    const file=path.join(temporary,'generated/racing','catalog.json');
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
    const cardsFile=path.join(temporary,'generated/racing','cards.json');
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
