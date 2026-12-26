"""Cache remote event artwork and bounded local display variants."""
from __future__ import annotations

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import hashlib
import base64
from email.utils import formatdate, parsedate_to_datetime
import io
import json
import os
import tempfile
import sys
import time
import urllib.error
import urllib.request
import urllib.parse
import warnings
from pathlib import Path

from PIL import Image, ImageFile, ImageOps
from pipelines.shared.knowledge_io import bounded_read
from pipelines.media.lossless_webp import encode_lossless

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
CATALOG = DATA / "generated/events-catalog.json"
STATE = DATA / "auto_update" / "event-images.json"
CACHE = ROOT / "media" / "events" / "cache"
Image.MAX_IMAGE_PIXELS = 40_000_000
ImageFile.LOAD_TRUNCATED_IMAGES = False
warnings.filterwarnings("error", category=Image.DecompressionBombWarning)
REFRESH_AFTER_SECONDS = 7 * 24 * 60 * 60


def atomic(path: Path, payload: bytes, *, public: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=path.name + ".", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        if public:
            os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def encode(source: bytes, width: int) -> bytes:
    with Image.open(io.BytesIO(source)) as image:
        image.verify()
    with Image.open(io.BytesIO(source)) as image:
        image.seek(0)
        image = ImageOps.exif_transpose(image).convert("RGBA")
        image.thumbnail((width, width * 8), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        image.save(output, "WEBP", quality=78, method=4)
        return output.getvalue()


def encode_original(source: bytes, source_ext: str) -> tuple[bytes, str, str]:
    """Keep the source bytes unless a PNG has a strictly smaller lossless WebP.

    The original artwork URL is part of the persisted event-image contract.  We
    therefore only change the extension for newly generated PNG entries, and
    never re-encode existing JPEG/other sources or rewrite existing state.
    ``encode_lossless`` verifies the decoded RGBA raster before accepting WebP.
    """
    suffix = (source_ext or "").lower()
    with Image.open(io.BytesIO(source)) as image:
        image_format = (image.format or "").upper()
    if image_format != "PNG" or suffix not in {"", ".png"}:
        return source, suffix or ".img", "keep-original"
    encoded = encode_lossless(source, source_ext=".png")
    if encoded.ext == ".webp" and len(encoded.data) < len(source):
        return encoded.data, ".webp", encoded.strategy
    return source, ".png", encoded.strategy


def fetch(url: str, modified_since: float = 0, original_size: int = 0) -> bytes | None:
    candidates = [url]
    if "i.ytimg.com" in url and "/maxresdefault." in url:
        candidates.append(url.replace("/maxresdefault.", "/hqdefault."))
    last_error = None
    for candidate in candidates:
        request_url = urllib.parse.quote(candidate, safe=":/?&=%#+@;,!$'()*[]~")
        request = urllib.request.Request(request_url, headers={"User-Agent": "UmaLiveWiki/1.0", "Accept": "image/*"})
        if modified_since:
            request.add_header('If-Modified-Since', formatdate(modified_since, usegmt=True))
        try:
            with urllib.request.urlopen(request, timeout=12) as response:
                # Some origins return 200 even when the conditional GET matches.
                # Only compare lengths for an unconverted, uncompressed original.
                modified = response.headers.get('Last-Modified')
                if (modified_since and modified and original_size and not response.headers.get('Content-Encoding')
                        and response.headers.get('Content-Length') == str(original_size)):
                    try:
                        if parsedate_to_datetime(modified).timestamp() <= modified_since:
                            return None
                    except (TypeError, ValueError, OverflowError):
                        pass
                payload = bounded_read(response, limit=8*1024*1024, deadline=time.monotonic()+12)
            break
        except urllib.error.HTTPError as error:
            if modified_since and error.code == 304:
                error.close()
                return None
            last_error = error
            if error.code != 404:
                raise
    else:
        raise last_error
    if len(payload) > 8 * 1024 * 1024:
        raise ValueError("event image too large")
    return payload


def snapshot_images(root):
    path = root / 'data/auto_update/overseas/images.json'
    try:
        return json.loads(path.read_text(encoding='utf-8'))['images']
    except (OSError, ValueError, KeyError):
        return {}


def run(root: Path = ROOT, force: bool = False, event_ids: set[str] | None = None,
        *, missing_only=False, limit=12, budget_seconds=90) -> dict:
    catalog = json.loads((root / "data/generated/events-catalog.json").read_text(encoding="utf-8"))
    state_file = root / "data/auto_update/event-images.json"
    cache = root / "media/events/cache"
    try:
        state = json.loads(state_file.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        state = {"schema_version": 1, "items": {}}
    items = dict(state.get("items") or {})
    errors = dict(state.get('failures') or {})
    source_cache: dict[str, bytes] = {}
    unchanged = set()
    unavailable = {}
    updated = failed = checked = deferred = retained = verified = 0
    candidates = []
    deadline = time.monotonic() + budget_seconds
    overseas = snapshot_images(root)
    def checkpoint():
        payload = {**state, 'items':items, 'failures':errors,
                   'last_run':{'updated':updated,'failed':failed,'deferred':deferred,
                               'retained':retained,'verified':verified}}
        atomic(state_file, (json.dumps(payload,ensure_ascii=False,indent=2)+'\n').encode('utf-8'))
    events = sorted(catalog.get('events',[]),key=lambda event:str(event.get('date') or ''),reverse=True)
    for event in events:
        event_id, source = str(event.get("id") or ""), str(event.get("image") or "")
        if event_ids is not None and event_id not in event_ids:
            continue
        if not event_id or not source.startswith(("http://", "https://")):
            continue
        old = items.get(event_id)
        def cached_file(key: str) -> Path:
            return root / str(old.get(key, "")).lstrip("/")
        if old:
            for key in ("image_url", "hero_image_url", "original_url"):
                file = cached_file(key)
                if file.is_file() and file.resolve().is_relative_to(cache.resolve()):
                    # Existing archives can contain mkstemp's private 0600 mode.
                    # nginx must be able to serve these public image files too.
                    file.chmod(0o644)
        checked_at = float(old.get("checked_at", old.get("fetched_at", 0)) or 0) if old else 0
        complete = bool(old and old.get('source_image') == source and
                        all(cached_file(key).is_file() and cached_file(key).stat().st_size
                            for key in ('image_url','hero_image_url','original_url')))
        youtube = urllib.parse.urlsplit(source).hostname in {'i.ytimg.com', 'i2.ytimg.com', 'i4.ytimg.com', 'img.youtube.com'}
        replaced = source in overseas and complete and overseas[source].get('sha256') != old.get('sha256')
        if not force and complete and not replaced and (youtube or source in overseas or missing_only or (checked_at > 0 and time.time()-checked_at < REFRESH_AFTER_SECONDS)):
            if youtube:
                errors.pop(event_id, None)
            continue
        previous_error = errors.get(event_id,{})
        if source not in overseas and not force and previous_error.get('source_image') == source and previous_error.get('next_at',0)>time.time():
            deferred += 1
            continue
        candidates.append((complete,event))
    # Install verified local bytes before spending the live batch on remote hosts.
    candidates.sort(key=lambda item: (item[1]['image'] not in overseas, item[0]))
    for complete,event in candidates:
        event_id,source=event['id'],event['image']
        if checked>=limit or time.monotonic()>=deadline:
            deferred += 1
            continue
        checked += 1
        try:
            old = items.get(event_id) or {}
            stamp = float(old.get('checked_at') or old.get('fetched_at') or 0)
            reuse = complete and not force and source not in overseas and 0 < stamp < time.time()
            cache_key = (source, old.get('sha256'))
            original = source_cache.get(source)
            if original is None:
                if source in overseas:
                    entry = overseas[source]
                    original = base64.b64decode(entry['data'], validate=True)
                    if len(original) > 2000000 or hashlib.sha256(original).hexdigest() != entry['sha256']:
                        raise ValueError('invalid image snapshot')
                elif source in unavailable:
                    raise OSError(unavailable[source])
                elif not (reuse and cache_key in unchanged):
                    try:
                        if reuse:
                            local = root / old['original_url'].lstrip('/')
                            size = local.stat().st_size if old.get('original_storage', 'keep-original') == 'keep-original' else 0
                            original = fetch(source, stamp, size)
                        else:
                            original = fetch(source)
                    except OSError as error:
                        unavailable[source] = str(error)
                        raise
                if original is not None:
                    source_cache[source] = original
            checksum = hashlib.sha256(original).hexdigest() if original is not None else None
            if reuse and (original is None or checksum == old.get('sha256')):
                if old.get('sha256'):
                    unchanged.add(cache_key)
                old['checked_at'] = time.time()
                errors.pop(event_id, None)
                verified += 1
                checkpoint()
                continue
            digest = checksum[:16]
            source_key = hashlib.sha256(source.encode("utf-8")).hexdigest()[:32]
            source_name = Path(source.split("?", 1)[0]).suffix.lower()
            original_bytes, original_ext, original_strategy = encode_original(original, source_name)
            original_path = cache / f"{source_key}-{digest}-original{original_ext}"
            small_path = cache / f"{source_key}-{digest}-480.webp"
            hero_path = cache / f"{source_key}-{digest}-960.webp"
            # Generate and validate every representation before replacing any file.
            small = encode(original, 480)
            hero = encode(original, 960)
            atomic(original_path, original_bytes, public=True)
            atomic(small_path, small, public=True)
            atomic(hero_path, hero, public=True)
            items[event_id] = {"source_image": source, "image_url": "/media/events/cache/" + small_path.name, "hero_image_url": "/media/events/cache/" + hero_path.name, "original_url": "/media/events/cache/" + original_path.name, "sha256": checksum, "original_format": original_ext.lstrip("."), "original_storage": original_strategy}
            items[event_id]["checked_at"] = time.time()
            errors.pop(event_id,None)
            updated += 1
        except Exception as error:
            if complete and source in unavailable and not force and event_ids is None:
                retained += 1
            else:
                failed += 1
            previous = errors.get(event_id,{})
            count = min(9,previous.get('attempts',0)+1) if previous.get('source_image')==source else 1
            errors[event_id]={'source_image':source,'error':str(error)[:250],'attempts':count,
                              'checked_at':time.time(),'next_at':time.time()+min(7*86400,3600*2**(count-1))}
            print(f"event image retained: {event_id}: {error}")
        checkpoint()
    checkpoint()
    return {"updated": updated, "failed": failed, "deferred":deferred, "retained": retained,
            "verified": verified, "total": len(items)}


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--missing-only", action="store_true", help="reuse complete cached artwork during publication")
    parser.add_argument("--limit", type=int, default=12)
    parser.add_argument("--event-id", action="append", help="refresh only the selected event or parent IDs")
    args = parser.parse_args()
    result = run(force=args.force, event_ids=set(args.event_id) if args.event_id else None,
                 missing_only=args.missing_only, limit=max(1,args.limit))
    print('partial: ' if result['retained'] else '', json.dumps(result, ensure_ascii=False), sep='')
    # Routine runs intentionally process a bounded batch. Explicit refreshes
    # and publication prefetch still report unfinished requested artwork.
    raise SystemExit(bool(result['failed'] or (result['deferred'] and (args.missing_only or args.event_id))))
