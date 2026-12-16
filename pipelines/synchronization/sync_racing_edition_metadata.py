#!/usr/bin/env python3
"""Cross-check Japanese graded-race editions against JRA's yearly results."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
import json
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from pathlib import Path
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import write_text
from pipelines.racing_pipeline.transport import fetch

ROOT = Path(__file__).resolve().parents[2]
CATALOG_PATH = ROOT / 'data/generated/racing/catalog.json'
EDITIONS_PATH = ROOT / 'data/sources/racing/editions.json'
OUTPUT_PATH = ROOT / 'data/sources/racing/edition-metadata.json'
FIRST_YEAR = 2010
LAST_YEAR = 2026
JRA_YEAR_URL = 'https://www.jra.go.jp/datafile/seiseki/replay/{year}/jyusyo.html'
SPECIAL_SERIES = {
    'nhkmile': 'NHKマイルカップ',
    'swans': 'スワンステークス',
    'megurok': '目黒記念',
    'nzt': 'ニュージーランドトロフィー',
    'tulip': 'チューリップ賞',
    'roses': 'ローズステークス',
    'shions': '紫苑ステークス',
    'stayers': 'ステイヤーズステークス',
}
GRADE_MAP = {
    'GⅠ': 'GI', 'GⅡ': 'GII', 'GⅢ': 'GIII', 'JpnⅠ': 'JpnI',
    'JpnⅡ': 'JpnII', 'JpnⅢ': 'JpnIII', 'J-GⅠ': 'J-GI', 'J-GⅡ': 'J-GII',
}
LEGACY_PRIORITY = {
    'https://ahonoora.com/tulip_1999.html': {
        'jra_horse_profile': 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101996100223%2F26',
        'jbis_id': 'jbis-19990306-109-11',
        'jbis_result_url': 'https://www.jbis.or.jp/race/result/19990306/109/11/',
    },
}
EXTRA_PRIORITY = {
    f'https://ahonoora.com/{slug}.html'
    for slug in ['roses_2024', 'shions_2024', 'stayers_2024', 'tulip_2025']
}
DIRECT_PRIORITY = {
    'https://ahonoora.com/nhkmile_2026.html': {
        'result_url': 'https://www.jra.go.jp/datafile/seiseki/g1/nmc/result/nmc2026.html',
        'accessS_url': 'https://jra.jp/JRADB/accessS.html?CNAME=pw01sde0105202602061120260510%2FA0',
        'distance': 1600,
    },
}


def load_json(path):
    with path.open(encoding='utf-8') as stream:
        return json.load(stream)


def text(node):
    return node.get_text(' ', strip=True) if node else ''


def course_name(value):
    value = unicodedata.normalize('NFKC', str(value or '')).strip()
    value = {
        '札幌赛马场': '札幌', '函馆赛马场': '函館', '福岛赛马场': '福島',
        '新潟赛马场': '新潟', '东京赛马场': '東京', '中山赛马场': '中山',
        '中京赛马场': '中京', '京都赛马场': '京都', '阪神赛马场': '阪神',
        '小仓赛马场': '小倉',
    }.get(value, value)
    return re.sub(r'(?:競馬場|レース場)$', '', value)


def canonical_name(value, course='', day=''):
    value = unicodedata.normalize('NFKC', str(value or '')).strip()
    value = re.sub(r'^第\d+回\s*', '', value)
    value = re.sub(r'^(?:MBS賞|毎日放送賞)\s*', '', value)
    value = re.sub(r'^(?:農林水産省賞典|農林水産大臣賞典)\s*', '', value)
    value = re.sub(r'(?<=[\u3040-\u9fff])S$', 'ステークス', value)
    value = re.sub(r'(?<=[\u3040-\u9fff])C$', 'カップ', value)
    value = {
        'NZT': 'ニュージーランドトロフィー',
        'ニュージーランドT': 'ニュージーランドトロフィー',
        'チューリップ': 'チューリップ賞',
        'チューリップS': 'チューリップ賞',
        '目黒記念GII': '目黒記念',
    }.get(value, value)
    from pipelines.racing_pipeline.honors import race_name
    return race_name(value, course=course_name(course), day=day)


def parse_year_page(year, html):
    soup = BeautifulSoup(html, 'html5lib')
    rows = []
    for row in soup.select('tr'):
        cells = {class_name: row.select_one(f'td.{class_name}')
                 for class_name in ['date', 'race', 'place', 'course', 'winner', 'result']}
        if not all(cells.values()):
            continue
        match = re.search(r'(\d{1,2})月\s*(\d{1,2})日', text(cells['date']))
        if not match:
            continue
        race = cells['race']
        grade_node = race.select_one('span.grade_icon')
        grade = text(grade_node)
        grade = GRADE_MAP.get(grade, grade)
        name = text(race).replace(grade_node.get_text(' ', strip=True), '', 1).strip() if grade_node else text(race)
        course_cell = cells['course']
        course = text(cells['place'])
        distance_match = re.search(r'([\d,]+)\s*(?:メートル|m)', text(course_cell), re.I)
        result_link = cells['result'].select_one('a[href]')
        if not distance_match or not result_link:
            continue
        day = f'{year:04}-{int(match[1]):02}-{int(match[2]):02}'
        if day > date.today().isoformat():
            continue
        surface = text(course_cell.select_one('span.type'))
        rows.append({
            'year': year,
            'date': day,
            'name': name,
            'canonical_name': canonical_name(name, course, day),
            'course': course,
            'grade': grade,
            'distance': int(distance_match[1].replace(',', '')),
            'surface': surface,
            'winner': text(cells['winner']),
            'result_url': urljoin(JRA_YEAR_URL.format(year=year), result_link['href']),
            'year_source': JRA_YEAR_URL.format(year=year),
        })
    if not rows:
        # JRA used a table without semantic cell classes for the 2011 archive.
        for row in soup.select('tr'):
            cells = row.find_all('td', recursive=False)
            if len(cells) < 8:
                continue
            match = re.search(r'(\d{1,2})/(\d{1,2})', text(cells[0]))
            link = cells[7].select_one('a[href]')
            if not match or not link:
                continue
            race_cell = cells[1]
            name = text(race_cell)
            grade_image = race_cell.select_one('img[src*="_pict"]')
            grade_match = re.search(r'g([123])_pict', grade_image.get('src', ''), re.I) if grade_image else None
            grade = {'1': 'GI', '2': 'GII', '3': 'GIII'}.get(grade_match[1], '') if grade_match else ''
            name = re.sub(r'^G[123]\s*', '', name)
            course_cell = text(cells[4])
            distance_match = re.search(r'([\d,]+)\s*m', course_cell, re.I)
            if not distance_match:
                continue
            day = f'{year:04}-{int(match[1]):02}-{int(match[2]):02}'
            if day > date.today().isoformat():
                continue
            rows.append({
                'year': year, 'date': day, 'name': name,
                'canonical_name': canonical_name(name, text(cells[2]), day),
                'course': text(cells[2]), 'grade': grade,
                'distance': int(distance_match[1].replace(',', '')),
                'surface': 'ダート' if 'ダ' in course_cell else '芝',
                'winner': text(cells[5]),
                'result_url': urljoin(JRA_YEAR_URL.format(year=year), link['href']),
                'year_source': JRA_YEAR_URL.format(year=year),
            })
    return rows


def parse_result_page(html, url):
    soup = BeautifulSoup(html, 'html5lib')
    heading = next((text(node) for node in soup.select('h2') if re.search(r'第\d+回', text(node))), '')
    first_table = soup.select_one('table.basic')
    body_text = unicodedata.normalize('NFKC', text(first_table) or text(soup))
    stamp = re.search(r'(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日', body_text)
    distance = (re.search(r'コース：\s*([\d,]+)\s*メートル', body_text)
                or re.search(r'([\d,]+)\s*m\s*(?:芝|ダート|ダ)', body_text, re.I))
    meeting = re.search(r'\d+回\s*([^\s\d]+)\s*\d+日', body_text)
    race_number = None
    if first_table:
        for image in first_table.select('img[alt]'):
            match = re.fullmatch(r'(\d+)レース', image.get('alt', '').strip())
            if match:
                race_number = int(match[1])
                break
    if race_number is None:
        match = re.search(r'\d+回\s*[^\s\d]+\s*\d+日\s*(\d+)R', body_text)
        if match:
            race_number = int(match[1])
    grade = ''
    if first_table:
        for image in first_table.select('img[alt]'):
            alt = image.get('alt', '').strip()
            if alt in GRADE_MAP:
                grade = GRADE_MAP[alt]
                break
    if not grade:
        grade_match = re.search(r'\((Jpn\s*[ⅠⅡⅢIV]+|J-G[ⅠⅡⅢIV]+|G[ⅠⅡⅢIV]+)\)', body_text)
        if grade_match:
            code = unicodedata.normalize('NFKC', grade_match[1]).replace(' ', '')
            grade = GRADE_MAP.get(code, code)
    winner_names = []
    for row in soup.select('table tr'):
        cells = [text(cell) for cell in row.find_all(['td', 'th'], recursive=False)]
        if cells and cells[0] in {'1', '１'} and len(cells) > 3 and cells[3]:
            winner_names.append(cells[3])
    winner = ' '.join(dict.fromkeys(winner_names))
    parsed_date = ''
    if stamp:
        parsed_date = f'{int(stamp[1]):04}-{int(stamp[2]):02}-{int(stamp[3]):02}'
    return {
        'date': parsed_date,
        'heading': heading,
        'course': course_name(meeting[1]) if meeting else '',
        'race_number': race_number,
        'grade': grade,
        'distance': int(distance[1].replace(',', '')) if distance else None,
        'winner': winner,
        'result_url': url,
    }


def parse_archive_claim(html, source_url):
    soup = BeautifulSoup(html, 'html5lib')
    body = text(soup)
    stamp = re.search(r'(\d{4})/(\d{1,2})/(\d{1,2})\s+([^\s]+?)\s*(\d+)R', body)
    if not stamp:
        raise ValueError('Archive source has no parseable date/course/race number')
    day = f'{int(stamp[1]):04}-{int(stamp[2]):02}-{int(stamp[3]):02}'
    grade = re.search(r'\((Jpn\s*[ⅠⅡⅢIV]+|J-G[ⅠⅡⅢIV]+|G[ⅠⅡⅢIV]+)\)\s+' +
                      re.escape(stamp[1]) + r'/', body)
    distance = re.search(r'(?:芝|ダート|障害)\s*([\d,]+)m', body[stamp.start():stamp.start() + 300])
    identity = source_series(source_url)
    code = grade[1].replace(' ', '') if grade else ''
    return {
        'date': day,
        'course': course_name(stamp[4]),
        'race_number': int(stamp[5]),
        'grade': GRADE_MAP.get(code, code),
        'distance': int(distance[1].replace(',', '')) if distance else None,
        'name': identity[0] if identity else '',
        'source_url': source_url,
    }


def source_series(source_url):
    stem = source_url.rsplit('/', 1)[-1].removesuffix('.html')
    match = re.fullmatch(r'(.+?)_(\d{4})', stem)
    if not match:
        return None
    token, year = match.groups()
    series = SPECIAL_SERIES.get(token)
    return (canonical_name(series), int(year)) if series else None


def explicit_source_year(source_url):
    stem = source_url.rsplit('/', 1)[-1].removesuffix('.html')
    match = re.search(r'_(\d{4})$', stem)
    return int(match[1]) if match else None


def event_index(catalog):
    index = {}
    for event_id, event in catalog.get('events', {}).items():
        if event.get('country') != '日本':
            continue
        names = [event.get('ja', ''), *event.get('aliases', [])]
        names = {canonical_name(name) for name in names if name}
        for name in names:
            index.setdefault(name, []).append((event_id, event))
    return index


def catalog_edition(event, year, race_lookup, expected_name=''):
    rows = []
    for row in event.get('records', []):
        if not str(row.get('date', '')).startswith(f'{year:04}-'):
            continue
        race = race_lookup.get(row.get('id'), {})
        source_name = race.get('name', '')
        if expected_name and (not source_name or canonical_name(source_name, race.get('course', ''), row.get('date', '')) != expected_name):
            continue
        rows.append(row)
    return rows


def edition_rows(edition_data, event_id, year, expected_name=''):
    output = []
    expected = canonical_name(event_id.removeprefix('event-'))
    for race in edition_data.get('races', {}).values():
        if not str(race.get('date', '')).startswith(f'{year:04}-'):
            continue
        actual_name = canonical_name(race.get('name', ''), race.get('course', ''), race.get('date', ''))
        if (race.get('series_scope') == event_id or canonical_name(race.get('series_name') or race.get('name', '')) == expected) and (not expected_name or actual_name == expected_name):
            output.append(race)
    return output


def winner_from_edition(race):
    winners = [row.get('horse', {}).get('name', '') for row in race.get('entrants', []) if str(row.get('place')) == '1']
    return ' '.join(dict.fromkeys(winners))


def normalized_winner(value):
    value = unicodedata.normalize('NFKC', str(value or '')).strip()
    value = re.sub(r'\s*注記\s*[:：]\s*同着\s*', '', value)
    value = re.sub(r'\s*\((?:USA|IRE|GB|FR|GER|AUS|NZ|JPN)\)$', '', value)
    return ' '.join(sorted(set(value.split())))


def compare(actual, observed):
    fields = ['date', 'course', 'grade', 'distance', 'winner']
    differences = {}
    for field in fields:
        old = observed.get(field)
        new = actual.get(field)
        if field == 'course':
            old, new = course_name(old), course_name(new)
        elif field == 'winner':
            old, new = normalized_winner(old), normalized_winner(new)
        elif field == 'grade':
            old = unicodedata.normalize('NFKC', str(old or '')).replace(' ', '')
            new = unicodedata.normalize('NFKC', str(new or '')).replace(' ', '')
        if old not in (None, '') and new not in (None, '') and str(old) != str(new):
            differences[field] = {'observed': observed.get(field), 'jra': actual.get(field)}
    return differences


def summarize_observed(event_id, catalog_records, edition_records, race_lookup, courses):
    observed = []
    for row in catalog_records:
        race = race_lookup.get(row.get('id'), {})
        actual_winners = [entrant.get('horse', {}).get('name', '') for entrant in race.get('entrants', [])
                          if str(entrant.get('place')) == '1' and entrant.get('horse', {}).get('name')]
        course = courses.get(race.get('course_id'), {}).get('ja') or race.get('course') or row.get('course')
        observed.append({
            'source_url': race.get('source_url', ''),
            'race_id': row.get('id'),
            'date': row.get('date'),
            'course': course,
            'grade': row.get('grade'),
            'distance': row.get('distance'),
            'winner': ' '.join(actual_winners) if actual_winners else row.get('winner'),
        })
    for race in edition_records:
        observed.append({
            'source_url': race.get('edition_index_url') or race.get('source_url', ''),
            'race_id': race.get('id'),
            'date': race.get('date'),
            'course': race.get('course'),
            'grade': race.get('grade'),
            'distance': race.get('distance'),
            'winner': winner_from_edition(race),
        })
    return observed


def access_s_from_horse_profile(html, day, series_name):
    soup = BeautifulSoup(html, 'html5lib')
    for row in soup.select('tr'):
        cells = row.find_all(['td', 'th'], recursive=False)
        if len(cells) < 4:
            continue
        row_day = re.search(r'(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日', text(cells[0]))
        if not row_day:
            continue
        parsed = f'{int(row_day[1]):04}-{int(row_day[2]):02}-{int(row_day[3]):02}'
        race_link = cells[2].select_one('a[href]')
        if parsed == day and race_link and canonical_name(text(race_link), day=day) == canonical_name(series_name, day=day):
            return urljoin('https://www.jra.go.jp', race_link['href'])
    raise ValueError('JRA horse profile has no matching accessS race link')


def distance_from_horse_profile(html, day, series_name):
    soup = BeautifulSoup(html, 'html5lib')
    for row in soup.select('tr'):
        cells = row.find_all(['td', 'th'], recursive=False)
        if len(cells) < 4:
            continue
        row_day = re.search(r'(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日', text(cells[0]))
        race_link = cells[2].select_one('a[href]')
        if not row_day or not race_link:
            continue
        parsed = f'{int(row_day[1]):04}-{int(row_day[2]):02}-{int(row_day[3]):02}'
        if parsed != day or canonical_name(text(race_link), day=day) != canonical_name(series_name, day=day):
            continue
        distance = re.search(r'(?:芝|ダート?)\s*([\d,]+)', text(row))
        if distance:
            return int(distance[1].replace(',', ''))
    return None


def jbis_id_from_catalog(jra, race_number, catalog, courses):
    for race_id, race in catalog.get('races', {}).items():
        match = re.fullmatch(r'jbis-(\d{8})-(\d+)-(\d+)', race_id)
        if not match or match[1] != jra.get('date', '').replace('-', '') or int(match[3]) != race_number:
            continue
        course = courses.get(race.get('course_id'), {}).get('ja') or race.get('course', '')
        winners = [entrant.get('horse', {}).get('name', '') for entrant in race.get('entrants', [])
                   if str(entrant.get('place')) == '1']
        if (course_name(course) == course_name(jra.get('course')) and len(winners) == 1
                and normalized_winner(winners[0]) == normalized_winner(jra.get('winner'))
                and int(match[2]) == int(race.get('course_id', '').removeprefix('course-') or -1)):
            return race_id
    return ''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--from-year', type=int, default=FIRST_YEAR)
    parser.add_argument('--through-year', type=int, default=LAST_YEAR)
    args = parser.parse_args()
    first_year = max(FIRST_YEAR, args.from_year)
    last_year = min(LAST_YEAR, args.through_year)
    if first_year > last_year:
        parser.error('The requested year range is empty.')
    catalog = load_json(CATALOG_PATH)
    edition_data = load_json(EDITIONS_PATH)
    events = event_index(catalog)
    races_by_id = catalog.get('races', {})
    courses = catalog.get('courses', {})
    years = list(range(first_year, last_year + 1))
    parsed, failures = {}, {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(fetch, JRA_YEAR_URL.format(year=year)): year for year in years}
        for future in as_completed(tasks):
            year = tasks[future]
            try:
                parsed[year] = parse_year_page(year, future.result())
            except Exception as exc:
                failures[JRA_YEAR_URL.format(year=year)] = f'{type(exc).__name__}: {exc}'[:240]

    all_jra = [row for year in years for row in parsed.get(year, [])]
    jra_by_identity = {}
    for row in all_jra:
        jra_by_identity.setdefault((row['year'], row['canonical_name']), []).append(row)

    matched = 0
    mismatches = {}
    unmatched = []
    for jra in all_jra:
        candidates = events.get(jra['canonical_name'], [])
        if not candidates:
            unmatched.append({'year': jra['year'], 'name': jra['name'], 'result_url': jra['result_url']})
            continue
        if len(candidates) > 1:
            candidates = [candidate for candidate in candidates if catalog_edition(candidate[1], jra['year'], races_by_id)]
        if len(candidates) != 1:
            unmatched.append({'year': jra['year'], 'name': jra['name'], 'result_url': jra['result_url'], 'reason': 'ambiguous event name'})
            continue
        event_id, event = candidates[0]
        records = catalog_edition(event, jra['year'], races_by_id, jra['canonical_name'])
        archive = edition_rows(edition_data, event_id, jra['year'], jra['canonical_name'])
        observed = summarize_observed(event_id, records, archive, races_by_id, courses)
        if not records and not archive:
            unmatched.append({'year': jra['year'], 'name': jra['name'], 'result_url': jra['result_url'], 'reason': 'no catalog or edition record'})
            continue
        matched += 1
        diffs = []
        for item in observed:
            source_year = explicit_source_year(item['source_url']) if item.get('source_url') else None
            if source_year and source_year != jra['year']:
                unmatched.append({'year': jra['year'], 'name': jra['name'],
                                  'source_url': item['source_url'], 'reason': 'source URL year mismatch'})
                continue
            fields = compare(jra, item)
            if fields:
                diffs.append({'source_url': item['source_url'], 'race_id': item['race_id'], 'fields': fields})
        if diffs:
            for diff in diffs:
                source = diff.get('source_url') or f"{jra['year']}:{jra['canonical_name']}"
                mismatches[source] = {
                    'status': 'mismatch',
                    'event_id': event_id,
                    'name': jra['name'],
                    'canonical_name': jra['canonical_name'],
                    'date': jra['date'],
                    'course': jra['course'],
                    'grade': jra['grade'],
                    'distance': jra['distance'],
                    'winner': jra['winner'],
                    'jra_source': jra['year_source'],
                    'result_url': jra['result_url'],
                    'race_id': diff.get('race_id'),
                    'differences': diff['fields'],
                }

    priority = edition_data.get('source_identity_corrections', {})
    additional_sources = EXTRA_PRIORITY | set(DIRECT_PRIORITY)
    for source in sorted(set(priority) | additional_sources):
        identity = source_series(source)
        if not identity:
            mismatches[source] = {'status': 'unmatched_source_name', 'note': 'No explicit Japanese series mapping in this script.'}
            continue
        year, canonical = identity[1], identity[0]
        try:
            claim = parse_archive_claim(fetch(source), source)
            claim['name'] = canonical
        except Exception as exc:
            claim = {}
            failures[source] = f'{type(exc).__name__}: {exc}'[:240]

        if source in DIRECT_PRIORITY:
            direct = DIRECT_PRIORITY[source]
            try:
                result = parse_result_page(fetch(direct['result_url']), direct['result_url'])
                access_result = parse_result_page(fetch(direct['accessS_url']), direct['accessS_url'])
                actual = {**result, 'distance': result.get('distance') or direct['distance'],
                          'name': canonical, 'jra_source': direct['result_url'],
                          'result_url': direct['result_url'],
                          'jra_accessS_url': direct['accessS_url']}
                if any(access_result.get(field) != result.get(field)
                       for field in ['date', 'course', 'race_number', 'grade', 'winner']):
                    raise ValueError('Official JRA result and accessS observations differ')
            except Exception as exc:
                failures[direct['result_url']] = f'{type(exc).__name__}: {exc}'[:240]
                mismatches[source] = {'status': 'result_page_failure', 'name': canonical, 'year': year}
                continue
        elif source in LEGACY_PRIORITY:
            legacy = LEGACY_PRIORITY[source]
            try:
                profile = fetch(legacy['jra_horse_profile'])
                access_s = access_s_from_horse_profile(profile, '1999-03-06', canonical)
                result = parse_result_page(fetch(access_s), access_s)
                result['distance'] = distance_from_horse_profile(profile, '1999-03-06', canonical)
                actual = {**result, 'name': canonical, 'jra_source': legacy['jra_horse_profile'],
                          'jra_accessS_url': access_s, 'jbis_id': legacy['jbis_id'],
                          'jbis_result_url': legacy['jbis_result_url']}
            except Exception as exc:
                failures[legacy['jra_horse_profile']] = f'{type(exc).__name__}: {exc}'[:240]
                mismatches[source] = {'status': 'result_page_failure', 'name': canonical, 'year': year}
                continue
        elif not first_year <= year <= last_year:
            mismatches[source] = {'status': 'outside_coverage', 'name': canonical, 'year': year,
                                  'note': f'No targeted official result source is configured outside {first_year}-{last_year}.'}
            continue
        else:
            candidates = jra_by_identity.get((year, canonical), [])
            if len(candidates) != 1:
                mismatches[source] = {'status': 'jra_record_not_unique', 'name': canonical, 'year': year,
                                      'candidate_count': len(candidates)}
                continue
            jra = candidates[0]
            try:
                result = parse_result_page(fetch(jra['result_url']), jra['result_url'])
            except Exception as exc:
                failures[jra['result_url']] = f'{type(exc).__name__}: {exc}'[:240]
                mismatches[source] = {'status': 'result_page_failure', 'name': canonical,
                                      'jra_source': jra['year_source'], 'result_url': jra['result_url']}
                continue
            actual = {**jra, **{key: value for key, value in result.items()
                                if value not in (None, '')},
                      'name': canonical, 'jra_source': jra['year_source'],
                      'year_source': jra['year_source']}
            matched_events = [event for _, event in events.get(canonical, [])]
            jbis_id = ''
            if len(matched_events) == 1 and result.get('race_number'):
                jbis_id = jbis_id_from_catalog(actual, result['race_number'], catalog, courses)
            actual['jbis_id'] = jbis_id or None

        fields = ['date', 'course', 'race_number', 'grade', 'distance']
        differences = {}
        for field in fields:
            old = claim.get(field)
            new = actual.get(field)
            if old not in (None, '') and new not in (None, '') and str(old) != str(new):
                differences[field] = {'source': old, 'verified': new}
        verified = {field: actual.get(field) for field in [
            'date', 'course', 'grade', 'distance', 'name', 'winner', 'race_number',
            'jra_source', 'year_source', 'result_url', 'jra_accessS_url',
            'jbis_id', 'jbis_result_url'] if actual.get(field) not in (None, '')}
        mismatches[source] = {
            'status': 'needs_correction' if differences else 'verified_match',
            'name': canonical,
            'source_claim': claim,
            'verified': verified,
            'corrected_fields': sorted(differences),
            **{field: value for field, value in verified.items()
               if field in {'date', 'course', 'grade', 'distance', 'name', 'winner',
                            'race_number', 'result_url', 'jbis_id'}},
            'differences': differences,
        }

    output = {
        'source': 'JRA annual graded-race lists and linked replay result pages',
        'coverage': {'from_year': first_year, 'through_year': min(last_year, date.today().year),
                     'future_races_excluded': True, 'workers': 2},
        'summary': {
            'annual_pages_ok': len(parsed), 'annual_page_failures': len(failures),
            'jra_rows': len(all_jra), 'matched_events': matched,
            'catalog_mismatch_sources': sum(row.get('status') == 'mismatch' for row in mismatches.values()),
            'priority_sources_needing_correction': sum(row.get('status') == 'needs_correction' for source, row in mismatches.items() if source in priority),
            'additional_sources_needing_correction': sum(row.get('status') == 'needs_correction' for source, row in mismatches.items() if source in additional_sources),
            'priority_sources': len(priority), 'unmatched_jra_rows': len(unmatched),
        },
        'year_sources': {str(year): {'url': JRA_YEAR_URL.format(year=year), 'rows': len(parsed[year])}
                         for year in years if year in parsed},
        'corrections': dict(sorted(mismatches.items())),
        'unmatched_jra_rows': unmatched,
        'failures': failures,
    }
    write_text(OUTPUT_PATH, json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(output['summary'], ensure_ascii=False))
    print('output:', OUTPUT_PATH)


if __name__ == '__main__':
    main()
