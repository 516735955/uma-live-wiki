"""Read public publisher indexes and extract bounded article excerpts."""

from dataclasses import dataclass
from datetime import date
import json
import re
from urllib.parse import parse_qs, urljoin, urlsplit
from xml.etree import ElementTree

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


def prtimes(body, source):
    root = ElementTree.fromstring(body)
    company = int(parse_qs(urlsplit(source['url']).query)['company_id'][0])
    rows = []
    for item in root.findall('{http://purl.org/rss/1.0/}item'):
        item_url = item.findtext('{http://purl.org/rss/1.0/}link', '')
        title = item.findtext('{http://purl.org/rss/1.0/}title', '')
        stamp = item.findtext('{http://purl.org/dc/elements/1.1/}date', '')
        press_id = re.fullmatch(r'https://prtimes\.jp/main/html/rd/p/0*(\d+)\.0*(\d+)\.html/?', item_url)
        if press_id and int(press_id[2]) == company and title and stamp:
            rows.append(candidate(source, press_id[1], title, item_url, stamp))
    return rows


def press_detail(body, row):
    root = soup(body)
    article = root.select_one('article')
    if not article:
        raise ValueError('Press release body missing')
    title = root.find('meta', property='og:title')
    if not title or title_key(title.get('content', '')) != title_key(row.title):
        raise ValueError('Press release title does not match index')
    # Keep substantive paragraphs, excluding the company attribution and boilerplate.
    paragraphs = [clean(p.get_text(' ', strip=True)) for p in article.select('p')]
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
    def read(source, fetch, previous, since, pages):
        body, headers = fetch(source['url'], previous)
        return parse(body, source), headers
    return read


def radio_pages(source, fetch, previous, since, pages):
    url = source['url']
    body, headers = fetch(url, previous)
    rows = radio(body, source)
    seen = {url}
    while len(seen) < pages and (not rows or min(row.published for row in rows) >= since):
        target = html_next_page(body, source)
        if not target or target in seen:
            break
        seen.add(target)
        body, _ = fetch(target)
        rows.extend(radio(body, source))
    return rows, headers


def global_pages(source, fetch, previous, since, pages):
    found = []
    for label, page_limit in ((3, pages), (0, min(pages, 2))):
        for page in range(page_limit):
            body, headers = fetch(source['url'], payload={'announce_label': label, 'limit': 50, 'offset': 50 * page})
            rows, has_next = global_portal(body, source)
            if label == 0:
                rows = [row for row in rows if re.search(r'World Tour|collaboration|Concert|exhibition|Anime|'
                                                        r'cancell?ation|cancell?ed|official broadcast', row.title, re.I)]
            found.extend(rows)
            if not has_next:
                break
    return found, headers


ADAPTERS = {
    'prtimes': Adapter(single_page(prtimes), press_detail),
    'magazine': Adapter(single_page(magazine)),
    'radio': Adapter(radio_pages),
    'film': Adapter(single_page(film)),
    'exhibition': Adapter(single_page(exhibition)),
    'global': Adapter(global_pages),
}
