(function (root, factory) {
  const commonJS = typeof module === 'object' && module.exports;
  const routes = factory(commonJS ? require('./album-work-filters.js') : root.UmaAlbumWorkFilters);
  if (commonJS) module.exports = routes;
  if (root) root.UmaRoutes = routes;
})(typeof window !== 'undefined' ? window : globalThis, function (albumWorkFilters) {
  'use strict';

  const language = 'zh-Hans';
  const prefix = '/' + language;
  const sections = Object.freeze({
    song: ['releases', 'credits', 'lyrics', 'performances', 'related'],
    album: ['tracks', 'credits', 'related'],
    creator: ['works', 'collaborators', 'anime'],
    event: ['setlist', 'cast', 'related'],
    anime: ['episodes', 'characters', 'music', 'staff', 'stills', 'related'],
    character: ['profile', 'gallery', 'pedigree', 'songs', 'anime', 'events', 'news'],
    voiceActor: ['profile', 'songs', 'anime', 'events', 'news']
  });
  const sectionAliases = Object.freeze({ appearances: 'events' });
  const albumWorks = (albumWorkFilters || []).map(({ key, label }) => ({ key, label }));
  const albumSeries = [
    {key:'starting-gate',label:'STARTING GATE'}, {key:'winning-live',label:'WINNING LIVE'},
    {key:'solo-vocal',label:'Solo Vocal Tracks'}, {key:'animation-derby',label:'ANIMATION DERBY'},
    {key:'other',label:'其他／独立发行'},
  ];

  function normalizeSection(section) {
    return sectionAliases[String(section || '').toLowerCase()] || section;
  }

  function part(value) { return encodeURIComponent(String(value || '')); }
  function entity(base, id, section, allowed, defaultSection) {
    let path = prefix + base;
    if (!id) return path;
    path += '/' + part(id);
    section = normalizeSection(section);
    if (section && section !== defaultSection && allowed.indexOf(section) >= 0) path += '/' + section;
    return path;
  }

  function resolve(path, metadata = {}) {
    const input = String(path || '');
    const url = new URL(input, 'http://uma-live-wiki.invalid');
    if (url.pathname.startsWith(prefix + '/') && url.pathname !== prefix + '/')
      url.pathname = url.pathname.replace(/\/+$/, '');
    const segments = url.pathname.split('/');
    const entityIndex = segments[1] === language && segments[2] === 'database' &&
      (segments[3] === 'characters' || segments[3] === 'voice-actors') ? 3 : -1;
    const isPersonPath = entityIndex >= 0 && segments[4] &&
      (segments.length === 5 || (segments.length === 6 && segments[5]));
    if (isPersonPath) {
      const section = normalizeSection(segments[5] || url.searchParams.get('section'));
      const allowed = segments[3] === 'characters' ? sections.character : sections.voiceActor;
      if (allowed.includes(section)) {
        url.pathname = segments.slice(0, 5).concat(section === 'profile' ? [] : [section]).join('/');
        url.searchParams.delete('section');
      }
    }
    // The anime index no longer exposes a year filter, and web_short is a
    // distribution detail of the canonical short-animation format. Limit this
    // rewrite to the index so real work editions and episode URLs are intact.
    if (/^\/zh-Hans\/database\/anime\/?$/.test(url.pathname)) {
      url.searchParams.delete('year');
      if (url.searchParams.get('format') === 'web_short') url.searchParams.set('format', 'short');
    }
    const oneOf = (key, values) => {
      if (url.searchParams.has(key) && (url.searchParams.get(key) === 'all' || !values.includes(url.searchParams.get(key)))) url.searchParams.delete(key);
    };
    if (/^\/zh-Hans\/events\/?$/.test(url.pathname)) {
      oneOf('kind', ['concert', 'onsite', 'official_program', 'all']);
      oneOf('mode', ['online', 'onsite', 'all']);
      oneOf('time', ['upcoming', 'past', 'announced', 'cancelled', 'all']);
      if (url.searchParams.has('year') && !/^(20\d{2}|unknown|all)$/.test(url.searchParams.get('year'))) url.searchParams.delete('year');
      if (url.searchParams.get('series') === 'unclassified' && !['concert', 'onsite', 'official_program'].includes(url.searchParams.get('kind'))) url.searchParams.delete('series');
      if (metadata.eventSeries) oneOf('series', [...metadata.eventSeries, 'unclassified', 'all']);
    }
    if (/^\/zh-Hans\/music\/albums\/?$/.test(url.pathname)) {
      oneOf('sort', ['name', 'newest']);
      if (['数字单曲','デジタルシングル','Digital Single'].includes(url.searchParams.get('type'))) url.searchParams.set('type', '单曲');
      oneOf('type', ['专辑','单曲','原声带','精选辑','其他','all']);
      if (['starting-gate','winning-live','solo-vocal','other'].includes(url.searchParams.get('work'))) {
        if (!url.searchParams.has('release_series')) url.searchParams.set('release_series', url.searchParams.get('work'));
        url.searchParams.delete('work');
      }
      oneOf('work', [...albumWorks.map(work => work.key),'all']);
      oneOf('release_series', [...albumSeries.map(series => series.key),'all']);
      if (url.searchParams.has('year') && !/^(\d{4}|unknown|all)$/.test(url.searchParams.get('year'))) url.searchParams.delete('year');
      if (metadata.albumYears) oneOf('year', [...metadata.albumYears, 'all']);
    }
    if (url.searchParams.has('page') && !/^[1-9]\d*$/.test(url.searchParams.get('page'))) url.searchParams.delete('page');
    const query = url.searchParams.toString();
    return url.pathname + (query ? '?' + query : '') + (url.hash || '');
  }
  function query(path, values) {
    const params = new URLSearchParams();
    Object.keys(values || {}).forEach(function (key) {
      const value = values[key];
      if (value !== undefined && value !== null && value !== '' && value !== 'all' && value !== 1) params.set(key, value);
    });
    const suffix = params.toString();
    return suffix ? path + '?' + suffix : path;
  }

  function albumCoverPreviews(album) {
    return Object.entries(album?.cover_previews || {}).filter(([width, url]) =>
      /^(160|320|480)$/.test(width) && /^\/media\/music\/previews\/[a-f0-9]{20}-(160|320|480)\.webp$/.test(url) &&
      url.endsWith('-' + width + '.webp'));
  }

  function isBattlePath(path) {
    const clean = path.replace(/\/+$/, '');
    return clean === '/battle' || clean === prefix + '/music/battle';
  }

  function isPagePath(path) {
    if (isBattlePath(path)) return true;
    const clean = path.replace(/\/+$/, '');
    if (clean === prefix) return true;
    if (!clean.startsWith(prefix + '/')) return false;
    const [area, group, id, section, unit, ...extra] = clean.slice(prefix.length + 1).split('/');
    if (extra.length || !area) return false;
    if (area === 'links' || area === 'games') return !group;
    if (area === 'news') return !id;
    if (area === 'events') return !id || id === 'sessions' && !!section && !unit;
    if (area === 'music' && group === 'playlists') return !id;
    if (area === 'music') return !!sections[{ songs: 'song', albums: 'album', creators: 'creator' }[group]] &&
      (!section || !unit && sections[{ songs: 'song', albums: 'album', creators: 'creator' }[group]].includes(section));
    if (area === 'database' && group === 'anime') return !section || section === 'episodes' && !!unit;
    if (area === 'database' && ['characters', 'voice-actors'].includes(group)) {
      const allowed = sections[group === 'characters' ? 'character' : 'voiceActor'];
      return !section || !unit && allowed.includes(normalizeSection(section));
    }
    if (area === 'database') {
      if (['racing', 'awards'].includes(group)) return !id;
      return ['venues', 'horses', 'jockeys', 'staff', 'other', 'relationships',
        'race-series', 'races', 'racing-people', 'trainers', 'farms', 'clubs', 'racecourses'].includes(group) && !section;
    }
    if (area === 'resources') return group === 'videos' && !id;
    if (area === 'contribute') return ['contact', 'fix'].includes(group) && !id;
    if (area === 'account') return (!group || ['login', 'progress', 'follows', 'notifications', 'submissions', 'settings', 'review'].includes(group)) && !id;
    if (area === 'legal') return ['privacy', 'terms'].includes(group) && !id;
    return ['live', 'database', 'video'].includes(area) && !unit;
  }

  return Object.freeze({
    isPagePath,
    albumCoverSizes: '(max-width: 600px) 46vw, (max-width: 1024px) 31vw, 280px',
    albumCoverPreviews,
    albumCoverSrcset(album) {
      return albumCoverPreviews(album).map(([width, url]) => url + ' ' + width + 'w').join(', ');
    },
    language: language,
    prefix: prefix,
    sections: sections,
    albumWorks: albumWorks,
    albumSeries: albumSeries,
    normalizeSection: normalizeSection,
    resolve: resolve,
    home: function () { return prefix + '/'; },
    account: function (section) { return prefix + '/account' + (section ? '/' + part(section) : ''); },
    news: function (id) { return prefix + '/news' + (id ? '/' + part(id) : ''); },
    events: function (id, sessionId) {
      const base = prefix + '/events' + (id ? '/' + part(id) : '');
      return id && sessionId ? base + '/sessions/' + part(sessionId) : base;
    },
    songs: function (id, section) { return entity('/music/songs', id, section, sections.song, 'releases'); },
    playlists: function () { return prefix + '/music/playlists'; },
    games: function () { return prefix + '/games'; },
    battle: function () { return prefix + '/music/battle'; },
    isBattlePath: isBattlePath,
    albums: function (id, section) { return entity('/music/albums', id, section, sections.album, 'tracks'); },
    creators: function (id, section) { return entity('/music/creators', id, section, sections.creator, 'works'); },
    characters: function (id, section) { return entity('/database/characters', id, section, sections.character, 'profile'); },
    voiceActors: function (id, section) { return entity('/database/voice-actors', id, section, sections.voiceActor, 'profile'); },
    anime: function (workId, unitId) {
      const base = prefix + '/database/anime' + (workId ? '/' + part(workId) : '');
      return workId && unitId ? base + '/episodes/' + part(unitId) : base;
    },
    staff: function (id) { return prefix + '/database/staff' + (id ? '/' + part(id) : ''); },
    other: function () { return prefix + '/database/other'; },
    horses: function (id) { return prefix + '/database/horses' + (id ? '/' + part(id) : ''); },
    venues: function (id) { return prefix + '/database/venues' + (id ? '/' + part(id) : ''); },
    jockeys: function (id) { return prefix + '/database/jockeys' + (id ? '/' + part(id) : ''); },
    racing: function (kind, id) {
      const paths = {hub:'racing',awards:'awards',events:'race-series',races:'races',people:'racing-people',farms:'farms',clubs:'clubs',courses:'racecourses',horses:'horses'};
      return prefix + '/database/' + (paths[kind] || 'racing') + (id ? '/' + part(id) : '');
    },
    relationships: function () { return prefix + '/database/relationships'; },
    videos: function () { return prefix + '/resources/videos'; },
    links: function () { return prefix + '/links'; },
    contribute: function (page) { return prefix + '/contribute/' + (page === 'contact' ? 'contact' : 'fix'); },
    legal: function (page) { return prefix + '/legal/' + (page === 'privacy' ? 'privacy' : 'terms'); },
    query: query
  });
});
