'use strict';

const { categories, origin, kinds, topicKeys } = require('./public-catalog');
const { calendarBetween, calendarKeys } = require('./public-updates');
const { today } = require('../shared/business-date');
const collections = ['news',...Object.keys(kinds),'sessions','horses','birthdays','calendar'];
const extras = ['news/{id}/related','sessions/{id}/setlist','horses/{id}/pedigree','horses/{id}/races'];
const resources = [...collections,...collections.map(name => name + '/{id}'), ...extras,'categories','search','changes'];
const parameters = {
  page:'页码，从 1 开始', limit:'每页 1 到 50 条', q:'名称或标题关键词', category:'新闻分类 ID',
  topic:'类型:ID，例如 character:specialweek', from:'日期下限 YYYY-MM-DD', to:'日期上限 YYYY-MM-DD，日程和生日按区间逐年展开，单次最多 100 个自然年',
  cursor:'上次同步返回的 next_cursor，首次为 0', id:'资源 ID',
};
function schema() {
  const paths = {};
  for (const name of resources) {
    const params = name.includes('{id}') ? ['id'] : name === 'changes' ? ['cursor','limit'] :
      name === 'categories' ? [] : ['page','limit','q','from','to','topic',...(name === 'news' ? ['category'] : [])];
    paths['/' + name] = { get:{ summary:name, parameters:params.map(p => ({
      name:p, in:p === 'id' ? 'path' : 'query', required:p === 'id', description:parameters[p],
      schema:{type:['page','limit','cursor'].includes(p) ? 'integer' : 'string'},
    })), responses:{ 200:{ description:'公开资料', content:{'application/json':{schema:{type:'object'}}} },
      304:{description:'未修改'}, 400:{description:'参数错误'},404:{description:'资源不存在'},429:{description:'请稍后重试'} } } };
  }
  return { openapi:'3.0.3', info:{title:'赛马娘演出综合站 · 公开资料',version:'1.0.0'}, servers:[{url:origin + '/api/v1'}],paths };
}

const bad = () => ({ error:'参数无效',status:400 });
const missing = () => ({ error:'未找到公开资料',status:404 });
function integer(params, name, fallback) {
  const raw = params.get(name);
  return raw === null ? fallback : /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : -1;
}
function pageOf(rows, page, limit) {
  return { page, limit, total:rows.length, items:rows.slice((page - 1)*limit,page*limit) };
}
async function api(route, params, { updates, horseStore, newsTopics }) {
  if (route === '') return { resources, documentation:origin + '/zh-Hans/developers', openapi:origin + '/api/v1/openapi.json' };
  if (route === 'openapi.json') return schema();
  if (route === 'categories') return { items:categories.map(c => ({ id:c.value,title:c.label })) };
  const [type, id, section, ...rest] = route.split('/');
  if (rest.length || !resources.includes(type + (id ? '/{id}' : '') + (section ? '/' + section : ''))) return missing();
  const limit = integer(params,'limit',20), page = integer(params,'page',1), cursor = integer(params,'cursor',0);
  const q = (params.get('q') || '').trim().toLowerCase();
  const category = params.get('category'), topic = params.get('topic');
  const from = params.get('from'), to = params.get('to');
  const recurring = !id && (type === 'calendar' || type === 'birthdays') && from && to;
  if (limit < 1 || limit > 50 || page < 1 || cursor < 0 || q.length > 120 ||
    [from,to].some(d => d !== null && (!/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) ||
      new Date(d).toISOString().slice(0,10) !== d)) || (from && to && from > to) ||
    (recurring && Number(to.slice(0,4)) - Number(from.slice(0,4)) >= 100) ||
    (category && (type !== 'news' || !categories.some(c => c.value === category)))) return bad();
  const { data, changes } = await updates.snapshot();
  if (type === 'changes') {
    const rows = changes.filter(x => x.cursor > cursor);
    const items = rows.slice(0,limit);
    return { items, next_cursor:items.at(-1)?.cursor ?? cursor, has_more:rows.length > limit };
  }
  if (id) {
    const row = data[type].find(x => x.id === id || x.aliases?.includes(id));
    if (!row) return missing();
    if (!section) return row;
    if (section === 'setlist') return { id:row.id,items:row.setlist };
    if (section === 'related') {
      const related = await newsTopics.relatedArticles(/^\d+$/.test(id) ? 'official-' + id : id);
      const byId = new Map(data.news.map(n => [n.id,n]));
      const ids = new Set([...related.map(x => x.id),...data.news.filter(n => n.category === row.category).map(n => n.id),...byId.keys()]);
      return { items:[...ids].filter(key => key !== id && byId.has(key)).slice(0,3).map(key => byId.get(key)) };
    }
    const entry = await horseStore.detail(id);
    if (!entry) return missing();
    const { horse } = entry;
    return { id, items:section === 'pedigree' ? (horse.jbis_pedigree || []).map((x,i) =>
      ({ position:['父','父父','父母','母','母父','母母'][i], ja:x?.ja })) :
      (horse.races || []).map(({ date,track,race,place,distance,surface,jockey,time }) =>
        ({ date, track,race,place,distance,surface,jockey,time })) };
  }
  const types = type === 'search' ? collections.filter(x => !['calendar','birthdays','sessions'].includes(x)) : [type];
  const result = [];
  for (const group of types) for (const row of data[group]) {
    if (category && row.category !== category) continue;
    if (topic && !(group === 'calendar' ? calendarKeys(row) : topicKeys(group,row)).includes(topic)) continue;
    if (q && ![row.title,row.ja,row.en,row.summary,row.id].some(x => x?.toLowerCase().includes(q))) continue;
    if (!recurring && (from || to)) {
      const day = row.source_at ? today(new Date(row.source_at)) : row.date || row.birthdate;
      if (!day || from && day < from || to && day > to) continue;
    }
    result.push(type === 'search' ? { type:group, id:row.id, title:row.title, url:row.url, cover:row.cover } : row);
  }
  return pageOf(recurring ? calendarBetween(result,from,to) : result,page,limit);
}
module.exports = { api };
