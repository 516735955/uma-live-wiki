"""Fetch video updates and transport only new, validated artwork."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
import base64
import datetime
import hashlib
import re
import time
from pathlib import Path
from urllib.parse import urlsplit

from pipelines.maintenance.data_sources import MAX_BYTES
from pipelines.shared.knowledge_io import ROOT, read_json, write_json
from pipelines.synchronization.publish_event_sources import source_content


def trusted_video(row):
    video = row.get('video_id', '')
    if not row.get('id') or not row.get('date') or not re.fullmatch(r'[\w-]{11}', video or '', re.ASCII):
        return False
    watch = 'https://www.youtube.com/watch?v=' + video
    if row.get('source_kind') == 'official_announcement':
        return row.get('url') == watch and bool(re.fullmatch(
            r'https://umamusume\.jp/news/detail\?id=\d+', row.get('source_url') or ''))
    return (row.get('source_kind') in {'official_youtube', 'official_external'}
            and (row.get('source_url') or row.get('url')) == watch)


def portal_matches(titles, previous):
    from pipelines.events_pipeline.program_discovery import (
        METADATA_TTL_UPCOMING, _inventory_title, official_news_programs, video_cast_status,
    )
    archived = read_json(ROOT / 'data/sources/events/official-programs.json')['programs']
    # A PakaTube listing confirms the video ID, never its air time. Require a
    # matching dated announcement or an already verified archive entry.
    try:
        announced = official_news_programs(recent=True)
    except (OSError, ValueError):
        announced = []
    matches = []
    for video, title in titles.items():
        evidence = [row for row in [*previous, *archived, *announced]
                    if row.get('video_id') == video and trusted_video(row)]
        if len({(row['id'], row['date']) for row in evidence}) != 1:
            continue
        try:
            date = datetime.date.fromisoformat(evidence[0]['date'])
        except (TypeError, ValueError):
            continue
        if any(_inventory_title(row.get('title', '')) != _inventory_title(title) for row in evidence):
            continue
        # PakaTube prefixes some episode names with the series brand.
        plain = title.removeprefix('「ウマ娘 プリティーダービー」').strip()
        if not any(plain == row.get('title') or title == row.get('source_title') for row in evidence):
            continue
        # An old listing cannot rule out a rescheduled premiere. Require a
        # recent verification or a matching announcement fetched this run.
        row = max(evidence, key=lambda item: item.get('metadata_checked_at') or 0)
        recent = 0 <= time.time() - (row.get('metadata_checked_at') or 0) < METADATA_TTL_UPCOMING
        if date >= datetime.date.today() and not recent and not any(item in announced for item in evidence):
            continue
        # Older exports marked character shorts as awaiting a presenter.
        # Reclassify only previously checked, already aired official videos
        # with matching portal evidence. Preserve the original check time.
        if (date < datetime.date.today() and row.get('source_kind') == 'official_youtube'
                and row.get('series_id') == 'official-special' and row.get('metadata_checked_at')
                and row.get('cast_status') == 'pending' and not row.get('cast')
                and not row.get('manual_fields') and row.get('metadata_status') in (None, 'complete')):
            row = {**row, 'cast_status': video_cast_status(plain, [])}
        if row.get('metadata_status') != 'pending' and row.get('cast_status') not in ('pending', 'partial'):
            matches.append(row)
    return matches


def export_programs(path):
    from pipelines.events_pipeline.program_discovery import _inventory_title, is_official_program_candidate, refresh_programs
    from pipelines.events_pipeline.program_merge import apply_additive_program_refresh
    old = read_json(path, {'programs': []})
    observed = refresh_programs(recent=True, video_only=True)
    if not observed['channel_available']:
        raise RuntimeError('official video feeds unavailable')
    issues = len(observed['errors'])
    for issue in observed['errors'][:6]:
        print('video source:', str(issue).split(': ', 1)[0][:90])
    if observed['missing_metadata']:
        print('metadata unavailable:', sorted(observed['missing_metadata']))
    videos = [row for row in observed['programs'] if trusted_video(row)]
    known = {row.get('video_id') for row in old['programs']}
    titles = {key: title for key, title in observed['portal_titles'].items()
              if key in known or is_official_program_candidate(title)}
    channel = observed.get('channel_titles', {})
    conflicts = {key for key, title in titles.items()
                 if key in channel and _inventory_title(channel[key]) != _inventory_title(title)}
    conflicts.update(row['video_id'] for row in videos if row['video_id'] in titles
                     and _inventory_title(row.get('source_title') or row['title']) != _inventory_title(titles[row['video_id']]))
    if conflicts:
        print('conflicting program titles:', sorted(conflicts))
        issues += len(conflicts)
        videos = [row for row in videos if row['video_id'] not in conflicts]
    observed_ids = {row['video_id'] for row in videos}
    missing = titles.keys() - observed_ids
    fallback = {}
    unresolved = observed['new_candidates'] - observed_ids
    if issues and titles and issues == observed['feed_errors'] + len(observed['missing_metadata']):
        matches = portal_matches({key: titles[key] for key in sorted(missing)}, old['programs']) if missing else []
        matched = {row['video_id'] for row in matches}
        videos.extend(matches)
        unresolved -= matched
        if not unresolved and observed['missing_metadata'] <= matched and matched == missing:
            if observed['feed_errors'] or not matched <= channel.keys():
                fallback = {'fallback': 'pakatube', 'youtube_errors': issues, 'verified_videos': sorted(titles)}
                print('PakaTube listing matched dated sources:', sorted(titles))
            else:
                print('YouTube and PakaTube confirmed dated records:', sorted(matched))
            issues = 0
    if unresolved:
        print('unverified new candidates:', sorted(unresolved))
        issues = max(issues, len(unresolved))
    if not videos and observed['errors'] and not old['programs']:
        raise RuntimeError('no independently verified program observations')
    merged, _ = apply_additive_program_refresh(old, {'programs': videos})
    rows = merged['programs']
    # Keep the verification clock of upcoming broadcasts current even when
    # their content has not changed. Reused rows retain their original time.
    previous = {row['id']: row.get('metadata_checked_at') or 0 for row in old['programs']}
    refreshed = any(row['date'] >= datetime.date.today().isoformat()
                    and (row.get('metadata_checked_at') or 0) - previous.get(row['id'], 0) >= 1800 for row in rows)
    if not refreshed and source_content(rows) == source_content(old['programs']):
        rows = old['programs']
    write_json(path, {'schema_version': 1, 'programs': rows, 'errors': issues, **fallback})
    print('verified video observations:', len(videos), 'retained:', len(rows), 'issues:', issues)


def image_sources(path):
    # Production already owns the historical catalog's originals and previews.
    known = {row.get('image') for row in read_json(ROOT / 'data/generated/events-catalog.json')['events']}
    for row in read_json(path.parent / 'programs.json', {}).get('programs', []):
        for item in [row, *row.get('media', [])]:
            url = item.get('thumbnail') or item.get('image') or ''
            parsed = urlsplit(url)
            if (url not in known and parsed.scheme == 'https'
                    and re.fullmatch(r'(?:i\d*\.ytimg\.com|img\.youtube\.com)', parsed.netloc)):
                known.add(url)
                yield url


def export_images(path):
    from pipelines.synchronization.sync_event_images import encode, fetch
    previous = read_json(path, {}).get('images', {})
    images = dict(previous)
    size = sum(len(entry['data']) + len(key) + 160 for key, entry in images.items())
    errors = 0
    for url in image_sources(path):
        if url in images:
            continue
        try:
            raw = fetch(url)
            encode(raw, 480)
            if len(raw) > 2000000:
                raise ValueError('oversize thumbnail')
            data = base64.b64encode(raw).decode('ascii')
            size += len(data) + len(url) + 160
            if size > MAX_BYTES - 4096:
                errors += 1
                break
            images[url] = {'sha256': hashlib.sha256(raw).hexdigest(), 'data': data}
        except (OSError, ValueError, Warning):
            errors += 1
    write_json(path, {'schema_version': 1, 'images': images, 'errors': errors})
    print('new images:', len(images) - len(previous), 'issues:', errors)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('kind', choices=['programs', 'images'])
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    (export_programs if args.kind == 'programs' else export_images)(args.destination)
