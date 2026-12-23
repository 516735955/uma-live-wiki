"""Build the battle song pool from the local music catalog."""

import argparse
from functools import lru_cache
from hashlib import sha256
import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

if __package__:
    from .common import DATA, MANIFESTS, characters, key, read_json, source_json, write_manifest
else:
    from common import DATA, MANIFESTS, characters, key, read_json, source_json, write_manifest

SHORT_OR_VARIANT = re.compile(
    r"\b(?:(?:game|anime|tv|short)\s*(?:size|ver(?:sion)?)|solo\s*(?:ver(?:sion)?|vocal))\b"
    r"|ワンコーラス|(?:ゲーム|アニメ)サイズ|ソロ(?:ver|バージョン)"
    r"|[\s\-‐–—－(（\[［【~～]+[^\s]*セリフ[^\n]*$|^セリフ", re.I,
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
    if label.casefold() == "english ver." or any(
        SHORT_OR_VARIANT.search(value) for value in (song["title"], version["title"], label)
    ):
        return None
    if key(song["title"]) == REMASTER and label != "2021 Remastered Version":
        return None
    return version


def timed_lyrics(version_id, lyrics, timelines, audio_track):
    timing = timelines.get(version_id, {})
    if timing.get("timing_quality") == "out_of_range":
        return []
    if timing.get("source_track_id") and timing["source_track_id"] != audio_track:
        return []
    document = lyrics["documents"].get(timing.get("lyric_document_id"), {})
    recording = lyrics["versions"].get(version_id, {})
    translations = recording.get("translation_by_id") or {}
    lines = {line["id"]: (line["text"], translations.get(line["id"]) or line.get("zh", ""))
             for line in document.get("lines", [])}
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
    return [{"t": t, "text": text, "zh": zh} for t, text, zh in timed]


def live_by_song(events):
    result = {}
    for event in events:
        song_ids = {p.get("song_id") for session in event.get("sessions", [])
                    for p in session.get("performances", [])}
        for song_id in song_ids:
            result.setdefault(song_id, []).append({field: event.get(field) for field in ("id", "title", "date")})
    return {song_id: rows[:4] for song_id, rows in result.items()}


@lru_cache(maxsize=512)
def cover_preview(cover):
    if not cover.startswith("/media/music/albums/"):
        return cover
    root = DATA.parent
    source = root / cover.lstrip("/")
    if source.is_file():
        name = sha256(source.read_bytes()).hexdigest()[:20]
        for width in (160, 320, 480):
            preview = f"/media/music/previews/{name}-{width}.webp"
            if (root / preview.lstrip("/")).is_file():
                return preview
    return cover


def build_pool(songs, albums, lyrics, timelines, character_ids, durations=None, creators=(), events=()):
    albums_by_id = {a["id"]: a for a in albums}
    durations = dict(durations or {})
    for album in albums:
        for recording in album.get("songs", []):
            track = track_id(recording.get("url") or "")
            duration = recording.get("duration_ms")
            if track and not durations.get(track) and isinstance(duration, (int, float)) and duration > 0:
                durations[track] = duration / 1000
    creators_by_id = {c["id"]: c["name"] for c in creators}
    performances = live_by_song(events)
    result = {}
    titles = set()
    for song in songs:
        version = quiz_version(song)
        title_key = key(song["title"])
        if not version or song["id"] in result or title_key in titles:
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
            release = timed_release
            album = albums_by_id.get(release["album_id"], {})
            url = timed_release["audio_url"]
            track = timing_track
        lines = timed_lyrics(version["id"], lyrics, timelines, track)
        credits = [{"id": credit["creator_id"], "name": creators_by_id[credit["creator_id"]],
                    "role": credit["role"]} for credit in version.get("credits", [])
                   if credit.get("creator_id") in creators_by_id]
        live_events = [{"id": row.get("event_id") or row.get("id"), "title": row.get("event_title") or row.get("title"),
                        "date": row.get("event_date") or row.get("date")}
                       for row in song.get("performances", []) if row.get("event_id") or row.get("id")]
        date = release.get("release_date") or album.get("release") or song.get("release_date") or ""
        vocalists = release.get("vocalists", [])
        singers = sorted({v["character_id"] for v in vocalists if v.get("character_id") in character_ids})
        if not singers:
            continue
        cover = release.get("cover") or album.get("cover") or song.get("cover") or ""
        size = len(vocalists)
        series = album.get("release_series")
        result[song["id"]] = {
            "id": song["id"], "title": song["title"], "aliases": list(dict.fromkeys(song["aliases"])),
            "cover": cover, "cover_preview": cover_preview(cover),
            "release_date": date, "year": date[:4], "album_id": release["album_id"],
            "album_name": album.get("name") or release.get("album_name") or "",
            "release_series": series if series in SERIES else "other",
            "works": sorted({work for r in releases for work in albums_by_id.get(r["album_id"], {}).get("works", [])}),
            "tier": "ensemble" if size >= 5 else "unit" if size > 1 else "solo" if size else "other",
            "performance_count": song["performance_count"],
            "character_ids": singers,
            "voice_actor_ids": sorted({v["voice_actor_id"] for v in vocalists if v.get("voice_actor_id")}),
            "creator_ids": version["creator_ids"], "creators": credits,
            "live_events": live_events[:4] or performances.get(song["id"], []), "track_id": track, "audio_url": url,
            "first_audible_sec": 0.0, "duration_sec": durations.get(track), "timed_lyrics": lines,
        }
        titles.add(title_key)
    return sorted(result.values(), key=lambda row: (row["title"].casefold(), row["id"]))


def fetch_durations(track_ids):
    result = {}
    for offset in range(0, len(track_ids), 40):
        batch = track_ids[offset:offset + 40]
        query = urlencode({"ids": json.dumps([int(track) for track in batch], separators=(",", ":"))})
        document = source_json("https://music.163.com/api/song/detail/?" + query)
        result.update({str(row["id"]): row["duration"] / 1000 for row in document["songs"] if row.get("duration")})
    if set(track_ids) - result.keys():
        raise ValueError("缺少歌曲时长: " + ", ".join(sorted(set(track_ids) - result.keys())))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest-dir", type=Path, default=MANIFESTS)
    parser.add_argument("--refresh-durations", action="store_true", help="从发行录音的公开元数据补齐时长")
    args = parser.parse_args()
    manifest = args.manifest_dir / "song-pool.json"
    previous = read_json(manifest if manifest.is_file() else MANIFESTS / "song-pool.json")
    durations = {r["track_id"]: r["duration_sec"] for r in previous["songs"] if r.get("duration_sec")}
    inputs = (
        read_json(DATA / "generated/song-catalog.json")["songs"], read_json(DATA / "sources/music/albums.json"),
        read_json(DATA / "sources/music/lyrics.json"), read_json(DATA / "sources/music/lyric-timings.json")["versions"],
        {row["id"] for row in characters() if row.get("role_type") == "uma"},
    )
    catalogs = {"creators": read_json(DATA / "generated/creator-catalog.json")["creators"],
                "events": read_json(DATA / "generated/events-catalog.json")["events"]}
    rows = build_pool(*inputs, durations=durations, **catalogs)
    if args.refresh_durations:
        durations.update(fetch_durations(sorted({r["track_id"] for r in rows if not r["duration_sec"]})))
        rows = build_pool(*inputs, durations=durations, **catalogs)
    if not manifest.is_file() or rows != previous["songs"] or previous.get("count") != len(rows):
        write_manifest(manifest, count=len(rows), songs=rows)
    print(f"歌曲题库共{len(rows)}首，其中{sum(bool(r['timed_lyrics']) for r in rows)}首有定时歌词")


if __name__ == "__main__":
    main()
