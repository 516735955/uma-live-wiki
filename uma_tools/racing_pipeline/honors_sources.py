"""Read overseas official hall lists for the registered prototype roster."""
import re
import unicodedata
from collections import defaultdict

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
