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
    bounds = image.getchannel("A").getbbox()
    if not bounds:
        raise ValueError(f"Empty layer: {file}")
    image = image.crop(bounds)
    # Center within a square without stretching. Compare shapes at two scales.
    patch = ImageOps.pad(image, (32, 32), method=Image.Resampling.LANCZOS)
    mask = patch.getchannel("A")
    shape = list(mask.resize((8, 8), Image.Resampling.BOX).getdata())
    if file.parent.name == "silhouette":
        return shape + list(mask.resize((16, 16), Image.Resampling.BOX).getdata())
    # Alpha-weighted colour distributions, plus coarse local colour.
    hist = [0] * 24
    for r, g, b, a in patch.getdata():
        for i, channel in enumerate((r, g, b)):
            hist[8 * i + channel // 32] += a
    scale = 510 / max(1, sum(hist[:8]))
    colour = [round(v * scale) for v in hist]
    local = patch.convert("RGBa").resize((4, 4), Image.Resampling.BOX)
    return shape + colour + [v for px in local.getdata() for v in px[:3]]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("layers", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    items = {p.relative_to(args.layers).as_posix(): describe(p)
             for p in sorted(args.layers.rglob("*.webp"))}
    if not items:
        parser.error("No WebP layers found")
    with tempfile.NamedTemporaryFile(dir=args.output.parent, mode="w", delete=False) as tmp:
        json.dump(items, tmp, separators=(",", ":"))
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, args.output)
    print(f"Described {len(items)} layers")


if __name__ == "__main__":
    main()
