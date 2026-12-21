'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { CatalogStore } = require('../../src/server/catalog-store.js');
const { AnimeStore } = require('../../src/server/anime-store.js');
const { RacingStore } = require('../../src/server/racing-store.js');
const source = (name) => fs.readFileSync(path.join(__dirname, '../../src/web', name), 'utf8');
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };

async function main() {
  const dataDir = path.join(__dirname, '..', '..', 'data');
  const store = new CatalogStore(dataDir);
  const animeStore = new AnimeStore(dataDir);
  const racingStore = new RacingStore(dataDir);
  let animeFailure = '';
  let delayedGraph = null;
  const calls = [];
  const details = new Map();
  let newsDetail = deferred();
  let newsCalls = 0;
  let pedigreeAttempts = 0;
  let pendingNewsIndex = null;
  let app;
  const location = new URL('http://localhost/zh-Hans/music/songs');
  const window = {
    location, scrollTo() {}, requestAnimationFrame(callback) { callback(); },
    dispatchEvent() {}, addEventListener() {}, setTimeout, clearTimeout,
    CHAR_INDEX: [{ id: 'mock', name: 'Mock' }], CHAR_DETAIL: {}, UmaCharacterUi: { init() {} },
    HORSES: [{ id: 'mock-horse', zh: 'Mock Horse' }],
    UmaPlayer: require('../../src/web/player-controller.js'), UmaRoutes: require('../../src/shared/route-utils.js'),
    UmaCatalog: require('../../src/shared/catalog-model.js'),
    UmaUi: {}, UmaCreatorNetwork: {}, UmaAnimeLoader: require('../../src/shared/anime-loader.js'), UmaAnimeStaff: require('../../src/shared/anime-staff.js')
  };
  const history = {
    state: {}, pushes: [],
    pushState(state, unused, url) { this.pushes.push(url); this.replaceState(state, unused, url); },
    replaceState(state, unused, url) { this.state = state; location.href = new URL(url, location).href; }
  };
  window.UmaApi = {
    query: (params) => '?' + new URLSearchParams(Object.entries(params).filter((entry) => entry[1] !== undefined)).toString(),
    async request(url) {
      calls.push(url);
      const parsed = new URL(url, location);
      if (parsed.pathname === '/api/home-summary') return store.home();
      if (parsed.pathname === '/api/news-detail') {
        const response = await newsDetail.promise;
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      }
      if (parsed.pathname === '/api/news-index') {
        newsCalls += 1;
        if (pendingNewsIndex) return pendingNewsIndex.promise;
        const size = Number(parsed.searchParams.get('page_size')) || 20;
        const page = Math.min(Math.ceil(50 / size), Number(parsed.searchParams.get('page')) || 1);
        const rows = Array.from({ length: 50 }, (_, i) => ({ announce_id: i + 1, title: 'Item', announce_label: 3, post_at: '2026-10-08' }));
        return { total: rows.length, page, information_list: rows.slice((page - 1) * size, page * size) };
      }
      if (parsed.pathname === '/api/catalog/songs') return store.songs(parsed.searchParams);
      if (parsed.pathname === '/api/catalog/racing') return racingStore.query(parsed.searchParams);
      if (parsed.pathname === '/api/catalog/horse') {
        const data = await racingStore.query(new URLSearchParams({kind:'horses',id:parsed.searchParams.get('id')}));
        return {racing:data?.item};
      }
      if (parsed.pathname === '/api/catalog/events') return store.events(parsed.searchParams);
      if (parsed.pathname === '/api/catalog/venues') return store.venues(parsed.searchParams);
      if (parsed.pathname === '/api/catalog/venue') return store.venue(parsed.searchParams.get('id'));
      if (parsed.pathname === '/api/catalog/event') return store.event(parsed.searchParams.get('id'));
      if (parsed.pathname === '/api/catalog/albums') return store.albums(parsed.searchParams);
      if (parsed.pathname === '/api/catalog/creators') return store.creators(parsed.searchParams);
      if (parsed.pathname === '/api/catalog/creator') return store.creator(parsed.searchParams.get('id'));
      if (parsed.pathname === '/api/catalog/voice-actors') return store.voices();
      if (parsed.pathname === '/api/catalog/appearance') return store.appearance(parsed.searchParams.get('type'), parsed.searchParams.get('id'));
      if (parsed.pathname === '/api/catalog/anime') {
        const scope = parsed.searchParams.get('scope');
        if (scope === 'graph' && delayedGraph) return delayedGraph.promise;
        if (animeFailure === scope) throw new Error('HTTP 503');
        return animeStore.response(scope, parsed.searchParams.get('id'));
      }
      if (parsed.pathname === '/api/catalog/anime-media') return { songs: [], events: [] };
      if (parsed.pathname === '/api/catalog/song') {
        const id=parsed.searchParams.get('id');
        return details.has(id)?details.get(id).promise:store.song(id);
      }
      return {};
    }
  };
  const context = vm.createContext({
    window, history, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    CustomEvent: function () {}, console, performance,
    requestAnimationFrame: window.requestAnimationFrame,
    fetch(url) {
      if (url.startsWith('/api/news-detail')) return newsDetail.promise;
      newsCalls += 1;
      return Promise.resolve({ ok: true, json: async () => ({ information_list: Array.from({ length: 50 }, (_, i) => ({ announce_id: i + 1, title: 'Item', announce_label: 3, post_at: '2026-10-08' })) }) });
    }
  });
  vm.runInContext(source('vendor/vue.global.prod.js'), context);
  vm.runInContext(source('ui-components.js'), context);
  context.document = {
    body: { classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } } }, getElementById() { return null; }, querySelector() { return null; },
    createElement() { return {}; },
    head: { appendChild(script) { if (script.src.includes('character-pedigree-meta')) pedigreeAttempts += 1; queueMicrotask(() => script.onerror()); } }
  };
  context.Vue.createApp = (options) => ({ component() {}, directive() {}, mount() { app = options.setup(); } });
  require('./test-frontend-loader.js').loadFrontend(context);
  const animeMusic = context.createAnimeMusic({...context.Vue,
    animeCurrentRelations:context.Vue.ref([]), animeContentUnit:context.Vue.ref(null),
    animeWorkUnits:context.Vue.ref([{id:'u',music_cues:[
      {title:'同名',usage_type:'op',song_id:'a'}, {title:'同名',usage_type:'op',song_id:'b'},
      {title:'其他曲目',usage_type:'new-kind'}]}])});
  assert.strictEqual(animeMusic.animeMusicCues.value.length,3,'same cue labels do not merge different song identities');
  assert.strictEqual(animeMusic.animeMusicCueGroups.value.find(group=>group.kind==='other').rows.length,1,'unknown standalone cues stay visible');
  const institutionStaff = context.createStaff({...context.Vue,
    animeCatalog:context.Vue.ref({people:[],staff:[
      {work_id:'w',unit_id:'u1',person_id:'p',roles:['作画'],institutions:['A','B']},
      {work_id:'w',unit_id:'u2',person_id:'p',roles:['作画'],institutions:['B','A']}]}),
    animeDetail:context.Vue.ref({id:'w'}),animeUnitDetail:context.Vue.ref(null),animeSingle:context.Vue.ref(false),
    findAnimeUnit:id=>({id,number:id==='u1'?1:2})});
  assert.deepStrictEqual(Array.from(institutionStaff.animeStaffAggregateGroups.value[0].rows[0].units,u=>u.id),['u1','u2'],'institution order never discards credited episodes');
  const optionalWait = deferred();
  let shownAlbum = false;
  const fastAlbum = context.createAlbums({...context.Vue,beginEntityNavigation:()=>()=>true,
    api:{query:()=>'',request:async()=>({album:{id:'fast',songs:[]}})},
    loadMusicPeople:()=>optionalWait.promise,loadAnimeCatalogOptional:()=>optionalWait.promise,
    clearEntityDetails(){},activeTab:context.Vue.ref(''),dbView:context.Vue.ref(''),resetPageScroll(){},
    pushUrl(){shownAlbum=true;},mergeSong(){},notFound:context.Vue.ref(false),navigationError:context.Vue.ref(''),navigationRetry:context.Vue.ref(null)});
  await fastAlbum.openAlbum({id:'fast'});
  assert(shownAlbum && fastAlbum.albumDetail.value,'stalled people and anime dependencies never block the album body');
  optionalWait.resolve(null);
  // The retry callback is written to the shared routing port.
  const errorPorts={...context.Vue,beginEntityNavigation:()=>()=>true,
    api:{query:()=>'',request:async()=>{throw Error('HTTP 503');}},loadMusicPeople:async()=>{},
    navigationError:context.Vue.ref(''),navigationRetry:context.Vue.ref(null)};
  await context.createAlbums(errorPorts).openAlbum({id:'retry'});
  assert.strictEqual(typeof errorPorts.navigationRetry.value,'function','a failed detail offers a real retry');
  const horseDomain = context.createHorses({...context.Vue});
  const horseSource = {races:[{date:'2015.09.21',track:'中山',race:'朝日杯セントライト記念',distance:'2200',winner:'Original',notes:'Keep'}],
    major:[{date:'2015.09.21',track:'中山',race:'セントライト記念',distance:'2200m',grade:'G2',beaten:'Secondary',notes:'Other'}]};
  horseDomain.horseDetail.value = horseSource;
  assert.strictEqual(horseDomain.horseMajorTotal.value,1,'two sources describe one race');
  assert.strictEqual(horseDomain.horseMajorRows.value[0].grade,'G2','same-race alias supplies the missing grade');
  assert.strictEqual(horseDomain.horseMajorRows.value[0].top,'Original','the existing result is preserved');
  assert.strictEqual(horseSource.races[0].grade,undefined,'display merging does not mutate source data');
  horseDomain.horseDetail.value = {...horseSource,major:[{...horseSource.major[0],track:'東京'}]};
  assert.strictEqual(horseDomain.horseMajorRows.value[0].grade,'','another track cannot supply a grade');
  const labelSource=context.createCreators({...context.Vue});
  assert.strictEqual(labelSource.creatorRoleLabel('lyricist',[{roles:[{role:'lyricist',label:'作词'}]}]),'作词','the collaborator panel uses labels from its loaded creator response');
  assert.strictEqual(labelSource.creatorWorkRoleLabels(['lyricist','composer']),'lyricist composer','list indices are not passed as creator metadata');
  await app.applyCurrentRoute();
  window.CHAR_INDEX.push({id:'avatar-check',zh:'头像核对',img:'/media/characters/official/avatar-check.png',av:'/media/characters/avatars/AvatarCheck.png'});
  assert.strictEqual(app.characterImage('avatar-check'), '/media/characters/official/avatar-check.png', 'ordinary relations keep profile artwork');
  assert.strictEqual(app.characterPerformanceImage('avatar-check'), '/media/characters/avatars/AvatarCheck.png', 'performance records use the performance avatar');
  const avatarSongs = context.createSongs({...context.Vue,
    routes: window.UmaRoutes,
    normName:value=>value,decodeHtml:value=>value,
    findCharByAvatar:()=>null,findCharByDisplayName:()=>({id:'avatar-check',zh:'头像核对',main:'#123456'}),
    characterPerformanceImage:app.characterPerformanceImage});
  const legacyAvatar = avatarSongs.linkSetlistSongs('<span class="perf-item"><img src="/media/characters/official/avatar-check.png" alt="头像核对"><span class="perf-name">头像核对</span></span>', []);
  assert(legacyAvatar.includes('src="/media/characters/avatars/AvatarCheck.png"'), 'legacy setlists normalize to the same avatar as generated full-cast rows');
  assert(legacyAvatar.includes('href="/zh-Hans/database/characters/avatar-check"'), 'setlist roles expose normal character links');
  assert(legacyAvatar.includes('data-media-fallback='), 'injected role portraits use the shared media fallback');
  window.CHAR_INDEX.pop();
  assert.strictEqual(app.songDbCurrentPage.value.length, 30);
  assert(calls.every((url) => !url.includes('page_size=2000')), 'song archive uses real API pagination');
  const isolatedSongs = context.createSongs({...context.Vue, eventSongs: context.Vue.ref([])});
  isolatedSongs.mergeSong({id:'same-a',title:'奇跡',versions:[],detail_complete:true});
  isolatedSongs.mergeSong({id:'same-a',title:'奇跡',versions:[{id:'partial'}]});
  assert.strictEqual(isolatedSongs.findSong('same-a').versions.length, 0, 'an event summary cannot replace a complete song');
  isolatedSongs.mergeSong({id:'same-b',title:'奇跡',versions:[]});
  assert.strictEqual(isolatedSongs.findSong('奇跡'), null, 'ambiguous aliases never select the last registered song');
  isolatedSongs.mergeSong({id:'unseen',title:'約束',ambiguous_aliases:['約束'],versions:[]});
  assert.strictEqual(isolatedSongs.findSong('約束'), null, 'global ambiguity remains known even when only one matching song is cached');
  const recording = {versions:[{id:'live',releases:[]},{id:'studio',releases:[{audio_url:'studio.mp3'}]}]};
  assert.strictEqual(app.playableSongRelease(recording,'live'), null, 'missing live audio cannot silently select studio audio');
  assert.strictEqual(app.playableSongRelease(recording).version.id, 'studio');
  let detailRequests = 0;
  const isolatedCreators = context.createCreators({...context.Vue,
    findSong: () => ({id:'partial',versions:[{}]}), mergeSong() {},
    api:{query:()=>'',request:async()=>{detailRequests++;return {song:{id:'partial',detail_complete:true,versions:[]}};}}
  });
  await isolatedCreators.loadCreatorRecording({song_id:'partial'});
  assert.strictEqual(detailRequests, 1, 'recording expansion loads complete detail despite cached partial versions');
  const indexedSongs = context.Vue.reactive({one:{id:'one',versions:[{releases:[{album_id:'other',album_name:'同名',track_number:1}]}]}});
  const isolatedAlbums = context.createAlbums({...context.Vue,songsById:indexedSongs,songCatalog:context.Vue.ref({songs:[]})});
  isolatedAlbums.albumDetail.value={id:'wanted',name:'同名'};
  assert.strictEqual(isolatedAlbums.albumTrackSongId({name:'Song'},0), 'Song', 'a conflicting album ID cannot resolve the other album song identity');
  const queuedBlocks = [];
  const queueAllSongs = context.createSongs({...context.Vue,
    eventSongs: context.Vue.ref([]),
    api:{query:()=>'?q=x&page=1&page_size=5000',request:async()=>({items:[
      {id:'with-audio',title:'A',playable:{audio_url:'a.mp3',version_id:'va',version_title:'A'}},
      {id:'no-audio',title:'B'},
    ]})},
    playableSongRelease:(song)=>window.UmaCatalog.playableRecording(song),
    buildReleasePlayerTrack:(song,version,release)=>({id:song.id,versionId:version.id,url:release.audio_url,name:song.title}),
    playerController:{enqueueTracks:(tracks,label)=>{queuedBlocks.push({tracks,label});return Promise.resolve(true);}},
  });
  queueAllSongs.songDbQuery.value='爱';
  await queueAllSongs.addSongSearchResults();
  assert.strictEqual(queuedBlocks.length, 1, 'one search queues one player block');
  assert.strictEqual(queuedBlocks[0].tracks.length, 1, 'songs without audio stay out of the queue');
  assert.strictEqual(queuedBlocks[0].label, '搜索：爱', 'queued block keeps the active search context');
  assert.strictEqual(queueAllSongs.songSearchQueueNotice.value, '已加入 1/2 首', 'the notice explains skipped unplayable results');
  assert.strictEqual(queueAllSongs.songSearchQueuing.value, false);

  function queueFixture(request, enqueueTracks) {
    return context.createSongs({...context.Vue,
      eventSongs:context.Vue.ref([]), api:{query:p=>'?' + new URLSearchParams(p),request},
      playableSongRelease:song=>window.UmaCatalog.playableRecording(song),
      buildReleasePlayerTrack:(song,version,release)=>({id:song.id,url:release.audio_url}),
      playerController:{enqueueTracks},
    });
  }
  const pagedBlocks = [];
  const pagedQueue = queueFixture(async url=>{
    const page = Number(new URL(url,'http://localhost').searchParams.get('page'));
    return {page,total:3,build_id:'one',items:[{id:'song-'+page,playable:{audio_url:page+'.mp3'}}]};
  },async tracks=>{pagedBlocks.push(tracks);return true;});
  await pagedQueue.addSongSearchResults();
  assert.deepStrictEqual(Array.from(pagedBlocks[0],t=>t.id),['song-1','song-2','song-3'],'all pages enqueue once in catalog order');
  let failedEnqueues = 0;
  const failedQueue = queueFixture(async url=>{
    if (url.includes('page=2')) throw new Error('page unavailable');
    return {page:1,total:2,items:[{id:'one',playable:{audio_url:'a.mp3'}}]};
  },()=>{failedEnqueues++;return true;});
  await failedQueue.addSongSearchResults();
  assert.strictEqual(failedEnqueues,0,'a later page failure never enqueues partial results');
  assert.strictEqual(failedQueue.songSearchQueueNotice.value,'加入失败，请重试');
  const pendingPage = deferred();
  const changedQueue = queueFixture(()=>pendingPage.promise,()=>{failedEnqueues++;return true;});
  const changedWork = changedQueue.addSongSearchResults();
  changedQueue.songDbQuery.value='new query';
  pendingPage.resolve({items:[{id:'old',playable:{audio_url:'a.mp3'}}]});
  await changedWork;
  assert.strictEqual(failedEnqueues,0,'a search change cancels the old request');
  const enqueueResult = deferred();
  const awaitingQueue = queueFixture(async()=>({items:[{id:'one',playable:{audio_url:'a.mp3'}}]}),()=>enqueueResult.promise);
  const awaitingWork = awaitingQueue.addSongSearchResults();
  await new Promise(resolve=>setImmediate(resolve));
  assert.strictEqual(awaitingQueue.songSearchQueuing.value,true,'the button stays busy until the player accepts the block');
  assert.strictEqual(awaitingQueue.songSearchQueueNotice.value,'');
  enqueueResult.resolve(false);
  await awaitingWork;
  assert.strictEqual(awaitingQueue.songSearchQueueNotice.value,'加入失败，请重试','player rejection never reports success');

  const vocalists = [{voice_actor_id:'other-a'}, {voice_actor_id:'current'}, {voice_actor_id:'other-b'}];
  assert.deepStrictEqual(Array.from(app.relationReleaseVocalists({vocalists}, 'voice_actor', 'current'), row => row.voice_actor_id),
    ['current', 'other-a', 'other-b'], 'person recordings keep the whole ensemble with the current person first');
  assert.deepStrictEqual(vocalists.map(row => row.voice_actor_id), ['other-a', 'current', 'other-b'], 'context sorting preserves canonical credits');
  const premiere = 'live-other-2024-05-06-title-7caa082310e6';
  location.href = 'http://localhost/zh-Hans/events/' + premiere;
  history.state = {};
  const initialPushes = history.pushes.length;
  await app.applyCurrentRoute();
  assert(location.pathname.includes('/sessions/'), 'a default event session has its canonical URL');
  assert.strictEqual(history.pushes.length, initialPushes, 'restoring a default session never inserts a new history entry');
  assert.strictEqual(app.showContextBack.value, false, 'direct events do not invent a context return');
  const retainedEvent = app.eventDetail.value;
  const eventLoads = calls.filter(url => url.startsWith('/api/catalog/event?')).length;
  const eventPath = location.href;
  location.href = eventPath + (eventPath.includes('?') ? '&' : '?') + 'section=related';
  await app.applyCurrentRoute();
  assert.strictEqual(app.eventDetail.value,retainedEvent,'same-session section history retains event detail');
  assert.strictEqual(app.eventSection.value,'related');
  assert.strictEqual(calls.filter(url => url.startsWith('/api/catalog/event?')).length,eventLoads,'event tab restoration does not request the event again');
  location.href = eventPath;
  await app.applyCurrentRoute();
  location.href = 'http://localhost/zh-Hans/database/anime/anime-movie-beginning-new-era';
  await app.openEvent(premiere);
  assert.strictEqual(history.pushes.length, initialPushes + 1, 'choosing an event creates one navigation entry');
  assert.strictEqual(app.showContextBack.value, true);
  location.href = 'http://localhost/zh-Hans/music/creators/creator-cygames-f5bc529953';
  history.state = {};
  const beforeOrganizationRoute = history.pushes.length;
  await app.applyCurrentRoute();
  assert.strictEqual(app.activeTab.value, 'not-found', 'organization IDs do not have creator pages');
  assert.strictEqual(location.pathname, '/zh-Hans/music/creators/creator-cygames-f5bc529953');
  assert.strictEqual(history.pushes.length, beforeOrganizationRoute, 'an old organization URL leaves history intact');
  assert.strictEqual(app.showContextBack.value,false);

  location.href = 'http://localhost/zh-Hans/music/songs?page=999';
  await app.applyCurrentRoute();
  assert.strictEqual(app.songDbPage.value, Math.ceil(app.songTotal.value / 30));
  assert(!location.search.includes('999'));
  location.href = 'http://localhost/zh-Hans/music/songs?q=' + encodeURIComponent('アタシたちは必ず掴む勝利');
  await app.applyCurrentRoute();
  assert(app.songDbCurrentPage.value.some((song) => song.title.includes('ウマRAP')), 'frontend keeps backend lyric search matches');

  const a = deferred(), b = deferred();
  details.set('a', a); details.set('b', b);
  const old = app.openSong('a');
  const latest = app.openSong('b', 'credits');
  b.resolve({ song: { id: 'b', title: 'Latest', versions: [] } });
  await latest;
  a.resolve({ song: { id: 'a', title: 'Old', versions: [] } });
  await old;
  assert.strictEqual(app.songDetail.value.id, 'b', 'late entity responses never overwrite a newer detail');
  assert.strictEqual(app.songSection.value, 'credits');

  const music = deferred(); details.set('music', music);
  music.resolve({ song: { id: 'music', title: 'Music', versions: [
    { id: 'original', credits: [{ role: 'composer', name: 'A' }, { role: 'composer', name: 'B' }],
      lyrics: { lines: ['Hello', 'world!', 'Next'], line_ids: ['one', 'two', 'three'], timings: [{ line_id: 'one', start_ms: 100 }, { line_id: 'three', start_ms: 900 }] } },
    { id: 'alternate', credits: [{ role: 'composer', name: 'A' }], lyrics: { lines: ['Hello world！', 'Next'] } }
  ] } });
  await app.openSong('music');
  assert.strictEqual(app.songCreditVersions.value.length, 2, 'removed contributors still produce a visible version difference');
  assert.strictEqual(app.songCreditVersions.value[1].display_credits[0].name, 'A');
  assert.strictEqual(app.songLyricVersions.value.length, 2, 'recordings retain their own lyric, translation and timing selection even when wording matches');
  assert.strictEqual(app.selectedSongLyricLines.value[1].start_ms, undefined, 'a missing timing does not shift the next line');
  assert.strictEqual(app.selectedSongLyricLines.value[2].start_ms, 900);

  const sparse = deferred(); details.set('sparse', sparse);
  sparse.resolve({ song: { id: 'sparse', title: 'Sparse', original_version_id: 'sparse-original', versions: [
    { id: 'sparse-original', credits: [] },
    { id: 'sparse-variant', credits: [{ role: 'composer', name: 'Variant' }] }
  ] } });
  await app.openSong('sparse', 'credits');
  assert.strictEqual(app.songCreditVersions.value.length, 1, 'an empty original is omitted when a credited variant exists');
  assert.strictEqual(app.songCreditVersions.value[0].display_credits[0].name, 'Variant');

  const instrumental = deferred(); details.set('instrumental', instrumental);
  instrumental.resolve({ song: { id: 'instrumental', title: 'Instrumental', versions: [
    { id: 'instrumental-original', instrumental: true, lyrics: { lines: [] } }
  ] } });
  await app.openSong('instrumental', 'lyrics');
  assert.strictEqual(app.songLyricsApplicable.value, false, 'a lyrics route remains explainable for an explicitly instrumental recording');
  assert.strictEqual(app.songSection.value, 'lyrics');

  location.href = 'http://localhost/zh-Hans/news?type=media&page=2';
  await app.applyCurrentRoute();
  assert.strictEqual(app.newsType.value, 'media');
  assert.strictEqual(app.newsPage.value, 2, 'restoring filters must not reset a restored page: ' + location.href);
  assert.strictEqual(app.newsItems.value[0]?.announce_id, 21, 'deep links fetch the requested news page from the API');
  const pendingNews = app.openNews(1);
  assert.strictEqual(app.newsDetailLoading.value, true, 'news loading is visible instead of an empty article');
  location.href = 'http://localhost/zh-Hans/music/albums?sort=name&page=2';
  await app.applyCurrentRoute();
  assert.strictEqual(app.relQuery.value, '');
  assert.strictEqual(app.relSort.value, 'name');
  assert.strictEqual(app.relPage.value, 2);
  newsDetail.resolve({ ok: true, json: async () => ({ detail: { announce_id: 1, title: 'Stale news', message: 'Stale body' } }) });
  await pendingNews;
  assert.strictEqual(app.newsDetail.value, null, 'late news cannot replace a different page');
  assert.strictEqual(app.newsDetailLoading.value, false, 'abandoned articles clear their loading state');
  assert.strictEqual(app.dbView.value, 'albums');

  newsDetail = deferred();
  const missingNews = app.openNews(999999);
  newsDetail.resolve({ ok: false, status: 404 });
  await missingNews;
  assert.strictEqual(app.newsDetail.value.announce_id, 999999, 'failed articles retain their target for retry');
  assert(app.newsError.value.includes('不存在'), 'a missing article has an explicit error');
  assert.strictEqual(location.pathname, '/zh-Hans/news/999999', 'failed articles preserve their permalink for retry');
  assert(app.newsError.value, 'failed article retains its explanatory notice');

  const creatorLoads = calls.filter((url) => url.startsWith('/api/catalog/creators')).length;
  await app.loadCreatorCatalog();
  await app.loadCreatorCatalog();
  assert.strictEqual(calls.filter((url) => url.startsWith('/api/catalog/creators')).length, creatorLoads + 2, 'completed creator loads can refresh through the API cache');
  await app.openCharacter('mock');
  await app.openCharacter('mock');
  assert.strictEqual(pedigreeAttempts, 2, 'failed pedigree metadata loads retry instead of retaining an empty result');
  assert.strictEqual(window.CHARACTER_PEDIGREE_META, undefined);

  location.href = 'http://localhost/zh-Hans/news';
  pendingNewsIndex = deferred();
  const pendingArchive = app.applyCurrentRoute();
  const c = deferred();
  details.set('c', c);
  const chosenDetail = app.openSong('c');
  pendingNewsIndex.resolve({ information_list: [] });
  await pendingArchive;
  c.resolve({ song: { id: 'c', title: 'Chosen detail', versions: [] } });
  await chosenDetail;
  assert.strictEqual(app.songDetail.value.id, 'c', 'late route preparation cannot cancel a newly chosen entity');

  const scoped = await store.appearance('voice_actor', 'va-0001');
  const scopedSong = scoped.songs[0];
  const fullSong = await store.song(scopedSong.id);
  const fullReply = deferred();
  fullReply.resolve(fullSong);
  details.set(scopedSong.id, fullReply);
  await app.openSong(scopedSong.id);
  await app.openVoice('va-0001');
  await app.retryAppearance('voice_actor', 'va-0001');
  assert.strictEqual(app.relationSong({ song_id: scopedSong.id }).versions.length, scopedSong.versions.length);
  await app.openSong('c');
  assert.strictEqual(app.relationSong({ song_id: scopedSong.id }).versions.length, fullSong.song.versions.length, 'an actor-specific projection never replaces the complete song cache');

  const graphContext = vm.createContext({ window: { UmaApi: window.UmaApi }, console });
  vm.runInContext(source('creator-network.js'), graphContext);
  const component = graphContext.window.UmaCreatorNetwork.CreatorNetwork;
  const selection = context.Vue.reactive(Object.assign(component.data(), { creator: { id: 'root' }, catalog: [] }));
  const graphA = deferred(), graphB = deferred();
  graphContext.window.UmaApi = { request: (url) => url.includes('id=a') ? graphA.promise : graphB.promise, query: window.UmaApi.query };
  const firstSelection = component.methods.choose.call(selection, { creator_id: 'a' });
  const secondSelection = component.methods.choose.call(selection, { creator_id: 'b' });
  graphB.resolve({ creator: { id: 'b' } }); await secondSelection;
  assert.strictEqual(selection.loading, false, 'reactive graph selection exits its loading state');
  graphA.resolve({ creator: { id: 'a' } }); await firstSelection;
  assert.strictEqual(selection.selectedDetail.id, 'b', 'graph selection ignores late responses');
  const closed = deferred();
  graphContext.window.UmaApi.request = () => closed.promise;
  const closingSelection = component.methods.choose.call(selection, { creator_id: 'a' });
  component.methods.close.call(selection);
  closed.resolve({ creator: { id: 'a' } }); await closingSelection;
  assert.strictEqual(selection.selectedDetail, null, 'closing the inspector invalidates its pending response');
  assert.strictEqual(selection.loading, false);
  graphContext.window.UmaApi.request = () => Promise.reject(new Error('HTTP 503'));
  await component.methods.choose.call(selection, { creator_id: 'a' });
  assert.strictEqual(selection.loading, false);
  assert(selection.loadError.includes('重试'), 'failed requests expose a retry instead of remaining busy');
  graphContext.window.UmaApi.request = () => Promise.resolve({ creator: { id: 'a' } });
  await component.methods.choose.call(selection, { creator_id: 'a' });
  assert.strictEqual(selection.selectedDetail.id, 'a');
  assert.strictEqual(selection.loadError, '');
  location.href = 'http://localhost/zh-Hans/database/anime?format=movie&year=2023';
  await app.applyCurrentRoute();
  assert.deepStrictEqual(Array.from(app.animeFiltered.value, work => work.id).sort(), ['anime-movie-beginning-new-era', 'anime-rttt'], 'movie filtering includes confirmed theatrical editions and ignores retired year filters');
  const movieRttt = app.animeFiltered.value.find(work=>work.id==='anime-rttt');
  assert(app.animeWorkHref(movieRttt).includes('edition=film'));
  assert(app.animeWorkYears(movieRttt).includes('2024'),'theatrical filtering uses its release year');
  assert(app.animeWatchAccess({access:'membership',regions:['JP']}).includes('需会员'));
  assert(app.animeWatchAccess({status:'region_limited',regions:['TW','HK','MO']}).includes('台湾、香港、澳门'));
  location.href = 'http://localhost/zh-Hans/database/anime?format=web&year=2024';
  await app.applyCurrentRoute();
  assert.strictEqual(app.animeFiltered.value.length, 1, 'network format remains available without a year filter');
  assert(app.animeWorkHref(app.animeFiltered.value[0]).includes('edition=web'), 'the primary network entry opens its network edition');
  location.href = 'http://localhost/zh-Hans/database/anime?format=web_short';
  await app.applyCurrentRoute();
  assert.strictEqual(app.animeFormat.value, 'short');
  assert.strictEqual(app.animeFiltered.value.length, 4, 'all television and network shorts share one filter');
  app.clearAnimeFilters();
  app.animeQuery.value = '走向我们的舞台';
  const actualUnit = (await animeStore.response('work', 'anime-s3')).units.find(unit => unit.number === 12);
  app.animeQuery.value = actualUnit.title_ja;
  assert(app.animeWorkHref(app.animeFiltered.value.find(work => work.id === 'anime-s3')).includes(actualUnit.id), 'a unique episode title opens that episode');

  animeFailure = 'unit';
  location.href = 'http://localhost/zh-Hans/database/anime/anime-s3/episodes/anime-s3-e11?section=staff&staff=' + encodeURIComponent('原画');
  await app.applyCurrentRoute();
  assert.strictEqual(app.animeDetail.value, null);
  assert(app.routeError.value, 'failed direct detail exposes a retry');
  animeFailure = '';
  await app.retryAnime();
  assert.strictEqual(app.animeDetail.value.id, 'anime-s3', 'retry restores the requested detail rather than showing the archive');
  assert.strictEqual(app.animeUnitDetail.value.id, 'anime-s3-e11');
  assert.strictEqual(app.routeError.value, '');
  assert(app.animeUnitHref(app.animeAdjacentUnits.value.next).includes('staff='));
  const group = app.animeStaffGroups.value[0];
  const roleOrder = app.animeStaffGroups.value.map(row => row.role).join('|');
  location.href = 'http://localhost' + app.animeUnitHref(app.animeAdjacentUnits.value.next);
  await app.applyCurrentRoute();
  assert.strictEqual(app.animeSection.value, 'staff');
  assert.strictEqual(app.animeStaffQuery.value, '原画');
  location.href = 'http://localhost/zh-Hans/database/anime/anime-s3/episodes/anime-s3-e11?section=staff&staff=' + encodeURIComponent('原画');
  await app.applyCurrentRoute();
  assert(app.animeStaffGroups.value.some(row => row.key === group.key), 'same episode restores the same role: ' + group.key + ' / ' + app.animeStaffGroups.value.map(row => row.key).join(',') + ' query=' + app.animeStaffQuery.value + ' URL=' + location.href + ' detail=' + (app.animeDetail.value || {}).id + ' unit=' + (app.animeUnitDetail.value || {}).id + ' error=' + app.routeError.value + ' rows=' + app.animeCatalog.value.staff.length);
  assert.strictEqual(app.animeStaffGroups.value.map(row => row.role).join('|'), roleOrder, 'returning preserves the shared job order');
  location.href = 'http://localhost/zh-Hans/database/anime/anime-s3?section=episodes&episodes=12';
  await app.applyCurrentRoute();
  assert.deepStrictEqual(Array.from(app.animeUnitGroups.value.flatMap(row => row.units), unit => unit.number), [12], 'number search does not also match episode 1 or 2');
  assert(app.animeUnitHref(app.animeUnitGroups.value[0].units[0], 'characters').includes('episodes=12'));
  location.href = 'http://localhost/zh-Hans/database/anime/anime-rttt?edition=web&section=staff';
  await app.applyCurrentRoute();
  app.setAnimeEdition('film');
  assert.strictEqual(app.animeSection.value, 'staff');
  app.setAnimeEdition('web');
  assert.strictEqual(app.animeSection.value, 'staff');

  location.href = 'http://localhost/zh-Hans/database/staff?page=2&sort=name';
  await app.applyCurrentRoute();
  assert.strictEqual(app.staffPage.value, 2, 'restoring a new sort must not reset the requested page');
  location.href = 'http://localhost/zh-Hans/database/staff?q=UMP&sort=name';
  await app.applyCurrentRoute();
  assert.strictEqual(app.staffFiltered.value.length, 1);
  assert.strictEqual(app.staffFiltered.value[0].id, 'staff-ump');
  const thirdRolePerson = app.animeCatalog.value.people.find(person => person.roles.length > 2);
  app.staffQuery.value = thirdRolePerson.roles[2];
  assert(app.staffVisibleRoles(thirdRolePerson).includes(thirdRolePerson.roles[2]), 'the matching role is visible even when it is not a primary role');
  location.href = 'http://localhost/zh-Hans/database/staff/' + encodeURIComponent('staff-山本健');
  await app.applyCurrentRoute();
  const rtttParticipation = app.staffCredits.value.find(group => group.work.id === 'anime-rttt');
  assert(rtttParticipation, 'the participant has RTTT credits');
  assert(rtttParticipation.roles.some(role => role.editions.includes('film')), 'film participation remains visible alongside network episodes');
  assert(rtttParticipation.roles.some(role => role.units.length), 'network episode tags remain individually available');
  const musicRows = [
    {version:'v1', release:'r1', episode:1},
    {version:'v1', release:'r2', episode:1},
    {version:'v2', release:'r3', episode:2},
  ].map(row => ({work:{id:'work',format:'tv'},unit:{id:'episode-'+row.episode,number:row.episode},relation:{target_type:'song',target_id:'song',version_id:row.version,release_id:row.release,usage_type:'ending'}}));
  const participation = context.createAnimeParticipation({...context.Vue,
    animeMusicUsageLabel: () => '片尾曲', animeRelationTargetLabel: () => '歌曲'});
  const recordingRoles = participation.groupAnimeParticipation(musicRows)[0].roles;
  assert.strictEqual(recordingRoles.length,1,'one composition and usage display once across recordings and reissues');
  assert.deepStrictEqual(Array.from(recordingRoles[0].units, unit => unit.number),[1,2]);
  assert.strictEqual(recordingRoles[0].scopes[0].mediaByUnit['episode-2'].version_id,'v2','episode links retain the recording identity');
  assert.strictEqual(recordingRoles[0].scopes[0].mediaByUnit['episode-1'].release_id,'','multiple reissues do not select an arbitrary release');
  animeFailure = 'person';
  location.href = 'http://localhost/zh-Hans/database/staff/staff-UMP';
  await app.applyCurrentRoute();
  animeFailure = '';
  await app.retryAnime();
  assert.strictEqual(app.staffDetail.value.id, 'staff-ump', 'legacy person links survive detail failure and retry');

  location.href = 'http://localhost/zh-Hans/database/venues';
  await app.applyCurrentRoute();
  assert.strictEqual(app.dbView.value, 'venues', 'the venues route opens the venue archive');
  assert(app.venuesList.value.length > 10, 'the venue archive aggregates event venue fields');
  const venueItem = app.venuesList.value.find(venue => venue.id === 'venue-new-pier-hall');
  assert(venueItem && venueItem.event_count > 0, 'shared venue ids group across events');
  location.href = 'http://localhost/zh-Hans/database/venues/' + encodeURIComponent('venue-new-pier-hall');
  await app.applyCurrentRoute();
  assert(app.venueDetail.value && app.venueDetail.value.name_zh, 'direct venue detail restores from the API');
  assert(app.venueDetail.value.profile && app.venueDetail.value.profile.address, 'venue detail merges the curated venue profile');
  assert(app.venueCapacityLabel(app.venueDetail.value), 'the venue capacity label renders');
  assert(app.venueDetail.value.profile.wikipedia_ja, 'the venue profile links its Wikipedia article');
  assert(app.venueEvents.value.length && app.venueEvents.value.every(row => row.id), 'a venue lists the events held there');
  location.href = 'http://localhost/zh-Hans/database/venues';
  await app.applyCurrentRoute();
  assert.strictEqual(app.venueDetail.value, null, 'returning clears the venue detail');

  const graphCalls = calls.filter(url => url.includes('scope=graph')).length;
  delayedGraph = deferred();
  location.href = 'http://localhost/zh-Hans/database/voice-actors';
  const oldGraphRoute = app.applyCurrentRoute();
  await Promise.resolve();
  location.href = 'http://localhost/zh-Hans/database/anime';
  await app.applyCurrentRoute();
  delayedGraph.resolve(null);
  await oldGraphRoute;
  delayedGraph = null;
  assert.strictEqual(app.animeError.value, '', 'an abandoned graph failure does not replace the current page with an error');
  assert.strictEqual(calls.filter(url => url.includes('scope=graph')).length, graphCalls, 'ordinary voice and anime lists never load the full relation graph');
  location.href = 'http://localhost/zh-Hans/events/onsite-sprinters-story-2023/sessions/stage-sprinters-story-2023-cancelled-session-1';
  await app.applyCurrentRoute();
  assert.strictEqual(app.eventCancellation.value.schedule_status, 'cancelled', 'the rendered view model exposes selected-session cancellation');
  assert.strictEqual(app.eventDetail.value.schedule_status, 'partially_cancelled');
  assert.ok(app.eventSessionSummary.value.includes('取消'), 'the cancelled unit keeps its own explanation');
  assert.ok(app.eventSessionImage, 'the rendered view model exposes child image handling');
  const eventPage = {};
  vm.runInNewContext(source('frontend/views/events.js').replace(/export const /g, 'var ') + ';this.bindings = bindings;', eventPage);
  for (const name of ['eventCancellation', 'eventSessionSummary', 'eventSessionImage']) {
    assert.ok(eventPage.bindings.includes(name), `${name} reaches the lazy-loaded page component`);
  }
  const songsPage = {};
  vm.runInNewContext(source('frontend/views/songs.js').replace(/export const /g, 'var ') + ';this.bindings = bindings;', songsPage);
  for (const name of songsPage.bindings) {
    assert.ok(name in app, `${name} resolves on the root view model`);
  }
  const venuePage = {};
  vm.runInNewContext(source('frontend/views/venues.js').replace(/export const /g, 'var ') + ';this.bindings = bindings;', venuePage);
  for (const name of venuePage.bindings) {
    assert.ok(name in app, `${name} resolves on the root view model`);
  }
  const summariesBefore = calls.filter(url => url === '/api/home-summary').length;
  await app.navigateTo('/zh-Hans/');
  await context.Vue.nextTick();
  assert.strictEqual(calls.filter(url => url === '/api/home-summary').length, summariesBefore + 1, 'returning from a detail route loads home statistics');
  assert.strictEqual(app.statSongs.value, (await store.home()).stats.songs);
  await app.navigateTo('/zh-Hans/music/songs');
  location.href = 'http://localhost/zh-Hans/';
  await app.applyCurrentRoute();
  await context.Vue.nextTick();
  assert.strictEqual(calls.filter(url => url === '/api/home-summary').length, summariesBefore + 2, 'history restoration loads the same home statistics');
  const editions=await racingStore.query(new URLSearchParams({kind:'races',q:'1999 菊花赏'}));
  const ascotEdition=await racingStore.query(new URLSearchParams({kind:'races',q:'2019 King George'}));
  assert(ascotEdition.items.some(item=>item.id==='archive-kg_2019'), 'editions are searchable by the series original name');
  assert(editions.items.length>0,'a year and event name find concrete races');
  assert(editions.items.every(item=>item.date.startsWith('1999') && /菊花/.test(item.zh)));
  for(const q of ['1999年菊花赏','菊花赏1999']) {
    const matches=await racingStore.query(new URLSearchParams({kind:'races',q}));
    assert.deepStrictEqual(matches.items.map(item=>item.id),editions.items.map(item=>item.id),'year search accepts natural name order and spacing');
  }
  const series=Object.values((await racingStore.read()).value.events).find(item=>item.zh==='菊花赏');
  location.href='http://localhost/zh-Hans/database/race-series/'+encodeURIComponent(series.id);
  await app.applyCurrentRoute();
  assert.strictEqual(app.racingTab.value,'records','event entry opens editions');
  app.racingSetTab('profile');
  assert.strictEqual(new URL(app.racingPath.value,location).searchParams.get('tab'),'profile','profile remains an explicit deep link');
  const retainedSeries = app.racingDetail.value;
  const seriesLoads = calls.filter(url => url.includes('/api/catalog/racing') && url.includes('kind=events')).length;
  location.href='http://localhost/zh-Hans/database/race-series/'+encodeURIComponent(series.id)+'?tab=records';
  await app.applyCurrentRoute();
  assert.strictEqual(app.racingDetail.value,retainedSeries,'same-page history preserves the mounted racing entity');
  assert.strictEqual(app.racingTab.value,'records');
  assert.strictEqual(calls.filter(url => url.includes('/api/catalog/racing') && url.includes('kind=events')).length,seriesLoads,'tab restoration does not reload the detail');
  const expandedHonor = {open:false,scrollIntoView(){this.scrolled=true;}};
  context.document.getElementById = id => id==='honor-complete-triple-1986'?expandedHonor:null;
  location.href = 'http://localhost/zh-Hans/database/horses/mejiroramonu?honor=complete-triple-1986';
  await app.applyCurrentRoute();
  assert.strictEqual(app.racingContent.value.id, 'mejiroramonu');
  assert.strictEqual(new URL(app.racingPath.value, location).searchParams.get('honor'), 'complete-triple-1986');
  await context.Vue.nextTick();
  assert(expandedHonor.open && expandedHonor.scrolled, 'route loading expands and locates the requested honor after its data arrives');
  app.racingSetTab('records');
  assert(!new URL(location).searchParams.has('honor'), 'switching columns clears the hidden honor position');
  app.racingHonor('complete-triple-1986');
  await context.Vue.nextTick();
  assert.strictEqual(new URL(location).searchParams.get('honor'), 'complete-triple-1986', 'hero honor clicks can be restored from the address bar');
  location.href = 'http://localhost/zh-Hans/database/horses/mejiroramonu?honor=unknown';
  await app.applyCurrentRoute();
  assert(!new URL(app.racingPath.value, location).searchParams.has('honor'), 'unknown honor positions do not persist');
  location.href = 'http://localhost/zh-Hans/database/horses/specialweek?tab=records&summary=1';
  await app.applyCurrentRoute();
  assert(app.racingSummaryOpen.value, 'annual summaries restore their expanded state');
  assert.strictEqual(app.racingTab.value, 'records');
  app.racingToggleSummary();
  assert(!new URL(location).searchParams.has('summary'), 'closing the summary updates the address bar');
  location.href = 'http://localhost/zh-Hans/database/races/jbis-19410518-105-09';
  await app.applyCurrentRoute();
  assert.strictEqual(app.racingFactHref('赛事'), '/zh-Hans/database/race-series/event-%E6%9D%B1%E4%BA%AC%E5%84%AA%E9%A7%BF');
  assert(app.racingContent.value.hero_facts.some(fact => fact[0]==='赛事' && fact[1]==='东京优骏'), 'historical results expose the accepted series in the shared facts');
  for (const [role,label] of [['jockey','骑手'],['trainer','调教师']]) {
    location.href = 'http://localhost/zh-Hans/database/racing-people/'+encodeURIComponent('person-野平祐二')+'?role='+role;
    await app.applyCurrentRoute();
    const directory = app.breadcrumbItems.value.find(item => item.label===label);
    assert.strictEqual(new URL(directory.path,location).searchParams.get('role'),role);
    location.href = new URL(directory.path,location).href;
    await app.applyCurrentRoute();
    assert.strictEqual(app.racingRole.value,role,'the person breadcrumb returns to its corresponding role directory');
    assert(app.racingList.value.every(item => item.roles.includes(role)));
  }
  const historicalDubai = (await racingStore.read()).value;
  assert.strictEqual(historicalDubai.races['archive-jebelhatta_2009'].course_id, 'course-ナドアルシバ');
  assert.strictEqual(historicalDubai.horses.vodka.records.find(row => row.date==='2009-03-05').course_id, 'course-ナドアルシバ');
  assert(historicalDubai.courses['course-ナドアルシバ'].records.some(row => row.id==='archive-jebelhatta_2009'), 'historical course corrections reach reverse race records');
  assert(!historicalDubai.courses['course-メイダン'].records.some(row => row.id==='archive-jebelhatta_2009'), 'the modern venue does not inherit the old course result');
  const singleRace = Object.values((await racingStore.read()).value.races).find(race => !race.event_id);
  location.href = 'http://localhost/zh-Hans/database/races/'+singleRace.id;
  await app.applyCurrentRoute();
  assert.strictEqual(app.racingFactHref('赛事'), '', 'ordinary races do not link to an invented series');
  location.href = 'http://localhost/zh-Hans/database/races/jbis-19991107-108-11?row=5';
  await app.applyCurrentRoute();
  const correctionPage = location.href;
  await app.internalLink({
    preventDefault() {},
    currentTarget: { closest: () => ({ href: 'http://localhost/zh-Hans/contribute/fix', querySelector: () => null }) },
  }, app.goContributeFix);
  assert.strictEqual(app.fix.page, correctionPage, 'the real footer route captures the source page before navigation');
  assert.strictEqual(app.fix.title, '赛事');
  assert.strictEqual(app.fix.entry, '1999-11-07 菊花赏');
  assert.strictEqual(app.fix.field, '赛果 淘气铃鹿 马号 5');
  location.href = 'http://localhost/zh-Hans/database/horses/not-a-horse';
  await app.applyCurrentRoute();
  const failedPage = location.href;
  await app.internalLink({
    preventDefault() {},
    currentTarget: { closest: () => ({ href: 'http://localhost/zh-Hans/contribute/fix', querySelector: () => null }) },
  }, app.goContributeFix);
  assert.strictEqual(app.fix.page, failedPage, 'a failed target still supplies its URL for correction');
  assert.strictEqual(app.fix.entry, 'not-a-horse');
  assert.strictEqual(app.fix.field, '', 'a failed target cannot retain the preceding race row');
  await app.openSong('c');
  const songCorrectionPage = location.href;
  app.goContributeFix();
  assert.strictEqual(app.fix.page, songCorrectionPage);
  assert.strictEqual(app.fix.title, '', 'a different entity cannot inherit the racing correction context');
  assert.strictEqual(app.fix.entry, '');
  app.fix.page = 'https://example.com/manually-chosen-page';
  app.fix.entry = '手工填写的条目';
  await app.openSong('c');
  app.goContributeFix();
  assert.strictEqual(app.fix.page, 'https://example.com/manually-chosen-page');
  assert.strictEqual(app.fix.entry, '手工填写的条目', 'explicit correction drafts remain owned by the user');
  await app.openSong('music', 'lyrics');
  const retainedMusic = app.songDetail.value;
  const recordingRequests = calls.filter(url => url.startsWith('/api/catalog/song?')).length;
  location.href = 'http://localhost/zh-Hans/music/songs/music/lyrics?version=alternate';
  await app.applyCurrentRoute();
  assert.strictEqual(app.songDetail.value,retainedMusic,'recording history retains the loaded song');
  assert.strictEqual(app.songLinkVersion.value,'alternate');
  assert.strictEqual(calls.filter(url => url.startsWith('/api/catalog/song?')).length,recordingRequests,'recording selection does not reload the song');
  location.href = 'http://localhost/zh-Hans/music/songs/music/lyrics';
  await app.applyCurrentRoute();
  assert.strictEqual(app.songLinkVersion.value,'','returning to the default recording clears the URL selection');
  const episodePath = 'http://localhost/zh-Hans/database/anime/anime-rttt/episodes/anime-rttt-e01';
  location.href = episodePath + '?section=episodes&edition=web';
  await app.applyCurrentRoute();
  const retainedEpisode = app.animeUnitDetail.value;
  location.href = episodePath + '?section=music&edition=web';
  await app.applyCurrentRoute();
  location.href = episodePath + '?section=episodes&edition=web';
  await app.applyCurrentRoute();
  assert.strictEqual(app.animeUnitDetail.value,retainedEpisode,'episode history retains the loaded unit');
  assert.strictEqual(app.animeSection.value,'characters','episode history never restores an unavailable work-only episodes tab');
  assert(String(app.racingThumbFallback('赛')).startsWith('data:image/svg+xml'),'racingThumbFallback is available on view model before racing domain loads');
  await racingRecoveryRegressions();
  console.log('frontend regressions passed');
}

async function racingRecoveryRegressions() {
  const location=new URL('http://localhost/zh-Hans/database/races/race?tab=anime&rp=1.5');
  const supplementary=deferred(), card=deferred();
  let cardResponse=card.promise;
  const context=vm.createContext({URL,URLSearchParams,setTimeout,clearTimeout,document:{activeElement:null,querySelector:()=>null},window:{location,scrollX:0,scrollY:0,scrollTo(){}},Vue:{nextTick:callback=>Promise.resolve().then(callback)}});
  vm.runInContext(source('frontend/domains/racing-card-graph.js').replace(/export (const|function) /g,'$1 '),context);
  vm.runInContext(source('frontend/requests.js').replace(/export (const|function) /g,'$1 '),context);
  const create=vm.runInContext(source('frontend/domains/racing.js').replace(/^import[\s\S]*?;\n/gm,'').replace('export function createRacing','function createRacing')+'\ncreateRacing',context);
  const domain=create({ref:value=>({value}),computed:get=>({get value(){return get();}}),
    routes:{racing:(kind,id)=>'/zh-Hans/database/'+kind+'/'+id,query:(path,values)=>path+'?'+new URLSearchParams(Object.entries(values).filter(([,value])=>value!=='' && value!==undefined))},
    loadCharacterIndexData:()=>supplementary.promise,
    api:{request:async url=>{
      assert(url.startsWith('/api/catalog/racing?'),'racing details do not depend on the legacy horse catalog');
      const id=new URL(url,location).searchParams.get('id');
      const roles = id === 'rider-only' ? ['jockey'] : id === 'trainer-only' ? ['trainer'] : undefined;
      return url.includes('kind=cards')?cardResponse:{item:{id,roles,records:id==='byerleyturk'?[]:[{date:'2000-01-01',race:'Ａ’Ｂ・Ｃ',place:1}]}};
    }},
    pagerList:()=>[],navigateTo(){},pushUrl(){}});
  let loaded=false;
  const loading=domain.loadRacingRoute().then(()=>{loaded=true;});
  for(let i=0;i<10;i++)await Promise.resolve();
  assert(loaded,'supplementary character data cannot block the core racing detail');
  await loading;
  supplementary.resolve();
  assert.strictEqual(domain.racingTab.value,'anime','an absent supplementary section keeps its requested deep link');
  assert(new URL(domain.racingPath.value,location).searchParams.get('tab')==='anime');
  assert.strictEqual(domain.racingRecordPage.value,1,'fractional pages cannot slice away records');
  domain.racingRecordQuery.value="a'b·c";
  assert.strictEqual(domain.racingRecords.value.length,1,'equivalent width and punctuation match records');
  context.window.UmaSearch=require('../../src/shared/search-text.js');
  context.window.UmaUi={searchText:context.window.UmaSearch.fields};
  domain.racingDetail.value={records:[
    {date:'1999-11-07',race:'菊花赏',horse:'好歌剧'},
    {date:'2000-11-26',race:'日本杯',horse:'好歌剧'},
  ]};
  for(const query of ['菊花','juhua']) {
    domain.racingRecordQuery.value=query;
    assert.deepStrictEqual(Array.from(domain.racingRecords.value,row=>row.race),['菊花赏'],
      'the shipped search library matches a partial title or its pinyin without expanding the query into an index');
  }
  domain.racingRecordQuery.value='';
  assert.strictEqual(domain.racingRecords.value.length,2,'clearing the shipped search restores records');
  const opening=domain.racingOpenCard('late');
  assert(domain.racingCardLoading.value);
  domain.racingCloseCard();
  card.resolve({item:{id:'late'}});
  await opening;
  assert.strictEqual(domain.racingCard.value,null,'a closed card cannot reopen after its request returns');
  const abandoned=deferred();cardResponse=abandoned.promise;
  const oldOpening=domain.racingOpenCard('old-page');
  await domain.loadRacingRoute();
  abandoned.resolve({item:{id:'old-page'}});
  await oldOpening;
  assert.strictEqual(domain.racingCard.value,null,'an old page cannot publish its card onto a new page');
  cardResponse=Promise.reject(new Error('offline'));
  let restored=0;
  context.document.activeElement={isConnected:true,focus(){restored++;}};
  await domain.racingOpenCard('retry');
  assert(domain.racingCardError.value);
  assert.strictEqual(domain.racingError.value,'','card failure leaves the race page usable');
  assert.strictEqual(new URL(domain.racingPath.value,location).searchParams.get('card'),'retry');
  cardResponse=Promise.resolve({item:{id:'retry'}});
  context.document.activeElement={isConnected:false};
  await domain.racingOpenCard('retry');
  assert.strictEqual(domain.racingCard.value.id,'retry');
  assert.strictEqual(domain.racingCardError.value,'');
  domain.racingCloseCard();
  await Promise.resolve();
  assert.strictEqual(restored,1,'retry keeps the original card trigger for focus restoration');
  location.href='http://localhost/zh-Hans/database/horses/prototype';
  await domain.loadRacingRoute();
  assert.strictEqual(domain.racingKind.value,'horses');
  assert.strictEqual(domain.racingDetail.value.id,'prototype');
  assert.strictEqual(domain.racingMarginKind('1/2'),'close','a fractional close margin is not widened by its numerator');
  assert.strictEqual(domain.racingMarginKind('2'),'wide','a two-length margin is wide');
  assert.strictEqual(domain.racingMarginKind('11⁄2 马身'),'close');
  assert.strictEqual(domain.racingMarginKind('2¾'),'wide');
  assert.strictEqual(domain.racingMarginKind('并列'),'photo');
  assert.strictEqual(domain.racingMarginKind('2位失格'),'');
  assert.strictEqual(domain.racingGradeClass('Jpn I'),'horse-grade-g1','Jpn grade I maps to the G1 visual token');
  domain.racingRole.value = 'trainer';
  domain.racingDetail.value = {
    paragraphs: [{ text: '人物生平' }, { text: '共同简介' }],
    identities: { trainer: { paragraphs: [{ text: '执教经历' }, { text: '共同简介' }] } },
  };
  assert.deepStrictEqual(Array.from(domain.racingContent.value.paragraphs, p => p.text),
    ['执教经历', '共同简介', '人物生平'], 'role tabs retain the shared biography once');
  location.href='http://localhost/zh-Hans/database/racing-people/trainer-only?role=jockey';
  await domain.loadRacingRoute();
  assert.deepStrictEqual(Array.from(domain.racingTabs.value, entry => entry.label), ['资料', '相关赛马']);
  location.href='http://localhost/zh-Hans/database/racing-people/rider-only?role=trainer';
  await domain.loadRacingRoute();
  assert.deepStrictEqual(Array.from(domain.racingTabs.value, entry => entry.label), ['资料', '骑乘记录']);
  for(const [path,tab] of [
    ['horses/byerleyturk?tab=records','records'],
    ['horses/prototype?tab=records','records'],
    ['horses/prototype?tab=anime','profile'],
    ['horses/prototype?tab=news','profile'],
    ['horses/prototype?tab=related','profile'],
    ['races/race?tab=unknown','results'],
    ['races/race?tab=pedigree','results'],
    ['races/race?tab=anime','anime'],
    ['races/race?tab=tracks','results'],
    ['racecourses/course?tab=anime','profile'],
    ['racing-people/person?role=jockey&tab=anime','profile'],
    ['racing-people/person?role=jockey&tab=related','records'],
    ['racing-people/byerleyturk?role=trainer&tab=records','profile'],
    ['racing-people/person?role=trainer&tab=related','related'],
    ['farms/farm?tab=visits','visits'],
  ]) {
    location.href='http://localhost/zh-Hans/database/'+path;
    await domain.loadRacingRoute();
    assert.strictEqual(domain.racingTab.value,tab,'only unsupported sections fall back: '+path);
    if(tab!=='profile' && tab!=='results')assert.strictEqual(new URL(domain.racingPath.value,location).searchParams.get('tab'),tab);
  }
  for(const [path,tab] of [
    ['racecourses/byerleyturk?tab=tracks','tracks'],
    ['racecourses/byerleyturk?tab=records','records'],
    ['race-series/byerleyturk?tab=records','records'],
    ['racing-people/byerleyturk?role=jockey&tab=records','records'],
  ]) {
    location.href='http://localhost/zh-Hans/database/'+path;
    await domain.loadRacingRoute();
    assert.strictEqual(domain.racingTab.value,tab,'a supported empty section remains directly addressable: '+path);
    const eventRecords=path.startsWith('race-series/') && tab==='records';
    assert.strictEqual(new URL(domain.racingPath.value,location).searchParams.get('tab'),eventRecords?null:tab);
    assert(domain.racingTabs.value.some(item=>item.id===tab),
      'standard detail sections remain discoverable even without collected entries');
  }
  const updates=[];
  const pending=deferred();
  let requestResult=Promise.resolve({item:{id:'course',records:[
    {id:'a',date:'2020-01-01',race:'Old',event_id:'series',event_name:'Series'},
    {id:'b',date:'2022-01-01',race:'New',event_id:'series',event_name:'Series'},
    {id:'c',date:'2021-01-01',race:'Single'},
  ]}});
  const state=create({ref:value=>({value}),computed:get=>({get value(){return get();}}),
    routes:{racing:(kind,id)=>'/zh-Hans/database/'+kind+'/'+(id||''),query:(path,values)=>path+'?'+new URLSearchParams(Object.entries(values).filter(([,value])=>value!=='' && value!==undefined))},
    loadCharacterIndexData:()=>Promise.resolve(),api:{request:()=>requestResult},pagerList:()=>[],navigateTo(){},pushUrl:replace=>updates.push(Boolean(replace))});
  location.href='http://localhost/zh-Hans/database/racecourses/course?tab=records';
  await state.loadRacingRoute();
  assert.deepStrictEqual(Array.from(state.racingCourseGroups.value[0].rows,row=>row.id),['b','a']);
  assert.strictEqual(state.racingCourseSingles.value[0].id,'c');
  state.racingToggleCourseGroup('series');
  assert.strictEqual(new URL(state.racingPath.value,location).searchParams.get('groups'),'series');
  state.racingRecordPage.value=3;
  state.racingRecordQuery.value='N'; state.racingRecordInput();
  state.racingRecordQuery.value='Ne'; state.racingRecordInput();
  assert.strictEqual(state.racingRecordPage.value,1,'live input resets pagination');
  assert.deepStrictEqual(updates.slice(-2),[false,true],'continuous input replaces the current filter history entry');
  state.racingRecordFinishInput();
  state.racingRecordInput();
  assert.strictEqual(updates.at(-1),false,'a new input focus session preserves the preceding filter state');
  assert.strictEqual(state.racingCourseGroups.value[0].rows.length,1,'course groups use the applied filter');
  state.racingToggleCourseGroup('series');
  state.racingRecordQuery.value='New'; state.racingRecordInput();
  assert.deepStrictEqual(updates.slice(-2),[false,false],'a group action separates consecutive filter history entries');
  requestResult=Promise.resolve({item:{id:'course',records:Array.from({length:35},(_,index)=>({
    id:'course-race-'+index,date:'2022-01-01',race:index<32?'京都2岁锦标':'普通赛',
    ...(index<32?{event_id:'kyoto-two',event_name:'京都两岁锦标'}:{}),
  }))}});
  location.href='http://localhost/zh-Hans/database/racecourses/course?tab=records';
  await state.loadRacingRoute();
  const visibleCourseIds=()=>[...state.racingCourseGroups.value.flatMap(group=>group.rows),...state.racingCourseSingles.value].map(row=>row.id);
  const firstCoursePage=visibleCourseIds();
  assert.strictEqual(firstCoursePage.length,30,'course groups and ordinary races share the thirty-race page limit');
  assert.strictEqual(state.racingCourseGroups.value[0].total,32,'partial groups retain the full filtered count');
  state.racingRecordSearch(2);
  assert.strictEqual(visibleCourseIds().length,5);
  assert.strictEqual(new Set([...firstCoursePage,...visibleCourseIds()]).size,35,'course pagination neither drops nor duplicates races');
  state.racingRecordQuery.value='京都两岁锦标';state.racingRecordInput();
  assert.strictEqual(state.racingRecordFiltered.value.length,32,'the displayed event title finds differently named editions');
  assert.strictEqual(state.racingRecordPage.value,1);
  assert.strictEqual(state.racingCourseSingles.value.length,0);
  requestResult=Promise.resolve({item:{id:'rider',roles:['jockey'],records:[
    {date:'2020-01-01',place:1}, {date:'2020-01-02',place:12},
    {date:'2020-01-03',place:'取消'}, {date:'2020-01-04',place:'中止'},
    {date:'2020-01-05',place:'除外'}, {date:'2020-01-06',place:null},
  ]}});
  for(const path of ['racing-people/rider?role=jockey','horses/rider?']) {
    location.href='http://localhost/zh-Hans/database/'+path+'&tab=records&result=1';
    await state.loadRacingRoute();
    const riding = path.startsWith('racing-people');
    const options=Array.from(state.racingRecordOptions.value.result,option=>option.value);
    assert.deepStrictEqual(options.slice(0,2),['1','12']);
    assert.deepStrictEqual(new Set(options.slice(2)),new Set(riding ? ['中止'] : ['取消','中止','除外']));
    assert.strictEqual(state.racingRecords.value.length,1,'existing result=1 links still select first place');
    state.racingRecordPlace.value='取消';
    state.racingRecordSearch();
    if (riding) assert.strictEqual(state.racingRecords.value.length, 0, 'a withdrawal cannot appear as a ride');
    else assert.strictEqual(state.racingRecords.value[0].place,'取消');
    assert.strictEqual(new URL(state.racingPath.value,location).searchParams.get('result'),'取消');
  }
  requestResult=pending.promise;
  location.href='http://localhost/zh-Hans/database/racecourses/next';
  const next=state.loadRacingRoute();
  assert.strictEqual(state.racingDetail.value,null,'a pending destination cannot show the previous entity');
  pending.resolve({});
  await next;
  assert(state.racingError.value && !state.racingDetail.value,'a failed destination cannot show the previous entity');
  let backs=0;
  let jumped=0;
  context.window.history={state:{},replaceState(value){this.state=value;},back(){backs++;},go(delta){jumped=delta;}};
  requestResult=Promise.resolve({item:{id:'card'}});
  await state.racingOpenCard('card-a');
  await state.racingOpenCard('card-b');
  assert.deepStrictEqual(updates.slice(-2),[false,true],'switching cards replaces the current card history entry');
  state.racingCloseCard();
  assert.strictEqual(backs,1,'closing an opened card returns to the entry before the card');
  context.window.history.state={};
  await state.racingOpenCard('card-a');
  await state.racingOpenCard('parent',true);
  assert.deepStrictEqual(updates.slice(-2),[false,false],'following a parent preserves the previous card in browser history');
  state.racingCloseCard();
  assert.strictEqual(jumped,-2,'closing the parent card returns directly to the underlying race');
  context.window.history.state={};
  await state.racingOpenCard('direct');
  context.window.history.state={};
  state.racingCloseCard();
  assert.strictEqual(updates.at(-1),true,'closing a direct card link replaces its URL');
  // Verify install-prompt recovers cleanly after uninstall (stale localStorage.installed)
  // and that manual entry toggles the card without clobbering automatic cooldown.
  const installListeners = new Map();
  const docListeners = new Map();
  const bodyClasses = new Set();
  const storage = new Map([['uma.installPrompt.v1', JSON.stringify({ installed: true, shownAt: 12345 })]]);
  let standaloneMatches = false;
  const mediaListeners = [];
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(), hidden: true, dataset: {}, innerHTML: '',
      className: '', id: '', children: [], attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener() {},
      contains() { return false; },
      querySelector(sel) {
        if (!el._parts) el._parts = { '[data-install-guide]': makeEl('div'), '[data-install-actions]': makeEl('div') };
        return el._parts[sel] || null;
      },
    };
    return el;
  };
  const body = {
    appended: [],
    classList: { toggle: (c, on) => on ? bodyClasses.add(c) : bodyClasses.delete(c) },
    appendChild(child) { this.appended.push(child); },
  };
  const installWin = {
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)', standalone: false, maxTouchPoints: 5 },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
    matchMedia: q => ({
      get matches() { return q.includes('standalone') ? standaloneMatches : false; },
      addEventListener: (_e, fn) => mediaListeners.push(fn),
    }),
    addEventListener: (e, fn) => installListeners.set(e, fn),
    setTimeout: () => 1, clearTimeout() {},
  };
  const installCtx = vm.createContext({
    window: installWin, navigator: installWin.navigator,
    document: { body, addEventListener: (e, fn) => docListeners.set(e, fn), createElement: makeEl, querySelector() { return null; } },
    Date, JSON, Number, setTimeout: () => 1, clearTimeout() {},
  });
  const installSrc = fs.readFileSync(path.join(__dirname, '../../src/web/frontend/install-prompt.js'), 'utf8').replace('export function installInstallPrompt', 'function installInstallPrompt');
  vm.runInContext(installSrc + '\ninstallInstallPrompt();', installCtx, { filename: 'install-prompt.js' });
  assert(installListeners.has('beforeinstallprompt'), 'install prompt keeps listening even with stale installed flag');
  assert(bodyClasses.has('install-entry-enabled'), 'manual install entry stays available in non-standalone browser tab');
  const fakeEntry = { disabled: false, isConnected: true };
  const clickDoc = () => docListeners.get('click')({ target: { closest: sel => sel === '[data-install-entry]' ? fakeEntry : null }, preventDefault() {} });
  clickDoc();
  assert.strictEqual(body.appended[0]?.hidden, false, 'first tap on install entry opens guidance card');
  assert.strictEqual(JSON.parse(storage.get('uma.installPrompt.v1')).shownAt, 12345, 'manual open preserves automatic cooldown timestamp');
  clickDoc();
  assert.strictEqual(body.appended[0]?.hidden, true, 'second tap on install entry closes open guidance card');
  installListeners.get('beforeinstallprompt')({ preventDefault() {} });
  assert.strictEqual(JSON.parse(storage.get('uma.installPrompt.v1')).installed, false, 'beforeinstallprompt clears stale installed flag');
  standaloneMatches = true;
  mediaListeners.forEach(fn => fn());
  assert(!bodyClasses.has('install-entry-enabled'), 'standalone display mode hides install entry');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
