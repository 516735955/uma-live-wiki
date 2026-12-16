'use strict';

const path = require('node:path');
const { catalogRows, newsRows, kinds, categories, topicKeys } = require('./public-catalog');
const { today } = require('../shared/business-date');

const byDate = (a,b) => a.date.localeCompare(b.date) ||
  (a.start_at || '').localeCompare(b.start_at || '') || a.id.localeCompare(b.id);
const inactive = row => ['cancelled','partially_cancelled','postponed'].includes(row.status);

// The catalog stores one birthday per person. A dated view needs the occurrence in
// the requested year, independent of the next birthday shown in the directory.
function calendarBetween(rows, from, to) {
  const matches = [];
  for (const row of rows) {
    if (!row.month_day) {
      if (row.date >= from && row.date <= to) matches.push(row);
      continue;
    }
    for (let year = Number(from.slice(0,4)); year <= Number(to.slice(0,4)); year++) {
      const date = String(year).padStart(4,'0') + '-' + row.month_day;
      if (date < from || date > to) continue;
      if (row.month_day === '02-29' && new Date(date).toISOString().slice(0,10) !== date) continue;
      matches.push({ ...row, date });
    }
  }
  return matches.sort(byDate);
}

function agendaItem({ id, collection, title, date, start_at, status, venue, timezone, url }) {
  return { id, collection, title, date, start_at, status, venue, timezone, url };
}

// One current record per public resource, including a tombstone for withdrawn entries.
// A monotonic cursor survives restarts, backdated announcements and simultaneous edits.
function openUpdates(file) {
  const db = new (require('node:sqlite').DatabaseSync)(file, { timeout:1500 });
  db.exec('CREATE TABLE IF NOT EXISTS resources (seq INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, id TEXT, body TEXT, published TEXT, updated TEXT, version INTEGER, UNIQUE(type,id))');
  const replace = db.prepare('INSERT OR REPLACE INTO resources(type,id,body,published,updated,version) VALUES(?,?,?,?,?,?)');
  const query = db.prepare('SELECT * FROM resources ORDER BY seq');
  return function sync(groups) {
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = new Map(query.all().map(r => [r.type + ':' + r.id,r]));
      const first = !existing.size;
      for (const [type, rows] of Object.entries(groups)) for (const row of rows) {
        const key = type + ':' + row.id;
        const old = existing.get(key);
        existing.delete(key);
        const body = JSON.stringify(type === 'birthdays' ? { ...row, date:row.month_day } : row);
        if (old?.body !== body) {
          const published = old?.published || (first && row.source_at) || now;
          replace.run(type,row.id,body,published,first ? published : now,(old?.version || 0) + 1);
        }
      }
      for (const old of existing.values()) if (old.body) {
        if (!groups[old.type]?.length) throw Error('Empty public collection: ' + old.type);
        replace.run(old.type,old.id,null,old.published,now,old.version + 1);
      }
      const changes = [];
      const indexes = new Map(Object.entries(groups).map(([type,rows]) => [type,new Map(rows.map(r => [r.id,r]))]));
      for (const record of db.prepare('SELECT seq,type,id,published,updated,version FROM resources ORDER BY seq').iterate()) {
        const { seq, type, id, published, updated, version } = record;
        const row = indexes.get(type)?.get(id);
        if (row) Object.assign(row,{ published_at:published, updated_at:updated, version });
        changes.push({ cursor:seq, type, id, updated_at:updated, deleted:!row });
      }
      db.exec('COMMIT');
      return changes;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
}

function createUpdates({ catalogStore, animeStore, horseStore, editorial, news, newsTopics, active }) {
  let sync, cached, pending, expires = 0;
  async function build() {
    const [catalog, anime, horses, articles, topics] = await Promise.all([
      catalogStore.get(), animeStore.load(), horseStore.index(new URLSearchParams('scope=index')),
      news.publicNews(), newsTopics.allTopics(),
    ]);
    const data = catalogRows(catalog, anime, horses, editorial);
    data.news = newsRows(articles,topics);
    const runtime = process.env.NEWS_RUNTIME_DIR;
    if (runtime && !active()) throw Error('Subscription service inactive');
    sync ||= openUpdates(runtime ? path.join(runtime,'auto_update','public-updates.sqlite') : ':memory:');
    const changes = sync(data);
    data.news.sort((a,b) => b.published_at.localeCompare(a.published_at) || b.source_at.localeCompare(a.source_at));
    for (const key of ['albums','songs','sessions','events']) data[key].sort((a,b) => (b.date || '').localeCompare(a.date || ''));
    data.birthdays.sort((a,b) => a.date.localeCompare(b.date));
    data.calendar = [
      ...data.sessions.filter(s => s.date).map(s => ({ ...s, collection:s.kind === 'official_program' ? 'programmes' : 'events' })),
      ...data.albums.filter(a => /^\d{4}-\d\d-\d\d$/.test(a.date)).map(a => ({ ...a, collection:'releases' })),
      ...data.birthdays.map(b => ({ ...b, collection:'birthdays' })),
    ].sort(byDate);
    const topicsByKey = new Map([['category:all','全部新闻'], ...categories.map(c => ['category:' + c.value,c.label])]);
    for (const [type,kind] of Object.entries(kinds)) for (const row of data[type]) topicsByKey.set(kind + ':' + row.id,row.title);
    cached = { data, changes, topicsByKey };
    expires = Date.now() + 120000;
    return cached;
  }
  function snapshot() {
    if (cached && Date.now() < expires) return Promise.resolve(cached);
    return pending ||= build().finally(() => { pending = null; });
  }
  function start() {
    if (!process.env.NEWS_RUNTIME_DIR) return;
    setInterval(() => {
      if (!active()) { cached = null; return; }
      snapshot().catch(error => console.error('[subscriptions]', error.message));
    }, 60000).unref();
  }
  async function notices(subscriptions, reads, date) {
    if (!subscriptions.length) return [];
    const { data } = await snapshot();
    const selected = new Map(subscriptions.map(s => [s.kind + ':' + s.entity,s.created * 1000]));
    const seen = new Map(reads.map(r => [r.event,r.version]));
    const make = (r,status,day,version) => {
      const id = status + ':' + r.id;
      const forItem = r.event_id || (r.collection === 'releases' ? 'album-release:' + r.id : undefined);
      return { id, forItem, status, date:day, version, read:seen.get(id) === version, title:r.title, href:new URL(r.url).pathname };
    };
    const until = today(new Date(date.getTime() + 7 * 86400000));
    const upcoming = calendarBetween(data.calendar,today(date),until).filter(r => !inactive(r) &&
      calendarKeys(r).some(key => selected.has(key))).map(r => make(r,'calendar',r.date,
        r.month_day ? r.date + ':' + r.version : String(r.version)));
    const recent = data.news.filter(r => Date.parse(r.published_at) >= date.getTime() - 30 * 86400000 &&
      topicKeys('news',r).some(key => selected.get(key) <= Date.parse(r.published_at)))
      .slice(0,50).map(r => make(r,'news',today(new Date(r.published_at)),r.published_at));
    return [...upcoming,...recent];
  }
  async function calendarMonth(subscriptions, month) {
    if (!subscriptions.length) return [];
    const { data } = await snapshot();
    const selected = new Set(subscriptions.map(s => s.kind + ':' + s.entity));
    return calendarBetween(data.calendar, month + '-01', month + '-31')
      .filter(row => calendarKeys(row).some(key => selected.has(key)))
      .map(row => ({ ...agendaItem(row), subscribed:true }));
  }
  async function subscriptionUpdates(subscriptions, date = new Date()) {
    if (!subscriptions.length) return { news: [], calendar: [] };
    const { data } = await snapshot();
    const selected = new Set(subscriptions.map(s => s.kind + ':' + s.entity));
    const keys = row => topicKeys('news', row).some(key => selected.has(key));
    const newsSeen = new Set();
    const newsOut = data.news.filter(row => keys(row) && row.id && !newsSeen.has(row.id) && newsSeen.add(row.id))
      .map(row => ({ id:row.id, title:row.title, url:row.url, cover:row.cover || '', summary:row.summary || '',
        category:row.category || '', tags:row.tags || [], source_at:row.source_at, published_at:row.published_at || row.source_at,
        updated_at:row.updated_at || row.source_at }))
      .sort((a,b) => String(b.source_at).localeCompare(String(a.source_at)) || a.id.localeCompare(b.id))
      .slice(0, 50);
    const start = today(date);
    const calendarOut = data.calendar.filter(row => row.date >= start && !inactive(row) &&
      (!row.start_at || Date.parse(row.end_at || row.start_at) > date.getTime()) &&
      calendarKeys(row).some(key => selected.has(key))).map(agendaItem);
    return { news:newsOut, calendar:calendarOut };
  }
  return { snapshot, notices, subscriptionUpdates, calendarMonth, start };
}

function calendarKeys(r) {
  return topicKeys(({ releases:'albums',birthdays:'birthdays' })[r.collection] || 'sessions',r);
}

module.exports = { createUpdates, openUpdates, calendarKeys, calendarBetween };
