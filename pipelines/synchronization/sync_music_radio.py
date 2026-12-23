"""Find alternate recordings in the public WINNING LIVE program listing."""

import argparse
from collections import defaultdict
import html
import json
import os
from pathlib import Path
import re
import tempfile
import time
import unicodedata
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen

MUSIC = Path(__file__).resolve().parents[2] / "data/sources/music"
RADIO = "968692409"
PAGE = "https://music.163.com/djradio?id=" + RADIO + "&order=1&_hash=programlist&limit=100&offset="


def parse_page(body):
    rows = []
    for row in re.findall(r"<tr\b.*?</tr>", body, re.S):
        entry = re.search(r'<tr id="songlist-(\d+)".*?href="/program\?id=(\d+)" title="([^"]*)".*?'
                          r'<span class="s-fc4">(\d+):(\d+)</span>', row, re.S)
        if entry:
            track, program, name, minutes, seconds = entry.groups()
            rows.append((track, program, html.unescape(name), int(minutes) * 60 + int(seconds)))
    if not rows or len(rows) != len(re.findall(r'<tr id="songlist-\d+"', body)):
        raise ValueError("Incomplete radio program page")
    return rows


def fetch():
    programs = []
    for offset in range(0, 10000, 100):
        if offset:
            time.sleep(.45)
        req = Request(PAGE + str(offset), headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/132.0.0.0 Safari/537.36",
            "Referer": "https://music.163.com/",
        })
        with urlopen(req, timeout=12) as response:
            body = response.read(2_000_000).decode("utf-8")
        rows = parse_page(body)
        programs.extend(rows)
        if not re.search(r"offset=" + str(offset + 100) + r'["&]', body):
            break
        if len(rows) != 100:
            raise ValueError("Truncated radio listing")
    if len({row[1] for row in programs}) != len(programs):
        raise ValueError("Radio listing changed while reading pages")
    return list(reversed(programs))


def title(name):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", name).casefold())


def match(albums, programs):
    # Match a contiguous release in track order. A common title and its length
    # alone cannot distinguish the many casts of the same song.
    by_name = defaultdict(list)
    for i, (_, _, name, _) in enumerate(programs):
        by_name[title(name)].append(i)
    choices = defaultdict(dict)
    for album in albums:
        songs = album["songs"]
        if len(songs) < 2:
            continue
        positions = []
        for song in songs:
            length = song.get("duration_ms") or 0
            positions.append([p for p in by_name[title(song["name"])]
                              if abs(length - 1000 * programs[p][3]) <= 1300 and length > 0])
        for i, song in enumerate(songs):
            query = parse_qs(urlsplit(song.get("url") or "").query)
            key = (query.get("track") or query.get("id") or [""])[0]
            if not key.isdecimal():
                continue
            for p in positions[i]:
                lo = hi = i
                while lo > 0 and p + lo - i - 1 in positions[lo-1]:
                    lo -= 1
                while hi + 1 < len(songs) and p + hi - i + 1 in positions[hi+1]:
                    hi += 1
                if hi - lo + 1 < min(3, len(songs)) or not any(len(z) == 1 for z in positions[lo:hi+1]):
                    continue
                track, program, _, seconds = programs[p]
                if track != key:
                    choices[key][program] = {"track": track, "program": program, "seconds": seconds}
    return {key: next(iter(rows.values())) for key, rows in choices.items() if len(rows) == 1}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    path = MUSIC / "radio.json"
    previous = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    albums = json.loads((MUSIC / "albums.json").read_text(encoding="utf-8"))
    programs = fetch()
    if len(programs) < previous.get("count", 0) * .9:
        raise ValueError("Incomplete radio listing, keeping the previous matches")
    matches = match(albums, programs)
    if not matches:
        raise ValueError("No verified album sequences")
    data = {"radio": RADIO, "count": len(programs), "tracks": matches}
    if not args.check and data != previous:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=MUSIC, delete=False) as output:
            json.dump(data, output, sort_keys=True, separators=(",", ":"))
            output.write("\n")
        os.replace(output.name, path)
    print(f"WINNING LIVE: {len(programs)} programs, {len(matches)} alternate recordings")


if __name__ == "__main__":
    main()
