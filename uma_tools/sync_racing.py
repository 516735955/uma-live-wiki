#!/usr/bin/env python3
"""Collect the public source records used by the racing catalog."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
from pathlib import Path
import re

from racing_pipeline.transport import fetch
from racing_pipeline.sources import parse_horse, parse_record, parse_result, horse_identity
from knowledge_io import write_text

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data' / 'racing'


def write(path, value):
    write_text(path, json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')


def collect(kind, requests, corpus, workers):
    parsers = {'horses': parse_horse, 'records': parse_record, 'races': parse_result}
    failures = corpus.setdefault('failures', {})
    pending = [(key, url) for key, url in requests.items()
               if key not in corpus.setdefault(kind, {}) or
               (kind == 'horses' and 'profile_links' not in corpus[kind][key])]

    def read(item):
        key, url = item
        return key, parsers[kind](fetch(url), url)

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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workers', type=int, default=3)
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--profiles-only', action='store_true')
    args = parser.parse_args()
    source_path = DATA / 'source_records.json'
    corpus = json.loads(source_path.read_text()) if source_path.exists() else {'horses': {}, 'records': {}, 'races': {}}
    raw = (ROOT / 'data' / 'horses_details.js').read_text()
    horses = json.loads(re.sub(r'^\s*window\.\w+\s*=\s*', '', raw).strip().rstrip(';'))
    urls = {key: horse['jbis'] for key, horse in horses.items()
            if str(horse.get('jbis', '')).startswith('https://www.jbis.or.jp/horse/')}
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
    races = {row['race_id']: row['source_url'] for rows in corpus['records'].values() for row in rows if row['race_id']}
    collect('races', races, corpus, min(4, max(1, args.workers)))
    nodes = {horse_identity(row['horse']['url']): row['horse']['url']
             for race in corpus['races'].values() for row in race['entrants']}
    for key, horse in corpus['horses'].items():
        nodes.pop(horse['id'], None)
    collect('horses', nodes, corpus, min(4, max(1, args.workers)))


if __name__ == '__main__':
    main()
