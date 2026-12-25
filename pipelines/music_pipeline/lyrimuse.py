"""Small process adapter for the LyriMuse lyric engine.

The engine remains an independently built GPL application.  This module only
uses its documented ``search-lyrics`` JSON-line interface and converts the
winning candidate into this repository's source shape.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from difflib import SequenceMatcher

from . import common
from .lyrics import align_provider_lines, parse_lyric


def executable() -> str:
    return str(os.environ.get("UMA_LYRIMUSE_BIN") or "lyrimuse-engine")


def available(binary: str | None = None) -> bool:
    """Return whether the optional engine can be started in this environment."""
    command = binary or executable()
    return os.path.isfile(command) and os.access(command, os.X_OK) if os.path.sep in command else bool(shutil.which(command))


_YRC_LINE = re.compile(r"^\[(\d+)\s*,\s*(\d+)\](.*)$")
_YRC_WORD = re.compile(r"\((\d+)\s*,\s*(\d+)\s*,\s*\d+\)")


def parse_yrc(raw: str) -> list[dict]:
    """Decode LyriMuse's YRC payload, retaining verified word intervals.

    YRC uses absolute millisecond offsets for both the line header and each
    word. Metadata lines (``[ti:]``, ``[kana:]`` and friends) are ignored.
    """
    parsed = []
    for raw_line in str(raw or "").replace("\r", "").split("\n"):
        match = _YRC_LINE.match(raw_line.strip())
        if not match:
            continue
        start, duration = (int(value) for value in match.groups()[:2])
        body = match.group(3)
        starts = list(_YRC_WORD.finditer(body))
        if not starts:
            continue
        words = []
        for index, item in enumerate(starts):
            text_start = item.end()
            text_end = starts[index + 1].start() if index + 1 < len(starts) else len(body)
            text = body[text_start:text_end]
            if not text:
                continue
            word_start = int(item.group(1))
            word_end = word_start + int(item.group(2))
            words.append({"text": text, "start_ms": word_start, "end_ms": word_end})
        text = "".join(word["text"] for word in words).strip()
        if text:
            parsed.append({"text": text, "start_ms": start, "end_ms": start + duration, "words": words})
    return parsed


def _candidate_lines(candidate: dict) -> list[dict]:
    yrc = candidate.get("lyrics_yrc")
    if yrc:
        word_lines = parse_yrc(yrc)
        if word_lines:
            return word_lines
    value = (candidate.get("lyrics") or candidate.get("lyrics_lrc") or candidate.get("lyrics_yrc")
             or candidate.get("lyrics_text") or candidate.get("body") or "")
    if isinstance(value, list):
        lines = []
        for row in value:
            if not isinstance(row, dict) or not row.get("text"):
                continue
            item = {"text": str(row["text"])}
            for target, names in (("start_ms", ("start_ms", "startMs", "start")),
                                  ("end_ms", ("end_ms", "endMs", "end"))):
                for name in names:
                    if row.get(name) is not None:
                        number = float(row[name])
                        item[target] = int(number * 1000 if number < 10000 else number)
                        break
            if isinstance(row.get("words"), list):
                item["words"] = row["words"]
            lines.append(item)
        return lines
    if not isinstance(value, str):
        return []
    lines, _ = parse_lyric(value, include_untimed=True)
    return lines


def _candidate(result: dict, recording: dict | None = None, expected_lines: list[str] | None = None) -> dict | None:
    rows = result.get("candidates") if isinstance(result, dict) else None
    if not isinstance(rows, list):
        return None
    usable = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        if recording and not _matches_identity(row, recording):
            continue
        try:
            lines = _candidate_lines(row)
        except (ValueError, TypeError, OverflowError):
            continue
        for line in lines:
            if line.get("words") and not _valid_timing([line], recording or {}):
                line.pop("words")
        if recording and not _valid_timing(lines, recording):
            continue
        if not lines:
            continue
        row = dict(row)
        row["_lines"] = lines
        if expected_lines:
            expected = common.re.sub(r"\s+", "", "".join(expected_lines))
            actual = common.re.sub(r"\s+", "", "".join(line.get("text", "") for line in lines))
            row["_text_similarity"] = SequenceMatcher(None, expected, actual, autojunk=False).ratio()
            aligned = align_provider_lines([line for line in lines if isinstance(line.get("start_ms"), int)], expected_lines)
            row["_line_coverage"] = len(aligned) / len(expected_lines)
        else:
            row["_text_similarity"] = 0.0
            row["_line_coverage"] = 0.0
        usable.append(row)
    usable.sort(key=lambda row: (
        row["_line_coverage"] >= .90,
        row["_line_coverage"],
        sum(bool(line.get("words")) for line in row["_lines"]),
        float(row.get("_text_similarity") or 0),
        bool(any("start_ms" in line for line in row["_lines"])),
        float(row.get("score") or 0),
    ), reverse=True)
    return usable[0] if usable else None


def _matches_identity(candidate: dict, recording: dict) -> bool:
    """Reject an explicit title/artist mismatch while allowing engine aliases."""
    title = candidate.get("title") or candidate.get("track_name") or candidate.get("trackName")
    expected = recording.get("version_title") or recording.get("song_title")
    if expected and not title:
        return False
    duration = recording.get("duration") or 0
    reported = candidate.get("source_reported_duration_secs") or 0
    if duration and reported and abs(float(duration) - float(reported)) > 2:
        return False
    if title and expected and common.re.sub(r"\W+", "", str(title).casefold()) != common.re.sub(r"\W+", "", str(expected).casefold()):
        return False
    album = candidate.get("album") or candidate.get("album_name") or candidate.get("albumName")
    expected_albums = [release.get("album_name") for release in recording.get("releases") or [] if release.get("album_name")]
    album_key = common.re.sub(r"\W+", "", str(album or "").casefold())
    album_match = bool(album_key and any(
        album_key == re.sub(r"\W+", "", str(value).casefold()) for value in expected_albums
    ))
    artist = candidate.get("artist") or candidate.get("artist_name") or candidate.get("artistName")
    if recording.get("artists") and not artist:
        return False
    if artist and recording.get("artists"):
        names = [common.re.sub(r"\W+", "", str(item).casefold()) for item in recording["artists"]]
        source = common.re.sub(r"\W+", "", str(artist).casefold())
        matches = sum(bool(name and name in source) for name in set(names))
        # Some official recording metadata lists the full cast while the
        # source catalog credits only the lead vocalist.  An exact title,
        # duration and album identity makes that single-artist result safe.
        required = 1 if album_match and title and duration and reported else min(2, len(set(names)))
        if matches < required:
            return False
    return True


def _valid_timing(lines: list[dict], recording: dict) -> bool:
    """Reject impossible or cross-recording time axes before persistence."""
    releases = recording.get("releases") or []
    duration = recording.get("duration_ms") or (releases[0].get("duration_ms") if releases else 0)
    if not duration and recording.get("duration"):
        duration = float(recording["duration"]) * 1000
    duration = int(duration or 0)
    previous = -1
    for line in lines:
        start = line.get("start_ms")
        end = line.get("end_ms", start)
        # Harmony lines can share a start time.
        if not isinstance(start, int) or start < 0 or start < previous or end is None or end < start:
            return False
        if duration and (start >= duration or end > duration):
            return False
        previous = start
        last_word_end = start
        for word in line.get("words") or []:
            if (not isinstance(word, dict) or not isinstance(word.get("start_ms"), int)
                    or not isinstance(word.get("end_ms"), int)
                    or word["start_ms"] < last_word_end or word["end_ms"] <= word["start_ms"]
                    or word["end_ms"] > end):
                return False
            last_word_end = word["end_ms"]
    return True


def search(recording: dict, *, timeout: int = 35, binary: str | None = None,
           expected_lines: list[str] | None = None) -> tuple[dict | None, str]:
    """Search LyriMuse and return a normalized candidate or an error string."""
    command = binary or executable()
    args = [command, "search-lyrics", "--title", str(recording.get("version_title") or recording.get("song_title") or "")]
    artists = str(recording.get("artists", [""])[0] if recording.get("artists") else "")
    if artists:
        args += ["--artist", artists]
    releases = recording.get("releases") or []
    if releases and releases[0].get("album_name"):
        args += ["--album", str(releases[0]["album_name"])]
    duration = recording.get("duration") or (releases[0].get("duration") if releases else 0)
    if duration:
        args += ["--duration", str(float(duration))]
    try:
        proc = subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired:
        return None, "engine timeout"
    except OSError as error:
        return None, str(error)
    if proc.returncode != 0:
        return None, (proc.stderr or f"LyriMuse exited {proc.returncode}").strip()[:400]
    last = None
    for raw in proc.stdout.splitlines():
        try:
            value = common.json.loads(raw)
        except common.json.JSONDecodeError:
            continue
        if isinstance(value, dict):
            last = value
    chosen = _candidate(last or {}, recording, expected_lines)
    if not chosen:
        return None, "no verified LyriMuse candidate"
    lines = chosen.pop("_lines")
    if not _valid_timing(lines, recording):
        return None, "LyriMuse candidate has invalid timing"
    return {
        "lines": lines,
        "source": "lyrimuse",
        "source_url": str(chosen.get("source_url") or chosen.get("url") or ""),
        "source_id": str(chosen.get("source_id") or chosen.get("id") or chosen.get("source") or ""),
        "score": chosen.get("score"),
        "candidate": {key: value for key, value in chosen.items() if key not in {"lyrics", "lyrics_lrc", "lyrics_yrc", "lyrics_text", "body", "_text_similarity", "_line_coverage", "_line_precision"}},
    }, ""
