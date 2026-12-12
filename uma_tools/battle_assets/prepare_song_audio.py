"""Prepare complete local 128 kbps recordings from the site's song catalogue."""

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
from urllib.request import urlopen


def measure(path, full=False):
    pcm = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", str(path),
        "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1",
    ], capture_output=True, check=True, timeout=60).stdout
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
    if full:
        segments = [[a / 8000, (b + block) / 8000] for a, b in windows if b - a >= 2 * 8000]
        if last - begin >= 10.1 * 8000 and not any(b - a > 10 for a, b in segments):
            segments = [[begin / 8000, (last + block) / 8000]]
        return round(len(samples) / 8000, 3), segments
    return round(min(len(samples) / 8000, last / 8000 + 0.1), 3), begin / 8000


def prepare(pool, assets, origin, jobs, incremental=False):
    target = assets / "song" / "full"
    target.mkdir(parents=True, exist_ok=True)
    index = target / "index.json"
    previous = json.loads(index.read_text(encoding="utf-8")) if index.exists() else {}
    existing = previous.get("tracks", {})
    tracks = {}
    for row in pool["songs"]:
        track = str(row["track_id"])
        duration = float(row.get("duration_sec") or 0)
        if tracks.setdefault(track, duration) != duration:
            raise ValueError(f"歌曲时长记录冲突 {track}")
    if not tracks or not all(t.isascii() and t.isdecimal() and len(t) <= 16 for t in tracks):
        raise ValueError("歌曲清单缺少有效的音轨编号")

    def one(track):
        final = target / (track + ".mp3")
        saved = existing.get(track, {})
        expected = tracks[track]
        relative = "song/full/" + final.name
        if not 10 < expected < 1800:
            return track, None, "duration_unknown"
        if (saved.get("file") == relative and saved.get("bitrate") == 128000
                and saved.get("complete") is True
                and ((incremental and final.name in cached) or
                     (final.is_file() and final.stat().st_size == saved.get("bytes")))
                and abs(saved["duration_sec"] - expected) <= 1 and saved.get("active_segments")):
            return track, saved, None
        try:
            master = assets / "song" / "incoming" / track
            originals = [master.with_suffix(ext) for ext in (".flac", ".wav", ".mp3", ".m4a")
                         if master.with_suffix(ext).is_file()]
            if len(originals) > 1:
                return track, None, "ambiguous_source"
            if originals:
                source = str(originals[0])
            else:
                source = origin.rstrip("/") + "/api/audio?quality=standard&track=" + track
                with urlopen(source + "&info=1", timeout=15) as response:
                    info = json.load(response)
                if info.get("status") != "full" or info.get("actual") != "standard":
                    return track, None, "no_full_recording"
                if abs(info["duration"] / 1000 - expected) > 1:
                    return track, None, "duration_mismatch"
            with TemporaryDirectory(dir=target) as tmp:
                audio = Path(tmp) / "recording.mp3"
                subprocess.run([
                    "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-rw_timeout", "25000000",
                    "-i", source, "-map", "0:a:0", "-vn", "-map_metadata", "-1",
                    "-ac", "2", "-ar", "44100", "-codec:a", "libmp3lame", "-b:a", "128k", str(audio),
                ], capture_output=True, check=True, timeout=120)
                duration, segments = measure(audio, full=True)
                size = audio.stat().st_size
                if abs(duration - expected) > 1 or abs(size * 8 / duration - 128000) > 1500:
                    return track, None, "incomplete_recording"
                os.chmod(audio, 0o644)
                os.replace(audio, final)
                return track, {"file": relative, "bytes": size, "complete": True, "bitrate": 128000,
                               "duration_sec": duration, "first_audible_sec": segments[0][0],
                               "active_segments": segments}, None
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
            return track, None, type(error).__name__

    # Reuse verified recordings by name. A deleted file is queued again.
    cached = set(os.listdir(target)) if incremental else set()
    ready, missing = {}, {}
    with ThreadPoolExecutor(max_workers=jobs) as workers:
        for track, row, error in workers.map(one, sorted(tracks)):
            if row:
                ready[track] = row
            else:
                missing[track] = error
                print("未入库", track, error, file=sys.stderr, flush=True)
    if not ready:
        raise RuntimeError("没有完成校验的整曲")
    updated = {"schema_version": 2, "tracks": ready, "missing": missing}
    if updated != previous:
        with NamedTemporaryFile(mode="w", dir=target, encoding="utf-8", delete=False) as tmp:
            json.dump(updated, tmp, ensure_ascii=False)
            tmp.write("\n")
        os.chmod(tmp.name, 0o644)
        os.replace(tmp.name, index)
    print(f"本站 128 kbps 整曲 {len(ready)}/{len(tracks)} 首就绪", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pool", type=Path)
    parser.add_argument("assets", type=Path)
    parser.add_argument("--incremental", action="store_true")
    parser.add_argument("--origin", help="站内音频服务地址")
    parser.add_argument("--jobs", type=int, choices=range(1, 5), default=2)
    args = parser.parse_args()
    origin = args.origin
    if not origin:
        deployment = args.assets.resolve().parents[1] / "deployment.json"
        port = json.loads(deployment.read_text(encoding="utf-8"))["active"]["port"]
        origin = f"http://127.0.0.1:{int(port)}"
    pool = json.loads(args.pool.read_text(encoding="utf-8"))
    for name in ("published", "additions"):
        manifest = args.assets / "_manifests" / (name + ".json")
        if manifest.is_file():
            pool["songs"].extend(json.loads(manifest.read_text(encoding="utf-8")).get("song", []))
    args.assets.mkdir(parents=True, exist_ok=True)
    with (args.assets / "song.lock").open("a") as lock:
        if os.name == "posix":
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
        prepare(pool, args.assets, origin, args.jobs, args.incremental)
