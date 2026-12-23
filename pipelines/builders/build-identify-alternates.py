"""Sample the approved full portraits in the shared gallery. Emit JSON on stdout.

Run with a gallery directory and the project root. The source sheet is a 110
by 148 frame aligned to the top centre. Each annotation places the hair,
outfit and accessory windows for one pose. No model or half portrait supplies
pixels. Costume IDs come from the gallery's named wardrobe catalogue.
"""
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path
from PIL import Image


def title(text):
    text = re.sub(r'\s*\(?full.?body\)?$', '', text.casefold())
    return ''.join(c for c in unicodedata.normalize('NFKC', text) if c.isalnum())


def measure(im, points):
    im = im.convert('RGBA')
    w, h = im.size
    zoom = min(108 / w, 148 / h)
    x0 = (110 - w * zoom) / 2
    data = im.load()
    # Wide compositions with props can cross several sampling windows.
    # Their curated points use the original pixel grid.
    if isinstance(points, dict):
        pixels = points['pixels']
        return dict(colors=['#%02X%02X%02X' % data[x, y][:3] for x, y in pixels],
                    samples=[[round((x+.5)/w, 6), round((y+.5)/h, 6)] for x, y in pixels])
    colors, samples = [], []
    for offset, count, rx, ry in [(0, 2, 14, 11), (2, 4, 23, 23), (4, 1, 8, 7)]:
        cx, cy = points[offset:offset + 2]
        window = defaultdict(list)
        for j in range(-2 * ry, 2 * ry + 1):
            y = int((cy + j / 2) / zoom)
            if not 0 <= y < h:
                continue
            for i in range(-2 * rx, 2 * rx + 1):
                x = int((cx + i / 2 - x0) / zoom)
                if not 0 <= x < w:
                    continue
                r, g, b, a = data[x, y]
                if a < 245 or min(r, g, b) > 234 or (r > 228 and 3 < r-g < 63 and 0 < g-b < 41):
                    continue
                window[(r//18, g//18, b//18)].append((i*i + j*j, (r, g, b), x, y))
        if len(window) < count:
            raise ValueError('Recheck region '+str(points))
        for _ in range(count):
            def weight(key):
                rows = window[key]
                rgb = rows[len(rows)//2][1]
                distance = min((sum((a-b)**2 for a,b in zip(rgb,prev))**.5 for prev in colors), default=80)
                accent = 1+(max(rgb)-min(rgb))/55 if offset == 4 else 1
                return len(rows)**.7 * accent * min(1, max(.01, distance/75))
            rows = window.pop(max(window, key=weight))
            _, color, x, y = min(rows)
            colors.append(color)
            samples.append([round((x+.5)/w, 6), round((y+.5)/h, 6)])
    return dict(colors=['#%02X%02X%02X' % rgb for rgb in colors], samples=samples)


def build(gallery, root, anchors):
    entries = json.loads((gallery/'manifest.json').read_text())['entries'].values()
    wardrobe, sources = {}, {}
    for row in entries:
        if row['category'] != 'stand' or len(row['char_ids']) != 1:
            continue
        owner, = row['char_ids']
        code = re.search(r'_(\d{6})$', row.get('asset_stem') or '')
        if code:
            wardrobe[owner, title(row['caption'])] = code[1]
        if row['source_file'] in anchors:
            sources[row['source_file']] = row
    labels = {str(v['costumeId']):v.get('outfitLabel') or v.get('originalLabel')
              for m in json.loads((root/'data/sources/battle/model-manifest.json').read_text())['models']
              for v in m['variants']}
    out = defaultdict(list)
    for key, coords in anchors.items():
        row = sources[key]
        owner, = row['char_ids']
        name = {'Fuji Kiseki Alt Full.png':'Succès Étoilé',
                'Scratching Override Fullbody.webp':'迷光オーヴァライド'}.get(key, row['caption'])
        code = wardrobe[owner, title(name)]
        label = '私服' if title(name) == 'casualoutfit' else labels.get(code) or re.sub(r'\s*\(?Full.?Body\)?$', '', name)
        with Image.open(gallery/row['path']) as im:
            palette = measure(im, coords)
        out[owner].append(dict(id=code, name=label, path=row['path'], **palette))
    return out


if __name__ == '__main__':
    gallery, project = map(Path, sys.argv[1:3])
    anchors = json.loads((project/'pipelines/builders/identify-art/wardrobe.json').read_text())
    print(json.dumps(build(gallery, project, anchors), ensure_ascii=False, indent=2))
