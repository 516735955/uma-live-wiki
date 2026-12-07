'use strict';

const routes = require('./route-utils');

const labels = {
  ticket_open: '开票', lottery_open: '开始受理', lottery_close: '抽选截止', lottery_result: '公布结果', payment_close: '缴款截止',
  stream_end: '配信结束', programme: '节目播出', live_broadcast: '直播', doors: '入场', release: '发行',
  stage_start: '开演', exhibition_open: '展览开幕', exhibition_closed: '休馆', last_entry: '最后入场',
};

function calendarHref(row) {
  if (row.entity_type === 'event') return routes.events(row.entity_id, row.session_id);
  if (row.entity_type === 'album') return routes.albums(row.entity_id);
  if (row.entity_type === 'anime') return routes.anime(row.entity_id);
  return row.url;
}

function localDate(now, zone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function utcStamp(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

// Determine the offset at the event, including daylight saving. Source extractors
// only emit local times expressly published for the date and region.
function instant(row) {
  const local = row.date + 'T' + row.time;
  const assumed = Date.parse(local + ':00Z');
  const timeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: row.zone, timeZoneName: 'longOffset', hour: 'numeric',
  }).formatToParts(assumed);
  const offset = timeParts.find(part => part.type === 'timeZoneName').value.replace('GMT', '') || '+00:00';
  return utcStamp(Date.parse(local + ':00' + offset));
}

function escapeText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
}

function foldLine(line) {
  let size = 0;
  let result = '';
  for (const character of line) {
    const length = Buffer.byteLength(character);
    if (size + length > 75) {
      result += '\r\n ';
      size = 1;
    }
    result += character;
    size += length;
  }
  return result;
}

function calendarFeed(rows) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Uma Musume Live Wiki//Schedule//ZH',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:赛马娘演出综合站'];
  for (const row of rows) {
    const updated = row.updated_at || row.date + 'T00:00:00Z';
    lines.push('BEGIN:VEVENT', 'UID:' + row.id + '@umamusumelivewiki.top',
      'DTSTAMP:' + utcStamp(updated), 'SEQUENCE:' + (row.sequence || 0),
      row.time ? 'DTSTART:' + instant(row) : 'DTSTART;VALUE=DATE:' + row.date.replace(/-/g, ''),
      'SUMMARY:' + escapeText(row.label + ' · ' + row.title), 'URL:' + row.url);
    if (row.status === 'cancelled') lines.push('STATUS:CANCELLED');
    if (row.status === 'scheduled') lines.push('STATUS:TENTATIVE');
    if (row.end_time) lines.push('DTEND:' + instant({ ...row, time: row.end_time }));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

function createNewsCalendar({ archiveRequest, sendJson, catalogStore }) {
  let cached;
  function load() {
    if (cached && Date.now() < cached.until) return cached.promise;
    const promise = Promise.all([archiveRequest('source_calendar'), catalogStore.get()])
      .then(([rows, catalog]) => {
        const sessions = new Map(catalog.eventRows.flatMap(({ data }) =>
          (data.sessions || []).map(session => [session.id, session])));
        return rows.map(row => {
          const session = sessions.get(row.session_id);
          const event = row.entity_type === 'event' && catalog.eventsById.get(row.entity_id);
          const cancelled = [event, session].some(item => item?.schedule_status === 'cancelled');
          const unresolved = (row.entity_type === 'event' && (!event || (row.session_id && !session))) ||
            (row.entity_type === 'album' && !catalog.albumsById.has(row.entity_id));
          return {
            ...row, label: labels[row.kind], href: unresolved ? row.url : calendarHref(row),
            status: cancelled ? 'cancelled' : row.status || 'confirmed',
          };
        }).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
      })
      .catch(error => { cached = null; throw error; });
    cached = { promise, until: Date.now() + 30000 };
    return promise;
  }
  return async function handle(res, params, calendar) {
    try {
      const rows = await load();
      const event = params.get('event');
      const session = params.get('session');
      const wanted = rows.filter(row => (!event || (row.entity_type === 'event' && row.entity_id === event)) &&
        (!session || !row.session_id || row.session_id === session));
      if (calendar) {
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'public, max-age=60' });
        return res.end(calendarFeed(wanted));
      }
      const now = new Date();
      const days = event ? wanted : wanted.filter(row => row.status !== 'cancelled' &&
        row.date >= localDate(now, row.zone) &&
        row.date <= localDate(new Date(+now + 60 * 86400000), row.zone) &&
        (!row.time || instant(row.end_time ? { ...row, time: row.end_time } : row) > utcStamp(now)));
      sendJson(res, 200, { items: days }, { cacheControl: 'public, max-age=30' });
    } catch (error) {
      console.error('[news:calendar]', error.message);
      sendJson(res, 503, { error: 'schedule archive unavailable' });
    }
  };
}

module.exports = { createNewsCalendar };
