"""Incremental Wikipedia backfill for voice actors and prototype horses."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
from datetime import datetime, timezone
from pathlib import Path

from pipelines.shared.knowledge_io import ROOT, fill_empty, read_json, write_json
from pipelines.synchronization.sync_pedigree_sources import horse_page, normalized

VOICE_FIELDS = ('birthday', 'birthplace', 'agency', 'official_profile')
HORSE_FIELDS = ('en', 'born', 'sex', 'metadata_source_url', 'profile_url')


def collect(name, destination, batch=12):
    from pipelines.events_pipeline.profiles import voice_detail_from_wikipedia
    previous = read_json(destination, {})
    records = previous.get('records', {})
    if name == 'voices':
        details = read_json(ROOT / 'data/sources/events/voice-actor-details.json')['records']
        pending = [(r['lookup_name'], r) for r in details if r.get('lookup_name') and
                   any(not r.get(key) and r.get('field_status', {}).get(key) != 'not_applicable'
                       for key in VOICE_FIELDS)]
    else:
        nodes = read_json(ROOT / 'data/sources/horses/pedigree-source.json')['nodes']
        pending = [(r['id'], r) for r in nodes if r.get('ja') and not r.get('alias_of')
                   and any(not r.get(key) for key in ('born', 'sex', 'en'))]
    # Rotate past unresolvable names instead of spending every run on row one.
    offset = datetime.now(timezone.utc).toordinal() * batch % max(1, len(pending))
    failures = found = 0
    for key, row in (pending[offset:] + pending[:offset])[:batch]:
        try:
            if name == 'voices':
                fresh = voice_detail_from_wikipedia(row.get('name_zh', ''), row.get('name_ja') or key,
                                                    row.get('aliases') or [])
                if fresh.get('sources') and fresh.get('status') == 'complete':
                    records[key] = {**fresh, 'lookup_name': key}
                    found += 1
                elif not fresh.get('sources'):
                    failures += 1
            else:
                facts = horse_page(row['ja'])
                if facts and (not row.get('born') or row['born'] == facts['born']):
                    records[key] = facts
                    found += 1
        except (ValueError, OSError, KeyError, TypeError):
            failures += 1
    if failures and not found and failures == min(batch, len(pending)):
        raise RuntimeError('reference source unavailable')
    write_json(destination, {'schema_version': 1, 'records': records, 'errors': failures})
    print(name, 'verified', found, 'unresolved', failures)


def apply_voices(records):
    from pipelines.events_pipeline.profiles import apply_additive_voice_detail_refresh
    path = ROOT / 'data/sources/events/voice-actor-details.json'
    doc = read_json(path)
    rows = []
    for row in doc['records']:
        key = row.get('lookup_name')
        incoming = records.get(key)
        if not incoming or incoming.get('lookup_name') != key:
            continue
        if any(not row.get(k) and incoming.get(k) for k in VOICE_FIELDS + ('kana',)):
            rows.append(incoming)
    if rows:
        merged = apply_additive_voice_detail_refresh(doc, {'records': rows})
        if len(merged['records']) != len(doc['records']):
            raise ValueError('voice identity mismatch')
        write_json(path, merged)
    return len(rows)


def apply_horses(records):
    path = ROOT / 'data/sources/horses/pedigree-source.json'
    doc = read_json(path)
    changed = 0
    for row in doc['nodes']:
        facts = records.get(row['id'])
        if not facts or not row.get('ja') or normalized(facts.get('ja')) != normalized(row['ja']):
            continue
        if row.get('born') and row['born'] != facts.get('born'):
            continue
        before = dict(row)
        fill_empty(row, {key: facts.get(key) for key in HORSE_FIELDS})
        changed += row != before
    if changed:
        write_json(path, doc)
    return changed


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('collect', 'apply'))
    parser.add_argument('source', choices=('voices', 'horses'))
    parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    if args.command == 'collect':
        collect(args.source, args.archive)
    else:
        apply = apply_voices if args.source == 'voices' else apply_horses
        print(args.source, 'filled', apply(read_json(args.archive)['records']))
