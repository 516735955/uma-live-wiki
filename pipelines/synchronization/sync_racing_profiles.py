#!/usr/bin/env python3
"""Collect official hall, course and person profile material for the racing pages."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import argparse
import re
import subprocess
import unicodedata
from urllib.parse import urljoin
from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import ROOT, read_json, read_window, write_text
from pipelines.racing_pipeline.transport import fetch
from pipelines.racing_pipeline.sources import text,person_name

DESTINATION=ROOT/'data/sources/racing/official-profiles.json'

def norm(value):
    return re.sub(r'[\s　]','',unicodedata.normalize('NFKC',str(value or ''))).casefold()


def source_access_blocked(error):
    return bool(re.search(r'(?:HTTP(?:Error| error)?[\s:]+|returned error:\s*)(?:401|403|429)\b|Too Many Requests|horse update time budget exhausted', str(error), re.I))


def collect_nar_terms(data):
    from urllib.parse import urlsplit
    from pipelines.racing_pipeline.race_terms import nar_history, nar_introduction_link
    home = 'https://www.keiba.go.jp/dirtgraderace/'
    accepted = data.setdefault('nar_race_terms', {})
    failures = data.setdefault('nar_race_term_failures', {})
    try:
        page = BeautifulSoup(fetch(home), 'lxml')
        indexes = {urljoin(home, a['href']) for a in page.select('a[href]')
                   if re.fullmatch(r'/dirtgraderace/\d{4}/racelist/index\.html', urlsplit(urljoin(home, a['href'])).path)}
        if not indexes: raise ValueError('NAR annual race directory is missing')
        requests = set()
        for index in sorted(indexes):
            directory = BeautifulSoup(fetch(index), 'lxml')
            requests.update(urljoin(index, a['href']) for a in directory.select('a[href]')
                            if re.fullmatch(r'/dirtgraderace/\d{4}/\d{4}_[A-Za-z0-9_-]+/(?:racecard|introduction)\.html', urlsplit(urljoin(index, a['href'])).path))
        if not requests: raise ValueError('NAR annual race links are missing')
        curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
        requests.update(source['url'] for event in curated.values() for source in event.get('sources', [])
                        if re.fullmatch(r'https://www\.keiba\.go\.jp/(?:dirtgraderace/\d{4}/\d{4}_[A-Za-z0-9_-]+|raceseries/race/(?:ds|3yo|future)\d{4}/\d{4})/introduction\.html', source.get('url', '')))
        failures.pop(home, None)
    except (OSError, ValueError) as error:
        failures[home] = str(error)[:150]; return
    for entry in sorted(requests):
        try:
            html = fetch(entry)
            source = entry
            if not entry.endswith('/introduction.html'):
                source = nar_introduction_link(html, entry, lambda url: fetch(url, html_required=False))
                html = fetch(source)
            accepted[source] = nar_history(html, source)
            failures.pop(entry, None)
        except (OSError, ValueError) as error: failures[entry] = str(error)[:150]
    print('NAR official race histories', len(accepted), 'unresolved', len(failures), flush=True)


def collect_nar_editions(data):
    from pipelines.racing_pipeline.race_terms import nar_winning_editions
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {source['url']: source['race_name'] for event in curated.values() for source in event.get('sources', [])
                if source.get('nar_winners') and source.get('race_name')}
    accepted = data.setdefault('nar_race_editions', {})
    failures = data.setdefault('nar_race_edition_failures', {})
    for url, name in sorted(requests.items()):
        try:
            accepted[url] = nar_winning_editions(fetch(url), url, name)
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('NAR dated winning-edition archives', len(accepted), 'unresolved', len(failures), flush=True)


def collect_jbba_terms(data):
    from urllib.parse import urldefrag
    from pipelines.racing_pipeline.race_terms import jbba_kyushu_terms
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {source['url'] for event in curated.values() for source in event.get('sources', []) if source.get('kyushu_history')}
    accepted = data.setdefault('jbba_race_terms', {})
    failures = data.setdefault('jbba_race_term_failures', {})
    for url in sorted(requests):
        try:
            accepted[url] = jbba_kyushu_terms(fetch(urldefrag(url)[0], binary=True), url)
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('JBBA Kyushu race guides', len(accepted), 'unresolved', len(failures), flush=True)


def collect_local_operator_terms(data):
    from pipelines.racing_pipeline.race_terms import local_operator_history
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {source['url']: source['race_name'] for event in curated.values() for source in event.get('sources', [])
                if source.get('local_history') and source.get('race_name')}
    accepted = data.setdefault('local_race_terms', {})
    failures = data.setdefault('local_race_term_failures', {})
    for url, name in sorted(requests.items()):
        try:
            accepted[url] = local_operator_history(fetch(url), url, name)
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('Local operator race introductions', len(accepted), 'unresolved', len(failures), flush=True)


def collect_reference_terms(data):
    from pipelines.racing_pipeline.race_terms import netkeiba_race_introduction
    from urllib.parse import urlsplit
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {source['url']: source['race_name'] for event in curated.values() for source in event.get('sources', [])
                if source.get('race_name') and urlsplit(source.get('url', '')).hostname == 'dir.netkeiba.com'}
    accepted = data.setdefault('reference_race_terms', {})
    failures = data.setdefault('reference_race_term_failures', {})
    for url, name in sorted(requests.items()):
        try:
            accepted[url] = netkeiba_race_introduction(fetch(url), url, name)
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('Editorial race introductions', len(accepted), 'unresolved', len(failures), flush=True)


def collect_french_terms(data):
    from urllib.parse import urlsplit
    from pipelines.racing_pipeline.race_terms import france_galop_history
    from pipelines.synchronization.sync_racing_public_archive import public_pages
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    urls = {source['url'] for event in curated.values() for source in event.get('sources', [])
            if urlsplit(source.get('url', '')).hostname == 'www.france-galop.com'
            and re.match(r'/(?:fr|en)/content/', urlsplit(source['url']).path)}
    accepted = data.setdefault('france_galop_race_terms', {})
    failures = data.setdefault('france_galop_race_term_failures', {})
    pages = public_pages(sorted(urls))
    for source in sorted(urls):
        try:
            if source not in pages: raise ValueError('France Galop race history article could not be read')
            accepted[source] = france_galop_history(pages[source], source)
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('France Galop official race histories', len(accepted), 'unresolved', len(failures), flush=True)


def collect_wikipedia_race_terms(data):
    from urllib.parse import urlsplit, unquote
    from pipelines.racing_pipeline.transport import wikipedia_api as api_get
    from pipelines.racing_pipeline.race_terms import wikipedia_race_history
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {(urlsplit(source['url']).hostname.split('.')[0], unquote(urlsplit(source['url']).path.removeprefix('/wiki/')).replace('_', ' ')): source
                for event in curated.values() for source in event.get('sources', [])
                if urlsplit(source.get('url', '')).hostname in ['en.wikipedia.org', 'ja.wikipedia.org']
                and urlsplit(source['url']).path.startswith('/wiki/') and source.get('race_name')}
    accepted = data.setdefault('wikipedia_race_terms', {})
    failures = data.setdefault('wikipedia_race_term_failures', {})
    batches = []
    for language in ['en', 'ja']:
        titles = [title for lang,title in requests if lang==language]
        batches.extend((language,titles[start:start+40]) for start in range(0,len(titles),40))
    for language, selected in batches:
        try:
            pages = api_get(language, {'action':'query', 'format':'json', 'formatversion':'2',
                                  'prop':'revisions', 'rvprop':'ids|timestamp|content', 'rvslots':'main',
                                  'titles':'|'.join(selected)}).get('query', {}).get('pages', [])
        except (OSError, ValueError, RuntimeError) as error:
            for title in selected: failures[requests[(language,title)]['url']] = str(error)[:150]
            continue
        for page in pages:
            source = requests.get((language,page.get('title', '')))
            if not source: continue
            try:
                accepted[source['url']] = wikipedia_race_history(page, source['race_name'],
                                                                section=source.get('history_section', 'history'), language=language)
                failures.pop(source['url'], None)
            except ValueError as error: failures[source['url']] = str(error)[:150]
    print('Wikipedia race histories', len(accepted), 'unresolved', len(failures), flush=True)


def collect_british_terms(data):
    from urllib.parse import urlsplit
    from pipelines.racing_pipeline.race_terms import jockey_club_history
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {source['url']: source for event in curated.values() for source in event.get('sources', [])
                if urlsplit(source.get('url', '')).hostname == 'www.thejockeyclub.co.uk'
                and source.get('race_name') and source.get('history_heading')}
    accepted = data.setdefault('british_race_terms', {})
    failures = data.setdefault('british_race_term_failures', {})
    for url, source in sorted(requests.items()):
        try:
            accepted[url] = jockey_club_history(fetch(url), url, source['race_name'], source['history_heading'])
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('British official race histories', len(accepted), 'unresolved', len(failures), flush=True)


def collect_australian_terms(data):
    from urllib.parse import urlsplit, urldefrag
    from pipelines.racing_pipeline.race_terms import australian_history
    from pipelines.synchronization.sync_racing_public_archive import public_pages
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    hosts = ['www.vrc.com.au', 'www.australianturfclub.com.au', 'publishingservices.racingaustralia.horse']
    requests = {source['url']: source['race_name'] for event in curated.values() for source in event.get('sources', [])
                if source.get('race_name') and urlsplit(source.get('url', '')).hostname in hosts}
    accepted = data.setdefault('australian_race_terms', {})
    failures = data.setdefault('australian_race_term_failures', {})
    pages = public_pages([url for url in requests if not urlsplit(url).path.lower().endswith('.pdf')])
    documents = {}
    for source, name in sorted(requests.items()):
        try:
            if urlsplit(source).path.lower().endswith('.pdf'):
                document = urldefrag(source)[0]
                if document not in documents: documents[document] = fetch(document, binary=True)
                payload = documents[document]
            else:
                if source not in pages: raise ValueError('Official race history article could not be read')
                payload = pages[source]
            accepted[source] = australian_history(payload, source, name)
            failures.pop(source, None)
        except Exception as error: failures[source] = str(error)[:150]
    print('Australian official race histories', len(accepted), 'unresolved', len(failures), flush=True)


def collect_hkjc_terms(data):
    from urllib.parse import urlsplit, urldefrag
    from pipelines.racing_pipeline.race_terms import hkjc_history
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
    requests = {source['url']: source['race_name'] for event in curated.values() for source in event.get('sources', [])
                if source.get('race_name') and (urlsplit(source.get('url', '')).hostname or '').endswith('.hkjc.com')
                and urlsplit(source['url']).path.lower().endswith('.pdf')}
    accepted = data.setdefault('hkjc_race_terms', {})
    failures = data.setdefault('hkjc_race_term_failures', {})
    documents = {}
    for source, name in sorted(requests.items()):
        try:
            document = urldefrag(source)[0]
            if document not in documents: documents[document] = fetch(document, binary=True)
            accepted[source] = hkjc_history(documents[document], source, name)
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('HKJC official race histories', len(accepted), 'unresolved', len(failures), flush=True)


def collect_station_visits(data):
    from pipelines.racing_pipeline.facilities import station_visit, resort_photos, farm_residents
    failures = data.setdefault('station_failures', {})
    visits = data.setdefault('station_visits', {})
    farms = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('additional_farms', [])
    guides = [(farm['id'], farm['guide_source']) for farm in farms
              if re.fullmatch(r'https://uma-furusato.com/search_farm/\d+\.html', farm.get('guide_source', ''))]
    programs = [(farm['id'], source) for farm in farms
                for source in [*farm.get('visit_sources', []), *([farm['visit_source']] if farm.get('visit_source') else [])]]
    requests = [('yushun-stallion', 'https://www.yushun-company.com/field-trip/'),
                ('arrow-stud', 'https://www.arrowstud.jp/about.html'),
                ('versailles-resort', 'https://www.versailles-resort.com/visit2'),
                ('northern-lake', 'https://uma-furusato.com/search_farm/105319.html'),
                ('east-stud', 'https://uma-furusato.com/search_farm/1360.html'), *guides, *programs]
    for key, source in dict.fromkeys(requests):
        try:
            html = fetch(source)
            if source == 'https://www.breeders.co.jp/pages/113/detail=1/b_id=899/r_id=814#block899-814':
                program = station_visit(html, source, guide_html=fetch('https://uma-furusato.com/search_farm/1046.html'))
            else:
                program = station_visit(html, source)
            previous = visits.get(key, [])
            if isinstance(previous, dict): previous = [previous]
            visits[key] = [*(item for item in previous if item['url'] != source), program]
            if key == 'versailles-resort': data.setdefault('farm_images', {})[key] = resort_photos(html, source)
            if source.startswith('https://uma-furusato.com/search_farm/'):
                data.setdefault('retirement_rosters', {})[key] = farm_residents(html, source)
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]


def collect_stations(data):
    from pipelines.racing_pipeline.facilities import jrha_station, jrha_horse_document, jrha_pdf_header, jrha_horse_identity
    from pipelines.racing_pipeline.sources import pedigree_name
    index_url = 'https://www.jrha.or.jp/stallion/namelist/?name=sa'
    failures = data.setdefault('station_failures', {})
    try:
        index = BeautifulSoup(fetch(index_url), 'lxml')
        urls = sorted({urljoin(index_url, anchor['href']) for anchor in index.select('a[href]')
                       if re.fullmatch(r'/stallion/studlist/\?name=[A-Za-z_]+', anchor['href'])})
        if not urls: raise ValueError('JRHA facility directory is missing')
        failures.pop(index_url, None)
    except (OSError, ValueError) as error:
        failures[index_url] = str(error)[:150]; urls = []
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    by_name = {}
    for key, horse in horses.items():
        if horse.get('cids') and horse.get('ja'):
            by_name.setdefault(pedigree_name(horse['ja']), []).append(key)
    stations = data.setdefault('stations', {})
    profiles = data.setdefault('station_horses', {})
    for url in urls:
        try:
            station = jrha_station(fetch(url), url)
            stations[url] = station; failures.pop(url, None)
        except (OSError, ValueError) as error:
            failures[url] = str(error)[:150]; continue
        for entry in station['horses']:
            candidates = by_name.get(pedigree_name(entry['name']), [])
            if len(candidates) != 1: continue
            key = candidates[0]
            try:
                source = jrha_horse_document(fetch(entry['source']), entry['source'])
                identity = jrha_horse_identity(jrha_pdf_header(fetch(source, binary=True)), source, horses[key], station['name'])
                profiles[source] = {**identity, 'prototype_id': key, 'year': station['year'],
                                    'roster_source': url, 'profile_source': entry['source']}
                failures.pop(entry['source'], None)
            except Exception as error:
                failures[entry['source']] = str(error)[:150]
    print('JRHA station directories',len(stations),'verified prototype profiles',len(profiles),flush=True)
    from pipelines.racing_pipeline.facilities import breeders_station_history
    for facility in read_json(ROOT/'data/sources/racing/overrides.json', {}).get('additional_farms', []):
        source = facility.get('history_source')
        if not source: continue
        try:
            history = breeders_station_history(fetch(source), source)
            if norm(history['name']).replace('・', '') != norm(facility['ja']).replace('・', ''):
                raise ValueError('Station history does not match the named facility')
            data.setdefault('station_histories', {})[facility['id']] = history
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    collect_station_visits(data)
    from pipelines.racing_pipeline.facilities import resort_roster
    source = 'https://www.versailles-resort.com/%E5%9C%A8%E7%B1%8D%E9%A6%AC'
    try:
        data.setdefault('retirement_rosters', {})['versailles-resort'] = resort_roster(fetch(source), source)
        failures.pop(source, None)
    except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    from pipelines.racing_pipeline.facilities import breeder_portrait
    from pipelines.racing_pipeline.sources import profile_identity
    source = 'https://www.northernfarm.jp/with-our-horses/'
    try:
        index = BeautifulSoup(fetch(source), 'lxml')
        links = {urljoin(source, anchor['href']): text(anchor) for anchor in index.select('.with-oh-nav a[href]')}
        corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
        for url, name in links.items():
            candidates = [key for key, horse in horses.items() if horse.get('cids')
                          and pedigree_name(name.removesuffix('と そのファミリー').removesuffix('とそのファミリー')) == pedigree_name(horse['ja'])]
            if len(candidates) != 1: continue
            key = candidates[0]; raw = corpus.get('horses', {}).get(key, {})
            profile = dict(raw.get('profile', {})); parents = raw.get('pedigree', [])
            if len(parents) >= 4: profile.update({'父': parents[0]['name'], '母': parents[3]['name']})
            if not profile_identity(horses[key]['ja'], profile): continue
            try:
                portrait = breeder_portrait(fetch(url), url, horses[key], profile)
                data.setdefault('breeder_horses', {})[key] = portrait; failures.pop(url, None)
            except (OSError, ValueError) as error: failures[url] = str(error)[:150]
        if not links: raise ValueError('Breeder horse story directory is missing')
        failures.pop(source, None)
    except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('verified breeder portraits', len(data.get('breeder_horses', {})), flush=True)


def collect_retraining_guides(data):
    from pipelines.racing_pipeline.facilities import retraining_directory, retraining_profile
    from pipelines.racing_pipeline.race_terms import pdf_text
    from pipelines.racing_pipeline.sources import pedigree_name
    url = 'https://www.jra.go.jp/facilities/bajikouen/dressage.html'
    accepted = data.setdefault('retraining_guides', {})
    failures = data.setdefault('retraining_guide_failures', {})
    try:
        directory = retraining_directory(fetch(url), url)
        horses = read_window(ROOT/'data/sources/horses/horses-details.js')
        candidates = [key for key, horse in horses.items() if horse.get('cids')
                      and pedigree_name(horse['ja']) == pedigree_name(directory['name'])]
        if len(candidates) != 1: raise ValueError('JRA retraining horse has no unique prototype match')
        key = candidates[0]
        corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
        expected = corpus.get('jra_horses', {}).get(key, {}).get('profile', {})
        source = directory['volumes'][0]['source']
        profile = retraining_profile(pdf_text(fetch(source, binary=True)), source, directory['name'], expected)
        accepted[key] = {**profile, 'directory': url, 'volumes': directory['volumes']}
        failures.pop(url, None)
    except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('verified retraining guides', len(accepted), 'unresolved', len(failures), flush=True)


def collect_retired_horses(data):
    from pipelines.racing_pipeline.facilities import retired_horse
    from pipelines.racing_pipeline.sources import horse_identity, profile_identity, pedigree_name
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    accepted = data.setdefault('retired_horses', {})
    failures = data.setdefault('retired_horse_failures', {})
    roster_urls = {}
    for roster in data.get('retirement_rosters', {}).values():
        for entry in roster.get('horses', []):
            source = entry.get('source', '')
            if re.fullmatch(r'https://uma-furusato.com/search_horse/entry-\d+\.html', source):
                roster_urls.setdefault(pedigree_name(entry['name']), set()).add(source)
    requests = {}
    for key, horse in horses.items():
        registered = horse_identity(horse.get('jbis', ''))
        if not horse.get('cids') or not re.fullmatch(r'\d{10}', registered): continue
        raw = corpus.get('horses', {}).get(key, {}); parents = raw.get('pedigree', [])
        profile = dict(raw.get('profile', {}))
        if len(parents) >= 4: profile.update({'父': parents[0]['name'], '母': parents[3]['name']})
        candidates = roster_urls.get(pedigree_name(horse['ja']), set())
        source = next(iter(candidates)) if len(candidates) == 1 else accepted.get(key, {}).get('source') or f'https://uma-furusato.com/search_horse/{registered}.html'
        if profile_identity(horse['ja'], profile): requests[key] = (source, profile)
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(lambda key, url, profile: retired_horse(fetch(url), url, horses[key], profile), key, url, profile): (key, url)
                 for key, (url, profile) in requests.items()}
        for index, future in enumerate(as_completed(tasks), 1):
            key, url = tasks[future]
            try:
                profile = future.result()
                if not profile['death'] and accepted.get(key, {}).get('jbis_id') == profile['jbis_id']:
                    profile['death'] = accepted[key].get('death', '')
                accepted[key] = profile; failures.pop(url, None)
                failures.pop(f"https://uma-furusato.com/search_horse/{profile['jbis_id']}.html", None)
            except (OSError, ValueError) as error: failures[url] = str(error)[:150]
            if index % 20 == 0: print('retired horse profiles checked', index, '/', len(tasks), flush=True)
    print('verified retired horse profiles', len(accepted), flush=True)
    collect_retired_facilities(data)
    collect_breeding_summaries(data)
    collect_horse_memorials(data)


def collect_horse_memorials(data):
    from pipelines.builders.build_pedigree import source_index, make_canonicalizer
    from pipelines.racing_pipeline.facilities import horse_memorial_article
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('horses', {})
    _, pedigree = source_index(read_json(ROOT/'data/sources/horses/pedigree-source.json', {}))
    canonical = make_canonicalizer(pedigree)
    accepted = data.setdefault('horse_memorials', {})
    failures = data.setdefault('horse_memorial_failures', {})
    for key, custom in curated.items():
        horse = horses.get(key, {})
        if not horse.get('cids'): continue
        real = pedigree.get(canonical(key), {})
        names = [real.get('real_name'), corpus.get('horses', {}).get(key, {}).get('name'),
                 corpus.get('jra_horses', {}).get(key, {}).get('name')]
        for source in dict.fromkeys(entry.get('url', '') for entry in custom.get('sources', [])
                                    if entry.get('kind') == 'memorial_article'):
            identity = key + ':' + source
            try:
                if not re.fullmatch(r'https://www\.gifu-np\.co\.jp/articles/-/\d+', source):
                    raise ValueError('Unsupported horse memorial article URL')
                if not any(names): raise ValueError('Registered horse name is missing')
                profile = horse_memorial_article(fetch(source), source, names)
                accepted[identity] = {**profile, 'prototype_id': key}
                failures.pop(identity, None)
            except (OSError, ValueError) as error: failures[identity] = str(error)[:150]
    print('verified horse memorial articles', len(accepted), 'unresolved', len(failures), flush=True)


def collect_breeding_summaries(data):
    from urllib.parse import urlsplit
    from pipelines.racing_pipeline.facilities import stallion_coverings
    from pipelines.racing_pipeline.sources import horse_identity
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('horses', {})
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    accepted = data.setdefault('breeding_summaries', {})
    failures = data.setdefault('breeding_summary_failures', {})
    for key, horse in horses.items():
        registered = horse_identity(horse.get('jbis', ''))
        if not horse.get('cids') or not registered or horse.get('sex') != 'male': continue
        if key not in accepted and not (horse.get('races') or corpus.get('records', {}).get(key) or corpus.get('netkeiba_records', {}).get(key)):
            failures.pop(horse['jbis'], None); continue
        paragraphs = curated.get(key, {}).get('paragraphs', [])
        if key not in accepted and any(re.search('退役|繁育', part.get('title', '')) for part in paragraphs): continue
        source = horse['jbis']
        try:
            japanese = BeautifulSoup(fetch(source), 'lxml')
            english_url = next((a['href'] for a in japanese.select('a[href]')
                                if urlsplit(a['href']).hostname == 'www.jbis.jp' and horse_identity(a['href']) == registered), '')
            if not english_url: raise ValueError('JBIS linked English identity is missing')
            english = BeautifulSoup(fetch(english_url), 'lxml')
            statistics = next((urljoin(english_url, a['href']) for a in english.select('a[href]')
                               if re.fullmatch('/horse/'+registered+r'/sire/generation/', urlsplit(urljoin(english_url, a['href'])).path)), '')
            if not statistics:
                if key in accepted: raise ValueError('JBIS accepted breeding directory is missing')
                failures.pop(source, None); continue
            names = [horse.get('real_name_en', ''), horse.get('en', '')]
            accepted[key] = stallion_coverings(fetch(statistics), statistics, registered, names)
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('verified stallion breeding summaries', len(accepted), 'unresolved sources', len(failures), flush=True)


def collect_retired_facilities(data):
    from pipelines.racing_pipeline.facilities import read_farm
    locations = {row['source']: row['name'] for horse in data.get('retired_horses', {}).values()
                 for row in horse.get('facilities', [])}
    accepted = data.setdefault('retired_facilities', {})
    failures = data.setdefault('retired_facility_failures', {})
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(read_farm, name, source): source for source, name in locations.items()}
        for future in as_completed(tasks):
            source = tasks[future]
            try:
                accepted[source] = future.result(); failures.pop(source, None)
            except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('retired horse facility guides', len(accepted), flush=True)


def collect_retirement_notices(data):
    from pipelines.racing_pipeline.facilities import aeru_retirement_notice
    url = 'https://aeru-urakawa.co.jp/news/'
    failures = data.setdefault('retirement_notice_failures', {})
    notices = data.setdefault('retirement_notices', {})
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    try:
        index = BeautifulSoup(fetch(url), 'lxml')
        if text(index.find('h1')) != 'お知らせ': raise ValueError('AERU news index is missing')
        requests = {source: notice['prototype_id'] for source, notice in notices.items()
                    if source.startswith(url) and notice.get('prototype_id') in horses}
        for anchor in index.select('a[href]'):
            heading = text(anchor)
            keys = [key for key, horse in horses.items() if horse.get('cids') and horse.get('ja')
                    and re.match(re.escape(horse['ja']) + r'(?:逝去|死亡)', heading)]
            if len(keys) == 1:
                source = urljoin(url, anchor['href'])
                if source.startswith(url): requests[source] = keys[0]
        for source, key in requests.items():
            try:
                notices[source] = {**aeru_retirement_notice(fetch(source), source, horses[key]), 'prototype_id': key}
                failures.pop(source, None)
            except (OSError, ValueError) as error: failures[source] = str(error)[:150]
        failures.pop(url, None)
    except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('official retirement notices',len(notices),flush=True)

def collect_overseas_honors(data):
    from pipelines.racing_pipeline.honors_sources import new_zealand_hall, british_hall
    horses=read_window(ROOT/'data/sources/horses/horses-details.js')
    for region,url,parse in [
            ('nz','https://www.racinghalloffame.co.nz/horses/',new_zealand_hall),
            ('gb','https://horseracinghof.com/hall-of-famers/',british_hall)]:
        try:
            matched=parse(fetch(url),url,horses)
            data.setdefault('overseas_hall',{})[region]=matched
            data.setdefault('overseas_hall_failures',{}).pop(url,None)
            print(region,'hall matched prototypes',len(matched),flush=True)
        except (OSError,ValueError) as error:
            data.setdefault('overseas_hall_failures',{})[url]=str(error)[:150]

def collect_jra_hall_people(data):
    from pipelines.racing_pipeline.museum import jra_directory, jra_person
    url = 'https://www.jra.go.jp/gallery/dendo/index.html'
    failures = data.setdefault('hall_person_failures', {})
    try:
        entries = jra_directory(fetch(url), url)
        failures.pop(url, None)
    except (OSError, ValueError) as error:
        failures[url] = str(error)[:150]; return
    profiles = data.setdefault('hall_people', {})
    for source, expected in entries.items():
        try:
            profiles[source] = jra_person(fetch(source), source, expected)
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    from io import BytesIO
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError
    documents = {}; images = 0
    for key, person in read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {}).items():
        for image in person.get('images', []):
            reference = image.get('pdf_image')
            if not reference: continue
            source = image['source']; failure_key = source+'#'+reference['name']
            try:
                name = person.get('ja') or key.removeprefix('person-')
                if not any(norm(profile['name']) == norm(name) for profile in profiles.values()):
                    raise ValueError('Portrait has no matching official person profile')
                if source not in documents: documents[source] = PdfReader(BytesIO(fetch(source, binary=True)))
                picture = documents[source].pages[reference['page']-1]['/Resources']['/XObject'][reference['name']].get_object()
                payload = picture.get_data()
                if picture.get('/Subtype') != '/Image' or not payload.startswith(b'\xff\xd8\xff'):
                    raise ValueError('Published portrait is not the recorded JPEG image')
                destination = ROOT/image['url'].lstrip('/')
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists() or destination.read_bytes() != payload:
                    temporary = destination.with_suffix('.jpg.tmp')
                    temporary.write_bytes(payload); temporary.replace(destination)
                failures.pop(failure_key, None); images += 1
            except (OSError, ValueError, KeyError, IndexError, PdfReadError) as error: failures[failure_key] = str(error)[:150]
    print('JRA hall people profiles', len(profiles), flush=True)
    print('JRA published person portraits', images, flush=True)


def collect_hkjc_people(data):
    from urllib.parse import urldefrag, urlsplit
    from pipelines.racing_pipeline.hkjc import jockey_standings
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    books = {urldefrag(source['url'])[0] for person in curated.values() for source in person.get('sources', [])
             if urlsplit(source.get('url', '')).hostname == 'racing.hkjc.com'
             and re.search(r'_IJCresults\.pdf$', urlsplit(source['url']).path, re.I)}
    accepted = data.setdefault('hkjc_jockey_standings', {})
    failures = data.setdefault('hkjc_person_failures', {})
    for source in sorted(books):
        try:
            accepted[source] = jockey_standings(fetch(source, binary=True), source)
            failures.pop(source, None)
        except Exception as error: failures[source] = str(error)[:150]
    print('HKJC bilingual jockey records', sum(map(len, accepted.values())), 'unresolved sources', len(failures), flush=True)
    from datetime import date
    from opencc import OpenCC
    from pipelines.racing_pipeline.hkjc import jockey_links, jockey_profile
    overrides = read_json(ROOT/'data/sources/racing/overrides.json', {})
    index = overrides.get('source_identities', {}).get('hkjc_jockey_directory')
    if not index: return
    profiles = data.setdefault('hkjc_people', {})
    simplified = OpenCC('t2s').convert
    try:
        links = jockey_links(fetch(index), index)
        if not links: raise ValueError('HKJC named jockey directory is missing')
        failures.pop(index, None)
    except (OSError, ValueError) as error:
        failures[index] = str(error)[:150]; return
    people = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    for source, name in links.items():
        candidates = []
        for key, person in people.items():
            entry = {**person, **curated.get(key, {})}
            english = entry.get('en') or (entry.get('ja') if re.fullmatch(r'[A-Za-z .\x27-]+',entry.get('ja','')) else '')
            if 'jockey' in entry['roles'] and english and simplified(name) in {simplified(alias) for alias in [entry['zh'], *entry.get('aliases', [])]}:
                candidates.append((key, english))
        if not candidates: continue
        english_source = source.replace('/zh-hk/', '/en-us/', 1)
        try:
            chinese_html, english_html = fetch(source), fetch(english_source)
            matched = []
            for key, english in candidates:
                try: matched.append((key, jockey_profile(chinese_html, english_html, source, english_source, english)))
                except ValueError: continue
            if len(matched) != 1: raise ValueError('HKJC full English person identity is missing or ambiguous')
            key, profile = matched[0]
            profiles[key] = {**profile, 'observed_at': date.today().isoformat()}
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('HKJC bilingual person profiles', len(profiles), 'unresolved sources', len(failures), flush=True)


def collect_hkjc_trainers(data):
    from datetime import date
    from opencc import OpenCC
    from pipelines.racing_pipeline.hkjc import trainer_links, trainer_profile
    overrides = read_json(ROOT/'data/sources/racing/overrides.json', {})
    index = overrides.get('source_identities', {}).get('hkjc_trainer_directory')
    if not index: return
    accepted = data.setdefault('hkjc_trainers', {})
    failures = data.setdefault('hkjc_person_failures', {})
    simplified = OpenCC('t2s').convert
    people = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    try:
        links = trainer_links(fetch(index), index)
        if not links: raise ValueError('HKJC named trainer directory is missing')
        failures.pop(index, None)
    except (OSError, ValueError) as error:
        failures[index] = str(error)[:150]; return
    for source, name in links.items():
        candidates = []
        for key, person in people.items():
            entry = {**person, **overrides.get('people', {}).get(key, {})}
            english = entry.get('en') or (entry.get('ja') if re.fullmatch(r'[A-Za-z .\x27-]+',entry.get('ja','')) else '')
            if 'trainer' in entry['roles'] and english and simplified(name) in {simplified(alias) for alias in [entry['zh'], *entry.get('aliases', [])]}:
                candidates.append((key, english))
        if len(candidates) != 1: continue
        key, english = candidates[0]
        english_source = source.replace('/zh-hk/', '/en-us/', 1)
        try:
            profile = trainer_profile(fetch(source), fetch(english_source), source, english_source, english)
            accepted[key] = {**profile, 'observed_at': date.today().isoformat()}
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('HKJC bilingual trainer profiles', len(accepted), flush=True)


def collect_wasj_people(data):
    from datetime import date
    from pipelines.racing_pipeline.jra import wasj_news_links, wasj_profiles
    from pipelines.racing_pipeline.hkjc import person_key
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    accepted = data.setdefault('wasj_people', {})
    failures = data.setdefault('wasj_person_failures', {})
    source = 'https://japanracing.jp/en/racing/news_media/news/'+str(date.today().year)+'.html'
    try:
        years, articles = wasj_news_links(fetch(source), source)
        if not years: raise ValueError('JRA annual news archive links are missing')
        failures.pop(source, None)
    except (OSError, ValueError) as error:
        failures[source] = str(error)[:150]; return
    for annual in years:
        if annual == source: continue
        try:
            _, links = wasj_news_links(fetch(annual), annual)
            articles.extend(links); failures.pop(annual, None)
        except (OSError, ValueError) as error: failures[annual] = str(error)[:150]
    names = {}
    for key, record in catalog.items():
        person = {**record, **curated.get(key, {})}
        if 'jockey' not in person['roles']: continue
        for value in [person.get('en', ''), *person.get('aliases', [])]:
            if re.fullmatch(r"[A-Za-zÀ-ž .’'-]+", value): names.setdefault(person_key(value), set()).add(key)
    observed = {}
    for article in sorted(set(articles), reverse=True):
        try:
            profiles = wasj_profiles(fetch(article), article, names)
            for name, profile in profiles.items():
                keys = names.get(name, set())
                if len(keys) != 1: continue
                key = next(iter(keys)); person = catalog[key]
                facts = [*person.get('facts', []), *(fact for role in person.get('identities', {}).values() for fact in role.get('facts', []))]
                births = {tuple(map(int, re.findall(r'\d+', value))) for label, value in facts if label == '生日'}
                incoming = tuple(map(int, profile['birthday'].split('-')))
                if any(len(born) == 3 and born != incoming for born in births) or key in observed and observed[key]['birthday'] != profile['birthday']:
                    raise ValueError('JRA participant birthday conflicts with the established person')
                observed.setdefault(key, profile)
            failures.pop(article, None)
        except (OSError, ValueError) as error: failures[article] = str(error)[:150]
    for key, profile in observed.items():
        accepted[key] = profile
    print('JRA international jockey biographies', len(accepted), 'unresolved sources', len(failures), flush=True)


def collect_japancup_people(data):
    from datetime import date
    from urllib.parse import urlsplit
    from pipelines.racing_pipeline.jra import wasj_news_links, japancup_people
    from pipelines.racing_pipeline.hkjc import person_key
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    accepted = data.setdefault('japancup_people', {})
    failures = data.setdefault('japancup_person_failures', {})
    source = 'https://japanracing.jp/en/racing/news_media/news/'+str(date.today().year)+'.html'
    try:
        years, _ = wasj_news_links(fetch(source), source)
        if not years: raise ValueError('JRA annual news archive links are missing')
    except (OSError, ValueError) as error:
        failures[source] = str(error)[:150]; return
    articles = set()
    for annual in years:
        try:
            html = fetch(annual)
            wasj_news_links(html, annual)
            for anchor in BeautifulSoup(html, 'lxml').select('a[href]'):
                label = text(anchor)
                url = urljoin(annual, anchor['href'])
                if re.search(r'Japan Cup \(G1\).*Profile', label, re.I) and urlsplit(url).hostname == 'japanracing.jp':
                    if re.search(r'Profile of (?:Invited & )?Japanese Horses', label, re.I): articles.add(url)
                    elif 'Profile of Invited Horses' in label: failures.pop(url, None)
            failures.pop(annual, None)
        except (OSError, ValueError) as error: failures[annual] = str(error)[:150]
    names = {}
    for key, record in catalog.items():
        person = {**record, **curated.get(key, {})}
        for value in [person.get('en', ''), *person.get('aliases', [])]:
            if not re.fullmatch(r"[A-Za-zÀ-ž .’'-]+", value): continue
            for role in person['roles']: names.setdefault((role, person_key(value)), set()).add(key)
    observed = {}
    for article in sorted(articles, key=lambda url: (re.search(r'(20\d{2})/', url)[1], url), reverse=True):
        try:
            raw = fetch(article, binary=urlsplit(article).path.endswith('.pdf'))
            profiles = japancup_people(raw, article)
            for identity, profile in profiles.items():
                keys = names.get(identity, set())
                if len(keys) != 1: continue
                key = next(iter(keys)); person = catalog[key]
                facts = [*person.get('facts', []), *(fact for role in person.get('identities', {}).values() for fact in role.get('facts', []))]
                incoming = tuple(map(int, profile['birthday'].split('-')))
                births = [tuple(map(int, re.findall(r'\d+', value))) for label, value in facts if label == '生日']
                previous = observed.get(key, {}).get(profile['role'], {})
                if any(len(born) == 3 and born != incoming for born in births) or previous and previous['birthday'] != profile['birthday']:
                    raise ValueError('Japan Cup person birthday conflicts with the established person')
                if not previous or not previous.get('image') and profile.get('image'):
                    observed.setdefault(key, {})[profile['role']] = profile
            failures.pop(article, None)
        except (OSError, ValueError, subprocess.SubprocessError) as error: failures[article] = str(error)[:150]
    for key, profiles in observed.items():
        for role, profile in profiles.items():
            previous = accepted.setdefault(key, {}).get(role, {})
            if previous.get('image') and not profile.get('image') and previous.get('birthday') == profile['birthday']:
                continue
            accepted[key][role] = profile
    print('JRA Japan Cup matched people', len(accepted), 'unresolved sources', len(failures), flush=True)


def collect_french_retired_people(data):
    from pipelines.racing_pipeline.france_galop import retired_jockey
    from pipelines.synchronization.sync_racing_public_archive import public_pages
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    accepted = data.setdefault('french_retired_people', {})
    failures = data.setdefault('french_person_failures', {})
    requests = {}
    for key, person in catalog.items():
        source = curated.get(key, {}).get('retirement_source')
        if not source or 'jockey' not in person.get('roles', []): continue
        birthdays = {value for label, value in [*person.get('facts', []), *person.get('identities', {}).get('jockey', {}).get('facts', [])] if label == '生日'}
        if len(birthdays) == 1: requests[source] = (key, person.get('en', ''), birthdays.pop())
    pages = public_pages(requests)
    for source, (key, name, birthday) in requests.items():
        try:
            if source not in pages: raise ValueError('France Galop retirement announcement is unavailable')
            accepted[key] = retired_jockey(pages[source], source, name, birthday)
            failures.pop(source, None)
        except ValueError as error: failures[source] = str(error)[:150]
    print('France Galop retired jockey profiles', len(accepted), flush=True)


def collect_overseas_people(data):
    collect_french_retired_people(data)
    collect_hkjc_people(data)
    collect_hkjc_trainers(data)
    collect_wasj_people(data)
    collect_japancup_people(data)
    from pipelines.racing_pipeline.museum import directory,person,name_key
    url='https://www.racingmuseum.org/hall-of-fame'
    failures=data.setdefault('overseas_person_failures',{})
    try:
        entries=directory(fetch(url,timeout=60),url)
    except (OSError,ValueError) as error:
        failures[url]=str(error)[:150];return
    catalog=read_json(ROOT/'data/generated/racing/catalog.json',{})
    curated=read_json(ROOT/'data/sources/racing/overrides.json',{}).get('people',{})
    profiles=data.setdefault('overseas_people',{})
    for key,record in catalog.get('people',{}).items():
        entry={**record,**curated.get(key,{})}
        name=entry.get('en') or (entry.get('ja') if re.fullmatch(r'[A-Za-z .\x27"-]+',entry.get('ja','')) else '')
        if not name:continue
        for role in entry['roles']:
            candidates=entries.get((role,name_key(name)),set())
            if len(candidates)!=1:continue
            source=next(iter(candidates))
            try:
                profile=person(fetch(source),source,name)
                profiles.setdefault(key,{})[role]=profile;failures.pop(source,None)
            except (OSError,ValueError) as error:failures[source]=str(error)[:150]
    failures.pop(url,None)
    print('American museum matched people',len(profiles),flush=True)

def collect_club_logos(data):
    from pipelines.racing_pipeline.facilities import club_logo
    clubs = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('clubs', [])
    accepted = data.setdefault('club_logos', {})
    failures = data.setdefault('club_logo_failures', {})
    for club in clubs:
        definition = club.get('logo_source')
        if not definition: continue
        source = definition['url']
        try:
            logo = club_logo(fetch(source), source, definition['selector'], definition['title'], definition.get('publisher', ''))
            if logo.get('svg'):
                path = ROOT/'media/racing/clubs'/(club['id']+'.svg')
                write_text(path, logo.pop('svg'))
                logo['url'] = '/'+path.relative_to(ROOT).as_posix()
            accepted[club['id']] = {**logo, 'source': source, 'label': definition.get('label', club['zh']+'标志'), 'tone': definition.get('tone', '')}
            failures.pop(source, None)
        except (OSError, ValueError) as error:
            failures[source] = str(error)[:150]
    print('official club logos', len(accepted), flush=True)


def collect_farm_images(data, farm_ids=()):
    from pipelines.racing_pipeline.facilities import farm_photos, local_history_farm_photo
    catalog=read_json(ROOT/'data/generated/racing/catalog.json',{})
    curated=read_json(ROOT/'data/sources/racing/overrides.json',{}).get('farms',{})
    images=data.setdefault('farm_images',{})
    failures=data.setdefault('farm_image_failures',{})
    requests=[]
    for key,farm in catalog.get('farms',{}).items():
        if farm_ids and key not in farm_ids: continue
        if farm.get('images') and key not in images:continue
        sources={source['url']:source for source in [*farm.get('sources',[]),*curated.get(key,{}).get('sources',[])]}
        for source in sources.values():
            url=source['url']
            if (re.fullmatch(r'https://uma-furusato.com/(?:column|winner_info|news|topics)/[^?#]+\.html',url)
                    or url in ['https://shimokobe.info/contents/bokujo_annai/index.html',
                               'https://shadai-ss.com/aboutus/', 'https://www.northern-horsepark.jp/',
                               'https://www.yushun-company.com/company/',
                               'https://www.breeders.co.jp/pages/28/detail=1/b_id=548/r_id=86#block548-86',
                               'http://www.eaststud.com/', 'https://www.eaststud.com/',
                               'https://www.koiwai.co.jp/history', 'https://www.bigredfarm.jp/blank-301',
                               'https://www.loveuma.jp/post/nld_221227', 'https://shimizubokujooo1.my.canva.site/',
                               'https://z-stable.com/',
                               'https://www.cosmoviewfarm.com/blank-5',
                               'https://ryoso-b.jp/horse-history/volume2/',
                               'https://www.ktr.mlit.go.jp/ktr_content/content/000831403.pdf',
                               'https://gattyadatteva.wixsite.com/akitabokujo', 'https://watanabeuma.jp/']):
                requests.append((key,farm['ja'],url))
    collected={}
    def read_photos(key, name, url):
        if url == 'https://www.ktr.mlit.go.jp/ktr_content/content/000831403.pdf':
            destination = ROOT/'media/racing'/f'{key}-katashina.jpg'
            previous = [photo for photo in images.get(key, []) if photo['source'] == url+'#page=78']
            if previous and destination.is_file(): return previous
            photo, payload = local_history_farm_photo(fetch(url, binary=True, timeout=90), url, name)
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporary = destination.with_suffix('.jpg.tmp')
            temporary.write_bytes(payload); temporary.replace(destination)
            return [{**photo, 'url': '/media/racing/'+destination.name}]
        return farm_photos(fetch(url), url, name)
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read_photos,key,name,url):(key,url)
               for key,name,url in requests}
        for future in as_completed(tasks):
            key,url=tasks[future]
            try:
                collected.setdefault(key,[]).extend(future.result());failures.pop(url,None)
            except (OSError,ValueError,subprocess.SubprocessError) as error:failures[url]=str(error)[:150]
    for key,photos in collected.items():
        failed_documents = {source.split('#', 1)[0] for source in failures}
        retained=[photo for photo in images.get(key,[]) if photo['source'].split('#', 1)[0] in failed_documents]
        if photos or retained:images[key]=list({photo['url']:photo for photo in sorted([*retained,*photos],key=lambda photo:photo['source'])}.values())
        elif all(url not in failures for farm,_,url in requests if farm==key):images.pop(key,None)
    print('farm scenery photo profiles',len(images),flush=True)

def collect_curated_racing_media(data, entity_ids=()):
    from pipelines.synchronization.sync_anime_assets import write_cover
    from pipelines.horses_pipeline.transport import http_get
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {})
    farms = [*curated.get('additional_farms', []),
             *({'id': key, **farm} for key, farm in curated.get('farms', {}).items())]
    people = [{'id': key, **person} for key, person in curated.get('people', {}).items()]
    courses = [{'id': key, **course} for key, course in curated.get('courses', {}).items()]
    failures = data.setdefault('curated_media_failures', {})
    presentation = read_json(ROOT/'data/sources/racing/presentation-overrides.json', {})
    selected = [{'id': key, **entity} for entries in presentation.values() for key, entity in entries.items()]
    for entity in [*farms, *people, *courses, *curated.get('clubs', []), *selected]:
        if entity_ids and entity['id'] not in entity_ids: continue
        for image in entity.get('images', []):
            source = image.get('download_url', '')
            output, original = image.get('url', '').lstrip('/'), image.get('original', '').lstrip('/')
            if not source or not output.startswith('media/racing/') or not original.startswith('media/racing/'): continue
            try:
                if not ((ROOT/output).is_file() and (ROOT/original).is_file()):
                    crop = image.get('pdf_crop')
                    def read_image(url):
                        if not crop:
                            from pipelines.racing_pipeline.transport import fetch_media
                            return fetch_media(url)
                        payload = fetch(url, binary=True)
                        page = str(crop['page'])
                        prose = subprocess.run(['pdftotext', '-f', page, '-l', page, '-', '-'], input=payload, capture_output=True, check=True, timeout=30).stdout.decode('utf-8')
                        prose = ' '.join(prose.split())
                        if not crop.get('caption') or not all(value in prose for value in crop['caption']):
                            raise ValueError('The published photograph caption no longer matches')
                        return subprocess.run(['pdftoppm', '-f', page, '-l', page, '-r', str(crop['dpi']),
                            '-x', str(crop['x']), '-y', str(crop['y']), '-W', str(crop['width']),
                            '-H', str(crop['height']), '-png', '-singlefile', '-'],
                            input=payload, capture_output=True, check=True, timeout=30).stdout
                    write_cover({'source_url': source, 'output': output, 'original_output': original},
                                fetch_image=read_image)
                for filename in [output, original]: (ROOT/filename).chmod(0o644)
                failures.pop(source, None)
            except (OSError, RuntimeError, ValueError, KeyError, subprocess.SubprocessError) as error:
                failures[source] = str(error)[:150]

def nar_person_urls(regional,catalog,include_participants=False):
    linked={source['url'] for person in catalog.get('people',{}).values() for source in person.get('sources',[])}
    prototypes=set(regional.get('identities',{}))
    known={role:{norm(person.get('ja','')) for person in catalog.get('people',{}).values() if role in person.get('roles',[])} for role in ['jockey','trainer']}
    urls=set()
    for race in regional.get('races',{}).values():
        for row in race['entrants']:
            for role,name,url in [('jockey',row.get('jockey',{}).get('name',''),row.get('jockey',{}).get('url','')),
                                  ('trainer',row.get('trainer',''),row.get('trainer_url',''))]:
                short=norm(person_name(name))
                candidate=bool(re.fullmatch(r'[\u3400-\u9fff]{2,}',short) and any(full.startswith(short) for full in known[role]))
                if re.search(r'/DataRoom/(?:Rider|Trainer)Mark\?',url) and (include_participants or row.get('nar_id') in prototypes or url in linked or candidate):
                    urls.add(url)
    return urls

def collect_nar_people(data):
    from pipelines.racing_pipeline.nar import parse_person
    regional=read_json(ROOT/'data/sources/racing/regional-sources.json',{});catalog=read_json(ROOT/'data/generated/racing/catalog.json',{})
    data.setdefault('nar_people',{});data.setdefault('nar_person_failures',{})
    urls=nar_person_urls(regional,catalog) | (nar_person_urls(regional,catalog,True)-data['nar_people'].keys())
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(lambda url:parse_person(fetch(url),url),url):url for url in urls}
        for index,future in enumerate(as_completed(tasks),1):
            url=tasks[future]
            try:
                data['nar_people'][url]=future.result();data['nar_person_failures'].pop(url,None)
            except Exception as error:data['nar_person_failures'][url]=str(error)[:150]
            if index%100==0:
                write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n')
                print('NAR person sources',index,'/',len(tasks),'profiles',len(data['nar_people']),flush=True)
    print('NAR person profiles',len(data['nar_people']),flush=True)


def collect_jra_retired_people(data, *, only_missing=False):
    from pipelines.racing_pipeline.jra import action_url, parse_jra_person
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    known = {}
    births = {}
    roles = {}
    for key, person in catalog.items():
        entry = {**person, **curated.get(key, {})}
        known.setdefault(norm(entry['ja']), []).append(key)
        roles[key] = set(entry.get('roles', []))
        facts = [*entry.get('facts', []), *(fact for identity in entry.get('identities', {}).values() for fact in identity.get('facts', []))]
        births[key] = {tuple(map(int, re.findall(r'\d+', value))) for label, value in facts if label == '生日'}
    failures = data.setdefault('jra_person_failures', {})
    verified = data.setdefault('people', {})
    requests = {}

    def read_directory(role, source, profile_prefix, *, discover_only=False):
        try:
            soup = BeautifulSoup(fetch(source), 'lxml')
            anchors = soup.select('a[onclick]')
            if not anchors: raise ValueError('JRA named person directory is missing')
            for anchor in anchors:
                label = norm(re.split(r'[（(]', text(anchor.select_one('.txt') or anchor), maxsplit=1)[0])
                keys = known.get(label, [])
                url = action_url(anchor, source)
                if len(keys) != 1 or not url.startswith(profile_prefix): continue
                key = keys[0]
                established = role in roles[key]
                if not established and len(births[key]) != 1: continue
                if (only_missing or discover_only) and (established or role in verified.get(key, {})): continue
                requests[(key, role)] = url
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]

    base = 'https://www.jra.go.jp'
    trainer_profile = base + '/JRADB/accessC.html?CNAME=pw05cmk'
    read_directory('jockey', base + '/datafile/meikan/jretirement.html', base + '/JRADB/accessK.html?CNAME=pw04kmk')
    read_directory('trainer', base + '/datafile/meikan/retirement.html', trainer_profile)
    if any(len(births[key]) == 1 and 'trainer' not in roles[key] and 'trainer' not in verified.get(key, {}) for key in catalog):
        source = base + '/datafile/meikan/trainer.html'
        try:
            index = BeautifulSoup(fetch(source), 'lxml')
            directories = [url for anchor in index.select('a[onclick]')
                           if (url := action_url(anchor, source)).startswith(base + '/JRADB/accessC.html?CNAME=pw05cnl')]
            if not directories: raise ValueError('JRA active trainer directory is missing')
            with ThreadPoolExecutor(max_workers=2) as pool:
                for task in as_completed([pool.submit(read_directory, 'trainer', url, trainer_profile, discover_only=True) for url in directories]):
                    task.result()
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]

    def read(key, role, url):
        profile = parse_jra_person(fetch(url), url)
        if norm(profile['name']) != norm(catalog[key]['ja']): raise ValueError('JRA person name conflicts with the established person')
        born = tuple(map(int, re.findall(r'\d+', profile['fields']['生年月日'])))
        if len(born) != 3 or births[key] - {born}:
            raise ValueError('JRA person birthday conflicts with the established person')
        return key, role, profile
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(read, key, role, url): url for (key, role), url in requests.items()}
        for future in as_completed(tasks):
            url = tasks[future]
            try:
                key, role, profile = future.result()
                verified.setdefault(key, {})[role] = profile
                failures.pop(url, None)
            except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('JRA person profiles checked', len(requests), 'unresolved sources', len(failures), flush=True)

def collect_wikipedia_people(data):
    from pipelines.racing_pipeline.transport import wikipedia_api as api_get, wikipedia_portrait
    from pipelines.racing_pipeline.sources import wikipedia_person
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    accepted = data.setdefault('wikipedia_people', {})
    failures = data.setdefault('wikipedia_person_failures', {})
    def lookup_name(value):
        return re.sub(r'\s+', '', re.sub(r'\s*\((?:競馬|騎手|調教師)\)$', '', value))
    def japanese_names(person):
        return list(dict.fromkeys(lookup_name(value) for value in [person.get('ja', ''), *person.get('aliases', [])]
                                  if re.fullmatch(r'[\u3400-\u9fff々ぁ-ヿ]{2,40}', lookup_name(value))))
    targets = {key: {**person, 'aliases': list(dict.fromkeys([*person.get('aliases', []), *curated.get(key, {}).get('aliases', [])]))}
               for key, person in catalog.items()
               if key in accepted or not person.get('photo') or not any(fact[0] == '生日' for fact in person.get('facts', []))}
    requests = {}
    for key, person in targets.items():
        for name in japanese_names(person): requests.setdefault(name, []).append(key)
    def pages(titles):
        return api_get('ja', {'action':'query','format':'json','formatversion':'2','redirects':'1',
                             'prop':'revisions','rvprop':'content','rvslots':'main','titles':'|'.join(titles)}).get('query', {}).get('pages', [])
    names = list(requests)
    for start in range(0, len(names), 40):
        try: batch = pages(names[start:start+40])
        except (OSError, RuntimeError, ValueError) as error:
            for name in names[start:start+40]: failures[name] = str(error)[:150]
            if source_access_blocked(error):return False
            continue
        for page in batch:
            name = lookup_name(page.get('title', ''))
            keys = requests.get(name, [])
            if len(keys) != 1: continue
            key = keys[0]
            try:
                if 'missing' in page: raise ValueError('Named racing biography is not available')
                content = page.get('revisions', [{}])[0].get('slots', {}).get('main', {}).get('content', '')
                if re.search(r'\{\{(?:人名の)?曖昧さ回避', content):
                    linked = re.findall(r'\[\[('+re.escape(name)+r' \(競馬\))\]\]', content)
                    if len(set(linked)) == 1:
                        entries = pages([linked[0]])
                        if len(entries) == 1: page = entries[0]
                profile = wikipedia_person(page, name, japanese_names(targets[key]))
                if not set(profile['identities']) & set(targets[key]['roles']):
                    raise ValueError('Biographical racing roles conflict with the established person')
                if lookup_name(targets[key]['ja']) != lookup_name(profile['name']):
                    profile['identities'] = {role: {} for role in profile['identities']}
                facts = [*targets[key].get('facts', []), *(fact for role in targets[key].get('identities', {}).values() for fact in role.get('facts', []))]
                for label, value in facts:
                    if label != '生日': continue
                    birth = re.findall(r'\d+', value)
                    if len(birth) == 3 and tuple(map(int, birth)) != tuple(map(int, profile['birthday'].split('-'))):
                        raise ValueError('Biographical birthday conflicts with the established person')
                if profile['image_file']:
                    previous = accepted.get(key, {})
                    if previous.get('image_file') == profile['image_file'] and previous.get('image') and previous.get('image_original'):
                        profile.update({field:previous[field] for field in ['image','image_original','image_source','image_credit'] if field in previous})
                    else:
                        try:
                            profile.update(wikipedia_portrait('ja','File:'+profile['image_file']))
                            if not profile['image']: raise ValueError('Biographical portrait file is unavailable')
                            failures.pop('image:'+name, None)
                        except (OSError, RuntimeError, ValueError, KeyError, IndexError) as error:
                            profile['image'] = previous.get('image', '')
                            if profile['image']:profile['image_file'] = previous.get('image_file', '')
                            profile.update({field:previous[field] for field in ['image_original','image_source','image_credit'] if field in previous})
                            failures['image:'+name] = str(error)[:150]
                            if source_access_blocked(error):
                                accepted[key] = profile
                                failures.pop(name, None)
                                return False
                accepted[key] = profile
                failures.pop(name, None)
            except (OSError, RuntimeError, ValueError) as error: failures[name] = str(error)[:150]
    print('matched Japanese racing biographies', sum(profile.get('language') != 'en' for profile in accepted.values()), flush=True)
    return True


def collect_english_biographies(data):
    from pipelines.racing_pipeline.transport import wikipedia_api as api_get, wikipedia_portrait
    from pipelines.racing_pipeline.sources import wikipedia_english_person
    from pipelines.racing_pipeline.hkjc import person_key
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('people', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('people', {})
    accepted = data.setdefault('wikipedia_people', {})
    failures = data.setdefault('wikipedia_person_failures', {})
    requests = {}
    targets = {}
    for key, record in catalog.items():
        person = {**record, **curated.get(key, {})}
        name = person.get('en', '')
        if not name:
            full_names = {alias for alias in person.get('aliases', [])
                          if re.fullmatch(r"[A-Za-zÀ-ž’'-]{2,}(?: [A-Za-zÀ-ž’'-]{2,})+", alias)}
            if len(full_names) == 1: name = full_names.pop()
        if not re.fullmatch(r"[A-Za-zÀ-ž .’'-]+", name): continue
        facts = [*person.get('facts', []), *(fact for role in person.get('identities', {}).values() for fact in role.get('facts', []))]
        if person.get('photo') and any(fact[0] == '生日' for fact in facts) and accepted.get(key, {}).get('language') != 'en': continue
        if key in accepted and accepted[key].get('language') != 'en': continue
        targets[key] = person
        requests.setdefault(name, []).append(key)
    names = list(requests)
    for start in range(0, len(names), 40):
        batch = names[start:start+40]
        titles = list(dict.fromkeys(value+suffix for name in batch for key in requests[name]
                                   for value in [name, *targets[key].get('aliases', [])]
                                   if re.fullmatch(r"[A-Za-zÀ-ž .’'-]+", value)
                                   for suffix in ['', ' (jockey)', ' (racehorse trainer)', ' (horse trainer)']))
        try:
            pages = api_get('en', {'action':'query','format':'json','formatversion':'2','redirects':'1',
                                  'prop':'revisions','rvprop':'content','rvslots':'main','titles':'|'.join(titles[:50])}).get('query', {}).get('pages', [])
            for offset in range(50, len(titles), 50):
                pages.extend(api_get('en', {'action':'query','format':'json','formatversion':'2','redirects':'1',
                                           'prop':'revisions','rvprop':'content','rvslots':'main','titles':'|'.join(titles[offset:offset+50])}).get('query', {}).get('pages', []))
        except (OSError, RuntimeError, ValueError) as error:
            for name in batch: failures['en:'+name] = str(error)[:150]
            if source_access_blocked(error):return False
            continue
        for name in batch:
            keys = requests[name]
            if len(keys) != 1: continue
            key = keys[0]; person = targets[key]
            try:
                candidates = {}
                for page in pages:
                    if 'missing' in page: continue
                    title = re.sub(r'\s*\((?:jockey|horse trainer|racehorse trainer|horse racing)\)$', '', page.get('title', ''))
                    if person_key(title) not in {person_key(value) for value in [name, *person.get('aliases', [])]}: continue
                    try:
                        profile = wikipedia_english_person(page, [name, *person.get('aliases', [])])
                        candidates[profile['source']] = profile
                    except ValueError: continue
                if len(candidates) != 1: raise ValueError('Named English racing biography is missing or ambiguous')
                profile = next(iter(candidates.values()))
                if not set(profile['identities']) & set(person['roles']): raise ValueError('English biographical racing roles conflict with the established person')
                facts = [*person.get('facts', []), *(fact for role in person.get('identities', {}).values() for fact in role.get('facts', []))]
                incoming = tuple(map(int, profile['birthday'].split('-')))
                if any(len(born := re.findall(r'\d+', value)) == 3 and tuple(map(int, born)) != incoming for label, value in facts if label == '生日'):
                    raise ValueError('English biographical birthday conflicts with the established person')
                if profile['image_file']:
                    previous = accepted.get(key, {})
                    try:
                        if previous.get('image_file')==profile['image_file'] and previous.get('image') and previous.get('image_original'):
                            profile.update({field:previous[field] for field in ['image','image_original','image_source','image_credit'] if field in previous})
                        else:profile.update(wikipedia_portrait('en','File:'+profile['image_file']))
                        if not profile['image']: raise ValueError('English biographical portrait is unavailable')
                        failures.pop('image:en:'+name, None)
                    except (OSError, RuntimeError, ValueError, KeyError, IndexError) as error:
                        profile['image'] = previous.get('image', '')
                        if profile['image']:profile['image_file'] = previous.get('image_file', '')
                        profile.update({field:previous[field] for field in ['image_original','image_source','image_credit'] if field in previous})
                        failures['image:en:'+name] = str(error)[:150]
                        if source_access_blocked(error):
                            accepted[key] = profile
                            failures.pop('en:'+name, None)
                            return False
                accepted[key] = profile
                failures.pop('en:'+name, None)
            except (OSError, RuntimeError, ValueError) as error: failures['en:'+name] = str(error)[:150]
    print('matched English racing biographies', sum(profile.get('language') == 'en' for profile in accepted.values()), flush=True)
    return True


def collect_jra_course_photos(data):
    from pipelines.racing_pipeline.courses import jra_course_photos
    source = 'https://japanracing.jp/en/racing/go_racing/jra_racecourses/index.html'
    codes = {'sapporo':'101','hakodate':'102','fukushima':'103','niigata':'104','tokyo':'105',
             'nakayama':'106','chukyo':'107','kyoto':'108','hanshin':'109','kokura':'110'}
    accepted = data.setdefault('course_photos', {})
    failures = data.setdefault('course_photo_failures', {})
    try:
        soup = BeautifulSoup(fetch(source), 'lxml')
        requests = {}
        for anchor in soup.select('a[href]'):
            name = text(anchor).casefold()
            url = urljoin(source, anchor['href'])
            if name in codes and re.fullmatch(r'https://japanracing\.jp/en/racing/go_racing/jra_racecourses/j\d{2}\.html', url):
                requests.setdefault(name, set()).add(url)
        if set(requests) != set(codes) or any(len(urls) != 1 for urls in requests.values()):
            raise ValueError('Official Japanese racecourse directory is missing or ambiguous')
        failures.pop(source, None)
    except (OSError, ValueError) as error:
        failures[source] = str(error)[:150]; return
    for name, urls in requests.items():
        url = next(iter(urls))
        try:
            accepted['course-'+codes[name]] = jra_course_photos(fetch(url), url, name.title())
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('official Japanese racecourse photo profiles', len(accepted), flush=True)


def collect_nar_course_photos(data):
    from urllib.parse import urlsplit
    from pipelines.racing_pipeline.courses import nar_course_photos
    source = 'https://www.keiba.go.jp/guide/'
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('courses', {})
    curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('courses', {})
    by_name = {}
    for key, course in catalog.items():
        if course.get('country') == '日本':
            by_name.setdefault(course['ja'].removesuffix('競馬場'), []).append(key)
    accepted = data.setdefault('course_photos', {})
    failures = data.setdefault('course_photo_failures', {})
    try:
        soup = BeautifulSoup(fetch(source), 'lxml')
        links = {urljoin(source, anchor['href']): text(anchor) for anchor in soup.select('a[href]')
                 if re.fullmatch(r'https://www\.keiba\.go\.jp/guide/\d{2}/', urljoin(source, anchor['href']))}
        if not links: raise ValueError('NAR racecourse directory links are missing')
        failures.pop(source, None)
    except (OSError, ValueError) as error:
        failures[source] = str(error)[:150]; return
    for url, name in links.items():
        candidates = by_name.get(name, [])
        if len(candidates) != 1: continue
        key = candidates[0]
        previous = accepted.get(key, {}).get('source', '')
        if curated.get(key, {}).get('photo_source') or (previous and urlsplit(previous).hostname != 'www.keiba.go.jp'): continue
        try:
            accepted[key] = nar_course_photos(fetch(url), url, name)
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('NAR venue photo profiles', sum(row.get('source_label') == 'NAR · 赛马场指南' for row in accepted.values()), flush=True)


def localize_course_photos(key, profile):
    from pipelines.synchronization.sync_anime_assets import write_cover
    from pipelines.horses_pipeline.transport import http_get
    def read_image(url):
        try:return http_get(url,binary=True)
        except RuntimeError as error:
            if str(error)!='horse update time budget exhausted':raise
            raise OSError('Racecourse image download timed out') from error
    for index, image in enumerate(profile['images'], 1):
        source = image['url']
        output = 'media/racing/'+key+'-'+str(index)+'.webp'
        write_cover({'source_url': source, 'output': output},
                    fetch_image=read_image)
        image.update({'original': image.get('original', source), 'url': '/'+output})


def collect_wikipedia_course_photos(data, only=None):
    from urllib.parse import unquote, urlsplit
    from pipelines.racing_pipeline.transport import wikipedia_api as api_get
    from pipelines.racing_pipeline.courses import wikipedia_course_photo
    courses = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('courses', {})
    accepted = data.setdefault('course_photos', {})
    failures = data.setdefault('course_photo_failures', {})
    label = '维基百科 · 赛场照片'
    for key, course in courses.items():
        source = course.get('photo_wikipedia', '')
        if not source or (only and key not in only): continue
        if accepted.get(key) and accepted[key].get('source_label') != label: continue
        try:
            parsed = urlsplit(source)
            if parsed.hostname != 'en.wikipedia.org' or not parsed.path.startswith('/wiki/'):
                raise ValueError('Racecourse photograph article URL is invalid')
            title = unquote(parsed.path.removeprefix('/wiki/')).replace('_', ' ')
            pages = api_get('en', {'action': 'query', 'format': 'json', 'formatversion': 2,
                'prop': 'revisions', 'rvprop': 'content', 'rvslots': 'main', 'redirects': 1,
                'titles': title}).get('query', {}).get('pages', [])
            if len(pages) != 1: raise ValueError('Racecourse photograph article is ambiguous')
            profile = wikipedia_course_photo(pages[0], [course.get('en', ''), *course.get('aliases', [])])
            files = api_get('en', {'action': 'query', 'format': 'json', 'formatversion': 2,
                'prop': 'imageinfo', 'iiprop': 'url|extmetadata', 'iiurlwidth': 1280,
                'titles': 'File:'+profile['image_file']}).get('query', {}).get('pages', [])
            info = (files[0].get('imageinfo') or [{}])[0] if len(files) == 1 else {}
            if urlsplit(info.get('descriptionurl', '')).hostname != 'commons.wikimedia.org':
                raise ValueError('Racecourse photograph has no Commons file reference')
            metadata = info.get('extmetadata', {})
            credits = [text(BeautifulSoup(metadata.get(field, {}).get('value', ''), 'lxml'))
                       for field in ['Artist', 'LicenseShortName']]
            image = {'url': info.get('thumburl') or info['url'], 'original': info['url'],
                     'source': info['descriptionurl'], 'label': course.get('photo_caption', '赛场照片'),
                     'credit': ' · '.join(value for value in credits if value)}
            profile.update({'source_label': label, 'images': [image]})
            if course.get('local_photos'): localize_course_photos(key, profile)
            accepted[key] = profile
            failures.pop(source, None)
        except (OSError, RuntimeError, ValueError, KeyError) as error:
            failures[source] = str(error)[:150]
            if source_access_blocked(error):
                break


def collect_operator_course_photos(data, only=None):
    from pipelines.racing_pipeline.courses import operator_course_photos
    courses = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('courses', {})
    catalog = read_json(ROOT/'data/generated/racing/catalog.json', {}).get('courses', {})
    accepted = data.setdefault('course_photos', {})
    failures = data.setdefault('course_photo_failures', {})
    for key, course in courses.items():
        if only and key not in only: continue
        url = course.get('photo_source', '')
        if not url: continue
        try:
            profile = operator_course_photos(fetch(url), url, catalog[key]['ja'])
            if course.get('local_photos'):
                localize_course_photos(key, profile)
            accepted[key] = profile
            failures.pop(url, None)
        except (OSError, ValueError, KeyError) as error: failures[url] = str(error)[:150]


def collect_overseas_courses(data):
    from datetime import date
    from pipelines.racing_pipeline.courses import atc_tracks, chronicle_directory, chronicle_tracks, course_name, loveracing_courses, australian_operator_tracks
    from pypdf.errors import PdfReadError
    courses = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('courses', {})
    accepted = data.setdefault('overseas_courses', {})
    failures = data.setdefault('course_failures', {})
    books = {}
    for key, course in courses.items():
        url = course.get('track_source', '')
        atc = re.fullmatch(r'https://cdn\.australianturfclub\.com\.au/app/uploads/\d{4}/\d{2}/[^/]+\.pdf', url)
        chronicle = re.fullmatch(r'https://www\.jockeyclub\.com/factbook/Chronicle/\d{4}_Chronicle\.pdf', url)
        operator = url in ['https://kemblagrangeracing.com.au/about/', 'https://thoroughbredpark.com.au/track-information/']
        if not atc and not chronicle and not operator: continue
        previous = accepted.get(key, {})
        # Yearly editions retain their dated facts; added venues and changed editions read the book.
        if chronicle and previous.get('source') == url and previous.get('period') == course.get('track_period') and course_name(previous.get('name', '')) == course_name(course.get('directory_name') or course['en']):
            continue
        try:
            if operator: value = australian_operator_tracks(fetch(url), url)
            elif atc: value = atc_tracks(fetch(url, binary=True), url, course['en'])
            else:
                if url not in books:
                    books[url] = None
                    books[url] = chronicle_directory(fetch(url, binary=True, timeout=180), url)
                if books[url] is None: raise ValueError('Official course directory is unavailable; existing records retained')
                profile = books[url].get(course_name(course.get('directory_name') or course['en']))
                if not profile: raise ValueError('Course identity is missing from the official directory')
                value = chronicle_tracks(profile)
            value['verified_at'] = date.today().isoformat()
            value['period'] = course['track_period']
            accepted[key] = value; failures.pop(key, None)
        except (OSError, ValueError, PdfReadError) as error: failures[key] = str(error)[:150]
    directories = data.setdefault('course_directories', {})
    url = 'https://events.loveracing.nz/clubs'
    targets = {key: course for key, course in courses.items() if course.get('directory_source') == url}
    if targets:
        try:
            hosts = {course_name(course.get('directory_name') or course['en']): course['directory_host']
                     for course in targets.values() if course.get('directory_host')}
            profiles = loveracing_courses(fetch(url), url, hosts)
            for key, course in targets.items():
                profile = profiles.get(course_name(course.get('directory_name') or course['en']))
                if not profile:
                    failures[key] = 'Course identity is missing from the official venue directory'
                    continue
                directories[key] = {**profile, 'verified_at': date.today().isoformat()}
                failures.pop(key, None)
            failures.pop(url, None)
        except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('official overseas course profiles', len(accepted), 'venue directory entries', len(directories), flush=True)


def collect_retrospective_careers(data):
    from pipelines.racing_pipeline.jra import retrospective_horse
    from pipelines.racing_pipeline.sources import pedigree_name, profile_identity
    index = 'https://prc.jp/jraracingviewer/contents/yushun/index.html'
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    by_name = {}
    for key, horse in horses.items():
        if horse.get('cids'): by_name.setdefault(pedigree_name(horse['ja']), []).append(key)
    accepted = data.setdefault('retrospective_horses', {})
    failures = data.setdefault('retrospective_failures', {})
    try:
        soup = BeautifulSoup(fetch(index), 'lxml')
        urls = {urljoin(index, anchor['href']) for anchor in soup.select('a[href]')
                if re.fullmatch(r'https://prc.jp/jraracingviewer/contents/yushun/\d{3}\.html', urljoin(index, anchor['href']))
                and any(pedigree_name(value) in by_name for value in [text(anchor), *(img.get('alt', '') for img in anchor.select('img'))])}
        if not urls: raise ValueError('Racing Viewer memorial directory is missing')
        failures.pop(index, None)
    except (OSError, ValueError) as error:
        failures[index] = str(error)[:150]
        print('Racing Viewer directory unavailable; existing careers retained', flush=True)
        return
    def read(url):
        html = fetch(url)
        heading = BeautifulSoup(html, 'lxml').find('h2')
        name = heading.get_text('\n', strip=True).splitlines()[-1] if heading else ''
        candidates = by_name.get(pedigree_name(name), [])
        if len(candidates) != 1: return None
        key = candidates[0]; raw = corpus.get('horses', {}).get(key, {}); parents = raw.get('pedigree', [])
        profile = dict(raw.get('profile', {}))
        if len(parents) >= 4: profile.update({'父': parents[0]['name'], '母': parents[3]['name']})
        if not profile_identity(horses[key]['ja'], profile): return None
        return key, retrospective_horse(html, url, horses[key], profile)
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(read, url): url for url in sorted(urls)}
        for future in as_completed(tasks):
            url = tasks[future]
            try:
                item = future.result()
                if item: accepted[item[0]] = item[1]
                failures.pop(url, None)
            except (OSError, ValueError) as error: failures[url] = str(error)[:150]
    print('verified Racing Viewer careers', len(accepted), flush=True)


def collect_jra_hall_horses(data):
    from pipelines.racing_pipeline.museum import jra_horse
    from pipelines.racing_pipeline.sources import pedigree_name
    horses = read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus = read_json(ROOT/'data/sources/racing/source-records.json', {})
    url = 'https://www.jra.go.jp/gallery/dendo/'
    failures = data.setdefault('hall_horse_failures', {})
    accepted = data.setdefault('hall_horses', {})
    try:
        soup = BeautifulSoup(fetch(url), 'lxml')
        entries = {}
        for anchor in soup.select('a[href]'):
            if not re.fullmatch(r'/gallery/dendo/horse\d+/', anchor['href']): continue
            item = anchor.find_parent(class_='item')
            heading = item.parent.find(['h2', 'h3', 'h4']) if item else None
            year = re.search(r'(\d{4})年', text(item.select_one('.txt'))) if item else None
            image = item.select_one('img[src]') if item else None
            if heading and year:
                entries[text(heading)] = {'year': int(year[1]), 'source': urljoin(url, anchor['href']),
                                         'image': urljoin(url, image['src']) if image else ''}
        if not entries: raise ValueError('JRA hall horse directory is missing')
        data.setdefault('hall', {}).update(entries)
        failures.pop(url, None)
    except (OSError, ValueError) as error:
        failures[url] = str(error)[:150]
    for key, horse in horses.items():
        if not horse.get('cids'): continue
        entries = [entry for name, entry in data.get('hall', {}).items() if pedigree_name(name) == pedigree_name(horse['ja'])]
        parents = corpus.get('horses', {}).get(key, {}).get('pedigree', [])
        if len(entries) != 1 or len(parents) < 4: continue
        source = entries[0]['source']
        try:
            accepted[key] = jra_horse(fetch(source), source, horse['ja'], horse.get('born'), [parents[0]['name'], parents[3]['name']])
            failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    print('verified JRA hall horse profiles', len(accepted), flush=True)


def collect_replays(data):
    from pipelines.racing_pipeline.sources import number
    index='https://www.jra.go.jp/gallery/3minmeiba/'
    soup=BeautifulSoup(fetch(index),'html.parser')
    urls={urljoin(index,anchor['href']) for anchor in soup.select('a[href]')
          if re.search(r'/gallery/3minmeiba/horse\d+/(?:index.html)?$',urljoin(index,anchor['href']))}
    urls.update(entry['source'] for entry in data.get('hall',{}).values())
    data.setdefault('replays',{});data.setdefault('replay_failures',{})
    def read(url):
        soup=BeautifulSoup(fetch(url),'html.parser');entries=[]
        for row in soup.select('table tr'):
            cells=row.find_all('td',recursive=False)
            movie=row.select_one('a[href*="youtu.be/"],a[href*="youtube.com/watch"]')
            if len(cells)<6 or not movie:continue
            day=re.search(r'(\d{4})年\s*(\d+)月\s*(\d+)日',text(cells[0]))
            if not day:continue
            distance=number(text(cells[5]))
            if not distance:continue
            entries.append({'date':f'{int(day[1])}-{int(day[2]):02}-{int(day[3]):02}',
                'name':text(cells[1]),'course':text(cells[2]),'distance':distance,
                'url':movie['href'],'source':url,'type':'race'})
        return entries
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read,url):url for url in urls}
        for future in as_completed(tasks):
            url=tasks[future]
            try:data['replays'][url]=future.result();data['replay_failures'].pop(url,None)
            except Exception as error:data['replay_failures'][url]=str(error)[:150]
    print('official replay pages',len(data['replays']),'race links',sum(len(rows) for rows in data['replays'].values()),flush=True)

def collect_jra_awards(data,by_name):
    """Replace successfully read award years while retaining unavailable years."""
    accepted=data.setdefault('awards',{});failures=data.setdefault('award_failures',{})
    for source in ['https://www.jra.go.jp/gallery/jrasho/backnumber.html','https://www.jra.go.jp/gallery/jrasho/index.html']:
        try:
            soup=BeautifulSoup(fetch(source),'html.parser');years={};entries=[]
            if source.endswith('/backnumber.html'):
                for heading in soup.select('#jra_sho_bn .block_header h3'):
                    year=re.search(r'(\d{4})年度',text(heading))
                    block=heading.find_parent(class_='block_header').find_next_sibling(class_='people_list')
                    table=block.select_one('table') if block else None
                    if not year or not table:continue
                    rows=[]
                    for row in table.select('tr'):
                        th,td=row.find('th'),row.find('td')
                        if not th or not td or not text(th):continue
                        rows.extend((raw_name,text(th)) for raw_name in td.stripped_strings if raw_name.strip())
                    if rows:years[year[1]]=rows
            else:
                year=re.search(r'(\d{4})年度',text(soup.find('title')));rows=[]
                if year:
                    for block in soup.select('.block_unit'):
                        heading=block.select_one('h3.sub_header')
                        if not heading or not text(heading):continue
                        for horse in block.select('h4 a[href*="accessU"]'):
                            if text(horse):rows.extend((text(horse),title) for title in text(heading).split('・') if title)
                    if rows:years[year[1]]=rows
            if not years:raise ValueError('JRA award years or winner lists are missing')
            for year,rows in years.items():
                for name,title in rows:
                    proto=by_name.get(norm(name))
                    if proto:entries.append((proto,{'year':year,'title':title,'source':source}))
            for key,rows in list(accepted.items()):
                retained=[row for row in rows if str(row['year']) not in years]
                if retained:accepted[key]=retained
                else:del accepted[key]
            for key,entry in entries:
                rows=accepted.setdefault(key,[])
                if entry not in rows:rows.append(entry)
            failures.pop(source,None)
        except (OSError,ValueError) as error:failures[source]=str(error)[:150]


def collect_jra_people(data):
    from pipelines.racing_pipeline.jra import parse_jra_person
    horses=read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus=read_json(ROOT/'data/sources/racing/source-records.json',{})
    people={}
    for horse in corpus.get('jra_horses',{}).values():
        for record in horse['records']:
            if record['jockey'].get('url'):
                people.setdefault('person-'+norm(record['jockey']['name']),{})['jockey']=record['jockey']['url']
    registered={re.search(r'/horse/(\d{10})/',h.get('netkeiba',''))[1] for h in horses.values() if h.get('cids') and re.search(r'/horse/(\d{10})/',h.get('netkeiba',''))}
    for race in corpus.get('jra_races',{}).values():
        for row in race['entrants']:
            if row.get('registered_id') in registered and row.get('trainer_url'):
                people.setdefault('person-'+norm(row['trainer']),{})['trainer']=row['trainer_url']
    def person_source(entry):
        key,roles=entry;output={};errors={}
        for role,url in roles.items():
            try:output[role]=parse_jra_person(fetch(url),url)
            except Exception as error:errors[url]=str(error)[:150]
        return key,output,errors
    accepted=data.setdefault('people',{});failures=data.setdefault('jra_person_failures',{})
    with ThreadPoolExecutor(max_workers=3) as pool:
        for future in as_completed([pool.submit(person_source,entry) for entry in people.items()]):
            key,item,errors=future.result()
            if item:accepted.setdefault(key,{}).update(item)
            for role in item:failures.pop(people[key][role],None)
            failures.update(errors)
    print('JRA racing person profiles',len(accepted),'unresolved sources',len(failures),flush=True)


def collect(farms_only=False,terms_only=False,nar_people_only=False,replays_only=False,overseas_honors_only=False,overseas_people_only=False,stations_only=False,retired_horses_only=False,hall_people_only=False,retrospective_only=False,courses_only=False,clubs_only=False,biographies_only=False,hall_horses_only=False,jra_people_only=False):
    data=read_json(DESTINATION,{'hall':{},'courses':{},'people':{}})
    if jra_people_only:
        collect_jra_people(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if hall_horses_only:
        collect_jra_hall_horses(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if biographies_only:
        if collect_wikipedia_people(data) is not False:
            collect_english_biographies(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if clubs_only:
        collect_club_logos(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if retrospective_only:
        collect_retrospective_careers(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if courses_only:
        collect_jra_course_photos(data)
        collect_nar_course_photos(data)
        collect_operator_course_photos(data)
        collect_wikipedia_course_photos(data)
        collect_overseas_courses(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if hall_people_only:
        collect_jra_hall_people(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if retired_horses_only:
        collect_retired_horses(data)
        collect_retraining_guides(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if stations_only:
        collect_stations(data)
        collect_retirement_notices(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if replays_only:
        collect_replays(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if nar_people_only:
        collect_nar_people(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if overseas_people_only:
        collect_overseas_people(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if overseas_honors_only or not (farms_only or terms_only):
        collect_overseas_honors(data)
    if overseas_honors_only:
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    if not (farms_only or terms_only):
        collect_overseas_people(data)
        collect_jra_hall_people(data)
        collect_club_logos(data)
    if not farms_only:
        from pipelines.racing_pipeline.race_terms import read_terms
        from urllib.parse import urlsplit
        url='https://www.jra.go.jp/datafile/tokubetsu/'
        index=BeautifulSoup(fetch(url),'html.parser')
        links={urljoin(url,a['href']) for a in index.select('a[href]')
               if re.search(r'/datafile/tokubetsu/\d{4}/\d+\.pdf$',urljoin(url,a['href']))}
        curated = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('events', {})
        links.update(source['url'] for event in curated.values() for source in event.get('sources', [])
                     if urlsplit(source.get('url', '')).hostname in ['www.jra.go.jp', 'jra.jp']
                     and re.fullmatch(r'/datafile/tokubetsu/(?:\d{4}/\d+\.pdf|\d+\.html)', urlsplit(source['url']).path))
        data.setdefault('race_terms',{});data.setdefault('race_term_failures',{})
        with ThreadPoolExecutor(max_workers=3) as pool:
            tasks={pool.submit(lambda link:read_terms(fetch(link,binary=urlsplit(link).path.endswith('.pdf')),link),link):link for link in sorted(links)}
            for future in as_completed(tasks):
                link=tasks[future]
                try:
                    data['race_terms'][link]=future.result()
                    data['race_term_failures'].pop(link,None)
                except Exception as error:data['race_term_failures'][link]=str(error)[:150]
        print('race name booklets',len(data['race_terms']),flush=True)
        collect_nar_terms(data)
        collect_nar_editions(data)
        collect_jbba_terms(data)
        collect_local_operator_terms(data)
        collect_reference_terms(data)
        collect_french_terms(data)
        collect_british_terms(data)
        collect_wikipedia_race_terms(data)
        collect_australian_terms(data)
        collect_hkjc_terms(data)
    if terms_only:
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    collect_stations(data)
    collect_retirement_notices(data)
    if not farms_only: collect_retired_horses(data)
    if not farms_only: collect_retraining_guides(data)
    if not farms_only:collect_nar_people(data)
    horses=read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus=read_json(ROOT/'data/sources/racing/source-records.json',{})
    from pipelines.racing_pipeline.facilities import read_farm
    curated=read_json(ROOT/'data/sources/racing/overrides.json',{}).get('farms',{})
    farms={}
    for key,horse in corpus.get('horses',{}).items():
        if not horses.get(key,{}).get('cids'):continue
        producer=horse.get('profile_links',{}).get('生産牧場',{})
        match=re.search(r'/breeder/([^/]+)/',producer.get('url',''))
        if match and re.search(r'牧場|農場|フ[ァア]ーム|スタ[ッツ]ド|ノースヒルズ',producer['name']):
            farm_id='farm-'+match[1]
            entry=curated.get(farm_id,{})
            guides={source['url'] for source in [*entry.get('sources',[]),*entry.get('visits',[])]
                    if re.fullmatch(r'https://uma-furusato.com/search_farm/(?:entry-)?\d+\.html',source.get('url',''))}
            if len(guides)==1:farms[farm_id]=(producer['name'],next(iter(guides)))
    data.setdefault('farms',{});data.setdefault('farm_failures',{})
    data['farms']={key:value for key,value in data['farms'].items() if key in farms}
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read_farm,name,url):key for key,(name,url) in farms.items()}
        for future in as_completed(tasks):
            key=tasks[future]
            try:
                item=future.result()
                if item:data['farms'][key]=item
                data['farm_failures'].pop(key,None)
            except Exception as error:data['farm_failures'][key]=str(error)[:150]
    print('farm guide profiles',len(data['farms']),flush=True)
    collect_farm_images(data)
    collect_curated_racing_media(data)
    if farms_only:
        collect_station_visits(data)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    by_name={norm(h['ja']):key for key,h in horses.items() if h.get('cids')}
    collect_jra_hall_horses(data)
    collect_jra_awards(data,by_name)
    url='https://www.keiba.go.jp/about/grandprix_award.html'
    try:
        nar=BeautifulSoup(fetch(url),'html.parser');awards={}
        for table in nar.select('table.award'):
            if text(table.find_previous('h4'))!='表彰馬':continue
            year=re.search(r'(\d{4})年',text(table.find_previous('h3')))
            if not year:continue
            for row in table.select('tr'):
                th,td=row.find('th'),row.find('td')
                if not th or not td:continue
                for raw_name in td.stripped_strings:
                    name=re.sub(r'[（(].*','',raw_name).strip()
                    proto=by_name.get(norm(name))
                    if proto:awards.setdefault(proto,[]).append({'year':year[1],'title':text(th),'institution':'NAR 大奖','age_system':'original','source':url})
        if awards:data['nar_awards']=awards
    except OSError:pass
    courses={'101':'sapporo','102':'hakodate','103':'fukushima','104':'niigata','105':'tokyo','106':'nakayama','107':'chukyo','108':'kyoto','109':'hanshin','110':'kokura'}
    def course_source(entry):
        code,slug=entry;url=f'https://www.jra.go.jp/facilities/race/{slug}/course/'
        soup=BeautifulSoup(fetch(url),'html.parser')
        content=soup.select_one('#main') or soup.select_one('#contents') or soup
        tables=[]
        for table in content.select('table'):
            first=table.find('tr')
            headers=[text(th) for th in first.find_all('th',recursive=False)] if first else []
            if not any('コース' in value or '一周' in value or '直線' in value for value in headers): continue
            heading=table.find('caption') or table.find_previous(['h2','h3','h4','h5'])
            tables.append({'title':text(heading),'headers':headers,'rows':[[text(cell) for cell in row.select('th,td')] for row in table.select('tr')]})
        images=[urljoin(url,img['src']) for img in content.select('img[src]') if 'heimen' in img['src'] or 'course' in img['src'] and 'pic_' in img['src']]
        return code,{'source':url,'tables':tables,'images':images}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for future in as_completed([pool.submit(course_source,item) for item in courses.items()]):
            try:
                code,item=future.result();data['courses'][code]=item
            except Exception as error: print('course source',str(error)[:100])
    collect_jra_people(data)
    collect_jra_retired_people(data)
    if collect_wikipedia_people(data) is not False:
        collect_english_biographies(data)
    collect_retrospective_careers(data)
    collect_jra_course_photos(data)
    collect_nar_course_photos(data)
    collect_operator_course_photos(data)
    collect_wikipedia_course_photos(data)
    collect_overseas_courses(data)
    collect_replays(data)
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print('official hall',len(data['hall']),'courses',len(data['courses']),'people',len(data['people']),'awarded prototypes',len(data['awards']))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--farms-only',action='store_true')
    parser.add_argument('--terms-only',action='store_true')
    parser.add_argument('--nar-people-only',action='store_true')
    parser.add_argument('--jra-people-only',action='store_true')
    parser.add_argument('--replays-only',action='store_true')
    parser.add_argument('--overseas-honors-only',action='store_true')
    parser.add_argument('--overseas-people-only',action='store_true')
    parser.add_argument('--stations-only',action='store_true')
    parser.add_argument('--retired-horses-only',action='store_true')
    parser.add_argument('--hall-people-only',action='store_true')
    parser.add_argument('--retrospective-only',action='store_true')
    parser.add_argument('--courses-only',action='store_true')
    parser.add_argument('--clubs-only',action='store_true')
    parser.add_argument('--biographies-only',action='store_true')
    parser.add_argument('--hall-horses-only',action='store_true')
    options=parser.parse_args()
    collect(options.farms_only,options.terms_only,options.nar_people_only,options.replays_only,options.overseas_honors_only,options.overseas_people_only,options.stations_only,options.retired_horses_only,options.hall_people_only,options.retrospective_only,options.courses_only,options.clubs_only,options.biographies_only,options.hall_horses_only,options.jra_people_only)
