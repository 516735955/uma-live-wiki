#!/usr/bin/env python3
"""Refresh official program records through the canonical event builder.

This is a discoverable maintenance entry point, not a second crawler. All
matching, preservation, validation, and output logic remains in
``update_events.py``.
"""

from __future__ import annotations

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import sys
import json

from pipelines.shared.knowledge_io import ROOT, event_archive
from pipelines.collectors.overseas_programs import trusted_video

from pipelines.builders.update_events import (EVENTS_DIR, apply_additive_program_refresh, atomic_json,
                           main, read_json, refresh_programs)


def refresh_recent():
    """Merge new observations before the shared runner builds all catalogs."""
    path = EVENTS_DIR / "official-programs.json"
    current = read_json(path)
    snapshot = ROOT / 'data/auto_update/overseas/programs.json'
    if snapshot.is_file():
        observed = refresh_programs(recent=True, portal_only=True)
    else:
        observed = refresh_programs(recent=True)
    errors = observed["errors"]
    if not observed["channel_available"]:
        try:
            archive = read_json(snapshot) if snapshot.is_file() else json.loads(event_archive('official-programs.json'))
            known = {row['id']: row for row in current['programs']}
            # A verified snapshot can correct classification without a new
            # watch-page observation. Let the additive merge protect edits.
            videos = [row for row in archive['programs'] if trusted_video(row)
                      and (row['id'] not in known or row.get('source_kind') == 'official_announcement'
                           or (row.get('metadata_checked_at') and row != known[row['id']]
                               and row['metadata_checked_at'] >= (known[row['id']].get('metadata_checked_at') or 0)))]
            observed['programs'][:0] = videos
            if archive.get('errors'):
                errors.append('incomplete metadata in data-sync')
        except (OSError, ValueError, KeyError, TypeError) as error:
            errors.append('video archive: ' + type(error).__name__)
        if not snapshot.is_file() and not errors:
            errors.append('YouTube unavailable, checked main archive')
    if observed['programs']:
        merged, report = apply_additive_program_refresh(current, {**current, 'programs': observed['programs']})
        if report['added_ids'] or report['filled']:
            merged.setdefault('coverage', {})['records'] = len(merged['programs'])
            atomic_json(path, merged)
    if errors:
        print('programs: %d observations' % len(observed['programs']), *errors[:2])
        print('partial: applied available official program data; %d source issues' % len(errors))
        return 0
    print('programs: %d observations' % len(observed['programs']))
    return 0


if __name__ == "__main__":
    if sys.argv[1:] == ['--recent']:
        raise SystemExit(refresh_recent())
    raise SystemExit(main(["--refresh-programs", *sys.argv[1:]]))
