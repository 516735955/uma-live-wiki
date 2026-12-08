"""Build the battle song pool from the local music catalog."""

import argparse
import re
from bisect import bisect_right
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

if __package__:
    from .common import DATA, MANIFESTS, characters, key, read_json, write_manifest
else:
    from common import DATA, MANIFESTS, characters, key, read_json, write_manifest

SHORT_OR_VARIANT = re.compile(
    r"\b(?:(?:game|anime|tv|short)\s*(?:size|ver(?:sion)?)|solo\s*(?:ver(?:sion)?|vocal))\b"
    r"|ワンコーラス|(?:ゲーム|アニメ)サイズ|ソロ(?:ver|バージョン)", re.I,
)
SERIES = {"winning-live", "starting-gate", "animation-derby"}
REMASTER = key("帝笑歌劇～讃えよ永久に～")


def track_id(url):
    parts = urlsplit(url)
    params = parse_qs(parts.query)
    if not parts.scheme and parts.path == "/api/audio":
        values = params.get("track", [])
    elif (parts.hostname or "").endswith((".music.163.com", ".music.126.net")) or (
        parts.hostname == "music.163.com" or params.get("server") == ["netease"]
    ):
        values = params.get("id", [])
    else:
        values = []
    return values[0] if len(values) == 1 and re.fullmatch(r"[0-9]+", values[0]) else ""


def quiz_version(song):
    version = next((v for v in song["versions"] if v["id"] == song["original_version_id"]), None)
    if not version or any(row.get("instrumental") is True or row.get("content_type") == "spoken"
                          for row in (song, version)):
        return None
    label = version.get("version_label", "")
    if label.casefold() == "english ver." or SHORT_OR_VARIANT.search(
        f"{song['title']} {version['title']} {label}"
    ):
        return None
    if key(song["title"]) == REMASTER and label != "2021 Remastered Version":
        return None
    return version


def lyric_excerpt(version_id, lyrics, timelines, audio_track):
    timing = timelines.get(version_id, {})
    if timing.get("source_track_id") and timing["source_track_id"] != audio_track:
        return 35.0, []
    document = lyrics["documents"].get(timing.get("lyric_document_id"), {})
    recording = lyrics["versions"].get(version_id, {})
    lines = {line["id"]: (line["text"], line.get("zh", "")) for line in document.get("lines", [])}
    if recording.get("document_id") == timing.get("lyric_document_id"):
        line_ids = recording.get("line_ids") or list(lines)
        for position, text in (recording.get("raw_line_overrides") or {}).items():
            index = int(position)
            if 0 <= index < len(line_ids) and line_ids[index] in lines:
                line_id = line_ids[index]
                lines[line_id] = (text, lines[line_id][1])
    timed = sorted(
        (row["start_ms"] / 1000, *lines[row["line_id"]])
        for row in timing.get("lines", [])
        if row.get("line_id") in lines and row["start_ms"] >= 0 and lines[row["line_id"]][0].strip()
    )
    if not timed:
        return 35.0, []
    starts = [row[0] for row in timed]
    span = starts[-1] - starts[0]
    candidates = [i for i, start in enumerate(starts)
                  if starts[0] + span * .30 <= start <= starts[0] + span * .75]
    best = max(candidates or range(len(starts)), key=lambda i:
               bisect_right(starts, starts[i] + 12) - i)
    snippets = [{"t": t, "text": text, "zh": zh} for t, text, zh in timed[best:best + 4]]
    return starts[best], snippets


def build_pool(songs, albums, lyrics, timelines, character_ids):
    albums_by_id = {a["id"]: a for a in albums}
    result = {}
    for song in songs:
        version = quiz_version(song)
        if not version or song["id"] in result:
            continue
        releases = [
            r for r in version["releases"] if r.get("album_id")
            and not r.get("instrumental") and r.get("content_type") != "spoken"
        ]
        playable = [r for r in releases if track_id(r.get("audio_url") or "")]
        if not playable:
            continue
        release = min(playable, key=lambda r: (r.get("release_date") or "9999", r["album_id"]))
        album = albums_by_id.get(release["album_id"], {})
        url = release["audio_url"]
        track = track_id(url)
        timing_track = timelines.get(version["id"], {}).get("source_track_id")
        timed_release = next((r for r in playable if track_id(r["audio_url"]) == timing_track), None)
        if timed_release:
            url = timed_release["audio_url"]
            track = timing_track
        chorus, snippets = lyric_excerpt(version["id"], lyrics, timelines, track)
        date = release.get("release_date") or album.get("release") or song.get("release_date") or ""
        vocalists = release.get("vocalists", [])
        size = len(vocalists)
        series = album.get("release_series")
        result[song["id"]] = {
            "id": song["id"], "title": song["title"], "aliases": list(dict.fromkeys(song["aliases"])),
            "cover": release.get("cover") or album.get("cover") or song.get("cover") or "",
            "release_date": date, "year": date[:4], "album_id": release["album_id"],
            "album_name": album.get("name") or release.get("album_name") or "",
            "release_series": series if series in SERIES else "other",
            "works": sorted({work for r in releases for work in albums_by_id.get(r["album_id"], {}).get("works", [])}),
            "tier": "ensemble" if size >= 5 else "unit" if size > 1 else "solo" if size else "other",
            "performance_count": song["performance_count"],
            "character_ids": sorted({v["character_id"] for v in vocalists if v.get("character_id") in character_ids}),
            "voice_actor_ids": sorted({v["voice_actor_id"] for v in vocalists if v.get("voice_actor_id")}),
            "creator_ids": version["creator_ids"], "track_id": track, "audio_url": url,
            "intro_start_sec": 0.0, "chorus_start_sec": chorus, "lyric_snippets": snippets,
        }
    return sorted(result.values(), key=lambda row: (row["title"].casefold(), row["id"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest-dir", type=Path, default=MANIFESTS)
    args = parser.parse_args()
    rows = build_pool(
        read_json(DATA / "song_catalog.json")["songs"], read_json(DATA / "albums.json"),
        read_json(DATA / "music/lyrics.json"), read_json(DATA / "music/lyric_timings.json")["versions"],
        {row["id"] for row in characters()},
    )
    write_manifest(args.manifest_dir / "song_pool.json", count=len(rows), songs=rows)
    print(f"歌曲题库共{len(rows)}首，其中{sum(bool(r['lyric_snippets']) for r in rows)}首有定时歌词")


if __name__ == "__main__":
    main()
