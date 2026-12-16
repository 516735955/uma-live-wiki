'use strict';

const fs = require('fs');
const path = require('path');
const routes = require('../shared/route-utils.js');
const { createTopicMatcher, fields } = require('./news-topic-matches.js');

const pageSize = 10;
const eventColors = { concert: '#ff8718', onsite: '#3157ed', official_program: '#5752a8' };
const mediaColors = { album: '#3157ed', song: '#d47624', anime: '#5752a8' };

function createNewsTopics({ DATA_DIR, catalogStore, animeStore, newsContent, sendJson, archiveRequest }) {
  let records, manualSignature, matcherStore, matcherAnime, matcher;
  function matcherFor(store, anime) {
    if (matcherStore !== store || matcherAnime !== anime || !matcher) {
      matcher = createTopicMatcher(store, anime);
      matcherStore = store;
      matcherAnime = anime;
    }
    return matcher;
  }
  let automatic = {};
  let automaticChecked = 0;
  let automaticLoad;
  let indexedSnapshot;
  let indexedAnime;
  let index;
  let matchedStore, matchedAnime;

  function source() {
    const file = path.join(DATA_DIR, 'sources/news/news-topics.json');
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    const signature = stat ? [stat.ino, stat.mtimeMs, stat.size].join(':') : '';
    if (records && signature === manualSignature) return records;
    try {
      records = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'sources/news/news-topics.json'), 'utf8')).articles || {};
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      records = {};
    }
    manualSignature = signature;
    indexedSnapshot = null;
    return records;
  }

  function refreshAutomatic(force = false) {
    if (automaticLoad) return automaticLoad;
    if (!force && Date.now() - automaticChecked < 30000) return Promise.resolve();
    automaticChecked = Date.now();
    automaticLoad = archiveRequest('topic_records').then(rows => {
      if (!require('node:util').isDeepStrictEqual(rows, automatic)) {
        automatic = rows;
        indexedSnapshot = null;
      }
    }).catch(error => console.error('[news:topic-records]', error.message))
      .finally(() => { automaticLoad = null; });
    return automaticLoad;
  }

  async function update() {
    const [store, anime] = await Promise.all([catalogStore.get(), animeStore.load()]);
    const recheck = store !== matchedStore || anime !== matchedAnime;
    const match = matcherFor(store, anime);
    const manual = source();
    let after = 0;
    while (true) {
      const queued = await archiveRequest('topic_queue', { recheck, after });
      if (!queued.length) break;
      await archiveRequest('topic_complete', { rows: queued.map(row => {
        const date = String(row.detail.post_at || '').slice(0, 10).replace(/[./]/g, '-');
        const reviewed = Object.hasOwn(manual, row.key) && !row.key.startsWith('update-');
        const topics = date && !reviewed && !newsContent.isRemoved(row.key) ? match(row) : {};
        const hasTopics = Object.keys(topics).length || manual[row.key]?.subjects?.length;
        return { key: row.key, revision: row.revision, topics: date && hasTopics ? { date, ...topics } : {} };
      }) });
      after = queued[queued.length - 1].cursor;
    }
    matchedStore = store; matchedAnime = anime;
    await automaticLoad;
    automaticChecked = 0;
    await refreshAutomatic();
  }

  async function matchArticle(key, detail) {
    if ((!key.startsWith('update-') && Object.hasOwn(source(), key)) || newsContent.isRemoved(key)) return undefined;
    const [store, anime, tokens] = await Promise.all([catalogStore.get(), animeStore.load(),
      require('../shared/html-text.js').splitHtmlText(detail.message || '')]);
    const text = tokens.map(token => token.text ?? (/<\/?(?:p|div|li|br|section|article|tr|h[1-6]|blockquote)\b/i.test(token.markup)
      ? '\n' : '')).join('').split('\n').map(line => line.trim()).filter(Boolean).join('\n');
    const topics = matcherFor(store, anime)({ key, detail,
      text, localizedTitle: detail.title_zh || '' });
    return Object.keys(topics).length ? { date: String(detail.post_at || '').slice(0, 10).replace(/[./]/g, '-'), ...topics } : {};
  }

  async function articleTopics(key) {
    if (newsContent.isRemoved(key)) return [];
    const supplemental = key.startsWith('update-');
    if (supplemental || !Object.hasOwn(source(), key)) await refreshAutomatic(supplemental && !Object.hasOwn(automatic, key));
    const [store, anime] = await Promise.all([catalogStore.get(), animeStore.load()]);
    return makeIndex(store, anime).articles.get(key) || [];
  }

  function makeIndex(store, anime) {
    source();
    if (store === indexedSnapshot && anime === indexedAnime) return index;
    const articles = new Map();
    const related = new Map();
    const voices = new Map(store.voicesDoc.voice_actors.map(row => [row.id, row]));
    const works = new Map((anime?.works || []).map(row => [row.id, row]));
    const sessions = new Map(store.eventRows.flatMap(({ data }) =>
      (data.sessions || []).map(session => [session.id, data])));

    function topic(type, id) {
      if (type === 'character') {
        const row = store.charactersById.get(id);
        return row && { type, id, title: row.zh || row.ja, image: row.img || row.av, color: row.main, href: routes.characters(id) };
      }
      if (type === 'voice') {
        const row = voices.get(id);
        return row && { type, id, title: row.identity.zh || row.identity.ja, image: row.photo?.url, color: row.roles?.[0]?.color_main || '#3157ed', href: routes.voiceActors(id) };
      }
      if (type === 'album') {
        const row = store.albumsById.get(id);
        return row && { type, id, title: row.name, image: row.cover, color: mediaColors.album, href: routes.albums(id) };
      }
      if (type === 'song') {
        const row = store.songsById.get(id);
        return row && { type, id, title: row.title, image: row.cover, color: mediaColors.song, href: routes.songs(id) };
      }
      if (type === 'anime') {
        const row = works.get(id);
        return row && { type, id, title: row.title_zh || row.title_ja, image: row.cover, color: mediaColors.anime, href: routes.anime(id) };
      }
      const raw = store.eventsById.get(id) || sessions.get(id);
      if (!raw) return null;
      const row = store.parentForChild.get(raw.id)?.parent || raw;
      return { type, id: row.id, title: row.title_zh || row.title, image: row.image_preview || row.image, color: eventColors[row.kind], href: routes.events(row.id) };
    }

    const manual = source();
    for (const [key, reviewed] of Object.entries({ ...automatic, ...manual })) {
      const supplemental = key.startsWith('update-');
      if (supplemental && !Object.hasOwn(automatic, key)) continue;
      const row = supplemental ? { ...automatic[key], ...reviewed } : reviewed;
      const id = key.replace(/^official-/, '');
      const archived = automatic[key];
      const sourceName = archived?.source_name || (supplemental ? '' : key.startsWith('lantis-') ? 'Lantis' : '赛马娘官网');
      const metadata = { key, id, title: row.title || archived?.title, date: row.date, href: routes.news(id),
        source_name: sourceName, category: archived?.category || '' };
      const topics = new Map();
      for (const type of fields) {
        for (const id of row[type] || []) {
          const item = topic(type, id);
          if (item) topics.set(type + ':' + item.id, item);
        }
      }
      for (const label of row.subjects || []) {
        topics.set('subject:' + label, { type: 'subject', id: label, title: label });
      }
      articles.set(key, [...topics.values()]);
      for (const name of topics.keys()) {
        if (!related.has(name)) related.set(name, []);
        related.get(name).push(metadata);
      }
    }
    for (const rows of related.values()) {
      rows.sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key, 'en', { numeric: true }));
    }
    indexedSnapshot = store;
    indexedAnime = anime;
    const aliases = new Map();
    const normalize = require('../shared/search-text.js').normalize;
    function addNames(type, id, title, names) {
      for (const name of names.flat().filter(value => typeof value === 'string' && value.trim().length >= 2)) {
        const token = normalize(name);
        const existing = aliases.get(token);
        const key = type + ':' + id;
        if (!aliases.has(token)) aliases.set(token, { key, title });
        else if (existing?.key !== key) aliases.set(token, null);
      }
    }
    for (const [id, row] of store.charactersById)
      addNames('character', id, row.zh || row.ja, [row.zh, row.ja, row.en, row.aliases || []]);
    for (const [id, row] of voices)
      addNames('voice', id, row.identity.zh || row.identity.ja, [row.identity.zh, row.identity.ja, row.identity.aliases || []]);
    for (const [id, row] of works) addNames('anime', id, row.title_zh || row.title_ja,
      [row.title_zh, row.title_ja, row.title_en, row.aliases || []]);
    for (const [id, row] of store.albumsById) addNames('album', id, row.name, [row.name, row.aliases || []]);
    for (const [id, row] of store.songsById) addNames('song', id, row.title, [row.title, row.aliases || []]);
    for (const [id, row] of store.eventsById) {
      const entity = topic('event', id);
      if (entity) addNames('event', entity.id, entity.title, [row.title, row.title_zh, row.aliases || []]);
    }
    index = { articles, related, aliases };
    return index;
  }

  async function handle(res, params) {
    const id = params.get('id') || '';
    const type = params.get('type') || '';
    const article = !type && /^(?:\d+|(?:lantis|update)-[\w-]+)$/.test(id);
    if (!article && (!fields.includes(type) || !/^[\w-]+$/.test(id))) {
      return sendJson(res, 400, { error: 'invalid news topic' });
    }
    const key = /^\d+$/.test(id) ? 'official-' + id : id;
    try {
      if (article) {
        if (newsContent.isRemoved(key) || !await archiveRequest('public_article', { key }))
          return sendJson(res, 404, { error: 'news not found' });
        return sendJson(res, 200, { topics: await articleTopics(key) });
      }
      await refreshAutomatic();
      const [store, anime] = await Promise.all([catalogStore.get(), animeStore.load().catch(() => null)]);
      const view = makeIndex(store, anime);
      const published = await archiveRequest('public_titles');
      const rows = (view.related.get(type + ':' + id) || []).filter(row =>
        published[row.key] && !newsContent.isRemoved(row.key) && !newsContent.isListDuplicate?.(row.key));
      const count = Math.max(1, Math.ceil(rows.length / pageSize));
      const page = Math.min(count, Math.max(1, parseInt(params.get('page'), 10) || 1));
      return sendJson(res, 200, { items: rows.slice((page - 1) * pageSize, page * pageSize), page, page_count: count, total: rows.length });
    } catch (error) {
      console.error('[news:topics]', error.message);
      return sendJson(res, 503, { error: 'news topics unavailable' });
    }
  }

  async function topicSearch(query) {
    await refreshAutomatic();
    const [store, anime] = await Promise.all([catalogStore.get(), animeStore.load()]);
    const view = makeIndex(store, anime);
    const matched = view.aliases.get(require('../shared/search-text.js').normalize(query));
    if (!matched) return new Map();
    return new Map((view.related.get(matched.key) || []).map(row => [row.id, matched.title]));
  }

  async function relatedArticles(key) {
    const groups = await articleTopics(key);
    const found = new Map();
    let current;
    for (const item of groups) {
      for (const peer of index.related.get(item.type + ':' + item.id) || []) {
        if (peer.key === key) current = peer;
        else if (peer.title && !newsContent.isRemoved(peer.key)) {
          const entry = found.get(peer.key) || { peer, shared: 0 };
          entry.shared += item.type === 'event' || item.type === 'album' ? 3 : 1;
          found.set(peer.key, entry);
        }
      }
    }
    function rank({ peer, shared }) {
      const coverage = peer.category === 'behind' || /现场报道|演出报道|公演报道|演出报告|ライブレポート/.test(peer.title);
      return Number(coverage) * 8 + Number(peer.source_name !== current?.source_name) * 2 + Math.min(3, shared);
    }
    const ranked = [...found.values()].sort((a, b) => rank(b) - rank(a)
      || b.peer.date.localeCompare(a.peer.date) || a.peer.key.localeCompare(b.peer.key));
    return ranked.map(entry => entry.peer);
  }

  async function featureGroups() {
    await refreshAutomatic();
    const groups = new Map();
    for (const [key, entry] of Object.entries({ ...automatic, ...source() })) {
      const events = entry.event || automatic[key]?.event || [];
      const values = [...(entry.story ? ['story:' + entry.story] : []), ...events.map(id => 'event:' + id)];
      if (values.length) groups.set(key, values);
    }
    return groups;
  }

  function story(key) {
    const records = source();
    const group = records[key]?.story;
    return group ? Object.keys(records).filter(other => other !== key && records[other].story === group) : [];
  }

  function releaseCaches() {
    matcherStore = matcherAnime = matcher = null;
    indexedSnapshot = indexedAnime = index = null;
    matchedStore = matchedAnime = null;
  }

  async function allTopics() {
    await refreshAutomatic();
    return makeIndex(await catalogStore.get(), await animeStore.load()).articles;
  }
  return { handle, update, article: articleTopics, allTopics, relatedArticles, topicSearch, matchArticle, story, featureGroups, releaseCaches };
}

module.exports = { createNewsTopics };
