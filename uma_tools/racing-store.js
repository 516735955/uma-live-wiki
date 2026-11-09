'use strict';
const fs = require('fs');
const path = require('path');
const SearchText = require('./search-text');
const KINDS = new Set(['events','races','people','farms','clubs','courses','cards','horses']);
const normalize = value => SearchText.normalize(value).replace(/骑师/g,'骑手').replace(/竞马场/g,'赛马场').replace(/(?:经营)?集团/g,'经营集团');
const own = (map, key) => map && typeof key === 'string' && Object.hasOwn(map,key) ? map[key] : null;
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);

class RacingStore {
  constructor(directory) { this.file = path.join(directory,'racing','catalog.json'); this.snapshot = null; this.loading = null; }
  async read() {
    try {
      const stat = await fs.promises.stat(this.file), signature = stat.mtimeMs + ':' + stat.size;
      if (this.snapshot?.signature === signature) return this.snapshot;
      if(this.loading?.signature===signature)return await this.loading.promise;
      const pending={signature,promise:null};
      pending.promise=fs.promises.readFile(this.file,'utf8').then(text=>{
        const value=JSON.parse(text);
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
    if (!KINDS.has(kind)) return null;
    const {value,signature} = await this.read(), all = value[kind] || {};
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
      if(item)return {build_id:signature,item};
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
      if(key==='grade' && item.grades)return item.grades;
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
      return {...summary,
        affiliation:selectedFacts.find(([label])=>label==='所属')?.[1] || '',
        function:selectedFacts.find(([label])=>label==='职能')?.[1] || '',
        grade_label:selectedFacts.find(([label,value])=>/^级别/.test(label) && value===item.grade)?.[0] || '',
        status:profile.status || summary.status || '',
        related_names:(profile.related_horses || related_horses || []).map(horse=>horse.zh),
      };
    });
    return {build_id:signature,items,total,page,page_size:pageSize,filters:Object.fromEntries(filters.map(key => [key,[...new Set(Object.values(all).filter(item=>!role||(item.roles||[]).includes(role)).flatMap(item=>fieldValues(item,key)))].sort()]))};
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
