export const newsPageSize = 20;

const lists = {
  songs: { size: 30, fields: [] },
  albums: { size: 30, fields: ['type', 'work', 'release_series', 'year', 'sort'], defaults: { sort: 'newest' } },
  creators: { size: 40, fields: [], defaults: { type: 'person' } },
  events: { size: 20, fields: ['time', 'kind', 'mode', 'year', 'series'] },
  venues: { size: 30, fields: [] },
  horses: { size: 30, fields: ['sex', 'sort'], defaults: { sort: 'newest' } },
};

export function catalogPageSize(name) {
  return lists[name].size;
}

function requestPath(path, values) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '' && (value !== 'all' || key === 'q' || key === 'id')) query.set(key, value);
  }
  query.sort();
  const suffix = query.toString();
  return suffix ? path + '?' + suffix : path;
}

export function catalogPath(name, params = {}) {
  const path = '/api/catalog/' + name;
  const list = lists[name];
  if (!list || params.scope === 'index') return requestPath(path, params);
  const values = { ...list.defaults };
  if (name === 'events') values.shape = 'list';
  for (const field of list.fields) if (params[field]) values[field] = params[field];
  values.q = String(params.q || '').trim();
  values.page = Math.max(1, parseInt(params.page, 10) || 1);
  values.page_size = list.size;
  return requestPath(path, values);
}

export function newsIndexPath(query, { page, range, type } = {}) {
  return requestPath('/api/news-index', {
    q: String(query || '').trim(), page: Math.max(1, parseInt(page, 10) || 1),
    page_size: newsPageSize, range, type,
  });
}

export function newsDetailPath(id, statusOnly = false) {
  return requestPath(id.startsWith('lantis-') ? '/api/lantis-detail' : '/api/news-detail', { id, status: statusOnly ? '1' : '' });
}

export function racingRequestPath(kind, params = {}) {
  if (kind === 'hub' || kind === 'awards') return catalogPath('racing', {kind});
  const {id, role, q = '', page = 1} = params;
  if (id) return catalogPath('racing', {kind,id,role});
  const text = q.normalize('NFKC');
  const dated = /(?:^|[^\d.,])((?:18|19|20)\d{2})(?![\d.,]|[\s-]*(?:米|メートル|m\b|met(?:er|re)s?\b|坚尼|堅尼|畿尼|几内亚|畿內亞|ギニ(?:ー|ーズ)|guineas\b))/i.exec(text);
  const filters = Object.fromEntries(['country','region','grade','surface','distance','type','status','affiliation'].map(key => [key,params[key]]));
  return catalogPath('racing', {...filters, kind:kind === 'events' && dated ? 'races' : kind, role, q, page,
    ...(kind === 'events' && dated ? {year:dated[1]} : {})});
}

export function routeRequest(path) {
  const url = new URL(path, 'https://uma.invalid');
  const parts = url.pathname.split('/').filter(Boolean).slice(1);
  let section, id, unit;
  try {
    section = decodeURIComponent(parts[1] || '');
    id = decodeURIComponent(parts[2] || '');
    unit = decodeURIComponent(parts[4] || '');
  } catch (_) { return null; }
  const params = Object.fromEntries(url.searchParams);
  const [area] = parts;
  const catalog = (name, query) => ({ path: catalogPath(name, query) });
  if (area === 'news') return { path: section ? newsDetailPath(section) : newsIndexPath(params.q, params), news: true };
  if (area === 'music' && ['songs', 'albums', 'creators'].includes(section)) {
    return id ? catalog({ songs: 'song', albums: 'album', creators: 'creator' }[section], { id }) : catalog(section, params);
  }
  if (area === 'events') return section ? catalog('event', { id: section }) : catalog('events', params);
  if (area !== 'database') return null;
  if (section === 'voice-actors') return catalog(section, id ? { id } : { scope: 'index' });
  const racingKinds = { racing: 'hub', awards: 'awards', 'race-series': 'events', races: 'races', 'racing-people': 'people', farms: 'farms', clubs: 'clubs', racecourses: 'courses', jockeys: 'people', trainers: 'people' };
  const racingKind = section === 'horses' && id ? 'horses' : section === 'races' && !id ? 'events' : racingKinds[section];
  if (racingKind) {
    const page = Number(params.page);
    const role = params.role || (section === 'trainers' ? 'trainer' : section === 'jockeys' ? 'jockey' : '');
    return {path:racingRequestPath(racingKind, {...params,id,role,page:Number.isSafeInteger(page) && page > 0 ? page : 1})};
  }
  if (section === 'venues' || section === 'horses') {
    return id ? catalog(section === 'venues' ? 'venue' : 'horse', { id }) : catalog(section, params);
  }
  if (section === 'anime' || section === 'staff') {
    const defaultEpisodes = id && id !== 'anime-rttt' && (!params.section || params.section === 'episodes');
    const scope = section === 'staff' ? (id ? 'person' : 'people') :
      (unit ? 'unit' : defaultEpisodes ? 'work-episodes' : id ? 'work' : 'index');
    return catalog('anime', { scope, id: unit || id });
  }
  return null;
}

export function createCatalogList(deps, { name, loading, error, message }) {
  let revision = 0;
  let timer;
  let controller;
  function cancel() {
    revision++;
    clearTimeout(timer);
    controller?.abort();
    controller = null;
  }
  function schedule(isCurrent, run, delay = 180) {
    cancel();
    error.value = '';
    loading.value = true;
    timer = setTimeout(() => {
      if (isCurrent()) run();
      else loading.value = false;
    }, delay);
  }
  async function load(params, accept) {
    cancel();
    const request = revision;
    controller = new AbortController();
    const scopeIndex = params?.scope === 'index';
    const pathname = window.location.pathname;
    loading.value = true;
    error.value = '';
    try {
      const data = await deps.api.request(catalogPath(name, params), { signal: controller.signal });
      if (request !== revision || (!scopeIndex && pathname !== window.location.pathname)) return;
      if (!Array.isArray(data?.items)) throw new Error('Invalid catalog list');
      accept(data);
    } catch (failure) {
      if (request === revision && (scopeIndex || pathname === window.location.pathname) && failure.name !== 'AbortError') error.value = message;
    } finally {
      if (request === revision) {
        loading.value = false;
        controller = null;
      }
    }
  }
  return { load, schedule };
}
