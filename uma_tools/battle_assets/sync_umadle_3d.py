"""Index Umadle mini models and sync the selected public files."""

from concurrent.futures import ThreadPoolExecutor
import argparse
import re
import sys
from pathlib import Path
from urllib.parse import quote

if __package__:
    from .common import ASSETS, MANIFESTS, characters, fetch_file, name_index, key, read_json, source_json, write_manifest
else:
    from common import ASSETS, MANIFESTS, characters, fetch_file, name_index, key, read_json, source_json, write_manifest

UMADLE = "https://umadle.me"
GAME_CHARACTERS = "https://umapyoi.net/api/v1/character/list"
VOICE_CHARACTERS = "https://uma.0xcjy.top/api/characters"
MINI_DANCES = (
    *(f"anm_min_eve_type00_dance{n:02d}_loop" for n in (1, 5, 9, 11, 13, 14, 15)),
    *(f"anm_min_eve_type00_music{n:02d}_loop" for n in range(1, 6)),
)
MODEL_NAME = re.compile(r"(\d+) (.+?) - (.+)")


def asset(base, folder, name, extension):
    file = name + extension
    if "/" in file or "\\" in file or ":" in file:
        raise ValueError(f"无效的资源名称 {file!r}")
    return {"path": f"3d/{folder}/{file}", "source_url": f"{base}/{folder}/{quote(file)}"}


def valid_asset(path, extension):
    with path.open("rb") as handle:
        header = handle.read(12)
    if extension == ".glb":
        return (len(header) == 12 and header[:8] == b"glTF\x02\x00\x00\x00"
                and int.from_bytes(header[8:], "little") == path.stat().st_size)
    return header[:4] == b"UMAC" and path.stat().st_size > 12


def build_index(base, local, models, dances, game_characters, voice_characters=()):
    names = name_index(local)
    num_by_character = {}
    character_by_num = {}

    def associate(character, number):
        if not character:
            return
        if num_by_character.get(character, number) != number or character_by_num.get(number, character) != character:
            raise ValueError(f"角色编号冲突 {character} / {number}")
        num_by_character[character] = number
        character_by_num[number] = character

    for row in game_characters:
        if row.get("game_id"):
            associate(names.get(key(row["name_jp"])) or names.get(key(row["name_en"])), row["game_id"])
    for row in voice_characters:
        associate(names.get(key(row["name"])), int(row["id"]))

    groups = {}
    for model in models:
        match = MODEL_NAME.fullmatch(model)
        if not match:
            raise ValueError(f"无法识别Umadle模型名称 {model!r}")
        number = int(match[1])
        name = key(match[2])
        # The source names this character in given-name-first order.
        associate(names.get("hayakawatazuna" if name == "tazunahayakawa" else name), number)
        groups.setdefault(number, []).append({
            "outfit": match[3], **asset(base, "models", model, ".glb"),
        })
    model_rows = [
        {"chara_num_id": number, "character_id": character_by_num.get(number),
         "variants": sorted(variants, key=lambda item: (item["outfit"] != "Starting Future", item["outfit"]))}
        for number, variants in sorted(groups.items())
    ]
    return {
        "source_url": base,
        "characters": [{"character_id": row["id"], "chara_num_id": num_by_character.get(row["id"])}
                       for row in local],
        "models": model_rows,
        "animations": [{"id": dance, **asset(base, "anims", dance, ".umac")} for dance in dict.fromkeys(dances)],
        "sample_animation_ids": [dance for dance in MINI_DANCES if dance in dances],
        "props": [{"id": "jukebox", **asset(base, "props", "jukebox", ".glb")}],
    }


def sync(args):
    path = args.manifest_dir / "model_manifest.json"
    base = args.base_url.rstrip("/")
    local = characters()
    previous = read_json(path) if path.is_file() else {}
    failures = 0
    try:
        game = source_json(args.character_source)
    except (OSError, ValueError) as error:
        print(f"游戏角色清单不可用，使用Umadle模型名称匹配：{error}", file=sys.stderr)
        game = []
    try:
        voices = source_json(args.voice_character_source)
    except (OSError, ValueError) as error:
        print(f"语音角色清单不可用：{error}", file=sys.stderr)
        voices = []
    try:
        models = source_json(f"{base}/models/index.json")
        dances = source_json(f"{base}/anims/index.json")
        if not models or not dances:
            raise ValueError("Umadle公开清单为空")
        index = build_index(base, local, models, dances, game, voices)
        if (not game or not voices) and previous.get("source_url") == base:
            known = {row["character_id"]: row["chara_num_id"] for row in previous["characters"]}
            assigned = {row["chara_num_id"] for row in index["characters"] if row["chara_num_id"] is not None}
            for row in index["characters"]:
                number = known.get(row["character_id"])
                if row["chara_num_id"] is None and number not in assigned:
                    row["chara_num_id"] = number
        status = "online"
    except (OSError, ValueError) as error:
        print(f"Umadle公开清单不可用：{error}", file=sys.stderr)
        if previous.get("source_url") == base and previous.get("models"):
            index = {k: previous[k] for k in ("source_url", "characters", "models", "animations",
                                              "sample_animation_ids", "props")}
            status = "cached"
        else:
            index = build_index(base, local, [], [], game, voices)
            status = "unavailable"
            failures += 1
    variants = [variant for model in index["models"] for variant in model["variants"]]
    animations = index["animations"]
    if args.sample:
        chosen = [model["variants"][0] for model in index["models"] if model["character_id"]][:args.sample]
        chosen += [row for row in animations if row["id"] in index["sample_animation_ids"] or row["id"] == "fn_youre_a_winner_loop"]
        chosen += index["props"]
        if len(index["sample_animation_ids"]) < len(MINI_DANCES):
            print(f"样板动作清单只有{len(index['sample_animation_ids'])}条", file=sys.stderr)
            failures += 1
    elif args.all:
        chosen = variants + animations + index["props"]
    else:
        chosen = []
    def download(row):
        target = args.out_dir / row["path"]
        try:
            fetch_file(row["source_url"], target, lambda f: valid_asset(f, target.suffix))
            return 0
        except (OSError, ValueError) as error:
            print(f"同步失败 {row['path']}：{error}", file=sys.stderr)
            return 1

    with ThreadPoolExecutor(max_workers=4) as executor:
        failures += sum(executor.map(download, {row["path"]: row for row in chosen}.values()))
    assets = variants + animations + index["props"]
    for row in assets:
        target = args.out_dir / row["path"]
        row["downloaded"] = target.is_file() and valid_asset(target, target.suffix)
    write_manifest(path, catalog_status=status, **index)
    print(f"角色{len(local)}位，编号已匹配{sum(row['chara_num_id'] is not None for row in index['characters'])}位，"
          f"模型{len(variants)}个，动作{len(animations)}个，本地已就绪{sum(a['downloaded'] for a in assets)}个")
    return bool(failures)


def positive(value):
    parsed = int(value)
    if parsed < 1:
        raise argparse.ArgumentTypeError("数值必须大于0")
    return parsed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--sample", type=positive)
    mode.add_argument("--all", action="store_true")
    parser.add_argument("--out-dir", type=Path, default=ASSETS)
    parser.add_argument("--manifest-dir", type=Path, default=MANIFESTS)
    parser.add_argument("--base-url", default=UMADLE)
    parser.add_argument("--character-source", default=GAME_CHARACTERS)
    parser.add_argument("--voice-character-source", default=VOICE_CHARACTERS)
    return sync(parser.parse_args())


if __name__ == "__main__":
    sys.exit(main())
