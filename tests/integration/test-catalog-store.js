'use strict';

const assert = require('assert');
const model = require('../../src/shared/catalog-model.js');
const versionChoice = {original_version_id:'original',versions:[
  {id:'other',releases:[{audio_url:'other.mp3'}]}, {id:'original',releases:[{audio_url:'original.mp3'}]}]};
assert.strictEqual(model.playableRecording(versionChoice).release.audio_url,'original.mp3');
assert.strictEqual(model.playableRecording(versionChoice,'missing'),null,'an explicit missing version never falls back to another recording');
assert.strictEqual(model.eventSongCount({sessions:[{performances:[{song:'Song'}]}]}),1);
assert.strictEqual(model.youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=3'),model.youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
assert.strictEqual(model.youtubeVideoId('https://youtube.com.example.org/watch?v=dQw4w9WgXcQ'),'');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CatalogStore, stableAlbumId } = require('../../src/server/catalog-store.js');
const { execFileSync } = require('node:child_process');

function copyCatalogInputs(from, to) {
  const files = [
    'generated/catalog-manifest.json', 'generated/events-catalog.json', 'generated/song-catalog.json',
    'generated/creator-catalog.json', 'generated/appearance-index.json', 'generated/voice-actor-profiles.json',
    'sources/music/albums.json', 'sources/characters/character-index-data.js', 'sources/events/venues.json',
    'sources/music/creators.json', 'sources/music/lyrics.json', 'sources/music/lyric-timings.json'
  ];
  for (const name of files) {
    const destination = path.join(to, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(from, name), destination);
  }
}

async function main() {
  const store = new CatalogStore(path.join(__dirname, '..', '..', 'data'));
  const snapshot = await store.get();
  assert(snapshot.buildId, 'catalog build id is required');
  assert(/-api\d+-/.test(snapshot.buildId), 'catalog build id must include its API response revision');
  assert(snapshot.eventRows.length > 400, 'event catalog is unexpectedly small');
  assert(snapshot.songRows.length > 1000, 'song catalog is unexpectedly small');
  assert(snapshot.creatorRows.length > 100, 'creator catalog is unexpectedly small');
  assert(snapshot.albumRows.length > 100, 'album catalog is unexpectedly small');

  const release = (await store.event('eventernote-2026-12-12')).event;
  assert(release.sessions.some(session => session.performances.some(row => row.song === 'You! Aim! A!!')));
  const seoul = (await store.event('live-numbered-7th-event-4')).event;
  const day2 = (await store.event('eventernote-2027-03-14')).event;
  assert.strictEqual(day2.id, seoul.id);
  assert.strictEqual(day2.requested_session_id, seoul.sessions[1].id);
  assert(seoul.sessions[1].id_aliases.includes('live-numbered-7th-event-4-session-2'));
  assert(seoul.sessions.every(day => day.cast.length && day.venue_id === seoul.venue_id));
  assert((await store.venue(seoul.venue_id)).events.some(row => row.id === seoul.id));

  const eventList = await store.events(new URLSearchParams('page_size=5000'));
  assert.strictEqual(eventList.total, snapshot.eventRows.length);
  assert(eventList.items.every((event) => !event.cast && !event.sessions), 'event list leaked detail payloads');
  assert((await store.events(new URLSearchParams('q=PakaLive+TV'))).total > 0, 'server pagination retains series-name search');
  assert((await store.events(new URLSearchParams('q=Tokai+Teio'))).total > 0, 'server pagination retains character aliases');
  assert.strictEqual((await store.events(new URLSearchParams('kind=concert&series=winning-live-release'))).total,
    (await store.events(new URLSearchParams('kind=onsite&series=winning-live-release'))).total,
    'historical category links keep the complete series after primary classification changes');

  const knownEventId = 'live-numbered-6th-event-2025-10-18';
  const knownEvent = await store.event(knownEventId);
  assert(knownEvent && knownEvent.event, 'known hand-checked live is missing');
  assert.strictEqual(knownEvent.event.sessions.length, 2);
  assert(knownEvent.event.sessions.every(session => session.performances.length >= 25), 'both live days retain their complete song lists');
  assert(knownEvent.catalog_songs.length > 0, 'event playback needs scoped recording versions');
  for (const event of snapshot.eventsDoc.events) {
    for (const alias of event.id_aliases || []) {
      const resolved = (await store.event(alias)).event;
      const grouped = snapshot.parentForChild.get(event.id);
      assert.strictEqual(resolved.id, grouped ? grouped.parent.id : event.id, 'merged event IDs keep resolving to their canonical presentation');
      if (grouped) assert.strictEqual(resolved.requested_session_id, grouped.session_id, 'old child aliases retain the intended session');
    }
  }
  for (const session of knownEvent.event.sessions) {
    for (const performance of session.performances) {
      if (!performance.song_id || !performance.version_id) continue;
      const projected = knownEvent.catalog_songs.find((song) => song.id === performance.song_id);
      assert(projected && projected.versions.some((version) => version.id === performance.version_id), 'event projection lost its performed recording version');
    }
  }

  const songList = await store.songs(new URLSearchParams('page_size=5000'));
  assert.strictEqual(songList.total, snapshot.songRows.length);
  assert(songList.items.every((song) => !song.versions && !song.performances), 'song list leaked detail payloads');
  for (const q of ['松田飒水', '松田颯水']) {
    const recordings = await store.songs(new URLSearchParams({q, page_size:5000}));
    assert(recordings.items.some(row => row.title === 'Gold-Recollection'));
    assert(!recordings.items.some(row => row.title === 'BLOW my GALE'), 'a live appearance alone is not a recording credit');
  }
  const song = await store.song(songList.items[0].id);
  assert(song && song.song && Array.isArray(song.song.versions), 'song detail is incomplete');
  const girlsLegend = await store.song('song-girls-legend-u-a4a797abe1');
  assert(girlsLegend.song.versions.some((version) => version.lyrics && version.lyrics.lines.length > 0), 'canonical lyric documents were not hydrated');
  const blaze = await store.song('song-blaze-b4bd8fc766');
  const blazeLyrics = blaze.song.versions.find((version) => version.id === 'song-blaze-b4bd8fc766-v-b4bd8fc766').lyrics;
  const blazeLine = blazeLyrics.lines.findIndex((line) => line === 'あぁ光のその先へ');
  const blazeLineId = blazeLyrics.line_ids[blazeLine];
  assert.deepStrictEqual(blazeLyrics.reading_tokens_by_id[blazeLineId].map((token) => token.romaji),
    ['aa', 'hikari', 'no', 'sono', 'saki', 'e'], 'Japanese lyric readings keep word boundaries and particle pronunciation');
  const blazeSearch = await store.songs(new URLSearchParams('q=aa hikari'));
  assert(blazeSearch.items.some((row) => row.id === 'song-blaze-b4bd8fc766'), 'spaced romaji lyric search reaches the canonical song');
  const words = blaze.song.versions.flatMap(version => version.lyrics?.timings || []).filter(row => row.words?.length);
  assert(words.length, 'verified word timings must remain usable');
  for (const row of words) {
    assert.equal(row.words.map(word => word.text).join(''), row.text, 'highlighting must preserve the exact lyric text');
  }
  const girlsLegendLegacy = await store.song('song-girls-legend-u-68f74d7b92');
  assert.strictEqual(girlsLegendLegacy.song.id, girlsLegend.song.id, 'merged song legacy IDs must keep resolving');
  for (const method of ['songs', 'albums', 'creators']) {
    const straight = await store[method](new URLSearchParams({q:"Girls' Legend",page_size:5000}));
    const curved = await store[method](new URLSearchParams({q:'Girls’ Legend',page_size:5000}));
    assert(straight.total > 0, method + ' contains the known title');
    assert.deepStrictEqual(curved.items.map(row => row.id), straight.items.map(row => row.id), method + ' search accepts equivalent apostrophes');
  }

  const creatorList = await store.creators(new URLSearchParams('page_size=5000'));
  const personPage = await store.creators(new URLSearchParams('type=person&page=2&page_size=40'));
  assert(personPage.total > 40 && personPage.items.length <= 40);
  assert(personPage.items.every(person => person.type !== 'organization'));
  assert.strictEqual(creatorList.total, snapshot.creatorRows.length);
  assert(creatorList.items.every((creator) => !creator.works && !creator.collaborators), 'creator list leaked detail payloads');
  const creator = await store.creator(creatorList.items[0].id);
  assert(creator && creator.creator && Array.isArray(creator.creator.works), 'creator detail is incomplete');

  const albumList = await store.albums(new URLSearchParams('page_size=5000'));
  assert.strictEqual(albumList.total, snapshot.albumRows.length);
  assert.strictEqual(new Set(albumList.items.map((item) => item.id)).size, albumList.items.length, 'album URL ids must be unique');
  assert(albumList.items.every((item) => /^album-[a-z0-9-]+$/.test(item.id)), 'album URL ids must use the canonical format');
  assert.strictEqual(albumList.items[0].id, stableAlbumId(albumList.items[0]), 'album URL id must be stable');
  const album = await store.album(albumList.items[0].id, '');
  assert(album && album.album && Array.isArray(album.catalog_songs), 'album detail is incomplete');
  const cinderella = await store.album('album-laca-19146', '');
  for (const title of ['約束', '葛藤']) {
    const song = cinderella.catalog_songs.find(row => row.title === title);
    assert(song, 'Cinderella soundtrack includes ' + title);
    assert(song.versions.some(version => version.releases.some(release => release.album_id === cinderella.album.id)));
  }
  assert.strictEqual(await store.song('約束'), null, 'ambiguous title requires a stable song identity');
  assert.strictEqual(await store.voices(new URLSearchParams('id=missing')), null);
  for (const id of ['missing', '__proto__', 'constructor']) assert.strictEqual(await store.appearance('character', id), null);
  const scopedAlbum = await store.album('album-lacz-10116', '');
  assert(Buffer.byteLength(JSON.stringify(scopedAlbum)) < 300 * 1024, 'album recordings must remain scoped to the requested album');
  assert(scopedAlbum.catalog_songs.every(song => !song.performances && !song.detail_complete));
  const solo = await store.album('album-lacz-10116', '');
  const umapyoi = (await store.song('song-228f943b49')).song;
  const timed = umapyoi.versions.find(v => v.lyrics?.timings?.length);
  const playerSong = (await store.song(umapyoi.id, undefined, timed.id)).song;
  assert.equal(playerSong.detail_complete, false);
  assert.deepEqual(playerSong.versions.filter(v => v.lyrics), [timed]);
  assert.deepEqual(playerSong.versions.map(v => v.releases), umapyoi.versions.map(v => v.releases));
  assert.equal(await store.song(umapyoi.id, undefined, 'missing-recording'), null);
  const recordingFor = albumId => umapyoi.versions.find(version => version.releases.some(release => release.album_id === albumId && !version.version_label.includes('Size') && !version.version_label.includes('Remastered')));
  assert.notStrictEqual(recordingFor('album-laca-15621').id, recordingFor('album-laca-15859').id, 'different officially credited singing ensembles must not share a recording');
  assert.strictEqual(recordingFor('album-laca-15621').releases.find(release => release.album_id === 'album-laca-15621').vocalists.length, 3, 'STARTING GATE 01 retains all three credited singers');
  assert.strictEqual(solo.catalog_songs.length, new Set(solo.catalog_songs.map((song) => song.id)).size, 'solo tracks must not duplicate full song objects');
  assert.strictEqual(solo.album.songs.length, 77, 'all solo recordings remain present');
  const lastPage = await store.songs(new URLSearchParams('page=999&page_size=30'));
  assert.strictEqual(lastPage.page, Math.ceil(lastPage.total / 30), 'invalid pages clamp to the last real page');
  const lyricsMatch = await store.songs(new URLSearchParams('q=アタシたちは必ず掴む勝利'));
  const rap = lyricsMatch.items.find(song => song.title.includes('ウマRAP'));
  assert(rap, 'lyrics search results must survive list projection');
  const cut = rap.lyric_matches.find(hit => hit.label.includes('Anime Size'));
  assert(cut && cut.start_ms >= 0, 'timed excerpts preserve the exact cut');
  const recording = rap.lyric_recordings[cut.version_id];
  assert.strictEqual(recording.version_id, cut.version_id);
  assert(recording.audio_url && cut.line_id);
  const bulk = await store.songs(new URLSearchParams('q=アタシたちは必ず掴む勝利&excerpts=0'));
  assert(!bulk.items[0].lyric_matches, 'bulk queue requests skip per-line data');

  store.fileSignature = async () => { throw new Error('file being replaced'); };
  const fallbacks = await Promise.all([store.get(), store.get()]);
  assert(fallbacks.every((value) => value === snapshot), 'every concurrent reader keeps the last complete snapshot');

  const appearance = await store.appearance('character', 'specialweek');
  const originalVoiceAppearance = JSON.stringify(snapshot.appearancesDoc.voice_actors['va-0008']);
  const outsideRole = (await store.appearance('voice_actor','va-0008')).appearance;
  const animaxId = 'live-other-2023-11-18-animax-musix-2023';
  assert.strictEqual(outsideRole.events.find(row=>row.event_id===animaxId).participation_scope,'voice');
  const machico = snapshot.voicesDoc.voice_actors.find(row=>row.identity.zh==='Machico');
  const inRole = (await store.appearance('voice_actor',machico.id)).appearance;
  assert.strictEqual(inRole.events.find(row=>row.event_id===animaxId).participation_scope,'uma');
  assert.strictEqual(JSON.stringify(snapshot.appearancesDoc.voice_actors['va-0008']),originalVoiceAppearance,'display context never mutates the source appearance record');
  assert(appearance.appearance.songs.length > 0, 'known character songs are missing');
  appearance.songs.forEach((appearanceSong) => {
    appearanceSong.versions.forEach((version) => {
      version.releases.forEach((release) => {
        assert(release.vocalists.length > 0);
        assert(release.vocalists.some((vocalist) => vocalist.character_id === 'specialweek'));
      });
    });
  });

  const ensembleId = 'song-umapyoi-legend-e1d012a94c';
  const ensemble = (await store.song(ensembleId)).song.versions[0].releases[0].vocalists;
  for (const [type,id] of [['voice_actor','va-0039'], ['character','meishodoto']]) {
    const projected = (await store.appearance(type,id)).songs.find(song => song.id===ensembleId);
    assert.deepStrictEqual(projected.versions[0].releases[0].vocalists, ensemble, 'person-specific recording selection preserves the complete ordered cast');
  }

  // A curated profile edit must invalidate HTTP caches even when the generated
  // batch ID stays the same; otherwise removed actors remain visible.
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-catalog-profile-'));
  try {
    copyCatalogInputs(path.join(__dirname, '..', '..', 'data'), temporary);
    const manifestFile = path.join(temporary, 'generated/catalog-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const expectedHome = await store.home();
    assert.strictEqual(expectedHome.stats.events, eventList.total, 'home and directory count the same parent activities');
    if (expectedHome.nextEvent?.session_id) {
      const next = (await store.event(expectedHome.nextEvent.id)).event;
      const session = next.sessions.find(row => row.id === expectedHome.nextEvent.session_id);
      assert(session && session.schedule_status !== 'cancelled');
      assert.strictEqual(expectedHome.nextEvent.date, session.date);
    }
    manifest.home_stats = expectedHome.stats;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    const homeStore = new CatalogStore(temporary);
    homeStore.get = () => { throw new Error('home must not parse the full music catalogs'); };
    const loadHome = homeStore.loadHome.bind(homeStore);
    let homeLoads = 0;
    homeStore.loadHome = async () => { homeLoads++; return loadHome(); };
    const summaries = await Promise.all(Array.from({length: 20}, () => homeStore.home()));
    assert.strictEqual(homeLoads, 1, 'concurrent cold home reads share one load');
    assert(summaries.every(summary => summary === summaries[0]));
    assert.deepStrictEqual((await homeStore.home()).stats, expectedHome.stats);
    execFileSync(process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3'),
      [path.join(__dirname, '..', '..', 'pipelines', 'builders', 'catalog_database.py'), temporary]);
    const sqliteStore = new CatalogStore(temporary);
    const sqliteSnapshot = await sqliteStore.get();
    assert.strictEqual(sqliteSnapshot.storage_source, 'sqlite', 'matching SQLite exports are the catalog read source');
    assert.strictEqual((await sqliteStore.event('eventernote-2026-12-12')).event.id, 'eventernote-2026-12-12');
    fs.renameSync(manifestFile, manifestFile + '.saved');
    const databaseOnly = new CatalogStore(temporary);
    assert.strictEqual((await databaseOnly.home()).stats.events, expectedHome.stats.events);
    assert.strictEqual((await databaseOnly.get()).storage_source, 'sqlite');
    fs.renameSync(manifestFile + '.saved', manifestFile);
    fs.writeFileSync(path.join(temporary, 'generated/song-catalog.json'), fs.readFileSync(path.join(temporary, 'generated/song-catalog.json'), 'utf8') + '\n');
    const staleSqliteStore = new CatalogStore(temporary);
    assert.strictEqual((await staleSqliteStore.get()).storage_source, 'json', 'stale SQLite exports safely fall back to JSON');
    fs.copyFileSync(path.join(__dirname, '..', '..', 'data', 'generated/song-catalog.json'), path.join(temporary, 'generated/song-catalog.json'));
    const eventFile = path.join(temporary, 'generated/events-catalog.json');
    const originalEvents = fs.readFileSync(eventFile, 'utf8');
    const fixture = { build_id: manifest.build_id, events: [
      { id: 'past', title: 'Earlier', date: '2000-01-01', sessions: [{ id: 'past-session', date: '2000-01-01' }] },
      { id: 'cancelled', title: 'Cancelled', date: '2099-01-02', schedule_status: 'cancelled', sessions: [{ id: 'cancelled-session', date: '2099-01-02' }] },
      { id: 'future', title: 'Next', date: '2099-01-03', sessions: [{ id: 'future-session', date: '2099-01-03' }] }
    ], event_groups: [{ id: 'parent', kind: 'onsite_group', title: 'Series', members: [{event_id:'past'}, {event_id:'cancelled'}, {event_id:'future'}] }] };
    fs.writeFileSync(eventFile, JSON.stringify(fixture));
    const groupedHome = await new CatalogStore(temporary).home();
    assert.strictEqual(groupedHome.stats.events, 1);
    assert.strictEqual(groupedHome.nextEvent.id, 'parent');
    assert.strictEqual(groupedHome.nextEvent.session_id, 'future-session');
    assert.strictEqual(groupedHome.nextEvent.date, '2099-01-03');
    fs.writeFileSync(eventFile, originalEvents);
    const editedStore = new CatalogStore(temporary);
    const before = await editedStore.voices();
    const filename = path.join(temporary, 'generated/voice-actor-profiles.json');
    const profiles = JSON.parse(fs.readFileSync(filename, 'utf8'));
    profiles.voice_actors.pop();
    fs.writeFileSync(filename, JSON.stringify(profiles));
    const after = await editedStore.voices();
    assert.strictEqual(after.voice_actors.length, before.voice_actors.length - 1);
    assert.notStrictEqual(after.build_id, before.build_id, 'profile edits must change the HTTP catalog revision');
    const generated = ['generated/catalog-manifest.json','generated/events-catalog.json','generated/song-catalog.json','generated/creator-catalog.json','generated/appearance-index.json','generated/voice-actor-profiles.json'];
    const saved = Object.fromEntries(generated.map(name => [name, JSON.parse(fs.readFileSync(path.join(temporary, name), 'utf8'))]));
    fs.mkdirSync(path.join(temporary, 'auto_update'), {recursive:true});
    const pending = path.join(temporary, 'auto_update/catalog_pending.json');
    fs.writeFileSync(pending, JSON.stringify(saved));
    fs.writeFileSync(path.join(temporary, 'generated/song-catalog.json'), JSON.stringify({...saved['generated/song-catalog.json'],build_id:'interrupted'}));
    const recovered = await new CatalogStore(temporary).get();
    assert.strictEqual(recovered.manifest.build_id, saved['generated/catalog-manifest.json'].build_id, 'cold readers recover a complete generation after interrupted publication');
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }

  console.log('catalog store ok:', snapshot.eventRows.length, 'events,', snapshot.songRows.length, 'songs,', snapshot.albumRows.length, 'albums');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
