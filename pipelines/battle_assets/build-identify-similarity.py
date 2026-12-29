"""Describe the visible pixels of approved question layers on the Wiki host."""
import argparse
import json
import os
import tempfile
from pathlib import Path

from PIL import Image, ImageOps


def describe(file):
    with Image.open(file) as src:
        image = src.convert("RGBA")
    if image.width < 2 or image.height < 2:
        raise ValueError(f"Invalid layer dimensions: {file} ({image.width}x{image.height})")
    alpha = image.getchannel("A")
    bounds = alpha.getbbox()
    if not bounds:
        raise ValueError(f"Empty layer alpha: {file}")
    if sum(1 for value in alpha.getdata() if value > 0) < 4:
        raise ValueError(f"Insufficient visible pixels: {file}")
    image = image.crop(bounds)
    # Center within a square without stretching. Compare shapes at two scales.
    patch = ImageOps.pad(image, (32, 32), method=Image.Resampling.LANCZOS)
    mask = patch.getchannel("A")
    shape = list(mask.resize((8, 8), Image.Resampling.BOX).getdata())
    if file.parent.name == "silhouette" or file.stem == "silhouette":
        vector = shape + list(mask.resize((16, 16), Image.Resampling.BOX).getdata())
        if len(vector) != 320:
            raise ValueError(f"Invalid silhouette descriptor dimension: {file}")
        return vector
    # Alpha-weighted colour distributions, plus coarse local colour.
    hist = [0] * 24
    for r, g, b, a in patch.getdata():
        for i, channel in enumerate((r, g, b)):
            hist[8 * i + channel // 32] += a
    scale = 510 / max(1, sum(hist[:8]))
    colour = [round(v * scale) for v in hist]
    local = patch.convert("RGBa").resize((4, 4), Image.Resampling.BOX)
    vector = shape + colour + [v for px in local.getdata() for v in px[:3]]
    # Lanczos can overshoot a local RGB sample slightly. Keep the source
    # representation intact while rejecting NaN, negative and non-finite data.
    if len(vector) != 136 or not all(isinstance(value, int) and 0 <= value <= 510 for value in vector):
        raise ValueError(f"Invalid layer descriptor dimension or colour: {file}")
    return vector


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("layers", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--inventory", type=Path, help="Map rendered HD parts to their source layer keys")
    args = parser.parse_args()
    if args.inventory:
        rows = json.loads(args.inventory.read_text())
        items = {part['asset']: describe(args.layers / row['id'] / row['look'] / (key+'.webp'))
                 for row in rows for key, part in row['parts'].items()}
    else:
        files = sorted(args.layers.rglob("*.webp"))
        items = {p.relative_to(args.layers).as_posix(): describe(p) for p in files}
    if not items:
        parser.error("No WebP layers found")
    with tempfile.NamedTemporaryFile(dir=args.output.parent, mode="w", delete=False) as tmp:
        json.dump(items, tmp, separators=(",", ":"))
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, args.output)
    print(f"Described {len(items)} layers")


if __name__ == "__main__":
    main()
