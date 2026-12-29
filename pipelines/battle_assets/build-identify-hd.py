"""Render the curated identify wardrobe on the media host with NCNN and Pillow.

Use the realesrgan-x4plus-anime .param and .bin prefix as --model.
The model is native 4x. Reduce to 2x once, then crop every registered part
against the same normalized coordinates and the existing approved masks.
"""
import argparse
import gc
import json
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.parse import parse_qs, urlparse

import ncnn
import numpy as np
from PIL import Image

LANCZOS = Image.Resampling.LANCZOS


def inventory(project, shared):
    script = """
    const v = require('./src/battle/server/identify-visual');
    process.stdout.write(JSON.stringify(v.sourceLooks()));
    """
    env = dict(os.environ, UMA_CHARACTER_ASSETS_DIR=str(shared / 'character_assets'))
    return json.loads(subprocess.check_output(['node', '-e', script], cwd=project, env=env))


def read_or_write_inventory(path, project, shared):
    """Use a saved source inventory, or create it once for reproducible runs."""
    if path.is_file():
        rows = json.loads(path.read_text())
        if not isinstance(rows, list):
            raise ValueError(f'Invalid inventory: {path}')
        return rows
    rows = inventory(project, shared)
    # Keep the source dimensions with the inventory so downstream staging does
    # not have to rediscover a changing media tree.
    for item in rows:
        with Image.open(source(shared, item)) as image:
            item['sourceSize'] = list(image.size)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(rows, separators=(',', ':')))
    temporary.replace(path)
    return rows


def model(prefix):
    net = ncnn.Net()
    net.opt.num_threads = 1
    net.opt.use_vulkan_compute = False
    # Free NCNN's scratch allocations between tiles on shared CPU hosts.
    pools = (ncnn.UnlockedPoolAllocator(), ncnn.UnlockedPoolAllocator())
    net.opt.blob_allocator, net.opt.workspace_allocator = pools
    if net.load_param(prefix + '.param') or net.load_model(prefix + '.bin'):
        raise RuntimeError('Could not open Real-ESRGAN model')
    return net, pools


def tile(net, rgb, native=False):
    pixels = np.asarray(rgb).copy()
    tensor = ncnn.Mat.from_pixels(pixels, ncnn.Mat.PixelType.PIXEL_RGB, rgb.width, rgb.height)
    tensor.substract_mean_normalize([], [1 / 255] * 3)
    ex = net.create_extractor()
    if ex.input('data', tensor):
        raise RuntimeError('Invalid NCNN input')
    status, out = ex.extract('output')
    values = np.asarray(out)
    if status or values.shape != (3, rgb.height * 4, rgb.width * 4) or not np.isfinite(values).all():
        raise RuntimeError('Invalid model output')
    reduced = Image.fromarray(np.rint(values.transpose(1, 2, 0).clip(0, 1) * 255).astype('uint8'))
    return reduced if native else reduced.resize((rgb.width * 2, rgb.height * 2), LANCZOS)


def wait_for_capacity(resident=0):
    # Let a serving slot drain before resuming CPU work on small Linux hosts.
    mem = Path('/proc/meminfo')
    if mem.exists():
        # The current input and output buffers are already allocated and
        # reused throughout inference. Reserve at least 448 MiB beyond them.
        required = max(448 * 1024, 540 * 1024 - resident // 1024)
        collected = False
        while True:
            remaining = next(int(row.split()[1]) for row in mem.read_text().splitlines()
                             if row.startswith('MemAvailable:'))
            if remaining >= required:
                return
            # Python NCNN views can form cycles. Release completed tiles
            # before waiting, so our own scratch space cannot stall this job.
            if not collected:
                gc.collect()
                collected = True
                continue
            time.sleep(5)


def dimensions(size):
    # Avoid forcing mobile clients to decode e.g. a 38 megapixel full body.
    factor = min(2, 4096 / max(size))
    return tuple(round(n * factor) for n in size)


def enhance(net, rgba, alpha):
    # Context outside the annotation is only used to keep tile seams invisible.
    width, height = rgba.size
    dst = Image.new('RGB', dimensions(rgba.size), 'white')
    x0, y0, x1, y1 = alpha.getbbox()
    buffers = 4 * (width * height + dst.width * dst.height)
    block, pad = 48, 8
    for y in range(y0, y1, block):
        for x in range(x0, x1, block):
            right, bottom = min(x1, x + block), min(y1, y + block)
            if not alpha.crop((x, y, right, bottom)).getbbox():
                continue
            a, b = max(x - pad, 0), max(y - pad, 0)
            area = (a, b, min(width, right + pad), min(height, bottom + pad))
            wait_for_capacity(buffers)
            engine, pools = net
            piece = rgba.crop(area)
            base = Image.new('RGB', piece.size, 'white')
            base.paste(piece, mask=piece.getchannel('A'))
            out = tile(engine, base)
            for pool in pools:
                pool.clear()
            if (x - x0) % (8 * block) == 0:
                gc.collect()
            left, top = round(x * dst.width / width), round(y * dst.height / height)
            size = (round(right * dst.width / width) - left, round(bottom * dst.height / height) - top)
            crop = out.crop(((x-a)*2, (y-b)*2, (right-a)*2, (bottom-b)*2))
            dst.paste(crop if size == crop.size else crop.resize(size, LANCZOS), (left, top))
    dst.putalpha(alpha.resize(dst.size, LANCZOS))
    return dst


def source(shared, item):
    if item['look'] == 'school':
        return shared / 'media/characters/illustrations' / (item['id'] + '.png')
    path = parse_qs(urlparse(item['url']).query)['path'][0]
    return shared / 'character_assets' / path


def read_look(item, args):
    src = Image.open(source(args.shared, item)).convert('RGBA')
    layers = args.project / 'src/battle/server/identify-layers'
    parts = item['parts']
    shape = Image.open(layers / parts['silhouette']['asset']).convert('RGBA')
    alpha = (src.getchannel('A') if item['look'] == 'school' else
             shape.getchannel('A').resize(src.size, LANCZOS))
    return src, alpha


def render(net, item, args, dest):
    src, alpha = read_look(item, args)
    full = enhance(net, src, alpha)
    src.close()
    del alpha
    save_look(item, args, dest, full)


def save_look(item, args, dest, full):
    layers = args.project / 'src/battle/server/identify-layers'
    parts = item['parts']
    wait_for_capacity(4 * full.width * full.height)
    full.save(dest / 'portrait.webp', quality=96, method=4)
    for key, part in parts.items():
        original = Image.open(layers / part['asset']).convert('RGBA')
        if key == 'silhouette':
            clue = original.resize(full.size, LANCZOS)
        else:
            x, y, w, h = part['box']
            rect = (round(x * full.width), round(y * full.height),
                    round((x + w) * full.width), round((y + h) * full.height))
            clue = full.crop(rect)
            clue.putalpha(original.getchannel('A').resize(clue.size, LANCZOS))
        clue.save(dest / (key + '.webp'), lossless=True, method=4)
    # The seven authored color swatches are data. Keep their order, exact RGB
    # values and coordinates independent of shading introduced by the network.
    if len(item['samples']) != 7 or len(item['colors']) != 7:
        raise ValueError('Invalid color clue')
    verify(item, args, dest)


def verify(item, args, dest):
    with Image.open(source(args.shared, item)) as src:
        width, height = dimensions(src.size)
    for key, part in dict(item['parts'], portrait={}).items():
        with Image.open(dest / (key + '.webp')) as image:
            image.load()
            if key in ('portrait', 'silhouette'):
                assert image.size == (width, height)
            else:
                box = part.get('box')
                assert (isinstance(box, list) and len(box) == 4 and
                        all(isinstance(value, (int, float)) and np.isfinite(value) for value in box)), \
                    f'Invalid normalized box: {item["id"]}/{item["look"]}/{key}'
                x, y, w, h = box
                # The original source catalog contains five deliberately
                # retained boxes extending past an image edge.  Pillow crops
                # those legacy rectangles consistently; reject malformed
                # geometry, but do not reject those historical boxes here.
                assert w > 0 and h > 0, \
                    f'Invalid normalized box: {item["id"]}/{item["look"]}/{key} {box}'
                assert abs(image.width - w * width) <= 1 and abs(image.height - h * height) <= 1
            assert image.mode == 'RGBA' and image.getchannel('A').getbbox()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--project', type=Path, required=True)
    parser.add_argument('--shared', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--model', required=True)
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('--inventory', type=Path,
                        help='Read or create a reproducible source inventory')
    args = parser.parse_args()
    net = None if args.verify else model(args.model)
    rows = (read_or_write_inventory(args.inventory, args.project, args.shared)
            if args.inventory else inventory(args.project, args.shared))
    start = time.monotonic()
    total = sum(len(item['parts']) for item in rows)
    print(f'{len(rows)} looks, {total} layers', flush=True)
    for n, item in enumerate(rows, 1):
        dest = args.output / item['id'] / str(item['look'])
        if args.verify or dest.exists():
            verify(item, args, dest)
        else:
            wait_for_capacity()
            if shutil.disk_usage(args.output.parent).free < 2_000_000_000:
                raise RuntimeError('Media disk is nearly full')
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=dest.parent) as temporary:
                render(net, item, args, Path(temporary))
                os.chmod(temporary, 0o755)
                os.rename(temporary, dest)
        print(n, item['id'], item['look'], round(time.monotonic() - start, 1), flush=True)


if __name__ == '__main__':
    main()
