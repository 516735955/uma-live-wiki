#!/usr/bin/env python3
"""Discover registered French careers and collect their observed complete results."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
import hashlib
import json
import re
import subprocess
from datetime import date

from pipelines.shared.knowledge_io import ROOT, read_json, read_window, write_text
from pipelines.racing_pipeline.france_galop import career, norm, result, search
from pipelines.synchronization.sync_knowledge import update_lock

DESTINATION = ROOT / 'data/sources/racing/historical-sources.json'
CACHE = ROOT / 'data/horses_cache/france-galop'
HELPER = ROOT / 'pipelines/collectors/fetch-france-galop-browser.js'
READY = ROOT / 'data/auto_update/france-galop-browser/.session-ready'


def cached(key):
    path = CACHE / (hashlib.sha1(key.encode()).hexdigest()[:16] + '.txt')
    return path.read_text(encoding='utf-8') if path.exists() else ''


def fetch_pages(requests, args):
    if not requests or args.cache_only:
        return
    completed = subprocess.run(['node', str(HELPER), *(['--refresh'] if args.refresh else [])],
        input=json.dumps(requests), text=True, encoding='utf-8', capture_output=True, cwd=ROOT,
        timeout=max(90, len(requests) * 100 + 30), check=False)
    for line in completed.stdout.splitlines():
        if line in ['France Galop page cached', 'France Galop search cached']:
            print(line, flush=True)
    if completed.returncode:
        diagnostic = re.search(r'France Galop collection stopped during ([a-z ]+) \((timeout|source unavailable|browser closed|page crashed|ambiguous selector|ERR_[A-Z_]+)\)', completed.stderr)
        detail = ' during ' + diagnostic[1] + ' (' + diagnostic[2] + ')' if diagnostic else ''
        raise RuntimeError('France Galop collection stopped' + detail + '; existing cached pages remain available')


def parent_names(key, original, history, pedigree):
    nodes = {row['id']: row for row in pedigree['nodes']}
    node = nodes.get(key)
    if not node:
        candidates = [row for row in nodes.values() if row.get('born') == original.get('born')
                      and norm(row.get('en', '')) == norm(original.get('en', ''))]
        node = candidates[0] if len(candidates) == 1 else None
    if node:
        parents = [nodes.get(node.get('parents', {}).get(field), {}) for field in ['sire', 'dam']]
        if all(parent.get('en') for parent in parents):
            return [parent['en'] for parent in parents]
    parents = history.get('careers', {}).get(key, {}).get('parents', [])
    return [parent['name'] for parent in parents] if len(parents) == 2 else []


def matches(profile, original, parents):
    return (norm(profile['name']) == norm(original.get('en', '')) and profile['born'] == original.get('born')
            and len(parents) == 2 and all(norm(profile['parents'][index]['name']) == norm(name)
                                         for index, name in enumerate(parents)))


def collect(args):
    originals = read_window(ROOT / 'data/sources/horses/horses-details.js')
    history = read_json(DESTINATION, {})
    pedigree = read_json(ROOT / 'data/sources/horses/pedigree-source.json', {})
    catalog = read_json(ROOT / 'data/generated/racing/catalog.json', {})
    profiles = history.setdefault('france_galop_horses', {})
    selected = {key: original for key, original in originals.items() if original.get('cids') and original.get('en')
                and (not args.horse or key in args.horse)}
    if args.plan:
        print(json.dumps([{'horse': key, 'name': original['en'], 'profile': profiles.get(key, {}).get('source_url', ''),
                           'french_starts': len(profiles.get(key, {}).get('records', []))} for key, original in selected.items()], ensure_ascii=False, indent=2))
        return
    if not args.cache_only and not READY.exists():
        print('France Galop member collection is not configured; public sources continue')
        return
    failures = history.setdefault('france_galop_failures', {})
    checked = history.setdefault('france_galop_checked_at', {})
    def due(key):
        previous = date.fromisoformat(checked[key]) if checked.get(key) else None
        return previous is None or (date.today() - previous).days >= (1 if key in profiles else 30)
    work = sorted([(key, original) for key, original in selected.items()
                   if args.refresh or args.horse or args.cache_only or due(key)],
                  key=lambda item: checked.get(item[0], ''))[:args.limit]
    searches = [{'search': original['en']} for key, original in work if key not in profiles]
    source_error = ''
    try:
        fetch_pages(searches, args)
    except RuntimeError as error:
        source_error = str(error)
        print(str(error), flush=True)
    urls = {}
    for key, original in work:
        candidates = [profiles[key]['source_url']] if key in profiles else search(cached('search:' + original['en']), original['en'], original['born'])
        if len(candidates) == 1:
            urls[key] = candidates[0]
        else:
            failures[key] = 'No unique registered name and birth year in French search'
            if cached('search:' + original['en']):
                checked[key] = date.today().isoformat()
    try:
        fetch_pages(list(urls.values()), args)
    except RuntimeError as error:
        source_error = str(error)
        print(str(error), flush=True)
    results = []
    for key, url in urls.items():
        try:
            profile = career(cached(url), url)
            registered = search(cached('search:' + originals[key]['en']), originals[key]['en'], originals[key]['born'])
            if url not in registered:
                raise ValueError('French registration search does not confirm this name, year and profile URL')
            if profile['born'] != originals[key]['born']:
                history.setdefault('profile_conflicts', {})[key + ':france-galop'] = {
                    'field': 'birthdate', 'primary_value': originals[key].get('birthdate'),
                    'primary_source': originals[key].get('jbis') or originals[key].get('netkeiba'),
                    'secondary_value': profile['reported_birthdate'], 'secondary_source': url,
                    'identity_basis': 'registered search name and year, detail name and both parents'}
                profile.update(reported_born=profile['born'], born=originals[key]['born'], birth_year_source='registered-search')
            parents = parent_names(key, originals[key], history, pedigree)
            if not matches(profile, originals[key], parents):
                checked[key] = date.today().isoformat()
                if any(norm(parent['name']) in ['merenonreferencee', 'perenonreference'] for parent in profile['parents']):
                    raise ValueError('France Galop does not publish both registered parents; existing identity is retained')
                raise ValueError('French name, birth year and both parents do not match the registered identity')
            old_rows = {row['source_url']: row for row in profiles.get(key, {}).get('records', [])}
            for row in profile['records']:
                if old_rows.get(row['source_url'], {}).get('race_id'):
                    row['race_id'] = old_rows[row['source_url']]['race_id']
            profiles[key] = profile
            checked[key] = date.today().isoformat()
            failures.pop(key, None)
            for row in profile['records']:
                if row['place'] in ['取消', '除外']:
                    continue
                established = next((item for item in catalog.get('horses', {}).get(key, {}).get('records', [])
                                    if item['date'] == row['date'] and item.get('id')), None)
                if established:
                    row['race_id'] = established['id']
                    if (args.cache_only or args.refresh) and history.get('supplemental_races', {}).get(established['id'], {}).get('source_type') == 'france-galop' and row.get('result_available'):
                        results.append((key, row))
                elif not row.get('race_id') and row.get('result_available'):
                    results.append((key, row))
        except (ValueError, AttributeError) as error:
            failures[key] = str(error)
    write_text(DESTINATION, json.dumps(history, ensure_ascii=False, separators=(',', ':')) + '\n')
    try:
        fetch_pages(list(dict.fromkeys(row['source_url'] for _, row in results[:args.limit])), args)
    except RuntimeError as error:
        source_error = str(error)
        print(str(error), flush=True)
    for key, row in results[:args.limit]:
        try:
            if not cached(row['source_url']):
                continue
            legacy = next((item for item in history.get('careers', {}).get(key, {}).get('records', []) if item['date'] == row['date']), {})
            expected = {**row, **{field: legacy[field] for field in ['name', 'track', 'field', 'surface', 'condition'] if legacy.get(field)}}
            expected['additional_sources'] = [{'label': 'France Galop 登记赛绩', 'url': profiles[key]['source_url']}]
            if legacy.get('source_url'):
                expected['additional_sources'].append({'label': '优骏足迹 · 生涯与比赛条件', 'url': legacy['source_url']})
            race = result(cached(row['source_url']), row['source_url'], expected)
            own = [entrant for entrant in race['entrants'] if norm(entrant['horse']['name']) == norm(originals[key]['en'])
                   and entrant['horse'].get('born') == originals[key]['born']
                   and all(norm(entrant[field]['name']) == norm(profiles[key]['parents'][index]['name'])
                           for index, field in enumerate(['sire', 'dam']))]
            if len(own) != 1 or own[0]['place'] != row['place']:
                raise ValueError('French result does not match the registered horse and official career placing')
            own[0]['prototype_id'] = key
            registered = re.search(r'/horse/([\da-z]+)/', originals[key].get('netkeiba', ''))
            if registered:
                own[0]['registered_id'] = registered[1]
            own[0]['horse']['url'] = originals[key].get('jbis') or own[0]['horse']['url']
            if legacy and str(legacy['place']) != row['place']:
                history.setdefault('result_conflicts', {})[key + ':' + row['date']] = {
                    'secondary_place': legacy['place'], 'secondary_source': legacy.get('source_url'),
                    'official_place': row['place'], 'official_source': row['source_url']}
            if legacy:
                legacy.update(place=row['place'], race_id=race['id'], name=race['name'])
            history.setdefault('supplemental_races', {})[race['id']] = race
            row['race_id'] = race['id']
            failures.pop(row['source_url'], None)
        except (ValueError, RuntimeError, AttributeError) as error:
            failures[row['source_url']] = str(error)
        write_text(DESTINATION, json.dumps(history, ensure_ascii=False, separators=(',', ':')) + '\n')
    print('France Galop registered careers', len(profiles), 'complete results', sum(race.get('source_type') == 'france-galop'
          for race in history.get('supplemental_races', {}).values()), flush=True)
    if source_error:
        raise RuntimeError(source_error)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--login', action='store_true')
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--managed', action='store_true')
    parser.add_argument('--cache-only', action='store_true')
    parser.add_argument('--refresh', action='store_true')
    parser.add_argument('--limit', type=int, default=12)
    parser.add_argument('--horse', nargs='+')
    args = parser.parse_args()
    if args.limit < 1:
        parser.error('--limit must be positive')
    if args.login:
        subprocess.run(['node', str(HELPER), '--login'], cwd=ROOT, check=True)
    elif args.plan or args.managed:
        collect(args)
    else:
        with update_lock() as owned:
            if not owned:
                raise RuntimeError('A source updater is already running')
            collect(args)
