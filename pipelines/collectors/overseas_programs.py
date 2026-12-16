"""Fetch video updates and transport only new, validated artwork."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
import base64
import hashlib
import re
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


def portal_matches(ids):
    from pipelines.events_pipeline.program_discovery import official_news_programs
    archived = read_json(ROOT / 'data/sources/events/official-programs.json')['programs']
    # A PakaTube listing confirms the video ID, never its air time. Require a
    # matching dated announcement or an already verified archive entry.
    try:
        announced = official_news_programs(recent=True)
    except (OSError, ValueError):
        announced = []
    return [row for row in [*archived, *announced] if row.get('video_id') in ids and trusted_video(row)]


def export_programs(path):
    from pipelines.events_pipeline.program_discovery import refresh_programs
    from pipelines.events_pipeline.program_merge import apply_additive_program_refresh
    old = read_json(path, {'programs': []})
    observed = refresh_programs(recent=True, video_only=True)
    if not observed['channel_available']:
        raise RuntimeError('official video feeds unavailable')
    for issue in observed['errors'][:6]:
        print('video source:', str(issue).split(': ', 2)[0][:90])
    videos = [row for row in observed['programs'] if trusted_video(row)]
    if observed['errors'] and observed['portal_videos']:
        missing = observed['portal_videos'] - {row['video_id'] for row in videos}
        matches = portal_matches(missing)
        videos.extend(matches)
        print('verified by PakaTube and dated sources:', len(matches))
    if not videos and observed['errors'] and not old['programs']:
        raise RuntimeError('no independently verified program observations')
    merged, _ = apply_additive_program_refresh(old, {'programs': videos})
    rows = merged['programs']
    if source_content(rows) == source_content(old['programs']):
        rows = old['programs']
    write_json(path, {'schema_version': 1, 'programs': rows, 'errors': len(observed['errors'])})
    print('verified video observations:', len(videos), 'retained:', len(rows), 'issues:', len(observed['errors']))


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
