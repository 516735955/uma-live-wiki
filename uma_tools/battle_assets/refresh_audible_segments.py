#!/usr/bin/env python3
"""Rebuild solo-manifest playable windows from the delivered MP3 files."""

import argparse
import json
import os
if __package__:
    from .sync_solo_and_voice import measured_audible_segments
else:
    from sync_solo_and_voice import measured_audible_segments
import subprocess
import tempfile
from pathlib import Path


def duration(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        capture_output=True, check=True, text=True,
    )
    return float(result.stdout.strip())


def write_json(path, value):
    fd, name = tempfile.mkstemp(prefix=path.name + ".", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(value, handle, ensure_ascii=False, separators=(",", ":"))
            handle.write("\n")
        os.chmod(name, 0o644)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)



def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    parser.add_argument("asset_root", type=Path)
    parser.add_argument("--noise", default="-35dB")
    parser.add_argument("--minimum-silence", type=float, default=0.5)
    parser.add_argument("--cache", type=Path, default=None,
                        help="JSON cache; unchanged audio files are not rescanned")
    args = parser.parse_args()
    document = json.loads(args.manifest.read_text(encoding='utf-8-sig'))
    cache_path = args.cache or args.manifest.with_name(args.manifest.name + ".acoustic-cache.json")
    try:
        cache = json.loads(cache_path.read_text(encoding='utf-8-sig'))
    except (FileNotFoundError, json.JSONDecodeError):
        cache = {}
    measured = missing = 0
    changed = False
    next_cache = {}
    for song in document.get("songs", []):
        for singer in song.get("singers", []):
            path = args.asset_root / singer["audio_path"]
            if not path.is_file():
                missing += 1
                continue
            stat = path.stat()
            key = str(path)
            signature = {"size": stat.st_size, "mtime_ns": stat.st_mtime_ns,
                         "noise": args.noise, "minimum_silence": args.minimum_silence}
            cached = cache.get(key)
            if cached and all(cached.get(field) == value for field, value in signature.items()):
                segments = cached["active_segments"]
            else:
                measured += 1
                segments = measured_audible_segments(
                    path, duration(path), args.noise, args.minimum_silence,
                )
            changed |= singer.get("active_segments") != segments
            singer["active_segments"] = segments
            next_cache[key] = {**signature, "active_segments": segments}
    if missing:
        raise SystemExit(f"refusing to publish incomplete acoustic manifest: {missing} audio files missing")
    if not next_cache:
        raise SystemExit("refusing to publish empty acoustic manifest")
    if changed:
        write_json(args.manifest, document)
    if cache != next_cache:
        write_json(cache_path, next_cache)
    print(json.dumps({"measured": measured, "missing": missing, "noise": args.noise,
                      "minimum_silence": args.minimum_silence}, ensure_ascii=False))


if __name__ == "__main__":
    main()
