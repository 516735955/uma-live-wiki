"""Read public publisher indexes and preserve their article bodies."""

from dataclasses import dataclass
from datetime import date
import json
import re

from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

from bs4 import BeautifulSoup, Comment

from pipelines.maintenance.news_source_rules import BOILERPLATE, BRAND, canonical_url, clean, title_key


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
    body_html: str = ''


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


ARTICLE_TAGS = frozenset(('a p br div span strong b em i u s ul ol li dl dt dd '
                          'blockquote h1 h2 h3 h4 h5 h6 hr '
                          'table thead tbody tfoot tr th td figure figcaption img iframe').split())
NUMERIC_ATTRS = ('width', 'height', 'colspan', 'rowspan', 'start', 'value')


TOC_LABELS = frozenset(('目次', '文章目录', '目录', 'table of contents', 'contents', 'index'))
PROMO_URL = re.compile(r'cgworld\.jp/special/subscription-plan|subscription-plan_banner', re.I)


def _is_toc_list(node, page_url):
    if not node or node.name not in ('ul', 'ol'):
        return False
    items = node.find_all('li', recursive=False)
    if not items:
        return True
    base = urlsplit(page_url)
    base_prefix = base.path.rstrip('/')
    for item in items:
        links = item.find_all('a', href=True)
        if not links:
            if item.get_text(strip=True):
                return False
            continue
        href = links[0]['href'].strip()
        if href.startswith('#'):
            continue
        parsed = urlsplit(urljoin(page_url, href))
        if parsed.fragment and parsed.hostname == base.hostname and (
                not base_prefix or parsed.path.startswith(base_prefix)):
            continue
        return False
    return True


def _strip_article_noise(root, page_url):
    for comment in root.find_all(string=lambda text: isinstance(text, Comment)):
        comment.extract()
    for node in list(root.select('figure, div, p')):
        if not node.parent:
            continue
        links = node.find_all('a', href=True)
        imgs = node.find_all('img', src=True)
        if (any(PROMO_URL.search(a.get('href', '')) for a in links)
                or any(PROMO_URL.search(img.get('src', '')) for img in imgs)):
            if not node.get_text(strip=True):
                node.decompose()
                continue
    for node in list(root.find_all(['div', 'p', 'h2', 'h3', 'h4'])):
        if not node.parent:
            continue
        label = re.sub(r'\s+', ' ', node.get_text(' ', strip=True)).strip().lower()
        if label not in TOC_LABELS or node.find(['img', 'iframe']):
            continue
        # Case 1: label + list inside the same wrapper div
        parent = node.parent
        sibling = node.find_next_sibling()
        if sibling and sibling.name in ('ul', 'ol') and _is_toc_list(sibling, page_url):
            prev = node.find_previous_sibling()
            if prev and prev.name == 'hr':
                prev.decompose()
            node.decompose()
            sibling.decompose()
            continue
        if parent and parent.name == 'div':
            nested_list = parent.find(['ul', 'ol'])
            other_text = re.sub(r'\s+', ' ', parent.get_text(' ', strip=True)).strip().lower()
            if nested_list and _is_toc_list(nested_list, page_url) and other_text == label:
                parent.decompose()
                continue
    for _ in range(3):
        changed = False
        for li in list(root.find_all('li')):
            if not li.get_text(strip=True) and not li.find(['img', 'iframe']):
                li.decompose()
                changed = True
        for lst in list(root.find_all(['ul', 'ol'])):
            if not lst.find('li'):
                lst.decompose()
                changed = True
        for block in list(root.find_all(['p', 'div', 'figure'])):
            if not block.get_text(strip=True) and not block.find(['img', 'iframe', 'hr', 'table']):
                block.decompose()
                changed = True
        if not changed:
            break


def article_html(markup, url):
    root = soup(markup)
    for node in root.select('script,style,object,embed,form,template,noscript,svg'):
        node.decompose()
    fragments = {node['href'][1:] for node in root.select('a[href^="#"]') if len(node['href']) > 1}
    anchors = {node['id'] for node in root.find_all(id=True)
               if node.name in ARTICLE_TAGS and node['id'] in fragments}
    for node in list(root.find_all()):
        if node.name == 'del' or 'line-through' in node.get('style', ''):
            deleted = root.new_tag('s')
            node.wrap(deleted)
            if node.name == 'del':
                node.unwrap()
                continue
        if node.name not in ARTICLE_TAGS:
            node.unwrap()
            continue
        if node.name in ('br', 'hr', 'img'):
            for child in reversed(node.contents[:]):
                node.insert_after(child.extract())
        attrs = node.attrs
        node.attrs = {key: attrs[key] for key in ('alt', 'title') if attrs.get(key)}
        if attrs.get('id') in anchors:
            node['id'] = attrs['id']
        for key in NUMERIC_ATTRS:
            if re.fullmatch(r'\d{1,5}', attrs.get(key, '')):
                node[key] = attrs[key]
        attr = 'href' if node.name == 'a' else 'src' if node.name in ('img', 'iframe') else None
        if not attr:
            continue
        value = attrs.get(attr, '')
        if node.name == 'img':
            value = attrs.get('data-src') or attrs.get('data-original') or value
        value = value.strip()
        target = urljoin(url, value)
        parsed = urlsplit(target)
        safe = value and parsed.scheme in ('http', 'https') and parsed.hostname and not parsed.username
        if node.name == 'iframe':
            safe = (safe and parsed.scheme == 'https' and parsed.hostname in
                    ('youtube.com', 'www.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com')
                    and parsed.path.startswith('/embed/'))
        if safe:
            node[attr] = value if attr == 'href' and value.startswith('#') and value[1:] in anchors else target
        elif node.name in ('img', 'iframe'):
            node.decompose()
    _strip_article_noise(root, url)
    if not any((root.get_text(strip=True), root.select_one('img,iframe'))):
        return ''
    return root.decode_contents(formatter='minimal').strip()


def iso_day(value):
    match = re.match(r'(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})', value or '')
    if not match:
        raise ValueError('Source date missing or malformed')
    return date(*(int(part) for part in match.groups())).isoformat()


def candidate(source, key, title, url, published, **extra):
    return Candidate(source['id'], str(key), clean(title), canonical_url(url), iso_day(published), **extra)


def prtimes_url(url):
    # Older archived rows and absolute publisher links predate the domain move.
    prefix = 'https://prtimes.jp/main/html/rd/p/'
    return 'https://prtimes.com/main/html/rd/p/' + url[len(prefix):] if url.startswith(prefix) else url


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
        url = prtimes_url(urljoin(source['url'], item['url']))
        if urlsplit(url).netloc != urlsplit(source['url']).netloc:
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
    content = article.select_one('#press-release-body')
    if content is None:
        raise ValueError('Press release body missing')
    return content.decode_contents()


def magazine(body, source, subject_tags=()):
    rows = []
    for item in json.loads(body):
        if not item.get('_id') or not item.get('_published_at') or not item.get('description') or not item.get('title'):
            continue
        key = item['_id']
        lead = excerpt(item['description'])
        tags = {str((item.get('tag') or {}).get('_id')) for item in item.get('tags', ())}
        assigned = bool(tags.intersection(subject_tags) and BRAND.search(re.split(r'[。！？]', lead, maxsplit=1)[0]))
        rows.append(candidate(source, key, item['title'], f'https://magazine.cygames.co.jp/ja/archives/{key}',
                              item['_published_at'], body=lead, assigned=assigned))
    return rows


def magazine_pages(source, fetch, previous, since):
    body, headers = fetch(source['url'], previous)
    tag_data, _ = fetch(urljoin(source['url'], '../object/tag.json'))
    tags = {key for key, tag in json.loads(tag_data).items() if BRAND.search(tag.get('name', ''))}
    return magazine(body, source, tags), headers


def magazine_detail(row, source, fetch):
    endpoint = urljoin(source['url'], '../detail/articles/' + row.external_id + '.json')
    body, _ = fetch(endpoint)
    article = json.loads(body)
    if str(article.get('_id')) != row.external_id or title_key(article.get('title')) != title_key(row.title):
        raise ValueError('Magazine article does not match index')
    return article.get('body', '')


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
        markup = item['content']['rendered']
        rows.append(candidate(source, key, title, url, item['date'], assigned=True,
                              updated=iso_day(item['modified']), body=excerpt(markup), body_html=markup))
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
        reference_only = (urlsplit(url).path.rstrip('/') == urlsplit(source['url']).path.rstrip('/') or
                          not urlsplit(url).path.startswith(urlsplit(source['url']).path))
        rows.append(candidate(source, key, title.get_text(' ', strip=True), url, stamp.get_text(' ', strip=True),
                              assigned=True, reference_only=reference_only))
    return rows


def html_archive_detail(body, row, source):
    content = soup(body).select_one(source['html']['body'])
    if content is None:
        raise ValueError('Official news article body missing')
    if source['html'].get('omit'):
        for node in content.select(source['html']['omit']):
            node.decompose()
    return content.decode_contents()


def editorial_pages(source, fetch, previous, since):
    rules = source['html']
    base = source['url']
    first, headers = fetch(base, previous)
    page = soup(first)
    host = urlsplit(base).hostname
    queue = [(base, page)]
    if 'months' in rules:
        months = set()
        for link in page.select(rules['months']):
            target = urljoin(base, link['href'])
            stamp = re.search(r'index(\d{4})(\d\d)\.html$', target)
            if stamp and urlsplit(target).hostname == host and stamp[1] >= '2016':
                if not since or (stamp[1] + '-' + stamp[2]) >= since[:7]:
                    months.add(target)
        if not months:
            raise ValueError('Monthly article archive is missing')
        queue = [(url, None) for url in sorted(months, reverse=True)]
    result = {}
    visited = set()
    while queue:
        url, listing = queue.pop(0)
        if url in visited:
            raise ValueError('Publisher index pagination repeats')
        visited.add(url)
        if listing is None:
            listing = soup(fetch(url)[0])
        entries = listing.select(rules['entry'])
        if not entries:
            raise ValueError(f'Publisher article index is missing at {url}')
        days = []
        for item in entries:
            title, date_node = item.select_one(rules['title']), item.select_one(rules['date'])
            if not title or not date_node:
                continue
            stamp = re.search(r'\d{4}[-./年]\d{1,2}[-./月]\d{1,2}', date_node.get_text(strip=True))
            if not stamp:
                continue
            day = iso_day(stamp[0])
            days.append(day)
            label = title.get_text(' ', strip=True)
            if not BRAND.search(label):
                continue
            link = item if item.name == 'a' else title
            target = urljoin(url, link['href'])
            parsed = urlsplit(target)
            if parsed.hostname != host or parsed.scheme not in ('http', 'https'):
                continue
            target = parsed._replace(scheme='https').geturl()
            native = parse_qs(parsed.query).get('id', [parsed.path.split('/')[-1].removesuffix('.html')])[0]
            key = re.sub(r'[^a-z0-9-]+', '-', native.lower()).strip('-')
            result[key] = candidate(source, key, label, target, day)
        if not days:
            raise ValueError('Publisher index dates are missing')
        if rules.get('next') and (not since or min(days) >= since):
            link = listing.select_one(rules['next'])
            if link:
                target = urljoin(url, link['href'])
                if urlsplit(target).hostname != host:
                    raise ValueError('Invalid next index page')
                queue.append((target, None))
    return list(result.values()), {**headers, 'checked_listing': True}


def editorial_detail(row, source, fetch):
    rules = source['html']
    documents = []
    pages = {1: row.url}
    index = 1
    while index in pages:
        url = pages[index]
        body = fetch(url)[0]
        if isinstance(body, bytes):
            body = body.decode('utf-8')
        # Some embeds close the enclosing block without closing the empty frame first.
        body = re.sub(r'(<iframe\b[^>]*>)(\s*)(?=</(?:div|figure|p)>)', r'\1</iframe>\2', body, flags=re.I)
        page = soup(body)
        parts = page.select(rules['body'])
        if not parts:
            raise ValueError('Publisher article body missing')
        if rules.get('article_pages'):
            base = urlsplit(row.url)
            key = rules['page_parameter']
            for link in page.select(rules['article_pages']):
                href = urlsplit(urljoin(url, link.get('href', '')))
                params = parse_qs(href.query)
                number = params.pop(key, ['1'])[0]
                if (number.isdecimal() and href.hostname == base.hostname and href.path == base.path
                        and params == parse_qs(base.query) and int(number) > 1):
                    pages[int(number)] = href.geturl()
        for part in parts:
            for redundant in part.select(rules['omit']):
                redundant.decompose()
            documents.append(part.decode_contents())
        index += 1
    if len(pages) != index - 1:
        raise ValueError('Publisher article pagination is incomplete')
    return '\n'.join(documents)


def anime_news_pages(source, fetch, previous, since):
    from pipelines.collectors.collect_anime_official import cingray_collection, season3_collection
    readers = {'cingray': cingray_collection, 'season3': season3_collection}
    items = readers[source['collection']]('news')['contents']
    rows = []
    for item in items:
        key = item['id']
        markup = item.get('text', '')
        rows.append(candidate(source, key.replace('_', '-'), item['title'], source['article_url'].format(id=key),
                              item['date'], assigned=True, updated=iso_day(item['updatedAt']),
                              body=excerpt(markup), body_html=markup))
    return rows, {}


def radio_detail(row, source, fetch):
    body, _ = fetch(row.url)
    content = soup(body).select_one('.entry_main')
    if content is None:
        raise ValueError('Radio article body missing')
    return content.decode_contents()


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
        rows.append(candidate(source, day + '-' + suffix, source['subject_label'] + ' ' + title,
                              source['url'] + '#' + suffix if suffix in {'map', 'ticket'} else source['url'],
                              day, assigned=True, distinct_url=False, body=title, body_html=str(update)))
    return rows


def global_portal(body, source):
    page = json.loads(body)
    if page.get('response_code') != 1 or not isinstance(page.get('information_list'), list):
        raise ValueError('Invalid English portal response')
    rows = []
    for item in page['information_list']:
        key = item['announce_id']
        markup = item.get('message', '')
        title = soup(item['title']).get_text(' ', strip=True)
        rows.append(candidate(source, key, title, f'https://umamusume.com/news/{key}/',
                              item['post_at'], body=excerpt(markup), assigned=True, language='en',
                              evidence=clean(soup(markup).get_text(' ', strip=True))[:2500],
                              updated=iso_day(item['update_at']) if item.get('update_at') else ''))
    return rows, bool(page.get('show_more_button'))


def global_detail(row, source, fetch):
    endpoint = urljoin(source['url'], 'pr_info_detail?format=json')
    body, _ = fetch(endpoint, payload={'announce_id': int(row.external_id)})
    response = json.loads(body)
    article = response.get('detail') or {}
    if response.get('response_code') != 1 or str(article.get('announce_id')) != row.external_id:
        raise ValueError('English portal article does not match index')
    return article.get('message', '')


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


def prtimes_detail(row, source, fetch):
    body, _ = fetch(prtimes_url(row.url))
    return press_detail(body, row, source)


def html_detail(read):
    def load(row, source, fetch):
        body, _ = fetch(row.url)
        return read(body, row, source)
    return load


ADAPTERS = {
    'prtimes': Adapter(prtimes_pages, prtimes_detail),
    'magazine': Adapter(magazine_pages, magazine_detail),
    'radio': Adapter(radio_pages, radio_detail),
    'film': Adapter(single_page(film)),
    'anime-news': Adapter(anime_news_pages),
    'editorial-index': Adapter(editorial_pages, editorial_detail),
    'html-archive': Adapter(single_page(html_archive), html_detail(html_archive_detail)),
    'exhibition': Adapter(single_page(exhibition)),
    'global': Adapter(global_pages, global_detail),
}
