#!/usr/bin/env python3
"""Collect observed Japanese graded editions after the first prototype start."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
import json
import re
from urllib.parse import quote, quote_from_bytes, urljoin, urlsplit

from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import ROOT, read_json, write_text
from pipelines.racing_pipeline.catalog import with_cards
from pipelines.racing_pipeline.honors import race_name
from pipelines.racing_pipeline.japan_honors import name_key
from pipelines.racing_pipeline.public_archive import result
from pipelines.racing_pipeline.transport import fetch, public_result_html
from pipelines.racing_pipeline.series_history import CURRENT_SERIES, series_identity, corrected_result_metadata
from pipelines.racing_pipeline.history import COURSES
from pipelines.racing_pipeline.sources import parse_result as jbis_result, pedigree_name, horse_identity, text
from pipelines.racing_pipeline.history import parse_result as jra_result

DESTINATION = ROOT / 'data/sources/racing/editions.json'
DIRECTORY = 'https://ahonoora.com/rh1.html'
GRADES = {'GI', 'GII', 'JpnI', 'JpnII', 'J-GI', 'J-GII'}


def generated_racing_path(name='catalog.json'):
    """Return a generated racing artifact without coupling it to source storage.

    ``DESTINATION`` is intentionally injectable in tests and for recovery runs,
    so deriving the path from it would put generated files back under
    ``data/sources``.  ``ROOT`` remains the injection point for both layouts.
    """
    return ROOT / 'data/generated/racing' / name


def jbis_search_pedigrees(name):
    """Read the registered identity and both parent links from the same JBIS result row."""
    english = bool(re.fullmatch(r"[A-Za-z][A-Za-z .’'&()0-9-]*", name))
    domain = 'www.jbis.jp' if english else 'www.jbis.or.jp'
    url = 'https://' + domain + '/horse/result/?sid=horse&match=exact&keyword=' + quote(name)
    soup = BeautifulSoup(fetch(url, timeout=12), 'lxml')
    profiles = {}
    for row in soup.select('.data-6-30 > div' if english else '.data-6-1 > div'):
        cells = row.find_all('div', recursive=False)
        if len(cells) != (5 if english else 7): continue
        links = [cells[i].find('a', href=re.compile(r'^/horse/\d+/$')) for i in ((0, 3, 4) if english else (0, 4, 5))]
        if not all(links) or not re.fullmatch(r'\d{4}', text(cells[1])): continue
        horse, sire, dam = [{'name':text(a), 'url':urljoin(url, a['href'])} for a in links]
        if pedigree_name(horse['name']) != pedigree_name(name): continue
        sex = text(cells[2])
        if english: sex = {'Horse':'牡', 'Mare':'牝', 'Gelding':'セン', 'Filly':'牝', 'Colt':'牡'}.get(sex, '')
        if sex: profiles[horse['url']] = {**horse, 'year':int(text(cells[1])), 'sex':sex,
                                         'sire':sire, 'dam':dam, 'search_url':url}
    return list(profiles.values())


def netkeiba_search_pedigrees(name):
    from pipelines.racing_pipeline.netkeiba import horse_key
    query = quote_from_bytes(name.encode('euc_jp'))
    url = 'https://db.sp.netkeiba.com/?pid=horse_list&word=' + query
    soup = BeautifulSoup(fetch(url, timeout=12), 'lxml')
    profiles = {}
    for box in soup.select('.DataBox_01'):
        anchor = box.find_parent('a', href=True)
        identity = text(box.find('h2'))
        cells = [text(p) for p in box.select('p')]
        if not anchor or not horse_key(anchor['href']) or len(cells) < 3 or pedigree_name(identity) != pedigree_name(name): continue
        age = re.match(r'(牡|牝|セ(?:ン)?|騸)\s*(\d{4})年', cells[0])
        if not age or not cells[1].startswith('父:') or not cells[2].startswith('母:'): continue
        parents = [v.split(':',1)[1].strip() for v in cells[1:3]]
        if not all(pedigree_name(p) and p not in ('不明','-','未登録') for p in parents): continue
        profiles[anchor['href']] = {'name':identity, 'url':anchor['href'], 'search_url':url, 'year':int(age[2]),
            'sex':age[1], 'sire':{'name':parents[0]}, 'dam':{'name':parents[1]}}
    return list(profiles.values())


def collect_search_pedigrees(limit, workers, publisher):
    directory = generated_racing_path().parent
    catalog = with_cards(read_json(generated_racing_path()), directory)
    cards = catalog['cards']
    path = directory/(publisher+'-entrant-pedigrees.json')
    saved = read_json(path, {})
    other = 'jbis' if publisher == 'netkeiba' else 'netkeiba'
    alternate = read_json(directory/(other+'-entrant-pedigrees.json'), {})
    primary = {key for key, record in alternate.items() if all(record[field].get('url') for field in ('sire','dam'))}
    targets = {}
    for race in catalog['races'].values():
        for entrant in race['entrants']:
            key = entrant['horse_id']
            card = cards.get(catalog['card_aliases'].get(key, key))
            if not card or entrant.get('prototype_id') or card['id'] in saved or card['id'] in primary: continue
            if len(card['parents']) == 2 and all(p.get('id') or p.get('prototype_id') for p in card['parents']): continue
            facts = dict(card['facts'])
            year = re.match(r'\d{4}', facts.get('出生年份') or facts.get('生日') or '')
            sex = {'牡马':'牡', '牝马':'牝', '骟马':'セン', '阉马':'セン'}.get(facts.get('性别'))
            if year and sex and card.get('ja'):
                targets.setdefault(card['ja'], {})[card['id']] = (int(year[0]), sex)
    names = sorted(targets)
    names = names[:limit] if limit else names
    before = len(saved)
    errors = 0
    def persist():
        write_text(path, json.dumps(saved, ensure_ascii=False, sort_keys=True, separators=(',', ':'))+'\n')
    print(publisher, 'search candidates:', len(names), flush=True)
    search = jbis_search_pedigrees if publisher == 'jbis' else netkeiba_search_pedigrees
    with ThreadPoolExecutor(max_workers=workers) as pool:
        tasks = {pool.submit(search, name):name for name in names}
        for count, task in enumerate(as_completed(tasks), 1):
            try: profiles = task.result()
            except (OSError, ValueError): errors += 1; continue
            for key, (year, sex) in targets[tasks[task]].items():
                matches = [p for p in profiles if p['year'] == year and
                           (p['sex'] == sex or {p['sex'], sex} <= {'牡', 'セン', 'セ'})]
                if len(matches) == 1: saved[key] = matches[0]
            if count % 200 == 0:
                persist()
                print(publisher, count, '/', len(names), 'new profiles', len(saved)-before, flush=True)
    persist()
    print(publisher, 'new pedigrees', len(saved)-before, 'request failures', errors, flush=True)


def complete_search_pedigrees(publisher, workers, limit):
    from pipelines.racing_pipeline.netkeiba import horse_profile
    from pipelines.racing_pipeline.sources import parse_horse
    path = DESTINATION.with_name(publisher+'-entrant-pedigrees.json')
    records = read_json(path, {})
    pending = {}
    for record in records.values():
        if not record.get('profile'): pending.setdefault(record['url'], []).append(record)
    def english_profile(url, record):
        page = BeautifulSoup(fetch(url, timeout=12),'lxml')
        if url != record['url']:
            links = {a['href'] for a in page.select('main a[href]')}
            if (not any(a['href'] == record['url'] for a in page.select('a[href]'))
                    or not all(urlsplit(record[field]['url']).path in links for field in ('sire','dam'))):
                raise ValueError('Different registered horse or parents')
        elif pedigree_name(text(page.select_one('main h1'))) != pedigree_name(record['name']):
            raise ValueError('Different registered name')
        details = {text(dt):text(dt.find_next_sibling('dd')) for dt in page.select('main dt')}
        raw_date = details.get('Date of Birth (Age)', '')
        months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
        day = re.match(r'([A-Z][a-z]{2})\w*\.?\s+(\d{1,2}),\s*(\d{4})', raw_date)
        if day: birthday = date(int(day[3]),months.index(day[1])+1,int(day[2])).isoformat()
        else: birthday = raw_date if re.fullmatch(r'\d{4}',raw_date) else ''
        coat = {'b.':'鹿毛','ch.':'栗毛','gr.':'芦毛','dk.b.':'黒鹿毛','br.':'青鹿毛'}.get(details.get('Color'),'')
        return {'profile':{'生年月日':birthday,'毛色':coat,'性別':record['sex']}}
    def get_profile(url):
        record = pending[url][0]
        source = url
        pair = {}
        if publisher == 'jbis':
            if urlsplit(url).hostname == 'www.jbis.jp': raw = english_profile(url, record)
            else:
                try: raw = parse_horse(fetch(url, timeout=12), url)
                except (OSError, ValueError):
                    source = url.replace('www.jbis.or.jp','www.jbis.jp')
                    raw = english_profile(source, record)
                else:
                    if pedigree_name(raw['name']) != pedigree_name(record['name']): raise ValueError('Different registered name')
        else:
            raw = horse_profile(fetch(url, timeout=12), url, record['name'])
            pair = {p['role']:p for p in raw['parents']}
            if any(pedigree_name(pair[role]['name']) != pedigree_name(record[field]['name'])
                   for role,field in [('父','sire'),('母','dam')]): raise ValueError('Different registered parents')
        profile = {k:v for k,v in raw['profile'].items() if k in ('生年月日','性別','毛色','産地') and v}
        year = re.match(r'\d{4}',profile.get('生年月日',''))
        if not year or int(year[0]) != record['year']: raise ValueError('Different registered birth year')
        return profile, pair, source
    saved = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        urls = list(pending)
        jobs = {pool.submit(get_profile, u):u for u in (urls[:limit] if limit else urls)}
        for i,job in enumerate(as_completed(jobs), 1):
            try: profile, pair, source = job.result()
            except (ValueError, OSError, KeyError): continue
            for record in pending[jobs[job]]:
                record['profile'] = profile
                if source != record['url']: record['profile_source'] = source
                for role,field in [('父','sire'),('母','dam')]:
                    if pair: record[field]['url'] = pair[role]['source_url']
            saved += 1
            if i % 200 == 0:
                write_text(path, json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':'))+'\n')
    write_text(path, json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':'))+'\n')
    print(publisher, 'confirmed profiles', saved, 'of', len(jobs), flush=True)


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


def collect_official_fields(limit=0, workers=2):
    from collections import defaultdict
    from pipelines.racing_pipeline.history import official_edition_fields
    from pipelines.synchronization.sync_racing_edition_metadata import JRA_YEAR_URL, parse_year_page
    data = read_json(DESTINATION)
    accepted = read_json(generated_racing_path())['races']
    races = [r for key,r in data['races'].items() if r.get('course') in COURSES and
             accepted.get(key,{}).get('source_url') == r.get('source_url')]
    del accepted
    winners = defaultdict(list)
    for race in races:
        for row in race['entrants']:
            if row['place'] == '1':
                winners[(int(race['date'][:4]),pedigree_name(row['horse']['name']))].append(race)
    root = 'https://www.jra.go.jp/datafile/seiseki/replay/g1.html'
    def page(url):
        return fetch(url, cache_html=False, timeout=15)
    directory = BeautifulSoup(page(root),'html.parser')
    indexes = {urljoin(root,a['href']) for a in directory.select('a[href]') if re.search(r'/g1/[^/]+/index\.html$',a['href'])}
    annual = {JRA_YEAR_URL.format(year=year):year for year in range(2010,date.today().year+1)}
    tasks = defaultdict(dict)
    failed = processed = changed = 0
    with ThreadPoolExecutor(max_workers=max(1,min(workers,5))) as pool:
        requests = {pool.submit(page,url):url for url in sorted(indexes | annual.keys())}
        for future in as_completed(requests):
            url = requests[future]
            try: html = future.result()
            except (OSError,ValueError):
                failed += 1
                continue
            if url in annual:
                for item in parse_year_page(annual[url],html):
                    for race in winners.get((annual[url],pedigree_name(item['winner'])),[]):
                        if (race['date'],race['course'],race['distance']) == (item['date'],item['course'],item['distance']):
                            tasks[item['result_url']][race['id']] = race
            else:
                for row in BeautifulSoup(html,'html.parser').select('tr'):
                    for a in row.select('a[href*="result/"]'):
                        match = re.search(r'(\d{4})\.html$',a['href'])
                        if not match: continue
                        for td in row.find_all('td',recursive=False):
                            for race in winners.get((int(match[1]),pedigree_name(text(td))),[]):
                                tasks[urljoin(url,a['href'])][race['id']] = race
        ordered = sorted(tasks)
        if limit: ordered = ordered[:limit]
        print('Official JRA result pages:',len(ordered),flush=True)
        def read(url):
            html = page(url)
            return [(race,*official_edition_fields(html,race)) for race in tasks[url].values()]
        # Update in URL order so that duplicate official links produce reproducible provenance.
        for offset in range(0,len(ordered),25):
            batch = ordered[offset:offset+25]
            futures = [pool.submit(read,url) for url in batch]
            for url,future in zip(batch,futures):
                processed += 1
                try: rows = future.result()
                except (OSError,ValueError):
                    failed += 1
                    continue
                for race,conditions,updates in rows:
                    added = 0
                    for target,fields in [(race,conditions),*updates]:
                        for key,value in fields.items():
                            if target.get(key) not in (None,'','-','---'): continue
                            target[key] = value
                            target.setdefault('field_sources',{})[key] = url
                            added += 1
                    if added:
                        sources = race.setdefault('additional_sources',[])
                        if not any(s.get('url') == url for s in sources):
                            sources.append({'label':'JRA 正式赛果','url':url})
                        changed += added
            if changed: write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
            print('Checked',processed,'fields added',changed,'unreadable pages',failed,flush=True)


def correct_archived_results(workers):
    """Resolve transcription disagreements using the organizer's result and a second full roster."""
    from pipelines.racing_pipeline.history import official_edition_fields
    from pipelines.racing_pipeline.netkeiba import normalized
    data = read_json(DESTINATION)
    supplemental = read_json(DESTINATION.with_name('historical-sources.json')).get('edition_field_results', {})
    def clock(value):
        return re.sub(r'^R?(\d+)[:.](\d{2}\.\d+)$', r'\1:\2', value or '')
    def corrections(race):
        member = supplemental.get(race['id'], {})
        official = next((entry['url'] for entry in race.get('additional_sources', [])
                         if urlsplit(entry['url']).hostname == 'www.jra.go.jp'), None)
        if (not official or urlsplit(race['source_url']).hostname != 'ahonoora.com'
                or race.get('distance') != member.get('distance') or race['date'] != member.get('date')): return []
        source = {r['number']:r for r in member['entrants']}
        numbers = {r.get('number') for r in race['entrants']}
        if None in numbers or len(numbers) != len(race['entrants']) or numbers != source.keys() or len(source) != len(member['entrants']): return []
        disputed = []
        for row in race['entrants']:
            other = source[row['number']]
            same_name = pedigree_name(row['horse']['name']) == pedigree_name(other['horse']['name'])
            if not str(row['place']).isdigit() or not str(other['place']).isdigit(): continue
            if not same_name and (not row.get('weight') or row['weight'] != other.get('weight')
                    or not normalized(row['jockey']['name'])
                    or normalized(row['jockey']['name']) != normalized(other.get('jockey', {}).get('name'))): continue
            if not same_name or row['place'] != other['place'] or row.get('time') and clock(row['time']) != clock(other.get('time')):
                disputed.append((row, other, same_name))
        if not disputed: return []
        shadow = [{**entry, 'time':''} for entry in source.values()]
        html = fetch(official, timeout=15)
        _, updates = official_edition_fields(html, {**race, 'entrants':shadow})
        verified = {r['number']:f['time'] for r,f in updates if f.get('time') and f['time'] == source[r['number']].get('time')}
        can_correct = {row['number'] for row,_,_ in disputed if row['number'] in verified}
        if any(row['place'] != source[row['number']]['place'] and row['number'] not in can_correct
               for row in race['entrants']): return []
        return [(row, other, same_name, official) for row,other,same_name in disputed if row['number'] in verified]
    changed = failed = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = {pool.submit(corrections, race):race for race in data['races'].values()}
        for job in as_completed(jobs):
            try: updates = job.result()
            except (OSError, ValueError): failed += 1; continue
            race = jobs[job]
            for row, other, same_name, official in updates:
                changes = {}
                if not same_name: changes['horse'] = {**row['horse'], 'name':other['horse']['name']}
                if row['place'] != other['place']:
                    changes['place'] = other['place']
                    if row.get('margin') != other.get('margin') and 'margin' in other:
                        row['reported_margin'] = row.get('margin', '')
                        row['margin'] = other['margin']
                        row.setdefault('field_sources', {})['margin'] = supplemental[race['id']]['source_url']
                if clock(row.get('time')) != other['time']: changes['time'] = other['time']
                for field,value in changes.items():
                    row['reported_'+field] = row.get(field)
                    row[field] = value
                    row.setdefault('field_sources', {})[field] = official
                changed += bool(changes)
            if updates and any('reported_place' in entry for entry in race['entrants']):
                order = {e['number']:i for i,e in enumerate(supplemental[race['id']]['entrants'])}
                race['entrants'].sort(key=lambda e:order[e['number']])
    if changed: write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print('Official row corrections:', changed, 'unreadable pages:', failed)


def collect_regional_fields(limit=0, workers=2):
    """Follow the NAR meeting -> result -> individual career and pedigree links."""
    from collections import defaultdict
    from urllib.parse import urlencode
    from pipelines.racing_pipeline.nar import BASE, parse_horse, parse_record, parse_result
    from pipelines.racing_pipeline.netkeiba import confirmed_public_roster, result_field_supplements, race_conditions_supplement
    data = read_json(DESTINATION)
    catalog = read_json(generated_racing_path())['races']
    pending = [(r, int(catalog[key]['course_id'].split('-')[1])-200) for key,r in data['races'].items()
               if key in catalog and catalog[key]['source_url'] == r['source_url']
               and re.fullmatch(r'course-2\d{2}(?:-old)?', catalog[key].get('course_id',''))]
    del catalog
    pending.sort(key=lambda task:any(s.get('label') == 'NAR 正式赛果' for s in task[0].get('additional_sources', [])))
    if limit: pending = pending[:limit]
    careers = defaultdict(list)
    revised_dates = {}
    def review_year(year):
        url = 'https://prc.jp/jraracingviewer/contents/nar/' + year + '.html'
        page = BeautifulSoup(fetch(url, cache_html=False, timeout=12), 'lxml')
        table = []
        for tr in page.select('tr'):
            cells = [text(td) for td in tr.find_all('td', recursive=False)]
            day = next((m for cell in cells if (m := re.fullmatch(r'(\d{1,2})月(\d{1,2})日', cell))), None)
            if day: table.append((f'{year}-{int(day[1]):02}-{int(day[2]):02}', cells))
        for race,_ in pending:
            if race['date'][:4] != year or not race['id'].startswith('archive-'): continue
            winner = next((r['horse']['name'] for r in race['entrants'] if r['place']=='1'), '')
            dates = {day for day,cells in table if winner in cells and race['course'] in cells
                     and any(series_key(race['name']) == series_key(cell) for cell in cells)}
            if len(dates) == 1 and race['date'] not in dates:
                revised_dates[race['id']] = (dates.pop(), url)
    def result_page(task):
        race, course = task
        day = revised_dates.get(race['id'], (race['date'], ''))[0]
        query = urlencode({'k_raceDate':day.replace('-', '/'), 'k_babaCode':course})
        address = BASE + '/KeibaWeb/TodayRaceInfo/RaceList?' + query
        candidates = []
        try: schedule = BeautifulSoup(public_result_html(address), 'lxml').select('tr')
        except OSError: schedule = []
        for tr in schedule:
            title = tr.select_one('a[href*="DebaTable"]')
            link = tr.select_one('a[href*="RaceMarkTable"]')
            if not title or not link: continue
            named = series_key(race['name']) in series_key(text(title))
            if not named and not re.search(r'(?<!\d)' + str(int(race.get('distance') or 0)) + r'(?!\d)', text(tr)): continue
            url = urljoin(address, link['href'])
            candidates.append((named, url))
        if not candidates:
            meeting = 'https://db.netkeiba.com/race/list/' + day.replace('-', '') + '/'
            page = BeautifulSoup(fetch(meeting, cache_html=False, timeout=12), 'lxml')
            title = pedigree_name(re.split(r'[(（]',race['name'])[0])
            for anchor in page.select('a[href]'):
                target = re.fullmatch(r'(?:https?://db(?:\.sp)?\.netkeiba\.com)?/race/(\d{12})/', anchor['href'])
                display = pedigree_name(re.split(r'[(（]', text(anchor))[0])
                if not target or target[1][6:10] != day[5:].replace('-','') or not (display == title or len(display)>=7 and title.startswith(display)): continue
                query = urlencode({'k_babaCode':course,'k_raceDate':day.replace('-','/'),'k_raceNo':int(target[1][-2:])})
                candidates.append((True, BASE+'/KeibaWeb/TodayRaceInfo/RaceMarkTable?'+query))
        for named, url in sorted(candidates, key=lambda item:not item[0]):
            try: official = parse_result(public_result_html(url), url)
            except (OSError,ValueError): continue
            named = named or series_key(official['name']) == series_key(race['name'])
            primary = {**race, 'id':official['id'], 'date':day}
            if confirmed_public_roster(primary, official): return race, official
            def roster(entries):
                return {(r.get('number'),r['place'],pedigree_name(r['horse']['name'])) for r in entries
                        if r.get('number') and str(r['place']).isdigit()}
            old, new = roster(race['entrants']), roster(official['entrants'])
            def runners(entries):
                return {(r.get('number'),pedigree_name(r['horse']['name'])) for r in entries}
            if (named and day == official['date'] and race['distance'] == official['distance']
                    and any(place == '1' for _,place,_ in old & new)
                    and any(r['place']=='失格' for r in official['entrants'])
                    and len(runners(race['entrants'])) == len(race['entrants']) == len(official['entrants'])
                    and runners(race['entrants']) == runners(official['entrants'])):
                order = {(r['number'],pedigree_name(r['horse']['name'])):(i,r['place']) for i,r in enumerate(official['entrants'])}
                for row in race['entrants']:
                    place = order[row['number'],pedigree_name(row['horse']['name'])][1]
                    if row['place'] != place:
                        row.update(reported_place=row['place'],place=place)
                        row.setdefault('field_sources', {})['place'] = url
                race['entrants'].sort(key=lambda row:order[row['number'],pedigree_name(row['horse']['name'])][0])
                return race, official
            if day != official['date'] or len(old) < 3 or len(old) != len(new): continue
            if old == new or (named and race['distance'] == official['distance'] and len(old & new) >= 0.8 * len(old)
                              and any(place == '1' for _,place,_ in old & new)):
                return race, official
        raise ValueError('No matching complete official field')
    def missing(value): return value in (None, '', '-', '---')
    def add(target, fields, source):
        for field,value in fields.items():
            if missing(target.get(field)) and not missing(value):
                target[field] = value
                target.setdefault('field_sources', {})[field] = source
    def save():
        write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':'))+'\n')
    def career_page(url):
        html = public_result_html(url)
        page = BeautifulSoup(html, 'lxml')
        link = page.select_one('a[href*="RaceHorseInfo"][href*="k_lineageLoginCode"]')
        pedigree = None
        if link:
            profile_url = urljoin(url, link['href'])
            try: pedigree = parse_horse(public_result_html(profile_url), profile_url)
            except (ValueError, OSError): pass
        return text(page.select_one('h4')), parse_record(html, url), pedigree
    accepted = checked = matched = 0
    with ThreadPoolExecutor(max_workers=max(1,min(workers,5))) as pool:
        for future in as_completed([pool.submit(review_year,year) for year in {r['date'][:4] for r,_ in pending}]):
            try: future.result()
            except (OSError, ValueError): pass
        for start in range(0, len(pending), 25):
            for future in as_completed([pool.submit(result_page, item) for item in pending[start:start+25]]):
                try: race, official = future.result()
                except (OSError,ValueError): continue
                url = official['source_url']
                if race['date'] != official['date']:
                    race.update(reported_date=race['date'], date=official['date'])
                    race.setdefault('field_sources', {})['date'] = revised_dates[race['id']][1]
                if race['distance'] != official['distance']:
                    race.update(reported_distance=race['distance'], distance=official['distance'])
                    race.setdefault('field_sources', {})['distance'] = url
                primary = {**race, 'id':official['id']}
                add(race, {**race_conditions_supplement(primary, official), 'number':official['number']}, url)
                sources = race.setdefault('additional_sources', [])
                if not any(s.get('url') == url for s in sources): sources.append({'label':'NAR 正式赛果','url':url})
                fields = result_field_supplements(primary, official)
                indexed = {r.get('number'):r for r in official['entrants']}
                for row in race['entrants']:
                    number = row.get('number')
                    other = indexed.get(number)
                    if not other or not number or row['place'] != other['place']: continue
                    if pedigree_name(row['horse']['name']) != pedigree_name(other['horse']['name']):
                        if (row['horse'].get('url') or row.get('prototype_id') or row.get('registered_id') or
                                not row.get('weight') or row['weight'] != other.get('weight') or
                                pedigree_name(row.get('sex_age')) != pedigree_name(other.get('sex_age'))): continue
                        row['reported_horse_name'] = row['horse']['name']
                        row['horse']['name'] = other['horse']['name']
                        row.setdefault('field_sources', {})['horse_name'] = url
                    add(row, fields.get(number,{}), url)
                    if missing(row.get('earnings')) or not (row.get('sire') and row.get('dam')):
                        careers[other['horse']['url']].append((race,row,official['id'],other['nar_id']))
                accepted += 1
            save()
        print('NAR full fields matched', accepted, 'of', len(pending), 'linked careers',len(careers),flush=True)
        for start in range(0, len(careers), 50):
            futures = {pool.submit(career_page,url):url for url in list(careers)[start:start+50]}
            for future in as_completed(futures):
                try: name, records, pedigree = future.result()
                except (OSError,ValueError): continue
                url = futures[future]
                indexed = {r['race_id']:r for r in records}
                for race, row, key, lineage in careers[url]:
                    record = indexed.get(key)
                    if (not record or pedigree_name(name) != pedigree_name(row['horse']['name']) or
                            (record['date'],record['distance'],record['place'],record['number']) !=
                            (race['date'],race['distance'],row['place'],row.get('number'))): continue
                    if missing(row.get('earnings')) and record.get('earnings') is not None:
                        row.update(earnings=record['earnings'], earnings_currency='JPY', earnings_unit=10000)
                        row.setdefault('field_sources', {})['earnings'] = url
                    if not pedigree or pedigree['name'] != name or pedigree['id'] != lineage: continue
                    parents = [pedigree['profile'].get(label) for label in ('父','母')]
                    if not all(parents) or any(row.get(label) for label in ('sire','dam')): continue
                    row.update(sire={'name':parents[0],'url':''}, dam={'name':parents[1],'url':''},
                               parent_source=pedigree['source_url'])
                    matched += 1
            checked += len(futures)
            save()
            print('NAR careers checked',checked,'new parent pairs',matched,flush=True)


def collect_registered_profiles(limit=0, workers=2):
    """Read the registered entrants' own pedigrees from links in verified edition results."""
    from pipelines.racing_pipeline.netkeiba import horse_key, horse_profile, registered_parent_pair_matches, registered_profile_identity_matches
    from pipelines.racing_pipeline.sources import profile_identity
    editions = read_json(DESTINATION)
    corpus = read_json(DESTINATION.with_name('source-records.json'))
    results = read_json(DESTINATION.with_name('historical-sources.json')).get('edition_field_results', {})
    profiles = editions.setdefault('registered_profiles', {})
    known = {**profiles, **corpus.get('netkeiba_entrants', {})}
    aliases = read_json(DESTINATION.with_name('overrides.json')).get('source_identities', {}).get('netkeiba_profile_aliases', {})
    entrants = {}
    conflicts = set()
    for race in [*results.values(), *corpus.get('netkeiba_races', {}).values()]:
        for row in race['entrants']:
            registered = row.get('registered_id')
            horse = row['horse']
            if not registered or registered in known or horse_key(horse.get('url', '')) != registered: continue
            if registered in entrants and pedigree_name(entrants[registered]['name']) != pedigree_name(horse['name']):
                conflicts.add(registered)
            entrants[registered] = horse
    generated = generated_racing_path()
    catalog = with_cards(read_json(generated), generated.parent)
    for race in catalog['races'].values():
        for row in race['entrants']:
            registered = row.get('registered_id')
            if (not registered or registered in known or registered in entrants or row.get('prototype_id')
                    or row.get('horse_id') != 'registered-' + registered
                    or catalog['cards'].get(row['horse_id'], {}).get('parents')): continue
            entrants[registered] = {'name':row['horse']['name'], 'url':'https://db.sp.netkeiba.com/horse/' + registered + '/'}
    del catalog
    pending = [(key, horse) for key, horse in entrants.items() if key not in conflicts]
    if limit: pending = pending[:limit]
    def read(item):
        registered, horse = item
        url = horse['url']
        primary = corpus.get('jra_entrants', {}).get(registered, {})
        html = public_result_html(url)
        try: profile = horse_profile(html, url, horse['name'], [primary], known, aliases)
        except ValueError as error:
            if 'identity does not match' not in str(error): raise
            # The desktop edition explicitly pairs the Japanese race name with the
            # foreign registration name that heads the mobile pedigree.
            desktop = 'https://db.netkeiba.com/horse/' + registered + '/'
            page = BeautifulSoup(fetch(desktop, cache_html=False, timeout=12), 'lxml')
            title = re.fullmatch(r'(.+?)\s+[（(](.+?)[）)]\s*\|\s*競走馬データ\s*-\s*netkeiba', text(page.title))
            if not title or pedigree_name(horse['name']) not in {pedigree_name(n) for n in title.groups()}: raise
            heading = text(BeautifulSoup(html, 'lxml').select_one('.ProfileHeader h1'))
            if pedigree_name(heading) not in {pedigree_name(n) for n in title.groups()}: raise
            profile = horse_profile(html, url, heading)
            profile.update(name=horse['name'], identity_source=desktop,
                           en=next((n for n in title.groups() if re.fullmatch(r"[A-Za-z][A-Za-z .’'-]*", n)), profile.get('en', '')))
        official = profile_identity(primary.get('name', ''), primary.get('profile', {}))
        if profile['id'] != registered or not registered_parent_pair_matches(primary.get('profile', {}), profile['parents'], known, aliases):
            raise ValueError('Conflicting registered identity or parents')
        if official:
            observed = profile_identity(profile['name'], profile['profile'])
            if (not observed or official[:2] != observed[:2]) and not registered_profile_identity_matches(primary, profile, registered, known, aliases):
                raise ValueError('Conflicting registered identity or birthday')
        return registered, profile
    print('Public edition entrant profiles:', len(pending), flush=True)
    saved = failed = 0
    with ThreadPoolExecutor(max_workers=max(1, min(workers, 5))) as pool:
        for start in range(0, len(pending), 100):
            futures = [pool.submit(read, item) for item in pending[start:start+100]]
            denied = 0
            for future in as_completed(futures):
                try:
                    registered, profile = future.result()
                    profiles[registered] = profile
                    saved += 1
                except (ValueError, OSError) as error:
                    failed += 1
                    if re.search(r'\b(?:401|403|429)\b|access verification', str(error), re.I): denied += 1
            write_text(DESTINATION, json.dumps(editions, ensure_ascii=False, separators=(',', ':')) + '\n')
            print('Profiles checked', start+len(futures), 'saved', saved, 'unavailable or conflicting', failed, flush=True)
            if denied == len(futures): break


def collect_result_parents(limit=0, workers=2):
    """Keep the historical card address and fill parents from the same numbered JBIS runner."""
    generated = generated_racing_path()
    catalog = with_cards(read_json(generated), generated.parent)
    data = read_json(DESTINATION)
    pending = []
    for key, race in data['races'].items():
        match = re.fullmatch(r'jbis-(\d{8})-(\d{3})-(\d{2})', key)
        accepted = catalog['races'].get(key, {})
        if not match or accepted.get('source_url') != race.get('source_url'):
            continue
        wanted = set()
        for row in accepted['entrants']:
            card_id = catalog.get('card_aliases', {}).get(row['horse_id'], row['horse_id'])
            if not row.get('prototype_id') and not catalog['cards'].get(card_id, {}).get('parents'):
                wanted.add(row.get('number'))
        if any(row.get('number') in wanted and not row.get('sire') and not row.get('dam') for row in race['entrants']):
            pending.append((race, wanted, 'https://www.jbis.or.jp/race/result/' + '/'.join(match.groups()) + '/'))
    del catalog
    archived = read_json(DESTINATION.with_name('source-records.json')).get('races', {})
    def read(task):
        race, wanted, url = task
        primary = archived.get(race['id'])
        if not primary or primary.get('source_url') != url:
            primary = jbis_result(fetch(url, cache_html=False, timeout=12), url)
        def runner_key(row):
            return (row.get('number'), str(row['place']), pedigree_name(row['horse']['name']))
        if not primary.get('distance') or primary['distance'] != race.get('distance') or primary['date'] != race['date']:
            return []
        observed = {runner_key(row): row for row in primary['entrants']}
        if not any(row['place'] == '1' and runner_key(row) in observed for row in race['entrants']):
            return []
        updates = []
        for row in race['entrants']:
            number = row.get('number')
            if number is None or number not in wanted or row.get('sire') or row.get('dam'):
                continue
            other = observed.get(runner_key(row))
            if not other or not all(other.get(key, {}).get('name') and horse_identity(other[key]['url']) for key in ('sire', 'dam')):
                continue
            updates.append((row, {key: other[key] for key in ('sire', 'dam')}, primary['source_url']))
        return updates
    pending.sort(key=lambda task: (task[0]['id'] in archived, task[0]['date']), reverse=True)
    if limit: pending = pending[:limit]
    print('JBIS result pages to check:', len(pending), flush=True)
    linked = failed = checked = 0
    width = max(1, min(workers, 5))
    with ThreadPoolExecutor(max_workers=width) as pool:
        for offset in range(0, len(pending), width):
            futures = [pool.submit(read, task) for task in pending[offset:offset + width]]
            denied = 0
            for future in as_completed(futures):
                checked += 1
                try:
                    for row, parents, source in future.result():
                        row.update(parents, parent_source=source)
                        linked += 1
                except (OSError, ValueError) as error:
                    failed += 1
                    if re.search(r'\b(?:401|403|429)\b|access verification', str(error), re.I):
                        denied += 1
            if checked // 100 != offset // 100 or denied == len(futures) or checked == len(pending):
                write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
                print('Checked', checked, 'runner parent pairs added', linked, 'unreadable pages', failed, flush=True)
            if denied == len(futures):
                print('JBIS declined access; remaining pages:', len(pending) - checked, flush=True)
                break


def collect_archive_parents(limit=0, workers=2):
    from pipelines.racing_pipeline.public_archive import linked_archive_parents
    path = DESTINATION.with_name('archive-parent-links.json')
    available = read_json(path, {})
    profiles = {}
    for file in [DESTINATION, DESTINATION.with_name('historical-sources.json')]:
        for url, record in read_json(file).get('entrant_profiles', {}).items():
            address = urlsplit(url)
            if address.hostname in ('ahonoora.com', 'www.ahonoora.com') and record.get('born') and len(record.get('parents', [])) == 2:
                profiles[address.path] = (url, record)
    pending = sorted(profiles.keys() - available.keys())
    if limit: pending = pending[:limit]
    def read(key):
        url, profile = profiles[key]
        return linked_archive_parents(public_result_html(url), url, profile)
    print('Archive pedigrees to check:', len(pending), flush=True)
    failures = 0
    with ThreadPoolExecutor(max_workers=max(1, min(workers, 5))) as pool:
        for start in range(0, len(pending), 100):
            futures = {pool.submit(read, key): key for key in pending[start:start+100]}
            denied = 0
            for future in as_completed(futures):
                try: available[futures[future]] = future.result()
                except (OSError, ValueError) as error:
                    failures += 1
                    if re.search(r'\b(?:401|403|429)\b|access verification', str(error), re.I): denied += 1
            write_text(path, json.dumps(available, ensure_ascii=False, sort_keys=True, separators=(',', ':'))+'\n')
            print('Pedigrees checked', start+len(futures), 'unavailable or conflicting', failures, flush=True)
            if denied == len(futures): break


def collect_profiles(limit=0, workers=2):
    from pipelines.racing_pipeline.public_archive import profile, archive_entrant_profile
    from pipelines.racing_pipeline.series_history import corrected_result_metadata
    from pipelines.synchronization.sync_racing_public_archive import entrant_birth_year
    data = read_json(DESTINATION, {})
    profiles = data.setdefault('entrant_profiles', {})
    failures = data.setdefault('profile_failures', {})
    known = read_json(ROOT / 'data/sources/racing/historical-sources.json', {}).get('entrant_profiles', {})
    requests = {}
    metadata = read_json(ROOT / 'data/sources/racing/edition-metadata.json', {}).get('corrections', {})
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
    catalog = read_json(ROOT / 'data/generated/racing/catalog.json', {})
    data = read_json(DESTINATION, {'races': {}, 'series': {}, 'failures': {}})
    metadata = read_json(ROOT / 'data/sources/racing/edition-metadata.json', {}).get('corrections', {})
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
    parser.add_argument('--result-parents', action='store_true')
    parser.add_argument('--jra-results', action='store_true')
    parser.add_argument('--jra-corrections', action='store_true')
    parser.add_argument('--nar-results', action='store_true')
    parser.add_argument('--registered-profiles', action='store_true')
    parser.add_argument('--archive-parents', action='store_true')
    parser.add_argument('--jbis-search-parents', action='store_true')
    parser.add_argument('--netkeiba-search-parents', action='store_true')
    parser.add_argument('--complete-search-pedigrees', choices=('jbis','netkeiba'))
    parser.add_argument('--workers', type=int, default=2)
    args = parser.parse_args()
    from pipelines.synchronization.sync_knowledge import update_lock
    publisher = args.complete_search_pedigrees or ('jbis' if args.jbis_search_parents else 'netkeiba' if args.netkeiba_search_parents else '')
    lock = f'.racing-{publisher}-pedigrees.lock' if publisher else '.racing-archive-parents.lock' if args.archive_parents else '.racing-editions.lock'
    with update_lock(lock) as acquired:
        if not acquired: parser.exit(1, 'Another racing edition update is already running.\n')
        if args.complete_search_pedigrees: complete_search_pedigrees(publisher, args.workers, args.limit)
        elif args.jbis_search_parents: collect_search_pedigrees(args.limit, args.workers, 'jbis')
        elif args.netkeiba_search_parents: collect_search_pedigrees(args.limit, args.workers, 'netkeiba')
        elif args.archive_parents: collect_archive_parents(args.limit, args.workers)
        elif args.registered_profiles: collect_registered_profiles(args.limit, args.workers)
        elif args.jra_corrections: correct_archived_results(args.workers)
        elif args.jra_results: collect_official_fields(args.limit, args.workers)
        elif args.nar_results: collect_regional_fields(args.limit, args.workers)
        elif args.result_parents: collect_result_parents(args.limit, args.workers)
        elif args.profiles: collect_profiles(args.limit, args.workers)
        else: collect(args.limit, args.plan)
