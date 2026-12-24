"""Extract school colours at their original full-body coordinates."""
import json
from collections import defaultdict
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "media/characters/illustrations"
DATA = ROOT / "data/sources/battle"


def is_skin(rgb):
    r, g, b = rgb
    if r > 145 and g > 65 and b > 35 and r > g * 1.12 and r > b * 1.12:
        return True
    # Exclude pale anime peach/beige skin while keeping pale golden blonde hair.
    if r >= 218 and g >= 180 and b >= 150 and r > g > b:
        rg = r - g
        gb = g - b
        if 8 <= rg <= 48 and 18 <= (r - b) <= 82 and gb <= rg * 1.65:
            return True
    return False


def bucket(rgb):
    # A small bucket removes anti-aliasing noise while keeping the actual
    # sampled colour (rather than a CSS approximation).
    return tuple((v // 16) * 16 + 8 for v in rgb)


def candidates(im, box, *, exclude_skin=True, used=()):
    x0, y0, x1, y1 = box
    counts = defaultdict(int)
    first = {}
    px = im.load()
    for y in range(max(0, y0), min(im.height, y1)):
        for x in range(max(0, x0), min(im.width, x1)):
            r, g, b, a = px[x, y]
            if a < 245 or (exclude_skin and is_skin((r, g, b))):
                continue
            key = bucket((r, g, b))
            if key in used:
                continue
            counts[key] += 1
            distance = abs(x-(x0+x1)/2)+abs(y-(y0+y1)/2)
            if key not in first or distance < first[key][-1]:
                first[key] = (x, y, (r, g, b), distance)
    return sorted(counts, key=lambda k: (-counts[k], k)), first


def pick(im, box, count, used=()):
    keys, first = candidates(im, box, used=used)
    chosen = []
    if count == 1:
        keys.sort(key=lambda k: -(max(k)-min(k))/(1+first[k][-1]/5))
    for key in keys:
        chosen.append((key, first[key]))
        if len(chosen) == count:
            return chosen
    # Small or very monochrome art can have fewer than seven distinct buckets.
    # Keep coordinates real and deterministic; never invent a colour.
    if chosen:
        while len(chosen) < count:
            chosen.append(chosen[-1])
    return chosen



def build(name, mapping, parts):
    with Image.open(ART / (name + ".png")) as source:
        im = source.convert("RGBA")
    s, x, y = mapping

    def region(left, top, right, bottom):
        return (int(x+s*left), int(y+s*top), int(x+s*right), int(y+s*bottom))

    hair = pick(im, region(60, 65, 236, 140), 2)
    dress = pick(im, region(45, 237, 251, 520), 4, [k for k,_ in hair])
    used = [k for k,_ in hair + dress]
    if "ornament" in parts:
        x0,y0,w,h = parts["ornament"]["box"]
        accessory = (int(x0*im.width), int(y0*im.height), int((x0+w)*im.width), int((y0+h)*im.height))
    else:
        accessory = region(85, 280, 211, 375)
    accent = pick(im, accessory, 1, used) or pick(im, region(70, 250, 226, 405), 1)
    picked = hair + dress + accent
    if len(picked) != 7:
        raise ValueError(name)
    return {
        "colors": ["#%02X%02X%02X" % rgb for _, (_, _, rgb, _) in picked],
        "samples": [[round((u+.5)/im.width, 6), round((v+.5)/im.height, 6)] for _,(u,v,_,_) in picked]
    }


if __name__ == "__main__":
    transforms = json.loads((Path(__file__).parent/"identify-art/registration.json").read_text())
    layers = json.loads((ROOT/"src/battle/server/identify-layers/provenance.json").read_text())
    palettes = {name:build(name, mapping, layers[name]) for name, mapping in transforms.items()}
    (DATA/"identify-costumes.json").write_text(json.dumps(palettes,indent=2)+"\n")
