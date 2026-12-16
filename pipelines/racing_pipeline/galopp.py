"""Read the public Deutscher Galopp calendar and full historical result tables."""
import re
from datetime import datetime
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup

BASE = 'https://www.deutscher-galopp.de'


def text(node):
    return node.get_text(' ', strip=True) if node else ''


def bare_name(value):
    return re.sub(r'\s*\([A-Z]{2,3}\)$', '', value).strip()


def decimal(value):
    return float(value.replace('.', '').replace(',', '.')) if re.fullmatch(r'[\d.,]+', value) else None


def calendar(html, day):
    entries = []
    for link in BeautifulSoup(html, 'html.parser').select('a.rennenOuter[href]'):
        url = urljoin(BASE, link['href'])
        query = parse_qs(urlsplit(url).query)
        if query.get('d') != [day.replace('-', '')] or query.get('s') != ['R']:
            continue
        fields = re.search(r'\b(\d+)\s+Starter\b', text(link))
        distance = re.search(r'([\d.]+)\s*m\b', text(link))
        if not fields or not distance:
            continue
        entries.append({'url': url, 'field': int(fields[1]), 'distance': int(distance[1].replace('.', '')),
                        'number': int(text(link.select_one('.number')))})
    return entries


def result(html, url, expected):
    soup = BeautifulSoup(html, 'html.parser')
    head = soup.select_one('h3 .header-left-container')
    date_node = head.select_one('.startzeit') if head else None
    day = datetime.strptime(text(date_node), '%d.%m.%Y').date().isoformat()
    if day != expected['date']:
        raise ValueError('German result date does not match the career')
    course = text(head.select_one('.racetrack')) if head else ''
    if not course:
        raise ValueError('German result does not name its racecourse')
    table = soup.select_one('#ergebnis')
    headers = [text(cell) for cell in table.select('thead th')] if table else []
    if headers != ['Pl.', 'Name', 'Nr.', 'Box', 'Abstand', 'Gewinn', 'Besitzer', 'Trainer', 'Reiter', 'Gew.', 'Quote']:
        raise ValueError('German result columns are unavailable')
    rows = []
    for tr in table.select('tbody tr'):
        cells = tr.select('td')
        if len(cells) != len(headers):
            continue
        horse = cells[1].select_one('a[href]')
        identity = re.fullmatch(r'/gr/pferd/(\d+)/', horse.get('href', '')) if horse else None
        if not identity or not re.fullmatch(r'\d+\.', text(cells[0])):
            raise ValueError('German result has an unrecognized horse or finishing status')
        tooltip = cells[1].select_one('span[title]')
        details = BeautifulSoup(tooltip['title'], 'html.parser').get_text('\n', strip=True) if tooltip else ''
        parents = re.search(r'^Abstammung:\s*v\.(.*?)\s+-\s+(.*)$', details, re.M)
        age = re.search(r'^Alter:\s*(\d+)\s+Jahre', details, re.M)
        sex = re.search(r'^Geschlecht:\s*(Hengst|Stute|Wallach)', details, re.M)
        gender = {'Hengst': '牡', 'Stute': '牝', 'Wallach': 'セン'}.get(sex[1], '') if sex else ''
        origin = re.search(r'\(([A-Z]{2,3})\)$', text(horse))
        amount = re.fullmatch(r'([\d.,]+)\s*(DM|€)', text(cells[5]))
        currency = {'DM': 'DEM', '€': 'EUR'}.get(amount[2], '') if amount else ''
        original_amount = bool(amount and (currency == 'DEM' or int(day[:4]) >= 2002))
        row = {'place': text(cells[0]).strip('.'), 'number': decimal(text(cells[2])), 'frame': decimal(text(cells[3])),
               'horse': {'name': bare_name(text(horse)), 'url': urljoin(BASE, horse['href']),
                         'profile': {'性別': gender, '産地': origin[1] if origin else 'GER'}},
               'source_horse_id': 'deutscher-galopp-' + identity[1],
               'sex_age': ('セ' if gender == 'セン' else gender) + age[1] if age and gender else '',
               'age_system': 'modern', 'weight': decimal(text(cells[9]).removesuffix('kg').strip()),
               'jockey': {'name': text(cells[8]).split('/')[0], 'url': ''}, 'trainer': text(cells[7]).split('/')[0],
               'time': '', 'margin': text(cells[4]), 'popularity': None, 'odds': None,
               'earnings': decimal(amount[1]) if original_amount else None, 'earnings_currency': currency if original_amount else '',
               'earnings_unit': 1, 'reported_earnings': text(cells[5])}
        if age:
            row['horse']['born'] = int(day[:4]) - int(age[1])
        if parents:
            row.update(sire={'name': bare_name(parents[1]), 'url': ''}, dam={'name': bare_name(parents[2]), 'url': ''})
        rows.append(row)
    if len(rows) != expected['field'] or sorted(int(row['place']) for row in rows) != list(range(1, len(rows) + 1)):
        raise ValueError('German full result does not match the stated field')
    categories = text(head.find_next_sibling()) if head else ''
    group = re.search(r'Gruppe\s+(III|II|I)\b', categories)
    distance = re.search(r'([\d.]+)\s*m\b', categories)
    if not distance or int(distance[1].replace('.', '')) != expected['distance']:
        raise ValueError('German result distance does not match the career')
    source_id = parse_qs(urlsplit(url).query)['id'][0]
    return {'id': 'deutscher-galopp-' + day.replace('-', '') + '-' + source_id, 'date': day,
            'name': expected['name'], 'en': text(head.select_one('.racetitle')).removesuffix('...').strip(),
            'reported_name': text(head.select_one('.racetitle')).removesuffix('...').strip(),
            'course': expected['track'], 'source_course': course, 'number': expected.get('number'), 'grade': 'G' + group[1] if group else '',
            'surface': expected['surface'], 'condition': expected.get('condition', ''), 'distance': expected['distance'], 'field': len(rows), 'age_system': 'modern',
            'source_url': url, 'source_label': 'Deutscher Galopp 官方历史赛果', 'source_type': 'deutscher-galopp',
            'additional_sources': [{'label': '生涯与出赛核对', 'url': expected['source_url']}] if expected.get('source_url') else [],
            'earnings_currency': 'DEM' if int(day[:4]) < 2002 else 'EUR', 'earnings_unit': 1, 'entrants': rows}
