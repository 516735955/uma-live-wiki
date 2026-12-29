"""Render small clues at native 4x resolution directly from the original art."""
import argparse
import gc
import json
from pathlib import Path
import runpy
from PIL import Image

hd = runpy.run_path(str(Path(__file__).with_name('build-identify-hd.py')))


def detail(model, original, box):
    x, y, width, height = box
    step, pad = 48, 12
    dst = Image.new('RGB', (width * 4, height * 4))
    net, pools = model
    for top in range(y, y + height, step):
        for left in range(x, x + width, step):
            hd['wait_for_capacity']()
            right, bottom = min(left + step, x + width), min(top + step, y + height)
            src = original.crop((left-pad, top-pad, right+pad, bottom+pad))
            base = Image.new('RGB', src.size, 'white')
            base.paste(src, mask=src.getchannel('A'))
            tile = hd['tile'](net, base, native=True)
            crop = tile.crop((pad*4, pad*4, tile.width-pad*4, tile.height-pad*4))
            dst.paste(crop, ((left-x)*4, (top-y)*4))
            for pool in pools:
                pool.clear()
            gc.collect()
    return dst


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ['project', 'shared', 'model', 'dest']:
        parser.add_argument('--'+flag, required=True, type=Path)
    parser.add_argument('--rectangles', type=Path, help='Render updated source boxes before masking')
    parser.add_argument('--inventory', type=Path,
                        help='Read the reproducible inventory exported by build-identify-hd.py')
    args = parser.parse_args()
    layers = args.project / 'src/battle/server/identify-layers'
    corrections = json.loads(args.rectangles.read_text())['entries'] if args.rectangles else {}
    model = hd['model'](str(args.model))
    written = 0
    rows = (json.loads(args.inventory.read_text()) if args.inventory
            else hd['inventory'](args.project, args.shared))
    if not isinstance(rows, list):
        parser.error('Inventory must contain a JSON list')
    for item in rows:
        owner = item['id'] + '/' + item['look']
        entries = corrections.get(owner, {}).get('parts', {}) if args.rectangles else item['parts']
        if not entries:
            continue
        with Image.open(hd['source'](args.shared, item)) as original:
            w, h = original.size
            for name, part in entries.items():
                if name == 'silhouette' or not part:
                    continue
                box = part['box']
                if not args.rectangles:
                    x, y, a, b = box
                    box = [round(w*x), round(h*y), round(w*(x+a))-round(w*x), round(h*(y+b))-round(h*y)]
                if max(box[2:]) >= 90:
                    continue
                dest = args.dest / owner / (name+'.webp')
                if dest.is_file() and not args.rectangles:
                    continue
                image = detail(model, original.convert('RGBA'), box)
                if not args.rectangles:
                    with Image.open(layers / part['asset']) as mask:
                        image.putalpha(mask.convert('RGBA').getchannel('A').resize(image.size, hd['LANCZOS']))
                dest.parent.mkdir(parents=True, exist_ok=True)
                temp = dest.with_suffix('.tmp')
                image.save(temp, format='WEBP', lossless=True)
                temp.replace(dest)
                written += 1
                if written % 50 == 0:
                    print('Rendered', written, flush=True)
    print('Completed', written)


if __name__ == '__main__':
    main()
