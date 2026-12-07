"""Read public publisher indexes and extract bounded article excerpts."""

from dataclasses import dataclass
from datetime import date
import json
import re
from urllib.parse import urlencode, urljoin, urlsplit

from bs4 import BeautifulSoup

from news_source_rules import BOOK_DIGEST, BOILERPLATE, BRAND, canonical_url, clean, title_key


@dataclass(frozen=True)
class Candidate:
    source: str
    external_id: str
    title: str
    url: str
    published: str
    body: str = ''
    updated: str = ''
    assigned: bool = False
    language: str = 'ja'
    evidence: str = ''
    distinct_url: bool = True
    reference_only: bool = False


@dataclass(frozen=True)
class Adapter:
    read: object
    detail: object = None


def soup(body):
    return BeautifulSoup(body, 'html.parser', **({'from_encoding': 'utf-8'} if isinstance(body, bytes) else {}))


def excerpt(markup, max_chars=420):
    root = soup(markup)
    for node in root.select('script,style,iframe,template,noscript'):
        node.decompose()
    paragraphs = [clean(node.get_text(' ', strip=True)) for node in root.select('p,li')]
    paragraphs = [line for line in paragraphs if len(line) >= 18 and not BOILERPLATE.match(line)]
    text = ' '.join(paragraphs[:3]) if paragraphs else clean(root.get_text(' ', strip=True))
    if len(text) > max_chars:
        end = max(text.rfind(mark, max_chars // 3, max_chars) for mark in '。！？.!?')
        text = text[:end + 1] if end > 0 else text[:max_chars].rstrip() + '…'
    return text


def iso_day(value):
    match = re.match(r'(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})', value or '')
    if not match:
        raise ValueError('Source date missing or malformed')
    return date(*(int(part) for part in match.groups())).isoformat()


def candidate(source, key, title, url, published, **extra):
    return Candidate(source['id'], str(key), clean(title), canonical_url(url), iso_day(published), **extra)


def prtimes_page(body, source, offset):
    response = json.loads(body)
    data = response.get('data')
    if response.get('status') != 200 or not isinstance(data, dict) or not isinstance(data.get('data'), list):
        raise ValueError('Invalid PR TIMES publisher response')
    total = int(data['total'])
    items = data['data']
    if not items and offset < total:
        raise ValueError('PR TIMES publisher page ended before its reported total')
    rows = []
    for item in items:
        url = urljoin(source['url'], item['url'])
        if urlsplit(url).hostname != urlsplit(source['url']).hostname:
            raise ValueError('Unexpected PR TIMES publisher link')
        rows.append(candidate(source, item['id'], item['title'], url, item['release_comple_date']))
    return rows, offset + len(items) < total


def press_detail(body, row, source):
    root = soup(body)
    article = root.select_one('article')
    if not article:
        raise ValueError('Press release body missing')
    title = root.find('meta', property='og:title')
    if not title or title_key(title.get('content', '')) != title_key(row.title):
        raise ValueError('Press release title does not match index')
    # Keep substantive paragraphs, excluding the company attribution and boilerplate.
    content = article.select_one('#press-release-body') or article
    paragraphs = [clean(p.get_text(' ', strip=True)) for p in content.select('p') if p.get_text(strip=True)]
    if BOOK_DIGEST.search(row.title):
        paragraphs = [p for p in paragraphs if BRAND.search(p)]
    if re.search(r'ファウンディングパートナー|オフィシャルイベントパートナー', row.title):
        activation = [p for p in paragraphs if re.search(r'特設ブース|スペシャルステージ|ステージイベント|'
                                                        r'ウマ娘.*フォトスポット|ウマ娘.*チェッカーフラッグ', p)]
        if activation:
            paragraphs = activation
    body_text = excerpt(''.join('<p>' + escape_text(p) + '</p>' for p in paragraphs
                                if p and not BOILERPLATE.match(p)))
    if len(body_text) < 35:
        body_text = excerpt(escape_text(clean(content.get_text(' ', strip=True))))
    if len(body_text) < 35:
        raise ValueError('Press release excerpt missing')
    return body_text


def escape_text(value):
    from html import escape
    return escape(value, quote=False)


def magazine(body, source):
    rows = []
    for item in json.loads(body):
        if not item.get('_id') or not item.get('_published_at') or not item.get('description') or not item.get('title'):
            continue
        key = item['_id']
        rows.append(candidate(source, key, item['title'], f'https://magazine.cygames.co.jp/ja/archives/{key}',
                              item['_published_at'], body=excerpt(item['description'])))
    return rows


def radio(body, source):
    rows = []
    for item in soup(body).select('a[href]'):
        target = item['href']
        found = re.fullmatch(r'https://news\.1242\.com/article/(\d+)/?', target)
        headline = item.select_one('.title_txt')
        stamp = item.select_one('time')
        lead = item.select_one('.entry_excerpt')
        if found and headline and stamp and lead:
            rows.append(candidate(source, found[1], headline.get_text(' ', strip=True), target,
                                  stamp.get_text(' ', strip=True), body=excerpt(str(lead))))
    return rows


def film(body, source):
    rows = []
    for item in json.loads(body):
        if item.get('status') != 'publish':
            continue
        key = item['id']
        url = f'https://movie-umamusume.jp/news/article/index.html?post_id={key}'
        title = soup(item['title']['rendered']).get_text(' ', strip=True)
        rows.append(candidate(source, key, title, url, item['date'], assigned=True,
                              updated=iso_day(item['modified']), body=excerpt(item['content']['rendered'])))
    return rows


def html_archive(body, source):
    rules = source['html']
    rows = []
    for item in soup(body).select(rules['entry']):
        link = item if item.name == 'a' else item.select_one(rules['link'])
        stamp = item.select_one(rules['date'])
        title = item.select_one(rules['title'])
        if not link or not link.get('href') or not stamp or not title:
            continue
        url = urljoin(source['url'], link['href'])
        if urlsplit(url).hostname != urlsplit(source['url']).hostname:
            continue
        slug = urlsplit(url).path.rstrip('/').rsplit('/', 1)[-1]
        key = re.sub(r'[^a-z0-9]+', '-', slug.removesuffix('.html').lower()).strip('-')
        reference_only = not urlsplit(url).path.startswith(urlsplit(source['url']).path)
        rows.append(candidate(source, key, title.get_text(' ', strip=True), url, stamp.get_text(' ', strip=True),
                              assigned=True, reference_only=reference_only))
    return rows


def html_archive_detail(body, row, source):
    content = soup(body).select_one(source['html']['body'])
    if content is None:
        raise ValueError('Official news article body missing')
    return excerpt(str(content))


def exhibition(body, source):
    root = soup(body)
    fields = {clean(row.select_one('h3').get_text()): row.select_one('.top-about-list-data')
              for row in root.select('.top-about-lists li.top-about-list') if row.select_one('h3')}
    if not fields.get('会期') or not fields.get('会場'):
        raise ValueError('Exhibition information missing')
    rows = []
    for item in root.select('.top-news-list'):
        update, stamp = item.select_one('.top-news-list-text'), item.select_one('.top-news-list-day')
        if not update or not stamp:
            continue
        title = clean(update.get_text())
        day = iso_day(stamp.get_text(strip=True))
        suffix = 'site' if 'メインサイト' in title else 'update'
        if suffix == 'update':
            # The organizer's index uses anchors for distinct content areas.
            links = [link.get('href', '') for link in update.select('a[href]')]
            suffix = next((link.lstrip('#').rstrip('/') for link in links if re.fullmatch(r'[#a-z]+/?', link)), 'update')
        details = '　'.join(clean(fields[label].get_text(' ', strip=True)) for label in ('会期', '会場'))
        rows.append(candidate(source, day + '-' + suffix, source['subject_label'] + ' ' + title,
                              source['url'] + '#' + suffix if suffix in {'map', 'ticket'} else source['url'],
                              day, assigned=True, distinct_url=False, body=title + '　' + details))
    return rows


def global_portal(body, source):
    page = json.loads(body)
    if page.get('response_code') != 1 or not isinstance(page.get('information_list'), list):
        raise ValueError('Invalid English portal response')
    rows = []
    for item in page['information_list']:
        key = item['announce_id']
        markup = item.get('message', '')
        rows.append(candidate(source, key, item['title'], f'https://umamusume.com/news/{key}/',
                              item['post_at'], body=excerpt(markup), assigned=True, language='en',
                              evidence=clean(soup(markup).get_text(' ', strip=True))[:2500],
                              updated=iso_day(item['update_at']) if item.get('update_at') else ''))
    return rows, bool(page.get('show_more_button'))


def html_next_page(body, source):
    root = soup(body)
    next_page = root.select_one('link[rel="next"],a[rel="next"],a.next.page-numbers')
    if not next_page or not next_page.get('href'):
        return None
    url = urljoin(source['url'], next_page['href'])
    return url if urlsplit(url).hostname == urlsplit(source['url']).hostname else None


def single_page(parse):
    def read(source, fetch, previous, since):
        body, headers = fetch(source['url'], previous)
        return parse(body, source), headers
    return read


def radio_pages(source, fetch, previous, since):
    url = source['url']
    body, headers = fetch(url, previous)
    rows = radio(body, source)
    seen = {url}
    page_rows = rows
    while not since or not page_rows or max(row.published for row in page_rows) >= since:
        target = html_next_page(body, source)
        if not target:
            break
        if target in seen:
            raise ValueError('Search pagination repeats a previously read page')
        seen.add(target)
        body, _ = fetch(target)
        page_rows = radio(body, source)
        if not page_rows:
            raise ValueError('Search pagination returned no recognizable articles')
        rows.extend(page_rows)
    return rows, headers


def read_offsets(read_page, since):
    results = []
    seen = set()
    offset = 0
    while True:
        rows, has_next = read_page(offset)
        if has_next and not any(row.external_id not in seen for row in rows):
            raise ValueError('Publisher pagination stopped returning new articles')
        results.extend(rows)
        seen.update(row.external_id for row in rows)
        if not has_next or (since and rows and max(max(row.published, row.updated) for row in rows) < since):
            return results
        offset += len(rows)


def prtimes_pages(source, fetch, previous, since):
    def read_page(offset):
        url = source['url'] + '?' + urlencode({'limit': 40, 'skip': offset})
        body, _ = fetch(url)
        return prtimes_page(body, source, offset)
    return read_offsets(read_page, since), {}


def global_pages(source, fetch, previous, since):
    found = {}
    for label in source['labels']:
        def read_page(offset):
            body, _ = fetch(source['url'], payload={'announce_label': label, 'limit': 50, 'offset': offset})
            return global_portal(body, source)
        found.update((row.external_id, row) for row in read_offsets(read_page, since))
    return list(found.values()), {}


ADAPTERS = {
    'prtimes': Adapter(prtimes_pages, press_detail),
    'magazine': Adapter(single_page(magazine)),
    'radio': Adapter(radio_pages),
    'film': Adapter(single_page(film)),
    'html-archive': Adapter(single_page(html_archive), html_archive_detail),
    'exhibition': Adapter(single_page(exhibition)),
    'global': Adapter(global_pages),
}
