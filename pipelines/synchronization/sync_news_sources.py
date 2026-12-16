"""Collect and classify supplemental news using the site's bilingual archive."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from hashlib import md5, sha256
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from pipelines.shared.news_database import NewsDatabase
from pipelines.shared.news_source_adapters import ADAPTERS, article_html, candidate, iso_day, soup
from pipelines.maintenance.news_source_rules import canonical_url, editorial, nearby_day, title_key


DATA = Path(__file__).resolve().parents[2] / 'data'
MAX_BYTES = 4 * 1024 * 1024
ARTICLE_ID = re.compile(r'[a-z0-9-]{1,90}')


class SameHostRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        original, proposed = urlsplit(req.full_url), urlsplit(newurl)
        if proposed.scheme != 'https' or not proposed.hostname or original.hostname != proposed.hostname:
            raise ValueError('Source redirected to an unexpected host')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, previous=None, payload=None):
    headers = {'User-Agent': 'UmaLiveWiki/1.0 (+https://umamusumelivewiki.top/)', 'Accept-Encoding': 'identity'}
    if previous:
        if previous.get('etag'):
            headers['If-None-Match'] = previous['etag']
        if previous.get('modified'):
            headers['If-Modified-Since'] = previous['modified']
    data = None
    if payload is not None:
        data = json.dumps(payload).encode('utf-8')
        url_parts = urlsplit(url)
        origin = f'{url_parts.scheme}://{url_parts.netloc}'
        headers.update({'Content-Type': 'application/json', 'Origin': origin, 'Referer': origin + '/'})
    for attempt in range(3):
        try:
            with build_opener(SameHostRedirects()).open(Request(url, headers=headers, data=data), timeout=12) as response:
                body = response.read(MAX_BYTES + 1)
                if len(body) > MAX_BYTES:
                    raise ValueError('Source exceeded response size limit')
                return body, {'etag': response.headers.get('ETag'), 'modified': response.headers.get('Last-Modified')}
        except HTTPError:
            raise
        except (HTTPException, OSError) as exc:
            if attempt == 2:
                raise OSError(f'Incomplete response from {url}: {exc}') from exc
            time.sleep(1 + attempt)


def retry_after(error):
    value = error.headers.get('Retry-After') if isinstance(error, HTTPError) else None
    if not value:
        return 0
    if value.isdecimal():
        return time.time() + int(value)
    try:
        return parsedate_to_datetime(value).timestamp()
    except (ValueError, TypeError, OverflowError):
        return 0


def identity(row):
    return f'update-{row.source}-{row.external_id}'


def archive_indexes(archive, runtime, root=DATA):
    urls = {}
    titles = defaultdict(list)

    def remember(key, title, published, url):
        if not title or not published or not url:
            return
        try:
            url, day = canonical_url(url), iso_day(published)
        except ValueError:
            return
        urls[url] = key
        normalized = title_key(title)
        if len(normalized) >= 12:
            titles[normalized].append((key, day))

    for filename in ('sources/news/news-snapshot.json', 'sources/news/lantis-news.json'):
        path = runtime / filename
        if not path.is_file():
            path = root / filename
        data = json.loads(path.read_text(encoding='utf-8'))
        rows = data if isinstance(data, list) else data.get('information_list', [])
        for row in rows:
            key = str(row.get('announce_id', row.get('id', '')))
            lantis = key.startswith('lantis-')
            if not lantis and not key.isdecimal():
                continue
            target = row.get('url') if lantis else f'https://umamusume.jp/news/detail?id={key}'
            remember(key if lantis else 'official-' + key, row.get('title'), row.get('post_at') or row.get('date'), target)
    for row in archive.db.execute("SELECT * FROM news_source_items WHERE article_key IS NOT NULL AND state != 'linked'"):
        remember(row['article_key'], row['title'], row['published'], row['url'])
    return urls, titles, remember


def public_target(archive, urls, key):
    if key.startswith('update-'):
        return archive.dispatch('get_published_source_article', {'key': key}) is not None
    return key in urls.values()


def duplicate(row, urls, titles, explicit, current):
    linked = explicit.get(row.source + ':' + row.external_id)
    if linked and current(linked):
        return linked
    url_match = urls.get(row.url) if row.distinct_url else None
    if url_match and url_match != identity(row):
        return url_match
    hits = {key for key, published in titles.get(title_key(row.title), [])
            if key != identity(row) and nearby_day(published, row.published)}
    return next(iter(hits)) if len(hits) == 1 else None


def remember_state(archive, row, status, reason='', key=None):
    with archive.db:
        if status in ('linked', 'rejected', 'review'):
            own = identity(row)
            published = archive.db.execute('SELECT 1 FROM published_news_source_articles WHERE article_key=?', (own,)).fetchone()
            if not published:
                archive.db.execute('UPDATE articles SET owner=? WHERE key=?', ('merged' if status == 'linked' else 'source_hold', own))
                if status == 'linked':
                    archive.db.execute('DELETE FROM news_source_articles WHERE article_key=?', (own,))
        archive.db.execute('''INSERT INTO news_source_items(source, external_id, url, title, published, source_updated,
            state, reason, article_key, checked_at) VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(source,external_id) DO UPDATE SET url=excluded.url,title=excluded.title,
            published=excluded.published,source_updated=excluded.source_updated,state=excluded.state,
            reason=excluded.reason,article_key=excluded.article_key,checked_at=excluded.checked_at''',
            (row.source, row.external_id, row.url, row.title, row.published, row.updated, status, reason, key, time.time()))


def reviewed_markup(title, markup, revision):
    """A transport line ending change does not invalidate a reviewed story."""
    if revision:
        normalized = markup.replace('\r\n', '\n').replace('\r', '\n')
        for version in dict.fromkeys((markup, normalized)):
            if sha256((title + '\n' + version).encode('utf-8')).hexdigest() == revision:
                return version
    return None


def reviewed_translation(detail, entry):
    source = detail['message']
    translated = entry.get('message_zh', '')
    revision = sha256((detail['title'] + '\n' + source).encode('utf-8')).hexdigest()
    if (entry.get('source_revision') == revision and entry.get('title_zh') and translated
            and re.findall(r'<[^>]+>', source) == re.findall(r'<[^>]+>', translated)):
        return {'title_zh': entry['title_zh'], 'message_zh': translated}
    return None


def archive_article(archive, row, source, category, translations=None):
    key = identity(row)
    detail = {'announce_id': key, 'source': 'supplemental', 'post_at': row.published,
              'title': row.title, 'message': row.body_html,
              'url': row.url, 'category': category, 'source_name': source['name'],
              'original_language': row.language}
    if source.get('region'):
        detail['region'] = source['region']
    if row.updated:
        detail['update_at'] = row.updated
    reviewed = reviewed_translation(detail, (translations or {}).get(key, {}))
    previous = (archive.get(key) or {}).get('detail', {})
    complete = previous.get('translation_state') == 'complete'
    if (previous and previous.get('translation_owner') not in ('merged', 'source_hold')
            and not previous.get('excerpt') and all(previous.get(field) == value for field, value in detail.items())):
        if reviewed and any(previous.get(field) != value for field, value in reviewed.items()):
            archive.translate(key, previous['archive_revision'], {**detail, **reviewed}, 'assistant')
            return key, 'published', True
        return key, 'published' if complete else 'accepted', False
    data = archive.put(key, {'detail': detail}, owner='assistant' if reviewed else 'baidu', reviewed=reviewed, track_topics=True,
                       published_topics={'date': row.published, **source.get('topics', {})})
    if reviewed and any(data['detail'].get(field) != value for field, value in reviewed.items()):
        data = archive.translate(key, data['detail']['archive_revision'], {**detail, **reviewed}, 'assistant')
    return key, 'published' if data['detail']['translation_state'] == 'complete' else 'accepted', True


def process_source(archive, source, rows, since, aliases, indexes, backfill, force, translations, decisions=None):
    counts = Counter()
    urls, titles, remember = indexes
    selected = []
    seen = set()
    for row in sorted(rows, key=lambda row: row.published, reverse=True):
        if not ARTICLE_ID.fullmatch(row.external_id) or row.external_id in seen or not row.title:
            continue
        seen.add(row.external_id)
        if since and max(row.published, row.updated) < since:
            continue
        selected.append(row)
    stored = {row['external_id']: row for row in archive.db.execute(
        'SELECT * FROM news_source_items WHERE source=?', (source['id'],))}
    checked = time.time()
    details = []
    run = []
    budget = None if backfill else source.get('detail_budget', 12)
    detail_reader = ADAPTERS[source['adapter']].detail
    categories = source.get('categories', ())
    for row in selected:
        old = stored.get(row.external_id)
        previous = (archive.get(identity(row)) or {}).get('detail', {}) if old and old['article_key'] == identity(row) else {}
        legacy = (old and old['state'] in ('published', 'failed') and previous.get('excerpt')
                  and previous.get('title') == row.title)
        kind, reason = (previous['category'], '') if legacy else editorial(row, categories, source.get('original_formats', ()))
        decision = (decisions or {}).get(row.source + ':' + row.external_id, {})
        matches_title = decision.get('title') == row.title
        known_target = aliases.get(row.source + ':' + row.external_id)
        if known_target and not previous and public_target(archive, urls, known_target):
            remember_state(archive, row, 'linked', key=known_target)
            counts['linked' if not old or old['article_key'] != known_target else 'unchanged'] += 1
            continue
        inspect_body = (row.source == 'global-portal' and re.search(
            r'celebration|data update|career scenario|latest updates', row.title, re.I))
        if kind == 'rejected' and detail_reader and (matches_title or inspect_body):
            kind, reason = 'review', '需核对正文是否有新增内容'
        needs_body = detail_reader and kind != 'rejected'
        if needs_body and not (force or legacy or not old or old['state'] == 'failed' or
                               (old['state'] in ('review', 'rejected') and kind not in ('review', 'rejected')) or
                               old['title'] != row.title or old['published'] != row.published or
                               (row.updated and old['source_updated'] != row.updated) or
                               checked - old['checked_at'] >= 7 * 86400):
            counts['unchanged'] += 1
            continue
        if needs_body:
            if budget is not None and len(details) >= budget:
                counts['deferred'] += 1
                continue
            details.append(row)
        run.append((row, kind, reason, needs_body, legacy))
    with ThreadPoolExecutor(max_workers=3) as pool:
        loads = {row.external_id: pool.submit(detail_reader, row, source, fetch) for row in details}
        for row, kind, reason, needs_body, legacy in run:
            old = stored.get(row.external_id)
            if kind != 'rejected':
                if needs_body:
                    try:
                        row = replace(row, body_html=loads[row.external_id].result())
                    except (OSError, ValueError, TypeError, AttributeError) as error:
                        remember_state(archive, row, 'failed', str(error)[:160], old['article_key'] if old else None)
                        counts['failed'] += 1
                        continue
                markup = article_html(row.body_html, row.url)
                if not markup:
                    remember_state(archive, row, 'failed', '来源未提供可验证的正文', old['article_key'] if old else None)
                    counts['failed'] += 1
                    continue
                body = soup(markup).get_text(' ', strip=True)
                row = replace(row, body=body, evidence=body, body_html=markup)
                if not legacy:
                    decision = (decisions or {}).get(row.source + ':' + row.external_id, {})
                    reviewed = reviewed_markup(row.title, markup, decision.get('revision'))
                    if reviewed is not None:
                        row = replace(row, body_html=reviewed)
                        kind, reason = decision['kind'], decision['reason']
                        if kind == 'linked':
                            kind, reason = 'review', '等待同一新闻的中文归档'
                    else:
                        kind, reason = editorial(row, categories, source.get('original_formats', ()))
            if kind in ('rejected', 'review'):
                remember_state(archive, row, kind, reason, old['article_key'] if old else None)
                counts[kind] += 1
                continue
            target = duplicate(row, urls, titles, aliases,
                               lambda key: key in urls.values() or archive.get(key))
            if target and archive.dispatch('get_published_source_article', {'key': identity(row)}):
                target = None
            if target:
                status = 'linked'
                changed = not old or old['state'] != status or old['article_key'] != target
            else:
                target, status, changed = archive_article(archive, row, source, kind, translations)
            remember_state(archive, row, status, key=target)
            remember(target, row.title, row.published, row.url)
            counts[status if changed else 'unchanged'] += 1
    return counts


def save_source(archive, key, state):
    with archive.db:
        archive.db.execute('INSERT INTO news_source_pages VALUES(?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state',
                           (key, json.dumps(state, ensure_ascii=False)))


def sync(archive, config, curation, runtime, wanted, backfill, force, translations):
    now = datetime.now(timezone.utc)
    since = (now.date() - timedelta(days=45)).isoformat()
    states = {row['id']: json.loads(row['state']) for row in archive.db.execute('SELECT * FROM news_source_pages')}
    indexes = archive_indexes(archive, runtime)
    totals = Counter()
    for source in config['sources']:
        key = source['id']
        if wanted and key not in wanted:
            continue
        previous = states.get(key, {})
        first = not previous.get('last_success')
        historical = backfill or previous.get('backfill_pending', False)
        if not (force or backfill or first or previous.get('next_at', 0) <= time.time()):
            continue
        floor = None if historical else since
        interval = source['interval_minutes'] * 60
        adapter = ADAPTERS[source['adapter']]
        check_again = previous.get('detail_check_at', 0) <= time.time() and adapter.detail is not None
        waiting = []
        if adapter.detail and not historical:
            for item in archive.db.execute("""SELECT * FROM news_source_items WHERE source=? AND state IN ('review','failed')
                    AND published<? AND checked_at<? ORDER BY checked_at LIMIT 3""",
                    (key, since, time.time() - 7 * 86400)):
                waiting.append(candidate(source, item['external_id'], item['title'], item['url'], item['published'],
                                         updated=item['source_updated'] or '', language='en' if key == 'global-portal' else 'ja',
                                         assigned=source['adapter'] in ('global', 'html-archive') or key == 'cygames-magazine'))
        validators = None if force or historical or previous.get('retry_items') or check_again or waiting else previous
        try:
            rows, headers = adapter.read(source, fetch, validators, floor)
            if not rows and not headers.pop('checked_listing', False):
                raise ValueError('Publisher index returned no recognizable articles')
            counts = process_source(archive, source, rows, floor, curation['same_news'], indexes, historical, force,
                                    translations, curation.get('reviewed'))
            if waiting:
                counts.update(process_source(archive, source, waiting, None, curation['same_news'], indexes, False,
                                             True, translations, curation.get('reviewed')))
            totals.update(counts)
            stamp = time.time()
            incomplete = counts['failed'] or counts['deferred']
            history_result = previous.get('history')
            if historical and rows and not incomplete:
                history_result = {'oldest': min(row.published for row in rows), 'newest': max(row.published for row in rows),
                                  'count': len({row.external_id for row in rows}), 'completed_at': stamp}
            save_source(archive, key, {**headers, 'last_success': stamp, 'next_at': stamp + min(interval, 900) if incomplete
                        else stamp + interval, 'index_count': len(rows), 'history': history_result,
                        'detail_check_at': stamp + 86400 if check_again else previous.get('detail_check_at', 0),
                        'retry_items': bool(incomplete), 'backfill_pending': bool(incomplete and historical),
                        'counts': dict(counts)})
            print(f"{key}: {len(rows)} index rows; {json.dumps(dict(counts), ensure_ascii=False)}")
        except (HTTPError, OSError, ValueError, TypeError, KeyError, AttributeError) as error:
            if isinstance(error, HTTPError) and error.code == 304 and previous.get('last_success'):
                save_source(archive, key, {**previous, 'next_at': time.time() + interval, 'failures': 0, 'error': ''})
                print(f'{key}: HTTP 304')
                continue
            failures = previous.get('failures', 0) + 1
            next_at = max(time.time() + min(86400, interval * 2 ** min(failures, 6)), retry_after(error))
            save_source(archive, key, {**previous, 'next_at': next_at, 'failures': failures, 'error': str(error)[:200],
                                       'backfill_pending': historical})
            totals['source_error'] += 1
            print(f'{key}: {error}', file=sys.stderr)
    return totals


def import_history(archive, path, runtime, missing_only=False):
    """Import individually reviewed articles without scheduling their publishers."""
    urls, titles, remember = archive_indexes(archive, runtime)
    prepared = []
    for entry in json.loads(path.read_text(encoding='utf-8')):
        url = canonical_url(entry['url'])
        key = sha256(url.encode()).hexdigest()[:20]
        source = {'id': 'history', 'name': entry['source_name']}
        original = article_html(entry['message'], url)
        translated = article_html(entry['message_zh'], url)
        row = candidate(source, key, entry['title'], url, entry['published'], body_html=original,
                        language=entry.get('original_language', 'ja'))
        review = {'source_revision': sha256((row.title + '\n' + original).encode()).hexdigest(),
                  'title_zh': entry['title_zh'], 'message_zh': translated}
        if not reviewed_translation({'title': row.title, 'message': original}, review):
            raise ValueError(f'Historical translation differs from source structure: {url}')
        prepared.append((source, row, entry['category'], review))
    for source, row, category, review in prepared:
        key = identity(row)
        if missing_only and archive.get(key):
            continue
        target = duplicate(row, urls, titles, {}, lambda other: archive.get(other))
        if target:
            remember_state(archive, row, 'linked', key=target)
            continue
        _, state, _ = archive_article(archive, row, source, category, {key: review})
        remember_state(archive, row, state, key=key)
        remember(key, row.title, row.published, row.url)
    return len(prepared)


def restore_reviewed(archive, config, runtime):
    """Restore previously approved originals without rolling back later publisher edits."""
    sources = {row['id']: row for row in config['sources']}
    translations = json.loads((DATA / 'overrides/news-source-translations.json').read_text(encoding='utf-8'))
    rows = json.loads((DATA / 'sources/news/news-reviewed-sources.json').read_text(encoding='utf-8'))
    curation = json.loads((DATA / 'overrides/news-source-curation.json').read_text(encoding='utf-8'))
    for item in rows:
        source = sources[item['source']]
        row = candidate(source, item['external_id'], item['title'], item['url'], item['published'],
                        body_html=item['message'], language=item.get('original_language', 'ja'))
        key = identity(row)
        existing = archive.get(key)
        if existing:
            if row.source + ':' + row.external_id not in curation.get('reviewed', {}):
                continue
            detail = existing['detail']
            revision = reviewed_translation(detail, translations.get(key, {}))
            if revision and detail.get('translation_owner') not in ('merged', 'source_hold') and any(
                    detail.get(field) != value for field, value in revision.items()):
                archive.translate(key, detail['archive_revision'], {**detail, **revision}, 'assistant')
            continue
        if archive.db.execute(
                'SELECT 1 FROM news_source_items WHERE source=? AND external_id=? AND state IN ("linked","rejected")',
                (row.source, row.external_id)).fetchone():
            continue
        if not reviewed_translation(item, translations.get(key, {})):
            raise ValueError('Reviewed news no longer matches original: ' + key)
        target, state, _ = archive_article(archive, row, source, item['category'], translations)
        remember_state(archive, row, state, key=target)
    urls, _, _ = archive_indexes(archive, runtime)
    for pending in archive.db.execute("SELECT * FROM news_source_items WHERE state='review'").fetchall():
        source = sources.get(pending['source'])
        if not source:
            continue
        row = candidate(source, pending['external_id'], pending['title'], pending['url'], pending['published'],
                        updated=pending['source_updated'] or '')
        key = row.source + ':' + row.external_id
        decision = curation.get('reviewed', {}).get(key, {})
        if (decision.get('title'), decision.get('published'), decision.get('url')) != (row.title, row.published, row.url):
            continue
        target = curation['same_news'].get(key)
        if target and public_target(archive, urls, target):
            remember_state(archive, row, 'linked', decision['reason'], target)
        elif decision['kind'] == 'rejected':
            remember_state(archive, row, 'rejected', decision['reason'])
    import_history(archive, DATA / 'sources/news/news-historical-articles.json', runtime, missing_only=True)

    # A reviewed correction may be ready while an automatic retry is backed off.
    overrides = Path(__file__).resolve().parents[2] / 'src/shared/tool-data/news-overrides.json'
    edits = json.loads(overrides.read_text(encoding='utf-8'))['news']
    for record in archive.db.execute("""SELECT a.key,a.revision FROM articles a JOIN versions v
            ON v.article_key=a.key AND v.revision=a.revision
            WHERE v.state!='complete' AND a.key LIKE 'official-%'""").fetchall():
        key = record['key']
        edit = edits.get(key.removeprefix('official-'), {})
        if not edit.get('reviewed'):
            continue
        detail = archive.get(key)['detail']
        digest = 'msg_' + md5(detail['message'].encode()).hexdigest()
        if detail['title'] == edit.get('source_title') and digest == edit.get('source_message'):
            archive.translate(key, record['revision'], {**detail, 'title_zh': edit['title_zh'],
                              'message_zh': edit['message_zh']}, 'assistant')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    config = json.loads((DATA / 'sources/news/news-sources.json').read_text(encoding='utf-8'))
    parser.add_argument('--database', default=os.environ.get('NEWS_ARCHIVE_FILE', DATA / 'auto_update' / 'news.sqlite'))
    parser.add_argument('--source', action='append', choices=[row['id'] for row in config['sources']])
    parser.add_argument('--backfill', action='store_true', help='Scan each selected source through its oldest available page')
    parser.add_argument('--force', action='store_true', help='Check now without conditional request validators')
    parser.add_argument('--report', action='store_true', help='Show existing source status and candidates needing review')
    parser.add_argument('--import-history', type=Path, help='Import a reviewed historical collection once')
    parser.add_argument('--restore-reviewed', action='store_true', help='Restore verified historical news from the release')
    args = parser.parse_args()
    runtime = Path(os.environ.get('NEWS_RUNTIME_DIR', DATA))
    archive = NewsDatabase(args.database)
    if args.restore_reviewed:
        restore_reviewed(archive, config, runtime)
        return 0
    if args.import_history:
        print(f'{import_history(archive, args.import_history, runtime)} historical articles checked')
        return 0
    if args.report:
        for row in archive.db.execute('SELECT id,state FROM news_source_pages ORDER BY id'):
            state = json.loads(row['state'])
            print(row['id'], json.dumps({'history': state.get('history'), 'counts': state.get('counts', {}),
                                         'error': state.get('error'), 'backfill_pending': state.get('backfill_pending', False)},
                                        ensure_ascii=False))
        for row in archive.db.execute("""SELECT source, external_id, published, state, reason, title, url
               FROM news_source_items WHERE state IN ('review','failed') ORDER BY state,published DESC"""):
            print(' | '.join(row))
    else:
        curation = json.loads((DATA / 'overrides/news-source-curation.json').read_text(encoding='utf-8'))
        file = DATA / 'overrides/news-source-translations.json'
        translations = json.loads(file.read_text(encoding='utf-8')) if file.is_file() else {}
        counts = sync(archive, config, curation, runtime, args.source, args.backfill, args.force, translations)
        return bool(counts['source_error'] or (args.backfill and counts['failed']))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
