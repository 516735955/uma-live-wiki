#!/usr/bin/env python3
"""Supplement missing careers through observed public archive links."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import date as calendar_date
import json
import argparse
import hashlib
import os
import re
import subprocess
import time
import unicodedata
from urllib.parse import urljoin, urlsplit, urlencode
from urllib.request import Request, urlopen
from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import ROOT,read_json,read_window,write_text
from pipelines.racing_pipeline.transport import fetch, empty_access_challenge
from pipelines.racing_pipeline.public_archive import profile,result,english_result_table,english_horse_profile,annual_finishing_orders,annual_order_result,annual_horse_profile,english_race_key,irish_horse_links,irish_result_reference,irish_full_result,irish_search_profiles
from pipelines.racing_pipeline.sources import horse_identity, corrected_career_record
from pipelines.racing_pipeline.honors import race_name

DESTINATION=ROOT/'data/sources/racing/historical-sources.json'
BASE='https://www.ahonoora.com/'

def norm(value):return re.sub(r'\s+|\((?:JPN|USA|CAN|GB|IRE|FR|NZ|AUS)\)','',unicodedata.normalize('NFKC',str(value or ''))).casefold()

def entrant_birth_year(race, row):
    """Return an observed birth year, or None when the entrant gives no usable age."""
    horse = row.get('horse', {})
    for value in [horse.get('born'), row.get('born')]:
        match = re.fullmatch(r'\s*(\d{4})(?:[-/.]\d{1,2}(?:[-/.]\d{1,2})?)?\s*', str(value or ''))
        if match:
            return int(match[1])
    if row.get('age_system') != 'modern':
        return None
    match = re.search(r'(?<!\d)(\d{1,2})(?!\d)', str(row.get('sex_age', '')))
    return int(race['date'][:4]) - int(match[1]) if match else None


def collect_archive_entrant_profiles(data, limit=40):
    from pipelines.racing_pipeline.public_archive import archive_entrant_profile
    profiles = data.setdefault('entrant_profiles', {})
    failures = data.setdefault('failures', {})
    prototype_sources = {horse['source_url'] for horse in data.get('careers', {}).values() if horse.get('source_url')}
    corrections = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('races', {})
    index_url = urljoin(BASE, 'intl_index.txt')
    index = {}
    try:
        for path, name, year in re.findall(r'\["([^"]+)","([^"]+)","(\d{4})"', fetch(index_url, html_required=False)):
            source = urljoin(BASE, path)
            if urlsplit(source).hostname == urlsplit(BASE).hostname and urlsplit(source).path.endswith('.html'):
                index.setdefault(norm(name), []).append((source, int(year)))
        if not index: raise ValueError('Archive entrant index is missing')
        failures.pop(index_url, None)
    except (OSError, ValueError) as error:
        failures[index_url] = str(error)[:160]
        print('Archive entrant index unavailable; existing profiles retained', flush=True)
        return
    requests = {}
    for race_id, race in data.get('supplemental_races', {}).items():
        for row in race['entrants']:
            if row.get('prototype_id') or row.get('profile_source') in profiles: continue
            if row.get('horse', {}).get('url') in profiles or row.get('horse', {}).get('url') in prototype_sources: continue
            name = row.get('horse', {}).get('name', '')
            change = corrections.get(race_id, {}).get('entrant_updates', {}).get(row.get('source_horse_id'), {})
            if not change.get('expected_name') or norm(name) != norm(change['expected_name']): change = {}
            name = change.get('horse', {}).get('name') or name
            for source, year in index.get(norm(name), []):
                if year < int(race['date'][:4]):
                    item = (race, row, name, year)
                    if not any(existing[1] is row and existing[3] == year for existing in requests.setdefault(source, [])):
                        requests[source].append(item)
            direct = row.get('horse', {}).get('url', '')
            if (urlsplit(direct).scheme in ['http', 'https']
                    and urlsplit(direct).hostname == urlsplit(BASE).hostname
                    and urlsplit(direct).path.endswith('.html')):
                observed = row
                if change:
                    observed = {**row, **{field: change[field] for field in ['sex_age', 'age_system'] if field in change}}
                year = entrant_birth_year(race, observed)
                if year is not None and year < int(race['date'][:4]):
                    item = (race, row, name, year)
                    if not any(existing[1] is row and existing[3] == year for existing in requests.setdefault(direct, [])):
                        requests[direct].append(item)
    pending = sorted(requests, key=lambda source: (source in failures, source))
    accepted = linked = 0
    selected = pending[:limit] if limit else pending
    for position, source in enumerate(selected, 1):
        try:
            raw = profile(fetch(source), source)
            matches = []
            for race, row, name, year in requests[source]:
                matched = archive_entrant_profile(raw, name, year, race, row)
                matches.append((row, matched))
            if not matches: raise ValueError('Archive entrant has no matching full result participation')
            for row, matched in matches:
                row['profile_source'] = source
                profiles[source] = matched
                linked += 1
            failures.pop(source, None); accepted += 1
        except (OSError, ValueError) as error:
            failures[source] = str(error)[:160]
        if position % 20 == 0:
            print('Archive entrant profiles checked', position, '/', len(selected), 'accepted', accepted, flush=True)
    print('Dated archive entrant profiles', accepted, 'linked result rows', linked, 'remaining sources', len(pending)-accepted, flush=True)


def public_pages(urls):
    pages = {}; pending = []
    for url in dict.fromkeys(urls):
        try: pages[url] = fetch(url)
        except (OSError, ValueError): pending.append(url)
    if pending:
        try:
            subprocess.run([os.environ.get('NODE_BIN', 'node'), str(ROOT/'pipelines/collectors/fetch-racing-browser.js')],
                           input=json.dumps(pending), text=True, cwd=ROOT, check=True,
                           timeout=max(60, len(pending)*30+10))
        except (OSError, subprocess.SubprocessError): pass
        for url in pending:
            cached = ROOT/'data/horses_cache'/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
            if cached.exists() and time.time()-cached.stat().st_mtime < 86400:
                html = cached.read_text(encoding='utf-8')
                if not empty_access_challenge(html): pages[url] = html
    return pages


def collect_breednet(data, originals, overrides):
    from pipelines.racing_pipeline.breednet import histories, full_result
    from pipelines.synchronization.sync_racing_netkeiba import source_plan
    definitions = overrides.get('source_identities', {})
    index = definitions.get('breednet_index')
    if not index: return
    aliases = {norm(race_name(name)): english_race_key(english) for name, english in definitions.get('breednet_event_names', {}).items()}
    failures = data.setdefault('failures', {})
    indexes = public_pages([index])
    try:
        if index not in indexes: raise ValueError('Breednet public directory could not be read')
        soup = BeautifulSoup(indexes[index], 'lxml')
        countries = {urljoin(index, a['href']).replace(' ', '%20') for a in soup.select('#LinkDisplay a[href]')
                     if a.get_text(' ', strip=True) == 'NZ'}
        indexes.update(public_pages(sorted(countries)))
        available = {}; currencies = {}
        for source in [index, *sorted(countries)]:
            try:
                if source not in indexes: raise ValueError('Breednet country directory could not be read')
                entries = histories(indexes[source], source)
                available.update(entries)
                currencies.update({url: definitions.get('breednet_index_currency', '') if source == index else 'NZD' for url in entries.values()})
                failures.pop(source, None)
            except ValueError as error: failures[source] = str(error)[:160]
        if not available: raise ValueError('Breednet race history links are missing')
    except (OSError, ValueError) as error:
        failures[index] = str(error)[:160]; return
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    pending, _ = source_plan(originals, corpus, data, read_json(ROOT/'data/sources/racing/regional-sources.json', {}), overrides, require_netkeiba=False)
    requests = {}
    for key, item in pending.items():
        for record in item['missing']:
            source = available.get(aliases.get(norm(race_name(record.get('name', ''))), ''))
            if source: requests.setdefault(source, []).append((key, record))
    for race in data.get('supplemental_races', {}).values():
        if race.get('source_label') != 'Breednet · 历史全场名单': continue
        for entrant in race['entrants']:
            key = entrant.get('prototype_id')
            if key and key in originals:
                record = next((r for r in data.get('careers', {}).get(key, {}).get('records', []) if r['date'] == race['date'] and str(r['place']) == entrant['place']), None)
                if record and (key, record) not in requests.setdefault(race['source_url'], []): requests[race['source_url']].append((key, record))
    for source, entries in requests.items():
        days = {record['date'] for _, record in entries}
        for key, career in data.get('careers', {}).items():
            if key not in originals: continue
            for record in career.get('records', []):
                title = aliases.get(norm(race_name(record.get('name', ''))), '')
                if record['date'] in days and available.get(title) == source and (key, record) not in entries:
                    entries.append((key, record))
    pages = public_pages(sorted(requests))
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {})
    for source, entries in requests.items():
        for key, expected in entries:
            failure_key = source+' :: '+expected['date']+' :: '+key
            try:
                if source not in pages: raise ValueError('Breednet public result source could not be read')
                records = [r for r in catalog.get('horses', {}).get(key, {}).get('records', []) if r['date'] == expected['date'] and str(r['place']) == str(expected['place'])]
                country = catalog.get('courses', {}).get(records[0].get('course_id'), {}).get('country', '') if len(records) == 1 else ''
                currency = currencies.get(source, '')
                known_currency = {'澳大利亚': 'AUD', '新西兰': 'NZD', '中国香港': 'HKD'}.get(country, '')
                if currency and known_currency and currency != known_currency:
                    raise ValueError('Breednet directory currency conflicts with the identified course')
                race = full_result(pages[source], source, expected, originals[key], currency)
                previous = data.setdefault('supplemental_races', {}).get(race['id'], {})
                for old in previous.get('entrants', []):
                    if not old.get('prototype_id'): continue
                    matching = [row for row in race['entrants'] if row['source_horse_id'] == old['source_horse_id'] and row['place'] == old['place']]
                    if len(matching) != 1: raise ValueError('Breednet refresh removes a previously matched prototype')
                    if norm(matching[0]['horse']['name']) != norm(old['horse']['name']):
                        raise ValueError('Breednet refresh changes a previously matched prototype name')
                    if old.get('weight') is not None and matching[0].get('weight') is not None and old['weight'] != matching[0]['weight']:
                        raise ValueError('Breednet refresh changes a previously matched prototype weight')
                    for field, value in old.items():
                        if matching[0].get(field) in (None, '', {}, []) and value not in (None, '', {}, []): matching[0][field] = value
                    matching[0]['prototype_id'] = old['prototype_id']; matching[0]['horse']['url'] = old['horse']['url']
                data['supplemental_races'][race['id']] = race
                for record in data.get('careers', {}).get(key, {}).get('records', []):
                    if record['date'] == expected['date'] and str(record['place']) == str(expected['place']): record['race_id'] = race['id']
                failures.pop(failure_key, None)
            except (OSError, ValueError) as error: failures[failure_key] = str(error)[:160]
    print('Breednet complete result tables', sum(r.get('source_label') == 'Breednet · 历史全场名单' for r in data.get('supplemental_races', {}).values()), flush=True)


def collect_annual_orders(data, originals, overrides):
    from pipelines.synchronization.sync_racing_netkeiba import source_plan
    identities = overrides.get('source_identities', {})
    index_url = identities.get('annual_order_index')
    if not index_url: return
    failures = data.setdefault('failures', {})
    try:
        index = BeautifulSoup(fetch(index_url), 'lxml')
        seasons = {}
        for anchor in index.select('a[href]'):
            url = urljoin(index_url, anchor['href'])
            match = re.fullmatch(r'/GR(\d{4})\.HTM', urlsplit(url).path)
            if match and urlsplit(url).hostname == 'www.phalarisproject.com': seasons[int(match[1])] = url.replace('http://', 'https://', 1)
        own_year = re.search(r'/GR(\d{4})\.HTM$', index_url)
        if own_year: seasons[int(own_year[1])] = index_url
        if not seasons: raise ValueError('Annual result season index is missing')
        failures.pop(index_url, None)
    except (OSError, ValueError) as error:
        failures[index_url] = str(error)[:160]; return
    pending, _ = source_plan(originals, read_json(ROOT/'data/sources/racing/source-records.json',{}), data,
                            read_json(ROOT/'data/sources/racing/regional-sources.json',{}), overrides, require_netkeiba=False)
    aliases = {norm(race_name(name)): value for name, value in identities.get('english_race_names', {}).items()}
    requests = {}
    for key, item in pending.items():
        for row in item['missing']:
            english = row.get('en') or aliases.get(norm(race_name(row.get('name', ''))))
            if english and int(row['date'][:4]) in seasons:
                requests.setdefault((int(row['date'][:4]), english_race_key(english)), []).append((key, {**row, 'english_name': english}))
    for race in data.get('supplemental_races', {}).values():
        if race.get('source_label') != 'Phalaris Project · 历史全场名单': continue
        for row in race['entrants']:
            key = row.get('prototype_id')
            if key not in originals: continue
            records = [entry for entry in data.get('careers', {}).get(key, {}).get('records', [])
                       if entry['date'] == race['date'] and str(entry['place']) == str(row['place'])
                       and race_name(entry['name']) == race_name(race['name'])]
            expected = {**race, **(records[0] if len(records) == 1 else {}),
                        **{field: row.get(field) for field in ['place','weight','time','popularity','jockey']},
                        'track': race['course'], 'english_name': race['en'], 'source_url': row.get('career_source') or race['additional_sources'][0]['url']}
            requests.setdefault((int(race['date'][:4]), english_race_key(race['en'])), []).append((key, expected))
    for year in sorted({year for year, title in requests}):
        source = seasons.get(year)
        if not source: continue
        try:
            orders = annual_finishing_orders(fetch(source), source)
            failures.pop(source, None)
        except (OSError, ValueError) as error:
            failures[source] = str(error)[:160]; continue
        for (season, title), entries in requests.items():
            if season != year: continue
            matches = [order for order in orders if english_race_key(order['name']) == title]
            for key, expected in entries:
                failure_key = source+' :: '+expected['name']+' :: '+key
                try:
                    if len(matches) != 1: raise ValueError('Annual race edition is missing or ambiguous')
                    career_source = expected['source_url']
                    update = overrides.get('horses', {}).get(key, {}).get('career_updates', {}).get(expected['date'], {})
                    if update:
                        expected = {**expected, **{field: value for field, value in update.items() if field != 'source'},
                                    'source_url': update['source']}
                    race = annual_order_result(matches[0], expected, originals[key])
                    if update: race['additional_sources'][0]['label'] = update.get('source_label') or '赛历订正资料'
                    if career_source != expected['source_url']:
                        race['additional_sources'].append({'label': '生涯赛历', 'url': career_source})
                    previous = data.setdefault('supplemental_races', {}).get(race['id'], {})
                    if previous.get('date') and previous['date'] != race['date']:
                        raise ValueError('Annual edition matches conflicting career dates')
                    protected = {old['source_horse_id'] for old in previous.get('entrants', []) if old.get('prototype_id')}
                    if not protected.issubset({row['source_horse_id'] for row in race['entrants']}):
                        raise ValueError('Annual source removes another verified prototype')
                    for row in race['entrants']:
                        old = next((old for old in previous.get('entrants', []) if old['source_horse_id'] == row['source_horse_id']), None)
                        if old and old.get('prototype_id') and old['place'] != row['place']:
                            raise ValueError('Annual source changes another verified prototype placing')
                        if old and old.get('prototype_id') and not row.get('prototype_id') and old['place'] == row['place']: row.update(old)
                    race['additional_sources'] = list({entry['url']: entry for entry in [*previous.get('additional_sources', []), *race['additional_sources']]}.values())
                    data['supplemental_races'][race['id']] = race
                    for record in data.get('careers', {}).get(key, {}).get('records', []):
                        if record['date'] == expected['date'] and str(record['place']) == str(expected['place']): record['race_id'] = race['id']
                    failures.pop(failure_key, None)
                except (OSError, ValueError) as error: failures[failure_key] = str(error)[:160]
    print('Annual complete result tables', sum(race.get('source_label') == 'Phalaris Project · 历史全场名单' for race in data.get('supplemental_races', {}).values()), flush=True)


def irish_parent_names(key, horse, data, corpus, pedigree):
    from pipelines.synchronization.sync_racing_france_galop import parent_names
    from pipelines.racing_pipeline.netkeiba import horse_key
    def english(value):
        value = re.sub(r'\s*[（(][A-Z]{2,3}[）)]\s*$', '', value or '')
        if value.strip().casefold() in ['unknown', 'unnamed', 'none', '不明', '不詳', '未詳']: return ''
        match = re.search(r"[A-Za-z][A-Za-z\s'.-]*$", value)
        return match[0].strip() if match else ''
    nodes = pedigree.get('nodes', [])
    linked_pedigree = {'nodes': nodes if any(node.get('id') == key for node in nodes) else []}
    names = parent_names(key, horse, data, linked_pedigree)
    if len(names) == 2 and all(english(name) for name in names):
        return [english(name) for name in names]
    own = corpus.get('horses', {}).get(key, {})
    if horse_identity(horse.get('jbis', '')) and horse_identity(own.get('source_url', '')) == horse_identity(horse['jbis']):
        lineage = own.get('pedigree', [])
        parents = [lineage[0], lineage[3]] if len(lineage) >= 4 else []
    else:
        parents = corpus.get('netkeiba_entrants', {}).get(horse_key(horse.get('netkeiba', '')), {}).get('parents', [])
        parents = sorted(parents, key=lambda row: row.get('role') != '父')
    if not parents:
        fields = corpus.get('jra_horses', {}).get(key, {}).get('profile', {})
        if fields.get('父') and fields.get('母'): parents = [{'name': fields[field]} for field in ['父', '母']]
    if len(parents) != 2: return []
    def registered(url):
        host = urlsplit(url).hostname or ''
        registry = 'jbis' if host in ['www.jbis.or.jp', 'www.jbis.jp'] else 'netkeiba' if host in ['db.netkeiba.com', 'db.sp.netkeiba.com', 'en.netkeiba.com'] else host
        identity = horse_key(url) if registry == 'netkeiba' else horse_identity(url) if registry == 'jbis' else ''
        return (registry, identity) if identity else ('', url)
    sources = [*corpus.get('horses', {}).values(), *corpus.get('netkeiba_entrants', {}).values(),
               *data.get('entrant_profiles', {}).values(), *pedigree.get('nodes', [])]
    resolved = []
    for parent in parents:
        direct = english(parent.get('name', ''))
        if direct:
            resolved.append(direct); continue
        source = parent.get('source_url') or parent.get('url', '')
        candidates = {english(entry.get('en') or entry.get('name', '')) for entry in sources
                      if source and any(registered(source) == registered(entry.get(field, ''))
                                        for field in ['source_url', 'profile_url', 'metadata_source_url'])}
        candidates.discard('')
        if len(candidates) != 1: return []
        resolved.append(candidates.pop())
    return resolved


def collect_irish_results(data, originals, overrides):
    from pipelines.synchronization.sync_racing_netkeiba import source_plan
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {})
    course_rows = {key: {**row, **overrides.get('courses', {}).get(key, {})} for key, row in catalog.get('courses', {}).items()}
    course_rows.update({key: row for key, row in overrides.get('courses', {}).items() if key not in course_rows})
    courses = {}; countries = {}
    for key, row in course_rows.items():
        for name in [key, row.get('ja', ''), row.get('en', ''), row.get('zh', ''), *row.get('aliases', [])]:
            if not name: continue
            courses[norm(name)] = re.sub(r'\s+Racecourse$', '', row.get('en', ''))
            countries[norm(name)] = row.get('country', '')
    seeds = {**data.get('irishracing_profiles', {}), **overrides.get('source_identities', {}).get('irishracing', {})}
    failures = data.setdefault('failures', {})
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    regional = read_json(ROOT/'data/sources/racing/regional-sources.json', {})
    pedigree = read_json(ROOT/'data/sources/horses/pedigree-source.json', {})
    pending, _ = source_plan(originals, corpus, data, regional, overrides, require_netkeiba=False)
    careers = {}
    for key in set(pending) | set(seeds):
        if key not in originals or not originals[key].get('cids'): continue
        previous = data.get('careers', {}).get(key, {})
        calendar = dict(pending.get(key, {}).get('calendar', {}))
        if not calendar:
            for rows in [previous.get('records', []), corpus.get('netkeiba_records', {}).get(key, []),
                         corpus.get('records', {}).get(key, []), regional.get('records', {}).get(key, []),
                         corpus.get('jra_horses', {}).get(key, {}).get('records', [])]:
                for row in rows:
                    row = corrected_career_record(row, previous.get('source_url'), overrides.get('horses', {}).get(key, {}).get('career_updates', {}))
                    if row.get('date'): calendar[row['date']] = {**calendar.get(row['date'], {}), **row}
        parents = irish_parent_names(key, originals[key], data, corpus, pedigree)
        if len(parents) == 2:
            careers[key] = {**previous, 'records': list(calendar.values()), 'parents': [{'name': name} for name in parents]}
    overseas_markers = {'英', '英国', '英國', '愛', '愛国', 'アイルランド', '仏', '仏国', '仏國', '仏蘭西', '米', '米国', '独', '独国', '伊', '伊国', '豪', '豪州', '新', '新国', '海外',
                        'GB', 'IRE', 'FR', 'USA', 'GER', 'ITY', 'AUS', 'NZ'}
    def overseas(row):
        country = row.get('country') or countries.get(norm(row.get('course_id', ''))) or countries.get(norm(row.get('track', '')))
        if country: return country not in ['日本', 'Japan', 'JPN', 'JP']
        return row.get('track') in overseas_markers
    for key, item in pending.items():
        if key in seeds or not any(overseas(row) for row in item['missing']): continue
        horse, career = originals[key], careers.get(key)
        if not horse.get('en') or not career: continue
        search = 'https://www.irishracing.com/searchwrd?' + urlencode({'prw':'all','prs':horse['en']})
        try:
            candidates = irish_search_profiles(json.loads(fetch(search, html_required=False)), search, horse)
            accepted = []
            for candidate in candidates:
                try: irish_horse_links(fetch(candidate), candidate, horse, career)
                except ValueError: continue
                accepted.append(candidate)
            if len(accepted) == 1: seeds[key] = accepted[0]
            failures.pop(search, None)
        except (OSError, ValueError) as error: failures[search] = str(error)[:160]
    for key, source in seeds.items():
        try:
            horse, career = originals[key], careers[key]
            links = irish_horse_links(fetch(source), source, horse, career)
            data.setdefault('irishracing_profiles', {})[key] = source
            failures.pop(source, None)
        except (KeyError, OSError, ValueError) as error:
            failures[source] = str(error)[:160]; continue
        for url in links:
            try:
                day, _, _ = irish_result_reference(url)
                records = [row for row in career['records'] if row['date'] == day]
                if len(records) != 1: continue
                record = records[0]
                previous = data.get('supplemental_races', {}).get(record.get('race_id'), {})
                missing = {(row['date'], str(row.get('place'))) for row in pending.get(key, {}).get('missing', [])}
                if (day, str(record.get('place'))) not in missing and previous.get('source_label') != 'irishracing · 历史全场名单': continue
                parents = [row['name'] for row in career['parents']]
                course = record.get('course_english') or courses.get(norm(record.get('course_id', ''))) or courses.get(norm(record.get('track', '')), '')
                if not course and re.fullmatch(r"[A-Za-z][A-Za-z\s'.-]*", record.get('track', '')) and record['track'] not in overseas_markers:
                    course = re.sub(r'\s+Racecourse$', '', record['track'])
                if not course: continue
                expected = {**record, 'grade': unicodedata.normalize('NFKC', record.get('grade', '')),
                            'course_english': course, 'parents': parents}
                race = irish_full_result(fetch(url), url, expected, horse)
                data.setdefault('supplemental_races', {})[race['id']] = race
                record['race_id'] = race['id']; failures.pop(url, None)
                for original_record in data.get('careers', {}).get(key, {}).get('records', []):
                    if original_record.get('date') == record['date'] and str(original_record.get('place')) == str(record['place']):
                        original_record['race_id'] = race['id']
            except (OSError, ValueError) as error: failures[url] = str(error)[:160]
    print('Irish complete result tables', sum(row.get('source_label') == 'irishracing · 历史全场名单' for row in data.get('supplemental_races', {}).values()), flush=True)


def collect_ranked_posts(data, originals, overrides):
    from pipelines.racing_pipeline.public_archive import ranked_post_order, newspaper_report_result
    definitions = overrides.get('source_identities', {}).get('ranked_result_posts', [])
    for definition in definitions:
        source = definition['url']; key = definition['prototype_id']
        try:
            career = data.get('careers', {}).get(key, {})
            records = [row for row in career.get('records', []) if row['date'] == definition['date']]
            if key not in originals or len(records) != 1:
                raise ValueError('Ranked post lacks a unique verified career start')
            expected = corrected_career_record(records[0], career.get('source_url'),
                                               overrides.get('horses', {}).get(key, {}).get('career_updates', {}))
            expected = {**expected, 'english_name': definition['english_name']}
            if definition.get('format') == 'newspaper_report':
                expected['course_english'] = definition['course_english']
                race = newspaper_report_result(fetch(source), source, definition['title'], expected, originals[key])
            else:
                order = ranked_post_order(fetch(source), source, definition['title'], expected['date'], definition['english_name'])
                race = annual_order_result(order, expected, originals[key])
            previous = data.setdefault('supplemental_races', {}).get(race['id'], {})
            for old in previous.get('entrants', []):
                if not (old.get('prototype_id') or old.get('profile_source')): continue
                matches = [row for row in race['entrants'] if norm(row['horse']['name']) == norm(old['horse']['name'])
                           and row['place'] == old['place']]
                if len(matches) != 1:
                    if old.get('prototype_id'): raise ValueError('Ranked post changes a previously matched prototype')
                    continue
                if old.get('prototype_id'):
                    matches[0]['prototype_id'] = old['prototype_id']; matches[0]['horse']['url'] = old['horse']['url']
                if old.get('profile_source'): matches[0].setdefault('profile_source', old['profile_source'])
            race['additional_sources'].extend(definition.get('sources', []))
            race['additional_sources'] = list({entry['url']:entry for entry in [*previous.get('additional_sources', []), *race['additional_sources']]}.values())
            data.setdefault('supplemental_races', {})[race['id']] = race
            records[0]['race_id'] = race['id']
            data.setdefault('failures', {}).pop(source, None)
        except (OSError, ValueError) as error: data.setdefault('failures', {})[source] = str(error)[:160]
    print('Dated archive finishing lists', sum(race.get('id', '').startswith(('post-', 'report-')) for race in data.get('supplemental_races', {}).values()), flush=True)


def collect_english_tables(data, originals):
    overrides = read_json(ROOT/'data/sources/racing/overrides.json',{})
    definitions = overrides.get('source_identities',{}).get('english_result_tables',[])
    for definition in definitions:
        source = definition['url']; key = definition['prototype_id']
        try:
            rows = [row for row in data.get('careers',{}).get(key,{}).get('records',[]) if row['date'] == definition['date']]
            if key not in originals or len(rows) != 1: raise ValueError('Verified career edition is missing or ambiguous')
            race = english_result_table(fetch(source), source, {**rows[0], 'english_name': definition['english_name']}, originals[key])
            previous = data.get('supplemental_races', {}).get(race['id'], {})
            for old in previous.get('entrants', []):
                if not (old.get('prototype_id') or old.get('profile_source')): continue
                matches = [row for row in race['entrants'] if norm(row['horse']['name']) == norm(old['horse']['name'])
                           and row['place'] == old['place']]
                if len(matches) != 1: raise ValueError('English result refresh changes an accepted entrant identity')
                matched = matches[0]
                if old.get('weight') is not None and matched.get('weight') is not None and old['weight'] != matched['weight']:
                    raise ValueError('English result refresh changes an accepted carried weight')
                for field, value in old.items():
                    if matched.get(field) in (None, '', {}, []) and value not in (None, '', {}, []): matched[field] = value
                if old.get('prototype_id'):
                    matched['prototype_id'] = old['prototype_id']; matched['horse']['url'] = old['horse']['url']
            race['additional_sources'] = list({entry['url']:entry for entry in [*previous.get('additional_sources', []), *race['additional_sources']]}.values())
            data.setdefault('supplemental_races',{})[race['id']] = race
            rows[0]['race_id'] = race['id']
            data.setdefault('failures',{}).pop(source,None)
        except (OSError, ValueError) as error: data.setdefault('failures',{})[source] = str(error)[:160]
    print('English complete result tables',sum(race.get('source_label') == '维基百科 · 历史全场名单' for race in data.get('supplemental_races',{}).values()),flush=True)


def collect_tables(data, originals):
    overrides = read_json(ROOT/'data/sources/racing/overrides.json',{})
    collect_english_tables(data, originals)
    collect_annual_orders(data, originals, overrides)
    collect_breednet(data, originals, overrides)
    collect_irish_results(data, originals, overrides)
    collect_ranked_posts(data, originals, overrides)
    collect_emirates(data, originals)
    collect_hkjc_local(data)
    requests = {}
    for race in data.get('supplemental_races',{}).values():
        for row in race['entrants']:
            url = row.get('horse',{}).get('url','')
            host = urlsplit(url).hostname
            if row.get('prototype_id') or not (host == 'en.wikipedia.org' and urlsplit(url).path.startswith('/wiki/')
                                              or host == 'www.phalarisproject.com' and urlsplit(url).fragment): continue
            item = requests.setdefault(url, {'names': set(), 'year': int(race['date'][:4])})
            item['names'].add(row['horse']['name']); item['year'] = min(item['year'], int(race['date'][:4]))
    profiles = data.setdefault('entrant_profiles', {})
    archive_index = None
    for url, item in requests.items():
        try:
            if urlsplit(url).hostname == 'en.wikipedia.org':
                profiles[url] = english_horse_profile(fetch(url), url, item['names'], item['year'])
            else:
                entry = annual_horse_profile(fetch(url.split('#')[0]), url, item['names'], item['year'])
                if archive_index is None:
                    archive_index = {}
                    for path, name, year in re.findall(r'\["([^"]+)","([^"]+)","(\d{4})"', fetch(urljoin(BASE, 'intl_index.txt'), html_required=False)):
                        archive_index.setdefault((norm(name), int(year)), set()).add(urljoin(BASE, path))
                candidates = archive_index.get((norm(entry['en']), entry['born']), set())
                if len(candidates) == 1:
                    secondary = next(iter(candidates))
                    try:
                        raw = profile(fetch(secondary), secondary)
                        spellings = {norm(value) for value in re.findall(r"[A-Za-z][A-Za-z\s'.-]*", raw['name'])}
                        if norm(entry['en']) not in spellings or raw['birthday'][:4] != str(entry['born']) or len(raw['parents']) != 2:
                            raise ValueError('Linked archive profile conflicts with the dated annual identity')
                        calendar_date.fromisoformat(raw['birthday'])
                        entry['profile'] = {field: value for field, value in {'生年月日': raw['birthday'], '性別': raw['profile'].get('性別'),
                                            '毛色': raw['profile'].get('毛色'), '産地': raw['profile'].get('生産地')}.items() if value}
                        entry['parents'] = [parent['name'] for parent in raw['parents']]
                        entry['additional_sources'] = [secondary]
                        data.setdefault('failures', {}).pop(secondary, None)
                    except (OSError, ValueError) as error: data.setdefault('failures', {})[secondary] = str(error)[:160]
                if profiles.get(url, {}).get('additional_sources') and not entry.get('additional_sources'):
                    entry = {**profiles[url], **{key: value for key, value in entry.items() if key not in ['profile', 'parents']}}
                profiles[url] = entry
            data.setdefault('failures',{}).pop(url,None)
        except (OSError, ValueError) as error: data.setdefault('failures',{})[url] = str(error)[:160]
    print('Overseas entrant profiles', len(profiles), flush=True)
    collect_archive_entrant_profiles(data)


def collect_emirates(data, originals, limit=12):
    from pipelines.racing_pipeline.emirates import COURSES, meeting, full_result, enrich_result
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    known = {**corpus.get('netkeiba_races', {}), **data.get('supplemental_races', {}),
             **data.get('races', {}), **corpus.get('races', {})}
    requests = {}
    for key, horse in originals.items():
        if not horse.get('cids') or not horse.get('en'):
            continue
        records = {}
        for rows in [corpus.get('records', {}).get(key, []), corpus.get('netkeiba_records', {}).get(key, []),
                     data.get('careers', {}).get(key, {}).get('records', [])]:
            for row in rows:
                course = row.get('track', '').removeprefix('UAE・')
                if course in COURSES and row.get('date'):
                    records[row['date']] = (row, course)
        for day, (record, course) in records.items():
            candidates = [race for race in known.values() if race['date'] == day and race.get('distance') == record.get('distance')
                          and any(row.get('prototype_id') == key and str(row['place']) == str(record['place']) for row in race['entrants'])]
            current = known.get(record.get('race_id'))
            if not current and len(candidates) == 1:
                current = candidates[0]
            request_id = current['id'] if current else 'pending-'+key+'-'+day
            requests.setdefault(request_id, (key, record, course, current))
    accepted = data.setdefault('era_races', {})
    failures = data.setdefault('failures', {})
    pending = [(race_id, item) for race_id, item in requests.items() if race_id not in accepted]
    pending.sort(key=lambda entry: ('https://emiratesracing.com/racecard/'+entry[1][1]['date']+'/all/results :: '+entry[1][0]) in failures)
    for race_id, (key, expected, course, current) in pending[:limit]:
        source = 'https://emiratesracing.com/racecard/'+expected['date']+'/all/results'
        failure_key = source+' :: '+key
        try:
            fragment, links = meeting(fetch(source), source, expected['date'], course)
            result_expected = expected
            if current:
                matches = [row for row in current['entrants'] if row.get('prototype_id') == key]
                if len(matches) == 1 and matches[0].get('number') is not None:
                    result_expected = {**expected, 'number': matches[0]['number']}
            result = full_result(fetch(fragment, html_required=False), links, result_expected, originals[key])
            if current:
                enrich_result(current, result)
                accepted[race_id] = result
            else:
                data.setdefault('supplemental_races', {})[result['id']] = result
                accepted[result['id']] = result
            failures.pop(failure_key, None)
        except (OSError, ValueError) as error:
            failures[failure_key] = str(error)[:160]
    print('ERA complete result supplements', len(accepted), 'pending', len(requests)-len(accepted), flush=True)


def collect_hkjc_local(data, limit=12):
    from pipelines.racing_pipeline.hkjc import RACE_ARCHIVE, meeting_race_url, local_result, local_horse_profile, replay_asset_urls

    stored = data.setdefault('hkjc_local_races', {})
    profiles = data.setdefault('hkjc_local_profiles', {})
    failures = data.setdefault('failures', {})
    races = {key: race for key, race in data.get('supplemental_races', {}).items()
             if key.startswith('archive-') and race.get('course') in ['香港・沙田', 'シャティン']
             and race.get('surface') == '芝' and race.get('field') and race.get('distance')}
    pending = sorted(set(races) - stored.keys(), key=lambda key: ('HKJC :: '+key in failures, key))
    for key in pending[:limit]:
        race = races[key]
        meeting_url = RACE_ARCHIVE+'resultsall?'+urlencode({'racedate': race['date'].replace('-', '/')})
        try:
            source = meeting_race_url(fetch(meeting_url), race)
            stored[key] = local_result(fetch(source), source, race)
            failures.pop('HKJC :: '+key, None)
        except (OSError, ValueError) as error:
            failures['HKJC :: '+key] = str(error)[:160]
    def read_replay(player_url):
        for url in replay_asset_urls(player_url):
            try:
                with urlopen(Request(url, method='HEAD'), timeout=12) as response:
                    if response.headers.get_content_type() == 'video/mp4':
                        return url
            except OSError:
                continue
        return ''

    pending_replays = [(key, race['replay_url']) for key, race in stored.items()
                       if race.get('replay_url') and not race.get('replay_asset')][:limit]
    with ThreadPoolExecutor(max_workers=4) as executor:
        for (key, _), url in zip(pending_replays, executor.map(read_replay, (url for _, url in pending_replays))):
            if url:
                stored[key]['replay_asset'] = url

    requests = {}
    for key, result in stored.items():
        for row in races.get(key, {}).get('entrants', []):
            url = result['rows'].get(row.get('source_horse_id'), {}).get('profile_url')
            if url and url not in profiles and not row.get('prototype_id') and not (row.get('sire') and row.get('dam')):
                requests.setdefault(url, row['horse']['name'])
    def read_profile(url, name):
        facts, parents = local_horse_profile(fetch(url), url, name)
        if not parents:
            raise ValueError('HKJC horse has no published pedigree')
        return {'facts': facts, **parents}
    selected = sorted(requests, key=lambda url: (url in failures, url))[:limit*12]
    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(read_profile, url, requests[url]): url for url in selected}
        for future in as_completed(futures):
            url = futures[future]
            try:
                profiles[url] = future.result()
                failures.pop(url, None)
            except (OSError, ValueError) as error:
                failures[url] = str(error)[:160]
    print('HKJC result supplements', len(stored), 'official horse profiles', len(profiles), flush=True)


def collect(tables_only=False, emirates_only=False, limit=12, reports_only=False, hkjc_only=False):
    data=read_json(DESTINATION,{'races':{},'failures':{}})
    originals=read_window(ROOT/'data/sources/horses/horses-details.js')
    if reports_only:
        collect_ranked_posts(data, originals, read_json(ROOT/'data/sources/racing/overrides.json', {}))
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n');return
    if emirates_only:
        collect_emirates(data, originals, limit)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n');return
    if hkjc_only:
        collect_hkjc_local(data, limit)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n');return
    if tables_only:
        collect_tables(data, originals)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n');return
    corpus=read_json(ROOT/'data/sources/racing/source-records.json',{})
    overrides=read_json(ROOT/'data/sources/racing/overrides.json',{})
    established=overrides.get('source_identities',{}).get('public_archive',{})
    regional=read_json(ROOT/'data/sources/racing/regional-sources.json',{})
    primary={**data.get('races',{}),**corpus.get('races',{}),**corpus.get('jra_races',{}),**regional.get('races',{})}
    by_jbis={horse_identity(horse.get('jbis','')):key for key,horse in originals.items() if horse.get('cids') and horse_identity(horse.get('jbis',''))}
    by_registered={match[1]:key for key,horse in originals.items() if horse.get('cids') and (match:=re.search(r'/horse/(\d{10})/',horse.get('netkeiba','')))}
    by_nar={lineage:entry['prototype_id'] for lineage,entry in regional.get('identities',{}).items()}
    performances={}
    for race_id,race in primary.items():
        for row in race['entrants']:
            proto=row.get('prototype_id') or by_jbis.get(horse_identity(row['horse']['url'])) or by_registered.get(row.get('registered_id')) or by_nar.get(row.get('nar_id'))
            if proto:performances[(proto,race['date'],str(row['place']))]=race_id
    covered=set()
    for key,rows in corpus.get('records',{}).items():
        covered.update((key,row['date'].replace('.','-')) for row in rows if row.get('race_id') in primary)
    for key,item in corpus.get('jra_horses',{}).items():
        covered.update((key,row['date']) for row in item['records'] if row.get('race_id') in primary)
    for key,rows in regional.get('records',{}).items():
        covered.update((key,row['date']) for row in rows if row.get('race_id') in primary)
    for race in primary.values():
        covered.update((row['prototype_id'],race['date']) for row in race['entrants'] if row.get('prototype_id'))
    data.setdefault('careers',{});data.setdefault('supplemental_races',{})
    links={}
    for index in ['jpn_index.txt','intl_index.txt']:
        raw=fetch(urljoin(BASE,index),html_required=False)
        for path,name,year in re.findall(r'\["([^"]+)","([^"]+)","(\d{4})"',raw):
            links[(norm(name),int(year))]=urljoin(BASE,path)
    pending={key:links.get((norm(horse['ja']),horse.get('born'))) or links.get((norm(horse.get('en')),horse.get('born')))
        for key,horse in originals.items() if horse.get('cids')}
    pending={key:url for key,url in pending.items() if url}
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(lambda url:profile(fetch(url),url),url):(key,url) for key,url in pending.items()}
        for future in as_completed(tasks):
            key,url=tasks[future]
            try:
                item=future.result();horse=originals[key]
                raw_date=horse.get('birthdate','')
                date=re.search(r'(\d{4})[年.-]\s*(\d+)[月.-]\s*(\d+)',raw_date)
                if not date:
                    raw_date=corpus.get('horses',{}).get(key,{}).get('profile',{}).get('生年月日','')
                    date=re.search(r'(\d{4})[年.-]\s*(\d+)[月.-]\s*(\d+)',raw_date)
                birthday=f'{int(date[1])}-{int(date[2]):02}-{int(date[3]):02}' if date else ''
                display=re.sub(r'\([^)]*\)','',unicodedata.normalize('NFKC',item['name'])).replace('*','').strip()
                spellings={norm(display)}
                spellings.update(norm(value) for value in re.findall(r'[A-Za-z][A-Za-z\s\x27.-]*|[\u3040-\u30ff\u3400-\u9fff々]+',display))
                known_parents=corpus.get('horses',{}).get(key,{}).get('pedigree',[])
                same_parents=len(known_parents)>=6 and len(item.get('parents',[]))==2 and all(norm(item['parents'][i]['name'])==norm(known_parents[j]['name']) for i,j in [(0,0),(1,3)])
                accepted=established.get(key,{})
                if accepted.get('url')==url and accepted.get('born')==horse.get('born') and len(item.get('parents',[]))==2:
                    same_parents=same_parents or all(norm(item['parents'][i]['name'])==norm(accepted['parents'][i]) for i in range(2))
                dated=item['birthday']==birthday and bool(birthday)
                matched_parents=same_parents and item['birthday'][:4]==str(horse.get('born'))
                if not spellings.intersection({norm(horse['ja']),norm(horse.get('en'))}) or not (dated or matched_parents):
                    raise ValueError('Horse name or full birth date does not match the established identity')
                if matched_parents and birthday and item['birthday']!=birthday:
                    data.setdefault('profile_conflicts',{})[key]={'field':'birthdate','primary_value':birthday,'secondary_value':item['birthday'],
                        'primary_source':horse.get('jbis',''),'secondary_source':url,'identity_basis':'same name, birth year and both parents'}
                data['careers'][key]=item;data['failures'].pop(url,None)
            except Exception as error:data['failures'][url]=str(error)[:160]
    verified={item['source_url']:key for key,item in data['careers'].items()}
    existing={race['source_url']:race for race in data['supplemental_races'].values()
              if urlsplit(race['source_url']).hostname == urlsplit(BASE).hostname}
    requests=set(existing) | {row['source_url'] for key,item in data['careers'].items() for row in item['records'] if (key,row['date']) not in covered and (key,row['date'],str(row['place'])) not in performances and row['source_url']!=item['source_url'] and row['source_url'] not in existing}
    requests={url for url in requests if urlsplit(url).hostname == urlsplit(BASE).hostname}
    fields={}
    for item in data['careers'].values():
        for row in item['records']:
            if row.get('field'):fields.setdefault(row['source_url'],set()).add(row['field'])
    def read_result(url):
        expected=fields.get(url,set())
        return result(fetch(url),url,next(iter(expected)) if len(expected)==1 else None)
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read_result,url):url for url in requests}
        for index,future in enumerate(as_completed(tasks),1):
            url=tasks[future]
            try:
                race=future.result()
                if race.get('stated_field') and race['stated_field']!=race['field']:
                    race['field_source']=next(item['source_url'] for item in data['careers'].values() if any(row['source_url']==url for row in item['records']))
                for row in race['entrants']:
                    proto=verified.get(row['horse']['url'])
                    if not proto:continue
                    calendar=[corrected_career_record(entry,data['careers'][proto]['source_url'],
                              overrides.get('horses',{}).get(proto,{}).get('career_updates',{}))
                              for entry in data['careers'][proto]['records']]
                    matched=next((entry for entry in calendar if entry.get('record_source',entry['source_url'])==url and str(entry['place'])==str(row['place'])
                        and abs((calendar_date.fromisoformat(entry['date'])-calendar_date.fromisoformat(race['date'])).days)<=1),None)
                    if matched:
                        if matched['date']!=race['date']:
                            matched.update(reported_date=matched['date'],record_source=matched['source_url'],date=race['date'],date_source=url)
                        if matched['source_url']!=url:
                            reference={'label':matched.get('source_label') or '赛历订正资料','url':matched['source_url']}
                            if reference not in race.setdefault('additional_sources',[]):race['additional_sources'].append(reference)
                        row['prototype_id']=proto
                        row['horse']['url']=originals[proto].get('jbis','')
                        registered=re.search(r'/horse/(\d{10})/',originals[proto].get('netkeiba',''))
                        if registered:row['registered_id']=registered[1]
                if any(row.get('prototype_id') for row in race['entrants']):
                    data['supplemental_races'][race['id']]=race;existing[url]=race
                data['failures'].pop(url,None)
            except Exception as error:data['failures'][url]=str(error)[:160]
            if index%20==0:
                write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
                print('public archive',index,'/',len(tasks),'careers',len(data['careers']),'full results',len(data['supplemental_races']),flush=True)
    for key,item in data['careers'].items():
        for row in item['records']:
            race=existing.get(row['source_url'])
            row['race_id']=performances.get((key,row['date'],str(row['place']))) or (race['id'] if race else '')
    collect_tables(data, originals)
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print('Public archive careers',len(data['careers']),'full results',len(data['supplemental_races']),flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--tables-only',action='store_true')
    parser.add_argument('--emirates-only', action='store_true')
    parser.add_argument('--reports-only', action='store_true')
    parser.add_argument('--hkjc-only', action='store_true')
    parser.add_argument('--limit', type=int, default=12)
    args = parser.parse_args()
    collect(args.tables_only, args.emirates_only, args.limit, args.reports_only, args.hkjc_only)
