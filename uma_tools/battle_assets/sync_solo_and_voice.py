"""Sync decoded game audio or a public mirror and build the two battle manifests."""

import argparse
import csv
import io
import json
import math
import re
import shutil
import subprocess
import sys
import time
import wave
from bisect import bisect_right
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from itertools import islice
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit

if __package__:
    from .common import (ASSETS, MANIFESTS, characters, fetch_file, is_url, key, name_index, open_source,
                         read_json, source_at, source_json, write_manifest)
else:
    from common import (ASSETS, MANIFESTS, characters, fetch_file, is_url, key, name_index, open_source,
                        read_json, source_at, source_json, write_manifest)

VOICE_MIRROR = "https://uma.0xcjy.top"
LIVE_MIRROR = "https://uma.0xcjy.top"
CATEGORIES = {"home", "training", "race", "other", "outgame", "team", "live", "story"}
RULES = ("short_or_grunt", "self_intro", "singing")
GRUNT = re.compile(
    r"(?:は+[ぁあ]*|ふ+[ぅう]*|う+[んぅうあわ]*|あ+[ぁあっ]*|え+[ぇえっ]*|"
    r"きゃ+[あぁっ]*|ひゃ+[あぁっ]*|お+[ぉおっ]*|ん+[んっー]*|"
    r"へ+[ぇえ]*|ほ+[おぉ]*|く+[ぅうっ]*|ぐ+[ぅうっ]*|わ+[ぁあっ]*|"
    r"ふむ|ちっ|[嗯啊呀哦呃唔哇哼呵嘿哈嘻噢欸唉嗚呜]+)+"
)
INTRO = re.compile(
    r"(?:って|と)\s*(?:言い|い[いっ])ます|と\s*(?:申します|もうします|いいます)|"
    r"(?:俺|おれ)\s*は[^。！？\n]+だ|(?:私|わたし|あたし|僕|ぼく|俺|おれ)の名前は|"
    r"叫做|叫作|我叫|我是|我的名字(?:是|叫)|在下是|自我介绍"
)
ALIASES = {
    "specialweek": ("スペちゃん", "小特"), "silencesuzuka": ("スズカ", "铃鹿", "鈴鹿"),
    "tokaiteio": ("テイオー", "帝王"), "oguricap": ("オグリ", "小栗"),
    "goldship": ("ゴルシ", "阿船"), "mejiromcqueen": ("マックイーン", "麦昆", "麥昆"),
    "tmoperao": ("オペラオー", "歌剧", "歌劇"), "symbolirudolf": ("ルドルフ", "鲁道夫", "魯道夫"),
    "daiwascarlet": ("スカーレット", "赤骥", "赤驥"), "kitasanblack": ("キタちゃん", "北黑"),
    "satonodiamond": ("ダイヤちゃん", "光钻", "光鑽"),
}
MIRROR_NAMES = {"秋川理事长": "akikawayayoi", "美丽安心泽": "anshinzawasasami"}
SLOTS = ("center", "left", "right", "left2", "right2", "left3", "right3")
STEM_NAME = re.compile(r"snd_bgm_live_(\d+)_(oke|chara_(\d+))_01(?:[_-](\d+))?\.(mp3|wav)", re.I)


def voice_text(record):
    ja = record.get("japanese") or record.get("text_ja") or record.get("ja") or record.get("text") or ""
    zh = record.get("chinese") or record.get("text_zh") or record.get("zh") or record.get("translation") or ""
    return ja.strip(), zh.strip()


def voice_path(record):
    return record.get("audio_path") or record.get("audioPath") or record.get("path") or ""


def seconds(value):
    if value is None or value == "":
        return None
    value = float(value)
    if not math.isfinite(value) or value < 0:
        raise ValueError("无效的资源时长")
    return value


def voice_duration(record):
    millis = seconds(record.get("duration_ms"))
    if millis is not None:
        return millis / 1000
    direct = seconds(record.get("duration_sec"))
    return seconds(record.get("duration")) if direct is None else direct


def voice_rejection(record, chara_names):
    japanese, chinese = voice_text(record)
    text = f"{japanese}\n{chinese}"
    path = unquote(f"{voice_path(record)} {record.get('audio_url') or ''}").casefold()
    if any(token in path for token in ("bgm_live", "song", "vocal")) or any(note in text for note in "♪♫"):
        return "singing"
    if isinstance(chara_names, str):
        chara_names = [chara_names]
    text_keys = (key(japanese), key(chinese))
    if ("title" in path or "self_intro" in path or INTRO.search(text)
            or any(key(name) and any(key(name) in line for line in text_keys) for name in chara_names)):
        return "self_intro"
    effective = key(japanese or chinese)
    grunt = re.sub(r"[ーっッ]+", "", effective)
    duration = voice_duration(record)
    if len(effective) < 5 or not grunt or GRUNT.fullmatch(grunt) or (duration is not None and duration < 1.2):
        return "short_or_grunt"
    return None


def is_valid_quiz_voice(record, chara_names):
    return voice_rejection(record, chara_names) is None


def jsonl(location):
    with open_source(location) as data, io.TextIOWrapper(data, encoding="utf-8-sig") as handle:
        for number, line in enumerate(handle, 1):
            if line.strip():
                try:
                    yield json.loads(line)
                except ValueError as error:
                    raise ValueError(f"{location}第{number}行的JSON无效") from error


def read_names(location):
    if not location:
        return {}
    result = {}
    with open_source(location) as data, io.TextIOWrapper(data, encoding="utf-8-sig") as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            fields = [part.strip() for part in re.split(r"[|\t,=:]", line)] if re.search(r"[|\t,=:]", line) else line.split()
            if fields[0].isdigit():
                number, *names = fields
            elif fields[-1].isdigit():
                number, names = fields[-1], fields[:-1]
            else:
                raise ValueError(f"无法读取角色名称行 {line!r}")
            result.setdefault(int(number), []).extend(names)
    return result


def mirror_voice_records(base, roster):
    for row in roster:
        number = int(row["id"])
        page = 1
        seen = 0
        while seen < int(row["voiceCount"]):
            url = f"{base}/api/characters/{number}/voices?page={page}&limit=300"
            for attempt in range(4):
                try:
                    data = source_json(url)
                    break
                except (URLError, TimeoutError) as error:
                    if attempt == 3 or isinstance(error, HTTPError) and error.code < 500 and error.code != 429:
                        raise
                    time.sleep(2 ** attempt)
            voices = data["voices"]
            if not voices:
                raise ValueError(f"角色{number}语音分页提前结束")
            for voice in voices:
                yield {**voice, "chara_num_id": number}
            seen += len(voices)
            if seen >= int(data["total"]):
                break
            page += 1


def number_from(record):
    value = record.get("chara_num_id") or record.get("chara_id") or record.get("character_id")
    if str(value).isdigit():
        return int(value)
    path = urlsplit(voice_path(record).replace("\\", "/")).path
    match = re.search(r"(?:^|/)(\d{4})(?:/|$)", path)
    return int(match[1]) if match else None


def file_id(value):
    value = str(value)
    if not re.fullmatch(r"[A-Za-z0-9_-]+", value):
        raise ValueError(f"无效的资源编号 {value!r}")
    return value


def ffmpeg():
    executable = shutil.which("ffmpeg")
    if not executable:
        raise ValueError("读取音频时长或转换音频需要可选的ffmpeg")
    return executable


def audio_duration(path):
    if path.suffix.lower() == ".wav":
        try:
            with wave.open(str(path), "rb") as handle:
                return handle.getnframes() / handle.getframerate()
        except wave.Error:
            pass
    result = subprocess.run([ffmpeg(), "-hide_banner", "-i", str(path)], capture_output=True, check=False)
    match = re.search(rb"Duration: (\d+):(\d+):(\d+\.\d+)", result.stderr)
    if not match:
        raise ValueError(f"无法读取音频时长 {path}")
    return int(match[1]) * 3600 + int(match[2]) * 60 + float(match[3])


def measured_audible_segments(path, noise="-35dB", minimum_silence=0.4):
    """Group audible 100 ms frames, allowing only short gaps between syllables."""
    threshold = float(noise.removesuffix("dB"))
    if not noise.endswith("dB") or not math.isfinite(threshold) or not minimum_silence > 0:
        raise ValueError("Expected a finite dB threshold and a positive silence duration")
    # RMS rejects isolated peaks and quiet reverb. Count decoded frames only:
    # container duration may include MP3 padding beyond the last sample.
    filters = ("aresample=8000,asetnsamples=n=800:p=0,"
               "astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,"
               "ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-")
    result = subprocess.run(
        [ffmpeg(), "-hide_banner", "-nostats", "-nostdin", "-threads", "1", "-filter_threads", "1",
         "-i", str(path), "-map", "0:a:0", "-af", filters, "-f", "null", "-"],
        capture_output=True, check=True, text=True,
    )
    levels = [float(line.split("=", 1)[1]) for line in result.stdout.splitlines()
              if line.startswith("lavfi.astats.Overall.RMS_level=")]
    if not levels:
        raise ValueError(f"无法分析音频响度 {path}")
    # Compare each vocal with its own declared length. Accompaniment tracks
    # can intentionally run longer than the individual vocals.
    declared = re.search(r"Duration: (\d+):(\d+):([\d.]+)", result.stderr)
    if declared:
        seconds = int(declared[1]) * 3600 + int(declared[2]) * 60 + float(declared[3])
        if seconds > len(levels) / 10 + 2:
            return []
    return audible_frames(levels, threshold, minimum_silence)


def audible_frames(levels, threshold, minimum_silence):
    intervals = []
    for index, level in enumerate(levels):
        if level < threshold or not math.isfinite(level):
            continue
        if not intervals or (index - intervals[-1][1]) / 10 >= minimum_silence:
            intervals.append([index, index + 1])
        else:
            intervals[-1][1] = index + 1
    return [[start / 10, end / 10] for start, end in intervals if end - start >= 2]


def is_mp3(path):
    with path.open("rb") as handle:
        marker = handle.read(3)
    return marker == b"ID3" or (len(marker) == 3 and marker[0] == 0xff and marker[1] & 0xe0 == 0xe0)


def sync_mp3(source, destination):
    if destination.is_file() and is_mp3(destination):
        return
    suffix = Path(urlsplit(str(source)).path).suffix.lower()
    if suffix == ".mp3":
        fetch_file(source, destination, is_mp3)
        return
    executable = ffmpeg()
    decoded = destination.with_suffix(".source" + suffix) if is_url(source) else source
    if is_url(source):
        fetch_file(source, decoded)
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp = destination.with_suffix(".encoding.mp3")
    subprocess.run([executable, "-nostdin", "-v", "error", "-y", "-i", str(decoded),
                    "-map", "0:a:0", "-c:a", "libmp3lame", "-q:a", "3", str(temp)], check=True)
    temp.replace(destination)
    if is_url(source):
        decoded.unlink()


def build_voices(args, roster, numbers, names_by_number, audio_root, records, single_character=False):
    stats = {"raw": 0, "kept": 0, **{f"dropped_{rule}": 0 for rule in RULES},
             "dropped_unmapped": 0, "dropped_duplicate": 0, "dropped_missing_audio": 0}
    if args.voice_ids:
        stats["dropped_missing_translation"] = 0
    voices = []
    measured_short = []
    seen = set()
    kept_by_number = Counter()
    index = name_index(roster)
    local = {row["id"]: row for row in roster}
    for record in islice(records, args.limit):
        stats["raw"] += 1
        number = number_from(record)
        if args.voice_ids and number not in args.voice_ids:
            continue
        if args.voice_per_character and kept_by_number[number] >= args.voice_per_character:
            continue
        identity = numbers.get(number)
        explicit = record.get("character_id")
        if explicit in local and identity not in (None, explicit):
            raise ValueError(f"语音的角色编号和站内ID冲突 {number} / {explicit}")
        if not identity:
            identity = index.get(key(str(record.get("character_name") or record.get("chara_name") or explicit or "")))
        if number is None or not identity:
            stats["dropped_unmapped"] += 1
            continue
        person = local[identity]
        names = [person[field] for field in ("ja", "zh", "en") if person.get(field)]
        provided_aliases = record.get("aliases") or []
        if isinstance(provided_aliases, str):
            provided_aliases = [provided_aliases]
        names += [*names_by_number.get(number, []), *ALIASES.get(identity, ()), *provided_aliases]
        reason = voice_rejection(record, names)
        if reason:
            stats[f"dropped_{reason}"] += 1
            continue
        japanese, chinese = voice_text(record)
        if args.voice_ids and not (japanese and chinese):
            stats["dropped_missing_translation"] += 1
            continue
        raw_path = voice_path(record) or record.get("audio_url")
        if not raw_path:
            stats["dropped_missing_audio"] += 1
            continue
        identifier = file_id(record.get("id") or Path(urlsplit(raw_path).path).stem)
        identifier = identifier if identifier.startswith(f"v-{number}-") else f"v-{number}-{identifier}"
        if identifier in seen:
            stats["dropped_duplicate"] += 1
            continue
        category = record.get("category", "").lower()
        category = category if category in CATEGORIES else "unclassified"
        path = f"voice/{number}/{category}/{identifier}.mp3"
        duration = voice_duration(record)
        voice = {"id": identifier, "chara_num_id": number, "character_id": identity,
                 "category": category, "audio_path": path, "duration_sec": duration,
                 "japanese": japanese, "chinese": chinese}
        if not args.bootstrap_manifest:
            source = source_at(audio_root, record.get("audio_url") or raw_path)
            target = args.out_dir / path
            sync_mp3(source, target)
            if duration is None:
                duration = audio_duration(target)
                voice["duration_sec"] = duration
            if duration < 1.2:
                target.unlink()
                measured_short.append(voice)
                stats["dropped_short_or_grunt"] += 1
                continue
        seen.add(identifier)
        voices.append(voice)
        kept_by_number[number] += 1
        if single_character and kept_by_number[number] == args.voice_per_character:
            break
    stats["kept"] = len(voices)
    return stats, voices, measured_short


def voice_identity(voice):
    return voice["id"], voice["audio_path"], voice.get("japanese")


def reuse_measured_voice_data(stats, voices, previous):
    durations = {voice_identity(row): row["duration_sec"] for row in previous.get("voices", [])
                 if isinstance(row.get("duration_sec"), (int, float)) and row["duration_sec"] >= 1.2}
    short = {voice_identity(row): row.get("duration_sec") for row in previous.get("measured_short", [])}
    playable, excluded = [], []
    for voice in voices:
        identity = voice_identity(voice)
        if voice["duration_sec"] is None and identity in short:
            excluded.append({**voice, "duration_sec": short[identity]})
            continue
        if voice["duration_sec"] is None:
            voice["duration_sec"] = durations.get(identity)
        playable.append(voice)
    stats["dropped_short_or_grunt"] += len(excluded)
    stats["kept"] = len(playable)
    return playable, excluded


def table(root, value):
    if isinstance(value, list):
        return value
    with open_source(source_at(root, value)) as data, io.TextIOWrapper(data, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def row_time(row):
    if row.get("start_sec") is not None:
        return float(row["start_sec"])
    return float(row.get("start_ms", row.get("time"))) / 1000


def active_segments(parts, lyrics, duration, slot, wave_id=None):
    voice = sorted((row_time(row), row.get("lyrics", row.get("text", ""))) for row in lyrics)
    has_lyrics = bool(voice)
    states = sorted(((row_time(row), row) for row in parts), key=lambda item: item[0])
    times = sorted({0.0, duration, *(t for t, _ in voice if 0 <= t <= duration),
                    *(t for t, _ in states if 0 <= t <= duration)})
    lyric_times = [t for t, _ in voice]
    state_times = [t for t, _ in states]
    segments = []
    for start, end in zip(times, times[1:]):
        part_index = bisect_right(state_times, start) - 1
        if part_index < 0:
            continue
        if has_lyrics:
            line_index = bisect_right(lyric_times, start) - 1
            if line_index < 0 or not key(str(voice[line_index][1] or "")):
                continue
        row = states[part_index][1]
        value = int(row.get(slot) or row.get({"left2": "lleft", "right2": "rright"}.get(slot)) or 0)
        if value <= 0 or (wave_id is not None and value != wave_id + 1):
            continue
        if segments and segments[-1][1] == start:
            segments[-1][1] = end
        else:
            segments.append([start, end])
    return segments


def discover_live(root):
    songs = {}
    for path in sorted(root.rglob("*")):
        match = STEM_NAME.fullmatch(path.name)
        if not path.is_file():
            continue
        if match:
            live_id, _, number, wave_id, _ = match.groups()
        elif re.fullmatch(r"bgm_01_0\.(wav|mp3)", path.name, re.I) and path.parent.name.isdigit():
            live_id, number, wave_id = path.parent.name, None, None
        else:
            wave_match = re.fullmatch(r"chara_(\d+)\.(wav|mp3)", path.name, re.I)
            folder_match = re.fullmatch(r"chara_(\d+)", path.parent.name, re.I)
            if not wave_match or not folder_match or not path.parent.parent.name.isdigit():
                continue
            live_id, number, wave_id = path.parent.parent.name, folder_match[1], wave_match[1]
        song = songs.setdefault(live_id, {"live_id": live_id, "singers": {}})
        relative = path.relative_to(root).as_posix()
        if number is None:
            song.setdefault("oke_path", relative)
        else:
            singer = song["singers"].setdefault(number, {"chara_num_id": int(number), "waves": {}})
            singer["waves"].setdefault(int(wave_id or 0), relative)
    score_files = {path.stem.casefold(): path.relative_to(root).as_posix()
                   for path in root.rglob("*.csv") if re.fullmatch(r"m\d+_(?:part|lyrics)", path.stem, re.I)}
    for live_id, song in songs.items():
        song["singers"] = list(song["singers"].values())
        song["part"] = score_files.get(f"m{live_id}_part")
        song["lyrics"] = score_files.get(f"m{live_id}_lyrics")
        if not song.get("oke_path") or not song["part"] or not song["lyrics"]:
            raise ValueError(f"Live曲目{live_id}缺少伴奏或分轨/歌词表")
    return list(songs.values())


def mirror_live_records(base, limit, live_ids):
    catalog = source_json(source_at(base, "data/live/catalog.json"))
    selected = (stub for stub in catalog["songs"] if not live_ids or str(stub["musicId"]) in live_ids)
    for stub in islice(selected, limit):
        detail = stub.get("detail") or f"data/live/songs/{stub['musicId']}.json"
        song = source_json(source_at(base, detail))
        backing = next((row for row in song.get("bgm") or [] if row["id"] == "bgm_01"), None) or \
            next((row for row in song.get("bgm") or [] if row["id"] == "bgm_02"), None)
        if not backing:
            continue
        parts = song.get("parts") or []
        characters = song.get("characters") or []
        if not parts or not characters:
            continue
        title = song.get("title") or {}
        if isinstance(title, dict):
            title = title.get("ja") or title.get("zh") or str(stub["musicId"])
        yield {
            "live_id": str(song["musicId"]), "title": title or str(stub["musicId"]), "oke_path": backing["path"],
            "parts": [{"time": row["timeMs"], **{slot["slot"]: slot["trackNumber"] for slot in row["slots"]
                                                  if slot.get("volume", 1) != 0}} for row in song["parts"]],
            "lyrics": [{"time": time, "lyrics": text} for time, text in (song.get("lyrics") or {}).items()],
            "singers": [{"chara_num_id": row["charaId"],
                         "waves": {wave["waveIndex"]: wave["path"] for wave in row["waves"]}}
                        for row in characters],
        }


def union_segments(tracks):
    result = []
    for start, end in sorted(segment for _, segments in tracks for segment in segments):
        if result and result[-1][1] >= start:
            result[-1][1] = max(result[-1][1], end)
        else:
            result.append([start, end])
    return result


def sync_solo_track(root, path, tracks):
    if path.is_file() and is_mp3(path):
        return
    if len(tracks) == 1:
        sync_mp3(source_at(root, tracks[0][0]), path)
        return
    executable = ffmpeg()
    inputs = []
    filters = []
    cached = []
    path.parent.mkdir(parents=True, exist_ok=True)
    for index, (source, segments) in enumerate(tracks):
        location = source_at(root, source)
        if is_url(location):
            target = path.with_suffix(f".wave{index}" + Path(urlsplit(location).path).suffix)
            fetch_file(location, target, is_mp3 if target.suffix == ".mp3" else None)
            cached.append(target)
            location = target
        inputs += ["-i", str(location)]
        enable = "+".join(f"gte(t,{start})*lt(t,{end})" for start, end in segments)
        filters.append(f"[{index}:a]volume=0:enable='not({enable})'[w{index}]")
    filters.append("".join(f"[w{i}]" for i in range(len(tracks))) +
                   f"amix=inputs={len(tracks)}:normalize=0[out]")
    temp = path.with_suffix(".encoding.mp3")
    subprocess.run([executable, "-nostdin", "-v", "error", "-y", *inputs,
                    "-filter_complex", ";".join(filters), "-map", "[out]", "-c:a", "libmp3lame",
                    "-q:a", "3", str(temp)], check=True)
    temp.replace(path)
    for cached_file in cached:
        cached_file.unlink()


def build_solo(args, root, songs, numbers):
    pool = read_json(args.manifest_dir / "song_pool.json")["songs"]
    allow_file = args.manifest_dir / "allowlists.json"
    allow = read_json(allow_file) if allow_file.exists() else {}
    playable = set(allow.get("playableUma", []))
    allowed_live = set(map(str, allow.get("liveIds", [])))
    by_id = {song["id"]: song for song in pool}
    by_title = {}
    for song in pool:
        for title in (song["title"], *song["aliases"]):
            name = key(title)
            by_title[name] = song if name not in by_title or by_title[name] is song else None
    rows = []
    seen = set()
    selected_songs = (song for song in songs if not args.live_ids or str(song["live_id"]) in args.live_ids)
    for song in islice(selected_songs, args.limit):
        live_id = file_id(song["live_id"])
        if allowed_live and live_id not in allowed_live:
            continue
        if live_id in seen:
            raise ValueError(f"Live曲目编号重复 {live_id}")
        seen.add(live_id)
        selected = by_id.get(song["song_id"]) if song.get("song_id") else by_title.get(key(song.get("title", "")))
        oke_path = f"solo/{live_id}/oke.mp3"
        oke_source = source_at(root, song["oke_path"])
        duration = seconds(song.get("duration_sec"))
        if not args.bootstrap_manifest:
            sync_mp3(oke_source, args.out_dir / oke_path)
            if duration is None:
                duration = audio_duration(args.out_dir / oke_path)
        elif duration is None and not is_url(oke_source) and oke_source.is_file():
            duration = audio_duration(oke_source)
        parts = table(root, song["parts"] if "parts" in song else song["part"])
        lyrics = table(root, song["lyrics"])
        # Without audio, only publish intervals bounded by observed timestamps.
        boundary = duration or max((row_time(row) for row in parts + lyrics), default=0)
        if not boundary or (not duration and not args.bootstrap_manifest):
            raise ValueError(f"Live曲目{live_id}缺少有效时长")
        singers = []
        downloads = []
        seen_singers = set()
        for singer in song["singers"]:
            number = int(singer["chara_num_id"])
            identity = numbers.get(number)
            # Live 1195 only publishes the playable cast. Earlier Lives retain
            # their historical recordings for the inventory and coverage report.
            if not identity or (live_id == "1195" and playable and identity not in playable):
                continue
            if number in seen_singers:
                raise ValueError(f"Live曲目{live_id}角色编号重复 {number}")
            seen_singers.add(number)
            slot = singer.get("slot", "center")
            if slot not in SLOTS:
                raise ValueError(f"无效演唱站位 {slot}")
            waves = singer.get("waves") or {singer.get("wave_id"): singer["audio_path"]}
            tracks = [(source, active_segments(parts, lyrics, boundary, slot,
                                               None if wave_id is None else int(wave_id)))
                      for wave_id, source in waves.items()]
            tracks = [(source, segments) for source, segments in tracks if segments]
            if not tracks:
                continue
            path = f"solo/{live_id}/chara_{number}.mp3"
            if not args.bootstrap_manifest:
                downloads.append((args.out_dir / path, tracks))
            singers.append({"chara_num_id": number, "character_id": identity,
                            "audio_path": path, "active_segments": union_segments(tracks)})
            if args.solo_per_song and len(singers) >= args.solo_per_song:
                break
        if downloads:
            def download(item):
                return sync_solo_track(root, *item)

            with ThreadPoolExecutor(max_workers=args.jobs) as executor:
                for _ in executor.map(download, downloads):
                    pass
        if not args.bootstrap_manifest:
            for singer in singers:
                final_path = args.out_dir / singer["audio_path"]
                singer["active_segments"] = measured_audible_segments(final_path)
        if singers:
            rows.append({"live_id": live_id, "song_id": selected["id"] if selected else None,
                         "title": selected["title"] if selected else song.get("title") or live_id,
                         "oke_path": oke_path, "duration_sec": duration, "singers": singers})
    return rows


def positive(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("数值必须大于0")
    return number


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("solo", "voice", "all"), default="all")
    parser.add_argument("--out-dir", type=Path, default=ASSETS)
    parser.add_argument("--manifest-dir", type=Path, default=MANIFESTS)
    parser.add_argument("--source-dir", type=Path)
    parser.add_argument("--source-url")
    parser.add_argument("--live-catalog", help="Live清单的本地路径或URL")
    parser.add_argument("--live-mirror", default=LIVE_MIRROR, help="公开Live镜像站点")
    parser.add_argument("--voice-mirror", default=VOICE_MIRROR)
    parser.add_argument("--voice-audio-base", help="语音资源地址，默认使用语音镜像的/data/audio")
    parser.add_argument("--build-from-jsonl", help="语音JSONL的本地路径或URL")
    parser.add_argument("--names", help="角色名称文件的本地路径或URL")
    parser.add_argument("--bootstrap-manifest", action="store_true", help="只构建索引和统计")
    parser.add_argument("--limit", type=int, help="Solo曲目数和语音原始记录数的上限")
    parser.add_argument("--live-ids", nargs="+", help="仅同步指定Live编号")
    parser.add_argument("--solo-per-song", type=positive, help="每首Live的干声数上限")
    parser.add_argument("--voice-ids", nargs="+", type=positive, help="仅同步指定角色有双语文本的语音")
    parser.add_argument("--voice-per-character", type=positive, help="每位角色保留的语音数上限")
    parser.add_argument("--jobs", type=positive, default=1, help="并行同步任务数")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit必须大于0")
    if args.source_dir and args.source_url:
        parser.error("--source-dir和--source-url只能选择一个")
    if args.build_from_jsonl and args.mode == "all" and not (args.source_dir or args.source_url or args.live_catalog):
        args.mode = "voice"
    if args.build_from_jsonl:
        args.bootstrap_manifest = True
    roster = characters()
    names_idx = name_index(roster)
    model_path = args.manifest_dir / "model_manifest.json"
    numbers = {row["chara_num_id"]: row["character_id"] for row in read_json(model_path)["characters"]
               if row["chara_num_id"] is not None} if model_path.is_file() else {}
    root = args.source_url or args.source_dir
    names_location = args.names
    if not names_location and args.build_from_jsonl:
        adjacent = (args.build_from_jsonl.rsplit("/", 1)[0] if is_url(args.build_from_jsonl)
                    else Path(args.build_from_jsonl).parent)
        candidate = source_at(adjacent, "name.txt")
        if is_url(candidate) or candidate.is_file():
            names_location = candidate
    if not names_location and root and (not is_url(root) or args.mode in ("voice", "all")):
        candidate = source_at(root, "name.txt")
        if is_url(candidate) or candidate.is_file():
            names_location = candidate
    try:
        names = read_names(names_location)
    except HTTPError as error:
        if args.names or error.code != 404:
            raise
        names = {}
    for number, labels in names.items():
        matches = {names_idx[key(label)] for label in labels if key(label) in names_idx}
        if len(matches) > 1 or (matches and number in numbers and numbers[number] not in matches):
            raise ValueError(f"角色名称文件的编号冲突 {number}")
        if matches:
            numbers[number] = next(iter(matches))
    failures = 0
    if args.mode in ("solo", "all"):
        try:
            live_root = root
            if args.live_catalog or args.source_url or (args.source_dir and (args.source_dir / "live_catalog.json").is_file()):
                catalog = args.live_catalog or source_at(root, "live_catalog.json")
                live = source_json(catalog)
                if live_root is None:
                    live_root = str(catalog).rsplit("/", 1)[0] if is_url(catalog) else Path(catalog).parent
                songs = live["songs"] if isinstance(live, dict) else live
            elif args.source_dir:
                songs = discover_live(args.source_dir)
            else:
                live_root = args.live_mirror.rstrip("/")
                songs = mirror_live_records(live_root, args.limit, args.live_ids)
            rows = build_solo(args, live_root, songs, numbers)
            if not rows:
                raise ValueError("Live清单中没有可映射且含演唱时间轴的曲目")
            write_manifest(args.manifest_dir / "solo_manifest.json",
                           index_only=args.bootstrap_manifest,
                           limited=bool(args.limit or args.live_ids or args.solo_per_song), songs=rows)
            print(f"Solo曲目{len(rows)}首，角色干声{sum(len(row['singers']) for row in rows)}条")
        except (OSError, ValueError, subprocess.CalledProcessError) as error:
            print(f"Solo同步未完成：{error}", file=sys.stderr)
            failures += 1
    if args.mode in ("voice", "all"):
        try:
            location = args.build_from_jsonl
            if location is None and (args.source_url or (args.source_dir and (args.source_dir / "voice_text_translations.jsonl").is_file())):
                location = source_at(args.source_url or args.source_dir, "voice_text_translations.jsonl")
            if location:
                records = jsonl(location)
                audio_root = root or (str(location).rsplit("/", 1)[0] if is_url(location) else Path(location).parent)
            else:
                base = args.voice_mirror.rstrip("/")
                mirror = source_json(f"{base}/api/characters")
                for row in mirror:
                    number = int(row["id"])
                    label = row["name"]
                    identity = names_idx.get(key(label)) or MIRROR_NAMES.get(label)
                    if identity and numbers.get(number, identity) != identity:
                        raise ValueError(f"公开语音目录的角色编号冲突 {number} / {identity}")
                    if identity:
                        numbers[number] = identity
                    names.setdefault(number, []).append(label)
                audio_root = args.voice_audio_base or f"{base}/data/audio"
            if not location and args.limit is None:
                def build_character(row):
                    records = mirror_voice_records(base, [row])
                    return build_voices(args, roster, numbers, names, audio_root, records,
                                        single_character=bool(args.voice_per_character))

                stats, voices, measured_short = Counter(), [], []
                with ThreadPoolExecutor(max_workers=args.jobs) as executor:
                    chosen = [row for row in mirror if not args.voice_ids or int(row["id"]) in args.voice_ids]
                    for counts, rows, excluded in executor.map(build_character, chosen):
                        stats.update(counts)
                        voices.extend(rows)
                        measured_short.extend(excluded)
            else:
                if not location:
                    records = mirror_voice_records(base, mirror)
                stats, voices, measured_short = build_voices(args, roster, numbers, names, audio_root, records)
            manifest = args.manifest_dir / "voice_manifest.json"
            if args.bootstrap_manifest and manifest.is_file():
                voices, measured_short = reuse_measured_voice_data(stats, voices, read_json(manifest))
            write_manifest(manifest, index_only=args.bootstrap_manifest,
                           limited=bool(args.limit or args.voice_ids or args.voice_per_character),
                           cleaning_stats=stats, voices=voices, measured_short=measured_short)
            print(f"语音清洗统计 {json.dumps(stats)}")
        except (OSError, ValueError, subprocess.CalledProcessError) as error:
            print(f"语音同步未完成：{error}", file=sys.stderr)
            failures += 1
    return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
