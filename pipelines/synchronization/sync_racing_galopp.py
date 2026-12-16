#!/usr/bin/env python3
"""Supplement missing German starts using links published in the official calendar."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
import json
import re
import unicodedata
from datetime import date
from urllib.parse import urlencode

from pipelines.shared.knowledge_io import ROOT, read_json, read_window, write_text
from pipelines.racing_pipeline.galopp import BASE, calendar, result
from pipelines.racing_pipeline.sources import corrected_career_record, horse_identity
from pipelines.racing_pipeline.netkeiba import horse_key, finishing_status, overseas_local_reference, jra_local_reference
from pipelines.racing_pipeline.transport import fetch
from pipelines.synchronization.sync_knowledge import update_lock

GERMAN_LABELS = {value.casefold() for value in ['独', '独国', 'ドイツ', '德国', '德國', 'Germany', 'GER']}


def norm(value):
    return re.sub(r'\s+|\([A-Z]{2,3}\)', '', unicodedata.normalize('NFKC', str(value or ''))).casefold()


def name_forms(value):
    return {norm(value), *(norm(part) for part in re.findall(r"[A-Za-z][A-Za-z .'-]*", value))} - {''}


def german_course_names(overrides):
    return {key.removeprefix('course-'): {norm(value) for value in
            [key.removeprefix('course-'), course.get('en', ''), course.get('ja', ''), *(course.get('aliases') or [])] if value}
            for key, course in overrides.get('courses', {}).items() if course.get('country') == '德国'}


def parent_pairs(key, original, history, corpus):
    """Keep both parents together from each already accepted horse profile."""
    pairs = []
    jbis = corpus.get('horses', {}).get(key, {}).get('pedigree', [])
    if len(jbis) >= 4: pairs.append([jbis[0].get('name', ''), jbis[3].get('name', '')])
    jra = corpus.get('jra_horses', {}).get(key, {}).get('profile', {})
    pairs.append([jra.get('父', ''), jra.get('母', '')])
    archive = history.get('careers', {}).get(key, {}).get('parents', [])
    if len(archive) == 2: pairs.append([parent.get('name', '') for parent in archive])
    member = corpus.get('netkeiba_entrants', {}).get(horse_key(original.get('netkeiba', '')), {}).get('parents', [])
    by_role = {parent.get('role'): parent.get('name', '') for parent in member}
    if len(member) == 2: pairs.append([by_role.get('父', ''), by_role.get('母', '')])
    pedigree = original.get('jbis_pedigree', [])
    if len(pedigree) >= 4: pairs.append([pedigree[0].get('ja', ''), pedigree[3].get('ja', '')])
    return [pair for pair in pairs if all(pair)]


def pending(originals, history, overrides, catalog, corpus=None):
    corpus = corpus or {}
    course_names = german_course_names(overrides)
    covered = {(key, row['date']) for key, horse in catalog.get('horses', {}).items() for row in horse.get('records', []) if row.get('id')}
    by_jbis = {horse_identity(horse.get('jbis', '')): key for key, horse in originals.items() if horse_identity(horse.get('jbis', ''))}
    by_registered = {horse_key(horse.get('netkeiba', '')): key for key, horse in originals.items() if horse_key(horse.get('netkeiba', ''))}
    races = {**history.get('races', {}), **history.get('supplemental_races', {}),
             **corpus.get('races', {}), **corpus.get('jra_races', {}), **corpus.get('netkeiba_races', {}),
             **{key: race for key, race in overrides.get('races', {}).items() if race.get('entrants')}}
    for race in races.values():
        for row in race['entrants']:
            key = row.get('prototype_id') or by_registered.get(row.get('registered_id')) or by_jbis.get(horse_identity(row.get('horse', {}).get('url', '')))
            if key: covered.add((key, race['date']))
    rows = []
    for key, original in originals.items():
        if not original.get('cids'):
            continue
        archive = history.get('careers', {}).get(key, {})
        updates = overrides.get('horses', {}).get(key, {}).get('career_updates', {})
        # Prefer an entire JRA row, then JBIS, the accepted archive, and member
        # records. Lower-priority rows never supply conflicting individual facts.
        calendars = [corpus.get('jra_horses', {}).get(key, {}).get('records', []),
                     corpus.get('records', {}).get(key, []), archive.get('records', []),
                     corpus.get('netkeiba_records', {}).get(key, []), original.get('races', [])]
        normalized = []
        for calendar in calendars:
            for raw in calendar:
                try: day = date.fromisoformat(str(raw.get('date') or '').replace('.', '-')).isoformat()
                except (TypeError, ValueError): continue
                row = corrected_career_record({**raw, 'date': day}, archive.get('source_url'), updates)
                row = {**row, 'place': finishing_status(str(row.get('place', '')))[0]}
                normalized.append(row)
        references = [row for row in normalized if row.get('race_id') in races]
        selected = {}
        for row in normalized:
            local = overseas_local_reference(row, references) or jra_local_reference(row, references)
            if local: row = {**row, 'reported_date': row['date'], 'date': local['date'].replace('.', '-')}
            try:
                day = date.fromisoformat(row['date']).isoformat()
                field = float(row.get('field') or 0)
                distance = float(row.get('distance') or 0)
            except (TypeError, ValueError): continue
            german = (any(norm(row.get('track')) in aliases for aliases in course_names.values())
                      or norm(row.get('track')) in GERMAN_LABELS or norm(row.get('country')) in GERMAN_LABELS)
            if (not german or day < '1983-01-01'
                    or (key, day) in covered or not field.is_integer() or field <= 0 or distance <= 0
                    or not row.get('name') or not row.get('place') or row['place'] in ['取消', '除外']):
                continue
            selected.setdefault(day, {**row, 'date': day, 'field': int(field), 'distance': distance,
                                      'source_url': row.get('source_url') or row.get('record_source', '')})
        rows.extend((key, row) for row in selected.values())
    return sorted(rows, key=lambda item: (item[1]['date'], item[0]))


def collect(args):
    path = ROOT / 'data/sources/racing/historical-sources.json'
    history = read_json(path, {})
    originals = read_window(ROOT / 'data/sources/horses/horses-details.js')
    overrides = read_json(ROOT / 'data/sources/racing/overrides.json', {})
    corpus = read_json(ROOT / 'data/sources/racing/source-records.json', {})
    course_names = german_course_names(overrides)
    plan = pending(originals, history, overrides, read_json(ROOT / 'data/generated/racing/catalog.json', {}), corpus)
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
                courses = [name for name, aliases in course_names.items() if norm(race['source_course']) in aliases]
                if len(courses) > 1 or norm(race['source_course']) in GERMAN_LABELS:
                    continue
                reported_track = norm(expected.get('track'))
                country_only = not reported_track or reported_track in GERMAN_LABELS
                explicit_track = str(expected.get('track') or '').split('・', 1)
                if len(explicit_track) == 2 and norm(explicit_track[0]) in GERMAN_LABELS:
                    reported_track = norm(explicit_track[1])
                aliases = course_names[courses[0]] if courses else {norm(race['source_course'])}
                if not country_only and reported_track not in aliases:
                    continue
                race['course'] = courses[0] if courses else '独・' + race['source_course']
                race['reported_course'] = expected.get('track', '')
                names = {norm(originals[key].get(field)) for field in ['en', 'ja']}
                parents = parent_pairs(key, originals[key], history, corpus)
                horses = [row for row in race['entrants'] if norm(row['horse']['name']) in names
                          and row['horse'].get('born') == originals[key].get('born') and row['place'] == str(expected['place'])
                          and any(all(name_forms(row.get(field, {}).get('name', '')).intersection(name_forms(pair[index]))
                                      for index, field in enumerate(['sire', 'dam'])) for pair in parents)]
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
