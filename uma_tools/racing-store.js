'use strict';
const fs = require('fs');
const path = require('path');
const SearchText = require('./search-text');
const KINDS = new Set(['events','races','people','farms','clubs','courses','cards','horses']);
const GRADE_ORDER = ['GI','GII','GIII','JpnI','JpnII','JpnIII','L','地方重赏','OP','特别赛','条件赛','新马·未胜利'];
const normalize = value => SearchText.normalize(value).replace(/骑师/g,'骑手').replace(/竞马场/g,'赛马场').replace(/(?:经营)?集团/g,'经营集团');
const own = (map, key) => map && typeof key === 'string' && Object.hasOwn(map,key) ? map[key] : null;
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);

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

class RacingStore {
  constructor(directory) { this.file = path.join(directory,'racing','catalog.json'); this.cardsFile = path.join(directory,'racing','cards.json'); this.snapshot = null; this.loading = null; }
  async read() {
    try {
      const stat = await fs.promises.stat(this.file);
      const cardsStat = await fs.promises.stat(this.cardsFile).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      const signature = stat.mtimeMs + ':' + stat.size + (cardsStat ? ':' + cardsStat.mtimeMs + ':' + cardsStat.size : '');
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
        const snapshot={signature,value};
        if(this.loading===pending || !this.snapshot)this.snapshot=snapshot;
        return snapshot;
      });
      this.loading=pending;
      try{return await pending.promise;}finally{if(this.loading===pending)this.loading=null;}
    } catch (error) { if (this.snapshot) return this.snapshot; throw error; }
  }
  async query(params) {
    const kind = params.get('kind') || 'events';
    const {value,signature} = await this.read();

    if (kind === 'hub') {
      const horses = Object.values(value.horses || {});
      const events = Object.values(value.events || {});
      const people = Object.values(value.people || {});
      const farms = Object.values(value.farms || {});
      const clubs = Object.values(value.clubs || {});
      const courses = Object.values(value.courses || {});
      const jockeys = people.filter(p => (p.roles || []).includes('jockey'));
      const trainers = people.filter(p => (p.roles || []).includes('trainer'));
      let awardsTotal = 0;
      for (const h of horses) {
        for (const hn of (h.honors || [])) if (hn.category === 'award' || hn.category === 'hall') awardsTotal++;
      }
      if (value.japan_honors?.length) awardsTotal = value.japan_honors.length;
      const showcase = [
        ...horses.filter(h => h.photo && (h.honors || []).some(x => x.featured)).slice(0, 8).map(h => ({
          kind: 'horses', id: h.id, zh: h.zh, photo: h.photo, tag: h.honors.find(x => x.featured)?.title || '名马档案', cid: h.cid || '',
        })),
        ...courses.filter(c => c.photo && c.country === '日本').slice(0, 4).map(c => ({
          kind: 'courses', id: c.id, zh: c.zh, photo: c.photo, tag: '日本赛马场',
        })),
      ];
      const coverOf = (list, preferIds = []) => {
        for (const id of preferIds) { const found = list.find(x => x.id === id && x.photo); if (found) return found.photo; }
        return list.find(x => x.photo)?.photo || '';
      };
      return {
        build_id: signature,
        showcase,
        counts: {
          horses: horses.length,
          events: events.length,
          awards: awardsTotal,
          jockeys: jockeys.length,
          trainers: trainers.length,
          courses: courses.length,
          farms: farms.length,
          clubs: clubs.length,
        },
        covers: {
          horses: coverOf(horses, ['naritatoproad', 'tokaiteio', 'oguricap']),
          events: coverOf(courses, ['course-105', 'course-108', 'course-106']),
          awards: coverOf(horses, ['symbolirudolf', 'deepimpact', 'mejiroramonu']),
          jockeys: coverOf(jockeys, ['person-武豊', 'person-C.ルメール']),
          trainers: coverOf(trainers, ['person-藤沢和雄', 'person-矢作芳人']),
          courses: coverOf(courses, ['course-108', 'course-105']),
          farms: coverOf(farms, ['farm-0000002856', 'lake-villa']),
          clubs: coverOf(clubs, ['silk', 'sunday', 'carrot']),
        },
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
      return { build_id: signature, items: entries, total: entries.length, years, titles };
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
      let item=own(all,id) || own(all,own(aliasMaps[kind],id));
      if(item) {
        item = dedupeItemImages(item);
        if (kind === 'events' && !item.grade) item = { ...item, grade: inferEventGrade(item) };
        return {build_id:signature,item};
      }
      if(kind==='horses' && own(value.legacy_cards,id))return {build_id:signature,...own(value.legacy_cards,id)};
      return null;
    }
    if (kind === 'cards' || kind === 'horses') return null;
    const q = normalize(params.get('q'));
    const queryTerms=(kind==='races'?q.replace(/(\d{4})年?/g,' $1 '):q).trim().split(/\s+/);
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
    const matchesQuery = item => {
      if (!q) return true;
      const series = kind === 'races' ? own(value.events,item.event_id) : null;
      const names = [item.zh,item.ja,item.en,item.date,item.type,series?.zh,series?.ja,series?.en,
        ...(item.roles||[]).map(role=>role==='jockey'?'骑手':'调教师'),
        ...(item.aliases||[]),...(series?.aliases||[]),...(item.search_names||[])].map(normalize);
      return queryTerms.every(term=>SearchText.includes(names,term));
    };
    let rows = Object.values(all).filter(item => matchesQuery(item) &&
      (!role || (item.roles||[]).includes(role)) && filters.every(key => !params.get(key) || fieldValues(item,key).some(value=>String(value)===(key==='surface'?(surfaceAliases[params.get(key)]||params.get(key)):params.get(key)))));
    const sort = params.get('sort');
    if (kind === 'races') rows.sort((a,b) => String(b.date).localeCompare(String(a.date)) || (a.number||0)-(b.number||0));
    else rows.sort((a,b) => sort === 'name' ? String(a.zh).localeCompare(String(b.zh),'zh-Hans') : (a.order??99999)-(b.order??99999) || String(a.zh).localeCompare(String(b.zh),'zh-Hans'));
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
    return {build_id:signature,items,total,page,page_size:pageSize,filters:Object.fromEntries(filters.map(key => [key,sortFilterValues(key,[...new Set(Object.values(all).filter(item=>!role||(item.roles||[]).includes(role)).flatMap(item=>fieldValues(item,key)))])]))};
  }
  async metadata(pathname) {
    const url=new URL(pathname,'https://umamusumelivewiki.top');
    const match=url.pathname.match(/^\/zh-Hans\/database\/(race-series|races|racing-people|farms|clubs|racecourses|horses|jockeys|trainers)\/([^/]+)\/?$/);
    if(!match)return null;
    const kinds={'race-series':'events',races:'races','racing-people':'people',farms:'farms',clubs:'clubs',racecourses:'courses',horses:'horses',jockeys:'people',trainers:'people'};
    const kind=kinds[match[1]], {value}=await this.read(),id=decodeURIComponent(match[2]);
    const aliases={people:value.people_aliases,races:value.race_aliases,events:value.event_aliases};
    const item=own(value[kind],id) || own(value[kind],own(aliases[kind],id));
    if(!item)return null;
    const role=url.searchParams.get('role')||(match[1]==='trainers'?'trainer':match[1]==='jockeys'?'jockey':'');
    const profile=item.identities?.[role]?{...item,...item.identities[role]}:item;
    const labels={events:'赛事',races:'比赛',people:role==='trainer'?'调教师':role==='jockey'?'骑手':'人物',farms:'牧场',clubs:'俱乐部',courses:'赛马场',horses:'原型马'};
    return {title:[kind==='races'?item.date:'',item.zh,labels[kind],'赛马娘演出综合站'].filter(Boolean).join(' · '),
      description:profile.description || (profile.facts||[]).slice(0,5).map(row=>row.join('：')).join('；'),
      image:profile.photo || profile.images?.[0]?.url || '',url:url.origin+url.pathname+(role?'?role='+encodeURIComponent(role):'')};
  }
}
module.exports = {RacingStore};
