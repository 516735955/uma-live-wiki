"""Build the frozen playable model manifest and its full upstream inventory.

The game exposes only the allowlisted 138 characters and their unique outfits
(racewear + signature). The full 4,140-variant upstream index is kept in
model_inventory.json for gap reporting; model_manifest.json is the playable
subset consumed by the server and the daily reconciler.
"""

import argparse
import datetime
import json
import re
from pathlib import Path

if __package__:
    from .common import DATA, MANIFESTS, read_json, source_json, write_manifest
else:
    from common import DATA, MANIFESTS, read_json, source_json, write_manifest

UMADLE = "https://umadle.me"
NAME = re.compile(r"^([0-9]{4}) (.+?) - (.+)$")


def build(base=UMADLE, data=DATA, manifests=MANIFESTS):
    allow = read_json(manifests / "allowlists.json")
    race = read_json(manifests / "racewear.json")
    previous = read_json(manifests / "model_manifest.json")
    models = source_json(f"{base}/models/index.json")
    playable = set(allow["playableUma"])
    by_number = {row["chara_num_id"]: row["character_id"] for row in previous["models"]}
    counts = {}
    parsed = []
    for name in models:
        match = NAME.fullmatch(name)
        if not match:
            raise ValueError(f"无法识别Umadle模型名称 {name!r}")
        number, outfit = int(match[1]), match[3]
        counts[outfit] = counts.get(outfit, 0) + 1
        parsed.append((number, outfit, name))
    unique = {outfit for outfit, count in counts.items() if count < 100}
    inventory = []
    for number, outfit, name in parsed:
        character = by_number.get(number)
        if character is None:
            continue
        item = {"outfit": outfit, "path": f"3d/models/{name}.glb",
                "source_url": f"{base}/models/{name.replace(' ', '%20')}.glb",
                "shared": outfit not in unique, "unique": outfit in unique,
                "charaNumId": number, "characterId": character}
        original = race.get(character, {})
        if original.get("outfit") == outfit:
            item["costumeId"] = original["costumeId"]
            item["originalLabel"] = original["label"]
        elif outfit in original.get("alternates", {}):
            alternate = original["alternates"][outfit]
            item["costumeId"] = alternate["costumeId"]
            item["outfitLabel"] = alternate["label"]
        inventory.append(item)
    inventory.sort(key=lambda item: (item["charaNumId"], item["outfit"]))
    write_manifest(manifests / "model_inventory.json", count=len(inventory),
                   source_url=base, variants=inventory)
    rows = []
    for character in sorted(playable, key=lambda value: by_number and min(
            (number for number, cid in by_number.items() if cid == value), default=0)):
        number = next((num for num, cid in by_number.items() if cid == character), None)
        if number is None:
            raise ValueError(f"缺少角色编号 {character}")
        variants = [dict(item) for item in inventory
                    if item["characterId"] == character and item["unique"]]
        for variant in variants:
            variant.pop("charaNumId", None)
            variant.pop("characterId", None)
            variant.pop("shared", None)
            variant.pop("unique", None)
            variant["downloaded"] = True
        variants.sort(key=lambda item: ("originalLabel" not in item, item["outfit"]))
        if variants:
            rows.append({"chara_num_id": number, "character_id": character, "variants": variants})
    active = set(allow["activeAnims"])
    animations = []
    for row in previous.get("animations", []):
        item = dict(row)
        item["downloaded"] = True
        item["active"] = row["id"] in active
        animations.append(item)
    manifest = {
        "schema_version": previous.get("schema_version"),
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "catalog_status": "online",
        "source_url": previous.get("source_url") or base,
        "characters": previous["characters"],
        "models": rows,
        "animations": animations,
        "sample_animation_ids": previous.get("sample_animation_ids", []),
        "props": previous.get("props", []),
    }
    write_manifest(manifests / "model_manifest.json", **{key: value for key, value in manifest.items()
                                                         if key not in ("schema_version", "generated_at")})
    return {"inventory": len(inventory), "models": len(rows),
            "variants": sum(len(row["variants"]) for row in rows), "animations": len(animations)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default=UMADLE)
    parser.add_argument("--manifest-dir", type=Path, default=MANIFESTS)
    args = parser.parse_args()
    print(build(args.base_url, manifests=args.manifest_dir))


if __name__ == "__main__":
    main()
