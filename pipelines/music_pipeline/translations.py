"""Safe NetEase lyric translations for already verified canonical recordings.

This module never chooses a recording. Callers must provide the exact NetEase
track id and the canonical lyric/timing pair for that recording. Only a tlyric
whose original timed lines match the canonical text and start times is turned
into a mergeable patch.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any

SOURCE = "netease_tlyric"
_LRC_LINE = re.compile(r"^\s*(?:\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\])\s*(.*?)\s*$")
_META = re.compile(r"^\[(?:ar|al|by|offset|re|ti|ve|kana|romaji)\s*:", re.I)
_BAD = re.compile(r"(?:https?://|www\.|music\.163|网易云|網易雲|扫码|掃碼|关注|關注|广告|廣告)", re.I)


def normalize_line(value: Any) -> str:
    """Normalize punctuation/width only; never translate or remove ideographs."""
    text = unicodedata.normalize("NFKC", str(value or "")).replace("\u00a0", " ")
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([,，。.!！?？:：;；])", r"\1", text)
    return text


def parse_lrc(value: str) -> list[dict[str, Any]]:
    """Parse timed LRC, ignoring metadata and retaining repeated timestamps."""
    rows: list[dict[str, Any]] = []
    for raw in str(value or "").replace("\r", "").split("\n"):
        if _META.match(raw.strip()):
            continue
        match = _LRC_LINE.match(raw)
        if not match:
            continue
        minutes, seconds, fraction, text = match.groups()
        if not text.strip():
            continue
        fraction = (fraction or "0")
        millis = int(fraction) * (10 if len(fraction) == 2 else 1 if len(fraction) == 3 else 100)
        rows.append({"start_ms": int(minutes) * 60_000 + int(seconds) * 1_000 + millis, "text": text.strip()})
    return rows


def _timed_lines(timings: dict[str, Any], version_id: str) -> list[dict[str, Any]]:
    row = (timings.get("versions") or {}).get(version_id) or {}
    return [item for item in row.get("lines") or [] if isinstance(item, dict) and item.get("line_id") is not None]


def _canonical_lines(lyrics: dict[str, Any], timings: dict[str, Any], version_id: str) -> list[dict[str, Any]]:
    version = (lyrics.get("versions") or {}).get(version_id) or {}
    document = (lyrics.get("documents") or {}).get(version.get("document_id") or "") or {}
    by_id = {str(item.get("id")): item.get("text", "") for item in document.get("lines") or []}
    line_ids = version.get("line_ids") or (
        [item.get("id") for item in document.get("lines") or []] if version.get("uses_all_lines") else []
    )
    timing_rows = _timed_lines(timings, version_id)
    if not line_ids or [row.get("line_id") for row in timing_rows] != line_ids:
        return []
    if any(line_id not in by_id for line_id in line_ids):
        return []
    return [{"line_id": key, "text": by_id[key], "start_ms": int(row["start_ms"])}
            for key, row in zip(line_ids, timing_rows)]


def _reject_translation(text: str) -> bool:
    value = normalize_line(text)
    return not value or bool(_BAD.search(value)) or len(value) > 500


def align_translation(original_lrc: str, translation_lrc: str, canonical_lines: list[dict[str, Any]], *, tolerance_ms: int = 150) -> dict[str, str] | None:
    """Return line-id translations only when original text and timing both match."""
    originals = parse_lrc(original_lrc)
    translations = parse_lrc(translation_lrc)
    if not originals or not translations or not canonical_lines:
        return None
    if any(_reject_translation(row["text"]) for row in translations):
        return None
    # The original LRC often has extra credit rows. Never zip two lists by
    # position. Require a unique text + time match for every canonical line.
    pairs = []
    for line in canonical_lines:
        matches = [row for row in originals
                   if abs(row["start_ms"] - line["start_ms"]) <= tolerance_ms
                   and normalize_line(row["text"]) == normalize_line(line["text"])]
        if len(matches) != 1:
            return None
        pairs.append((matches[0]["start_ms"], line["line_id"]))
    mapping = {}
    for row in translations:
        keys = [key for ms, key in pairs if abs(ms - row["start_ms"]) <= tolerance_ms]
        if len(keys) != 1 or keys[0] in mapping:
            continue
        mapping[keys[0]] = row["text"]
    if len(mapping) < len(canonical_lines) * .6:
        return None
    return mapping


def build_patch(version_id: str, track_id: str, payload: dict[str, Any], lyrics: dict[str, Any], timings: dict[str, Any], *, tolerance_ms: int = 150) -> dict[str, Any] | None:
    """Build a non-destructive patch from one exact NetEase response."""
    if not str(track_id).isdigit() or not isinstance(payload, dict):
        return None
    version = (lyrics.get("versions") or {}).get(version_id) or {}
    if str(version.get("source_track_id") or "") != str(track_id):
        return None
    timing_version = (timings.get("versions") or {}).get(version_id) or {}
    if timing_version.get("source_track_id") and str(timing_version["source_track_id"]) != str(track_id):
        return None
    canonical = _canonical_lines(lyrics, timings, version_id)
    original = ((payload.get("lrc") or {}).get("lyric") or "")
    translated = ((payload.get("tlyric") or {}).get("lyric") or "")
    mapping = align_translation(original, translated, canonical, tolerance_ms=tolerance_ms)
    if not mapping:
        return None
    existing = version.get("translation_by_id") or {}
    source_existing = version.get("translation_source_by_id") or {}
    merged = {str(key): value for key, value in existing.items()}
    sources = {str(key): value for key, value in source_existing.items()}
    for line_id, text in mapping.items():
        if line_id not in merged or not str(merged[line_id]).strip():
            merged[line_id] = text
            sources[line_id] = SOURCE
    return {"version_id": version_id, "source_track_id": str(track_id), "translation_by_id": merged, "translation_source_by_id": sources}
