"""Lyrics responsibilities for the canonical catalog pipeline."""
from __future__ import annotations

from difflib import SequenceMatcher

from . import common as pipeline_common
from . import credits as pipeline_credits
from . import recordings as pipeline_recordings


def normalize_lyric_line(value: str) -> str:
    """Normalize source typography without changing lyric wording or casing."""
    text = pipeline_common.unicodedata.normalize("NFC", pipeline_common.html.unescape(str(value or "")))
    text = text.translate(str.maketrans({
        chr(code): chr(code - 0xFEE0)
        for code in [*range(ord("０"), ord("９") + 1), *range(ord("Ａ"), ord("Ｚ") + 1), *range(ord("ａ"), ord("ｚ") + 1)]
    }))
    text = text.translate(str.maketrans({"’": "'", "‘": "'", "`": "'", "´": "'"}))
    text = pipeline_common.re.sub(r"(?:\.{3,}|…{2,})", "…", text)
    text = text.replace("!", "！").replace("?", "？")
    text = pipeline_common.re.sub(r"[\t\r\n\u00a0 ]+", " ", text).strip()
    text = pipeline_common.re.sub(r"\s+([,，。.!！?？:：;；])", r"\1", text)
    text = pipeline_common.re.sub(r"[,，]\s*", ", ", text).rstrip()
    text = pipeline_common.re.sub(r"(?i)([A-Za-z])'(til|cause|em)\b", r"\1 '\2", text)
    return text


def normalize_lyric_lines(lines: list[str]) -> list[str]:
    raw = [str(line or "").strip() for line in lines if str(line or "").strip()]
    if not raw:
        return []
    appended_punctuation = sum(bool(pipeline_common.re.search(r"[,，。.]\s*$", line)) for line in raw) / len(raw) >= 0.8
    normalized = []
    for line in raw:
        value = normalize_lyric_line(line)
        if appended_punctuation:
            value = pipeline_common.re.sub(r"[,，。.]\s*$", "", value).rstrip()
        if value:
            normalized.append(value)
    return normalized


def lyric_document_lines(lyrics: dict[str, pipeline_common.Any], version_id: str) -> list[str]:
    row = (lyrics.get("versions") or {}).get(version_id) or {}
    if isinstance(row.get("lines"), list):
        return normalize_lyric_lines([str(line) for line in row.get("lines") or []])
    document = (lyrics.get("documents") or {}).get(str(row.get("document_id") or "")) or {}
    document_lines = list(document.get("lines") or [])
    by_id = {str(line.get("id") or ""): str(line.get("text") or "") for line in document_lines}
    line_ids = row.get("line_ids") or ([line.get("id") for line in document_lines] if row.get("uses_all_lines") else [])
    return [by_id[line_id] for line_id in line_ids if line_id in by_id]


def lyric_line_key(value: str) -> str:
    # Keep every Unicode letter/number.  The previous ASCII/Japanese allow-list
    # silently removed accented Latin (for example ``café`` became ``caf``),
    # causing distinct lyric lines to collide during timing alignment.
    normalized = pipeline_common.unicodedata.normalize("NFKC", str(value or "")).lower()
    return "".join(char for char in normalized if char.isalnum() or char == "ー")


def lyric_subsequence(needle: list[str], haystack: list[str]) -> list[int] | None:
    """Return the occurrence-aware positions of one exact lyric sequence."""
    positions: list[int] = []
    cursor = 0
    haystack_keys = [lyric_line_key(line) for line in haystack]
    for line in needle:
        key = lyric_line_key(line)
        try:
            index = haystack_keys.index(key, cursor)
        except ValueError:
            return None
        positions.append(index)
        cursor = index + 1
    return positions


def stable_lyric_line_id(document_id: str, text: str, occurrence: int) -> str:
    digest = pipeline_common.hashlib.sha1(f"{document_id}\0{text}\0{occurrence}".encode("utf-8")).hexdigest()[:12]
    return f"lyric-line-{digest}"


def timing_line_positions(lines: list[str], document: list[str]) -> list[int | None]:
    """Match ordered timing text, including one source line split in the document."""
    keys = [lyric_line_key(line) for line in document]
    positions: list[int | None] = []
    cursor = 0
    for line in lines:
        target = lyric_line_key(line)
        found = None
        if target:
            for start in range(cursor, len(keys)):
                joined = ""
                for end in range(start, len(keys)):
                    joined += keys[end]
                    if joined == target:
                        found = start
                        cursor = end + 1
                        break
                    if not target.startswith(joined):
                        break
                if found is not None:
                    break
        positions.append(found)
    return positions


def align_provider_lines(timed: list[dict], expected: list[str]) -> list[dict]:
    """Attach existing provider cues to the canonical text in performance order.

    Anchor both sides of a line in the complete transcript. This disambiguates
    repeated choruses and tolerates split lines, elongated vowels and small
    differences in punctuation. Never interpolate a missing start time.
    """
    def key(text):
        return pipeline_common.re.sub("ー+", "ー", lyric_line_key(text))

    source = [key(row["text"]) for row in timed]
    targets = [key(text) for text in expected]
    starts, ends = {}, {}
    cursor = 0
    for i, text in enumerate(source):
        if text:
            starts[cursor] = i
            cursor += len(text)
            ends[cursor] = i
    matcher = SequenceMatcher(None, "".join(targets), "".join(source), autojunk=False)
    matched = {a + i: b + i for a, b, size in matcher.get_matching_blocks() for i in range(size)}
    aligned = []
    cursor = 0
    previous = -1
    for index, (text, target) in enumerate(zip(expected, targets)):
        start = cursor
        cursor += len(target)
        if not target:
            continue
        hits = [i for i in range(start, cursor) if i in matched]
        if len(hits) < len(target) * .84:
            continue
        first = matched[hits[0]] - (hits[0] - start)
        last = matched[hits[-1]] + cursor - hits[-1]
        # A single provider cue can span multiple rows of the transcript.
        # Highlight those rows together unless a real word timestamp is available.
        if first in starts and starts[first] > previous and last not in ends:
            pos = starts[first]
            combined = target
            for stop in range(index + 1, min(len(targets), index + 4)):
                combined += targets[stop]
                if combined != source[pos]:
                    continue
                cue = timed[pos]
                words = cue.get("words") or []
                boundaries = {}
                length = 0
                for word in words:
                    boundaries[length] = word["start_ms"]
                    length += len(key(word["text"]))
                offsets = [sum(map(len, targets[index:i])) for i in range(index, stop + 1)]
                precise = all(offset in boundaries for offset in offsets)
                for offset, part in zip(offsets, expected[index:stop+1]):
                    at = boundaries[offset] if precise else cue["start_ms"]
                    aligned.append({"text": part, "start_ms": at})
                previous = pos
                break
            continue
        if first not in starts or last not in ends:
            continue
        lo, hi = starts[first], ends[last]
        if lo <= previous or hi < lo or hi - lo > 4:
            continue
        actual = "".join(source[lo:hi+1])
        if actual != target and SequenceMatcher(None, target, actual, autojunk=False).ratio() < .84:
            continue
        previous = hi
        row = {"text": text, "start_ms": timed[lo]["start_ms"]}
        if "end_ms" in timed[hi]:
            row["end_ms"] = timed[hi]["end_ms"]
        parts = timed[lo:hi+1]
        if all(p.get("words") for p in parts):
            words = [word for part in parts for word in part["words"]]
            if lyric_line_key("".join(word["text"] for word in words)) == lyric_line_key(text):
                row["words"] = words
        aligned.append(row)
    return aligned


def canonicalize_lyrics(
    recordings: dict[str, dict[str, pipeline_common.Any]],
    lyrics: dict[str, pipeline_common.Any],
    timings: dict[str, pipeline_common.Any],
) -> tuple[dict[str, pipeline_common.Any], dict[str, pipeline_common.Any]]:
    """Build shared lyric documents and migrate per-recording timing references."""
    source_versions = lyrics.get("versions") or {}
    source_documents = lyrics.get("documents") or {}
    raw_by_version: dict[str, list[str]] = {}
    metadata_by_version: dict[str, dict[str, pipeline_common.Any]] = {}
    for version_id, row in source_versions.items():
        # A previously reflowed recording keeps annotations on the published
        # line breaks. Preserve its separate source wrapping for future audits.
        raw_lines = list(row.get("raw_lines") or [])
        if raw_lines and row.get("document_id") and any(key.endswith("_by_id") for key in row):
            raw_lines = lyric_document_lines(lyrics, version_id)
        if not raw_lines:
            if isinstance(row.get("lines"), list):
                raw_lines = [str(line) for line in row.get("lines") or []]
            else:
                document = source_documents.get(str(row.get("document_id") or "")) or {}
                document_lines = list(document.get("lines") or [])
                by_id = {str(line.get("id") or ""): str(line.get("text") or "") for line in document_lines}
                line_ids = row.get("line_ids") or ([line.get("id") for line in document_lines] if row.get("uses_all_lines") else [])
                raw_lines = [by_id[line_id] for line_id in line_ids if line_id in by_id]
                for index, text in (row.get("raw_line_overrides") or {}).items():
                    position = int(index)
                    if 0 <= position < len(raw_lines):
                        raw_lines[position] = str(text)
        raw_by_version[version_id] = raw_lines
        metadata_by_version[version_id] = {
            key: value for key, value in row.items()
            if key not in {"lines", "raw_lines", "raw_line_overrides", "document_id", "line_ids", "uses_all_lines"}
        }

    versions_by_song: dict[str, list[str]] = {}
    for version_id in raw_by_version:
        recording = recordings.get(version_id) or {}
        song_id = str(recording.get("song_id") or version_id)
        versions_by_song.setdefault(song_id, []).append(version_id)

    documents: dict[str, dict[str, pipeline_common.Any]] = {}
    migrated_versions: dict[str, dict[str, pipeline_common.Any]] = {}
    for song_id, version_ids in sorted(versions_by_song.items()):
        # For equally long versions, keep the published document's spelling.
        # A new alternate take may collapse spaces or use other punctuation.
        ordered = sorted(version_ids, key=lambda item: (
            -len(normalize_lyric_lines(raw_by_version[item])),
            source_versions[item].get("document_id") != f"{song_id}-lyrics",
            bool(source_versions[item].get("raw_line_overrides")),
            item,
        ))
        clusters: list[dict[str, pipeline_common.Any]] = []
        for version_id in ordered:
            normalized = normalize_lyric_lines(raw_by_version[version_id])
            if not normalized:
                continue
            sequence = lyric_line_key("".join(normalized))
            match = next((cluster for cluster in clusters if
                          (sequence == lyric_line_key("".join(cluster["lines"])) and not any(key.startswith('translat') or key.endswith('_by_id') for key in metadata_by_version[version_id]))
                          or lyric_subsequence(normalized, cluster["lines"]) is not None), None)
            if match is None:
                match = {"lines": normalized, "versions": []}
                clusters.append(match)
            match["versions"].append(version_id)

        for cluster_index, cluster in enumerate(clusters):
            normalized = cluster["lines"]
            if cluster_index == 0:
                document_id = f"{song_id}-lyrics"
            else:
                digest = pipeline_common.hashlib.sha1("\n".join(normalized).encode("utf-8")).hexdigest()[:10]
                document_id = f"{song_id}-lyrics-{digest}"
            occurrences: dict[str, int] = {}
            document_lines = []
            for text in normalized:
                occurrences[text] = occurrences.get(text, 0) + 1
                document_lines.append({
                    "id": stable_lyric_line_id(document_id, text, occurrences[text]),
                    "text": text,
                })
            documents[document_id] = {
                "language": metadata_by_version[cluster["versions"][0]].get("language") or "",
                "lines": document_lines,
            }
            for version_id in cluster["versions"]:
                source_lines = normalize_lyric_lines(raw_by_version[version_id])
                positions = lyric_subsequence(source_lines, normalized)
                reflowed = positions is None and lyric_line_key("".join(source_lines)) == lyric_line_key("".join(normalized))
                if reflowed:
                    positions = list(range(len(normalized)))
                if positions is None:
                    continue
                row = dict(metadata_by_version[version_id])
                row["document_id"] = document_id
                selected_ids = [document_lines[index]["id"] for index in positions]
                original = source_versions[version_id]
                old_doc = source_documents.get(original.get("document_id")) or {}
                old_ids = original.get("line_ids") or [line["id"] for line in old_doc.get("lines") or []]
                if old_ids != selected_ids and any(key.endswith("_by_id") for key in row):
                    if len(old_ids) != len(selected_ids):
                        raise ValueError(f"Cannot safely remap annotations for {version_id}")
                    for field in list(row):
                        if field.endswith("_by_id"):
                            row[field] = {new: row[field][old] for old, new in zip(old_ids, selected_ids) if old in row[field]}
                if positions == list(range(len(document_lines))):
                    row["uses_all_lines"] = True
                else:
                    row["line_ids"] = selected_ids
                raw_lines = raw_by_version[version_id]
                canonical_lines = [document_lines[index]["text"] for index in positions]
                raw_overrides = {
                    str(index): raw
                    for index, (raw, canonical) in enumerate(zip(raw_lines, canonical_lines))
                    if raw != canonical
                }
                if original.get("raw_lines") and original.get("document_id"):
                    row["raw_lines"] = original["raw_lines"]
                elif reflowed:
                    row["raw_lines"] = raw_lines
                elif raw_overrides:
                    row["raw_line_overrides"] = raw_overrides
                migrated_versions[version_id] = row

    timing_versions: dict[str, pipeline_common.Any] = {}
    for version_id, source in (timings.get("versions") or {}).items():
        lyric_row = migrated_versions.get(version_id) or {}
        document_id = str(lyric_row.get("document_id") or "")
        document = documents.get(document_id) or {}
        text_by_id = {str(line.get("id") or ""): str(line.get("text") or "") for line in document.get("lines") or []}
        expected_ids = list(lyric_row.get("line_ids") or ([line.get("id") for line in document.get("lines") or []] if lyric_row.get("uses_all_lines") else []))
        expected_text = [text_by_id.get(line_id, "") for line_id in expected_ids]
        raw_timing_lines = list(source.get("lines") or [])
        previous_document = source_documents.get(str(source.get("lyric_document_id") or "")) or {}
        previous_text_by_id = {
            str(line.get("id") or ""): str(line.get("text") or "")
            for line in previous_document.get("lines") or []
        }
        raw_timing_text = [
            str(
                line.get("text")
                or line.get("source_text")
                or previous_text_by_id.get(str(line.get("line_id") or ""))
                or ""
            )
            for line in raw_timing_lines
        ]
        normalized_timing = [normalize_lyric_line(text) for text in raw_timing_text]
        positions = timing_line_positions(normalized_timing, expected_text)
        aligned_ids = [expected_ids[index] if index is not None else "" for index in positions]
        lines = []
        out_of_range = False
        recording = recordings.get(version_id) or {}
        duration_ms = int(recording.get("duration_ms") or 0)
        if not duration_ms and recording.get("duration"):
            duration_ms = int(float(recording["duration"]) * 1000)
        for index, item in enumerate(raw_timing_lines):
            raw_text = raw_timing_text[index]
            normalized_text = normalized_timing[index] if index < len(normalized_timing) else ""
            line_id = aligned_ids[index] if index < len(aligned_ids) else ""
            try:
                start_ms = int(item.get("start_ms"))
            except (TypeError, ValueError):
                out_of_range = True
                continue
            if duration_ms and start_ms >= duration_ms:
                # Retain the original recording data for correction, but the
                # catalog excludes the entire unreliable clock from playback.
                out_of_range = True
            if start_ms < 0 or (lines and start_ms < lines[-1]["start_ms"]):
                out_of_range = True
                continue
            migrated = {"start_ms": start_ms, "line_id": line_id}
            end_value = item.get("end_ms")
            if end_value is not None:
                try:
                    end_ms = int(end_value)
                except (TypeError, ValueError):
                    end_ms = start_ms
                if end_ms < start_ms or (duration_ms and end_ms > duration_ms):
                    out_of_range = True
                else:
                    migrated["end_ms"] = end_ms
            words = item.get("words")
            if isinstance(words, list):
                clean_words = []
                upper = migrated.get("end_ms") or duration_ms
                if index + 1 < len(raw_timing_lines):
                    following = raw_timing_lines[index + 1].get("start_ms")
                    if isinstance(following, int):
                        upper = min(upper or following, following)
                for word in words:
                    if not isinstance(word, dict) or not str(word.get("text") or ""):
                        continue
                    try:
                        word_start = int(word.get("start_ms"))
                        word_end = int(word.get("end_ms"))
                    except (TypeError, ValueError):
                        continue
                    if (word_end <= word_start or word_start < start_ms or (upper and word_end > upper)
                            or (clean_words and word_start < clean_words[-1]["end_ms"])):
                        continue
                    clean_words.append({"text": str(word["text"]), "start_ms": word_start, "end_ms": word_end})
                if clean_words and len(clean_words) == len(words) and lyric_line_key("".join(word["text"] for word in clean_words)) == lyric_line_key(raw_text):
                    migrated["words"] = clean_words
            canonical_text = text_by_id.get(line_id, "")
            if not line_id or not normalized_text or normalized_text != canonical_text or raw_text != canonical_text:
                migrated["source_text"] = raw_text
            lines.append(migrated)
        starts = [line["start_ms"] for line in lines]
        # Some providers stamp an entire transcript at 00:00. A chorus with
        # simultaneous lines is fine as long as the clock also advances.
        if len(starts) > 1 and starts[0] == starts[-1]:
            out_of_range = True
        monotonic = all(current > previous for previous, current in zip(starts, starts[1:]))
        matched = sum(bool(line.get("line_id")) for line in lines)
        alignment = "complete" if lines and [line["line_id"] for line in lines] == expected_ids and monotonic and not out_of_range and source.get("timing_quality") != "out_of_range" else ("partial" if matched else "review")
        timing_versions[version_id] = {
            **{key: value for key, value in source.items() if key != "lines"},
            "recording_id": version_id,
            "lyric_document_id": document_id,
            "alignment": alignment,
            "lines": lines,
        }
        if out_of_range:
            timing_versions[version_id]["timing_quality"] = "out_of_range"

    result = {"schema_version": 2, "documents": documents, "versions": migrated_versions}
    # Keep generated readings only when the canonical text and line identity still match.
    shared = lyrics.get("reading_tokens_by_id") or {}
    if shared:
        result["reading_tokens_by_id"] = {
            line["id"]: shared[line["id"]]
            for doc in documents.values() for line in doc.get("lines", [])
            if line["id"] in shared and "".join(token["text"] for token in shared[line["id"]]) == line["text"]
        }
    return (
        result,
        {"schema_version": 2, "versions": timing_versions},
    )


def milliseconds(minutes: str, seconds: str, fraction: str | None) -> int:
    digits = fraction or "0"
    fraction_ms = int((digits + "000")[:3])
    return (int(minutes) * 60 + int(seconds)) * 1000 + fraction_ms


def lyric_placeholder(text: str) -> bool:
    return bool(pipeline_common.re.fullmatch(
        r"(?:纯音乐(?:[，,]\s*请欣赏)?|純音楽|instrumental|off\s*vocal|(?:Sorry[，,]\s*)?(?:此歌曲)?暂无(?:文本)?歌[词詞])[。.!！]?",
        text, pipeline_common.re.I,
    ))


def parse_lyric(raw: str, *, include_untimed: bool = False) -> tuple[list[dict[str, pipeline_common.Any]], list[dict[str, str]]]:
    lines: list[dict[str, pipeline_common.Any]] = []
    credits: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    source = str(raw or "").lstrip("\ufeff").replace("\r", "")
    offset_match = pipeline_common.re.search(r'\[offset:\s*([+-]?\d+)\]', source, pipeline_common.re.I)
    offset = int(offset_match.group(1)) if offset_match else 0
    timestamp = r'\[(\d+):(\d{1,2})(?:[.:](\d+))?\]'
    for raw_line in source.split("\n"):
        raw_line = raw_line.strip()
        prefix = pipeline_common.re.match(rf'(?:{timestamp})+', raw_line)
        if not prefix and pipeline_common.re.match(r'^\[\d+:\d+', raw_line):
            continue
        text = raw_line[prefix.end():].strip() if prefix else raw_line
        if not text or text.startswith('[') and text.endswith(']'):
            continue
        credit = pipeline_common.CREDIT_LINE_RE.match(text)
        compound = pipeline_common.COMBINED_CREDIT_RE.match(text)
        if credit or compound:
            labels, names = pipeline_common.re.split(r'[:：]', text, maxsplit=1)
            labels = pipeline_common.re.split(r'\s*[・/&、]\s*', labels.strip()) if compound else [labels.strip()]
            for label in labels:
                role = pipeline_common.ROLE_LABELS.get(label.lower(), "")
                for raw_name in pipeline_credits.split_creators(names.strip()):
                    name, affiliations = pipeline_credits.creator_identity(raw_name)
                    key = (role, pipeline_recordings.normalized_name(name))
                    if not role or not name or key in seen:
                        continue
                    seen.add(key)
                    credits.append({"role": role, "name": name, **({"affiliation": affiliations[0]} if affiliations else {})})
            continue
        if lyric_placeholder(text) or pipeline_common.NO_LYRIC_RE.match(text):
            continue
        if prefix:
            for stamp in pipeline_common.re.finditer(timestamp, prefix.group()):
                lines.append({"start_ms": max(0, milliseconds(*stamp.groups()) - offset), "text": text})
        elif include_untimed:
            lines.append({"text": text})
    if all("start_ms" in line for line in lines):
        lines.sort(key=lambda line: line["start_ms"])
    return lines, credits


def parse_plain_lyric(raw: str) -> tuple[list[dict[str, pipeline_common.Any]], list[dict[str, str]]]:
    """Read complete text even when only some lines have timestamps."""
    lines, credits = parse_lyric(raw, include_untimed=True)
    return [{"text": row["text"]} for row in lines], credits


def clean_wiki_lyric_cell(value: str) -> list[str]:
    text = pipeline_common.re.sub(r"<ref\b[^>]*>[\s\S]*?</ref>|<ref\b[^>]*/>", "", value, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r"<br\s*/?>", "\n", text, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r"\{\{\s*(?:ruby|furigana)\s*\|\s*([^|{}]+)\|[^{}]*\}\}", r"\1", text, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r"\{\{\s*(?:color|lang)\s*\|[^{}|]+\|\s*([^{}]+)\}\}", r"\1", text, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r"\{\{[^{}]*\}\}", "", text)
    text = pipeline_common.re.sub(r"\[\[[^]|]+\|([^]]+)\]\]", r"\1", text)
    text = pipeline_common.re.sub(r"\[\[([^]]+)\]\]", r"\1", text)
    text = pipeline_recordings.clean_markup(text.replace("'''", "").replace("''", ""))
    return [pipeline_common.re.sub(r"[\t ]+", " ", line).strip() for line in text.splitlines() if line.strip()]


def parse_wiki_song(page: dict[str, pipeline_common.Any], original_versions: dict[str, str]) -> tuple[str, list[str]]:
    source = page.get("wikitext") or ""
    title_match = pipeline_common.re.search(r"^\s*\|\s*title_jp\s*=\s*(.+?)\s*$", source, pipeline_common.re.I | pipeline_common.re.M)
    if not title_match:
        return "", []
    version_id = original_versions.get(pipeline_recordings.folded_title(pipeline_recordings.clean_markup(title_match.group(1)))) or ""
    if not version_id:
        return "", []
    section_match = pipeline_common.re.search(r"^==\s*Lyrics\s*==\s*$([\s\S]*?)(?=^==[^=]|\Z)", source, pipeline_common.re.I | pipeline_common.re.M)
    if not section_match:
        return "", []
    table_match = pipeline_common.re.search(r"\{\|[^\n]*\blyrics\b[^\n]*\n([\s\S]*?)\n\|\}", section_match.group(1), pipeline_common.re.I)
    if not table_match:
        return "", []
    lines: list[str] = []
    for row in pipeline_common.re.split(r"\n\|-\s*\n", table_match.group(1)):
        row = row.strip()
        if not row or row.startswith("!"):
            continue
        cell_lines = row.splitlines()
        first_index = next((index for index, line in enumerate(cell_lines) if line.startswith("|") and not line.startswith("|-")), -1)
        if first_index < 0:
            continue
        first_cell: list[str] = [cell_lines[first_index][1:].lstrip()]
        for line in cell_lines[first_index + 1:]:
            if line.startswith("|"):
                break
            first_cell.append(line)
        lines.extend(clean_wiki_lyric_cell("\n".join(first_cell).split("||", 1)[0]))
    if len(lines) < 4 or not pipeline_common.re.search(r"[ぁ-ゟ゠-ヿ一-龯]", "".join(lines)):
        return "", []
    return version_id, lines


def language_of(lines: list[dict[str, pipeline_common.Any]]) -> str:
    text = "".join(str(line.get("text") or "") for line in lines)
    if pipeline_common.re.search(r"[ぁ-ゟ゠-ヿ]", text):
        return "ja"
    if pipeline_common.re.search(r"[一-龯]", text):
        return "zh-Hans"
    return "en"


def folded_lyric(lines: list[str]) -> str:
    return pipeline_common.re.sub(
        r"[^0-9a-zぁ-んァ-ヶー一-龯]+",
        "",
        pipeline_common.unicodedata.normalize("NFKC", "".join(lines)).lower(),
    )
