'use strict';

const routes = require('../shared/route-utils');
const { today, eventDate } = require('../shared/business-date');
const { newsTypeOf, newsTypeOptions, newsTimestamp } = require('../web/frontend/news-taxonomy');
const { decodeEntities } = require('../shared/html-text');
const origin = 'https://umamusumelivewiki.top';
const categories = newsTypeOptions.filter(x => x.value !== 'all');
const kinds = { characters:'character', 'voice-actors':'voice', events:'event', anime:'anime', songs:'song', albums:'album' };
const unique = items => [...new Set(items.filter(Boolean))];
const absolute = url => {
  if (typeof url !== 'string' || !url || url.includes('news-card-default.')) return;
  try {
    const u = new URL(url, origin);
    if (u.protocol !== 'https:' || u.username || u.password) return;
    if (['prd-info-umamusume.akamaized.net','umamusume.lantis.jp'].includes(u.hostname))
      return origin + '/api/news-image?url=' + encodeURIComponent(u.href);
    return u.href;
  } catch { return; }
};

function newsRows(articles, topics) {
  const rows = new Map();
  for (const { key, item, summary, revision } of articles) {
    const id = key.replace(/^official-/, '');
    const date = newsTimestamp(item.post_at);
    if (!summary?.trim() || !item.title_zh || !Number.isFinite(date) || date > Date.now()) continue;
    const category = newsTypeOf(item);
    const tags = (topics.get(key) || []).map(({ type, id, title }) => ({ type, id, title }));
    if (!tags.length) tags.push({ type:'category', id:category, title:categories.find(c => c.value === category)?.label });
    const text = decodeEntities(summary.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    rows.set(id, { id, title:item.title_zh, category, revision, tags,
      source:item.source_name || (item.source === 'lantis' ? 'Lantis' : '赛马娘官网'),
      source_at:new Date(date).toISOString(), url:origin + routes.news(id), cover:absolute(item.image || item.image_big),
      summary:Array.from(text).length > 180 ? Array.from(text).slice(0,179).join('') + '…' : text });
  }
  return [...rows.values()];
}

function startUTC(date, time, zone) {
  if (!eventDate(date) || !/^\d\d?:\d\d$/.test(time) || !zone) return;
  const local = Date.parse(date + 'T' + time.padStart(5,'0') + ':00Z');
  if (!Number.isFinite(local)) return;
  try {
    const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone:zone, dateStyle:'short', timeStyle:'medium' });
    const wall = t => Date.parse(fmt.format(t).replace(' ','T') + 'Z');
    let instant = local;
    for (let i = 0; i < 2; i++) instant += local - wall(instant);
    if (wall(instant) === local) return new Date(instant).toISOString();
  } catch { return; }
}

function sessionRows(store, apply) {
  const sessions = new Map();
  for (const { data } of store.eventRows) {
    const e = apply('event', data);
    const standalone = !e.sessions?.length;
    for (const s of standalone ? [e] : e.sessions) {
      const parent = store.parentForChild.get(e.id)?.parent || e;
      const title = e.title_zh || e.title;
      const label = ['本场','本期节目','本公演'].includes(s.label) ? '' : s.label;
      const timezone = s.timezone || e.timezone || ({ '台湾':'Asia/Taipei', '英国':'Europe/London',
        '韩国':'Asia/Seoul', '日本':'Asia/Tokyo' })[e.venue_country] ||
        (e.venue_city === '洛杉矶' ? 'America/Los_Angeles' : !e.venue_country ? 'Asia/Tokyo' : undefined);
      const cast = s.cast?.length ? s.cast : e.cast || [];
      const start = s.start_time_estimated ? undefined : startUTC(s.date, s.start_time || s.broadcast_time, timezone);
      const end = s.end_time_estimated ? undefined : startUTC(s.end_date || s.date,s.end_time,timezone);
      const row = { id:s.id, event_id:parent.id, aliases:s.id_aliases || [], title:title + (label ? ' · ' + label : ''),
        url:origin + routes.events(parent.id, standalone ? undefined : s.id), date:eventDate(s.date), kind:e.kind, timezone,
        venue:s.venue_zh || s.venue || e.venue_zh || e.venue,
        status:s.schedule_status || s.status || (e.schedule_status === 'partially_cancelled' && !standalone ? 'scheduled' : e.schedule_status) || 'scheduled',
        start_at:start, end_at:start && end > start ? end : undefined,
        character_ids:unique([...(s.character_ids || []), ...cast.map(x => x.character_id),
          ...(!s.cast?.length && !s.character_ids?.length ? e.character_ids || [] : [])]),
        voice_actor_ids:unique([...(s.voice_actor_ids || []), ...cast.map(x => x.voice_actor_id),
          ...(!s.cast?.length && !s.voice_actor_ids?.length ? e.voice_actor_ids || [] : [])]),
        setlist:(s.songs || []).map(x => typeof x === 'string' ? x : x.title || x.name).filter(Boolean) };
      if (row.date || !sessions.has(row.id)) sessions.set(row.id,row);
    }
  }
  for (const row of sessions.values()) if (row.date)
    for (const alias of row.aliases) if (alias !== row.id) sessions.delete(alias);
  return [...sessions.values()];
}

function catalogRows(store, anime, horses, editorial) {
  const edits = editorial?.snapshot();
  const apply = (kind, row) => edits?.rows.length ? editorial.apply(kind, row, row.id, edits) : row;
  const characters = [...store.charactersById.values()].map(base => {
    const c = apply('character',base);
    return { id:c.id, title:c.zh || c.ja, ja:c.ja, en:c.en, birthday:c.birth, voice:c.cv_zh || c.cv,
      url:origin + routes.characters(c.id), cover:absolute(c.av || c.img) };
  });
  const voices = store.voicesDoc.voice_actors.map(base => {
    const v = apply('voice',base);
    return { id:v.id, title:v.identity.zh || v.identity.ja, ja:v.identity.ja, birthday:v.profile?.birthday,
      character_ids:unique((v.roles || []).map(r => r.character_id)), url:origin + routes.voiceActors(v.id), cover:absolute(v.photo?.url) };
  });
  const songs = [...store.songsById.values()].map(base => {
    const s = apply('song',base);
    return { id:s.id, title:s.title, date:s.release_date, character_ids:s.character_ids, voice_actor_ids:s.voice_actor_ids,
      album_ids:unique((s.versions || []).flatMap(v => (v.releases || []).map(x => x.album_id))),
      cover:absolute(s.cover), url:origin + routes.songs(s.id) };
  });
  const tracks = new Map();
  for (const song of songs) for (const id of song.album_ids) {
    if (!tracks.has(id)) tracks.set(id, []);
    tracks.get(id).push(song);
  }
  const albums = [...store.albumsById.values()].map(base => {
    const a = apply('album',base);
    const list = tracks.get(a.id) || [];
    return { id:a.id, title:a.name, date:a.release, catalog:a.catalog, cover:absolute(a.cover), url:origin + routes.albums(a.id),
      song_ids:list.map(x => x.id), character_ids:unique(list.flatMap(x => x.character_ids)), voice_actor_ids:unique(list.flatMap(x => x.voice_actor_ids)) };
  });
  const events = store.eventRows.map(({ data }) => apply('event', data)).map(e => ({
    id:e.id, title:e.title_zh || e.title, date:e.date, end_date:e.end_date, kind:e.kind,
    venue:e.venue_zh || e.venue, url:origin + routes.events(e.id), cover:absolute(e.image_preview || e.image),
  }));
  const sessions = sessionRows(store, apply);
  const birthdays = [];
  for (const [kind, people] of [['character',characters],['voice',voices]]) for (const person of people) {
    const match = /(\d{1,2})月(\d{1,2})日/.exec(person.birthday);
    if (!match) continue;
    const day = match[1].padStart(2,'0') + '-' + match[2].padStart(2,'0');
    const now = today();
    let year = Number(now.slice(0,4)) + Number(day < now.slice(5));
    if (!Number.isFinite(Date.parse('2000-' + day)) || new Date('2000-' + day).toISOString().slice(5,10) !== day) continue;
    while (new Date(year + '-' + day).toISOString().slice(5,10) !== day) year++;
    birthdays.push({ id:kind + '-' + person.id, title:person.title + '生日', url:person.url,
      date:year + '-' + day, month_day:day, type:kind, entity:person.id });
  }
  return { characters, 'voice-actors':voices, songs, albums, events, sessions, birthdays,
    anime:anime.works.map(a => ({ id:a.id, title:a.title_zh || a.title_ja, ja:a.title_ja, cover:absolute(a.cover), url:origin + routes.anime(a.id) })),
    horses:horses.items.map(h => ({ id:h.id, title:h.zh || h.ja || h.en, ja:h.ja, en:h.en, sex:h.sex,
      birthdate:h.birthdate, country:h.country, character_ids:h.cids, url:origin + routes.horses(h.id) })) };
}

function topicKeys(type, row) {
  if (type === 'news') return ['category:all','category:' + row.category, ...row.tags.map(t => t.type + ':' + t.id)];
  if (type === 'birthdays') return [row.type + ':' + row.entity];
  return [kinds[type] + ':' + row.id, 'event:' + row.event_id, ...(row.character_ids || []).map(id => 'character:' + id),
    ...(row.voice_actor_ids || []).map(id => 'voice:' + id), ...(row.song_ids || []).map(id => 'song:' + id)];
}

module.exports = { catalogRows, newsRows, topicKeys, kinds, categories, origin, startUTC };
