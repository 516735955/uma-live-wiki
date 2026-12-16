"""Shared paths, character identities and streaming resource I/O."""

import json
import os
import re
import shutil
import tempfile
import unicodedata
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from urllib.error import HTTPError
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
MANIFESTS = DATA / "sources/battle"
ASSETS = DATA / "battle_assets"


def key(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum())


def characters():
    source = (DATA / "sources/characters/character-index-data.js").read_text(encoding="utf-8")
    return json.JSONDecoder().raw_decode(source.split("=", 1)[1].lstrip())[0]


def name_index(rows):
    ids = defaultdict(set)
    for row in rows:
        for field in ("id", "ja", "zh", "en"):
            if row.get(field):
                ids[key(row[field])].add(row["id"])
    return {name: next(iter(values)) for name, values in ids.items() if len(values) == 1}


def read_json(path):
    with open(path, encoding="utf-8-sig") as handle:
        return json.load(handle)


def write_manifest(path, **fields):
    payload = {
        "schema_version": 1,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        **fields,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     delete=False, newline="\n") as handle:
        temp = Path(handle.name)
        try:
            json.dump(payload, handle, ensure_ascii=False, indent=2, allow_nan=False)
            handle.write("\n")
            handle.close()
            temp.chmod(0o644)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def is_url(location):
    return str(location).startswith(("http://", "https://"))


def source_at(root, value):
    if is_url(value):
        return value
    relative = PurePosixPath(str(value).replace("\\", "/"))
    if root is None or relative.is_absolute() or ".." in relative.parts or ":" in str(relative):
        raise ValueError(f"无效资源路径 {value!r}")
    if is_url(root):
        return urljoin(str(root).rstrip("/") + "/", quote(relative.as_posix()))
    return Path(root).joinpath(*relative.parts)


def open_source(location):
    if is_url(location):
        return urlopen(Request(location, headers={"User-Agent": "uma-live-wiki/battle-assets"}), timeout=25)
    return open(location, "rb")


def source_json(location):
    with open_source(location) as handle:
        return json.load(handle)


def fetch_file(source, target, validate=None):
    """Resume HTTP downloads when the server honors Range; publish complete files atomically."""
    if target.is_file() and target.stat().st_size and (validate is None or validate(target)):
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    if is_url(source):
        offset = partial.stat().st_size if partial.exists() else 0
        validator_file = partial.with_name(partial.name + ".validator")
        validator = validator_file.read_text(encoding="utf-8") if validator_file.is_file() else ""
        if not validator:
            offset = 0
        headers = {"User-Agent": "uma-live-wiki/battle-assets"}
        if offset:
            headers["If-Range"] = validator
            headers["Range"] = f"bytes={offset}-"
        try:
            response = urlopen(Request(source, headers=headers), timeout=30)
        except HTTPError as error:
            if error.code != 416 or not offset:
                raise
            headers.pop("Range")
            headers.pop("If-Range")
            response = urlopen(Request(source, headers=headers), timeout=30)
        with response:
            if response.status == 206:
                match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
                if not match or int(match[1]) != offset or int(match[2]) != int(match[3]) - 1:
                    raise ValueError(f"无效的续传响应 {source}")
                total, mode = int(match[3]), "ab"
            else:
                total, mode = int(response.headers.get("Content-Length") or 0), "wb"
            if mode == "wb":
                current = response.headers.get("ETag", "")
                if not current or current.startswith("W/"):
                    current = response.headers.get("Last-Modified", "")
                partial.write_bytes(b"")
                validator_file.write_text(current, encoding="utf-8")
            with partial.open(mode) as handle:
                shutil.copyfileobj(response, handle, length=256 * 1024)
            if total and partial.stat().st_size != total:
                raise OSError(f"资源未下载完整 {source}")
    else:
        shutil.copyfile(source, partial)
    if not partial.stat().st_size or (validate and not validate(partial)):
        partial.unlink()
        raise ValueError(f"资源格式不符 {source}")
    os.replace(partial, target)
    if is_url(source):
        validator_file.unlink(missing_ok=True)
