"""Prepare verified, locally playable excerpts from the site's song catalogue."""

import argparse
from array import array
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen


# These three WINNING LIVE 24 recordings have no playable URL in the site catalogue.
STORE_PREVIEWS = {
    "2688761896": (1793495828, "夢疾風"),
    "2688763176": (1793495829, "Stay on Course"),
    "2688763177": (1793495831, "以下、勅命"),
}


def published_preview(track):
    store_id, title = STORE_PREVIEWS[track]
    with urlopen(f"https://itunes.apple.com/lookup?id={store_id}&country=jp", timeout=15) as response:
        records = json.load(response)["results"]
    for row in records:
        url = row.get("previewUrl", "")
        source = urlsplit(url)
        if (row.get("trackId") == store_id and row.get("trackName") == title
                and row.get("collectionId") == 1793495826 and source.scheme == "https"
                and source.hostname and source.hostname.endswith(".itunes.apple.com")):
            return url
    raise ValueError("指定录音尚未提供试听")


def measure(path):
    pcm = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", str(path),
        "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1",
    ], capture_output=True, check=True, timeout=20).stdout
    samples = array("h")
    samples.frombytes(pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    block = 800
    windows = []
    audible = bytearray()
    begin = last = None
    for start in range(0, len(samples), block):
        part = samples[start:start + block]
        active = math.sqrt(sum(v * v for v in part) / len(part)) > 200
        audible.append(active)
        if active:
            if begin is None or start - last > 4 * block:
                windows.append([start, start])
                begin = start
            windows[-1][1] = last = start
    if not windows:
        raise ValueError("试听没有可辨识音频")
    begin, last = max(windows, key=lambda window: window[1] - window[0])
    if last - begin < 10.1 * 8000:
        # A spoken or lightly arranged passage can contain several short rests.
        # Choose a single measured window so random starts cannot enter dead air.
        width = 102
        best_count = 0
        for offset in range(len(samples) // block - width + 1):
            window = audible[offset:offset + width]
            if not window[0] or not window[-1] or bytes(11) in window:
                continue
            count = window.count(1)
            if count >= 72 and count > best_count:
                begin, last = offset * block, (offset + width - 1) * block
                best_count = count
        if not best_count:
            raise ValueError("连续试听不足十秒")
    return round(min(len(samples) / 8000, last / 8000 + 0.1), 3), begin / 8000


def prepare(pool, assets, origin, jobs, retain_pool=None):
    target = assets / "song"
    target.mkdir(parents=True, exist_ok=True)
    index = target / "index.json"
    previous = json.loads(index.read_text(encoding="utf-8")) if index.exists() else {}
    existing = previous.get('tracks', {})
    tracks = sorted({str(r["track_id"]) for r in pool["songs"]})
    if not tracks or not all(t.isascii() and t.isdecimal() for t in tracks):
        raise ValueError("歌曲清单缺少有效的音轨编号")
    def one(track):
        final = target / (track + ".mp3")
        saved = existing.get(track, {})
        recipe = ["mp3-128k-window-v2", *STORE_PREVIEWS.get(track, (track,))]
        if final.is_file() and final.stat().st_size == saved.get("bytes") and saved.get("duration_sec", 0) > 10:
            if saved.get("recipe") == recipe:
                return track, saved
            if not saved.get("recipe") and saved.get("store_id") == (STORE_PREVIEWS[track][0] if track in STORE_PREVIEWS else None):
                try:
                    duration, start = measure(final)
                    return track, {**saved, "duration_sec": duration, "first_audible_sec": start, "recipe": recipe}
                except (ValueError, subprocess.SubprocessError):
                    pass
        try:
            with TemporaryDirectory(dir=target) as tmp:
                clip = Path(tmp) / "preview.mp3"
                excerpt = track in STORE_PREVIEWS
                source = published_preview(track) if excerpt else origin.rstrip("/") + "/api/audio?track=" + track
                subprocess.run([
                    "ffmpeg", "-nostdin", "-loglevel", "error", "-rw_timeout", "25000000",
                    "-i", source, "-t", "60",
                    "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-ac", "2", "-ar", "44100",
                    "-codec:a", "libmp3lame", "-b:a", "128k", str(clip),
                ], capture_output=True, check=True, timeout=90)
                duration, start = measure(clip)
                size = clip.stat().st_size
                os.replace(clip, final)
                row = {"file": "song/" + final.name, "bytes": size, "recipe": recipe,
                       "duration_sec": duration, "first_audible_sec": start}
                if excerpt:
                    row.update(excerpt=True, store_id=STORE_PREVIEWS[track][0])
                return track, row
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(f"未能准备 {track}: {type(error).__name__}", file=sys.stderr, flush=True)
            return track, None

    with ThreadPoolExecutor(max_workers=jobs) as workers:
        ready = dict((track, row) for track, row in workers.map(one, tracks) if row)
    if not ready:
        raise RuntimeError("没有可供开局的歌曲试听")
    updated = ready
    retired = (set(previous.get("retired", [])) | set(existing)) - set(tracks)
    retained = {str(row["track_id"]) for row in retain_pool["songs"]} if retain_pool is not None else set()
    pending_removal = sorted(retired & retained)
    def write_index(waiting):
        with NamedTemporaryFile(mode="w", dir=target, encoding="utf-8", delete=False) as tmp:
            json.dump({"schema_version": 1, "tracks": updated, "retired": waiting}, tmp, ensure_ascii=False)
            tmp.write("\n")
        os.chmod(tmp.name, 0o644)
        os.replace(tmp.name, index)

    if updated != existing or sorted(retired) != previous.get("retired", []) or not index.exists():
        write_index(sorted(retired))
    for track in retired - retained:
        if track.isascii() and track.isdecimal():
            (target / (track + ".mp3")).unlink(missing_ok=True)
    if len(pending_removal) != len(retired):
        write_index(pending_removal)
    print(f"站内歌曲试听 {len(ready)}/{len(tracks)} 条就绪", flush=True)
    return len(ready) == len(tracks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pool", type=Path)
    parser.add_argument("assets", type=Path)
    parser.add_argument("--origin", required=True, help="提供 /api/audio 的主站地址")
    parser.add_argument("--jobs", type=int, choices=range(1, 5), default=2)
    parser.add_argument("--retain-pool", type=Path, help="保护仍在退场的上一版试听曲目")
    args = parser.parse_args()
    retained = json.loads(args.retain_pool.read_text(encoding="utf-8")) if args.retain_pool else None
    complete = prepare(json.loads(args.pool.read_text(encoding="utf-8")), args.assets,
                       args.origin, args.jobs, retained)
    raise SystemExit(0 if complete else 2)
