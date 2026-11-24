#!/usr/bin/env python3
"""Collect observed Japanese graded editions after the first prototype start."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
import json
import re
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from knowledge_io import ROOT, read_json, write_text
from racing_pipeline.honors import race_name
from racing_pipeline.japan_honors import name_key
from racing_pipeline.public_archive import result
from racing_pipeline.transport import fetch
from racing_pipeline.series_history import CURRENT_SERIES, series_identity, corrected_result_metadata
from racing_pipeline.history import COURSES
from racing_pipeline.sources import parse_result as jbis_result, text
from racing_pipeline.history import parse_result as jra_result

DESTINATION = ROOT / 'data/racing/editions.json'
DIRECTORY = 'https://ahonoora.com/rh1.html'
GRADES = {'GI', 'GII', 'JpnI', 'JpnII', 'J-GI', 'J-GII'}


def read_edition(url):
    html = fetch(url, html_required=False)
    try:
        return result(html, url)
    except ValueError as error:
        if 'stated field size' not in str(error): raise
    soup = BeautifulSoup(html, 'html5lib')
    heading = text(soup)
    day = re.search(r'(\d{4})/(\d+)/(\d+)', heading)
    course = next(((name, re.search(re.escape(name) + r'\s*(\d+)R', heading)) for name in COURSES
                   if re.search(re.escape(name) + r'\s*\d+R', heading)), None)
    if not day or not course: raise ValueError('Conflicting field count has no direct Japanese result reference')
    stamp = f'{int(day[1]):04}{int(day[2]):02}{int(day[3]):02}'
    primary_url = f'https://www.jbis.or.jp/race/result/{stamp}/{COURSES[course[0]]}/{int(course[1][1]):02}/'
    primary_html = ''
    try:
        primary_html = fetch(primary_url)
        primary = jbis_result(primary_html, primary_url)
    except ValueError:
        stem = urlsplit(url).path.rsplit('/', 1)[-1].removesuffix('.html')
        series, year = stem.rsplit('_', 1)
        root = 'https://www.jra.go.jp/datafile/seiseki/replay/g1.html'
        directory = BeautifulSoup(fetch(root), 'html5lib')
        indexes = [urljoin(root, a['href']) for a in directory.select('a[href]')
                   if a['href'].endswith('/' + series + '/index.html')]
        if len(set(indexes)) != 1: raise
        index = indexes[0]
        page = BeautifulSoup(fetch(index), 'html5lib')
        links = {urljoin(index, a['href']) for a in page.select('a[href]')
                 if a['href'].endswith(series + year + '.html')}
        if len(links) != 1: raise
        source = next(iter(links))
        primary = jra_result(fetch(source), source)
    actual = sum(row['place'] not in ['取消','除外','競走除外','出走取消'] for row in primary['entrants'])
    try:
        archive = result(html, url, actual)
    except ValueError:
        table = BeautifulSoup(primary_html, 'html5lib').select_one('.data-6-11')
        rows = table.find_all('div', recursive=False)[1:] if table else []
        places = sorted(int(row['place']) for row in primary['entrants'] if str(row['place']).isdigit())
        distance = re.search(r'(?:芝|ダート|障害)\s*(\d+)m', heading)
        if (len(rows) != len(primary['entrants']) or places != list(range(1, actual + 1))
                or not distance or int(distance[1]) != primary['distance']
                or primary['date'].replace('-', '') != stamp):
            raise
        primary['course'] = course[0]
        primary['field'] = actual
        primary['edition_index_url'] = url
        return primary
    spelling = lambda value: name_key(value).translate(str.maketrans('ァィゥェォッャュョヮヵヶ', 'アイウエオツヤユヨワカケ'))
    if primary['date'] != archive['date'] or primary['distance'] != archive['distance'] or \
       {spelling(row['horse']['name']) for row in primary['entrants']} != {spelling(row['horse']['name']) for row in archive['entrants']}:
        raise ValueError('Primary and archive result rosters differ')
    primary.setdefault('additional_sources', []).append({'label':'优骏足迹 · 同场完整赛果', 'url':url})
    primary['edition_index_url'] = url
    primary['field'] = actual
    primary['course'] = archive['course']
    return primary


def series_key(value):
    value = re.sub(r'(?<=[\u3040-\u9fff])S$', 'ステークス', value)
    value = {'KIKUKA SHO (JAPANESE ST.LEGER)': '菊花賞',
             'TOKYO YUSHUN (JAPANESE DERBY)': '東京優駿',
             'NEW ZEALAND TROPHY': 'ニュージーランドトロフィー',
             'TULIP SHO': 'チューリップ賞',
             'YOMIURI MILERS CUP': '読売マイラーズカップ',
             'THE TULIP SHO': 'チューリップ賞'}.get(value.upper(), value)
    value = re.sub(r'[（(]グランプリ[)）]', '', value)
    value = re.sub(r'[（(](?:オークス|日本ダービー)[)）]', '', value)
    value = value.replace('弥生賞ディープインパクト記念', '弥生賞')
    value = re.sub(r'^(京都記念|中山記念|目黒記念)[（(](?:春|秋)[)）]$', r'\1', value)
    return name_key(race_name(value))


def collect_profiles(limit=0, workers=2):
    from racing_pipeline.public_archive import profile, archive_entrant_profile
    from racing_pipeline.series_history import corrected_result_metadata
    from sync_racing_public_archive import entrant_birth_year
    data = read_json(DESTINATION, {})
    profiles = data.setdefault('entrant_profiles', {})
    failures = data.setdefault('profile_failures', {})
    known = read_json(ROOT / 'data/racing/historical_sources.json', {}).get('entrant_profiles', {})
    requests = {}
    metadata = read_json(ROOT / 'data/racing/edition_metadata.json', {}).get('corrections', {})
    for race in data.get('races', {}).values():
        race = corrected_result_metadata(race, metadata.get(race.get('source_url'), {}))
        for row in race['entrants']:
            source = row.get('horse', {}).get('url', '')
            if (urlsplit(source).hostname not in ['ahonoora.com', 'www.ahonoora.com']
                    or source in profiles or source in known or row.get('prototype_id')):
                continue
            year = entrant_birth_year(race, row)
            if year is not None:
                requests.setdefault(source, []).append((race, row, year))
    urls = sorted(requests, key=lambda source: (source in failures, source))
    if limit: urls = urls[:limit]
    def read(source):
        raw = profile(fetch(source, html_required=False), source)
        errors = []
        for race, row, year in requests[source]:
            try:
                return archive_entrant_profile(raw, row['horse']['name'], year, race, row)
            except ValueError as error:
                errors.append(str(error))
        raise ValueError(errors[0] if errors else 'No observed participation matches this horse')
    print({'pending_profiles': len(urls)}, flush=True)
    with ThreadPoolExecutor(max_workers=max(1, min(workers, 6))) as pool:
        tasks = {pool.submit(read, source): source for source in urls}
        for count, future in enumerate(as_completed(tasks), 1):
            source = tasks[future]
            try:
                profiles[source] = future.result()
                failures.pop(source, None)
            except Exception as error:
                failures[source] = str(error)[:180]
            if count % 25 == 0:
                write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
                print({'checked': count, 'planned': len(urls), 'profiles': len(profiles), 'failures': len(failures)}, flush=True)
    write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')


def collect(limit=0, plan=False):
    catalog = read_json(ROOT / 'data/racing/catalog.json', {})
    data = read_json(DESTINATION, {'races': {}, 'series': {}, 'failures': {}})
    metadata = read_json(ROOT / 'data/racing/edition_metadata.json', {}).get('corrections', {})
    corrected = [corrected_result_metadata(race, metadata.get(race.get('source_url'), {}))
                 for race in data.get('races', {}).values()]
    data['races'] = {race['id']: race for race in corrected}
    data.setdefault('series', {})
    excluded = data.setdefault('excluded_editions', {})
    corrections = data.setdefault('source_identity_corrections', {})
    for race_id, race in list(data.get('races', {}).items()):
        previous = catalog.get('races', {}).get(race_id)
        if (not previous or previous.get('event_id') == race.get('series_scope')
                or series_key(previous['ja']) == series_key(race['name'])
                or previous.get('source_language') == 'en' or not race_id.startswith('jbis-')):
            continue
        day, course, number = race_id.removeprefix('jbis-').split('-')
        primary_url = f'https://www.jbis.or.jp/race/result/{day}/{course}/{number}/'
        primary = jbis_result(fetch(primary_url), primary_url)
        if series_key(primary['name']) == series_key(race['name']):
            sources = [item['url'] for item in previous.get('sources', [])
                       if urlsplit(item['url']).hostname in ['ahonoora.com', 'www.ahonoora.com']]
            if len(sources) != 1: raise ValueError('Conflicting result has no single source identity')
            source = sources[0]
            corrections[source] = {'id': 'archive-' + urlsplit(source).path.rsplit('/', 1)[-1].removesuffix('.html'), 'number': None,
                                   'verification_source': primary_url}
        elif series_key(primary['name']) == series_key(previous['ja']):
            source = race.get('edition_index_url', race['source_url'])
            corrected = {'id': 'archive-' + urlsplit(source).path.rsplit('/', 1)[-1].removesuffix('.html'), 'number': None,
                         'verification_source': primary_url}
            corrections[source] = corrected
            data['races'].pop(race_id)
            race.update(id=corrected['id'], number=None)
            data['races'][race['id']] = race
        else:
            raise ValueError('Conflicting result identity cannot be resolved: ' + race_id + ' / ' + primary['name'] + ' / ' + race['name'] + ' / ' + previous['ja'])
    soup = BeautifulSoup(fetch(DIRECTORY), 'html5lib')
    indexes = {series_key(anchor.get_text(' ', strip=True)): urljoin(DIRECTORY, anchor['href'])
               for anchor in soup.select('a[href]') if anchor.get_text(strip=True)}
    pending = {}
    events = dict(catalog['events'])
    prototype_starts = {}
    for horse in catalog['horses'].values():
        for row in horse.get('records', []):
            if row.get('place') in ['取消', '除外', '出走取消', '競走除外'] or not row.get('date'):
                continue
            if catalog['courses'].get(row.get('course_id'), {}).get('country') != '日本':
                continue
            name = race_name(row.get('original_name') or row.get('race', ''))
            key = series_identity(name, row['date'], 'event-' + name_key(name))
            prototype_starts.setdefault(key, []).append(row['date'])
            if key not in events and row.get('grade') in GRADES:
                events[key] = {'id': key, 'ja': name, 'country': '日本', 'grade': row['grade'], 'records': []}
    for event in events.values():
        if event.get('country') != '日本' or not ({event.get('grade'), *event.get('grades', [])} & GRADES):
            continue
        starts = [row['date'] for row in event['records'] if any(entrant.get('prototype_id') and entrant.get('started') is not False and entrant.get('place') not in ['取消', '除外', '出走取消', '競走除外']
                  for entrant in catalog['races'].get(row['id'], {}).get('entrants', []))]
        starts.extend(prototype_starts.get(event['id'], []))
        if not starts:
            continue
        first = min(starts)
        source = indexes.get(series_key(event['ja']))
        source_ranges = [(source, 0, 9999)]
        if event['id'] == 'event-東海ステークス':
            source_ranges = [(indexes.get(series_key('東海ステークス')), 0, 2024), (indexes.get(series_key('プロキオンステークス')), 2025, 9999)]
        elif event['id'] == 'event-府中牝馬ステークス':
            source_ranges = [(indexes.get(series_key('府中牝馬ステークス')), 0, 2024), (indexes.get(series_key('アイルランドトロフィー')), 2025, 9999)]
        source = source_ranges[0][0]
        if not source:
            data['failures'][event['id']] = 'No observed archive series index matches this event'
            continue
        try:
            links = {}
            for index_source, from_year, until_year in source_ranges:
                if not index_source: raise ValueError('Current successor index is unavailable')
                page = BeautifulSoup(fetch(index_source), 'html5lib')
                links.update({urljoin(index_source, anchor['href']): int(match[1])
                     for anchor in page.select('a[href]')
                     if (match := re.search(r'_(\d{4})(?:haru|aki)?\.html$', anchor['href']))
                     and max(from_year, int(first[:4])) <= int(match[1]) <= min(until_year, date.today().year)})
            if not links:
                raise ValueError('Series index has no dated edition links')
            years = Counter(links.values())
            def valid_year(row):
                sources = catalog['races'].get(row['id'], {}).get('sources', [])
                source = sources[0].get('url', '') if sources else ''
                observed_year = re.search(r'_(\d{4})(?:haru|aki)?\.html$', source)
                return not observed_year or observed_year[1] == row['date'][:4]
            collected_years = Counter(row['date'][:4] for row in event['records'] if valid_year(row))
            data['series'][event['id']] = {'ja': event['ja'], 'first_start': first, 'source': source,
                'names': list({series_key(name) for name in [event['ja'], *event.get('aliases', [])]}),
                'edition_sources': links}
            for url, year in links.items():
                excluded_day = excluded.get(url, '')
                if excluded_day and (excluded_day < first or excluded_day > date.today().isoformat()):
                    continue
                if years[year] == 1 and collected_years[str(year)] == 1:
                    continue
                if any(race.get('edition_index_url', race.get('source_url')) == url for race in data['races'].values()):
                    continue
                pending[url] = event['id']
            data['failures'].pop(event['id'], None)
        except (OSError, ValueError) as error:
            data['failures'][event['id']] = str(error)[:180]
    print({'series': len(data['series']), 'pending_editions': len(pending), 'failures': len(data['failures'])}, flush=True)
    if plan:
        return
    urls = sorted(pending)
    if limit:
        urls = urls[:limit]
    def read(url):
        race = corrected_result_metadata(read_edition(url), metadata.get(url, {}))
        series = data['series'][pending[url]]
        historic = {
            'event-菊花賞': ['長距離特殊競走', '京都農商省賞典四歳呼馬', '農林省賞典四歳馬'],
            'event-皐月賞': ['農商省賞典(能力検定競走)', '農林省賞典'],
            'event-東海ステークス': ['ウインターステークス', '東海ウインターステークス'],
            'event-フローラステークス': ['4歳牝馬特別'],
            'event-報知杯フィリーズレビュー': ['4歳牝馬特別'],
        }
        names = [*series['names'], *map(series_key, historic.get(pending[url], []))]
        if pending[url] in CURRENT_SERIES: names.append(series_key(CURRENT_SERIES[pending[url]][0]))
        if series_key(race['name']) not in names:
            raise ValueError('Edition name is not a known name of the selected series')
        if race['date'] < series['first_start'] or race['date'] > date.today().isoformat():
            return {'excluded_date': race['date']}
        race['series_scope'] = pending[url]
        race['series_name'] = series['ja']
        if '能力検定' in race['name'] or pending[url] == 'event-菊花賞' and race['date'].startswith('1944'):
            race['edition_kind'] = '能力检定竞走（非正式届次）'
        return race
    def archive_identity(race):
        source = race.get('edition_index_url') or race['source_url']
        race['reported_number'] = race.get('number')
        race['number'] = None
        race['id'] = 'archive-' + urlsplit(source).path.rsplit('/', 1)[-1].removesuffix('.html')
        return race
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(read, url): url for url in urls}
        for count, future in enumerate(as_completed(tasks), 1):
            url = tasks[future]
            try:
                race = future.result()
                if race.get('excluded_date'):
                    excluded[url] = race['excluded_date']
                    data['failures'].pop(url, None)
                    continue
                previous = data['races'].get(race['id'])
                if previous and previous.get('series_scope') != race.get('series_scope'):
                    day, course, number = race['id'].removeprefix('jbis-').split('-')
                    primary_url = f'https://www.jbis.or.jp/race/result/{day}/{course}/{number}/'
                    primary = jbis_result(fetch(primary_url), primary_url)
                    if series_key(primary['name']) == series_key(race['name']):
                        data['races'].pop(previous['id'])
                        archive_identity(previous)
                        data['races'][previous['id']] = previous
                    elif series_key(primary['name']) == series_key(previous['name']):
                        archive_identity(race)
                    else:
                        raise ValueError('Two source editions share an unverified race number')
                data['races'][race['id']] = race
                data['failures'].pop(url, None)
            except Exception as error:
                data['failures'][url] = str(error)[:180]
            if count % 25 == 0:
                write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
                print({'checked': count, 'planned': len(urls), 'accepted': len(data['races']), 'failures': len(data['failures'])}, flush=True)
    write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print({'accepted': len(data['races']), 'remaining': len(pending) - len(urls), 'failures': len(data['failures'])})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--profiles', action='store_true')
    parser.add_argument('--workers', type=int, default=2)
    args = parser.parse_args()
    if args.profiles: collect_profiles(args.limit, args.workers)
    else: collect(args.limit, args.plan)
