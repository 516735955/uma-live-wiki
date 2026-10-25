#!/usr/bin/env python3
"""Collect the public source records used by the racing catalog."""
from __future__ import annotations

import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from bs4 import BeautifulSoup

from racing_pipeline.transport import fetch
from racing_pipeline.sources import parse_horse, parse_record, parse_result, horse_identity
from racing_pipeline.prizes import published_prizes
from knowledge_io import write_text
from sync_knowledge import update_lock

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data' / 'racing'


def write(path, value):
    write_text(path, json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')


def collect(kind, requests, corpus, workers):
    parsers = {'horses': parse_horse, 'records': parse_record, 'races': parse_result}
    failures = corpus.setdefault('failures', {})
    pending = [(key, url) for key, url in requests.items()
               if key not in corpus.setdefault(kind, {}) or
               kind == 'records' or
               (kind == 'horses' and (not key.isdigit() or 'profile_links' not in corpus[kind][key]))]

    def read(item):
        key, url = item
        html=fetch(url)
        if kind=='records':
            page=BeautifulSoup(html,'html.parser')
            complete=page.select_one('a[href$="/record/all/"]')
            if complete:
                url=urljoin(url,complete['href']);html=fetch(url)
        return key, parsers[kind](html, url)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        tasks = {pool.submit(read, item): item for item in pending}
        for index, task in enumerate(as_completed(tasks), 1):
            key, url = tasks[task]
            try:
                _, value = task.result()
                corpus[kind][key] = value
                failures.pop(kind + ':' + key, None)
            except Exception as error:
                failures[kind + ':' + key] = {'url': url, 'error': str(error)[:250]}
            if index % 20 == 0 or index == len(tasks):
                corpus['observed_at'] = datetime.now(timezone.utc).isoformat()
                write(DATA / 'source_records.json', corpus)
                print(kind, index, '/', len(tasks), 'stored', len(corpus[kind]), 'failures', len(failures), flush=True)


def reparse_prizes():
    from knowledge_io import read_json
    cache = ROOT / 'data' / 'horses_cache'
    parsed = {}
    updated = missing = 0
    for filename, groups in [
        ('source_records.json', ['races', 'jra_races']),
        ('regional_sources.json', ['races']),
        ('historical_sources.json', ['races', 'supplemental_races']),
    ]:
        path = DATA / filename
        corpus = read_json(path, {})
        changed = False
        for group in groups:
            for race in corpus.get(group, {}).values():
                url = race.get('source_url', '')
                if not url:
                    continue
                if url not in parsed:
                    candidates = [url, url.replace('.jbis.jp/', '.jbis.or.jp/')]
                    snapshot = next((cache / (hashlib.sha1(candidate.encode()).hexdigest()[:16] + '.txt')
                                     for candidate in candidates
                                     if (cache / (hashlib.sha1(candidate.encode()).hexdigest()[:16] + '.txt')).exists()), None)
                    parsed[url] = published_prizes(snapshot.read_text(), url) if snapshot else None
                schedules = parsed[url]
                if schedules is None:
                    missing += 1
                elif schedules and race.get('published_prizes') != schedules:
                    race['published_prizes'] = schedules
                    changed = True
                    updated += 1
        if changed:
            write(path, corpus)
    print('Published prizes updated', updated, 'cached pages', len(parsed), 'missing snapshots', missing)


def collect_catalog(args):
    if getattr(args, 'reparse_prizes', False):
        return reparse_prizes()
    source_path = DATA / 'source_records.json'
    corpus = json.loads(source_path.read_text()) if source_path.exists() else {'horses': {}, 'records': {}, 'races': {}}
    raw = (ROOT / 'data' / 'horses_details.js').read_text()
    horses = json.loads(re.sub(r'^\s*window\.\w+\s*=\s*', '', raw).strip().rstrip(';'))
    urls = {key: horse['jbis'] for key, horse in horses.items()
            if str(horse.get('jbis', '')).startswith('https://www.jbis.or.jp/horse/')}
    if getattr(args, 'horse', None):
        urls = {key: url for key, url in urls.items() if key in args.horse}
    for key in list(corpus.get('failures', {})):
        if key.startswith(('horses:', 'records:')) and 'tbheritage.com' in corpus['failures'][key]['url']:
            del corpus['failures'][key]
    if args.limit:
        urls = dict(list(urls.items())[:args.limit])
    collect('horses', urls, corpus, min(4, max(1, args.workers)))
    if args.profiles_only:
        return
    records = {key: url.rstrip('/') + '/record/' for key, url in urls.items()}
    collect('records', records, corpus, min(4, max(1, args.workers)))
    if args.records_only:return
    from knowledge_io import read_json
    regional=read_json(DATA/'regional_sources.json',{})
    historical=read_json(DATA/'historical_sources.json',{})
    covered=set(corpus.get('jra_races',{}))|set(regional.get('races',{}))|set(historical.get('races',{}))|set(historical.get('supplemental_races',{}))
    races = {row['race_id']: row['source_url'] for key, rows in corpus['records'].items()
             if not getattr(args, 'horse', None) or key in urls for row in rows if row['race_id']}
    races={key:url for key,url in races.items() if key not in covered}
    collect('races', races, corpus, min(4, max(1, args.workers)))
    selected_ids = {horse_identity(url) for url in urls.values()}
    nodes = {horse_identity(row['horse']['url']): row['horse']['url']
             for race in corpus['races'].values()
             if not getattr(args, 'horse', None) or any(horse_identity(row['horse']['url']) in selected_ids for row in race['entrants'])
             for row in race['entrants']}
    for horse in corpus['horses'].values():
        nodes.pop(horse['id'], None)
    collect('horses', nodes, corpus, min(4, max(1, args.workers)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workers', type=int, default=3)
    parser.add_argument('--horse', nargs='+', help='Collect selected prototype IDs through the standard source pipeline')
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--profiles-only', action='store_true')
    parser.add_argument('--records-only', action='store_true')
    parser.add_argument('--reparse-prizes', action='store_true', help='Reparse published prize conditions from cached pages without network requests')
    parser.add_argument('--managed', action='store_true', help='Called by the updater that already owns the shared update lock')
    args = parser.parse_args()
    if args.managed:
        collect_catalog(args)
    else:
        with update_lock() as owned:
            if not owned:
                raise RuntimeError('A source updater is already running')
            collect_catalog(args)


if __name__ == '__main__':
    main()
