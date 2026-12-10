#!/usr/bin/env python3
"""Rebuild solo-manifest playable windows from the delivered MP3 files."""

import argparse
import json
import os
import re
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


def segments(path, length, noise, minimum_silence):
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostdin", "-i", str(path),
         "-af", f"silencedetect=noise={noise}:d={minimum_silence}",
         "-f", "null", "-"], capture_output=True, check=True, text=True,
    )
    starts = [float(x) for x in re.findall(r"silence_start: ([0-9.]+)", result.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([0-9.]+)", result.stderr)]
    output, cursor = [], 0.0
    for index, start in enumerate(starts):
        end = ends[index] if index < len(ends) else length
        start, end = max(0.0, start), min(length, end)
        if start > cursor:
            output.append([round(cursor, 3), round(start, 3)])
        cursor = max(cursor, end)
    if cursor < length:
        output.append([round(cursor, 3), round(length, 3)])
    return [part for part in output if part[1] > part[0]]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    parser.add_argument("asset_root", type=Path)
    parser.add_argument("--noise", default="-35dB")
    parser.add_argument("--minimum-silence", type=float, default=0.5)
    parser.add_argument("--cache", type=Path, default=None,
                        help="JSON cache; unchanged audio files are not rescanned")
    args = parser.parse_args()
    document = json.loads(args.manifest.read_text())
    cache_path = args.cache or args.manifest.with_name(args.manifest.name + ".acoustic-cache.json")
    try:
        cache = json.loads(cache_path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        cache = {}
    changed = missing = 0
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
                singer["active_segments"] = cached["active_segments"]
            else:
                singer["active_segments"] = segments(
                    path, duration(path), args.noise, args.minimum_silence,
                )
            next_cache[key] = {**signature, "active_segments": singer["active_segments"]}
            changed += 1
    if missing:
        raise SystemExit(f"refusing to publish incomplete acoustic manifest: {missing} audio files missing")
    if not changed:
        raise SystemExit("refusing to publish empty acoustic manifest")
    fd, name = tempfile.mkstemp(prefix=args.manifest.name + ".", dir=args.manifest.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(document, handle, ensure_ascii=False, separators=(",", ":"))
            handle.write("\n")
        os.replace(name, args.manifest)
    finally:
        if os.path.exists(name):
            os.unlink(name)
    fd, name = tempfile.mkstemp(prefix=cache_path.name + ".", dir=cache_path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(next_cache, handle, ensure_ascii=False, separators=(",", ":"))
            handle.write("\n")
        os.replace(name, cache_path)
    finally:
        if os.path.exists(name):
            os.unlink(name)
    print(json.dumps({"measured": changed, "missing": missing, "noise": args.noise,
                      "minimum_silence": args.minimum_silence}, ensure_ascii=False))


if __name__ == "__main__":
    main()
