"""Collect small, additive reference snapshots with overseas network access."""

from __future__ import annotations

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


import argparse
import datetime as dt
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from pipelines.shared.knowledge_io import ROOT
from pipelines.shared.knowledge_io import read_json as read
from pipelines.shared.knowledge_io import write_json as write

MAX_BYTES = 12 * 1024 * 1024
UA = "uma-live-wiki/reference-snapshot (+https://github.com/516735955/uma-live-wiki)"


def wiki_extract(url: str) -> dict[str, Any] | None:
    parsed = urllib.parse.urlsplit(url)
    if parsed.hostname not in {
        "ja.wikipedia.org",
        "en.wikipedia.org",
        "zh.wikipedia.org",
    }:
        return None
    match = re.match(r"^/wiki/(.+)$", parsed.path)
    if not match:
        return None
    language = parsed.hostname.split(".", 1)[0]
    query = urllib.parse.urlencode(
        {
            "action": "query",
            "format": "json",
            "formatversion": "2",
            "prop": "extracts|info|coordinates|pageimages",
            "piprop": "name",
            "exintro": "1",
            "explaintext": "1",
            "inprop": "url",
            "redirects": "1",
            "titles": urllib.parse.unquote(match.group(1)),
        }
    )
    request = urllib.request.Request(
        f"https://{language}.wikipedia.org/w/api.php?{query}",
        headers={"User-Agent": UA, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            payload = json.loads(
                response.read(MAX_BYTES + 1).decode("utf-8", "replace")
            )
        pages = payload.get("query", {}).get("pages", [])
        if len(pages) != 1 or pages[0].get("missing"):
            return None
        page = pages[0]
        extract = str(page.get("extract") or "").strip()
        if not extract:
            return None
        return {
            "title": page.get("title") or urllib.parse.unquote(match.group(1)),
            "url": page.get("fullurl") or url,
            "language": language,
            "extract": extract[:3200],
            "coordinates": next(iter(page.get("coordinates") or []), {}),
        }
    except (OSError, ValueError, KeyError, TypeError):
        return None


def source_url(row: dict[str, Any]) -> str:
    for source in row.get("sources") or []:
        url = source.get("url") if isinstance(source, dict) else source
        if isinstance(url, str) and "wikipedia.org/wiki/" in url:
            return url
    for key in ("wikipedia_ja", "wikipedia_en", "source"):
        if isinstance(row.get(key), str) and "wikipedia.org/wiki/" in row[key]:
            return row[key]
    return ""


def collect_venues(previous: dict[str, Any]) -> dict[str, Any]:
    profiles = read(ROOT / "data/sources/events/venue-profiles.json", {}).get("profiles", {})
    records = dict(previous.get("records") or {})
    for venue_id, profile in profiles.items():
        if not isinstance(profile, dict) or (
            profile.get("description_ja") and profile.get("latitude")
        ):
            continue
        url = source_url(profile)
        if not url or venue_id in records:
            continue
        page = wiki_extract(url)
        if not page:
            previous["issues"] = previous.get("issues", 0) + 1
        if page:
            records[str(venue_id)] = {
                "id": str(venue_id),
                "source": url,
                "reference": page,
            }
    return records


def collect_history(previous: dict[str, Any], limit: int = 80) -> dict[str, Any]:
    catalog = read(ROOT / "data/generated/racing/catalog.json", {})
    records = dict(previous.get("records") or {})
    pending = []
    for kind in ("people", "farms", "clubs", "courses"):
        for entity_id, row in (catalog.get(kind) or {}).items():
            if not isinstance(row, dict) or row.get("paragraphs"):
                continue
            url = source_url(row)
            key = f"{kind}:{entity_id}"
            if url and key not in records:
                pending.append((key, url))
    for key, url in pending[: max(0, limit)]:
        page = wiki_extract(url)
        if not page:
            previous["issues"] = previous.get("issues", 0) + 1
            continue
        if re.search(
            r"騎手|調教師|jockey|trainer|牧場|競馬|racecourse|racing|骑师|練馬師",
            page["extract"],
            re.I,
        ):
            records[key] = {
                "kind": key.split(":", 1)[0],
                "id": key.split(":", 1)[1],
                "source": url,
                "paragraphs": [
                    {
                        "title": "资料摘要",
                        "text": page["extract"],
                        "language": page["language"],
                    }
                ],
            }
    return records


def apply_venues(archive: dict[str, Any]) -> int:
    path = ROOT / "data/sources/events/venue-profiles.json"
    document = read(path, {})
    profiles = document.get("profiles")
    changed = 0
    if not isinstance(profiles, dict):
        return 0
    for venue_id, record in (archive.get("records") or {}).items():
        profile = profiles.get(venue_id)
        reference = record.get("reference") if isinstance(record, dict) else None
        if not isinstance(profile, dict) or not isinstance(reference, dict):
            continue
        lang = reference.get("language")
        if (
            lang not in {"ja", "zh", "en"}
            or record.get("source")
            and record["source"] != source_url(profile)
        ):
            continue
        if not profile.get("description_" + lang) and reference.get("extract"):
            profile["description_" + lang] = reference["extract"]
            changed += 1
        coords = reference.get("coordinates", {})
        lat, lon = coords.get("lat"), coords.get("lon")
        if (
            not profile.get("latitude")
            and not profile.get("longitude")
            and isinstance(lat, (float, int))
            and isinstance(lon, (float, int))
            and -90 <= lat <= 90
            and -180 <= lon <= 180
        ):
            profile.update(latitude=lat, longitude=lon)
            changed += 1
        if not profile.get("wikipedia_" + lang) and reference.get("url"):
            profile["wikipedia_" + lang] = reference["url"]
            changed += 1
        sources = profile.setdefault("sources", [])
        if (
            isinstance(sources, list)
            and reference.get("url")
            and not any(
                isinstance(x, dict) and x.get("url") == reference["url"]
                for x in sources
            )
        ):
            sources.append(
                {
                    "kind": "wikipedia_" + str(reference.get("language") or "ja"),
                    "url": reference["url"],
                }
            )
            changed += 1
    if changed:
        document["generated_at"] = dt.datetime.now(dt.timezone.utc).isoformat()
        write(path, document)
    return changed


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("collect", "apply"))
    parser.add_argument("source", choices=("venues", "history"))
    parser.add_argument("destination", type=Path, nargs="?")
    parser.add_argument("--limit", type=int, default=80)
    args = parser.parse_args()
    destination = args.destination or (
        ROOT / "data/auto_update/overseas" / f"{args.source}.json"
    )
    old = read(destination, {})
    if args.command == "apply":
        count = apply_venues(old) if args.source == "venues" else 0
    else:
        records = (
            collect_venues(old)
            if args.source == "venues"
            else collect_history(old, args.limit)
        )
        write(
            destination,
            {"schema_version": 1, "records": records, "errors": old.get("issues", 0)},
        )
        count = len(records)
    print(
        json.dumps(
            {"command": args.command, "source": args.source, "count": count},
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
