"""Read named people from the American racing museum's published directory."""
import re
import unicodedata
from datetime import datetime
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

BASE = 'https://www.racingmuseum.org'


def name_key(value):
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', value).casefold())


def directory(html, url):
    found = {}
    for link in BeautifulSoup(html, 'html.parser').select('a[href]'):
        target = urljoin(url, link['href'])
        role = re.fullmatch(r'/hall-of-fame/(jockey|trainer)/[^/]+/?', urlsplit(target).path)
        name = link.get_text(' ', strip=True)
        if urlsplit(target).hostname == 'www.racingmuseum.org' and role and name:
            found.setdefault((role[1], name_key(name)), set()).add(target)
    if not found:
        raise ValueError('American museum person directory is unavailable')
    return found


def person(html, url, expected_name):
    soup = BeautifulSoup(html, 'html.parser')
    heading = soup.find('h1')
    name = heading.get_text(' ', strip=True) if heading else ''
    if name_key(name) != name_key(expected_name):
        raise ValueError('American museum person does not match the full registered name')
    fields = {}
    for row in soup.select('.row'):
        cells = row.find_all('div', recursive=False)
        if len(cells) == 2 and cells[1].find('h4'):
            label = cells[0].get_text(' ', strip=True)
            if label in ['Born', 'Career', 'Inducted']:
                fields[label] = cells[1].get_text(' ', strip=True)
    birth = re.fullmatch(r'([A-Za-z.]+\s+\d{1,2},\s*\d{4})(?:,\s*(.+))?', fields.get('Born', ''))
    if not birth or not re.fullmatch(r'\d{4}', fields.get('Inducted', '')):
        raise ValueError('American museum birth or induction fields are missing')
    raw = birth[1].replace('.', '')
    birthday = None
    for pattern in ['%B %d, %Y', '%b %d, %Y']:
        try:
            birthday = datetime.strptime(raw, pattern).date().isoformat()
            break
        except ValueError:
            continue
    if not birthday:
        raise ValueError('American museum birth date is not recognized')
    career = fields.get('Career', '').replace('–', '-').replace('—', '-')
    if not re.fullmatch(r'\d{4}-(?:\d{4})?', career):
        raise ValueError('American museum career years are not recognized')
    images = [image for image in soup.select('img[src]')
              if '/sites/default/files/hall-of-fame/' in image['src'] and image.get('alt', '').strip()]
    portrait = next((image for image in images if not re.search(r'\b(?:and|at|in|aboard)\b', image['alt'], re.I)),
                    images[0] if images else None)
    caption = portrait['alt'] if portrait else ''
    credit = re.search(r'\(([^()]+)\)\s*$', caption)
    image_year = re.search(r'\b(?:18|19|20)\d{2}\b', caption)
    return {'name': name, 'birthday': birthday, 'birthplace': birth[2] or '', 'career': career,
            'inducted': int(fields['Inducted']), 'source': url,
            'image': urljoin(url, portrait['src']) if portrait else '', 'reported_caption': caption,
            'image_year': image_year[0] if image_year else '', 'credit': credit[1] if credit else ''}
