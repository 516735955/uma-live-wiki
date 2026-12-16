'use strict';

const { createHash } = require('node:crypto');
const { isIP } = require('node:net');
const { categories, kinds, topicKeys } = require('./public-catalog');
const { calendarKeys } = require('./public-updates');
const { feed, calendar } = require('./subscription-formats');
const { api } = require('./open-api');

const calendars = { events:'演出与活动', programmes:'官方节目', releases:'专辑发行', birthdays:'角色与声优生日', all:'综合日历' };

function createHandler(deps) {
  const counts = new Map();
  let minute;
  return async function handle(req,res,path,params) {
    const privateLink = path.startsWith('/calendar/private/');
    const headers = { 'X-Content-Type-Options':'nosniff', 'Cache-Control':'private, no-store' };
    if (!privateLink) headers['Access-Control-Allow-Origin'] = '*';
    function respond(code, content, mime = 'application/json') {
      const body = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content));
      headers['Content-Type'] = mime + '; charset=utf-8';
      if (!privateLink && code === 200) {
        headers['Cache-Control'] = 'public, max-age=60, must-revalidate';
        headers.ETag = '"' + createHash('sha256').update(body).digest('base64url') + '"';
        if (String(req.headers['if-none-match']).split(',').some(v => ['*',headers.ETag].includes(v.trim().replace(/^W\//,'')))) {
          res.writeHead(304,headers);
          return res.end();
        }
      }
      res.writeHead(code,{ ...headers, 'Content-Length':body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    }
    const missing = () => respond(404,{ error:'未找到订阅源或链接已失效' });
    if (!['GET','HEAD'].includes(req.method)) {
      headers.Allow = 'GET, HEAD';
      return respond(405,{ error:'只支持读取' });
    }
    const current = Math.floor(Date.now()/60000);
    if (minute !== current) { counts.clear(); minute = current; }
    const ip = req.socket.remoteAddress;
    const forwarded = req.headers['x-real-ip'];
    const peer = deps.production && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip) && isIP(forwarded || '') ? forwarded : ip;
    const count = (counts.get(peer) || 0) + 1;
    if (count > 120 || (!counts.has(peer) && counts.size >= 20000)) {
      headers['Retry-After'] = String(60 - Math.floor(Date.now()/1000)%60);
      return respond(429,{error:'请稍后再试'});
    }
    counts.set(peer,count);
    try {
      if (path === '/zh-Hans/developers' || path === '/zh-Hans/developers/') {
        res.writeHead(302, { Location:'/zh-Hans/news?subscriptions=' + encodeURIComponent(params.get('topic') || 'api'),
          'Cache-Control':'no-store' });
        return res.end();
      }
      if (path.startsWith('/api/')) {
        const result = await api(path.replace(/^\/api\/v1\/?/,'').replace(/\/$/,''),params,deps);
        return respond(result.error ? result.status : 200,result);
      }
      if (path === '/rss.xml') path = '/feeds/news.xml';
      const channel = /^\/feeds\/([a-z-]+)(?:\/([^/]+))?\.(xml|json)$/.exec(path);
      if (channel) {
        const [,type,id,format] = channel;
        const { data, topicsByKey } = await deps.updates.snapshot();
        let rows = data.news, label = '全部新闻';
        if (type === 'news') {
          if (id) {
            label = categories.find(x => x.value === id)?.label;
            if (!label) return missing();
            rows = rows.filter(r => r.category === id);
          }
        } else if (Object.hasOwn(kinds,type) && id) {
          const key = kinds[type] + ':' + id;
          label = topicsByKey.get(key);
          if (!label) return missing();
          rows = rows.filter(r => topicKeys('news',r).includes(key));
        } else if (!id && ['albums','songs','events','setlists'].includes(type)) {
          label = ({ albums:'专辑发行',songs:'歌曲发行',events:'演出动态',setlists:'演出歌单' })[type];
          rows = (type === 'setlists' ? data.sessions.filter(x => x.setlist.length) : data[type])
            .filter(r => r.date && (type === 'events' || r.date <= require('../shared/business-date').today()))
            .slice(0,50).map(r => ({...r, summary:r.date + ' ' + (r.setlist?.join(' · ') || r.venue || r.title)}));
        } else return missing();
        return respond(200,feed(rows,path,label),format === 'xml' ? 'application/rss+xml' : 'application/feed+json');
      }
      const match = /^\/calendar\/(?:(sessions|private)\/)?([^/]+)\.ics$/.exec(path);
      if (!match) return missing();
      const [,scope,id] = match;
      const selected = scope === 'private' && /^[a-f0-9]{64}$/.test(id) && deps.account.calendarSubscriptions(id);
      if (scope === 'private' && !selected) return missing();
      const { data } = await deps.updates.snapshot();
      let rows = data.calendar, label = calendars[id];
      if (scope === 'sessions') {
        rows = rows.filter(x => x.event_id && (x.id === id || x.aliases?.includes(id)));
        if (!rows.length) return missing();
        label = rows[0].title;
      } else if (scope === 'private') {
        const keys = new Set(selected.map(x => x.kind + ':' + x.entity));
        rows = rows.filter(x => calendarKeys(x).some(key => keys.has(key)));
        label = '我的赛马娘日历';
      } else {
        if (!Object.hasOwn(calendars,id)) return missing();
        if (id !== 'all') rows = rows.filter(r => r.collection === id);
      }
      headers['Content-Disposition'] = 'inline; filename="uma-calendar.ics"';
      // Start yearly recurrences with the archive so a refreshed feed keeps past birthdays.
      const firstYear = data.calendar.find(row => !row.month_day)?.date.slice(0,4);
      return respond(200,calendar(rows,label,firstYear),'text/calendar');
    } catch (error) {
      console.error('[subscriptions]',error.message);
      return respond(503,{ error:'资料暂不可用，请稍后重试' });
    }
  };
}

module.exports = { createHandler };
