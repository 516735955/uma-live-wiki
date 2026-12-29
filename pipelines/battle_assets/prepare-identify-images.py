"""Stage reviewed HD clues from the existing wardrobe without changing the live base.

Runs on the media host with Pillow and librsvg. Supply the original inventory
as JSON, the optional native-4x detail folders and the reviewed source paths.
"""
import argparse
import ctypes as c
import json
import os
from pathlib import Path
import shutil
import tempfile

from PIL import Image, ImageChops

LANCZOS = Image.Resampling.LANCZOS


def mask_for(part, size):
    # Rasterize curves at output resolution. Even-odd holes preserve negative
    # space between ribbons, individual locks of hair, and the two shoes.
    svg = c.CDLL("librsvg-2.so.2")
    pix = c.CDLL("libgdk_pixbuf-2.0.so.0")
    svg.rsvg_handle_new_from_data.restype = c.c_void_p
    svg.rsvg_handle_get_pixbuf.restype = c.c_void_p
    pix.gdk_pixbuf_get_pixels.restype = c.c_void_p
    w, h = size
    box = ' '.join(map(str, part['box']))
    path = part['path']
    data = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
            f'viewBox="{box}" preserveAspectRatio="none"><path fill-rule="evenodd" d="{path}"/></svg>').encode()
    handle = c.c_void_p(svg.rsvg_handle_new_from_data(data, c.c_size_t(len(data)), None))
    if not handle.value:
        raise ValueError(path)
    buf = c.c_void_p(svg.rsvg_handle_get_pixbuf(handle))
    try:
        if not buf.value or pix.gdk_pixbuf_get_n_channels(buf) != 4:
            raise ValueError(path)
        stride = pix.gdk_pixbuf_get_rowstride(buf)
        raw = c.string_at(pix.gdk_pixbuf_get_pixels(buf), stride * h)
        return Image.frombytes('RGBA', size, raw, 'raw', 'RGBA', stride).getchannel('A')
    finally:
        if buf.value:
            svg.g_object_unref(buf)
        svg.g_object_unref(handle)


def repair_samples(image, item):
    # A sample marker must land inside the outline even after integer rounding.
    colors, samples = list(item['colors']), list(item['samples'])
    w, h = image.size
    for i, (x, y) in enumerate(samples):
        x, y = min(w-1, int(x*w)), min(h-1, int(y*h))
        if image.getpixel((x, y))[3] >= 192:
            continue
        for radius in range(1, max(w, h)):
            points = [(x+d, y+s) for d in range(-radius, radius+1) for s in (-radius, radius)]
            points += [(x+s, y+d) for d in range(1-radius, radius) for s in (-radius, radius)]
            valid = [(a,b) for a,b in points if 0 <= a < w and 0 <= b < h and image.getpixel((a,b))[3] >= 224]
            if valid:
                a,b = min(valid, key=lambda p:(p[0]-x)**2 + (p[1]-y)**2)
                colors[i] = '#%02X%02X%02X' % image.getpixel((a,b))[:3]
                samples[i] = [(a+.5)/w, (b+.5)/h]
                break
        else:
            raise ValueError('Empty portrait')
    return dict(colors=colors, samples=samples)


def stage(args, dest):
    entries = json.loads(args.corrections.read_text())['entries']
    palettes, sharp, corrected, clipped = {}, [], [], []
    rows = json.loads(args.inventory.read_text())
    if set(entries) - {r['id']+'/'+r['look'] for r in rows}:
        raise ValueError('Unknown correction owner')
    for item in rows:
        owner = item['id']+'/'+item['look']
        (dest/owner).mkdir(parents=True, exist_ok=True)
        base = args.base/owner
        os.link(base/'portrait.webp', dest/owner/'portrait.webp')
        with Image.open(base/'portrait.webp') as raw:
            portrait = raw.convert('RGBA')
        palette = repair_samples(portrait, item)
        if palette['samples'] != item['samples']:
            palettes[owner] = palette
        pw, ph = portrait.size
        sw, sh = item['sourceSize']
        edit = entries.get(owner, {})
        if (set(edit.get('parts', {})) | set(edit.get('exclude', []))) - item['parts'].keys():
            raise ValueError('Correction missing source: '+owner)
        for name, part in item['parts'].items():
            file = owner+'/'+name+'.webp'
            output = dest/file
            if name == 'silhouette':
                os.link(args.base/file, output)
                continue
            spec = edit.get('parts', {}).get(name)
            if spec:
                x, y, w, h = spec['box']
                box = [x/sw, y/sh, w/sw, h/sh]
                spec['normalizedBox'] = box
            else:
                box = part['box']
            x, y, w, h = box
            l, u, r, b = max(0, x), max(0, y), min(1, x+w), min(1, y+h)
            if r <= l or b <= u:
                raise ValueError(file)
            rect = (round(l*pw), round(u*ph), round(r*pw), round(b*ph))
            cut = portrait.crop(rect)
            layer = args.sharp_root/file if (args.sharp_root/file).is_file() else args.base/file
            if spec:
                block = args.rectangles/file
                if block.is_file():
                    with Image.open(block) as enhanced:
                        cut = enhanced.convert('RGB')
                    sharp.append(file)
                alpha = mask_for(spec, cut.size)
                corrected.append(file)
            else:
                with Image.open(layer) as im:
                    cut = im.convert('RGBA')
                if layer != args.base/file:
                    sharp.append(file)
                if x < 0 or y < 0 or x+w > 1 or y+h > 1:
                    cut = cut.crop((round((l-x)*cut.width/w), round((u-y)*cut.height/h),
                                    round((r-x)*cut.width/w), round((b-y)*cut.height/h)))
                    entries.setdefault(owner, {}).setdefault('parts', {})[name] = dict(normalizedBox=[l,u,r-l,b-u])
                    clipped.append(file)
                alpha = cut.getchannel('A')
            if (x < 0 or y < 0 or x+w > 1 or y+h > 1) and spec:
                raise ValueError('Hand correction out of bounds: '+file)
            inside = portrait.crop(rect).getchannel('A').resize(cut.size, LANCZOS)
            limit = ImageChops.darker(alpha, inside)
            if not limit.getbbox():
                raise ValueError('Empty mask: '+file)
            if not spec and file not in clipped and not ImageChops.difference(limit, alpha).getbbox():
                os.link(layer, output)
            else:
                cut.putalpha(limit)
                cut.save(output, lossless=True, method=4)
    record = dict(format=1, sharp=sharp, corrected=corrected, clipped=clipped,
                  corrections=entries, metadata=dict(palettes=palettes))
    (dest/'candidate-manifest.json').write_text(json.dumps(record))
    print(dict(looks=len(rows), sharp=len(sharp), corrected=len(corrected), clipped=len(clipped),
               palettes=len(palettes), files=len(list(dest.glob('*/*/*.webp')))))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['base', 'inventory', 'output', 'corrections', 'sharp-root', 'rectangles']:
        parser.add_argument('--'+name, type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Use a new isolated output directory')
    temp = Path(tempfile.mkdtemp(dir=args.output.parent))
    try:
        stage(args, temp)
        temp.chmod(0o755)
        os.rename(temp, args.output)
    except BaseException:
        shutil.rmtree(temp)
        raise


if __name__ == '__main__':
    main()
