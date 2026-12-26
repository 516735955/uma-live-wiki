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


from contextlib import closing
from datetime import date
import json
import re
import sqlite3
import sys

from pipelines.shared.knowledge_io import ROOT, event_archive
from pipelines.collectors.overseas_programs import trusted_video

from pipelines.builders.update_events import (EVENTS_DIR, apply_additive_program_refresh, atomic_json,
                           main, read_json, refresh_programs)


def fill_radio_schedule(programs, database):
    """Fill only undated ANN GOLD placeholders from published Nippon Broadcasting notices."""
    pending = {row['id']: row for row in programs if row.get('series_id') == 'all-night-nippon-gold'
               and row.get('schedule_status') == 'announced_tba' and not row.get('date')
               and not row.get('cast') and not row.get('sessions')}
    if not pending or not database.is_file():
        return 0
    with closing(sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True, timeout=2)) as db:
        announcements = db.execute("""SELECT p.article_key, v.original_title, v.japanese_text,
                json_extract(v.original, '$.detail.url') FROM public_news_versions p JOIN versions v
                ON v.article_key=p.article_key AND v.revision=p.revision
                WHERE p.article_key GLOB 'update-nippon-broadcast-*'
                AND v.original_title LIKE '%ウマ娘のオールナイトニッポンGOLD%'
                ORDER BY v.created_at DESC LIMIT 12""").fetchall()
    filled = 0
    for key, title, text, url in announcements:
        episode = re.match(r'第(\d+)回は', title)
        if not episode or url != 'https://news.1242.com/article/' + key.rsplit('-', 1)[-1]:
            continue
        row = pending.get(f'all-night-nippon-gold-{int(episode[1]):03d}')
        if not row:
            continue
        fields = dict(re.findall(r'^■([^：\n]+)：(.+)$', text, re.M))
        when = re.fullmatch(r'(\d{4})年(\d{1,2})月(\d{1,2})日（金）22時～24時\s*生放送', fields.get('放送日時', ''))
        if not when:
            continue
        try:
            day = date(*map(int, when.groups()))
        except ValueError:
            continue
        if day.weekday() != 4 or (row.get('scheduled_month') and row['scheduled_month'] != day.isoformat()[:7]):
            continue
        hosts = fields.get('パーソナリティ', '').split('、')
        cast = []
        for host in hosts:
            role_first = re.fullmatch(r'([^、（）]+)役・([^、（）]+)', host)
            name_first = re.fullmatch(r'([^、（）]+)（([^、（）]+)役）', host)
            if role_first:
                cast.append({'name': role_first[2], 'role': role_first[1]})
            elif name_first:
                cast.append({'name': name_first[1], 'role': name_first[2]})
        if len(cast) != len(hosts):
            continue
        if fields.get('アシスタント', '').split('（')[0] == '荘口彰久':
            cast.append({'name': '荘口彰久', 'role': '助理主持', 'person_type': 'external_guest'})
        guest = fields.get('ゲスト', '')
        if guest and guest != '後日発表':
            person = re.fullmatch(r'([^、（）]+)（[^（）]+）', guest)
            if not person:
                continue
            cast.append({'name': person[1], 'role': '嘉宾', 'person_type': 'external_guest'})
        row.update(date=day.isoformat(), broadcast_date=day.isoformat(), broadcast_time='22:00',
                   broadcast_time_zone='Asia/Tokyo', broadcast_time_kind='announced', time_precision='minute',
                   time_source_url=url, end_time='24:00', schedule_status='announced', cast=cast,
                   metadata_status='verified', cast_status='verified', source_kind='official_broadcaster',
                   source_url=url, summary=f'{day.year}年{day.month}月{day.day}日（周五）22:00至24:00（日本时间）直播。'
                   + ('嘉宾将另行公布。' if guest == '後日発表' else ''))
        row.pop('scheduled_month', None)
        row.setdefault('sources', []).insert(0, {'kind': 'official_broadcaster', 'label': '日本放送节目公告', 'url': url})
        del pending[row['id']]
        filled += 1
    return filled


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
    merged = current
    changed = False
    if observed['programs']:
        merged, report = apply_additive_program_refresh(current, {**current, 'programs': observed['programs']})
        changed = bool(report['added_ids'] or report['filled'])
    try:
        radio = fill_radio_schedule(merged['programs'], ROOT / 'data/auto_update/news.sqlite')
    except sqlite3.Error as error:
        errors.append('radio notices: ' + type(error).__name__)
        radio = 0
    if changed or radio:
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
