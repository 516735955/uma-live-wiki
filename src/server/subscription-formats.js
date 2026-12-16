'use strict';

const { categories, origin } = require('./public-catalog');
const xml = text => String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

function feed(rows, path, label) {
  const title = '赛马娘演出综合站 · ' + label;
  const url = origin + path;
  const items = rows.slice(0,50).map(row => ({
    id:row.url, url:row.url, title:row.title, content_text:row.summary || row.title,
    image:row.cover, date_published:row.published_at, date_modified:row.updated_at,
    tags:[...new Set([categories.find(c => c.value === row.category)?.label, ...(row.tags || []).map(x => x.title)].filter(Boolean))],
  }));
  if (path.endsWith('.json')) return JSON.stringify({
    version:'https://jsonfeed.org/version/1.1', title, home_page_url:origin + '/zh-Hans/news',
    feed_url:url, language:'zh-Hans', items,
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><channel>' +
    '<title>' + xml(title) + '</title><link>' + origin + '/zh-Hans/news</link><description>' + xml(label) + '</description>' +
    '<language>zh-CN</language><atom:link rel="self" type="application/rss+xml" href="' + xml(url) + '"/>' +
    items.map(item => '<item><title>' + xml(item.title) + '</title><link>' + xml(item.url) + '</link>' +
      '<guid isPermaLink="true">' + xml(item.id) + '</guid><pubDate>' + new Date(item.date_published).toUTCString() + '</pubDate>' +
      '<description>' + xml(xml(item.content_text)) + '</description>' +
      (item.image ? '<media:content medium="image" url="' + xml(item.image) + '"/>' : '') +
      item.tags.map(tag => '<category>' + xml(tag) + '</category>').join('') + '</item>').join('\n') + '</channel></rss>\n';
}

const escapeText = text => String(text).replace(/([\\,;])/g,'\\$1').replace(/\r\n?|\n/g,'\\n');
function fold(line) {
  let bytes = 0, out = '';
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    if (bytes + size > 75) { out += '\r\n '; bytes = 1; }
    out += ch;
    bytes += size;
  }
  return out;
}
const timestamp = value => value.replace(/[-:]/g,'').replace(/\.\d+Z$/, 'Z');
function calendar(rows, name, firstYear) {
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Uma Live Wiki//Subscriptions//ZH',
    'CALSCALE:GREGORIAN','X-WR-CALNAME:' + escapeText(name)];
  for (const row of rows) {
    if (!row.date) continue;
    lines.push('BEGIN:VEVENT','UID:' + row.id + '@umamusumelivewiki.top',
      'DTSTAMP:' + timestamp(row.updated_at), 'SEQUENCE:' + row.version,
      'SUMMARY:' + escapeText(row.title), 'URL:' + row.url);
    if (row.start_at) lines.push('DTSTART:' + timestamp(row.start_at));
    else {
      let day = row.date;
      if (row.month_day && firstYear) {
        let year = Number(firstYear);
        day = year + '-' + row.month_day;
        if (row.month_day === '02-29') {
          while (new Date(day).toISOString().slice(0,10) !== day) day = ++year + '-02-29';
        }
      }
      lines.push('DTSTART;VALUE=DATE:' + day.replaceAll('-',''));
    }
    if (row.end_at) lines.push('DTEND:' + timestamp(row.end_at));
    if (row.month_day) lines.push('RRULE:FREQ=YEARLY');
    if (row.venue) lines.push('LOCATION:' + escapeText(row.venue));
    if (row.status === 'cancelled') lines.push('STATUS:CANCELLED');
    if (row.status === 'postponed') lines.push('STATUS:TENTATIVE');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { calendar, feed };
