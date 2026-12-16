'use strict';

const { createHash } = require('node:crypto');
const routes = require('../shared/route-utils.js');
const businessDate = require('../shared/business-date.js');

const kinds = {
  character: routes.characters,
  voice: routes.voiceActors,
  event: routes.events,
  song: routes.songs,
  album: routes.albums,
};

function validEntityId(id) {
  return typeof id === 'string' &&
    id.length > 0 && id.length <= 160 && !/[\/\\?#\x00-\x1f\x7f]/.test(id) && id !== '.' && id !== '..';
}

function validEntity(kind, id) {
  return typeof kind === 'string' && Object.hasOwn(kinds, kind) && validEntityId(id);
}

function reference(kind, row, id = row.id) {
  const title = row.title_zh || row.name_zh || row.title || row.name || row.zh || row.identity?.zh || row.title_ja || row.ja || row.identity?.ja || row.en || id;
  const image = row.av || row.img || row.photo?.url || row.cover_previews?.['320'] || row.cover || row.image || '';
  const subtitle = {
    character: row.cv_zh || row.cv,
    voice: row.profile?.agency || row.identity?.ja,
    song: row.release_date,
    album: [row.catalog, row.release].filter(Boolean).join(' / '),
    event: row.venue,
  }[kind] || '';
  return { kind, entity: id, title, href: (kinds[kind] || routes.events)(id),
    image: typeof image === 'string' ? image : '', subtitle: String(subtitle) };
}

function eventDate(value) {
  const date = businessDate.eventDate(value);
  if (!date) return '';
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date) ? date : '';
}

function winningLiveNumber(title) {
  return /\bWINNING\s+LIVE\s+(\d+)\b/i.exec(String(title || '').normalize('NFKC'))?.[1];
}

function createAccountCatalog({ catalogStore, editorial }) {
  const eventIndexes = new WeakMap();
  async function snapshot() {
    const catalog = await catalogStore.get();
    const edits = editorial?.snapshot();
    const applyEditorial = (kind, row, id = row.id) => editorial?.apply(kind, row, id, edits) || row;
    if (!eventIndexes.has(catalog)) {
      const byId = new Map(catalog.eventRows.map(({ data }) => [data.id, data]));
      const castKeys = new Map();
      for (const event of byId.values()) {
        const keys = new Set();
        keys.add('event:' + event.id);
        for (const member of [event, ...(event.sessions || [])]) {
          for (const id of member.character_ids || []) keys.add('character:' + id);
          for (const id of member.voice_actor_ids || []) keys.add('voice:' + id);
          for (const id of [member.album_id, ...(member.album_ids || [])]) if (id) keys.add('album:' + id);
          for (const row of member.cast || []) {
            if (row.character_id) keys.add('character:' + row.character_id);
            if (row.voice_actor_id) keys.add('voice:' + row.voice_actor_id);
          }
        }
        castKeys.set(event.id, keys);
      }
      eventIndexes.set(catalog, { byId, castKeys, voices: new Map(catalog.voicesDoc.voice_actors.map(row => [row.id, row])) });
    }
    const { byId, castKeys, voices } = eventIndexes.get(catalog);
    function findRow(kind, id) {
      let row;
      switch (kind) {
        case 'character': row = catalog.charactersById.get(id); break;
        case 'voice': row = voices.get(id); break;
        case 'song': row = catalog.songsById.get(id); break;
        case 'album': row = catalog.albumsById?.get(id); break;
        case 'event': row = byId.get(id); break;
      }
      return row ? applyEditorial(kind, row, id) : null;
    }

    function find(kind, id) {
      const row = findRow(kind, id);
      return row ? reference(kind, row, id) : null;
    }

    function notices(rows, reads, now = new Date()) {
      const favorites = new Set(rows.filter(row => row.favorite === 1 && row.kind !== 'song').map(row => row.kind + ':' + row.entity));
      if (!favorites.size) return [];
      const from = businessDate.today(now);
      const to = businessDate.today(new Date(now.getTime() + 7 * 86_400_000));
      const readVersions = new Map(reads.map(row => [row.event, row.version]));
      const result = [];
      const albumNumbers = new Set();
      for (const row of rows) {
        if (row.kind !== 'album' || row.favorite !== 1) continue;
        const album = findRow('album', row.entity);
        if (!album) continue;
        const baseAlbum = catalog.albumsById.get(row.entity);
        const number = winningLiveNumber(baseAlbum.name);
        if (number) albumNumbers.add(number);
        const date = eventDate(album.release);
        if (!date || date < from || date > to) continue;
        const id = 'album-release:' + row.entity;
        const version = date;
        result.push({ ...reference('album', album, row.entity), id, date, version, status: 'scheduled', read: readVersions.get(id) === version });
      }
      for (const base of byId.values()) {
        const keys = castKeys.get(base.id);
        if (![...keys].some(key => favorites.has(key)) &&
            !(base.series_id === 'winning-live-release' && albumNumbers.has(winningLiveNumber(base.title)))) continue;
        const event = applyEditorial('event', base);
        const dates = [...new Set([event.date, ...(event.sessions || []).map(row => row.date)].map(eventDate).filter(Boolean))].sort();
        const date = dates.find(date => date >= from && date <= to);
        if (!date) continue;
        const status = event.schedule_status || 'scheduled';
        const times = (event.sessions || []).map(row => [row.date, row.end_date, row.doors_time, row.start_time, row.end_time, row.broadcast_time, row.timezone, row.schedule_status || row.status]);
        const version = createHash('sha256').update(JSON.stringify([dates, status, event.end_date, event.doors_time, event.start_time, event.end_time, event.broadcast_time, event.timezone, times])).digest('hex').slice(0, 24);
        result.push({ ...reference('event', event), id: event.id, date, version, status, read: readVersions.get(event.id) === version });
      }
      return result.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    }

    return { find, notices };
  }
  return { snapshot };
}

module.exports = { createAccountCatalog, validEntity, validEntityId };
