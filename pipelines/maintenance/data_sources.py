"""Source names and input checks shared by GitHub and the active catalog worker."""

import csv
import io
import json
from typing import NamedTuple


class Source(NamedTuple):
    filename: str
    step: str
    interval: int
    collector: tuple[str, ...]


FAST = 600
DAILY = 86400
MAX_BYTES = 12 * 1024 * 1024
SOURCES = {
    'setlists': Source('setlists.csv', 'setlists', FAST, ('auto_setlists.py', '--export-only', '--destination')),
    'programs': Source('programs.json', 'programs', FAST, ('overseas_programs.py', 'programs')),
    'images': Source('images.json', 'event-images', FAST, ('overseas_programs.py', 'images')),
    'voices': Source('voices.json', 'voice-backfill', DAILY, ('overseas_profiles.py', 'collect', 'voices')),
    'horses': Source('horses.json', 'horse-backfill', DAILY, ('overseas_profiles.py', 'collect', 'horses')),
    'venues': Source('venues.json', 'venue-backfill', DAILY, ('overseas_references.py', 'collect', 'venues')),
    'history': Source('history.json', '', DAILY, ('overseas_references.py', 'collect', 'history')),
}


def validate(name, data):
    if not 0 < len(data) <= MAX_BYTES:
        raise ValueError('invalid snapshot length')
    if name == 'setlists':
        from pipelines.synchronization.auto_setlists import checked_export, parse_rows
        checked_export(parse_rows(csv.reader(io.StringIO(data.decode('utf-8-sig')), strict=True)), [])
        return {}
    value = json.loads(data)
    if not isinstance(value, dict):
        raise TypeError('expected a snapshot object')
    key = name if name in ('programs', 'images') else 'records'
    rows = value.get(key)
    if name == 'programs':
        if not isinstance(rows, list) or any(not isinstance(row, dict) or not row.get('id')
                                             or not row.get('date') for row in rows):
            raise ValueError('invalid official program')
    elif not isinstance(rows, dict) or any(not isinstance(row, dict) for row in rows.values()):
        raise ValueError('invalid source records')
    return value
