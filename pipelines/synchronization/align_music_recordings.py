"""Transfer a verified timeline between casts only when the recordings stay in sync."""

import argparse
from array import array
from copy import deepcopy
from functools import lru_cache
import math
from pathlib import Path
import statistics
import subprocess
import sys
from urllib.parse import urlsplit

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from pipelines.music_pipeline import common
from pipelines.music_pipeline.recordings import version_recordings


@lru_cache(maxsize=12)
def envelope(origin, track):
    """Compare changes in the backing rhythm at 10 ms intervals without retaining audio."""
    url = f"{origin}/api/audio?quality=standard&track={track}"
    try:
        pcm = subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-rw_timeout", "12000000",
            "-i", url, "-t", "600", "-vn", "-ac", "1", "-af", "lowpass=f=200",
            "-ar", "1000", "-f", "s16le", "pipe:1",
        ], capture_output=True, check=True, timeout=65).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    samples = array("h")
    samples.frombytes(pcm)
    if sys.byteorder != "little":
        samples.byteswap()
    energy = [math.log1p(sum(x*x for x in samples[i:i+10])) for i in range(0, len(samples)-9, 10)]
    return [value - prev for prev, value in zip(energy, energy[2:])]


def measure_offset(reference, actual):
    """Require a unique correlation peak at the start, middle and end of both takes."""
    count = min(len(reference), len(actual))
    if count < 4800 or abs(len(reference)-len(actual)) > 200:
        return None
    offsets = []
    for at in (0.16, 0.40, 0.63, 0.84):
        start = int(count * at) - 520
        left = reference[start:start+1040]
        scale = sum(a*a for a in left)
        if scale < 1:
            return None
        def score(shift):
            right = actual[start+shift:start+shift+len(left)]
            norm = math.sqrt(scale * sum(b*b for b in right))
            return sum(a*b for a,b in zip(left,right)) / norm if norm else 0
        peaks = sorted(((score(shift), shift) for shift in range(-180, 181)), reverse=True)
        best, offset = peaks[0]
        if best < .52 or best - max(s for s, i in peaks if abs(i-offset)>5) < .08:
            return None
        offsets.append(offset)
    if max(offsets) - min(offsets) > 2:
        return None
    return round(statistics.median(offsets)*10)


def transfer(timing, target, offset):
    row = deepcopy(timing)
    row.update(source="verified_backing", reused_from=timing["recording_id"],
               recording_id=target["version_id"], source_track_id=target["tracks"][0], offset_ms=offset)
    for line in row["lines"]:
        for part in [line, *line.get("words", [])]:
            for key in ("start_ms", "end_ms"):
                if key in part:
                    part[key] += offset
                    if part[key] < 0 or part[key] >= target["duration_ms"]:
                        return None
    return row


def copy_transcript(lyrics, versions, key, timing):
    """Reuse a reviewed alternate cast's canonical line IDs without copying its track identity."""
    donor = timing["reused_from"]
    original = lyrics["versions"][donor]
    if (key in lyrics["versions"] or versions[key]["instrumental"]
            or versions[key]["content_type"] == "spoken"
            or versions[key]["song_id"] != versions[donor]["song_id"]
            or versions[key]["version_title"] != versions[donor]["version_title"]
            or timing["lyric_document_id"] != original["document_id"]
            or timing["recording_id"] != key or timing["source"] != "verified_backing"):
        raise ValueError("Unverified lyric transfer")
    row = {field: deepcopy(value) for field, value in original.items()
           if field in {"language", "document_id", "line_ids", "uses_all_lines", "kana_by_id",
                        "romaji_by_id", "reading_source_by_id", "translation_by_id",
                        "translation_source_by_id", "translation_credit"}}
    row.update(source="verified_backing", reused_from=donor, source_track_id=versions[key]["tracks"][0])
    lyrics["versions"][key] = row


def verified_matches(origin, limit, song=None, reviewed_casts=False):
    lyrics = common.read_json(common.LYRICS_FILE, {})["versions"]
    timings = common.read_json(common.TIMINGS_FILE, {})["versions"]
    versions = version_recordings(common.read_json(common.SONGS_FILE, {}))
    groups = {}
    for key, rec in versions.items():
        line = lyrics.get(key) or {}
        if (song and rec["song_id"] != song or not rec["tracks"]
                or rec["instrumental"] or rec["content_type"] == "spoken" or not 50 < rec["duration"] < 600):
            continue
        group = (rec["song_id"], rec["version_title"])
        if not reviewed_casts:
            if not line.get("document_id"):
                continue
            group += (line["document_id"], tuple(line.get("line_ids") or []), bool(line.get("uses_all_lines")))
        groups.setdefault(group, []).append(key)
    attempts = 0
    for members in groups.values():
        donors = [key for key in members if timings.get(key, {}).get("alignment") == "complete"
                  and not timings[key].get("timing_quality") and not timings[key].get("reused_from")
                  and timings[key].get("lyric_document_id") == lyrics.get(key, {}).get("document_id")]
        if not donors:
            continue
        for key in members:
            if reviewed_casts and key in lyrics:
                continue
            old = timings.get(key) or {}
            if old.get("manual") or old.get("source") == "manual" or (
                    old.get("lines") and old.get("timing_quality") != "out_of_range"):
                continue
            target = versions[key]
            choices = sorted(donors, key=lambda d: abs(versions[d]["duration"] - target["duration"]))
            for donor in choices[:4 if reviewed_casts else 2]:
                base = versions[donor]
                if abs(base["duration"] - target["duration"]) > (1 if reviewed_casts else 2):
                    continue
                if attempts >= limit:
                    return
                attempts += 1
                reference = envelope(origin, base["tracks"][0])
                actual = envelope(origin, target["tracks"][0])
                if (abs(len(reference)*10-base["duration_ms"]) > 800 or
                        abs(len(actual)*10-target["duration_ms"]) > 800):
                    continue
                offset = measure_offset(reference, actual)
                if offset is None:
                    continue
                row = transfer(timings[donor], target, offset)
                if row:
                    yield key, row
                    break


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--song")
    parser.add_argument("--reviewed-casts", action="store_true",
                        help="transfer missing transcripts for a single reviewed work with identical sung text")
    parser.add_argument("--limit", type=int, default=8)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if urlsplit(args.origin).hostname not in {"localhost", "127.0.0.1"}:
        parser.error("Use a local running player")
    if args.reviewed_casts and not args.song:
        parser.error("Review one work at a time with --song")
    output = common.read_json(common.TIMINGS_FILE, {})
    lyrics = common.read_json(common.LYRICS_FILE, {})
    matches = dict(verified_matches(args.origin, args.limit, args.song, args.reviewed_casts))
    if matches and args.apply:
        if output != common.read_json(common.TIMINGS_FILE, {}) or lyrics != common.read_json(common.LYRICS_FILE, {}):
            raise RuntimeError("Catalog changed during verification, please retry")
        if args.reviewed_casts:
            versions = version_recordings(common.read_json(common.SONGS_FILE, {}))
            for key, timing in matches.items():
                copy_transcript(lyrics, versions, key, timing)
            common.write_json(common.LYRICS_FILE, lyrics)
        output["versions"].update(matches)
        common.write_json(common.TIMINGS_FILE, output)
    print(f"Verified backing alignment for {len(matches)} recordings")


if __name__ == "__main__":
    main()
