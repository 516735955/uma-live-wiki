#!/usr/bin/env python3
"""Collect the public source records used by the racing catalog."""
from __future__ import annotations

import argparse
import hashlib
from concurrent.futures import CancelledError, FIRST_COMPLETED, ThreadPoolExecutor, wait
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from threading import Event
from urllib.parse import urljoin, urlsplit
from bs4 import BeautifulSoup

from racing_pipeline.transport import fetch
from racing_pipeline.sources import parse_horse, parse_record, parse_result, horse_identity
from racing_pipeline.netkeiba import horse_key
from racing_pipeline.prizes import published_prizes
from knowledge_io import read_json, write_text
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
    stopped = Event()

    class AccessRestriction(RuntimeError):
        pass

    def access_blocked(error, url):
        if urlsplit(url).hostname not in ['www.jbis.or.jp', 'jbis.or.jp', 'www.jbis.jp', 'jbis.jp']:
            return False
        status = getattr(error, 'code', None) or getattr(error, 'status_code', None)
        status = status or getattr(getattr(error, 'response', None), 'status_code', None)
        return (str(status) in ['401', '403', '429'] or bool(re.search(
            r'\bHTTP(?:/\d(?:\.\d)?|\s+Error)?\s*:?\s*(?:401|403|429)\b|'
            r'\breturned error:\s*(?:401|403|429)\b|'
            r'Source returned an empty access verification page:', str(error), re.I)))

    def read_page(url):
        if stopped.is_set():
            raise CancelledError()
        try:
            return fetch(url)
        except Exception as error:
            if access_blocked(error, url):
                stopped.set()
                raise AccessRestriction(str(error)) from error
            raise

    def read(item):
        key, url = item
        html=read_page(url)
        if kind=='records':
            page=BeautifulSoup(html,'html.parser')
            complete=page.select_one('a[href$="/record/all/"]')
            if complete:
                url=urljoin(url,complete['href']);html=read_page(url)
        return key, parsers[kind](html, url)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        remaining = iter(pending)
        tasks = {}
        index = 0
        blocked_error = None
        def refill():
            while not stopped.is_set() and len(tasks) < workers:
                item = next(remaining, None)
                if item is None:
                    break
                tasks[pool.submit(read, item)] = item
        refill()
        while tasks:
            done, _ = wait(tasks, return_when=FIRST_COMPLETED)
            for task in done:
                key, url = tasks.pop(task)
                try:
                    _, value = task.result()
                    corpus[kind][key] = value
                    failures.pop(kind + ':' + key, None)
                except CancelledError:
                    continue
                except Exception as error:
                    failures[kind + ':' + key] = {'url': url, 'error': str(error)[:250]}
                    if isinstance(error, AccessRestriction):
                        blocked_error = blocked_error or (url, error)
                index += 1
            if stopped.is_set():
                for task in tasks:
                    task.cancel()
            else:
                refill()
            if index % 20 == 0 or not tasks or stopped.is_set():
                corpus['observed_at'] = datetime.now(timezone.utc).isoformat()
                write(DATA / 'source_records.json', corpus)
                print(kind, index, '/', len(pending), 'stored', len(corpus[kind]), 'failures', len(failures), flush=True)
    if blocked_error:
        url, error = blocked_error
        raise RuntimeError('JBIS collection stopped after an access restriction; completed records saved; '
                           + url + ': ' + str(error)[:250]) from error


def jbis_profile_link(url):
    """Accept an explicit JBIS horse page, never another provider's number."""
    parts = urlsplit(str(url or ''))
    return bool(parts.scheme in ['http', 'https'] and parts.hostname and horse_identity(str(url))
                and re.fullmatch(r'/horse/[0-9a-f]+/', parts.path))


def ancestor_roots(originals, corpus, regional=None, historical=None, overrides=None, horse_ids=None):
    """Keep roots fixed to introduced prototypes and accepted full-field runners."""
    selected = {key: horse for key, horse in originals.items()
                if horse.get('cids') and (horse_ids is None or key in horse_ids)}
    roots = {}
    def add(url, name):
        if jbis_profile_link(url):
            roots.setdefault(horse_identity(url), {'url': url, 'name': name, 'depth': 0})
    for horse in selected.values():
        add(horse.get('jbis'), horse.get('ja') or horse.get('en', ''))
    registered = {horse_key(horse.get('netkeiba', '')) for horse in selected.values()} - {''}
    registered.update(corpus.get('jra_horses', {}).get(key, {}).get('id') for key in selected)
    registered.discard(None)
    registered.discard('')
    groups = [corpus.get(kind, {}) for kind in ['races', 'jra_races', 'netkeiba_races']]
    groups += [(regional or {}).get('races', {}), (historical or {}).get('races', {}),
               (historical or {}).get('supplemental_races', {}), (overrides or {}).get('races', {})]
    related = set()
    for key in selected:
        calendars = [corpus.get('records', {}).get(key, []), corpus.get('netkeiba_records', {}).get(key, []),
                     corpus.get('jra_horses', {}).get(key, {}).get('records', []),
                     (regional or {}).get('records', {}).get(key, []),
                     (historical or {}).get('careers', {}).get(key, {}).get('records', []), originals[key].get('races', [])]
        related.update(row['race_id'] for rows in calendars for row in rows if row.get('race_id'))
    for group in groups:
        for race_id, race in group.items():
            if any(row.get('prototype_id') in selected
                   or horse_identity(row.get('horse', {}).get('url', '')) in roots
                   or row.get('registered_id') in registered for row in race.get('entrants', [])):
                related.add(race_id)
    for group in groups:
        for race_id, race in group.items():
            if horse_ids is not None and race_id not in related:
                continue
            for row in race.get('entrants', []):
                horse = row.get('horse', {})
                add(horse.get('url'), horse.get('name', ''))
    return roots


def ancestor_profile_plan(roots, corpus):
    """Plan missing JBIS profiles through three ordered parent generations."""
    profiles = {raw['id']: raw for raw in corpus.get('horses', {}).values()
                if raw.get('id') and raw.get('name') and raw.get('profile')}
    queue = [(identity, item) for identity, item in roots.items()]
    seen = set(roots)
    pending = {}
    for identity, item in queue:
        profile = profiles.get(identity)
        if not profile:
            pending[identity] = item
            continue
        if item['depth'] >= 3:
            continue
        pedigree = profile.get('pedigree', [])
        for index in [0, 3]:
            if index >= len(pedigree):
                continue
            parent = pedigree[index]
            url = parent.get('url', '')
            if not jbis_profile_link(url):
                continue
            parent_id = horse_identity(url)
            if parent_id in seen:
                continue
            seen.add(parent_id)
            queue.append((parent_id, {'url': url, 'name': parent.get('name', ''),
                                     'depth': item['depth'] + 1, 'child_id': identity}))
    failures = corpus.get('failures', {})
    return dict(sorted(pending.items(), key=lambda item: 'horses:' + item[0] in failures))


def collect_ancestor_profiles(originals, corpus, regional, historical, overrides, *, horse_ids=None, limit=80, workers=3, plan=False):
    roots = ancestor_roots(originals, corpus, regional, historical, overrides, horse_ids)
    if plan:
        pending = ancestor_profile_plan(roots, corpus)
        print(json.dumps([{'id': identity, **item} for identity, item in pending.items()][:limit], ensure_ascii=False, indent=2))
        return
    attempted = set()
    while len(attempted) < limit:
        pending = {identity: item['url'] for identity, item in ancestor_profile_plan(roots, corpus).items()
                   if identity not in attempted}
        batch = dict(list(pending.items())[:limit - len(attempted)])
        if not batch:
            break
        collect('horses', batch, corpus, min(3, max(1, workers)))
        attempted.update(batch)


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
    if getattr(args, 'ancestors_only', False):
        return collect_ancestor_profiles(horses, corpus, read_json(DATA/'regional_sources.json', {}),
            read_json(DATA/'historical_sources.json', {}), read_json(DATA/'overrides.json', {}),
            horse_ids=getattr(args, 'horse', None), limit=args.limit or 80, workers=args.workers,
            plan=getattr(args, 'plan', False))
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
    collect_ancestor_profiles(horses, corpus, regional, historical, read_json(DATA/'overrides.json', {}),
        horse_ids=tuple(urls) if getattr(args, 'horse', None) or args.limit else None, workers=args.workers)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workers', type=int, default=3)
    parser.add_argument('--horse', nargs='+', help='Collect selected prototype IDs through the standard source pipeline')
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--profiles-only', action='store_true')
    parser.add_argument('--records-only', action='store_true')
    parser.add_argument('--ancestors-only', action='store_true', help='Collect at most --limit (default 80) missing JBIS root/ancestor profiles through three parent generations')
    parser.add_argument('--plan', action='store_true', help='Show the next --ancestors-only batch without collecting or locking')
    parser.add_argument('--reparse-prizes', action='store_true', help='Reparse published prize conditions from cached pages without network requests')
    parser.add_argument('--managed', action='store_true', help='Called by the updater that already owns the shared update lock')
    args = parser.parse_args()
    if args.plan and not args.ancestors_only:
        parser.error('--plan requires --ancestors-only')
    if args.ancestors_only and (args.profiles_only or args.records_only or args.reparse_prizes or args.limit < 0):
        parser.error('--ancestors-only requires a nonnegative limit and cannot be combined with other collection modes')
    if args.plan or args.managed:
        collect_catalog(args)
    else:
        with update_lock() as owned:
            if not owned:
                raise RuntimeError('A source updater is already running')
            collect_catalog(args)


if __name__ == '__main__':
    main()
