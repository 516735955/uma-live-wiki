"""Read overseas official hall lists for the registered prototype roster."""
import re
import unicodedata
from collections import defaultdict
from urllib.parse import urlsplit

from bs4 import BeautifulSoup


def name_key(value):
    value = unicodedata.normalize('NFKC', value).replace('’', "'")
    return re.sub(r'\s+', ' ', value).strip().casefold()


def new_zealand_hall(html, url, horses):
    soup = BeautifulSoup(html, 'html.parser')
    table = next((table for table in soup.select('table')
                  if (heading := table.find('tr')) and
                  [cell.get_text(' ', strip=True) for cell in heading.select('th,td')][:2]
                  == ['Name of Horse', 'Year of Induction']), None)
    if table is None:
        raise ValueError('New Zealand official horse hall columns are unavailable')
    roster = defaultdict(list)
    for key, horse in horses.items():
        if horse.get('cids') and horse.get('en'):
            roster[name_key(horse['en'])].append(key)
    found = {}
    entries = 0
    for row in table.select('tr')[1:]:
        cells = row.select('th,td')
        if len(cells) < 2:
            continue
        name, year = [cell.get_text(' ', strip=True) for cell in cells[:2]]
        if not name or not re.fullmatch(r'20\d{2}', year):
            continue
        entries += 1
        matches = roster[name_key(name)]
        if len(matches) == 1:
            found[matches[0]] = {'name': name, 'year': int(year), 'source': url,
                                 'institution': '新西兰赛马殿堂'}
    if not entries:
        raise ValueError('New Zealand official horse hall list is empty')
    return found


def british_hall(html, url, horses):
    soup = BeautifulSoup(html, 'html.parser')
    heading = soup.find('h1')
    if (urlsplit(url).hostname != 'horseracinghof.com' or
            urlsplit(url).path.rstrip('/') != '/hall-of-famers' or
            heading is None or heading.get_text(' ', strip=True) != 'Hall of Famers'):
        raise ValueError('British official hall directory is unavailable')
    roster = defaultdict(list)
    for key, horse in horses.items():
        if horse.get('cids') and horse.get('en'):
            roster[name_key(horse['en'])].append(key)
    entries = {}
    for card in soup.select('a.big-card__inner[href]'):
        role = card.select_one('.big-card__sub-header')
        name = card.select_one('h2.big-card__header')
        year = card.select_one('.big-card__pre-header')
        if role is None or role.get_text(' ', strip=True) != 'Horse':
            continue
        source = card['href']
        parsed = urlsplit(source)
        if (parsed.hostname != 'horseracinghof.com' or
                not re.fullmatch(r'/hall-of-famers/[a-z0-9-]+/?', parsed.path) or
                name is None or year is None):
            raise ValueError('British horse hall card is incomplete')
        name, year = name.get_text(' ', strip=True), year.get_text(' ', strip=True)
        if not name or not re.fullmatch(r'20\d{2}', year):
            raise ValueError('British horse hall name or induction year is missing')
        entry = {'name': name, 'year': int(year), 'source': source,
                 'institution': '英国赛马殿堂'}
        if source in entries and entries[source] != entry:
            raise ValueError('British horse hall cards disagree')
        entries[source] = entry
    if not entries:
        raise ValueError('British official horse hall list is empty')
    found = {}
    for entry in entries.values():
        matches = roster[name_key(entry['name'])]
        if len(matches) == 1:
            key = matches[0]
            if key in found and found[key] != entry:
                raise ValueError('British horse hall identity is duplicated')
            found[key] = entry
    return found
