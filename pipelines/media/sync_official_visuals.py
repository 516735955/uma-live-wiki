"""Publish the original character illustrations from the official directory."""

if __name__ == '__main__' and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from PIL import Image

from pipelines.media.sync_character_assets import (
    DEFAULT_OUTPUT_ROOT, atomic_write_bytes, build_manifest_summary, file_lock,
    http_get, load_json, save_json, utc_now_iso,
)
from pipelines.shared.knowledge_io import ROOT, read_window
from pipelines.synchronization.sync_character_sources import OFFICIAL, fetch_official


LABELS = {
    '制服': ('uniform', 'Tracen Academy Uniform (Full Body)'),
    '勝負服': ('racewear', 'Racing Outfit (Full Body)'),
    '原案': ('design', 'Original Design'),
    'STARTING FUTURE': ('stage', 'Starting Future (Full Body)'),
    '': ('portrait', 'Official Portrait (Full Body)'),
}


def visuals(page, owners):
    script = BeautifulSoup(page, 'html.parser').select_one('#__NUXT_DATA__')
    values = json.loads(script.get_text())
    result = {}
    for item in values:
        if not isinstance(item, dict) or not {'id', 'category', 'visual', 'cv'} <= item.keys():
            continue
        owner = values[item['id']]
        if owner not in owners or not re.fullmatch('[a-z0-9_-]+', owner):
            continue
        for index in values[item['visual']]:
            visual = values[index]
            name = values[visual['name']]
            label = BeautifulSoup(values[name['title']], 'html.parser').get_text(' ', strip=True) if name else ''
            if label not in LABELS:
                print('Unclassified official visual:', owner, label[:60])
                continue
            kind, caption = LABELS[label]
            image = values[visual['image']]
            url = values[image['url']]
            parsed = urlsplit(url)
            if (parsed.scheme != 'https' or parsed.netloc != 'images.microcms-assets.io'
                    or not parsed.path.lower().endswith('.png') or parsed.query):
                raise ValueError('Unexpected official image source for ' + owner)
            key = f'official:{owner}:{kind}'
            if key in result and result[key]['source_url'] != url:
                raise ValueError('Ambiguous official visual for ' + owner)
            result[key] = dict(source='official', source_type='visual', source_key=key,
                               source_url=url, source_file=Path(parsed.path).name,
                               category='stand', char_ids=[owner], caption=caption,
                               asset_stem='', visual_kind=kind,
                               width=values[image['width']], height=values[image['height']])
    if not result:
        raise ValueError('No official illustrations matched the character index')
    return result


def download(root, row):
    raw = http_get(row['source_url'], timeout=35, retries=3)
    with Image.open(BytesIO(raw)) as image:
        if image.format != 'PNG' or image.size != (row['width'], row['height']):
            raise ValueError('Unexpected image type or size')
        image.load()
        alpha = image.convert('RGBA').getchannel('A')
        if not alpha.getbbox():
            raise ValueError('Empty official image')
        transparent = alpha.getextrema()[0] == 0
    owner = row['char_ids'][0]
    digest = sha256(raw).hexdigest()
    path = f"chars/{owner}/stand/official-{row['visual_kind']}-{digest[:12]}.png"
    atomic_write_bytes(root / path, raw)
    return dict(row, path=path, format='png', orig_format='png', source_mime='image/png',
                strategy='original', transparent=transparent, sha256=digest,
                bytes=len(raw), orig_bytes=len(raw), source_bytes=len(raw), updated_at=utc_now_iso())


def sync(root, workers):
    owners = {x['id'] for x in read_window(ROOT / 'data/sources/characters/character-index-data.js')}
    desired = visuals(fetch_official(OFFICIAL), owners)
    path = root / 'manifest.json'
    current = load_json(path, {})['entries']
    by_url = {(x['char_ids'][0], x['source_url']): x for x in current.values()
              if x.get('source') == 'official' and x.get('char_ids')}
    pending = []
    for row in desired.values():
        old = by_url.get((row['char_ids'][0], row['source_url']))
        if (old and old.get('strategy') == 'original' and old.get('visual_kind') == row['visual_kind']
                and (root / old['path']).is_file() and (root / old['path']).stat().st_size == old['bytes']):
            continue
        pending.append(row)
    print(f'Official directory: {len(desired)} images, {len(pending)} pending', flush=True)
    failed = []
    updates = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = {pool.submit(download, root, row): row for row in pending}
        for n, future in enumerate(as_completed(jobs), 1):
            row = jobs[future]
            try:
                updates[row['source_key']] = future.result()
            except (OSError, RuntimeError, ValueError) as exc:
                failed.append(row['source_key'])
                print(row['source_key'], type(exc).__name__, str(exc)[:110], flush=True)
            if n % 50 == 0:
                print(f'Checked {n}/{len(pending)}', flush=True)
    if updates:
        with file_lock(root / '.sync.lock') as locked:
            if not locked:
                raise RuntimeError('Gallery is busy, retry required')
            manifest = load_json(path, {})
            entries = manifest['entries']
            for key, row in updates.items():
                old = by_url.get((row['char_ids'][0], row['source_url'])) or current.get(key)
                if old and old['path'] != row['path']:
                    row['previous_path'] = old['path']
                if old and old.get('source_key') != key and entries.get(old['source_key']) == old:
                    del entries[old['source_key']]
                entries[key] = row
            manifest.update(summary=build_manifest_summary(entries), updated_at=utc_now_iso())
            save_json(path, manifest)
    print('Updated', len(updates), 'failed', len(failed),
          dict(Counter(x['visual_kind'] for x in updates.values())))
    return bool(failed)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workers', choices=(1, 2, 3), default=1, type=int)
    parser.add_argument('--output-root', type=Path, default=DEFAULT_OUTPUT_ROOT)
    args = parser.parse_args()
    raise SystemExit(sync(args.output_root, args.workers))
