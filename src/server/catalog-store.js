'use strict';

const fs = require('fs');
const path = require('path');
const routes = require('../shared/route-utils.js');
const catalogModel = require('../shared/catalog-model.js');
const crypto = require('crypto');
const businessDate = require('../shared/business-date.js');
const searchText = require('../shared/search-text.js');
const { createClassification, albumWork } = require('../shared/music-classification.js');
const { projectEvents } = require('../shared/event-presentation.js');
const { neteaseTrackId } = require('./netease-audio.js');
const { remoteImage } = require('../shared/media-url.js');

const CATALOG_RESPONSE_SCHEMA = 16;

const CATALOG_FILES = [
  'generated/catalog-manifest.json',
  'generated/events-catalog.json',
  'generated/song-catalog.json',
  'generated/creator-catalog.json',
  'generated/appearance-index.json',
  'generated/voice-actor-profiles.json',
  'sources/music/albums.json'
];
const MUSIC_SOURCE_FILES = [
  'sources/music/creators.json',
  'sources/music/lyrics.json',
  'sources/music/lyric-timings.json'
];
const CHARACTER_INDEX_FILE = 'sources/characters/character-index-data.js';
const EVENT_IMAGE_MAP = 'auto_update/event-images.json';
const VENUE_PROFILE_FILE = 'sources/events/venue-profiles.json';
const VENUE_LOCALIZATION_FILE = 'sources/events/venue-localizations.json';
const SQLITE_FILE = '.catalog.sqlite3';
const SQLITE_CATALOG_FILES = new Set([
  'generated/catalog-manifest.json', 'generated/events-catalog.json', 'generated/song-catalog.json',
  'generated/creator-catalog.json', 'generated/appearance-index.json', 'generated/voice-actor-profiles.json',
]);
const EVENT_KIND_COVERS = {
  concert: '/media/events/covers/concert.svg',
  official_program: '/media/events/covers/official-program.svg',
  onsite: '/media/events/covers/onsite.svg'
};

function normalize(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/[\s　]+/g, ' ').trim();
}

function musicSearchText(value) {
  return normalize(value).replace(/[‘’]/g, "'").replace(/[‐‑‒–—−－]/g, '-').replace(/・/g, '·');
}

function songIdentityKey(value) {
  return normalize(value)
    .replace(/[\ufe0e\ufe0f]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/[‐‑‒–—−－]/g, '-')
    .replace(/・/g, '·')
    .replace(/ /g, '');
}

function pageNumber(value, fallback) {
  const number = parseInt(value, 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function albumSlug(name) {
  const value = String(name || '');
  const latin = value
    .replace(/[‘’`'"「」『』\[\]（）()]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => {
      const matches = part.match(/[A-Za-z0-9]+/g);
      return matches ? matches.join('') : '';
    })
    .filter(Boolean)
    .join('_')
    .toUpperCase();
  if (latin) return latin;
  return value
    .replace(/[‘’`'"「」『』\[\]（）()]/g, ' ')
    .replace(/[\/\\&+=?#%<>]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_');
}

function stableAlbumId(album) {
  if (album && String(album.id || '').trim()) return String(album.id).trim();
  const catalog = String((album && album.catalog) || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (catalog) return 'album-' + catalog;
  return 'album-' + crypto.createHash('sha1').update(normalize(album && album.name).replace(/ /g, '')).digest('hex').slice(0, 12);
}

function albumType(value) {
  const type = String(value || '').trim();
  if (['数字单曲', 'デジタルシングル', 'Digital Single'].includes(type)) return '单曲';
  return ['专辑', '单曲', '原声带', '精选辑'].includes(type) ? type : '其他';
}

function releaseYear(value) {
  const year = String(value || '').slice(0, 4);
  return /^\d{4}$/.test(year) ? year : 'unknown';
}

function firstPlayableRelease(song, versionId) {
  const row = catalogModel.playableRecording(song, versionId);
  if (row) {
    const {version, release} = row;
    return {
      version_id: version.id,
      version_title: version.title,
      version_label: version.version_label || '',
      track_number: release.track_number,
      disc_number: release.disc_number,
      duration_ms: release.duration_ms,
      vocalists: (release.vocalists || []).map(person => ({
        character_id: person.character_id, voice_actor_id: person.voice_actor_id,
        character_name: person.character?.zh || person.character?.name,
        voice_actor_name: person.voice_actor_name, voice_actor_name_ja: person.voice_actor_name_ja
      })),
      audio_url: release.audio_url,
      artist: release.artist || '',
      cover: release.cover || song.cover || '',
      album_id: release.album_id || '',
      album_name: release.album_name || '',
      voice_actor_ids: [...new Set((release.vocalists || []).map((vocalist) => vocalist.voice_actor_id).filter(Boolean))]
    };
  }
  return null;
}

function eventSongCount(event) {
  return catalogModel.eventSongCount(event);
}

function eventSearchText(event, actors = new Map()) {
  const cast = (event.cast || []).map((person) => [
    ...Object.values(actors.get(person.voice_actor_id)?.identity || {}).flat(),
    person.name,
    person.voice_actor_name,
    person.character_name,
    person.role
  ].filter(Boolean).join(' '));
  const sessions = (event.sessions || []).flatMap((session) => {
    const songs = (session.performances?.length ? session.performances : session.songs || []).map((row) => typeof row === 'string' ? row : [row.song, row.title, row.source].filter(Boolean).join(' '));
    return [session.label, session.venue].concat(songs);
  });
  return normalize([
    event.title,
    event.title_zh,
    event.title_ja,
    event.date,
    event.venue,
    event.summary,
    event.summary_zh,
    event.summary_ja,
    ...(event.character_ids || []),
    ...cast,
    ...sessions
  ].filter(Boolean).join(' '));
}

function nextUpcomingEvent(events, today) {
  return events.filter(event => event.schedule_status !== 'cancelled').flatMap(event => {
    const sessions = event.sessions?.length ? event.sessions : [event];
    return sessions.filter(session => session.schedule_status !== 'cancelled'
      && businessDate.eventDate(session.end_date || session.date || event.end_date || event.date) >= today)
      .map(session => ({ ...event, date: session.date || event.date,
        end_date: session.end_date || session.date || event.end_date || event.date,
        venue: session.venue || event.venue, session_id: session === event ? '' : session.id }));
  }).sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] || null;
}

function venueMetaFromEvent(event) {
  return {
    name: String(event.venue || ''),
    name_zh: String(event.venue_zh || ''),
    name_ja: String(event.venue_ja || ''),
    name_raw: String(event.venue_raw || ''),
    aliases: Array.isArray(event.venue_aliases) ? event.venue_aliases : [],
    city: String(event.venue_city || ''),
    country: String(event.venue_country || ''),
    sources: Array.isArray(event.venue_sources) ? event.venue_sources : []
  };
}

function venuesFromRows(eventRows, rawEvents, profiles, localizations) {
  const map = new Map();
  eventRows.forEach(({ data: event, summary }) => {
    const sessions = event.sessions || [];
    const byVenue = new Map();
    for (const session of sessions.length ? sessions : [null]) {
      const id = session?.venue_id ?? ((!session?.venue || session.venue === event.venue) ? event.venue_id : '');
      if (!id) continue;
      if (!byVenue.has(id)) byVenue.set(id, []);
      byVenue.get(id).push(session);
    }
    for (const [id, matches] of byVenue) {
      const [first] = matches;
      const source = rawEvents.get(first?.source_event_id) || event;
      const meta = venueMetaFromEvent(source.venue_id === id ? source : { venue: first?.venue });
      const date = matches.reduce((latest, session) => {
        const value = session?.end_date || session?.date || event.end_date || event.date || '';
        return value > latest ? value : latest;
      }, '');
      const entry = map.get(id) || { id, ...meta, event_count: 0, session_count: 0, last_date: '', events: [] };
      map.set(id, entry);
      entry.event_count += 1;
      entry.session_count += matches.filter(Boolean).length;
      const { search_text, ...item } = summary;
      entry.events.push({
        ...item,
        date: first?.date || item.date,
        end_date: date,
        session_id: first?.id || '',
        session_count: matches.filter(Boolean).length,
      });
      if (date > entry.last_date) {
        entry.last_date = date;
        Object.assign(entry, meta);
      }
    }
  });
  map.forEach((entry) => {
    const profile = profiles[entry.id];
    const copy = localizations[entry.id];
    if (profile || copy?.facts) entry.profile = { ...profile, ...copy?.facts };
    if (copy) {
      entry.display_name = copy.name_zh || '';
      entry.name_en = copy.name_en || '';
      entry.cover = copy.photo?.path || '';
      entry.localization = copy;
    }
  });
  return map;
}

function eventSummary(event, searchText, image) {
  return {
    id: event.id,
    ...(event.session_id ? { session_id: event.session_id } : {}),
    title: event.title,
    title_zh: event.title_zh || '',
    title_ja: event.title_ja || '',
    date: event.date,
    end_date: event.end_date,
    schedule_status: event.schedule_status,
    scheduled_month: event.scheduled_month,
    status_source_url: event.status_source_url,
    status_note: event.status_note,
    kind: event.kind,
    mode: event.mode,
    series_id: event.series_id,
    venue: event.venue,
    cast_count: (event.cast || []).length,
    cast_status: event.cast_status || '',
    character_count: (event.character_ids || []).length,
    session_count: Math.max(1, (event.sessions || []).length),
    song_count: eventSongCount(event),
    image: image || event.image,
    image_fallback: event.image_fallback,
    summary: event.summary,
    summary_zh: event.summary_zh || '',
    summary_ja: event.summary_ja || '',
    localization_state: event.localization_state || '',
    legacy_url: event.legacy_url,
    legacy_aliases: event.legacy_aliases || [],
    setlist_status: event.setlist_status,
    search_text: searchText || eventSearchText(event)
  };
}

function musicCreatorName(music, creatorId) {
  const creator = music && music.creatorsById && music.creatorsById.get(String(creatorId || ''));
  return creator ? creator.name : '';
}

function lyricDocument(music, reference) {
  const row = (music && music.lyrics && music.lyrics[String(reference || '')]) || null;
  if (!row) return null;
  const attachReadings = (document, lineIds = document.line_ids || []) => {
    const shared = music.readingTokens;
    if (document.reading_tokens_by_id || !shared) return document;
    const readings = {};
    for (const lineId of lineIds) {
      const source = document.reading_source_by_id?.[lineId];
      if ((!source || source === 'kuromoji') && shared[lineId]) readings[lineId] = shared[lineId];
    }
    return Object.assign({}, document, { reading_tokens_by_id: readings });
  };
  if (Array.isArray(row.lines)) return attachReadings(row);
  const document = music.lyricDocuments && music.lyricDocuments[String(row.document_id || '')];
  if (!document) return null;
  const byId = new Map((document.lines || []).map((line) => [String(line.id || ''), String(line.text || '')]));
  const sourceLineIds = (row.line_ids && row.line_ids.length) ? row.line_ids : (row.uses_all_lines ? (document.lines || []).map((line) => line.id) : []);
  const lineIds = sourceLineIds.map(String).filter((lineId) => byId.has(lineId));
  return attachReadings(Object.assign({}, row, {
    language: row.language || document.language || '',
    document_id: row.document_id || '',
    line_ids: lineIds,
    lines: lineIds.map((lineId) => byId.get(lineId))
  }));
}

// Keep the displayed line identical before, during and after word highlighting.
// Timing providers often omit spaces and punctuation or use full-width forms.
function alignWordText(text, words) {
  if (!text || !Array.isArray(words) || !words.length) return [];
  if (words.map(word => word.text).join('') === text) return words;
  const key = value => value.normalize('NFKC').toLowerCase().replace(/[\s\p{Punctuation}]/gu, '');
  const aligned = [];
  let offset = 0;
  for (const word of words) {
    const expected = key(word.text || '');
    if (!expected) continue;
    const start = offset;
    let actual = '';
    while (offset < text.length && actual.length < expected.length) {
      const char = String.fromCodePoint(text.codePointAt(offset));
      actual += key(char);
      offset += char.length;
    }
    if (actual !== expected) return [];
    aligned.push({ ...word, text: text.slice(start, offset) });
  }
  if (!aligned.length || key(text.slice(offset))) return [];
  aligned.at(-1).text += text.slice(offset);
  return aligned;
}

function timingDocument(music, reference, positionsOnly = false) {
  const row = (music && music.timings && music.timings[String(reference || '')]) || null;
  if (!row || row.timing_quality === 'out_of_range' || (row.recording_id && row.recording_id !== reference)) return null;
  if (positionsOnly) return row;
  const document = music.lyricDocuments && music.lyricDocuments[String(row.lyric_document_id || '')];
  const byId = new Map(((document && document.lines) || []).map((line) => [String(line.id || ''), String(line.text || '')]));
  return Object.assign({}, row, {
    lines: (row.lines || []).map(line => {
      const text = byId.get(String(line.line_id || '')) || line.source_text || line.text || '';
      return line.words?.length ? { ...line, text, words: alignWordText(text, line.words) } : { ...line, text };
    })
  });
}

function hydrateSong(song, music, recording) {
  return Object.assign({}, song, {
    detail_complete: !recording,
    versions: (song.versions || []).map((version) => {
      // Keep the version picker usable without expanding every transcript.
      if (recording && version.id !== recording) {
        const { id, title, version_label, instrumental, releases } = version;
        return { id, title, version_label, instrumental, releases };
      }
      const lyric = version.has_lyrics ? lyricDocument(music, version.lyrics_ref) : null;
      const timing = lyric ? timingDocument(music, version.lyrics_ref) : null;
      return Object.assign({}, version, {
        credits: (version.credits || []).map((credit) => Object.assign({}, credit, {
          name: musicCreatorName(music, credit.creator_id) || credit.name || credit.creator_id || ''
        })),
        lyrics: lyric ? Object.assign({}, lyric, {
          timings: timing && Array.isArray(timing.lines) ? timing.lines : []
        }) : null
      });
    })
  });
}

function lyricFields(lyric, i) {
  const id = lyric.line_ids[i];
  const tokens = lyric.reading_tokens_by_id?.[id] || [];
  const tokenRomaji = tokens.map((token) => token.romaji || '').filter(Boolean);
  const spaced = tokenRomaji.join(' ');
  return [lyric.lines[i], lyric.translation_by_id?.[id] || lyric.translation_lines?.[i],
    lyric.kana_by_id?.[id], spaced,
    spaced.replaceAll(' ', '') !== lyric.romaji_by_id?.[id] && lyric.romaji_by_id?.[id]].filter(Boolean);
}

// Return bounded excerpts only for the visible results. Never fall back to the
// default recording when the hit belongs to a cut or a different vocalist.
function lyricMatches(song, music, query) {
  const hits = [];
  const recordings = {};
  const keys = searchText.variants(query).filter(Boolean);
  for (const version of song.versions || []) {
    if (!version.has_lyrics || version.instrumental) continue;
    const lyric = lyricDocument(music, version.lyrics_ref);
    if (!lyric) continue;
    let timing;
    for (let i = 0; i < lyric.line_ids.length; i++) {
      const text = lyricFields(lyric, i).find(value => {
        const index = lyricIndex(value);
        return keys.some(key => index.includes(key));
      });
      if (!text) continue;
      const id = lyric.line_ids[i];
      timing ||= new Map((timingDocument(music, version.lyrics_ref, true)?.lines || []).filter(row => row.line_id && Number.isFinite(row.start_ms) && row.start_ms>=0)
        .map(row => [row.line_id, row.start_ms]));
      if (!Object.hasOwn(recordings, version.id)) recordings[version.id] = firstPlayableRelease(song, version.id);
      hits.push({
        version_id: version.id, label: version.version_label || version.title || '原始版本',
        line_id: id, line: i + 1, text, original: lyric.lines[i],
        start_ms: timing.get(id) ?? null
      });
      if (hits.length >= 24) break;
    }
    if (hits.length >= 24) break;
  }
  return hits.length ? {lyric_matches:hits, lyric_recordings:recordings} : null;
}

// Readings are already part of each document. Expanding a whole song as one
// person's name duplicates several megabytes of romanization and pinyin.
function lyricIndex(value) {
  const text = searchText.normalize(value);
  return text + '\n' + text.replace(/[\s·'\-]/g, '');
}

function songLyricIndex(song, music) {
  if (!song.has_lyrics) return '';
  return (song.versions || []).map(version => {
    if (!version.has_lyrics || version.instrumental) return '';
    const lyric = lyricDocument(music, version.lyrics_ref);
    return lyric ? lyricIndex(lyric.line_ids.flatMap((_, i) => lyricFields(lyric, i)).join('\n')) : '';
  }).join('\n');
}

function songSummarySearchText(song, music) {
  const releases = (song.versions || []).flatMap((version) => (version.releases || []).map((release) => [
    release.album_name,
    release.catalog,
    release.artist
  ].filter(Boolean).join(' ')));
  const creators = (song.versions || []).flatMap((version) => (version.credits || []).map((credit) => musicCreatorName(music, credit.creator_id) || credit.name));
  return musicSearchText([
    song.title,
    ...(song.aliases || []),
    ...(song.artists || []),
    ...releases,
    ...creators
  ].join(' '));
}

function songSummary(song, music) {
  return {
    id: song.id,
    ambiguous_aliases: song.ambiguous_aliases || [],
    title: song.title,
    aliases: song.aliases || [],
    artists: song.artists || [],
    character_ids: song.character_ids || [],
    voice_actor_ids: song.voice_actor_ids || [],
    cover: song.cover,
    release_date: song.release_date,
    version_count: song.version_count || 0,
    release_count: song.release_count || 0,
    performance_count: song.performance_count || 0,
    creator_ids: song.creator_ids || [],
    has_lyrics: !!song.has_lyrics,
    playable: firstPlayableRelease(song),
    // Full lyrics remain in the server-only row index.  List responses carry a
    // compact search string; lyric searches use the q-filtered API response.
    search_text: songSummarySearchText(song, music)
  };
}

function creatorSearchText(creator) {
  return musicSearchText([
    creator.name,
    ...(creator.aliases || []),
    ...(creator.affiliations || []),
    ...(creator.roles || []).map((role) => role.label),
    ...(creator.works || []).map((work) => work.title)
  ].join(' '));
}

function creatorSummary(creator, searchText) {
  return {
    id: creator.id,
    name: creator.name,
    aliases: creator.aliases || [],
    type: creator.type || 'person',
    image: creator.image || '',
    affiliations: creator.affiliations || [],
    roles: creator.roles || [],
    work_count: creator.work_count || 0,
    version_count: creator.version_count || 0,
    search_text: searchText || creatorSearchText(creator)
  };
}

function songForAppearance(song, type, id) {
  const versions = (song.versions || []).map((version) => {
    const releases = (version.releases || []).map((release) => {
      const participates = (release.vocalists || []).some((vocalist) => type === 'character'
        ? vocalist.character_id === id
        : vocalist.voice_actor_id === id);
      if (!participates) return null;
      return Object.assign({}, release, { vocalists: (release.vocalists || []).slice() });
    }).filter(Boolean);
    if (!releases.length) return null;
    return {
      id: version.id,
      title: version.title,
      version_label: version.version_label,
      releases,
      release_count: releases.length,
      performance_count: 0,
      performances: []
    };
  }).filter(Boolean);
  return Object.assign(songSummary(song), { versions });
}

function albumSummary(album) {
  const tracks = (album.songs || []).map((song) => [song.name, song.artist].filter(Boolean).join(' '));
  return {
    id: stableAlbumId(album),
    name: album.name_zh || album.name,
    name_ja: album.name_zh ? album.name : undefined,
    count: album.count,
    cover: album.cover,
    cover_previews: album.cover_previews,
    cover_tint: album.cover_tint,
    release: album.release,
    company: album.company,
    catalog: album.catalog,
    type: album.type,
    neteaseAlbumId: album.neteaseAlbumId,
    work: albumWork(album),
    search_text: musicSearchText([album.name, album.name_zh, ...(album.aliases || []), album.catalog, ...tracks].join(' '))
  };
}

function editedRows(rows, edit, build) {
  if (!edit) return rows;
  return rows.map(row => {
    const updated = edit(row.data, row.summary.id);
    return updated === row.data ? row : build(updated);
  });
}

class CatalogStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.calendar = require('./catalog-projection.js').projection(path.join(dataDir, 'generated/events-catalog.json'), 'home-calendar-v1', catalog => {
      const events = projectEvents(catalog.events || [], catalog.event_groups || []).events;
      return { build_id: catalog.build_id, count: events.length, schedule: events.flatMap(event => {
        if (event.schedule_status === 'cancelled') return [];
        const sessions = event.sessions?.length ? event.sessions : [event];
        return sessions.filter(s => s.schedule_status !== 'cancelled').map(s => eventSummary({ ...event,
          date: s.date || event.date, end_date: s.end_date || s.date || event.end_date || event.date,
          venue: s.venue || event.venue, session_id: s === event ? '' : s.id }));
      }).sort((a, b) => String(a.date).localeCompare(String(b.date))) };
    });
    this.snapshot = null;
    this.signature = '';
    this.loading = null;
    this.storageSource = 'json';
  }

  async fileSignature() {
    if (this.signatureCheckedAt && Date.now() - this.signatureCheckedAt < 100) return this.checkedSignature;
    const required = CATALOG_FILES.concat(MUSIC_SOURCE_FILES, CHARACTER_INDEX_FILE);
    const optional = ['auto_update/catalog_pending.json', '.catalog-pending.json', SQLITE_FILE, EVENT_IMAGE_MAP, VENUE_PROFILE_FILE, VENUE_LOCALIZATION_FILE, 'generated/anime-catalog.json', 'generated/anime-relation-index.json'];
    const [stats, [pending, pendingJson, sqlite, eventImages, venueProfiles, venueLocalizations, anime, animeIndex]] = await Promise.all([
      Promise.all(required.map(name => fs.promises.stat(path.join(this.dataDir, name)).catch(error => {
        if (error.code === 'ENOENT' && SQLITE_CATALOG_FILES.has(name)) return { size: -1, mtimeMs: 0 };
        throw error;
      }))),
      Promise.all(optional.map(name => fs.promises.stat(path.join(this.dataDir, name)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      })))
    ]);
    this.checkedSignature = stats.map((stat) => stat.size + ':' + stat.mtimeMs).join('|') + ':' + (pending ? pending.mtimeMs + ':' + pending.size : 'published') + ':' + (pendingJson ? pendingJson.mtimeMs + ':' + pendingJson.size : 'no-catalog-pending') + ':' + (sqlite ? sqlite.mtimeMs + ':' + sqlite.size : 'no-sqlite') + ':' + (eventImages ? eventImages.mtimeMs + ':' + eventImages.size : 'no-event-images');
    this.checkedSignature += ':' + (venueProfiles ? venueProfiles.mtimeMs + ':' + venueProfiles.size : 'no-venue-profiles');
    this.checkedSignature += ':' + (venueLocalizations ? venueLocalizations.mtimeMs + ':' + venueLocalizations.size : 'no-venue-localizations');
    this.checkedSignature += ':' + (animeIndex ? animeIndex.mtimeMs + ':' + animeIndex.size : 'no-anime-index');
    this.checkedSignature += ':' + (anime ? anime.mtimeMs + ':' + anime.size : 'no-anime');
    this.signatureCheckedAt = Date.now();
    return this.checkedSignature;
  }

  pendingFile() {
    const autoUpdate = path.join(this.dataDir, 'auto_update');
    try {
      if (fs.lstatSync(autoUpdate).isSymbolicLink()) return path.join(this.dataDir, '.catalog-pending.json');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return path.join(autoUpdate, 'catalog_pending.json');
  }

  async readTexts(names) {
    const pendingFile = this.pendingFile();
    const sqliteTexts = await this.readSqliteTexts(names, pendingFile);
    if (sqliteTexts) {
      this.storageSource = 'sqlite';
      return sqliteTexts;
    }
    this.storageSource = 'json';
    for (let attempt = 0; attempt < 3; attempt++) {
      const readPending = () => fs.promises.readFile(pendingFile, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
      const before = await readPending();
      const saved = before ? JSON.parse(before) : {};
      const texts = await Promise.all(names.map(name => Object.hasOwn(saved, name)
        ? JSON.stringify(saved[name]) : fs.promises.readFile(path.join(this.dataDir, name), 'utf8')));
      if (before === await readPending()) return texts;
    }
    throw new Error('Catalog publication changed during reading');
  }

  async readSqliteTexts(names, pendingFile) {
    const file = path.join(this.dataDir, SQLITE_FILE);
    if (!fs.existsSync(file) || fs.existsSync(pendingFile)) return null;
    let db;
    try {
      const { DatabaseSync } = require('node:sqlite');
      db = new DatabaseSync(file, { readOnly: true, timeout: 200 });
      // A single SELECT reads all six exports from the same committed WAL revision.
      const query = db.prepare('SELECT name, content, build_id, mtime_ns, size FROM catalog_files');
      query.setReadBigInts(true);
      const rows = query.all();
      const byName = new Map(rows.map(row => [row.name, row.content]));
      if (rows.length !== SQLITE_CATALOG_FILES.size || ![...SQLITE_CATALOG_FILES].every(name => byName.has(name))) return null;
      const manifest = JSON.parse(byName.get('generated/catalog-manifest.json'));
      for (const row of rows) {
        const stat = fs.statSync(path.join(this.dataDir, row.name), { bigint: true, throwIfNoEntry: false });
        if (row.build_id !== manifest.build_id || (stat && (row.size !== stat.size || row.mtime_ns !== stat.mtimeNs))) return null;
      }
      const texts = await Promise.all(names.map(name =>
        byName.get(name) ?? fs.promises.readFile(path.join(this.dataDir, name), 'utf8')));
      return fs.existsSync(pendingFile) ? null : texts;
    } catch {
      return null;
    } finally {
      db?.close();
    }
  }

  async get() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        const signature = await this.fileSignature();
        if (this.snapshot && (signature === this.signature || fs.existsSync(this.pendingFile()))) return this.snapshot;
        return await this.load(signature);
      } catch (error) {
        // All readers keep the last complete revision during a refresh.
        if (this.lastError !== error.message) console.error('[catalog:reload]', error.message);
        this.lastError = error.message;
        if (this.snapshot) return this.snapshot;
        throw error;
      }
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  async load(signature) {
    const texts = await this.readTexts(CATALOG_FILES.concat(MUSIC_SOURCE_FILES, CHARACTER_INDEX_FILE));
    const manifest = JSON.parse(texts[0]);
    const eventsDoc = JSON.parse(texts[1]);
    const songsDoc = JSON.parse(texts[2]);
    const creatorsDoc = JSON.parse(texts[3]);
    const appearancesDoc = JSON.parse(texts[4]);
    const voicesDoc = JSON.parse(texts[5]);
    const albums = JSON.parse(texts[6]);
    const musicCreatorsDoc = JSON.parse(texts[7]);
    const readOptional = file => fs.promises.readFile(path.join(this.dataDir, file), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '{}';
      throw error;
    });
    let animeText = await readOptional('generated/anime-relation-index.json');
    let classification = JSON.parse(animeText).music_classification;
    if (!classification) {
      animeText = await readOptional('generated/anime-catalog.json');
      classification = JSON.parse(animeText);
    }
    const sourceHash = crypto.createHash('sha1');
    texts.forEach((value, index) => {
      if (index) sourceHash.update('\u0000');
      sourceHash.update(value);
    });
    let lyricsText = texts[8], timingsText = texts[9], lyricsDoc, timingsDoc;
    function lyrics() {
      if (!lyricsDoc) { lyricsDoc = JSON.parse(lyricsText); lyricsText = null; }
      return lyricsDoc;
    }
    const [venueProfileText, venueLocalizationText] = await Promise.all([
      readOptional(VENUE_PROFILE_FILE), readOptional(VENUE_LOCALIZATION_FILE)
    ]);
    const classifyAlbum = createClassification(classification, songsDoc.songs || []);
    const music = {
      creatorsById: new Map((musicCreatorsDoc.creators || []).map((creator) => [String(creator.id), creator])),
      get lyrics() { return lyrics().versions || {}; },
      get lyricDocuments() { return lyrics().documents || {}; },
      get readingTokens() { return lyrics().reading_tokens_by_id || {}; },
      get timings() {
        if (!timingsDoc) { timingsDoc = JSON.parse(timingsText); timingsText = null; }
        return timingsDoc.versions || {};
      }
    };
    const buildIds = new Set([
      eventsDoc.build_id,
      songsDoc.build_id,
      creatorsDoc.build_id,
      appearancesDoc.build_id,
      voicesDoc.build_id
    ]);
    if (buildIds.size !== 1 || !buildIds.has(manifest.build_id)) {
      throw new Error('catalog revision mismatch');
    }
    let sourceRevision = sourceHash.update(animeText).update(venueProfileText).update(venueLocalizationText)
      .digest('hex')
      .slice(0, 12);

    const seriesById = new Map((eventsDoc.series || []).map((series) => [series.id, series]));
    let eventImages = {};
    try {
      const document = JSON.parse(await fs.promises.readFile(path.join(this.dataDir, EVENT_IMAGE_MAP), 'utf8'));
      const siteRoot = path.resolve(this.dataDir, '..');
      const localAsset = (value) => {
        if (typeof value !== 'string' || !value.startsWith('/')) return '';
        const target = path.resolve(siteRoot, `.${value}`);
        if (target !== siteRoot && !target.startsWith(siteRoot + path.sep)) return '';
        return fs.existsSync(target) ? value : '';
      };
      const imageSources = new Map([...(eventsDoc.events || []), ...(eventsDoc.event_groups || [])].map(row => [String(row.id), row]));
      eventImages = Object.fromEntries(Object.entries(document.items || {}).flatMap(([id, item]) => {
        const source = imageSources.get(id);
        if (source && item?.source_image && item.source_image !== source.image) return [];
        const mapped = item && typeof item === 'object' ? {
          ...item,
          image_url: localAsset(item.image_url),
          hero_image_url: localAsset(item.hero_image_url),
          original_url: localAsset(item.original_url)
        } : null;
        return mapped && mapped.image_url && mapped.hero_image_url && mapped.original_url ? [[id, mapped]] : [];
      }));
    } catch (error) { if (error.code !== 'ENOENT') console.warn('[catalog:event-images]', error.message); }
    sourceRevision = crypto.createHash('sha1')
      .update(sourceRevision + '\u0000' + JSON.stringify(eventImages))
      .digest('hex')
      .slice(0, 12);
    const fallbackImage = (event) => {
      if (String(event.image || '').startsWith('/')) return event.image;
      const series = seriesById.get(event.series_id) || {};
      if (String(series.cover || '').startsWith('/')) return series.cover;
      return EVENT_KIND_COVERS[event.kind] || '/media/events/covers/onsite.svg';
    };
    const sourceEvents = (Array.isArray(eventsDoc.events) ? eventsDoc.events : []).map((event) => {
      const mapped = eventImages[String(event.id || '')] || {};
      const original = mapped.source_image || event.source_image || (String(event.image || '').startsWith('https://') ? event.image : '');
      const fallback = fallbackImage(event);
      const scheduledCover = !String(event.image || '').startsWith('/') && remoteImage(original);
      // The scheduled image sync validates remote video and event artwork before publication.
      const syncOnly = ['eventernote.s3.amazonaws.com', 'i.ytimg.com'].includes(scheduledCover?.hostname);
      const jacket = scheduledCover?.hostname === 'umamusume.lantis.jp' &&
        scheduledCover.pathname.match(/\/discography\/(LACA-\d+)_JK\.(?:jpeg|jpg|png)$/i);
      const album = jacket && Array.isArray(albums) && albums.find(row => row.catalog === jacket[1]);
      const preview = album?.cover_previews?.['320'] || album?.cover;
      const image = mapped.image_url || preview || (!syncOnly && scheduledCover?.href) || fallback;
      return { ...event, image, image_preview: image, image_original: mapped.original_url || original,
        image_fallback: fallback, source_image: original };
    });
    const groups = (eventsDoc.event_groups || []).map(group => {
      const mapped = eventImages[String(group.id)] || {};
      const source = remoteImage(group.image);
      const image = mapped.image_url || (['eventernote.s3.amazonaws.com', 'i.ytimg.com'].includes(source?.hostname)
        ? fallbackImage(group) : group.image);
      return { ...group, image, image_preview: image,
        image_original: mapped.original_url || group.image_original || group.image };
    });
    const presentation = projectEvents(sourceEvents, groups);
    const events = presentation.events;
    const songs = Array.isArray(songsDoc.songs) ? songsDoc.songs : [];
    const creators = Array.isArray(creatorsDoc.creators) ? creatorsDoc.creators : [];
    const voiceActors = Array.isArray(voicesDoc.voice_actors) ? voicesDoc.voice_actors : [];
    const actorsById = new Map(voiceActors.map(actor => [actor.id, actor]));
    const albumRows = Array.isArray(albums) ? albums.map(album => ({...album, type: albumType(album.type)})) : [];
    const audioTracks = new Map(albumRows.flatMap(album => (album.songs || []).flatMap(track => {
      const id = neteaseTrackId(track.url);
      return id ? [[id, { url: track.url, duration: Number(track.duration_ms) || 0 }]] : [];
    })));
    for (const song of songs) {
      for (const version of song.versions || []) {
        for (const release of version.releases || []) {
          const duration = audioTracks.get(neteaseTrackId(release.audio_url))?.duration;
          if (duration) release.duration_ms = duration;
          for (const person of release.vocalists || []) {
            const ja = actorsById.get(person.voice_actor_id)?.identity?.ja;
            if (ja && ja !== person.voice_actor_name) person.voice_actor_name_ja = ja;
          }
        }
      }
    }
    const characters = JSON.parse(texts[10].replace(/^window\.CHAR_INDEX\s*=\s*/, '').replace(/;\s*$/, ''));
    const charactersById = new Map(characters.map((character) => [character.id, character]));
    const makeEventRow = event => {
      const series = seriesById.get(event.series_id) || {};
      const names = (event.character_ids || []).map((id) => {
        const character = charactersById.get(id) || {};
        return [character.zh, character.ja, character.en].filter(Boolean).join(' ');
      });
      const search = searchText.fields([event.title, event.title_ja, event.title_aliases, event.venue, event.venue_raw, event.venue_aliases, event.venue_city, event.summary, ['cancelled','partially_cancelled'].includes(event.schedule_status) ? '已取消' : '', event.status_note, eventSearchText(event, actorsById), series.name, series.name_ja, ...names, ...(event.character_ids || []).map(id => charactersById.get(id)), ...(event.cast || []).map(row => actorsById.get(row.voice_actor_id)?.identity), ...(event.sessions || []).flatMap(row => [row.label, row.summary, row.venue, presentation.rawById.get(row.source_event_id)?.title])]);
      return { data: event, summary: eventSummary(event, search), search };
    };
    const eventRows = events.map(makeEventRow);
    const makeSongRow = song => {
      const vocalists = (song.versions || []).flatMap(version =>
        (version.releases || []).flatMap(release => release.vocalists || []));
      const summary = songSummary({
        ...song,
        character_ids: song.released_character_ids || [...new Set(vocalists.map(row => row.character_id).filter(Boolean))],
        voice_actor_ids: song.released_voice_actor_ids || [...new Set(vocalists.map(row => row.voice_actor_id).filter(Boolean))]
      }, music);
      let search;
      summary.artist_names = summary.voice_actor_ids.map((id) => {
        const actor = actorsById.get(id);
        return actor && actor.identity && (actor.identity.zh || actor.identity.ja);
      }).filter(Boolean);
      return { data: song, summary, get search() {
        return (search ||= searchText.fields([
          summary.search_text, song.title, song.aliases, song.artists,
          (song.versions || []).map(version => [version.title,version.version_label]),
          ...summary.character_ids.map(id => charactersById.get(id)),
          ...summary.voice_actor_ids.map(id => actorsById.get(id)?.identity)
        ]) + '\n' + songLyricIndex(song, music));
      } };
    };
    const songRows = songs.map(makeSongRow);
    const creatorRows = creators.map((creator) => {
      const search = searchText.fields([creatorSearchText(creator), creator.name, creator.aliases]);
      return { data: creator, summary: creatorSummary(creator, search), search };
    });
    const makeAlbumRow = album => ({ data: album, summary: { ...albumSummary(album), ...classifyAlbum(album, stableAlbumId(album)) } });
    const albumRowsIndexed = albumRows.map(makeAlbumRow);
    let venueIndex;
    const snapshot = {
      buildId: manifest.build_id + '-api' + CATALOG_RESPONSE_SCHEMA + '-' + sourceRevision,
      manifest,
      eventsDoc,
      eventImages,
      songsDoc,
      creatorsDoc,
      appearancesDoc,
      voicesDoc,
      albums: albumRows,
      audioTracks,
      charactersById,
      eventRows, makeEventRow, makeSongRow, makeAlbumRow,
      get venueIndex() {
        return (venueIndex ||= venuesFromRows(eventRows, presentation.rawById,
          JSON.parse(venueProfileText).profiles || {}, JSON.parse(venueLocalizationText).records || {}));
      },
      songRows,
      creatorRows,
      music,
      storage_source: this.storageSource,
      albumRows: albumRowsIndexed,
      eventsById: new Map([...presentation.byId, ...sourceEvents.flatMap(event => [...(event.id_aliases || []), ...Object.keys(event.event_session_aliases || {})].map(id => [String(id), event]))]),
      parentForChild: presentation.parentForChild,
      songsById: new Map(songs.map((song) => [String(song.id), song])),
      creatorsById: new Map(creators.map((creator) => [String(creator.id), creator])),
      songAliases: new Map(),
      albumsById: new Map(),
      albumsByName: new Map(),
      albumTracks: new Map()
    };
    songRows.forEach((row) => {
      for (const version of row.data.versions || []) {
        for (const release of version.releases || []) {
          const key = release.album_id + ':' + Number(release.track_number);
          if (!snapshot.albumTracks.has(key)) snapshot.albumTracks.set(key, row.data);
        }
      }
      [row.data.id, ...(row.data.legacy_ids || []), row.data.title, ...(row.data.aliases || [])].forEach((key) => {
        const normalized = songIdentityKey(key);
        if (!normalized) return;
        const previous = snapshot.songAliases.get(normalized);
        if (!snapshot.songAliases.has(normalized) || (previous && previous.id === row.data.id)) snapshot.songAliases.set(normalized, row.data);
        else snapshot.songAliases.set(normalized, null);
      });
    });
    albumRowsIndexed.forEach((row) => {
      snapshot.albumsById.set(row.summary.id, row.data);
      snapshot.albumsByName.set(String(row.data.name), row.data);
    });
    songRows.forEach(row => {
      const ambiguous = [row.data.title, ...(row.data.aliases || [])].map(songIdentityKey).filter(key => snapshot.songAliases.has(key) && !snapshot.songAliases.get(key));
      row.data.ambiguous_aliases = ambiguous;
      row.summary.ambiguous_aliases = ambiguous;
    });
    this.snapshot = snapshot;
    this.lastError = null;
    this.signature = signature;
    return snapshot;
  }

  async home() {
    if (this.homeLoading) return this.homeLoading;
    this.homeLoading = this.loadHome();
    try { return await this.homeLoading; }
    finally { this.homeLoading = null; }
  }

  async loadHome() {
    const files = ['generated/catalog-manifest.json', 'generated/events-catalog.json'];
    const pendingFile = this.pendingFile();
    if (fs.existsSync(pendingFile)) return this.homeSnapshot?.value || this.homeFromCatalog();
    let stats;
    try {
      stats = await Promise.all(files.map(name => fs.promises.stat(path.join(this.dataDir, name))));
    } catch (error) {
      return this.homeSnapshot?.value || this.homeFromCatalog();
    }
    const signature = stats.map(stat => stat.size + ':' + stat.mtimeMs).join('|') + businessDate.today();
    if (this.homeSnapshot?.signature === signature) return this.homeSnapshot.value;
    let manifest, catalog;
    try {
      [manifest, catalog] = await Promise.all([
        fs.promises.readFile(path.join(this.dataDir, files[0]), 'utf8').then(JSON.parse), this.calendar(stats[1]),
      ]);
    } catch (error) {
      return this.homeSnapshot?.value || this.homeFromCatalog();
    }
    if (fs.existsSync(pendingFile)) return this.homeSnapshot?.value || this.homeFromCatalog();
    if (manifest.home_stats && manifest.build_id === catalog.build_id) {
      const today = businessDate.today();
      const next = catalog.schedule.find(event => businessDate.eventDate(event.end_date || event.date) >= today);
      const payload = { stats: { ...manifest.home_stats, events: catalog.count }, nextEvent: next || null };
      const revision = crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex').slice(0, 12);
      const value = { build_id: manifest.build_id + '-home1-' + revision, ...payload };
      this.homeSnapshot = { signature, value };
      return value;
    }
    return this.homeFromCatalog();
  }

  async homeFromCatalog() {
    const store = await this.get();
    const events = store.eventRows.map(row => row.data);
    const liveEvents = events.filter((event) => event.kind === 'concert' && event.schedule_status !== 'cancelled');
    const today = businessDate.today();
    const nextEvent = nextUpcomingEvent(events, today);
    return {
      build_id: store.buildId,
      business_date: today,
      stats: {
        songs: store.songsDoc.coverage.songs,
        albums: store.songsDoc.coverage.albums,
        live: liveEvents.reduce((total, event) => total + (event.sessions?.length
          ? event.sessions.filter(session => session.schedule_status !== 'cancelled').length : 1), 0),
        performances: liveEvents.length,
        characters: Object.keys(store.appearancesDoc.characters || {}).length,
        voiceActors: (store.voicesDoc.voice_actors || []).length,
        events: store.eventRows.length
      },
      nextEvent: nextEvent ? eventSummary(nextEvent) : null
    };
  }

  async editedNextEvent(edit) {
    const store = await this.get();
    const next = nextUpcomingEvent(store.eventRows.map(row => edit(row.data)), businessDate.today());
    return next && eventSummary(next);
  }

  async events(params, edit) {
    const store = await this.get();
    const eventRows = editedRows(store.eventRows, edit, store.makeEventRow);
    params = new URL('http://catalog.invalid' + routes.resolve('/zh-Hans/events?' + params, {
      eventSeries: (store.eventsDoc.series || []).map(row => row.id),
    })).searchParams;
    const query = normalize(params.get('q'));
    const time = params.get('time') || 'all';
    let kind = params.get('kind') || 'all';
    const mode = params.get('mode') || 'all';
    const year = params.get('year') || 'all';
    const series = params.get('series') || 'all';
    const selectedSeries = (store.eventsDoc.series || []).find(row => row.id === series);
    if (selectedSeries) kind = selectedSeries.kind;
    const today = businessDate.today();
    let rows = eventRows.filter((row) => {
      const event = row.data;
      const eventTime = businessDate.eventDate(event.end_date || event.date);
      if (query && !searchText.matchesIndex(row.search, query)) return false;
      if (kind !== 'all' && event.kind !== kind) return false;
      if (mode !== 'all' && event.mode !== mode) return false;
      if (year !== 'all' && ![event.date, ...(event.sessions || []).map(session => session.date)].some(date => releaseYear(date) === year)) return false;
      if (series !== 'all' && (event.series_id || 'unclassified') !== series) return false;
      if (time === 'upcoming' && (event.schedule_status === 'cancelled' || !eventTime || eventTime < today)) return false;
      if (time === 'cancelled' && !['cancelled', 'partially_cancelled'].includes(event.schedule_status)) return false;
      if (time === 'past' && (!eventTime || eventTime >= today)) return false;
      if (time === 'announced' && eventTime) return false;
      return true;
    });
    rows = rows.slice().sort((a, b) => (query ? searchText.rank([a.data.title,a.data.title_ja,a.data.title_aliases],query) - searchText.rank([b.data.title,b.data.title_ja,b.data.title_aliases],query) : 0) || String(b.data.sort_date || b.data.date || '').localeCompare(String(a.data.sort_date || a.data.date || '')) || String(a.data.title).localeCompare(String(b.data.title), 'ja'));
    const total = rows.length;
    const pageSize = Math.min(5000, pageNumber(params.get('page_size'), 20));
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageCount, pageNumber(params.get('page'), 1));
    return {
      build_id: store.buildId,
      business_date: today,
      series: (store.eventsDoc.series || [])
        .filter(series => eventRows.some(row => row.data.series_id === series.id))
        .map(series => ({...series, kinds: [series.kind]})),
      years: Array.from(new Set(eventRows.flatMap(row => [row.data.date, ...(row.data.sessions || []).map(session => session.date)]).filter(Boolean).map(releaseYear))).sort().reverse(),
      items: rows.slice((page - 1) * pageSize, page * pageSize).map((row) => {
        if (params.get('shape') !== 'list') return row.summary;
        const { search_text, summary, summary_ja, summary_zh, legacy_aliases, legacy_url, ...fields } = row.summary;
        return fields;
      }),
      total,
      page,
      page_size: pageSize
    };
  }

  async venue(id, snapshot) {
    const store = snapshot || await this.get();
    const venueId = String(id || '').trim();
    if (!venueId) return null;
    const entry = store.venueIndex.get(venueId);
    if (!entry) return null;
    const { events, ...venue } = entry;
    const sorted = events.slice().sort((a, b) => String(b.end_date || b.date || '').localeCompare(String(a.end_date || a.date || '')) || String(a.title).localeCompare(String(b.title), 'ja'));
    return { build_id: store.buildId, venue, events: sorted, total: sorted.length };
  }

  async venues(params, edit) {
    const store = await this.get();
    params = params || new URLSearchParams();
    const query = normalize(params.get('q') || '');
    let rows = Array.from(store.venueIndex.values());
    if (edit) rows = rows.map(row => edit(row));
    const names = row => [row.display_name, row.name, row.name_zh, row.name_ja, row.name_en, row.name_raw, row.aliases, row.localization?.aliases, row.localization?.search_aliases];
    if (query) rows = rows.filter(row => searchText.matchesIndex(searchText.fields([names(row), row.country, row.city]), query));
    rows.sort((a, b) => (query ? searchText.rank(names(a), query) - searchText.rank(names(b), query) : 0) || String(a.name).localeCompare(String(b.name), 'ja') || String(a.id).localeCompare(String(b.id)));
    const total = rows.length;
    const pageSize = Math.min(5000, pageNumber(params.get('page_size'), 30));
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageCount, pageNumber(params.get('page'), 1));
    return {
      build_id: store.buildId,
      items: rows.slice((page - 1) * pageSize, page * pageSize).map(({ profile, localization, events, ...item }) => item),
      total,
      page,
      page_size: pageSize
    };
  }

  async event(id, legacy, snapshot) {
    const store = snapshot || await this.get();
    let event = (id && store.eventsById.get(String(id))) || (legacy && (store.eventsDoc.events || [])
      .find((item) => item.legacy_url === legacy || (item.legacy_aliases || []).includes(legacy)));
    if (!event) return null;
    const aliasedSession = event.event_session_aliases?.[String(id)];
    const requested = store.parentForChild.get(event.id);
    if (requested) {
      const legacyIndex = legacy && event.series_id === 'numbered-live' && event.group_role === 'overview'
        ? Number(legacy.match(/\/(\d+)$/)?.[1]) : -1;
      const oldId = event.sessions?.[legacyIndex]?.id;
      const unit = oldId && requested.parent.sessions.find(session => session.id_aliases?.includes(oldId));
      event = { ...requested.parent, requested_session_id: unit?.id || requested.session_id };
    }
    if (aliasedSession) event = { ...event, requested_session_id: aliasedSession };
    const versionsBySong = new Map();
    (event.sessions || []).forEach((session) => (session.performances || []).forEach((performance) => {
      if (!versionsBySong.has(performance.song_id)) versionsBySong.set(performance.song_id, new Set());
      versionsBySong.get(performance.song_id).add(performance.version_id);
    }));
    const songs = Array.from(versionsBySong, ([songId, versionIds]) => {
      const song = store.songsById.get(songId);
      if (!song) return null;
      return Object.assign(songSummary(song, store.music), {
        versions: (song.versions || []).filter((version) => versionIds.has(version.id)).map((version) => ({
          id: version.id, title: version.title, version_label: version.version_label, instrumental: !!version.instrumental,
          releases: (version.releases || []).filter((release) => release.audio_url).slice(0, 1)
        }))
      });
    }).filter(Boolean);
    const imageMap = store.eventImages || {};
    const mapped = imageMap[String(event.id)] || {};
    const detailEvent = mapped.hero_image_url ? { ...event, image: mapped.hero_image_url, image_preview: mapped.image_url, source_image: mapped.source_image || event.source_image || '' } : event;
    return { build_id: store.buildId, event: detailEvent, series: (store.eventsDoc.series || []).find(series => series.id === event.series_id) || null, catalog_songs: songs };
  }

  async songs(params, edit) {
    const store = await this.get();
    const query = musicSearchText(params.get('q'));
    if (params.has('ids')) {
      const ids = new Set(params.get('ids').split(',').map(id => id.trim()).filter(Boolean).slice(0, 50));
      const matched = store.songRows.filter(row => ids.has(row.summary.id) || row.data.legacy_ids?.some(id => ids.has(id)));
      const items = editedRows(matched, edit, store.makeSongRow).map(({ data, summary }) =>
        data.legacy_ids?.length ? { ...summary, legacy_ids: data.legacy_ids, legacy_recordings: data.legacy_recordings } : summary);
      return { build_id: store.buildId, items, total: items.length };
    }
    const songs = editedRows(store.songRows, edit, store.makeSongRow);
    const keys = query && searchText.variants(query).filter(Boolean);
    const rows = query ? songs.filter(row => keys.some(key => row.search.includes(key))) : songs.slice();
    const ranks = query && new Map(rows.map(row => [row, searchText.rank([row.data.title, row.data.aliases], query)]));
    rows.sort((a, b) => (ranks ? ranks.get(a) - ranks.get(b) : 0) || String(a.data.title).localeCompare(String(b.data.title), 'ja'));
    const total = rows.length;
    const pageSize = Math.min(5000, pageNumber(params.get('page_size'), 30));
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageCount, pageNumber(params.get('page'), 1));
    return {
      build_id: store.buildId,
      coverage: store.songsDoc.coverage || {},
      items: rows.slice((page - 1) * pageSize, page * pageSize).map(row => {
        if (!query || !row.data.has_lyrics || params.get('excerpts') === '0') return row.summary;
        const hits = lyricMatches(row.data, store.music, query);
        return hits ? { ...row.summary, ...hits } : row.summary;
      }),
      total,
      page,
      page_size: pageSize
    };
  }

  async song(id, snapshot, recording) {
    const store = snapshot || await this.get();
    const target = songIdentityKey(id);
    const song = store.songsById.get(String(id)) || store.songAliases.get(target);
    if (recording && Object.hasOwn(song?.legacy_recordings || {}, recording)) recording = song.legacy_recordings[recording];
    if (!song || (recording && !song.versions?.some(v => v.id === recording))) return null;
    return { build_id: store.buildId, song: hydrateSong(song, store.music, recording) };
  }

  async creators(params) {
    const store = await this.get();
    const query = musicSearchText(params.get('q'));
    const role = params.get('role') || '';
    let rows = store.creatorRows.filter((row) => {
      if (params.get('type') === 'person' && row.data.type === 'organization') return false;
      if (query && !searchText.matchesIndex(row.search, query)) return false;
      if (role && !(row.data.roles || []).some((item) => item.role === role)) return false;
      return true;
    });
    rows = rows.slice().sort((a, b) => (query ? searchText.rank([a.data.name,a.data.identity,a.data.aliases],query) - searchText.rank([b.data.name,b.data.identity,b.data.aliases],query) : 0) || String(a.data.name).localeCompare(String(b.data.name), 'ja'));
    const total = rows.length;
    const pageSize = Math.min(5000, pageNumber(params.get('page_size'), 40));
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageCount, pageNumber(params.get('page'), 1));
    return {
      build_id: store.buildId,
      coverage: store.creatorsDoc.coverage || {},
      items: rows.slice((page - 1) * pageSize, page * pageSize).map((row) => row.summary),
      total,
      page,
      page_size: pageSize
    };
  }

  async creator(id) {
    const store = await this.get();
    const creator = store.creatorsById.get(String(id));
    return creator ? { build_id: store.buildId, creator: { ...creator,
      collaborators: (creator.collaborators || []).map(relation => {
        const other = store.creatorsById.get(relation.creator_id);
        return { ...(other ? creatorSummary(other) : {}), ...relation };
      }) } } : null;
  }

  async albums(params, edit) {
    const store = await this.get();
    const albums = editedRows(store.albumRows, edit, store.makeAlbumRow);
    params = new URL('http://catalog.invalid' + routes.resolve('/zh-Hans/music/albums?' + params, {
      albumYears: [...new Set(albums.map(row => releaseYear(row.data.release)))],
    })).searchParams;
    const query = musicSearchText(params.get('q'));
    const work = params.get('work') === 'all' ? '' : params.get('work') || '';
    const releaseSeries = params.get('release_series') === 'all' ? '' : params.get('release_series') || '';
    const type = params.get('type') ? albumType(params.get('type')) : '';
    const year = params.get('year') || '';
    const sort = params.get('sort') || 'newest';
    let rows = albums.filter((row) => {
      const album = row.summary;
      if (query && !searchText.includes([album.search_text, album.works?.map(key => routes.albumWorks.find(row => row.key === key)?.label), routes.albumSeries.find(row => row.key === album.release_series)?.label], query)) return false;
      if (work && !(album.works || [album.work]).includes(work)) return false;
      if (releaseSeries && album.release_series !== releaseSeries) return false;
      if (type && album.type !== type) return false;
      if (year && releaseYear(album.release) !== year) return false;
      return true;
    });
    rows = rows.slice().sort((a, b) => (query ? searchText.rank([a.data.name,a.data.aliases],query) - searchText.rank([b.data.name,b.data.aliases],query) : 0) || (sort === 'name'
      ? String(a.data.name).localeCompare(String(b.data.name), 'ja')
      : String(b.data.release || '').localeCompare(String(a.data.release || '')) || String(a.data.name).localeCompare(String(b.data.name), 'ja')));
    const total = rows.length;
    const pageSize = Math.min(5000, pageNumber(params.get('page_size'), 30));
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageCount, pageNumber(params.get('page'), 1));
    const types = Array.from(new Set(albums.map(row => row.data.type).filter(Boolean)));
    const years = Array.from(new Set(albums.map(row => releaseYear(row.data.release)))).sort().reverse();
    return {
      build_id: store.buildId,
      items: rows.slice((page - 1) * pageSize, page * pageSize).map(({ summary: { search_text, ...summary } }) => summary),
      types,
      years,
      total,
      page,
      page_size: pageSize
    };
  }

  async album(id, name) {
    const store = await this.get();
    const album = (id && store.albumsById.get(String(id))) || (name && store.albumsByName.get(String(name)));
    if (!album) return null;
    const songs = (album.songs || []).map((track, index) => {
      // A title is not an identity. Album and track position identify the release.
      const song = store.albumTracks.get(stableAlbumId(album) + ':' + (index + 1));
      return song ? { ...songSummary(song, store.music), versions: (song.versions || []).map(version => ({
        id: version.id, title: version.title, version_label: version.version_label, instrumental: !!version.instrumental,
        credits: (version.credits || []).map(credit => ({
          ...credit, name: musicCreatorName(store.music, credit.creator_id) || credit.name || credit.creator_id || ''
        })),
        releases: (version.releases || []).filter(release => release.album_id === stableAlbumId(album))
      })).filter(version => version.releases.length) } : null;
    }).filter(Boolean);
    const displayedAlbum = album.name_zh ? { ...album, name_ja: album.name, name: album.name_zh } : album;
    return { build_id: store.buildId, album: displayedAlbum, catalog_songs: Array.from(new Map(songs.map((song) => [song.id, song])).values()) };
  }

  async albumSummaries(ids, snapshot) {
    const store = snapshot || await this.get();
    return ids.map(id => store.albumsById.get(id)).filter(Boolean).map(albumSummary);
  }

  async voices(params, edit) {
    const store = await this.get();
    let voices = store.voicesDoc.voice_actors || [];
    if (edit) voices = voices.map(row => edit(row));
    if (params && params.get('id')) {
      voices = voices.filter(row => row.id === params.get('id'));
      if (!voices.length) return null;
    }
    if (params?.get('q')) voices = voices.filter(row => searchText.includes([row.identity, row.aliases, ...(row.roles || []).map(role => store.charactersById.get(role.character_id) || role)], params.get('q')));
    if (params?.get('q')) voices = voices.slice().sort((a,b) => searchText.rank([a.identity,a.aliases],params.get('q')) - searchText.rank([b.identity,b.aliases],params.get('q')));
    if (params && params.get('scope') === 'index') voices = voices.map(row => ({id:row.id,identity:row.identity,photo:row.photo,roles:row.roles}));
    return { build_id: store.buildId, voice_actors: voices };
  }

  async appearance(type, id) {
    const store = await this.get();
    const table = type === 'voice_actor' ? store.appearancesDoc.voice_actors : store.appearancesDoc.characters;
    if (!table || !Object.hasOwn(table, id)) return null;
    const originalAppearance = table[id];
    const appearance = { ...originalAppearance, events: (originalAppearance.events || []).map(row => {
      const mapped = store.parentForChild.get(row.event_id);
      const event = mapped?.parent || store.eventsById.get(row.event_id);
      const session = event?.sessions?.find(session => session.id === row.session_id)
        || event?.sessions?.find(session => session.source_event_id === row.event_id)
        || (event?.sessions?.length === 1 ? event.sessions[0] : null);
      let scope = {};
      if (type === 'voice_actor' && event) {
        const cast = session?.cast || event.cast || [];
        const matches = cast.filter(person => person.voice_actor_id === id);
        if (matches.length) scope = {participation_scope: matches.some(person => person.character_id) ? 'uma' : 'voice'};
        else {
          const performances = session?.performances || event.performances || [];
          const credits = performances.filter(performance => (performance.voice_actor_ids || []).includes(id));
          if (credits.length) {
            const roles = store.voicesDoc.voice_actors.find(voice => voice.id === id)?.roles || [];
            scope = {participation_scope: credits.some(performance => roles.some(role => (performance.character_ids || []).includes(role.character_id))) ? 'uma' : 'voice'};
          }
        }
      }
      if (!mapped) return {...row, ...scope};
      return { ...row, ...scope, parent_event_id: mapped.parent.id, parent_title: mapped.parent.title, child_label: session?.label || row.session_label, event_id: mapped.parent.id, session_id: row.session_id || mapped.session_id };
    }) };
    const songIds = new Set((appearance.songs || []).map((item) => item.song_id).filter(Boolean));
    const songs = Array.from(songIds)
      .map((songId) => store.songsById.get(String(songId)))
      .filter(Boolean)
      .map((song) => songForAppearance(song, type, id));
    return { build_id: store.buildId, appearance, songs };
  }
}

module.exports = { CatalogStore, albumSlug, stableAlbumId };
