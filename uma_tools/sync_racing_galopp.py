#!/usr/bin/env python3
"""Supplement missing German starts using links published in the official calendar."""
import argparse
import json
import re
import unicodedata
from urllib.parse import urlencode

from knowledge_io import ROOT, read_json, read_window, write_text
from racing_pipeline.galopp import BASE, calendar, result
from racing_pipeline.sources import horse_identity
from racing_pipeline.transport import fetch
from sync_knowledge import update_lock


def norm(value):
    return re.sub(r'\s+|\([A-Z]{2,3}\)', '', unicodedata.normalize('NFKC', str(value or ''))).casefold()


def name_forms(value):
    return {norm(value), *(norm(part) for part in re.findall(r"[A-Za-z][A-Za-z .'-]*", value))} - {''}


def pending(originals, history, overrides, catalog):
    countries = {norm(key.removeprefix('course-')): row.get('country') for key, row in overrides.get('courses', {}).items()}
    covered = {(key, row['date']) for key, horse in catalog.get('horses', {}).items() for row in horse.get('records', []) if row.get('id')}
    covered.update((row['prototype_id'], race['date']) for race in history.get('supplemental_races', {}).values()
                   for row in race['entrants'] if row.get('prototype_id'))
    rows = []
    for key, profile in history.get('careers', {}).items():
        if not originals.get(key, {}).get('cids'):
            continue
        for row in profile['records']:
            if countries.get(norm(row['track'])) != '德国' or row['date'] < '1983-01-01' or (key, row['date']) in covered or not row.get('field'):
                continue
            rows.append((key, row))
    return sorted(rows, key=lambda item: (item[1]['date'], item[0]))


def collect(args):
    path = ROOT / 'data/racing/historical_sources.json'
    history = read_json(path, {})
    originals = read_window(ROOT / 'data/horses_details.js')
    overrides = read_json(ROOT / 'data/racing/overrides.json', {})
    plan = pending(originals, history, overrides, read_json(ROOT / 'data/racing/catalog.json', {}))
    if args.plan:
        print(json.dumps([{'horse': key, **row} for key, row in plan], ensure_ascii=False, indent=2))
        return
    saved = 0
    for key, expected in plan[:args.limit]:
        day = expected['date']
        query = {'jahr': day[:4], 'land': 8, 'ort': '', 'von_submit': day.replace('-', '/'),
                 'bis_submit': day.replace('-', '/'), 'laengevon': 1000, 'laengebis': 6800}
        calendar_url = BASE + '/gr/renntage/rennkalender.php?' + urlencode(query)
        try:
            matched = []
            for entry in calendar(fetch(calendar_url), day):
                if entry['field'] != expected['field'] or entry['distance'] != expected['distance']:
                    continue
                race = result(fetch(entry['url']), entry['url'], {**expected, 'number': entry['number']})
                names = {norm(originals[key].get(field)) for field in ['en', 'ja']}
                parents = history['careers'][key].get('parents', [])
                horses = [row for row in race['entrants'] if norm(row['horse']['name']) in names
                          and row['horse'].get('born') == originals[key].get('born') and row['place'] == str(expected['place'])
                          and len(parents) == 2 and all(name_forms(row.get(field, {}).get('name', '')).intersection(name_forms(parents[index]['name']))
                                                       for index, field in enumerate(['sire', 'dam']))]
                if len(horses) != 1:
                    continue
                horses[0].update(prototype_id=key)
                horses[0]['horse']['url'] = originals[key].get('jbis', '')
                assert horse_identity(horses[0]['horse']['url'])
                matched.append(race)
            if len(matched) != 1:
                raise ValueError('A unique full field with matching name, birth year, parents and placing was not found')
            race = matched[0]
            history.setdefault('supplemental_races', {})[race['id']] = race
            history.setdefault('failures', {}).pop(calendar_url, None)
            saved += 1
        except Exception as error:
            history.setdefault('failures', {})[calendar_url] = str(error)[:200]
            print(key, day, str(error)[:160], flush=True)
        write_text(path, json.dumps(history, ensure_ascii=False, separators=(',', ':')) + '\n')
    print('German full results saved', saved, 'pending careers', len(plan), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--limit', type=int, default=12)
    parser.add_argument('--plan', action='store_true')
    parser.add_argument('--managed', action='store_true')
    args = parser.parse_args()
    if args.limit < 1:
        parser.error('--limit must be positive')
    if args.plan or args.managed:
        collect(args)
    else:
        with update_lock() as owned:
            if not owned:
                raise RuntimeError('A source updater is already running')
            collect(args)
