#!/usr/bin/env python3
"""Refresh official program records through the canonical event builder.

This is a discoverable maintenance entry point, not a second crawler. All
matching, preservation, validation, and output logic remains in
``update_events.py``.
"""

from __future__ import annotations

import sys
import re

from update_events import (EVENTS_DIR, apply_additive_program_refresh, atomic_json,
                           fetch_json_url, main, read_json, refresh_programs)


def refresh_recent():
    """Merge new observations before the shared runner builds all catalogs."""
    path = EVENTS_DIR / "official_programs.json"
    current = read_json(path)
    observed = refresh_programs(recent=True)
    errors = observed["errors"]
    if not observed["channel_available"]:
        # The production host may reach the portal but not YouTube. Incorporate
        # new video identities and newer verified metadata independently of code.
        try:
            archive = fetch_json_url("https://raw.githubusercontent.com/516735955/uma-live-wiki/main/data/events/official_programs.json")
            known = {row['id']: row for row in current['programs']}
            def trusted_archive_row(row):
                video_id = str(row.get('video_id') or '')
                source_url = str(row.get('source_url') or row.get('url') or '')
                source_kind = str(row.get('source_kind') or '')
                return (bool(re.fullmatch(r'[A-Za-z0-9_-]{11}', video_id))
                        and source_url == 'https://www.youtube.com/watch?v=' + video_id
                        and source_kind in {'official_youtube', 'official_external'})
            videos = [row for row in archive['programs'] if trusted_archive_row(row) and row.get('id') and row.get('date')
                      and (row['id'] not in known or (row.get('metadata_checked_at') or 0)
                           > (known[row['id']].get('metadata_checked_at') or 0))]
            observed['programs'][:0] = videos
        except (OSError, ValueError, KeyError, TypeError) as error:
            errors.append('video archive: ' + type(error).__name__)
        if not errors:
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
