"""Sync filtered, deduplicated official character assets from umamusu.wiki and uma.0xcjy.top.

Default storage root is ``/var/www/umamusume/shared/character_assets`` (outside Git)
or the value of ``UMA_CHARACTER_ASSETS_DIR`` / ``--output-root``.

Rules:
- Primary source (umamusu.wiki Cargo ``Gallery_Image``):
  - Exclude ``merch``, ``miscellaneous``, ``other``.
  - Exclude the 16 generic shared outfit duplicates in ``gameasset``.
  - Keep: support, story, valentines, 1koma, socials, anime, stamp, stand, chibi.
- Secondary source (uma.0xcjy.top ``/api/images``):
  - Skip ``Turnaround``, ``Mini Turnaround``, and ``头像`` (push_icon).
  - Keep only ``立绘`` (stand) and ``Q版`` (chibi) missing from umamusu.wiki.
- Deduplication:
  - Within a source, multi-character images are stored once under ``shared/<cat>/``
    and indexed to every character in ``manifest.json``.
  - Across sources, exact ``chara_stand_*`` / ``petit_chr_*`` basenames already
    indexed from umamusu.wiki are skipped on uma.0xcjy.top.
- Compression:
  - Always runs through ``pipelines.media.lossless_webp.encode_lossless`` (PNG -> lossless
    WebP when strictly smaller; JPEG/WebP/animated kept bit-exact).
"""

from __future__ import annotations

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import unicodedata
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from pipelines.media.lossless_webp import atomic_write_bytes, encode_lossless

REPO_ROOT = Path(__file__).resolve().parents[2]
CHAR_INDEX_FILE = REPO_ROOT / "data/sources/characters/character-index-data.js"
DEFAULT_OUTPUT_ROOT = Path(os.environ.get("UMA_CHARACTER_ASSETS_DIR", "/var/www/umamusume/shared/character_assets"))
SYNC_REPORT = REPO_ROOT / "data/auto_update/character-assets.json"

UMAMUSU_API = "https://umamusu.wiki/w/api.php"
CJY_BASE = "https://uma.0xcjy.top"
USER_AGENT = "UmaLiveWikiAssetSync/1.0 (+https://umamusume.wiki)"
MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024

EXCLUDED_UMAMUSU_TYPES = {"merch", "miscellaneous", "other"}
EXCLUDED_GAMEASSET_CAPTIONS = {
    "Gym Clothes",
    "Starting Future",
    "Glorious Azure [A]",
    "Glorious Azure [B]",
    "New Stars Rose [A]",
    "New Stars Rose [B]",
    "Snowy Integrity [A]",
    "Snowy Integrity [B]",
    "Road of Radiance [A]",
    "Road of Radiance [B]",
    "Gate of Infinity [A]",
    "Gate of Infinity [B]",
    "Trailblazer Bash!",
    "Hope's Herald",
}

UMAMUSU_TYPE_MAP = {
    "supportcard": "support",
    "story-event": "story",
    "valentines": "valentines",
    "1koma": "1koma",
    "socials-art": "socials",
    "anime": "anime",
    "stamp": "stamp",
}

CJY_ALLOWED_TYPES = {
    "立绘": "stand",
    "Q版": "chibi",
}

_GAME_ASSET_BASENAME_RE = re.compile(r"((?:chara[\s_]stand|petit[\s_]chr)[\s_]+[0-9\s_]+)\.[a-z0-9]+$", re.I)

# Manual aliases for English/Chinese names that differ slightly from CHAR_INDEX.
CHARACTER_ALIASES = {
    "beauty anshinzawa": "anshinzawasasami",
    "sasami anshinzawa": "anshinzawasasami",
    "yayoi akikawa": "akikawayayoi",
    "tazuna hayakawa": "hayakawatazuna",
    "etsuko otonashi": "otonashietsuko",
    "aoi kiryuin": "kiryuinaoi",
    "riko kashimoto": "kashimotoriko",
    "mei satake": "satakemei",
    "ryoka tsurugi": "tsurugiryoka",
    "misato akasaka": "akasakamisato",
    "junko hosoe": "hosoejunko",
    "ginjiro musaka": "musaka_ginjiro",
    "ginjirou musaka": "musaka_ginjiro",
    "jo kitahara": "kitaharajo",
    "jou kitahara": "kitaharajo",
    "kiyoko hoshina": "hoshinakiyoko",
    "mini the lady": "minnie_the_lady",
    "fujimasa march": "fujimasamarch",
    "shinko windy": "shinkowindy",
    "spica trainer": "spica_trainer",
    # The Cargo gallery also contains official anime staff and supporting
    # characters. They are gallery-only records, never playable answers.
    "trainer-tanabe": "trainer_tanabe",
    "trainer tanabe": "trainer_tanabe",
    "nana-izumoto": "nana_izumoto",
    "nana izumoto": "nana_izumoto",
    "mai": "mai",
    "ru": "ru",
    "shima": "shima",
}

CANONICAL_CHARACTER_IDS: set[str] = set()
# These IDs deliberately do not enter the playable roster. They let the
# character gallery retain a precise owner for official anime material.
GALLERY_ONLY_CHARACTER_IDS = {
    "trainer_tanabe",
    "nana_izumoto",
    "mai",
    "ru",
    "shima",
}
UNRESOLVED_CHARACTER_NAMES: set[str] = set()


def utc_now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def slugify(text: str, *, max_len: int = 96) -> str:
    s = (text or "").strip().lower()
    s = re.sub(r"['\"`]", "", s)
    s = re.sub(r"[^a-z0-9._-]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-._")
    if not s:
        s = "asset"
    if len(s) > max_len:
        s = s[:max_len].rstrip("-._")
    return s


def norm_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").lower())


def load_character_lookup() -> tuple[dict[str, str], dict[str, str]]:
    """Return lookup maps backed by exact canonical character IDs."""
    CANONICAL_CHARACTER_IDS.clear()
    UNRESOLVED_CHARACTER_NAMES.clear()
    by_name: dict[str, str] = {}
    by_zh: dict[str, str] = {}
    if CHAR_INDEX_FILE.is_file():
        raw = CHAR_INDEX_FILE.read_text(encoding="utf-8")
        m = re.search(r"window\.CHAR_INDEX\s*=\s*(\[.*\]);?\s*$", raw, re.S)
        if m:
            rows = json.loads(m.group(1))
            for row in rows:
                cid = (row.get("id") or "").strip().lower()
                if not cid:
                    continue
                CANONICAL_CHARACTER_IDS.add(cid)
                for field in ("id", "en", "ja"):
                    val = (row.get(field) or "").strip()
                    if val:
                        by_name[val.lower()] = cid
                        if key := norm_key(val):
                            by_name[key] = cid
                zh = (row.get("zh") or "").strip()
                if zh:
                    by_zh[zh] = cid
    for k, v in CHARACTER_ALIASES.items():
        if v in CANONICAL_CHARACTER_IDS or v in GALLERY_ONLY_CHARACTER_IDS:
            by_name[k.lower()] = v
            by_name[norm_key(k)] = v
    return by_name, by_zh


def resolve_char_id(name: str, by_name: dict[str, str], by_zh: dict[str, str]) -> str:
    n = (name or "").strip()
    if not n:
        return ""
    if n in by_zh:
        return by_zh[n]
    low = n.lower()
    if low in by_name:
        return by_name[low]
    nk = norm_key(n)
    if nk and nk in by_name:
        return by_name[nk]
    UNRESOLVED_CHARACTER_NAMES.add(n)
    return ""


# Reviewed against the illustration itself. The album performer list can
# include voices that do not appear on the cover.
SPICA = ("specialweek", "silencesuzuka", "tokaiteio", "mejiromcqueen",
         "goldship", "vodka", "daiwascarlet")
ILLUSTRATED_CHARACTERS = {
    "413197369.png": ("spica_trainer",),
    "61500353.png": ("spica_trainer",),
    "664604284.png": ("spica_trainer",),
    "A3f26f3c5e2c1250c710bcebcfce72b7.webp": SPICA,
    "Animation derby season 2 vol 2 komorebi no yell.webp": ("tokaiteio", "mejiromcqueen"),
    "Animation derby season 2 vol 3 original sound track.webp": SPICA,
    "Animation derby season 3 original soundtrack.webp": ("kitasanblack", "satonodiamond"),
}
# These three scenes show props and scenery only. Keep them with their
# actual story episode, outside every character gallery.
SCENERY = {"090017008": "鉄翼蒸気奇譚", "090036006": "拝啓、波真珠の私より",
           "090049008": "実録！！黄金聖夜24時"}


def assign_illustration(row, by_name, by_zh):
    filename = row.get("source_file") or row.get("file") or ""
    owners = set(row.get("char_ids") or [])
    owners.update(ILLUSTRATED_CHARACTERS.get(filename, ()))
    if row.get("category") == "valentines" and not owners:
        match = re.match(r"^(.+?) Valentines Chocolate\b", row.get("caption") or "", re.I)
        if match and (cid := resolve_char_id(match[1], by_name, by_zh)):
            owners.add(cid)
    match = re.fullmatch(r"Story Still story still (\d{9}) \d+ 1\.63\.png", filename)
    if match and match[1] in SCENERY and not owners:
        row["story_episode"] = match[1]
    else:
        row.pop("story_episode", None)
    row["char_ids"] = sorted(owners)


def reconcile_owners(entries, by_name, by_zh):
    """Revisit imported IDs even for records no longer returned by either catalog."""
    changed = False
    for row in entries.values():
        owners = set()
        unknown = set()
        for previous in (row.get("char_ids") or []) + (row.get("unresolved_owners") or []):
            if previous.lower() == "trainer" and "spica_trainer" in ILLUSTRATED_CHARACTERS.get(row.get("source_file"), ()):
                continue
            key = resolve_char_id(previous, by_name, by_zh)
            if key in CANONICAL_CHARACTER_IDS:
                owners.add(key)
            elif key in GALLERY_ONLY_CHARACTER_IDS:
                owners.add(key)
            else:
                unknown.add(previous)
        before = (row.get("char_ids"), row.get("story_episode"), row.get("unresolved_owners"))
        row["char_ids"] = sorted(owners)
        assign_illustration(row, by_name, by_zh)
        if unknown:
            row["unresolved_owners"] = sorted(unknown)
        else:
            row.pop("unresolved_owners", None)
        changed |= before != (row["char_ids"], row.get("story_episode"), row.get("unresolved_owners"))
    return changed


def game_asset_stem(name: str) -> str | None:
    m = _GAME_ASSET_BASENAME_RE.search(name or "")
    if not m:
        return None
    return re.sub(r"[\s_]+", "_", m.group(1).strip().lower())


_CURL = shutil.which("curl")


def http_get(url: str, *, timeout: int = 45, retries: int = 4) -> bytes:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            if _CURL:
                proc = subprocess.run(
                    [
                        _CURL, "-fsSL", "--http2",
                        "--connect-timeout", "15",
                        "--max-time", str(timeout),
                        "--max-filesize", str(MAX_DOWNLOAD_BYTES),
                        "-A", USER_AGENT,
                        url,
                    ],
                    capture_output=True,
                    timeout=timeout + 10,
                    check=False,
                )
                if len(proc.stdout) > MAX_DOWNLOAD_BYTES:
                    raise ValueError("Image exceeds download limit")
                if proc.returncode == 0 and proc.stdout:
                    return proc.stdout
                err_msg = (proc.stderr or b"").decode("utf-8", errors="replace").strip() or f"curl exit {proc.returncode}"
                if " 404" in err_msg or " 410" in err_msg:
                    raise urllib.error.HTTPError(url, 404, err_msg, {}, None)
                raise RuntimeError(err_msg)
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read(MAX_DOWNLOAD_BYTES + 1)
                if len(data) > MAX_DOWNLOAD_BYTES:
                    raise ValueError("Image exceeds download limit")
                return data
        except urllib.error.HTTPError as err:
            last_err = err
            if err.code in {404, 410}:
                raise
            wait = min(20, 1.5 * (2 ** (attempt - 1)))
            time.sleep(wait)
        except Exception as err:  # noqa: BLE001
            last_err = err
            wait = min(20, 1.5 * (2 ** (attempt - 1)))
            time.sleep(wait)
    raise RuntimeError(f"GET failed after {retries} attempts: {url} ({last_err})")


def mw_query(params: dict[str, str | int], *, timeout: int = 35) -> dict:
    q = dict(params)
    q["format"] = "json"
    url = UMAMUSU_API + "?" + urllib.parse.urlencode(q)
    response = json.loads(http_get(url, timeout=timeout).decode("utf-8"))
    if "error" in response or params["action"] not in response:
        raise RuntimeError("Incomplete MediaWiki response: " + str(response.get("error", ""))[:200])
    return response


def fetch_umamusu_candidates(by_name: dict[str, str], by_zh: dict[str, str]) -> tuple[list[dict], str, set[str]]:
    """Fetch filtered Cargo Gallery_Image rows, latest recentchanges timestamp, and all gameasset stems."""
    rows: list[dict] = []
    offset = 0
    while True:
        data = mw_query(
            {
                "action": "cargoquery",
                "tables": "Gallery_Image",
                "fields": "file,type,caption,characters",
                "limit": 500,
                "offset": offset,
            }
        )
        batch = [item["title"] for item in data.get("cargoquery", [])]
        if not batch:
            break
        if offset and rows[-len(batch):] == batch:
            raise RuntimeError("Cargo repeated a page")
        rows.extend(batch)
        offset += len(batch)
        if len(batch) < 500:
            break

    if not rows:
        raise RuntimeError("Cargo returned an empty gallery")
    # Fetch latest File namespace timestamp for diagnostics.
    rc = mw_query(
        {
            "action": "query",
            "list": "recentchanges",
            "rctype": "edit|new",
            "rcnamespace": 6,
            "rclimit": 1,
        }
    )
    rc_items = rc.get("query", {}).get("recentchanges", [])
    latest_rc = rc_items[0]["timestamp"] if rc_items else ""

    # Track ALL gameasset stems (including excluded generic outfits) so secondary sources
    # cannot re-introduce duplicates or excluded generic uniforms.
    all_gameasset_stems: set[str] = set()
    # Deduplicate rows by exact file name while merging character lists.
    merged: dict[str, dict] = {}
    for row in rows:
        fname = (row.get("file") or "").strip()
        rtype = (row.get("type") or "").strip().lower()
        caption = (row.get("caption") or "").strip()
        if not fname:
            continue
        stem = game_asset_stem(fname)
        if rtype in {"gameasset", "gameassets"} and stem:
            all_gameasset_stems.add(stem)
        if rtype in EXCLUDED_UMAMUSU_TYPES:
            continue
        if rtype in {"gameasset", "gameassets"}:
            if caption in EXCLUDED_GAMEASSET_CAPTIONS:
                continue
            low_file = fname.lower()
            low_cap = caption.lower()
            category = "chibi" if ("petit_chr" in low_file or "petit chr" in low_file or "chibi" in low_cap) else "stand"
            if "anniversary story" in low_file:
                category = "story"
        else:
            category = UMAMUSU_TYPE_MAP.get(rtype)
            if not category:
                continue

        char_ids = sorted(
            {
                cid
                for part in (row.get("characters") or "").split(",")
                if not (part.strip().lower() == "trainer" and "spica_trainer" in ILLUSTRATED_CHARACTERS.get(fname, ()))
                if (cid := resolve_char_id(part, by_name, by_zh))
            }
        )
        existing = merged.get(fname)
        if existing:
            existing["char_ids"] = sorted(set(existing["char_ids"]) | set(char_ids))
            if not existing["caption"] and caption:
                existing["caption"] = caption
        else:
            merged[fname] = {
                "source": "umamusu",
                "source_key": f"umamusu:{fname}",
                "file": fname,
                "category": category,
                "source_type": rtype,
                "caption": caption,
                "char_ids": char_ids,
                "asset_stem": stem,
            }

    for candidate in merged.values():
        assign_illustration(candidate, by_name, by_zh)
    candidates = [c for c in merged.values() if c["char_ids"] or c.get("story_episode")]
    # Resolve imageinfo URLs, sha1, timestamp in batches of 50.
    for i in range(0, len(candidates), 50):
        batch = candidates[i : i + 50]
        titles = "|".join("File:" + c["file"].replace(" ", "_") for c in batch)
        info_resp = mw_query(
            {
                "action": "query",
                "titles": titles,
                "prop": "imageinfo",
                "iiprop": "url|size|mime|timestamp|sha1",
            }
        )
        by_title: dict[str, dict] = {}
        normalized_map: dict[str, str] = {}
        for item in info_resp.get("query", {}).get("normalized", []):
            normalized_map[item["from"]] = item["to"]
        for page in info_resp.get("query", {}).get("pages", {}).values():
            ii = (page.get("imageinfo") or [None])[0]
            if ii and page.get("title"):
                by_title[page["title"]] = ii
        for c in batch:
            t = "File:" + c["file"].replace(" ", "_")
            t = normalized_map.get(t, t)
            # MediaWiki normalizes underscores to spaces in page titles.
            ii = by_title.get(t) or by_title.get(t.replace("_", " "))
            if ii:
                c["url"] = ii.get("url", "")
                c["source_sha1"] = ii.get("sha1", "")
                c["source_timestamp"] = ii.get("timestamp", "")
                c["source_bytes"] = int(ii.get("size") or 0)
                c["source_mime"] = ii.get("mime", "")
            else:
                c["url"] = ""
    usable = [c for c in candidates if c.get("url")]
    if not usable:
        raise RuntimeError("Empty gallery page metadata")
    return usable, latest_rc, all_gameasset_stems


def fetch_cjy_candidates(
    by_name: dict[str, str],
    by_zh: dict[str, str],
    existing_stems: set[str],
    state: dict,
    *,
    force_scan: bool = False,
) -> tuple[list[dict], dict]:
    """Fetch stand/chibi assets from uma.0xcjy.top missing from umamusu.wiki."""
    version_data = json.loads(http_get(f"{CJY_BASE}/data/_version.json", timeout=20).decode("utf-8"))
    if (
        not force_scan
        and 0 <= time.time() - state.get("last_scan", 0) < 7 * 86400
        and state.get("version") == version_data.get("version")
        and state.get("updatedAt") == version_data.get("updatedAt")
        and state.get("completed")
    ):
        print(f"[0xcjy] version {version_data.get('version')} unchanged; skipping API scan")
        return [], {**version_data, "last_scan": state["last_scan"]}

    all_rows: list[dict] = []
    page = 1
    total = None
    while True:
        data = json.loads(
            http_get(f"{CJY_BASE}/api/images?page={page}&limit=60", timeout=30).decode("utf-8")
        )
        batch = data.get("images", [])
        if total is None:
            total = int(data["total"])
        if not batch or not total or (page > 1 and batch == all_rows[-len(batch):]):
            raise RuntimeError(f"Incomplete secondary gallery at page {page} of {total} assets")
        all_rows.extend(batch)
        if len(all_rows) >= total:
            break
        page += 1

    candidates: list[dict] = []
    skipped_type = 0
    skipped_dup = 0
    for row in all_rows:
        itype = (row.get("imageType") or "").strip()
        category = CJY_ALLOWED_TYPES.get(itype)
        if not category:
            skipped_type += 1
            continue
        pub_path = (row.get("publicPath") or "").strip()
        fname = Path(pub_path).name
        stem = game_asset_stem(fname)
        if stem and stem in existing_stems:
            skipped_dup += 1
            continue
        cid = resolve_char_id(row.get("characterName") or "", by_name, by_zh)
        if not cid:
            UNRESOLVED_CHARACTER_NAMES.add(str(row.get("characterName") or row.get("characterId") or ""))
            continue
        encoded_path = urllib.parse.quote(pub_path, safe="/")
        candidates.append(
            {
                "source": "0xcjy",
                "source_key": f"0xcjy:{row.get('id')}:{pub_path}",
                "file": fname,
                "category": category,
                "source_type": f"{itype}/{row.get('costumeType', '')}",
                "caption": f"{row.get('characterName', '')} - {row.get('costumeType', '')}".strip(" -"),
                "char_ids": [cid] if cid else [],
                "asset_stem": stem,
                "url": f"{CJY_BASE}/{encoded_path}",
                "source_sha1": "",
                "source_timestamp": row.get("updatedAt") or version_data.get("updatedAt", ""),
                "source_version": version_data.get("version"),
                "source_bytes": 0,
                "source_mime": "",
            }
        )
    print(f"[0xcjy] total={len(all_rows)} kept={len(candidates)} skipped_type={skipped_type} skipped_dup={skipped_dup}")
    return candidates, {**version_data, "last_scan": int(time.time())}


def build_relative_path(cand: dict, ext: str) -> str:
    char_ids = cand.get("char_ids") or []
    cat = cand["category"]
    raw_stem = Path(cand["file"]).stem
    # Strip redundant prefixes for cleaner filenames.
    raw_stem = re.sub(r"^Game[_\s]Asset[_\s]", "", raw_stem, flags=re.I)
    slug = slugify(raw_stem, max_len=84)
    if len(char_ids) == 1:
        folder = f"chars/{char_ids[0]}/{cat}"
    else:
        folder = f"shared/{cat}"
    # Include short stable suffix only for non-gameasset files that may share names.
    if cand["asset_stem"]:
        filename = f"{slug}{ext}"
    else:
        digest = hashlib.sha1(cand["source_key"].encode("utf-8")).hexdigest()[:6]
        filename = f"{slug}-{digest}{ext}"
    return f"{folder}/{filename}"


def load_json(path: Path, default):
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, payload) -> None:
    atomic_write_bytes(path, (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


@contextmanager
def file_lock(lock_path: Path):
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+b") as fh:
        try:
            if os.name == 'nt':
                import msvcrt
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            if os.name == 'nt':
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def process_one(cand: dict, output_root: Path, *, webp_method: int, use_cwebp: bool) -> dict:
    raw = http_get(cand["url"], timeout=90, retries=4)
    encoded = encode_lossless(
        raw,
        source_ext=Path(cand["file"]).suffix,
        webp_method=webp_method,
        use_cwebp=use_cwebp,
    )
    rel_path = build_relative_path(cand, encoded.ext)
    abs_path = output_root / rel_path
    atomic_write_bytes(abs_path, encoded.data)
    sha256_hex = hashlib.sha256(encoded.data).hexdigest()
    return {
        "source": cand["source"],
        "source_key": cand["source_key"],
        "source_file": cand["file"],
        **({"story_episode": cand["story_episode"]} if cand.get("story_episode") else {}),
        "source_version": cand.get("source_version"),
        "source_type": cand["source_type"],
        "source_sha1": cand.get("source_sha1", ""),
        "source_timestamp": cand.get("source_timestamp", ""),
        "source_url": cand.get("url", ""),
        "source_bytes": int(cand.get("source_bytes") or 0),
        "source_mime": cand.get("source_mime", ""),
        "asset_stem": cand.get("asset_stem"),
        "category": cand["category"],
        "caption": cand.get("caption", ""),
        "char_ids": cand.get("char_ids", []),
        "path": rel_path,
        "format": encoded.ext.lstrip("."),
        "orig_format": encoded.orig_format.lower(),
        "strategy": encoded.strategy,
        "width": encoded.width,
        "height": encoded.height,
        "orig_bytes": encoded.orig_bytes,
        "bytes": len(encoded.data),
        "sha256": sha256_hex,
        "updated_at": utc_now_iso(),
    }


def gallery_releases(entries: dict, supports: list, trainees: list) -> dict:
    """Use Japanese launch dates. A trainee card ID is not a dress ID."""
    def key(name):
        return re.sub(r"[\W_]", "", unicodedata.normalize("NFKC", name or "").casefold())

    def released(row):
        try:
            return dt.date.fromisoformat(row.get("release", "")).isoformat()
        except (ValueError, TypeError):
            return ""

    racewear = load_json(REPO_ROOT / "data/sources/battle/racewear.json", {})
    labels = {str(look["costumeId"]): look.get("label") for character in racewear.values()
              for look in [character, *character.get("alternates", {}).values()] if look.get("costumeId")}
    cards = {str(row["id"]): released(row) for row in supports if released(row)}
    matches = {}
    for row in trainees:
        if not row.get("title_jp") or not released(row):
            continue
        for name in (row["title_jp"], row.get("title")):
            if key(name):
                matches.setdefault((str(row["id"])[:4], key(name)), set()).add((released(row), row["title_jp"]))
    result = {"cards": {}, "outfits": {}}
    for entry in entries.values():
        if entry.get("category") == "support":
            m = re.search(r"Support Card (\d+)", entry.get("source_file", ""), re.I)
            if m and m[1] in cards:
                result["cards"][m[1]] = cards[m[1]]
        elif entry.get("category") in {"stand", "chibi"}:
            m = re.search(r"_(\d{4})_(\d{6})(?:_\d+)?$", entry.get("asset_stem") or "")
            if not m or not m[2].startswith(m[1]):
                continue
            caption = re.split(r" - Chibi", entry.get("caption", ""))[0]
            names = [key(labels.get(m[2])), key(caption)]
            candidates = set().union(*(matches.get((m[1], name), set()) for name in names))
            if len(candidates) == 1:
                result["outfits"][m[2]] = list(candidates.pop())
    return result


def refresh_releases(manifest: dict) -> bool:
    api = "https://api.dotgg.gg/cgfw/getgacha?game=umamusume&type="
    catalogs = [json.loads(http_get(api + group, timeout=15, retries=2)) for group in ("supports", "trainees")]
    if not all(isinstance(data, list) and data for data in catalogs):
        raise ValueError("missing game releases")
    dates = gallery_releases(manifest.get("entries", {}), *catalogs)
    old = manifest.get("releases", {})
    merged = {key: {**old.get(key, {}), **values} for key, values in dates.items()}
    if old == merged:
        return False
    manifest["releases"] = merged
    return True


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Sync filtered, deduplicated official character assets.")
    p.add_argument("--source", choices=("umamusu", "0xcjy", "both"), default="both")
    p.add_argument("--output-root", type=Path, default=DEFAULT_OUTPUT_ROOT)
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--incremental", action="store_true", default=True)
    mode.add_argument("--full", action="store_true")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--refresh-releases", action="store_true", help="Refresh verified support and costume launch dates")
    p.add_argument("--limit", type=int, default=0, help="Process at most N pending assets (0 = all).")
    p.add_argument("--workers", type=int, default=3)
    p.add_argument("--webp-method", type=int, default=6, choices=range(0, 7))
    p.add_argument("--no-cwebp", action="store_true")
    return p.parse_args()


def build_manifest_summary(entries: dict[str, dict]) -> dict:
    cats: dict[str, dict] = {}
    total_orig = 0
    total_bytes = 0
    all_chars: set[str] = set()
    by_source: dict[str, int] = {}
    by_strategy: dict[str, int] = {}
    for e in entries.values():
        cat = e["category"]
        c = cats.setdefault(cat, {"count": 0, "orig_bytes": 0, "bytes": 0})
        c["count"] += 1
        c["orig_bytes"] += int(e.get("orig_bytes") or 0)
        c["bytes"] += int(e.get("bytes") or 0)
        total_orig += int(e.get("orig_bytes") or 0)
        total_bytes += int(e.get("bytes") or 0)
        all_chars.update(e.get("char_ids") or [])
        by_source[e["source"]] = by_source.get(e["source"], 0) + 1
        st = e.get("strategy", "?")
        by_strategy[st] = by_strategy.get(st, 0) + 1
    return {
        "total_assets": len(entries),
        "scenery_by_episode": {e["story_episode"]: e["path"] for e in entries.values() if e.get("story_episode")},
        "unassigned_assets": sum(not e.get("char_ids") and not e.get("story_episode") for e in entries.values()),
        "unique_characters": len(all_chars),
        "total_orig_bytes": total_orig,
        "total_bytes": total_bytes,
        "saved_bytes": total_orig - total_bytes,
        "by_source": by_source,
        "by_strategy": by_strategy,
        "by_category": cats,
        "unresolved_character_names": sorted(UNRESOLVED_CHARACTER_NAMES),
    }


def main() -> int:
    args = parse_args()
    incremental = not args.full
    output_root: Path = args.output_root.resolve()
    state_dir = output_root / "state"
    manifest_path = output_root / "manifest.json"
    umamusu_state_path = state_dir / "umamusu_cargo.json"
    cjy_state_path = state_dir / "uma_0xcjy_version.json"

    with file_lock(output_root / ".sync.lock") as acquired:
        if not acquired:
            print("[character-assets] another sync process holds .sync.lock; exiting")
            return 0

        by_name, by_zh = load_character_lookup()
        if not CANONICAL_CHARACTER_IDS:
            raise RuntimeError("No character index; keeping the existing gallery")
        manifest = load_json(manifest_path, {"schema_version": 1, "entries": {}})
        entries: dict[str, dict] = manifest.get("entries", {})
        metadata_changed = reconcile_owners(entries, by_name, by_zh)
        umamusu_state = load_json(umamusu_state_path, {})
        cjy_state = load_json(cjy_state_path, {})

        sources = {}
        errors = {}

        def read_source(name, fetch, fallback):
            try:
                result = fetch()
            except (OSError, ValueError, RuntimeError, KeyError, TypeError, AttributeError, subprocess.SubprocessError) as exc:
                errors[name] = str(exc)[:300]
                sources[name] = {"ok": False, "error": errors[name]}
                print(f"[{name}] catalog unavailable: {errors[name]}", flush=True)
                return fallback
            sources[name] = {"ok": True}
            return result

        pending: list[dict] = []
        existing_stems: set[str] = {
            e["asset_stem"] for e in entries.values() if e.get("source") == "umamusu" and e.get("asset_stem")
        } | set(umamusu_state.get("all_gameasset_stems") or [])

        latest_rc = umamusu_state.get("latest_rc_timestamp", "")
        all_gameasset_stems: set[str] = set(umamusu_state.get("all_gameasset_stems") or [])
        if args.source in ("umamusu", "both"):
            print("[umamusu] fetching Cargo Gallery_Image catalog...")
            umamusu_cands, latest_rc, fetched_stems = read_source(
                "umamusu", lambda: fetch_umamusu_candidates(by_name, by_zh), ([], latest_rc, set())
            )
            all_gameasset_stems |= fetched_stems
            existing_stems |= fetched_stems
            for c in umamusu_cands:
                if c.get("asset_stem"):
                    existing_stems.add(c["asset_stem"])
                prev = entries.get(c["source_key"])
                if incremental and prev:
                    same_sha = c.get("source_sha1") and prev.get("source_sha1") == c.get("source_sha1")
                    same_ts = c.get("source_timestamp") and prev.get("source_timestamp") == c.get("source_timestamp")
                    file_ok = (output_root / prev["path"]).is_file()
                    if file_ok and (same_sha if c.get("source_sha1") else same_ts):
                        # Refresh metadata if character tagging changed without re-downloading.
                        update = {k: c[k] for k in ("char_ids", "category", "caption", "source_type", "source_timestamp", "source_mime", "source_bytes")}
                        update["source_url"] = c["url"]
                        if any(prev.get(k) != v for k, v in update.items()):
                            prev.update(update)
                            metadata_changed = True
                        continue
                pending.append(c)
            print(f"[umamusu] catalog={len(umamusu_cands)} pending={sum(1 for x in pending if x['source']=='umamusu')}")

        new_cjy_version = cjy_state
        if args.source in ("0xcjy", "both"):
            print("[0xcjy] checking version & image catalog...")
            cjy_cands, version_data = read_source(
                "0xcjy",
                lambda: fetch_cjy_candidates(
                    by_name, by_zh, existing_stems, cjy_state,
                    force_scan=not incremental or any(
                        e["source"] == "0xcjy" and not (output_root / e["path"]).is_file()
                        for e in entries.values()
                    ),
                ),
                ([], {}),
            )
            new_cjy_version = {**version_data, "completed": False}
            for c in cjy_cands:
                prev = entries.get(c["source_key"])
                if incremental and prev and (output_root / prev["path"]).is_file():
                    if (prev.get("source_version") == c.get("source_version")
                            and prev.get("source_timestamp") == c.get("source_timestamp")
                            and prev.get("char_ids") == c.get("char_ids")
                            and prev.get("category") == c.get("category")
                            and prev.get("caption") == c.get("caption")):
                        continue
                pending.append(c)
            print(f"[0xcjy] pending={sum(1 for x in pending if x['source']=='0xcjy')}")

        all_failed = len(errors) == len(sources)
        if args.limit > 0:
            pending = pending[: args.limit]

        if args.dry_run:
            cats: dict[str, int] = {}
            for c in pending:
                cats[f"{c['source']}:{c['category']}"] = cats.get(f"{c['source']}:{c['category']}", 0) + 1
            print(f"[dry-run] would process {len(pending)} assets: {sorted(cats.items())}")
            return int(all_failed)

        if all_failed:
            save_json(SYNC_REPORT, {"checked_at": utc_now_iso(), "sources": sources,
                                    "summary": manifest.get("summary", {}), "failed": len(errors)})
            return 1

        if args.refresh_releases and not pending:
            metadata_changed |= read_source("releases", lambda: refresh_releases(manifest), False)
        if not pending:
            print("[character-assets] 0 pending assets from reachable catalogs")
            if sources.get("umamusu", {}).get("ok"):
                save_json(umamusu_state_path, {
                    "latest_rc_timestamp": latest_rc,
                    "checked_at": utc_now_iso(),
                    "all_gameasset_stems": sorted(all_gameasset_stems),
                })
            if args.source in ("0xcjy", "both") and new_cjy_version.get("version"):
                save_json(cjy_state_path, {**new_cjy_version, "completed": not args.limit, "checked_at": utc_now_iso()})
            summary = build_manifest_summary(entries)
            if metadata_changed or manifest.get("summary") != summary:
                manifest.update(schema_version=1, updated_at=utc_now_iso(), summary=summary, entries=entries)
                save_json(manifest_path, manifest)
            if UNRESOLVED_CHARACTER_NAMES:
                print(
                    "[character-assets] unresolved names quarantined: "
                    + ", ".join(sorted(UNRESOLVED_CHARACTER_NAMES)),
                    flush=True,
                )
            save_json(SYNC_REPORT, {
                "checked_at": utc_now_iso(),
                "output_root": str(output_root),
                "summary": summary,
                "updated_at": manifest.get("updated_at"),
                "sources": sources,
                "failed": len(errors),
            })
            return 0

        print(f"[character-assets] downloading & encoding {len(pending)} assets (workers={args.workers}, method={args.webp_method})...")
        t0 = time.time()
        ok_count = 0
        fail_items: list[dict] = []
        lock = threading.Lock()

        def flush_checkpoint():
            summary = build_manifest_summary(entries)
            manifest.update(
                schema_version=1,
                updated_at=utc_now_iso(),
                summary=summary,
                entries=entries,
            )
            save_json(manifest_path, manifest)

        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = {
                pool.submit(
                    process_one,
                    c,
                    output_root,
                    webp_method=args.webp_method,
                    use_cwebp=not args.no_cwebp,
                ): c
                for c in pending
            }
            for idx, fut in enumerate(as_completed(futs), 1):
                c = futs[fut]
                try:
                    record = fut.result()
                except Exception as exc:  # noqa: BLE001
                    fail_items.append({"source_key": c["source_key"], "url": c["url"], "error": str(exc)})
                    print(f"  [FAIL] {c['source_key']}: {exc}", flush=True)
                    continue
                with lock:
                    entries[record["source_key"]] = record
                    ok_count += 1
                    if ok_count % 50 == 0:
                        flush_checkpoint()
                if idx % 50 == 0 or idx == len(pending):
                    elapsed = time.time() - t0
                    cur_mb = sum(int(e.get("bytes") or 0) for e in entries.values()) / 1024 / 1024
                    print(
                        f"  [{idx}/{len(pending)}] ok={ok_count} fail={len(fail_items)} "
                        f"total_mb={cur_mb:.1f} elapsed={elapsed:.0f}s",
                        flush=True,
                    )

        if args.refresh_releases:
            manifest["entries"] = entries
            read_source("releases", lambda: refresh_releases(manifest), False)
        flush_checkpoint()
        if sources.get("umamusu", {}).get("ok"):
            save_json(
                umamusu_state_path,
                {
                    "latest_rc_timestamp": latest_rc,
                    "checked_at": utc_now_iso(),
                    "last_ok": ok_count,
                    "last_fail": len(fail_items),
                    "all_gameasset_stems": sorted(all_gameasset_stems),
                },
            )
        if args.source in ("0xcjy", "both") and new_cjy_version.get("version"):
            save_json(
                cjy_state_path,
                {
                    **new_cjy_version,
                    "completed": (len(fail_items) == 0 and args.limit == 0),
                    "checked_at": utc_now_iso(),
                },
            )
        if fail_items:
            save_json(state_dir / "last_failures.json", fail_items)

        summary = manifest["summary"]
        if UNRESOLVED_CHARACTER_NAMES:
            print(
                "[character-assets] unresolved names quarantined: "
                + ", ".join(sorted(UNRESOLVED_CHARACTER_NAMES)),
                flush=True,
            )
        save_json(SYNC_REPORT, {
            "checked_at": utc_now_iso(),
            "output_root": str(output_root),
            "summary": summary,
            "updated_at": manifest.get("updated_at"),
            "sources": sources,
            "failed": len(errors) + len(fail_items),
        })
        print(
            f"[character-assets] done ok={ok_count} fail={len(fail_items)} "
            f"assets={summary['total_assets']} chars={summary['unique_characters']} "
            f"orig={summary['total_orig_bytes']/1024/1024:.1f}MB "
            f"stored={summary['total_bytes']/1024/1024:.1f}MB "
            f"saved={summary['saved_bytes']/1024/1024:.1f}MB"
        )
        return 0 if not fail_items else 1


if __name__ == "__main__":
    raise SystemExit(main())
