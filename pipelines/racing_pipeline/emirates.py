"""Read dated Emirates Racing Authority meetings and complete finishing orders."""
from datetime import date
from copy import deepcopy
import re
import unicodedata
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text, number

BASE = 'https://emiratesracing.com'
COURSES = {'メイダン': 'Meydan', 'ナドアルシバ': 'Nad Al Sheba Racecourse'}
SEXES = {'COLT': '牡', 'HORSE': '牡', 'FILLY': '牝', 'MARE': '牝', 'GELDING': 'セン'}
COLOURS = {'BAY': '鹿毛', 'DARK BAY': '黒鹿毛', 'BROWN': '青鹿毛', 'CHESTNUT': '栗毛', 'GREY': '芦毛', 'BLACK': '青毛'}


def name_key(value):
    value = re.sub(r'\s*\([A-Z]{2,3}\)\s*$', '', value)
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', value).encode('ascii', 'ignore').decode().casefold())


def retain_individual_times(entrants):
    """Older ERA tables repeat the winning time on every starter's row."""
    starters = [row for row in entrants if row['place'] != '取消']
    clocks = {row.get('time') for row in starters}
    shared_clock = len(starters) > 2 and len(clocks) == 1 and None not in clocks and '' not in clocks
    for row in entrants:
        if not row['place'].isdigit() or shared_clock and row['place'] != '1':
            row['time'] = ''


def meeting(html, source, day, course):
    parsed = urlsplit(source)
    if parsed.hostname != 'emiratesracing.com' or parsed.path != '/racecard/'+day+'/all/results':
        raise ValueError('ERA meeting URL does not identify the expected date')
    soup = BeautifulSoup(html, 'lxml')
    months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    stamp = date.fromisoformat(day)
    expected = f'{stamp.day:02d} {months[stamp.month-1]} {stamp.year} {COURSES[course]}'
    if text(soup.select_one('h1.racecard__subheading')) != expected:
        raise ValueError('ERA meeting date or course conflicts with the career')
    panel = soup.select_one('#panel-results[data-src]')
    if not panel or panel['data-src'] != 'racecard-results-all?date='+day:
        raise ValueError('ERA results fragment does not identify the meeting')
    links = {}
    for anchor in soup.select('a[href]'):
        url = urlsplit(urljoin(source, anchor['href']))
        match = re.fullmatch(r'/racecard/'+re.escape(day)+r'/(\d+)/results', url.path)
        if url.hostname == parsed.hostname and match:
            links[int(match[1])] = BASE+url.path
    if not links or sorted(links) != list(range(1, len(links)+1)):
        raise ValueError('ERA meeting race links are missing or incomplete')
    return BASE+'/ajax/'+panel['data-src'], links


def full_result(html, links, expected, horse):
    soup = BeautifulSoup(html, 'lxml')
    tables = soup.select('table.racecard-table__table--results')
    if len(tables) != len(links):
        raise ValueError('ERA results do not cover the published meeting races')
    matches = []
    for race_number, table in enumerate(tables, 1):
        header = table.parent.find_previous_sibling()
        heading = text(header.select_one('h2.racecard__heading')) if header else ''
        facts = [text(item) for item in header.select('.racecard__stats-list--primary .racecard__stats-list-item')] if heading else []
        if 'Thoroughbred' not in facts:
            continue
        distance = re.search(r'\b(\d{3,4}|[1-9],\d{3})\s*(?:m|metres|meters)\b', text(header), re.I)
        if not distance or int(distance[1].replace(',', '')) != expected.get('distance'):
            continue
        rows = table.select('tbody > tr')
        if not any(name_key(text(anchor)) == name_key(horse['en']) for anchor in table.select('.racecard-table__horse-name a')):
            continue
        entrants = []
        for row in rows:
            anchor = row.select_one('.racecard-table__horse-name a[href]')
            cells = row.find_all('td', recursive=False)
            if not anchor or len(cells) < 6:
                raise ValueError('ERA result row structure changed')
            reported_place = text(cells[0])
            place = {'Did Not Finish': '中止', 'NR': '取消'}.get(reported_place, reported_place)
            if not place.isdigit() and place not in ['中止', '取消']:
                raise ValueError('ERA result contains an unsupported finishing status')
            url = urljoin(BASE, anchor['href'])
            registration = re.fullmatch(r'https://emiratesracing\.com/horses/((?:h-)?\d+)', url)
            if not registration:
                raise ValueError('ERA entrant registration link is missing')
            fields = {}
            for item in row.select('.racecard-table__main-grid-item'):
                label = item.select_one('strong')
                if label:
                    fields[text(label).rstrip(':')] = text(item)[len(text(label)):].strip()
            parents = row.select('.racecard-table__sire-dam a[href]')
            horse_name = text(anchor)
            origin = re.search(r'\s*\(([A-Z]{2,3})\)$', horse_name)
            identity = re.fullmatch(r'\d+ YO - ([A-Z /]+) - ([A-Z]+)', text(anchor.parent.find_next_sibling('div')))
            profile = {}
            if origin:
                profile['産地'] = origin[1]
            if identity and identity[2] in SEXES:
                profile['性別'] = SEXES[identity[2]]
                if identity[1] in COLOURS:
                    profile['毛色'] = COLOURS[identity[1]]
            price = re.fullmatch(r'(\d+\.\d+)(?: (?:j|c)?fav)?', fields.get('Starting price', ''), re.I)
            clock = fields.get('Time', '')
            clock = re.sub(r'^(\d+):(\d{2}):(\d{2})$', r'\1:\2.\3', clock)
            entrants.append({'place': place, 'reported_place': reported_place, 'number': number(text(row.select_one('.racecard-table__saddle-cloth-number'))),
                'frame': number(text(row.select_one('.racecard-table__stall-number'))),
                'horse': {'name': re.sub(r'\s*\([A-Z]{2,3}\)\s*$', '', horse_name), 'url': url, 'profile': profile},
                'source_horse_id': 'era-'+registration[1],
                'jockey': {'name': fields.get('Jockey', ''), 'url': ''}, 'trainer': fields.get('Trainer', ''),
                'weight': number(fields.get('Weight')), 'time': re.sub(r'^0(?=\d)', '', clock) if re.fullmatch(r'\d+:\d{2}\.\d{2,3}', clock) else '',
                'margin': '', 'earnings': None, 'popularity': None, 'odds': float(price[1]) if price and place != '取消' and float(price[1]) > 1 else None, 'sex_age': '',
                'sire': {'name': re.sub(r'\s*\([A-Z]{2,3}\)\s*$', '', text(parents[0])), 'url': urljoin(BASE, parents[0]['href'])} if len(parents) == 2 else {},
                'dam': {'name': re.sub(r'\s*\([A-Z]{2,3}\)\s*$', '', text(parents[1])), 'url': urljoin(BASE, parents[1]['href'])} if len(parents) == 2 else {}})
        own = [row for row in entrants if name_key(row['horse']['name']) == name_key(horse['en'])]
        if len(own) != 1:
            continue
        starters = [row for row in entrants if row['place'] != '取消']
        finishers = [int(row['place']) for row in entrants if row['place'].isdigit()]
        if len(starters) != expected.get('field') or sorted(finishers) != list(range(1, len(finishers)+1)):
            raise ValueError('ERA result does not match the complete career field')
        if own[0]['place'] != str(expected['place']) or expected.get('weight') is not None and own[0]['weight'] != expected['weight']:
            raise ValueError('ERA prototype placing or weight conflicts with the career')
        if expected.get('number') is not None and own[0]['number'] != expected['number']:
            raise ValueError('ERA prototype race number conflicts with the career')
        surface = next((value for value in facts if value in ['TURF', 'DIRT', 'All Weather']), '')
        surface = {'TURF': '芝', 'DIRT': 'ダート', 'All Weather': 'オールウェザー'}.get(surface, '')
        if expected.get('surface') and surface != expected['surface']:
            raise ValueError('ERA surface conflicts with the career')
        own[0]['prototype_id'] = horse['id']
        retain_individual_times(entrants)
        matches.append({'id': 'era-'+expected['date'].replace('-', '')+'-'+str(race_number),
            'date': expected['date'], 'name': expected['name'], 'en': heading,
            'number': race_number, 'course': expected['track'], 'distance': int(distance[1].replace(',', '')), 'field': len(starters),
            'surface': surface, 'grade': next(({'Group 1': 'GI', 'Group 2': 'GII', 'Group 3': 'GIII', 'Listed': 'L'}[value]
                for value in facts if value in ['Group 1', 'Group 2', 'Group 3', 'Listed']), ''),
            'start_time': next((value for value in facts if re.fullmatch(r'\d{2}:\d{2}', value)), ''),
            'entrants': entrants, 'source_url': links[race_number], 'source_language': 'en',
            'odds_label': '单胜赔率（ERA 原载）' if any(row['odds'] is not None for row in starters) else '',
            'source_label': '阿联酋赛马管理局 · 正式赛果'})
    if len(matches) != 1:
        raise ValueError('ERA matching thoroughbred race is missing or ambiguous')
    return matches[0]


def enrich_result(existing, official):
    """Fill absent fields only after the complete field agrees with the official order."""
    if any(existing.get(field) != official.get(field) for field in ['date', 'distance', 'surface', 'field']):
        raise ValueError('ERA edition conditions conflict with the existing full result')
    rows = {(str(row['place']), name_key(row['horse']['name'])): row for row in official['entrants']}
    existing_keys = {(str(row['place']), name_key(row['horse']['name'])) for row in existing['entrants']}
    missing = rows.keys() - existing_keys
    if (len(rows) != len(official['entrants']) or len(existing_keys) != len(existing['entrants'])
            or any(place != '取消' for place, _ in missing)):
        raise ValueError('ERA finishing order conflicts with the existing full result')
    for row in existing['entrants']:
        other = rows.get((str(row['place']), name_key(row['horse']['name'])))
        if not other or name_key(row['horse']['name']) != name_key(other['horse']['name']):
            raise ValueError('ERA entrant identity conflicts with the existing full result')
        for field in ['number', 'frame', 'weight']:
            if row.get(field) is not None and other.get(field) is not None and row[field] != other[field]:
                raise ValueError('ERA entrant number, draw or weight conflicts with the existing full result')
    enriched = deepcopy(existing)
    starters = [row for row in official['entrants'] if row['place'] != '取消']
    use_prices = all(row.get('odds') is not None for row in starters) and not any(
        row.get('odds') is not None for row in existing['entrants'])
    for row in enriched['entrants']:
        other = rows[(str(row['place']), name_key(row['horse']['name']))]
        for field in ['number', 'frame', 'weight', 'time', 'sire', 'dam']:
            if row.get(field) in (None, '', {}):
                row[field] = deepcopy(other.get(field))
                if field in ['sire', 'dam'] and row[field]:
                    row['parent_source'] = official['source_url']
        if not row['horse'].get('url'):
            row['horse']['url'] = other['horse']['url']
        for label, value in other['horse'].get('profile', {}).items():
            row['horse'].setdefault('profile', {}).setdefault(label, value)
        if use_prices and other.get('odds') is not None:
            row['odds'] = other['odds']
            row.setdefault('field_sources', {})['odds'] = official['source_url']
    if use_prices:
        enriched['odds_label'] = '单胜赔率（ERA 原载）'
    used_numbers = {row.get('number') for row in enriched['entrants']}
    for row in official['entrants']:
        key = (str(row['place']), name_key(row['horse']['name']))
        if key not in missing:
            continue
        if row['number'] is None or row['number'] in used_numbers:
            raise ValueError('ERA nonstarter number is missing or conflicts with the existing full result')
        enriched['entrants'].append({**deepcopy(row), 'started': False, 'place_source': official['source_url']})
        used_numbers.add(row['number'])
    for field in ['number', 'start_time']:
        if not enriched.get(field):
            enriched[field] = official.get(field)
    source = {'label': official['source_label'], 'url': official['source_url']}
    if source not in enriched.setdefault('additional_sources', []):
        enriched['additional_sources'].append(source)
    return enriched
