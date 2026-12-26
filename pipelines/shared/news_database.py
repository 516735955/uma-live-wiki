"""Transactional bilingual news archive using the Python standard library."""
import argparse
import datetime as dt
from html.parser import HTMLParser
import html
import json
from pathlib import Path
import re
import sqlite3
import sys
import time


def plain_text(html):
    class Text(HTMLParser):
        def __init__(self):
            super().__init__()
            self.parts = []
            self.hidden = 0
        def handle_starttag(self, tag, attrs):
            if tag in ('script', 'style'):
                self.hidden += 1
            if tag in ('p', 'div', 'li', 'br', 'section', 'article', 'tr', 'h1', 'h2', 'h3', 'blockquote'):
                self.parts.append('\n')
        def handle_endtag(self, tag):
            if tag in ('script', 'style'):
                self.hidden = max(0, self.hidden - 1)
            if tag in ('p', 'div', 'li', 'section', 'article', 'tr', 'h1', 'h2', 'h3', 'blockquote'):
                self.parts.append('\n')
        def handle_data(self, data):
            if not self.hidden:
                self.parts.append(re.sub(r'\s+', ' ', data))
    parser = Text()
    parser.feed(html or '')
    return '\n'.join(line.strip() for line in ''.join(parser.parts).splitlines() if line.strip())


def text_nodes(markup):
    return [node for node in re.split(r'(<[^>]+>)', markup or '') if node.strip() and not node.startswith('<')]


def reframe_html(source, translated, updated):
    original = text_nodes(source)
    incoming = text_nodes(updated)
    targets = text_nodes(translated)
    normalize = lambda node: re.sub(r'\s+', ' ', html.unescape(node)).strip()
    if not targets or len(original) != len(targets) or list(map(normalize, original)) != list(map(normalize, incoming)):
        if not plain_text(source) or plain_text(source) != plain_text(updated) or not translated:
            return None

        class Resources(HTMLParser):
            def __init__(self, markup):
                super().__init__(convert_charrefs=True)
                self.rows = []
                self.feed(markup or '')
            def handle_starttag(self, tag, attrs):
                self.rows.extend((tag, key, value or '') for key, value in attrs if key in ('src', 'href'))
            handle_startendtag = handle_starttag

        before, after = Resources(source).rows, Resources(updated).rows
        if [(tag, key) for tag, key, _ in before] != [(tag, key) for tag, key, _ in after]:
            return None
        replacements = {}
        for (tag, key, previous), (_, _, value) in zip(before, after):
            identity = (key, previous)
            if identity in replacements and replacements[identity] != value:
                return None
            replacements[identity] = value

        def sync_tag(match):
            def sync_attribute(attribute):
                prefix, quote, value = attribute.groups()
                key = prefix.split('=')[0].strip().lower()
                replacement = replacements.get((key, html.unescape(value)), value)
                return prefix + quote + html.escape(replacement, quote=True) + quote
            return re.sub(r'(\b(?:src|href)\s*=\s*)(["\'])(.*?)\2', sync_attribute, match.group(0), flags=re.I)

        return re.sub(r'<[^>]+>', sync_tag, translated)
    replacements = iter(targets)
    return ''.join(next(replacements) if node.strip() and not node.startswith('<') else node
                   for node in re.split(r'(<[^>]+>)', updated or ''))


def _resource_signature(markup):
    class Resources(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.rows = []
        def handle_starttag(self, tag, attrs):
            self.rows.extend((tag, key.lower(), value or '') for key, value in attrs
                             if key.lower() in ('src', 'href', 'alt', 'srcset', 'data-src', 'poster'))
        handle_startendtag = handle_starttag
    parser = Resources()
    parser.feed(markup or '')
    return parser.rows


def _official_identity(detail):
    if detail.get('source', 'official') != 'official' or detail.get('excerpt'):
        return None
    title = html.unescape(detail.get('title') or '').strip()
    body = detail.get('message') or ''
    text = ' '.join(plain_text(body).split())
    if title and text and detail.get('post_at'):
        return (detail['post_at'], title, text, tuple(_resource_signature(body)),
                detail.get('image_big') or '', detail.get('og_image') or '')
    return None


class NewsDatabase:
    def __init__(self, file):
        Path(file).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(file), timeout=30)
        self.db.row_factory = sqlite3.Row
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('PRAGMA busy_timeout=30000')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS articles (
                key TEXT PRIMARY KEY, revision INTEGER NOT NULL, owner TEXT NOT NULL,
                checked_at REAL NOT NULL, next_at REAL NOT NULL DEFAULT 0,
                lease_until REAL NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS versions (
                article_key TEXT NOT NULL, revision INTEGER NOT NULL,
                original TEXT NOT NULL, translated TEXT,
                original_title TEXT NOT NULL DEFAULT '', translated_title TEXT NOT NULL DEFAULT '',
                japanese_text TEXT NOT NULL, chinese_text TEXT,
                state TEXT NOT NULL DEFAULT 'pending', translator TEXT,
                created_at TEXT NOT NULL,
                PRIMARY KEY(article_key, revision)
            );
            CREATE INDEX IF NOT EXISTS article_jobs ON articles(owner, next_at, lease_until);
            CREATE TABLE IF NOT EXISTS translation_alerts (
                article_key TEXT NOT NULL, first_revision INTEGER NOT NULL, PRIMARY KEY(article_key,first_revision)
            );
            CREATE TABLE IF NOT EXISTS source_failures (
                key TEXT PRIMARY KEY, checked_at REAL NOT NULL, next_at REAL NOT NULL,
                error TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS fragments (
                article_key TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL,
                PRIMARY KEY(article_key,source)
            );
            CREATE TABLE IF NOT EXISTS automatic_news_topics (
                article_key TEXT PRIMARY KEY, topics TEXT
            );
            CREATE TABLE IF NOT EXISTS news_source_pages (
                id TEXT PRIMARY KEY, state TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS news_source_articles (
                article_key TEXT PRIMARY KEY
            );
            CREATE TABLE IF NOT EXISTS news_source_items (
                source TEXT NOT NULL, external_id TEXT NOT NULL, url TEXT NOT NULL,
                title TEXT NOT NULL, published TEXT NOT NULL, source_updated TEXT NOT NULL,
                state TEXT NOT NULL, reason TEXT NOT NULL, article_key TEXT, checked_at REAL NOT NULL,
                PRIMARY KEY(source, external_id)
            );
            CREATE INDEX IF NOT EXISTS news_source_item_article ON news_source_items(article_key);
        ''')
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            columns = {row['name'] for row in self.db.execute('PRAGMA table_info(versions)')}
            if 'original_title' not in columns:
                self.db.execute("ALTER TABLE versions ADD COLUMN original_title TEXT NOT NULL DEFAULT ''")
                self.db.execute("ALTER TABLE versions ADD COLUMN translated_title TEXT NOT NULL DEFAULT ''")
                for row in self.db.execute('SELECT article_key,revision,original,translated FROM versions').fetchall():
                    original = json.loads(row['original'])['detail']
                    translated = json.loads(row['translated']) if row['translated'] else {}
                    self.db.execute('UPDATE versions SET original_title=?,translated_title=? WHERE article_key=? AND revision=?',
                        (original.get('title', ''), translated.get('title_zh', ''), row['article_key'], row['revision']))
            topic_columns = {row['name'] for row in self.db.execute('PRAGMA table_info(automatic_news_topics)')}
            if 'matched_revision' not in topic_columns:
                self.db.execute('ALTER TABLE automatic_news_topics ADD COLUMN matched_revision INTEGER')
            fragment_columns = {row['name'] for row in self.db.execute('PRAGMA table_info(fragments)')}
            if 'ambiguous' not in fragment_columns:
                self.db.execute('ALTER TABLE fragments ADD COLUMN ambiguous INTEGER NOT NULL DEFAULT 0')
                self.db.execute('DELETE FROM fragments')
                for row in self.db.execute('SELECT article_key,original,translated FROM versions WHERE translated IS NOT NULL ORDER BY revision').fetchall():
                    self.store_fragments(row['article_key'], json.loads(row['original'])['detail'].get('message', ''),
                                         json.loads(row['translated']).get('message_zh', ''))
            if self.db.execute('PRAGMA user_version').fetchone()[0] < 1:
                for row in self.db.execute('SELECT article_key,revision,original,translated FROM versions'):
                    original = json.loads(row['original'])['detail']
                    translated = json.loads(row['translated']) if row['translated'] else {}
                    self.db.execute('UPDATE versions SET japanese_text=?,chinese_text=? WHERE article_key=? AND revision=?',
                                    (plain_text(original.get('message', '')), plain_text(translated.get('message_zh', '')), row['article_key'], row['revision']))
                self.db.execute('PRAGMA user_version=1')
            if self.db.execute('PRAGMA user_version').fetchone()[0] < 3:
                pending = self.db.execute('''SELECT a.key,a.revision,v.original,old.original AS previous,
                    old.translated,old.translator FROM articles a JOIN versions v
                    ON v.article_key=a.key AND v.revision=a.revision JOIN versions old
                    ON old.article_key=a.key AND old.revision<a.revision
                    WHERE v.state!='complete' AND old.state='complete' ORDER BY a.key,old.revision DESC''').fetchall()
                repaired = set()
                for row in pending:
                    if row['key'] in repaired:
                        continue
                    source = json.loads(row['original'])['detail']
                    previous = json.loads(row['previous'])['detail']
                    accepted = json.loads(row['translated'])
                    if html.unescape(source.get('title', '')) != html.unescape(previous.get('title', '')) or not accepted.get('title_zh'):
                        continue
                    body = reframe_html(previous.get('message'), accepted.get('message_zh'), source.get('message'))
                    if not body:
                        continue
                    accepted['message_zh'] = body
                    self.db.execute('''UPDATE versions SET translated=?,chinese_text=?,translated_title=?,state='complete',translator=?
                        WHERE article_key=? AND revision=?''', (json.dumps(accepted, ensure_ascii=False), plain_text(body), accepted['title_zh'], row['translator'], row['key'], row['revision']))
                    self.db.execute("UPDATE articles SET owner=?,error='',lease_until=0 WHERE key=?", (row['translator'] or 'assistant', row['key']))
                    self.store_fragments(row['key'], source.get('message'), body)
                    repaired.add(row['key'])
                self.db.execute("UPDATE articles SET owner='assistant' WHERE EXISTS (SELECT 1 FROM versions v WHERE v.article_key=articles.key AND v.revision=articles.revision AND v.state='complete' AND v.translator='assistant')")
                self.db.execute('PRAGMA user_version=3')
            if self.db.execute('PRAGMA user_version').fetchone()[0] < 4:
                self.db.execute('DROP VIEW IF EXISTS published_news_source_articles')
                self.db.execute('''CREATE VIEW published_news_source_articles AS
                    SELECT s.article_key, MAX(v.revision) AS revision
                    FROM news_source_articles s JOIN versions v ON v.article_key=s.article_key
                    WHERE v.state='complete' AND COALESCE(json_extract(v.original,'$.detail.excerpt'),0)=0
                    GROUP BY s.article_key''')
                self.db.execute('PRAGMA user_version=4')
            self.db.execute("""CREATE VIEW IF NOT EXISTS public_news_versions AS
                SELECT v.article_key, MAX(v.revision) AS revision FROM versions v
                WHERE v.state='complete' AND trim(v.translated_title)!='' AND trim(v.chinese_text)!=''
                    AND COALESCE(json_extract(v.original,'$.detail.excerpt'),0)=0
                    AND (v.article_key NOT LIKE 'update-%' OR EXISTS (
                        SELECT 1 FROM news_source_articles s WHERE s.article_key=v.article_key))
                GROUP BY v.article_key""")

    def store_fragments(self, key, original, translated):
        self.db.execute('DELETE FROM fragments WHERE article_key=?', (key,))
        sources, targets = text_nodes(original), text_nodes(translated)
        if len(sources) != len(targets):
            return
        grouped = {}
        for source, target in zip(sources, targets):
            normalized = re.sub(r'\s*\r?\n\s*', ' ', source.strip())
            grouped.setdefault(normalized, set()).add(target.strip())
        for source, choices in grouped.items():
            ambiguous = len(choices) != 1
            self.db.execute('INSERT OR REPLACE INTO fragments(article_key,source,target,ambiguous) VALUES(?,?,?,?)',
                            (key, source, '' if ambiguous else next(iter(choices)), ambiguous))

    def get(self, key, revision=None):
        row = self.db.execute('''SELECT a.*, v.revision AS source_revision, v.original, v.translated, v.state, v.translator
            FROM articles a JOIN versions v ON v.article_key=a.key
            WHERE a.key=? AND v.revision=COALESCE(?, a.revision)''', (key, revision)).fetchone()
        if not row:
            return None
        result = json.loads(row['original'])
        detail = result['detail']
        if row['translated']:
            translated = json.loads(row['translated'])
            detail.update({name: translated.get(name, '') for name in ('title_zh', 'message_zh')})
        detail['translation_state'] = row['state']
        if row['state'] != 'complete' and row['error'].startswith('translation '):
            detail['translation_state'] = 'review_required'
        detail['archive_revision'] = row['source_revision']
        detail['translation_owner'] = row['owner']
        detail['translator'] = row['translator'] or ''
        detail['archive_checked_at'] = row['checked_at']
        if row['state'] != 'complete':
            detail['archive_fragments'] = dict(self.db.execute('SELECT source,target FROM fragments WHERE article_key=? AND ambiguous=0', (key,)))
        return result

    def put(self, key, data, owner='baidu', track_topics=False, published_topics=None, reviewed=None):
        detail = dict(data['detail'])
        for name in ('title_zh', 'message_zh', 'translation_state', 'archive_revision', 'translation_owner', 'translator', 'archive_checked_at', 'archive_fragments', 'reviewed_fragments'):
            detail.pop(name, None)
        original = dict(data, detail=detail)
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            current = self.db.execute('''SELECT a.revision, v.original, v.state, v.translated, v.translator FROM articles a
                LEFT JOIN versions v ON v.article_key=a.key AND v.revision=a.revision WHERE a.key=?''', (key,)).fetchone()
            revision = current['revision'] if current else 0
            previous = json.loads(current['original'])['detail'] if current and current['original'] else {}
            changed = not current or not current['original'] or any(previous.get(field, '') != detail.get(field, '') for field in ('title', 'message', 'excerpt'))
            translation_incomplete = False
            if changed:
                revision += 1
                reused = {}
                translator = None
                if not current and key.startswith('official-') and (identity := _official_identity(detail)):
                    candidates = self.db.execute('''
                        SELECT v.original, v.translated
                        FROM articles a JOIN versions v ON v.article_key=a.key AND v.revision=a.revision
                        WHERE a.key LIKE 'official-%' AND v.state='complete' AND v.translator='assistant'
                          AND v.original_title=? AND json_extract(v.original,'$.detail.post_at')=?
                        ORDER BY v.created_at DESC LIMIT 12
                    ''', (detail['title'], detail['post_at']))
                    for candidate in candidates:
                        source = json.loads(candidate['original'])['detail']
                        if _official_identity(source) != identity:
                            continue
                        old = json.loads(candidate['translated'])
                        body = reframe_html(source['message'], old.get('message_zh'), detail['message'])
                        if not body:
                            body = old.get('message_zh')
                        if body and old.get('title_zh'):
                            reused = {'title_zh': old['title_zh'], 'message_zh': body}
                            translator = 'assistant'
                            break
                if current and current['translated']:
                    old = json.loads(current['translated'])
                    if html.unescape(previous.get('title', '')) == html.unescape(detail.get('title', '')):
                        reused['title_zh'] = old.get('title_zh', '')
                    body = None if previous.get('excerpt') else reframe_html(
                        previous.get('message'), old.get('message_zh'), detail.get('message'))
                    if body:
                        reused['message_zh'] = body
                    # A changed node shape cannot be aligned safely; invalidate
                    # only projections whose source node disappeared. Unique
                    # nodes that remain in the new body stay reusable.
                    if previous.get('excerpt'):
                        self.db.execute('DELETE FROM fragments WHERE article_key=?', (key,))
                    elif len(text_nodes(previous.get('message'))) != len(text_nodes(detail.get('message'))):
                        surviving = sorted({re.sub(r'\s*\r?\n\s*', ' ', node.strip())
                                            for node in text_nodes(detail.get('message'))})
                        if surviving:
                            marks = ','.join('?' for _ in surviving)
                            self.db.execute('DELETE FROM fragments WHERE article_key=? AND source NOT IN (' + marks + ')',
                                            (key, *surviving))
                        else:
                            self.db.execute('DELETE FROM fragments WHERE article_key=?', (key,))
                    translator = current['translator']
                if reviewed and not reused.get('message_zh'):
                    reused = reviewed
                    translator = 'assistant'
                complete = bool(reused.get('title_zh') and reused.get('message_zh'))
                translation_incomplete = not complete
                translated = dict(detail, **reused) if reused else None
                self.db.execute('''INSERT INTO versions(article_key,revision,original,japanese_text,created_at,translated,chinese_text,state,translator,original_title,translated_title)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)''', (key, revision, json.dumps(original, ensure_ascii=False),
                    plain_text(detail.get('message', '')), dt.datetime.now(dt.timezone.utc).isoformat(),
                    json.dumps(translated, ensure_ascii=False) if translated else None,
                    plain_text(reused.get('message_zh', '')), 'complete' if complete else 'pending', translator,
                    detail.get('title', ''), reused.get('title_zh', '')))
            else:
                self.db.execute('UPDATE versions SET original=? WHERE article_key=? AND revision=?',
                    (json.dumps(original, ensure_ascii=False), key, revision))
            self.db.execute('''INSERT INTO articles(key,revision,owner,checked_at) VALUES(?,?,?,?)
                ON CONFLICT(key) DO UPDATE SET revision=excluded.revision, checked_at=excluded.checked_at,
                next_at=CASE WHEN articles.revision!=excluded.revision THEN 0 ELSE articles.next_at END,
                error=CASE WHEN articles.revision!=excluded.revision THEN '' ELSE articles.error END,
                lease_until=CASE WHEN articles.revision!=excluded.revision THEN 0 ELSE articles.lease_until END,
                owner=CASE WHEN (articles.revision!=excluded.revision AND ?) OR (articles.owner IN ('merged','source_hold') AND ?)
                    THEN excluded.owner ELSE articles.owner END''',
                (key, revision, owner, time.time(), bool(current and current['state'] == 'complete' and translation_incomplete),
                 published_topics is not None))
            self.db.execute('DELETE FROM source_failures WHERE key=?', (key,))
            if current is None and track_topics:
                self.db.execute('INSERT OR IGNORE INTO automatic_news_topics(article_key) VALUES(?)', (key,))
            if published_topics is not None:
                self.db.execute('INSERT OR IGNORE INTO news_source_articles(article_key) VALUES(?)', (key,))
                if published_topics:
                    self.store_topics(key, published_topics)
                if reviewed and changed and complete:
                    self.store_fragments(key, detail['message'], reused['message_zh'])
        return self.get(key)

    def store_topics(self, key, topics):
        row = self.db.execute('SELECT topics FROM automatic_news_topics WHERE article_key=?', (key,)).fetchone()
        saved = json.loads(row['topics']) if row and row['topics'] else {}
        merged = dict(topics, **saved)
        for field in ('event', 'character', 'voice', 'album', 'song', 'anime'):
            values = list(dict.fromkeys([*saved.get(field, []), *topics.get(field, [])]))
            if values:
                merged[field] = values
        self.db.execute('INSERT INTO automatic_news_topics(article_key,topics) VALUES(?,?) ON CONFLICT(article_key) DO UPDATE SET topics=excluded.topics',
                        (key, json.dumps(merged, ensure_ascii=False)))

    def translate(self, key, revision, detail, translator, topics=None):
        if not detail.get('message_zh') or not detail.get('title_zh'):
            raise ValueError('Complete title and body are required')
        with self.db:
            self.db.execute('BEGIN IMMEDIATE')
            row = self.db.execute('SELECT original,state FROM versions WHERE article_key=? AND revision=?', (key, revision)).fetchone()
            if not row:
                raise ValueError('Unknown article version')
            source = json.loads(row['original'])['detail']
            if detail.get('message') != source.get('message') or detail.get('title') != source.get('title'):
                raise ValueError('Translation does not match the original version')
            if translator == 'baidu' and row['state'] == 'complete':
                return self.get(key)
            self.db.execute('''UPDATE versions SET translated=?,chinese_text=?,state='complete',translator=?,translated_title=?
                WHERE article_key=? AND revision=?''', (json.dumps({name: detail[name] for name in ('title_zh', 'message_zh')}, ensure_ascii=False),
                plain_text(detail['message_zh']), translator, detail['title_zh'], key, revision))
            self.db.execute("UPDATE articles SET lease_until=0,error='' WHERE key=? AND revision=?", (key, revision))
            current = self.db.execute('SELECT revision FROM articles WHERE key=?', (key,)).fetchone()
            if current and current['revision'] == revision:
                self.store_fragments(key, source.get('message'), detail['message_zh'])
                self.db.execute("UPDATE news_source_items SET state='published' WHERE article_key=? AND state='accepted'", (key,))
                if topics is not None:
                    self.store_topics(key, topics)
                    self.db.execute('UPDATE automatic_news_topics SET matched_revision=? WHERE article_key=?', (revision, key))
        return self.get(key)

    def jobs(self, owner, limit=10, claim=False):
        payload = []
        with self.db:
            if claim:
                self.db.execute('BEGIN IMMEDIATE')
            rows = self.db.execute('''SELECT a.key,a.revision FROM articles a JOIN versions v
                ON v.article_key=a.key AND v.revision=a.revision
                WHERE a.owner=? AND v.state!='complete' AND a.next_at<=? AND a.lease_until<=?
                ORDER BY a.checked_at, a.key LIMIT ?''', (owner, time.time(), time.time(), min(100, max(1, limit)))).fetchall()
            if claim:
                for row in rows:
                    self.db.execute('UPDATE articles SET lease_until=? WHERE key=?', (time.time()+300, row['key']))
            # Read the claimed revision while the write lock is held. A later
            # put() must not change the body paired with this lease.
            payload = [{'key': row['key'], 'data': self.get(row['key'], row['revision'])} for row in rows]
        if owner == 'baidu' and payload:
            self.add_reviewed_sentences(payload)
        return payload

    def add_reviewed_sentences(self, jobs):
        """Reuse exact, consistently reviewed official sentences outside the claim transaction."""
        requests = {}
        for job in jobs:
            if not job['key'].startswith('official-'):
                continue
            detail = job['data']['detail']
            for node in text_nodes(detail.get('message')):
                source = re.sub(r'\s*\r?\n\s*', ' ', node.strip())
                if (10 <= len(source) <= 600 and source.endswith(('。', '！', '？'))
                        and source not in detail.get('archive_fragments', {}) and '://' not in source):
                    requests.setdefault(source, []).append(detail)
        sources = list(requests)
        for start in range(0, len(sources), 500):
            batch = sources[start:start + 500]
            params = ','.join('?' for _ in batch)
            for source, target in self.db.execute(f'''SELECT f.source, MIN(f.target)
                    FROM fragments f JOIN articles a ON a.key=f.article_key
                    JOIN versions v ON v.article_key=a.key AND v.revision=a.revision
                    WHERE f.article_key GLOB 'official-*' AND v.state='complete' AND v.translator='assistant'
                    AND f.source IN ({params}) GROUP BY f.source
                    HAVING MAX(f.ambiguous)=0 AND COUNT(DISTINCT f.target)=1''', batch):
                for detail in requests[source]:
                    detail.setdefault('reviewed_fragments', {})[source] = target

    def dispatch(self, operation, args):
        if operation == 'register_history':
            with self.db:
                self.db.executemany("INSERT OR IGNORE INTO articles(key,revision,owner,checked_at) VALUES(?,0,'assistant',0)",
                                    [(key,) for key in args['keys']])
            return True
        if operation == 'get':
            return self.get(args['key'])
        if operation == 'public_article':
            if not args['key'].startswith('official-'):
                published = self.db.execute('SELECT revision FROM public_news_versions WHERE article_key=?',
                                            (args['key'],)).fetchone()
                return self.get(args['key'], published['revision']) if published else None
            row = self.db.execute('''SELECT a.revision FROM articles a JOIN versions v
                ON v.article_key=a.key AND v.revision=a.revision
                WHERE a.key=? AND COALESCE(json_extract(v.original,'$.detail.excerpt'),0)=0''',
                (args['key'],)).fetchone()
            if not row:
                return None
            result = self.get(args['key'], row['revision'])
            if result and result['detail'].get('translation_state') != 'complete':
                previous = self.db.execute('''SELECT v.revision, v.translated
                    FROM versions v WHERE v.article_key=? AND v.revision<?
                      AND COALESCE(json_extract(v.original,'$.detail.excerpt'),0)=0
                      AND v.state='complete' AND v.translated IS NOT NULL
                    ORDER BY v.revision DESC LIMIT 1''',
                    (args['key'], row['revision'])).fetchone()
                if previous:
                    translated = json.loads(previous['translated'])
                    result['detail'].update({name: translated.get(name, '')
                                             for name in ('title_zh', 'message_zh')})
                    result['detail']['translation_fallback_revision'] = previous['revision']
            return result
        if operation == 'public_summaries':
            return {r['article_key']: dict(r) for r in self.db.execute("""SELECT p.article_key, p.revision,
                substr(v.chinese_text,1,600) AS summary FROM public_news_versions p
                JOIN versions v USING(article_key,revision)""")}
        if operation == 'public_titles':
            rows = self.db.execute('''WITH visible AS (
                SELECT key AS article_key, revision FROM articles WHERE key LIKE 'official-%'
                UNION ALL SELECT article_key, revision FROM public_news_versions WHERE article_key NOT LIKE 'official-%')
                SELECT v.article_key, v.revision, v.original_title AS title,
                v.translated_title AS title_zh, v.state,
                (v.translator='assistant' AND v.state='complete') AS reviewed,
                json_extract(v.original,'$.detail.post_at') AS post_at
                FROM visible JOIN versions v USING(article_key,revision)
                WHERE COALESCE(json_extract(v.original,'$.detail.excerpt'),0)=0''')
            result, groups = {}, {}
            for row in rows:
                item = dict(row)
                result[row['article_key']] = item
                if row['article_key'].startswith('official-') and row['post_at']:
                    groups.setdefault((row['post_at'], row['title']), []).append(item)
            # Read bodies only for ambiguous pairs. Keep them out of the title response.
            for group in groups.values():
                if len(group) < 2:
                    continue
                matches = {}
                for item in group:
                    original = self.db.execute('SELECT original FROM versions WHERE article_key=? AND revision=?',
                                               (item['article_key'], item['revision'])).fetchone()
                    identity = _official_identity(json.loads(original[0])['detail'])
                    if identity:
                        matches.setdefault(identity, []).append(item)
                for copies in matches.values():
                    if len(copies) > 1:
                        for item in copies:
                            item['same_announcement'] = copies[0]['article_key']
            return result
        if operation == 'overdue_translations':
            return [dict(r) for r in self.db.execute("""WITH stalled AS (
                SELECT a.key, min(v.revision) AS first_revision, min(v.created_at) AS started_at
                FROM articles a JOIN versions v ON v.article_key=a.key
                WHERE a.owner IN ('baidu','assistant') AND v.revision > COALESCE(
                    (SELECT max(done.revision) FROM versions done WHERE done.article_key=a.key AND done.state='complete'),0)
                GROUP BY a.key)
                SELECT s.*, a.revision, a.error, v.original_title AS title FROM stalled s
                JOIN articles a USING(key) JOIN versions v ON v.article_key=a.key AND v.revision=a.revision
                WHERE julianday(s.started_at)<=julianday('now','-2 hours') AND NOT EXISTS (
                    SELECT 1 FROM translation_alerts t WHERE t.article_key=s.key AND t.first_revision=s.first_revision)
                ORDER BY s.started_at, s.key""")]
        if operation == 'alert_sent':
            rows = args.get('rows', [args])
            with self.db:
                self.db.executemany('INSERT OR IGNORE INTO translation_alerts VALUES(?,?)',
                                    ((row['key'], row['first_revision']) for row in rows))
            return True
        if operation == 'article_status':
            key = args['key']
            revision = ('(SELECT revision FROM published_news_source_articles WHERE article_key=a.key)'
                        if key.startswith('update-') else 'a.revision')
            row = self.db.execute(f'''SELECT v.revision, v.state, a.error
                FROM articles a JOIN versions v ON v.article_key=a.key AND v.revision={revision}
                WHERE a.key=?''', (key,)).fetchone()
            if row:
                state = row['state']
                if state != 'complete' and row['error'].startswith('translation '):
                    state = 'review_required'
                return {'archive_revision': row['revision'], 'translation_state': state}
            return None
        if operation == 'get_published_source_article':
            row = self.db.execute('SELECT revision FROM published_news_source_articles WHERE article_key=?',
                                  (args['key'],)).fetchone()
            return self.get(args['key'], row['revision']) if row else None
        if operation == 'source_links':
            names = args.get('names', {})
            return list({row['url']: {'url': row['url'], 'label': names.get(row['source'], row['source'])}
                         for row in self.db.execute("""SELECT source,url FROM news_source_items
                             WHERE article_key=? AND state='linked' ORDER BY source,url""", (args['key'],))}.values())
        if operation in ('source_index', 'source_story'):
            items = []
            query = '''SELECT v.original,v.translated_title FROM published_news_source_articles s
                       JOIN versions v ON v.article_key=s.article_key AND v.revision=s.revision'''
            keys = args.get('keys', [])[:50]
            if operation == 'source_story':
                if not keys:
                    return []
                query += ' WHERE s.article_key IN (' + ','.join('?' for _ in keys) + ')'
            for row in self.db.execute(query, keys):
                detail = json.loads(row['original'])['detail']
                item = {key: detail[key] for key in ('announce_id', 'title', 'post_at', 'source',
                        'url', 'category', 'update_at', 'image', 'source_name', 'region') if key in detail}
                if not item.get('image'):
                    for tag in re.findall(r'<img\b[^>]*>', detail.get('message', ''), re.I):
                        image = re.search(r'\bsrc="(https://[^"]+)"', tag, re.I)
                        if image and not re.search(r'(?:icon|logo|banner|spacer|tracking|pixel)[_.-]', image[1], re.I):
                            item['image'] = html.unescape(image[1])
                            break
                items.append({**item, 'title_zh': row['translated_title']})
            return sorted(items, key=lambda item: (item['post_at'], item['announce_id']), reverse=True)
        if operation == 'titles':
            return {row['key']: {'title': row['original_title'], 'title_zh': row['translated_title'],
                                 **({'reviewed': row['translator'] == 'assistant' and row['state'] == 'complete'}
                                    if args.get('include_reviewed') else {})}
                    for row in self.db.execute('''SELECT a.key,v.original_title,v.translated_title,v.translator,v.state
                        FROM articles a JOIN versions v ON v.article_key=a.key AND v.revision=a.revision
                        WHERE v.translated_title!='' ''')}
        if operation == 'search_documents':
            if args.get('published_only'):
                version_join = '''JOIN public_news_versions p ON p.article_key=a.key
                    JOIN versions v ON v.article_key=p.article_key AND v.revision=p.revision'''
            else:
                version_join = '''LEFT JOIN news_source_articles s ON s.article_key=a.key
                    LEFT JOIN published_news_source_articles p ON p.article_key=a.key
                    JOIN versions v ON v.article_key=a.key AND v.revision=CASE WHEN s.article_key IS NULL THEN a.revision ELSE p.revision END'''
            rows = self.db.execute(f'''SELECT a.key,v.revision,v.original_title,v.translated_title,v.state,
                    v.japanese_text,v.chinese_text,v.original FROM articles a {version_join}
                WHERE a.key > ? ORDER BY a.key LIMIT ?''',
                (str(args.get('after', '')), min(256, max(1, int(args.get('limit', 128)))))).fetchall()
            documents = []
            for row in rows:
                item = dict(row)
                detail = json.loads(item.pop('original')).get('detail') or {}
                item['metadata'] = {key: detail.get(key, '') for key in ('post_at', 'update_at', 'image', 'type', 'source', 'url', 'source_name', 'category')}
                documents.append(item)
            return documents
        if operation == 'search':
            query = str(args.get('q', '')).strip().casefold()
            if not query:
                return []
            limit = min(200, max(1, int(args.get('limit', 50))))
            like = '%' + query + '%'
            rows = self.db.execute('''SELECT a.key,a.revision,v.original_title,v.translated_title,v.state,
                    v.japanese_text,v.chinese_text
                FROM articles a JOIN versions v ON v.article_key=a.key AND v.revision=a.revision
                WHERE lower(v.original_title) LIKE ? OR lower(v.translated_title) LIKE ?
                   OR lower(v.japanese_text) LIKE ? OR lower(COALESCE(v.chinese_text,'')) LIKE ?
                ORDER BY a.checked_at DESC LIMIT ?''', (like, like, like, like, limit)).fetchall()
            return [dict(row) for row in rows]
        if operation == 'source_failure':
            now = time.time()
            delay = 3600
            old = self.db.execute('SELECT * FROM source_failures WHERE key=?', (args['key'],)).fetchone()
            permanent = args.get('status') in (404, 410) or re.search(r'HTTP (?:404|410)\b', args.get('error', ''))
            archived = self.get(args['key']) if permanent else None
            detail = (archived or {}).get('detail', {})
            if detail.get('translation_state') == 'complete' and detail.get('title_zh') and detail.get('message_zh'):
                previous_delay = old['next_at'] - old['checked_at'] if old else 0
                delay = min(30 * 86400, max(7 * 86400, previous_delay * 2))
            with self.db:
                self.db.execute('INSERT OR REPLACE INTO source_failures(key,checked_at,next_at,error) VALUES(?,?,?,?)',
                                (args['key'], now, now+delay, args.get('error', 'source unavailable')[:200]))
            return True
        if operation == 'source_status':
            row = self.db.execute('SELECT * FROM source_failures WHERE key=?', (args['key'],)).fetchone()
            return dict(row) if row else None
        if operation == 'put':
            return self.put(args['key'], args['data'], args.get('owner', 'baidu'), args.get('track_topics', False))
        if operation == 'topic_queue':
            return [{'key': row['article_key'], 'revision': row['revision'], 'cursor': row['cursor'], 'detail': json.loads(row['original'])['detail'],
                     'text': row['japanese_text'], 'localizedTitle': row['translated_title']} for row in self.db.execute('''
                SELECT t.article_key,t.rowid AS cursor,v.revision,v.original,v.japanese_text,v.translated_title FROM automatic_news_topics t
                JOIN articles a ON a.key=t.article_key
                JOIN versions v ON v.article_key=a.key AND v.revision=a.revision
                WHERE (t.matched_revision IS NOT v.revision OR ?) AND t.rowid>?
                ORDER BY t.rowid LIMIT 20''', (bool(args.get('recheck')), args.get('after', 0)))]
        if operation == 'topic_complete':
            with self.db:
                for row in args['rows']:
                    current = self.db.execute('SELECT revision FROM articles WHERE key=?', (row['key'],)).fetchone()
                    if current and row.get('revision', current['revision']) == current['revision']:
                        revision = current['revision']
                        self.store_topics(row['key'], row['topics'])
                        self.db.execute('UPDATE automatic_news_topics SET matched_revision=? WHERE article_key=?', (revision, row['key']))
            return True
        if operation == 'topic_records':
            return {row['article_key']: dict(json.loads(row['topics']), title=row['translated_title'] or row['original_title'],
                                              source_name=row['source_name'] or '', category=row['category'] or '')
                    for row in self.db.execute('''
                SELECT t.article_key,t.topics,v.original_title,v.translated_title,
                       json_extract(v.original,'$.detail.source_name') AS source_name,
                       json_extract(v.original,'$.detail.category') AS category FROM automatic_news_topics t
                JOIN articles a ON a.key=t.article_key
                LEFT JOIN news_source_articles s ON s.article_key=a.key
                LEFT JOIN published_news_source_articles p ON p.article_key=a.key
                JOIN versions v ON v.article_key=a.key AND v.revision=CASE WHEN s.article_key IS NULL THEN a.revision ELSE p.revision END
                WHERE t.topics IS NOT NULL AND t.topics!='{}' ''')}
        if operation == 'translate':
            return self.translate(args['key'], args['revision'], args['detail'], args['translator'], args.get('topics'))
        if operation == 'jobs':
            return self.jobs(args.get('owner', 'baidu'), args.get('limit', 10), args.get('claim', False))
        if operation == 'retry':
            with self.db:
                self.db.execute('''UPDATE articles SET next_at=?,lease_until=0,error=? WHERE key=? AND revision=?
                    AND EXISTS (SELECT 1 FROM versions v WHERE v.article_key=articles.key
                                AND v.revision=articles.revision AND v.state!='complete')''',
                    (time.time()+max(60, args.get('delay', 3600)), args.get('error', 'translation incomplete')[:200], args['key'], args['revision']))
            return True
        if operation == 'stats':
            return [dict(row) for row in self.db.execute('''SELECT a.owner,v.state,count(*) AS count
                FROM articles a JOIN versions v ON v.article_key=a.key AND v.revision=a.revision GROUP BY a.owner,v.state
                UNION ALL SELECT owner,'awaiting_source',count(*) FROM articles WHERE revision=0 GROUP BY owner''')]
        if operation == 'backup':
            destination = sqlite3.connect(args['path'])
            try:
                self.db.backup(destination)
            finally:
                destination.close()
            return True
        raise ValueError('Unknown archive operation')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file')
    args = parser.parse_args()
    archive = NewsDatabase(args.file)
    for line in sys.stdin:
        request = {}
        try:
            request = json.loads(line)
            result = archive.dispatch(request['operation'], request.get('args', {}))
            response = {'id': request.get('id'), 'result': result}
        except Exception as error:
            response = {'id': request.get('id'), 'error': str(error)}
        print(json.dumps(response, ensure_ascii=False), flush=True)
    archive.db.close()


if __name__ == '__main__':
    main()
