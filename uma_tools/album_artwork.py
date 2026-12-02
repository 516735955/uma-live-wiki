"""Store one high-resolution master per release, shared by its track listings."""
from io import BytesIO
import os
from pathlib import Path
import re
import tempfile
import urllib.request

from PIL import Image, ImageOps


def store_cover(root, album, source):
    if not source.startswith('https://') or not re.fullmatch(r'[A-Za-z0-9_-]+', album.get('id', '')):
        return False
    old = album.get('cover') or ''
    name = album['id'] + '.webp'
    if re.fullmatch(r'/album_covers/[\w.-]+\.webp', old) and 'placeholder' not in old:
        name = old.rsplit('/', 1)[1]
    target = Path(root, 'album_covers', name)
    if album.get('cover_source') == source and target.is_file():
        return False
    req = urllib.request.Request(source, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=20) as response:
        raw = response.read(16 * 1024 * 1024 + 1)
    if len(raw) > 16 * 1024 * 1024:
        raise ValueError('album cover exceeds 16 MiB')
    with Image.open(BytesIO(raw)) as img:
        if img.width * img.height > 40_000_000:
            raise ValueError('album cover exceeds 40 megapixels')
        master = ImageOps.exif_transpose(img).convert('RGB')
    if target.is_file():
        with Image.open(target) as previous:
            if min(master.size) < min(previous.size):
                return False
    master.thumbnail((1920, 1920), Image.Resampling.LANCZOS)
    target.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, suffix='.webp', delete=False) as tmp:
        path = Path(tmp.name)
    try:
        master.save(path, 'WEBP', quality=92, method=5)
        path.chmod(0o644)
        os.replace(path, target)
    finally:
        path.unlink(missing_ok=True)
    album['cover_source'] = source
    album['cover'] = '/album_covers/' + name
    for track in album.get('songs') or []:
        track['pic'] = album['cover']
    return True
