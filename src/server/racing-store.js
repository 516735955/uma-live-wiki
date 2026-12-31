'use strict';
const fs = require('fs');
const path = require('path');
const SearchText = require('../shared/search-text.js');
const { racingKinds } = require('./editorial-overrides.js');
const KINDS = new Set(['events','races','people','farms','clubs','courses','cards','horses']);
const DIRECTORY_KINDS = new Set(['events','races','people','farms','clubs','courses']);
const INDEX_MISS = Symbol('indexed entity is absent');
const GRADE_ORDER = ['GI','GII','GIII','JpnI','JpnII','JpnIII','L','地方重赏','OP','特别赛','条件赛','新马·未胜利'];
const normalize = value => SearchText.normalize(value).replace(/骑师/g,'骑手').replace(/竞马场/g,'赛马场').replace(/(?:经营)?集团/g,'经营集团');
const own = (map, key) => map && typeof key === 'string' && Object.hasOwn(map,key) ? map[key] : null;
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);

function applyReference(item, kind, archive) {
  const record = own(archive?.records, kind + ':' + item.id);
  if (!record?.paragraphs?.length || item.paragraphs?.length ||
      !item.sources?.some(source => source.url === record.source)) return item;
  return { ...item, paragraphs: record.paragraphs };
}

function canonicalImageKey(url) {
  if (!url) return '';
  try {
    const u = new URL(url, 'https://uma.invalid');
    const cleanPath = decodeURIComponent(u.pathname).replace(/\/thumb\/(.+?)\/\d+px-[^/]+$/, '/$1').replace(/_\d+x\d+(?=\.[a-z]+$)/i, '');
    return (u.hostname === 'uma.invalid' ? '' : u.hostname.toLowerCase()) + cleanPath.toLowerCase() +
      (/\.(?:jpe?g|png|webp|gif|svg)$/i.test(cleanPath) ? '' : u.search);
  } catch {
    return String(url).split('?')[0].toLowerCase();
  }
}

function dedupeItemImages(item) {
  if (!item || !Array.isArray(item.images) || !item.images.length) return item;
  const seen = new Set();
  const deduped = [];
  for (const img of item.images) {
    if (!img || !img.url) continue;
    const key = canonicalImageKey(img.original || img.url);
    const urlKey = canonicalImageKey(img.url);
    if ((key && seen.has(key)) || (urlKey && seen.has(urlKey))) continue;
    if (key) seen.add(key);
    if (urlKey) seen.add(urlKey);
    deduped.push(img);
  }
  return { ...item, images: deduped };
}

function normalizeGradeValue(raw) {
  const g = String(raw || '').normalize('NFKC').trim();
  if (!g) return '';
  const u = g.toUpperCase();
  if (/^J[.・·-]?\s*G\s*(I{1,3}|[123])$/.test(u)) return 'J-G' + ({1:'I',2:'II',3:'III'}[u.slice(-1)] || u.match(/I+$/)[0]);
  if (/^(?:G\s*I|G1)$/.test(u)) return 'GI';
  if (/^(?:G\s*II|G2)$/.test(u)) return 'GII';
  if (/^(?:G\s*III|G3)$/.test(u)) return 'GIII';
  if (/^(?:JPN\s*I|JPN1)$/.test(u)) return 'JpnI';
  if (/^(?:JPN\s*II|JPN2)$/.test(u)) return 'JpnII';
  if (/^(?:JPN\s*III|JPN3)$/.test(u)) return 'JpnIII';
  if (u === 'L' || u === 'LISTED' || /表列/.test(g)) return 'L';
  if (/^(?:S[I1-3]+|SP[I1-3]+|M[1-3]|BG[1-3]|重賞|重赏)$/i.test(g) || /重赏|重賞/.test(g)) return '地方重赏';
  if (u === 'OP' || /公开|オープン/.test(g)) return 'OP';
  if (/新马|新馬|未胜利|未勝利|メイクデビュー/.test(g)) return '新马·未胜利';
  if (/1胜|2胜|3胜|500万|1000万|1600万|条件/.test(g)) return '条件赛';
  if (/特别|特別/.test(g)) return '特别赛';
  return g;
}

function inferEventGrade(item) {
  const direct = normalizeGradeValue(item.grade);
  if (direct) return direct;
  const latest = [...(item.records || [])].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0];
  if (latest) return normalizeGradeValue(latest.grade);
  const fromList = (item.grades || []).map(normalizeGradeValue).filter(Boolean);
  if (fromList.length) {
    fromList.sort((a, b) => (GRADE_ORDER.indexOf(a) + 1 || 99) - (GRADE_ORDER.indexOf(b) + 1 || 99));
    return fromList[0];
  }
  const fromRecords = (item.records || []).map(r => normalizeGradeValue(r.grade)).filter(Boolean);
  if (fromRecords.length) {
    fromRecords.sort((a, b) => (GRADE_ORDER.indexOf(a) + 1 || 99) - (GRADE_ORDER.indexOf(b) + 1 || 99));
    return fromRecords[0];
  }
  const title = [item.zh, item.ja, item.en, item.description].filter(Boolean).join(' ');
  if (/新马|新馬|未胜利|未勝利|メイクデビュー|Maiden/i.test(title)) return '新马·未胜利';
  if (/公开|オープン|Open|Listed/i.test(title)) return 'OP';
  if (/1胜|2胜|3胜|500万|1000万|1600万|条件|クラス/.test(title)) return '条件赛';
  if (/特别|特別/.test(title)) return '特别赛';
  return '';
}

// A reviewed supplement bridges the interval between a character announcement
// and the next full racing export. Never override a newer archive's results.
function promoteAwards(rows, extra) {
  if (!extra) return rows;
  return rows.map(row => {
    const id = own(extra.lookup, row.card_id)?.prototype_id;
    const horse = own(extra.items.horses, id);
    return horse ? {...row, horse_id:id, cid:horse.cid, photo:horse.photo, card_id:''} : row;
  });
}

async function loadRacingIndex(file, cardsFile, cardFile, indexName, additions) {
  const prefix = Buffer.alloc(64);
  await file.read(prefix, 0, prefix.length, 0);
  const version = /^\{"detail_version":(\d+),/.exec(prefix.toString())?.[1];
  if (!version) return null;
  const handle = cardFile || await fs.promises.open(cardsFile, 'r');
  try {
    await handle.read(prefix, 0, prefix.length, 0);
    if (!prefix.toString().startsWith('{"version":' + version + ',')) return null;
    const index = JSON.parse(await fs.promises.readFile(path.join(path.dirname(cardsFile), indexName), 'utf8'));
    if (String(index.version) !== version) return null;
    const extra = additions?.archive_version === index.version ? additions : null;
    if (extra) {
      index.extra = extra;
      if (cardFile) Object.assign(index.lookup ||= {}, extra.lookup);
      else if (index.hub) {
        for (const row of Object.values(extra.items.horses)) {
          if (!index.ranges.horses[row.id]) {
            const {id, zh, cid, photo, honors} = row;
            index.hub.horses.push({id, zh, cid, photo, honors});
          }
        }
        for (const kind of ['events', 'races']) {
          index.hub.counts[kind] += Object.keys(extra.items[kind] || {}).filter(id => !index.ranges[kind][id]).length;
        }
      }
    }
    return index;
  } finally { if (!cardFile) await handle.close(); }
}

async function readJsonRange(file, size, range) {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger)) return null;
  const [start, length] = range;
  if (start < 0 || length <= 0 || length > 64 * 1024 * 1024 || start + length > size) return null;
  const buffer = Buffer.alloc(length);
  let count = 0;
  while (count < length) {
    const { bytesRead } = await file.read(buffer, count, length - count, start + count);
    if (!bytesRead) return null;
    count += bytesRead;
  }
  return JSON.parse(buffer.toString('utf8'));
}

async function loadDirectory(filename, index, kind, signature) {
  const file = await fs.promises.open(filename, 'r');
  try {
    let value;
    if (index.directories) {
      const prefix = Buffer.alloc(64);
      await file.read(prefix, 0, prefix.length, 0);
      if (!prefix.toString().startsWith('{"version":' + index.version + ',')) return null;
      const { size } = await file.stat();
      value = {};
      // Race searches also match the names and aliases of the parent series.
      for (const key of kind === 'races' ? ['races', 'events'] : [kind]) {
        value[key] = await readJsonRange(file, size, index.directories[key]);
        if (!isMap(value[key])) return null;
      }
    } else {
      const legacy = JSON.parse(await file.readFile('utf8'));
      if (legacy.version !== index.version || !isMap(legacy.lists?.[kind])) return null;
      value = legacy.lists;
    }
    for (const key of Object.keys(value)) Object.assign(value[key], index.extra?.items[key]);
    return {signature, value, searchFields:new WeakMap(), facets:new Map(), directories:new Map()};
  } finally { await file.close(); }
}

class RacingStore {
  constructor(directory) {
    this.file = path.join(directory,'generated/racing','catalog.json');
    this.cardsFile = path.join(directory,'generated/racing','cards.json');
    this.additionsFile = path.join(directory, 'sources/horses/racing-additions.json');
    this.referenceFile = path.join(directory,'auto_update','overseas','history.json');
    this.referenceCache = null;
    this.snapshot = null;
    this.loading = null;
  }
  async additions() {
    try {
      const stat = await fs.promises.stat(this.additionsFile);
      const signature = ':' + stat.mtimeMs + ':' + stat.size;
      if (this.extra?.signature === signature) return this.extra;
      const value = JSON.parse(await fs.promises.readFile(this.additionsFile, 'utf8'));
      if (!isMap(value?.items?.horses) || !isMap(value.lookup) ||
          !Object.entries(value.items).every(([kind, rows]) => KINDS.has(kind) && isMap(rows) &&
            Object.entries(rows).every(([id, row]) => row?.id === id && row.kind === kind)))
        throw new Error('Invalid incremental racing results');
      return this.extra = {signature, value};
    } catch (error) {
      if (error.code === 'ENOENT') return {signature:''};
      console.error('[racing] Cannot read additional results:', error.message);
      return this.extra || {signature:''};
    }
  }
  async referenceData() {
    try {
      const stat = await fs.promises.stat(this.referenceFile);
      const signature = stat.mtimeMs + ':' + stat.size;
      if (this.referenceCache?.signature === signature) return this.referenceCache;
      const value = JSON.parse(await fs.promises.readFile(this.referenceFile, 'utf8'));
      if (!isMap(value) || !isMap(value.records)) throw new Error('Invalid racing reference snapshot');
      return this.referenceCache = {signature, value};
    } catch (error) {
      if (error.code === 'ENOENT') return this.referenceCache = {signature: 'missing', value: null};
      return this.referenceCache || {signature: 'invalid', value: null};
    }
  }
  async indexedDetail(kind, id, node = null) {
    const overview = kind === 'hub' || kind === 'awards';
    const directory = !id && DIRECTORY_KINDS.has(kind);
    if (this.snapshot || (!directory && !overview && ((!id && !node) || !KINDS.has(kind)))) return null;
    let file, cardFile;
    try {
      file = await fs.promises.open(this.file, 'r');
      if (kind === 'cards') cardFile = await fs.promises.open(this.cardsFile, 'r');
      const [catalog, cards] = await Promise.all([file.stat(), cardFile ? cardFile.stat() : fs.promises.stat(this.cardsFile)]);
      const additions = await this.additions();
      const signature = [catalog.mtimeMs,catalog.size,cards.mtimeMs,cards.size].join(':') + additions.signature;
      const slot = cardFile ? 'cardIndex' : 'detailIndex';
      let cache = this[slot];
      if (cache?.signature !== signature) {
        const name = cardFile ? 'card-index.json' : 'detail-index.json';
        cache = this[slot] = {signature, pending:loadRacingIndex(file, this.cardsFile, cardFile, name, additions.value)};
      }
      let index;
      try { index = await cache.pending; } catch (error) {
        if (this[slot] === cache) delete this[slot];
        throw error;
      }
      if (directory) {
        if (!index) return null;
        cache.directories ||= new Map();
        if (!cache.directories.has(kind)) {
          const filename = path.join(path.dirname(this.file), 'directory-index.json');
          cache.directories.set(kind, loadDirectory(filename, index, kind, signature));
        }
        try {
          const result = await cache.directories.get(kind);
          if (!result) cache.directories.delete(kind);
          return result;
        } catch (error) {
          cache.directories.delete(kind);
          throw error;
        }
      }
      if (kind === 'hub') return index?.hub ? {value:index.hub,signature,index} : null;
      if (kind === 'awards' && cache.awards) return {value:cache.awards,signature};
      if (kind === 'cards') {
        const entry = own(index?.lookup, node || id);
        if (entry?.prototype_id) return {build_id:signature, prototype_id:entry.prototype_id};
        if (node && !entry?.horse_id) return isMap(index?.lookup) ? INDEX_MISS : null;
        if (node) id = entry.horse_id;
      }
      const aliases = cardFile ? index?.aliases : own(index?.aliases, kind);
      const canonical = own(aliases, id) || id;
      const addition = own(index?.extra?.items[kind], canonical);
      if (addition && addition.id === canonical && addition.kind === kind) return {build_id:signature, item:addition};
      const ranges = own(index?.ranges, kind);
      if (id && isMap(ranges) && !Object.hasOwn(ranges, canonical)) {
        if (kind !== 'horses') return INDEX_MISS;
        if (!isMap(index.legacy_cards)) return null;
        const redirect = own(index.legacy_cards, id);
        return redirect ? {build_id:signature, ...redirect} : INDEX_MISS;
      }
      const range = kind === 'awards' ? index?.sections?.awards : own(ranges, canonical);
      const item = await readJsonRange(cardFile || file, (cardFile ? cards : catalog).size, range);
      if (kind === 'awards') {
        if (!Array.isArray(item) || !item.length) return null;
        const value = {japan_honors:promoteAwards(item, index.extra)};
        cache.awards = value;
        return {value,signature};
      }
      return item?.id === canonical && (kind === 'cards' || item.kind === kind) ? {build_id:signature,item} : null;
    } catch { return null; } finally {
      if (cardFile) await cardFile.close();
      if (file) await file.close();
    }
  }
  async read() {
    try {
      const stat = await fs.promises.stat(this.file);
      const cardsStat = await fs.promises.stat(this.cardsFile).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      const additions = await this.additions();
      const signature = stat.mtimeMs + ':' + stat.size + (cardsStat ? ':' + cardsStat.mtimeMs + ':' + cardsStat.size : '') + additions.signature;
      if (this.snapshot?.signature === signature) return this.snapshot;
      if(this.loading?.signature===signature)return await this.loading.promise;
      const pending={signature,promise:null};
      pending.promise=fs.promises.readFile(this.file,'utf8').then(async text=>{
        const value=JSON.parse(text);
        if (value.cards_file) {
          if (value.cards_file !== 'cards.json') throw new Error('Invalid racing cards file');
          const cards = JSON.parse(await fs.promises.readFile(this.cardsFile, 'utf8'));
          if (cards.version !== value.cards_version || !isMap(cards.items)) throw new Error('Invalid racing cards version');
          value.cards = cards.items;
        }
        if (!isMap(value) || ![...KINDS].every(kind => isMap(value[kind]) && Object.entries(value[kind]).every(([id,row]) => isMap(row) && row.id === id))) throw new Error('Invalid racing catalog');
        const extra = additions.value;
        if (extra && extra.archive_version === value.detail_version) {
          for (const [kind, rows] of Object.entries(extra.items)) Object.assign(value[kind], rows);
          Object.assign(value.lookup ||= {}, extra.lookup);
          if (value.japan_honors) value.japan_honors = promoteAwards(value.japan_honors, extra);
        }
        const snapshot={signature,value,searchFields:new WeakMap(),facets:new Map(),directories:new Map()};
        if(this.loading===pending || !this.snapshot)this.snapshot=snapshot;
        return snapshot;
      });
      this.loading=pending;
      try{return await pending.promise;}finally{if(this.loading===pending)this.loading=null;}
    } catch (error) { if (this.snapshot) return this.snapshot; throw error; }
  }
  async hubNameMap(signature, index) {
    if (this.hubNames?.signature === signature) return this.hubNames.map;
    const map = new Map();
    const dirFile = path.join(path.dirname(this.file), 'directory-index.json');
    try {
      for (const kind of ['people', 'farms']) {
        const dir = index ? await loadDirectory(dirFile, index, kind, signature) : null;
        const rows = dir?.value?.[kind] || {};
        for (const [id, row] of Object.entries(rows)) {
          if (row && (row.zh || row.ja)) map.set(kind + ':' + id, row.zh || row.ja);
        }
      }
      this.hubNames = { signature, map };
    } catch {
      /* fall back to existing inline labels */
    }
    return map;
  }

  editedDirectory(snapshot, editorial, state) {
    const rows = state?.rows.filter(row => Object.values(racingKinds).includes(row.kind));
    if (!rows?.length) return snapshot;
    if (snapshot.edited?.revision === state.revision) return snapshot.edited;
    const value = { ...snapshot.value };
    for (const [kind, entityKind] of Object.entries(racingKinds)) {
      const ids = new Set(rows.filter(row => row.kind === entityKind).map(row => row.entity));
      if (!ids.size || !isMap(value[kind])) continue;
      const edited = { ...value[kind] };
      for (const id of ids) {
        const item = own(edited, id);
        if (item) edited[id] = editorial.apply(entityKind, item, id, state);
      }
      value[kind] = edited;
    }
    return snapshot.edited = { value, signature: snapshot.signature, revision: state.revision,
      searchFields: new WeakMap(), facets: new Map(), directories: new Map() };
  }

  async query(params, { editorial = this.editorial, state = editorial?.snapshot() } = {}) {
    const kind = params.get('kind') || 'events';
    if (!KINDS.has(kind) && kind !== 'hub' && kind !== 'awards') return null;
    if ((kind === 'horses' || kind === 'cards') && !params.get('id') && !(kind === 'cards' && params.get('node'))) return null;
    const year = kind === 'races' && /^\d{4}$/.test(params.get('year')) ? params.get('year') : '';
    const entityKind = own(racingKinds, kind);
    const references = params.get('id') && ['people', 'farms', 'clubs', 'courses'].includes(kind)
      ? await this.referenceData() : null;
    const detailVersion = signature => references?.value ? signature + ':' + references.signature : signature;
    const prepareItem = item => {
      if (references?.value) item = applyReference(item, kind, references.value);
      const edited = entityKind ? editorial?.apply(entityKind, item, item.id, state) : null;
      const detail = dedupeItemImages(edited || item);
      return kind === 'events' && !detail.grade ? { ...detail, grade: inferEventGrade(detail) } : detail;
    };
    const direct = await this.indexedDetail(kind, params.get('id'), kind === 'cards' ? params.get('node') : null);
    if (direct === INDEX_MISS) return null;
    if (direct?.prototype_id || direct?.card_id || direct?.race_id) return direct;
    if (direct?.item) return { ...direct, build_id: detailVersion(direct.build_id), item: prepareItem(direct.item) };
    const snapshot = direct || await this.read();
    const {value,signature,searchFields,facets,directories} = !params.get('id') && DIRECTORY_KINDS.has(kind)
      ? this.editedDirectory(snapshot, editorial, state) : snapshot;

    if (kind === 'hub') {
      const horses = Object.values(value.horses || {});
      const eventsCount = value.counts?.events ?? Object.keys(value.events || {}).length;
      const racesCount = value.counts?.races ?? Object.keys(value.races || {}).length;
      const people = Object.values(value.people || {});
      const farms = Object.values(value.farms || {});
      const clubs = Object.values(value.clubs || {});
      const courses = Object.values(value.courses || {});
      const jockeys = people.filter(p => (p.roles || []).includes('jockey'));
      const trainers = people.filter(p => (p.roles || []).includes('trainer'));
      const honorsList = value.japan_honors || [];
      let awardsTotal = honorsList.length;
      let awardsOnly = honorsList.filter(x => x.category === 'award').length;
      let hallsCount = honorsList.filter(x => x.category === 'hall').length;
      if (!awardsTotal) {
        for (const h of horses) {
          for (const hn of (h.honors || [])) if (hn.category === 'award' || hn.category === 'hall') awardsTotal++;
        }
      }
      const needNames = people.some(p => !p.zh) || farms.some(f => !f.zh);
      const nameMap = needNames ? await this.hubNameMap(signature, snapshot.index) : new Map();
      const labelOf = (kind, row) => row?.zh || nameMap.get(kind + ':' + row?.id) || row?.ja || row?.id || '';
      const pickPool = (list, preferIds) => {
        const out = [];
        for (const id of preferIds) {
          const found = list.find(x => x.id === id && x.photo);
          if (found) out.push(found);
        }
        return out.length ? out : list.filter(x => x.photo);
      };
      const slot = Math.floor(Date.now() / 3600000);
      const at = (pool, offset) => pool.length ? pool[(slot + offset) % pool.length] : null;
      const horsePool = pickPool(horses, ['pay_the_butler', 'bonecrusher', 'moon_madness', 'my_big_boy']);
      const coursePool = pickPool(courses, [
        'course-ランドウィック', 'course-ベルモントパーク', 'course-エラズリー', 'course-メゾンラフィット',
        'course-フランクフルト', 'course-リッカートン', 'course-ハリウッドパーク', 'course-フィラデルフィアパーク',
      ]);
      const jockeyPool = pickPool(jockeys, ['person-geraldmosse', 'person-ericlegrix', 'person-dominiqueboeuf', 'person-h.カスティーヨjr.']);
      const trainerPool = pickPool(trainers, ['person-l.カミーチ', 'person-c.ヘッド', 'person-j.ハモンド', 'person-g.ハーウッド']);
      const farmPool = pickPool(farms, ['farm-0000000266', 'farm-9090054410', 'farm-0000001214', 'farm-0000000810']);
      const seenSlide = new Set();
      const addSlide = (item, kind, role, tag) => {
        if (!item || !item.photo) return null;
        const key = kind + ':' + item.id;
        if (seenSlide.has(key)) return null;
        seenSlide.add(key);
        const row = { kind, id: item.id, zh: labelOf(kind, item), photo: item.photo, tag };
        if (role) row.role = role;
        if (item.cid) row.cid = item.cid;
        return row;
      };
      const horseSlide = (item) => addSlide(item, 'horses', '', item?.honors?.find(x => x.featured)?.title || '原型马');
      const courseSlide = (item) => addSlide(item, 'courses', '', (item?.country ? item.country + ' · ' : '') + '赛马场');
      const showcase = [
        horseSlide(at(horsePool, 0)),
        courseSlide(at(coursePool, 0)),
        addSlide(at(jockeyPool, 0), 'people', 'jockey', '骑手'),
        addSlide(at(farmPool, 0), 'farms', '', '牧场'),
        courseSlide(at(coursePool, 1)),
        addSlide(at(trainerPool, 0), 'people', 'trainer', '调教师'),
      ].filter(Boolean);
      const usedInCarousel = new Set(showcase.map(s => s.kind + ':' + s.id));
      const coverOf = (list, kind, preferIds = []) => {
        const fresh = preferIds.filter(id => !usedInCarousel.has(kind + ':' + id));
        for (const id of [...fresh, ...preferIds]) { const found = list.find(x => x.id === id && x.photo); if (found) return found; }
        return list.find(x => x.photo);
      };
      const coverRows = {
        horses: coverOf(horses, 'horses', ['moon_madness', 'pay_the_butler', 'bonecrusher', 'naritatoproad', 'tokaiteio']),
        events: coverOf(courses, 'courses', ['course-エラズリー', 'course-フランクフルト', 'course-リッカートン', 'course-ランドウィック', 'course-105']),
        awards: coverOf(horses, 'horses', ['bonecrusher', 'moon_madness', 'symbolirudolf', 'deepimpact']),
        jockeys: coverOf(jockeys, 'people', ['person-ericlegrix', 'person-dominiqueboeuf', 'person-geraldmosse', 'person-武豊']),
        trainers: coverOf(trainers, 'people', ['person-c.ヘッド', 'person-j.ハモンド', 'person-l.カミーチ', 'person-藤沢和雄']),
        courses: coverOf(courses, 'courses', ['course-メゾンラフィット', 'course-フランクフルト', 'course-ハリウッドパーク', 'course-108']),
        farms: coverOf(farms, 'farms', ['farm-9090054410', 'farm-0000001214', 'farm-0000000266', 'farm-0000002856']),
        clubs: coverOf(clubs, 'clubs', ['darley-japan', 'tokyo-thoroughbred', 'dmm', 'silk']),
      };
      return {
        build_id: signature + ':h' + slot,
        showcase,
        counts: {
          horses: horses.length,
          events: eventsCount,
          races: racesCount,
          awards: awardsTotal,
          awards_only: awardsOnly || awardsTotal,
          halls: hallsCount,
          jockeys: jockeys.length,
          trainers: trainers.length,
          courses: courses.length,
          farms: farms.length,
          clubs: clubs.length,
        },
        covers: Object.fromEntries(Object.entries(coverRows).map(([key, row]) => [key, row?.photo || ''])),
        cover_tints: Object.fromEntries(Object.entries(coverRows).filter(([, row]) => row?.cover_tint)
          .map(([key, row]) => [key, row.cover_tint])),
      };
    }

    if (kind === 'awards') {
      const entries = [...(value.japan_honors || [])];
      for (const h of entries.length ? [] : Object.values(value.horses || {})) {
        for (const hn of (h.honors || [])) {
          if (hn.category !== 'award' && hn.category !== 'hall') continue;
          if (!/JRA|NAR|启众社|优骏奖|日本中央/.test(hn.definition || '') && /卡地亚|英国|新西兰/.test(hn.definition || '')) continue;
          const years = Array.isArray(hn.years) && hn.years.length ? hn.years : (hn.period ? [Number(String(hn.period).match(/\d{4}/)?.[0])].filter(Boolean) : []);
          for (const year of (years.length ? years : [0])) {
            entries.push({
              key: `${h.id}:${hn.id}:${year}`,
              horse_id: h.id,
              horse_zh: h.zh,
              cid: h.cid || '',
              photo: h.photo || '',
              category: hn.category,
              title: hn.title,
              year,
              definition: hn.definition || '',
            });
          }
        }
      }
      entries.sort((a, b) => (b.year || 0) - (a.year || 0) || (a.title === '年度代表马' ? -1 : b.title === '年度代表马' ? 1 : 0) || a.horse_zh.localeCompare(b.horse_zh, 'zh-Hans'));
      const years = [...new Set(entries.filter(e => e.category === (params.get('category') || 'award')).map(e => e.year).filter(Boolean))].sort((a, b) => b - a);
      const titles = [...new Set(entries.filter(e => e.category === 'award').map(e => e.title))].sort((a, b) => a.localeCompare(b, 'zh-Hans'));
      const orgOrder = ['JRA 奖', 'NAR 大奖', '优骏奖', '启众社奖'];
      const orgs = [...new Set(entries.filter(e => e.category === 'award').map(e => e.organization).filter(Boolean))]
        .sort((a, b) => (orgOrder.indexOf(a) + 1 || 99) - (orgOrder.indexOf(b) + 1 || 99));
      const counts = {
        award: entries.filter(e => e.category === 'award').length,
        hall: entries.filter(e => e.category === 'hall').length,
        years: new Set(entries.filter(e => e.category === 'award').map(e => e.year).filter(Boolean)).size,
      };
      return { build_id: signature, items: entries, total: entries.length, years, titles, orgs, counts };
    }

    if (!KINDS.has(kind)) return null;
    const all = value[kind] || {};
    if(kind==='cards' && params.get('node')) {
      const node=own(value.lookup,params.get('node')), item=own(all,node?.horse_id);
      return node?.prototype_id ? {build_id:signature,prototype_id:node.prototype_id} : item ? {build_id:signature,item} : null;
    }
    const id = params.get('id');
    if (id) {
      const node=own(value.lookup,id);
      if(kind==='cards' && node?.prototype_id)return {build_id:signature,prototype_id:node.prototype_id};
      const aliasMaps={cards:value.card_aliases,people:value.people_aliases,events:value.event_aliases,races:value.race_aliases};
      const item=own(all,id) || own(all,own(aliasMaps[kind],id));
      if (item) return {build_id:detailVersion(signature),item:prepareItem(item)};
      if(kind==='horses' && own(value.legacy_cards,id))return {build_id:signature,...own(value.legacy_cards,id)};
      return null;
    }
    if (kind === 'cards' || kind === 'horses') return null;
    const q = normalize(params.get('q'));
    const queryTerms=(kind==='races'?q.replace(/(\d{4})年?/g,' $1 '):q).trim().split(/\s+/).map(SearchText.variants);
    const role = params.get('role');
    const filters = ['country','region','grade','surface','distance','type','status','affiliation'];
    const surfaceAliases = {'芝':'草地','TURF':'草地','ダ':'泥地','ダート':'泥地','DIRT':'泥地','障':'障碍','オールウェザー':'人工赛道','全天候':'人工赛道'};
    const fieldValues=(item,key)=>{
      if(key==='surface' && item.surfaces)return item.surfaces;
      if(key==='grade') {
        if (kind === 'events') return [inferEventGrade(item)];
        if (item.grades) return item.grades.map(normalizeGradeValue).filter(Boolean);
        return item.grade ? [normalizeGradeValue(item.grade)] : [];
      }
      if(key==='status' && item.identities)return Object.entries(item.identities).filter(([identity])=>!role||identity===role)
        .flatMap(([,profile])=>profile.status?[profile.status]:item.status?[item.status]:[]);
      if(key==='affiliation')return Object.entries(item.identities||{}).filter(([identity])=>!role||identity===role)
        .flatMap(([,profile])=>(profile.facts||item.facts||[]).filter(([label])=>label==='所属').map(([,value])=>value));
      return item[key]?[item[key]]:[];
    };
    const indexedNames = new Map();
    const matchesQuery = item => {
      if (!q) return true;
      let index = searchFields.get(item);
      if (index === undefined) {
        const series = kind === 'races' ? own(value.events,item.event_id) : null;
        const names = [item.zh,item.ja,item.en,item.date,item.type,series?.zh,series?.ja,series?.en,
          ...(item.roles||[]).map(role=>role==='jockey'?'骑手':'调教师'),
          ...(item.aliases||[]),...(series?.aliases||[]),...(item.search_names||[])];
        index = names.filter(Boolean).map(name => {
          if (!indexedNames.has(name)) indexedNames.set(name, SearchText.fields(normalize(name)));
          return indexedNames.get(name);
        }).filter(Boolean).join(' ');
        searchFields.set(item, index);
      }
      return queryTerms.every(variants => variants.some(term => term && index.includes(term)));
    };
    const byName = kind !== 'races' && params.get('sort') === 'name';
    const sortKey = kind + (byName ? ':name' : '');
    let directory = directories.get(sortKey);
    if (!directory) {
      directory = Object.values(all);
      const collator = new Intl.Collator('zh-Hans');
      if (kind === 'races') directory.sort((a,b) => String(b.date).localeCompare(String(a.date)) || (a.number||0)-(b.number||0));
      else directory.sort((a,b) => (byName ? 0 : (a.order??99999)-(b.order??99999)) || collator.compare(String(a.zh),String(b.zh)));
      directories.set(sortKey, directory);
    }
    const activeFilters = filters.filter(key => params.get(key)).map(key => {
      const selected = params.get(key);
      return [key, key === 'surface' && Object.hasOwn(surfaceAliases,selected) ? surfaceAliases[selected] : selected];
    });
    const rows = q || year || role || activeFilters.length ? directory.filter(item => (!year || item.date?.startsWith(year+'-')) && matchesQuery(item) &&
      (!role || (item.roles||[]).includes(role)) && activeFilters.every(([key,selected]) =>
        fieldValues(item,key).some(value => String(value) === selected))) : directory;
    const total = rows.length, pageSize = Math.min(100,Math.max(1,parseInt(params.get('page_size'),10)||30));
    const page = Math.min(Math.max(1,Math.ceil(total/pageSize)),Math.max(1,parseInt(params.get('page'),10)||1));
    const items = rows.slice((page-1)*pageSize,page*pageSize).map(item => {
      const {records,entrants,honors,achievements,combinations,relations,pedigree,visits,images,sources,facts,paragraphs,related_horses,identities,major_wins,links,...summary} = item;
      const profile = identities?.[role] || item;
      const selectedFacts = profile.facts || facts || [];
      const effectiveGrade = kind === 'events' ? inferEventGrade(item) : (summary.grade || '');
      return {...summary,
        grade: effectiveGrade,
        affiliation:selectedFacts.find(([label])=>label==='所属')?.[1] || '',
        function:selectedFacts.find(([label])=>label==='职能')?.[1] || '',
        grade_label:selectedFacts.find(([label,value])=>/^级别/.test(label) && value===item.grade)?.[0] || '',
        status:profile.status || summary.status || '',
        related_names:(profile.related_horses || related_horses || []).map(horse=>horse.zh),
      };
    });
    const sortFilterValues = (key, vals) => {
      if (key === 'grade') return vals.sort((a, b) => (GRADE_ORDER.indexOf(a) + 1 || 99) - (GRADE_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b, 'zh-Hans'));
      return vals.sort();
    };
    const facetKey = JSON.stringify([kind,role || '']);
    let options = facets.get(facetKey);
    if (!options) {
      const candidates = role ? directory.filter(item => (item.roles || []).includes(role)) : directory;
      options = Object.fromEntries(filters.map(key => [key,sortFilterValues(key,[...new Set(candidates.flatMap(item=>fieldValues(item,key)))])]));
      if (candidates.length) facets.set(facetKey, options);
    }
    return {build_id:signature,items,total,page,page_size:pageSize,filters:options};
  }
  async metadata(pathname) {
    const url=new URL(pathname,'https://umamusumelivewiki.top');
    const match=url.pathname.match(/^\/zh-Hans\/database\/(race-series|races|racing-people|farms|clubs|racecourses|horses|jockeys|trainers)\/([^/]+)\/?$/);
    if(!match)return null;
    const kinds={'race-series':'events',races:'races','racing-people':'people',farms:'farms',clubs:'clubs',racecourses:'courses',horses:'horses',jockeys:'people',trainers:'people'};
    const kind=kinds[match[1]], id=decodeURIComponent(match[2]);
    const result = await this.query(new URLSearchParams({kind,id}));
    const item = result?.item;
    if(!item)return null;
    const requestedRole=url.searchParams.get('role')||(match[1]==='trainers'?'trainer':match[1]==='jockeys'?'jockey':'');
    const acceptedRoles=kind==='people' ? item.roles || [] : [];
    const role=acceptedRoles.includes(requestedRole) ? requestedRole : acceptedRoles[0] || '';
    const profile=item.identities?.[role]?{...item,...item.identities[role]}:item;
    const canonicalSegment = kind === 'people' ? 'racing-people' : match[1];
    const canonicalPath = '/zh-Hans/database/' + canonicalSegment + '/' + encodeURIComponent(item.id);
    const labels={events:'赛事',races:'比赛',people:role==='trainer'?'调教师':role==='jockey'?'骑手':'人物',farms:'牧场',clubs:'俱乐部',courses:'赛马场',horses:'原型马'};
    return {title:[kind==='races'?item.date:'',item.zh,labels[kind],'赛马娘演出综合站'].filter(Boolean).join(' · '),
      description:profile.description || (profile.facts||[]).slice(0,5).map(row=>row.join('：')).join('；'),
      image:profile.photo || profile.images?.[0]?.url || '',url:url.origin+canonicalPath+(role?'?role='+encodeURIComponent(role):'')};
  }
}
module.exports = {RacingStore};
