"""Collect verified release, viewing and attendance changes into the news archive."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from html import escape
import json
import os
from pathlib import Path
import re
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from bs4 import BeautifulSoup

from news_database import NewsDatabase


DATA = Path(__file__).resolve().parents[1] / 'data'
TOKYO = 'Asia/Tokyo'
LONDON = 'Europe/London'
LONDON_EVENT = 'live-numbered-7th-event-2027-01-19'
LONDON_TITLE = '7th EVENT THE STAGE 伦敦公演'
LONDON_TICKETS = {19: 22402375, 20: 22404450}
EXHIBIT_TITLE = '《赛马娘 芦毛灰姑娘》原画展'
EXHIBIT_WORK = 'anime-cinderella-gray'
MAX_RESPONSE = 6 * 1024 * 1024


def day(value):
    parts = re.findall(r'\d+', value)
    if len(parts) != 3:
        raise ValueError('Unrecognized date')
    return date(*(int(part) for part in parts)).isoformat()


def text(node):
    if node is None:
        raise ValueError('Required source field is missing')
    return node.get_text(' ', strip=True)


def node(key, kind, title, when, url, zone=TOKYO, **relations):
    stamp = datetime.fromisoformat(when)
    return dict(id=key, kind=kind, title=title, date=stamp.date().isoformat(),
                time=stamp.strftime('%H:%M') if 'T' in when else '', zone=zone,
                url=url, **relations)


def notice(key, published, title, translation, body, body_zh, url, topics, **extra):
    detail = dict(announce_id='update-' + key, source='supplemental', post_at=published, title=title,
                  title_zh=translation, message='<p>' + escape(body) + '</p>',
                  message_zh='<p>' + escape(body_zh) + '</p>', url=url, **extra)
    return detail, dict(date=published, **topics)


def exhibition(body, source, context):
    soup = BeautifulSoup(body, 'html.parser', from_encoding='utf-8')
    fields = {text(row.select_one('h3')): row.select_one('.top-about-list-data')
              for row in soup.select('.top-about-lists li.top-about-list')}
    dates = r'\d{4}年\d{1,2}月\d{1,2}日'
    period = re.findall(dates, text(fields.get('会期')))
    hours = re.findall(r'\d{1,2}:\d{2}', text(fields.get('時間')))
    if len(period) < 2 or len(hours) != 3 or '最終入場' not in text(fields['時間']):
        raise ValueError('Exhibition hours or period missing')
    start, finish, *closed = map(day, period)
    opening, closing, last_entry = (hour.zfill(5) for hour in hours)
    if not start <= finish or not opening <= last_entry <= closing:
        raise ValueError('Exhibition range or hours are inconsistent')
    venue = text(fields.get('会場')).split('〒', 1)[0].strip()
    if 'サンシャインシティ' not in venue:
        raise ValueError('Exhibition venue changed')
    official = source['url']
    ticket = next((a['href'] for a in soup.select('a[href]')
                   if urlsplit(a['href']).hostname == 'eplus.jp' and 'チケット購入' in text(a)), '')
    nodes = [
        node('cingray-exhibition-open', 'exhibition_open', EXHIBIT_TITLE, start + 'T' + opening, official),
        node('cingray-exhibition-last', 'last_entry', EXHIBIT_TITLE, finish + 'T' + last_entry, official),
    ]
    ticket_section = text(soup.select_one('#ticket'))
    for index, closed_date in enumerate(closed, start=1):
        nodes.append(node(f'cingray-exhibition-closure-{index}', 'exhibition_closed', EXHIBIT_TITLE, closed_date, official))
    preorder = re.search(r'(\d{1,2})月(\d{1,2})日[（(][^）)]*[）)](\d{1,2})時(?:([0-5]\d)分)?からイープラスにて販売', ticket_section)
    if preorder and ticket:
        month, day_, hour, minute = (int(part or 0) for part in preorder.groups())
        year = int(start[:4])
        opens = date(year, month, day_)
        if opens.isoformat() > start:
            opens = date(year - 1, month, day_)
        nodes.append(node('cingray-exhibition-ticket-open', 'ticket_open', EXHIBIT_TITLE,
                          f'{opens}T{hour:02d}:{minute:02d}', ticket))
    closing_dates = '、'.join(closed)
    schedule = f'会期为 {start} 至 {finish}，每日 {opening}–{closing}，{last_entry} 最后入场。'
    if closed:
        schedule += f'{closing_dates} 休馆。'
    articles = []
    for row in soup.select('.top-news-list'):
        announcement = row.select_one('.top-news-list-text')
        if not announcement:
            continue
        links = {link.get('href') for link in announcement.select('a[href]')}
        if not links.intersection({'#map', '#ticket'}):
            continue
        published = day(text(row.select_one('.top-news-list-day')))
        if published < context['since']:
            continue
        is_map = '#map' in links and '#ticket' not in links
        kind = 'map' if is_map else 'ticket'
        url = official + '#' + kind
        headline = '更新会场地图' if is_map else '更新票务信息'
        original = text(announcement)
        if is_map:
            summary = f'{EXHIBIT_TITLE}更新了会场地图。展览位于池袋 Sunshine City 展示厅 A，可在官网查看馆内布局。'
        else:
            original += ' ' + text(fields['会期']) + ' ' + text(fields['時間'])
            summary = f'{EXHIBIT_TITLE}更新了票务信息。{schedule}'
            if '12月19日(土)は先着販売による日時指定制' in ticket_section and start[5:] == '12-19':
                original += ' 12月19日(土)は先着販売による日時指定制。'
                summary += '12 月 19 日首日须购买指定时段票，按先到先得方式销售。'
            if '入場特典' in text(announcement):
                summary += '本次公告同时更新了入场及预售票特典，适用条件见官网。'
        articles.append(notice(f'cingray-exhibition-{kind}-{published}', published,
                               'ウマ娘 シンデレラグレイ原画展 ' + text(announcement),
                               EXHIBIT_TITLE + headline, original, summary, url, {'anime': [EXHIBIT_WORK]},
                               category='exhibit', source_name='原画展官网', story_id='cingray-exhibition',
                               source_links=[dict(label='官方票务', url=ticket)] if ticket else []))
    return nodes, articles


def london_ticket(body, source, context):
    soup = BeautifulSoup(body, 'html.parser', from_encoding='utf-8')
    match = re.search(r'\bDoors Open\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)', text(soup), re.I)
    title = text(soup.select_one('title'))
    if 'UMAMUSUME' not in title.upper() or 'Eventim Apollo' not in text(soup) or not match:
        raise ValueError('Eventim session identity or doors time missing')
    match_date = re.search(r'\b\d{2}/\d{2}/\d{4}\b', title)
    if not match_date:
        raise ValueError('Eventim session date missing')
    start = datetime.strptime(match_date[0], '%d/%m/%Y').date().isoformat()
    if start != source['date']:
        raise ValueError('Eventim session date changed; verify reschedule')
    hour, minute, half = match.groups()
    starts = f'{int(hour) % 12 + (12 if half.lower() == "pm" else 0):02d}:{int(minute or 0):02d}'
    return london_nodes(source, starts), []


def london_nodes(source, starts, reviewed_on=None):
    session = 'eventernote-' + source['date'] + '-session-1'
    return [node(source['id'] + '-doors', 'doors', LONDON_TITLE + ' ' + source['label'],
                 source['date'] + 'T' + starts, source['url'], LONDON,
                 entity_type='event', entity_id=LONDON_EVENT, session_id=session,
                 link_label='官方购票',
                 **({'reviewed_on': reviewed_on} if reviewed_on else {}))]


def london_announcement(body, source, context):
    soup = BeautifulSoup(body, 'html.parser', from_encoding='utf-8')
    copy = text(soup)
    pattern = r'(2027年1月(?:19|20)日)\s*[（(][^）)]+[）)]\s*開場\s*(\d{2}:\d{2})\s*/\s*開演\s*(\d{2}:\d{2})'
    schedules = re.findall(pattern, copy)
    if {item[0] for item in schedules} != {'2027年1月19日', '2027年1月20日'} or len(schedules) != 2 or 'Eventim Apollo' not in copy or '（GMT）' not in copy:
        raise ValueError('London event time and timezone evidence missing')
    published = datetime.fromisoformat(soup.select_one('time[datetime]')['datetime']).date().isoformat()
    times = []
    nodes = []
    links = []
    for raw_date, doors, starts in schedules:
        when = day(raw_date)
        number = date.fromisoformat(when).day
        label = f'DAY{number - 18}'
        ticket_url = eventim_url(LONDON_TICKETS[number])
        links.append(dict(label=label + ' 购票', url=ticket_url))
        times.append((when, doors, starts))
        nodes.append(node(f'london-{number}-show', 'stage_start', LONDON_TITLE + ' ' + label,
                          when + 'T' + starts, source['url'], LONDON, entity_type='event',
                          entity_id=LONDON_EVENT, session_id=f'eventernote-{when}-session-1', link_label='Cygames 公告'))
    original = 'Eventim Apollo（GMT）。' + '、'.join(f'{when} 開場 {doors}／開演 {starts}' for when, doors, starts in times)
    summary = '伦敦公演于 Eventim Apollo 举行。' + '、'.join(
        f'{when} {doors} 入场、{starts} 开演' for when, doors, starts in times) + '，均为伦敦当地时间。'
    articles = [notice('7th-london-announcement', published, '7th EVENT ロンドン公演の詳細を発表',
                       '7th EVENT 伦敦公演公布两场日程与售票入口', original, summary,
                       source['url'], {'event': [LONDON_EVENT]}, category='event',
                       source_name='Cygames 公告', story_id='7th-london', source_links=links)] if published >= context['since'] else []
    return nodes, articles


def release(body, source, context):
    soup = BeautifulSoup(body, 'html.parser', from_encoding='utf-8')
    code = soup.select_one('.heading .product-code')
    if text(code) != source['catalog']:
        raise ValueError('Release catalogue number changed')
    released = day(text(code.parent.select_one('.time')))
    return [node(source['id'] + '-release', 'release', source['title'], released, source['url'],
                 entity_type='album', entity_id=source['album'])], []


def lantis_ticket(body, source, context):
    soup = BeautifulSoup(body, 'html.parser', from_encoding='utf-8')
    copy = text(soup)
    if 'WINNING LIVE 37' not in text(soup.select_one('title')) or 'チケット抽選' not in copy:
        raise ValueError('Lantis release event identity missing')
    stamp = r'(\d{4}年\d{1,2}月\d{1,2}日)\s*[（(][^）)]+[）)]\s*(\d{1,2}:\d{2})'
    window = re.search(rf'応募期間[：:]\s*{stamp}\s*[〜～]\s*{stamp}', copy)
    result = re.search(rf'当選案内[：:]\s*{stamp}', copy)
    if not window or not result:
        raise ValueError('Lantis application window or results time missing')
    starts, starts_at, ends, ends_at = window.groups()
    result_on, result_at = result.groups()
    title = 'WINNING LIVE 37 发售纪念活动'
    relations = dict(entity_type='event', entity_id='eventernote-2027-02-06')
    return [node('wl37-lottery-start', 'lottery_open', title, day(starts) + 'T' + starts_at.zfill(5), source['url'], **relations),
            node('wl37-lottery-close', 'lottery_close', title, day(ends) + 'T' + ends_at.zfill(5), source['url'], **relations),
            node('wl37-lottery-result', 'lottery_result', title, day(result_on) + 'T' + result_at.zfill(5), source['url'], **relations)], []


def official_programs(body, source, context):
    latest = json.loads(body).get('latest')
    if not isinstance(latest, list) or not latest:
        raise ValueError('Official video list is empty')
    video_urls = {row['url'] for row in latest if re.fullmatch(r'[\w-]{11}', row.get('url', ''))}
    nodes = []
    for row in context['programs']:
        video = row.get('video_id')
        published = row.get('broadcast_date') or row.get('date') or ''
        if video not in video_urls or published < context['since']:
            continue
        if not (row['id'].startswith(('paka-live-tv-', 'sokosoko-paka-live-tv-')) and row.get('date')):
            continue
        # Upload and scheduled stream metadata can precede the advertised programme.
        # Keep the sourced local date when the official feed contains no start time.
        nodes.append(node('pakatube-' + video, 'programme', row['title'], published, row['url'],
                          entity_type='event', entity_id=row['id']))
    return nodes, []


def abema_broadcast(body, source, context):
    soup = BeautifulSoup(body, 'html.parser', from_encoding='utf-8')
    copy = text(soup)
    if not re.search(r'ウマ娘\s*プリティーダービー', copy) or '第10回ももいろ歌合戦' not in text(soup.title):
        raise ValueError('ABEMA programme or Uma Musume appearance missing')
    schedule = re.search(r'放送日時[：:]\s*(\d{4}年\d{1,2}月\d{1,2}日)\s*[（(][^）)]+[）)]\s*'
                         r'(\d{1,2}:\d{2})\s*[-～〜]\s*(\d{1,2}:\d{2})', copy)
    if not schedule:
        raise ValueError('ABEMA live broadcast times missing')
    when, starts, ends = schedule.groups()
    return [node('momoiro-10-abema', 'live_broadcast', '第10届桃色歌合战',
                 day(when) + 'T' + starts.zfill(5), source['url'], end_time=ends.zfill(5),
                 status='scheduled', news_id='official-3591', source_name='ABEMA')], []


def movie_news(body, source, context):
    feed = json.loads(body)
    if not isinstance(feed, list) or not feed:
        raise ValueError('Film news list is empty')
    articles = []
    for row in feed:
        if row.get('status') != 'publish':
            continue
        published = date.fromisoformat(row['date'][:10]).isoformat()
        updated = date.fromisoformat(row['modified'][:10]).isoformat()
        if max(published, updated) < context['since']:
            continue
        title = text(BeautifulSoup(row['title']['rendered'], 'html.parser'))
        if not re.search(r'配信|上映|舞台挨拶|Blu.ray|上映中止|公開延期|発売延期', title, re.I):
            continue
        post_id = int(row['id'])
        soup = BeautifulSoup(row['content']['rendered'], 'html.parser')
        for element in soup.select('script, iframe, style, template'):
            element.decompose()
        body_text = text(soup)
        if not body_text:
            raise ValueError('Film news article is empty')
        link = f'https://movie-umamusume.jp/news/article/index.html?post_id={post_id}'
        # Let the ordinary translation queue handle an unreviewed article.
        detail, topics = notice('new-era-' + str(post_id), published, title, '',
                                body_text, '', link, {'anime': ['anime-movie-beginning-new-era']},
                                category='anime', source_name='《新时代之门》官网', update_at=updated)
        detail.pop('title_zh')
        detail.pop('message_zh')
        articles.append((detail, topics))
    return [], articles


def eventim_url(ticket_id):
    return f'https://www.eventim.co.uk/event/umamusume-pretty-derby-eventim-apollo-{ticket_id}/'


def sources():
    yield dict(id='cingray-exhibition', url='https://cinderellagray-gengaten.event-tenjikai.com/',
               parse=exhibition, interval=60, active_until='2027-01-11')
    yield dict(id='london-organizer', url='https://prtimes.jp/main/html/rd/p/000001323.000005593.html',
               parse=london_announcement, interval=120, active_until='2027-01-20')
    for day_number, ticket_id in LONDON_TICKETS.items():
        yield dict(id=f'london-{day_number}', label=f'DAY{day_number - 18}', date=f'2027-01-{day_number}',
                   url=eventim_url(ticket_id),
                   parse=london_ticket, interval=60, active_until=f'2027-01-{day_number}',
                   reviewed_on='2026-12-07', reviewed_doors='18:00')
    yield dict(id='winning-live-37', url='https://catalog.bandainamcomusiclive.co.jp/release/94510/',
               parse=release, interval=1440, active_until='2026-12-18', catalog='LACA-25308',
               title='WINNING LIVE 37', album='album-laca-25308')
    yield dict(id='winning-live-37-lantis', url='https://umamusume.lantis.jp/live/1432/',
               parse=lantis_ticket, interval=120, active_until='2027-02-06')
    yield dict(id='pakatube', url='https://pakatube.umamusume.jp/data/movie.json',
               parse=official_programs, interval=30)
    yield dict(id='momoiro-10-abema', url='https://abema.tv/lp/momoiroutagassen-onair',
               parse=abema_broadcast, interval=120, active_until='2026-12-31')
    yield dict(id='new-era-movie', url='https://movie-umamusume.jp/assets/js/data/posts.mod.json',
               parse=movie_news, interval=1440)


class SourceRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        before, after = urlsplit(req.full_url), urlsplit(newurl)
        if after.scheme != 'https' or before.hostname != after.hostname:
            raise ValueError('Source redirected to an unexpected origin')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def collect(source, previous, context, force=False):
    headers = {'User-Agent': 'UmaLiveWiki/1.0 (https://umamusumelivewiki.top/)'}
    context_revision = context['program_revision'] if source['id'] == 'pakatube' else ''
    use_validators = not force and previous.get('context_revision') == context_revision
    if use_validators and previous.get('etag'):
        headers['If-None-Match'] = previous['etag']
    if use_validators and previous.get('modified'):
        headers['If-Modified-Since'] = previous['modified']
    try:
        with build_opener(SourceRedirects()).open(Request(source['url'], headers=headers), timeout=12) as response:
            body = response.read(MAX_RESPONSE + 1)
            if len(body) > MAX_RESPONSE:
                raise ValueError('Response exceeds size limit')
            nodes, articles = source['parse'](body, source, context)
            return {'nodes': nodes, 'context_revision': context_revision, 'etag': response.headers.get('ETag'),
                    'modified': response.headers.get('Last-Modified')}, articles, 'ok'
    except HTTPError as error:
        if error.code == 304:
            return previous, [], 'unchanged'
        failure = f'HTTP {error.code}'
        retry_after = error.headers.get('Retry-After', '')
    except (OSError, ValueError, TypeError, AttributeError, KeyError) as error:
        failure, retry_after = str(error), ''
    preserved = dict(previous, failures=previous.get('failures', 0) + 1)
    if 'nodes' not in preserved and source.get('reviewed_on'):
        preserved['nodes'] = london_nodes(source, source['reviewed_doors'], source['reviewed_on'])
    if retry_after.isdecimal():
        preserved['retry_after'] = time.time() + int(retry_after)
    return preserved, [], failure


def sync(archive, selected, days, force=False):
    now = datetime.now(timezone.utc)
    date_today = now.date().isoformat()
    program_file = (DATA / 'events' / 'official_programs.json').read_bytes()
    program_catalog = json.loads(program_file)
    context = dict(since=(now.date() - timedelta(days=days)).isoformat(), programs=program_catalog['programs'],
                   program_revision=sha256(program_file).hexdigest())
    stored = {row['id']: json.loads(row['state']) for row in archive.db.execute('SELECT * FROM news_source_pages')}
    due = [source for source in sources() if (not selected or source['id'] in selected)
           and (force or (source.get('active_until', date_today) >= date_today
                          and stored.get(source['id'], {}).get('next_at', 0) <= now.timestamp()))]
    with ThreadPoolExecutor(max_workers=3) as executor:
        jobs = [(source, executor.submit(collect, source, stored.get(source['id'], {}), context, force))
                for source in due]
        for source, job in jobs:
            state, articles, outcome = job.result()
            if outcome in {'ok', 'unchanged'}:
                state.pop('failures', None)
                state.pop('retry_after', None)
            interval = source['interval'] * 60
            if source.get('date') and 0 <= (date.fromisoformat(source['date']) - now.date()).days <= 2:
                interval = 15 * 60
            delay = min(86400, interval * 2 ** min(8, state.get('failures', 0)))
            state['next_at'] = max(time.time() + delay, state.get('retry_after', 0))
            old_nodes = {node['id']: node for node in stored.get(source['id'], {}).get('nodes', [])}
            for item in state.get('nodes', []):
                old = old_nodes.get(item['id'])
                if old and all(old.get(key) == value for key, value in item.items()):
                    item.update(old)
                else:
                    item['sequence'] = old.get('sequence', 0) + 1 if old else 0
                    item['updated_at'] = now.isoformat()
            for detail, topics in articles:
                key = detail['announce_id']
                reviewed = {key: detail[key] for key in ('title_zh', 'message_zh')} if detail.get('title_zh') else None
                archive.put(key, {'detail': detail}, owner='assistant' if reviewed else 'baidu',
                            published_topics=topics, reviewed=reviewed)
            with archive.db:
                archive.db.execute('INSERT INTO news_source_pages VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
                                   (source['id'], json.dumps(state, ensure_ascii=False)))
            print(f"{source['id']}: {outcome}; {len(state.get('nodes', []))} date nodes, {len(articles)} eligible notices")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', default=os.environ.get('NEWS_ARCHIVE_FILE', DATA / 'auto_update' / 'news.sqlite'))
    parser.add_argument('--source', action='append', choices=[source['id'] for source in sources()])
    parser.add_argument('--days', type=int, default=30, choices=range(1, 91), metavar='1..90')
    parser.add_argument('--force', action='store_true', help='Check selected sources regardless of their next scheduled check')
    args = parser.parse_args()
    sync(NewsDatabase(args.database), args.source, args.days, args.force)


if __name__ == '__main__':
    main()
