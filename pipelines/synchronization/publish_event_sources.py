"""Publish daily event source changes without merging generated JSON as text."""
from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path
import subprocess
import sys
import os

ROOT = Path(__file__).resolve().parents[2]


def publication_summary(message):
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as stream:
            stream.write('\n### Publication\n\n' + message + '\n')


SOURCES = ["data/sources/events/official-programs.json", "data/sources/events/events-data.json", "data/sources/events/localizations.json",
           "data/sources/characters/character-detail-data.js", "data/sources/horses/horses-details.js", "data/sources/anime/works.json", "data/sources/anime/units.json"]
JS_GLOBALS = {'data/sources/characters/character-detail-data.js': 'CHAR_DETAIL', 'data/sources/horses/horses-details.js': 'HORSES_DETAIL'}
GENERATED = ["data/" + name for name in (
    "generated/events-catalog.json", "generated/song-catalog.json", "generated/creator-catalog.json",
    "generated/appearance-index.json", "generated/catalog-manifest.json", "generated/voice-actor-profiles.json",
    "generated/anime-catalog.json", "generated/anime-relation-index.json",
)]
GENERATED += ["src/shared/tool-data/search-pronunciations.json", "src/web/search-pronunciations-ui.js"]
GENERATED.append("data/sources/battle/song-pool.json")


def git(*args: str, capture: bool = True) -> str:
    result = subprocess.run(["git", *args], cwd=ROOT, text=True, capture_output=capture, check=True)
    return result.stdout.strip() if capture else ""


def revision_json(revision: str, name: str) -> dict:
    try:
        return parse_source(name, git("show", f"{revision}:{name}"))
    except subprocess.CalledProcessError:
        return {}


def parse_source(name: str, text: str) -> dict:
    original = text
    if name in JS_GLOBALS:
        match = re.fullmatch(r'\s*window\.' + JS_GLOBALS[name] + r'\s*=\s*([\s\S]*?)\s*;?\s*', text)
        if not match:
            raise ValueError('Unrecognized source assignment: ' + name)
        text = match.group(1)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        if name not in JS_GLOBALS:
            raise
        command = "const vm=require('vm'),fs=require('fs');const c={window:{}};vm.runInNewContext(fs.readFileSync(0,'utf8'),c,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});process.stdout.write(JSON.stringify(c.window[process.argv[1]]));"
        result = subprocess.run(['node', '-e', command, JS_GLOBALS[name]], input=original,
                                text=True, capture_output=True, check=True, timeout=10)
        return json.loads(result.stdout)


def write_source(name: str, value: dict) -> None:
    file = ROOT / name
    if file.exists() and parse_source(name, file.read_text(encoding='utf-8')) == value:
        return
    body = json.dumps(value, ensure_ascii=False, indent=1 if name.endswith('sources/events/events-data.json') else 2)
    if name in JS_GLOBALS:
        body = 'window.' + JS_GLOBALS[name] + ' = ' + body + ';'
    file.write_text(body + '\n', encoding='utf-8')


def preserve_collaborator_changes(before: dict, collected: dict, latest: dict) -> dict:
    # The existing structured three-way merger keeps disjoint source changes.
    # Latest main is the incoming side so a collaborator's explicit correction
    # wins when both it and the automated collector changed the same field.
    command = "const fs=require('fs');const {merge}=require('./deploy/release/data-sync');const [b,c,l]=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(merge(b,l,c)))"
    result = subprocess.run(["node", "-e", command], cwd=ROOT,
                            input=json.dumps([before, collected, latest], ensure_ascii=False),
                            text=True, capture_output=True, check=True)
    return json.loads(result.stdout)


def merge_localizations(reviewed: dict, runtime: dict) -> None:
    for event_id, record in runtime.get("records", {}).items():
        target = reviewed.setdefault("records", {}).setdefault(event_id, {})
        for field in ("title", "summary"):
            if not record.get(field + "_zh"):
                continue
            if target.get(field + "_zh") and target.get(field + "_ja") == record.get(field + "_ja"):
                continue
            target[field + "_ja"] = record.get(field + "_ja", "")
            target[field + "_zh"] = record[field + "_zh"]
            source, translated = record.get(field + '_ja', ''), record[field + '_zh']
            target[field + "_translator"] = record.get(field + '_translator') or record.get('translator') or (
                'source' if source == translated and not re.search(r'[\u3040-\u30ff]', source) else 'unknown')


def source_content(value, field: str = ""):
    """Compare collected content without collection clocks or presentation whitespace."""
    if isinstance(value, dict):
        return {key: source_content(item, key) for key, item in value.items()
                if key not in {"refreshed_at", "scraped_at", "metadata_checked_at", "coverage", "source_failures"}}
    if isinstance(value, list):
        rows = [source_content(item) for item in value]
        if field == "actors":
            rows.sort(key=lambda row: str(row.get("url") or row.get("name") or ""))
        return rows
    if isinstance(value, str) and field in {"date_zh", "times"}:
        if field == "times":
            value = value.replace("※終演時間はあくまでも目安になります", "")
        return re.sub(r"\s+", " ", value).strip()
    return value


def restore_equivalent_sources(collected: dict, previous: dict) -> None:
    for name, value in collected.items():
        if source_content(value) == source_content(previous[name]):
            collected[name] = previous[name]


def report_pending_localizations() -> None:
    subprocess.run(["node", "-e",
                    "require('./pipelines/localization/localize-events').run(undefined,{noApi:true,rebuild:false}).catch(e=>{console.error(e.message);process.exitCode=1})"],
                   cwd=ROOT, check=True)
    runtime = ROOT / "data/auto_update/event_localizations.json"
    if runtime.exists():
        pending = json.loads(runtime.read_text(encoding="utf-8")).get("pending", [])
        print("Final published-source translation review: " + json.dumps(pending, ensure_ascii=False))


def main() -> int:
    baseline = git("rev-parse", "HEAD")
    before = {name: revision_json(baseline, name) for name in SOURCES}
    collected = {name: parse_source(name, (ROOT / name).read_text(encoding="utf-8")) for name in SOURCES}
    runtime = ROOT / "data/auto_update/event_localizations.json"
    if runtime.exists():
        merge_localizations(collected[SOURCES[2]], json.loads(runtime.read_text(encoding="utf-8")))
    restore_equivalent_sources(collected, before)
    # Preserve the collected result in a normal commit before following a
    # collaborator's newer main. This runs only in the clean CI checkout.
    for name in SOURCES:
        write_source(name, collected[name])
    for attempt in range(3):
        if attempt:
            git("fetch", "origin", "main")
            git("switch", "-c", f"event-sync-retry-{attempt}", "origin/main")
            for name in SOURCES:
                merged = preserve_collaborator_changes(before[name], collected[name], revision_json("HEAD", name))
                write_source(name, merged)
        current = {name: revision_json("HEAD", name) for name in SOURCES}
        publishing = {name: parse_source(name, (ROOT / name).read_text(encoding="utf-8")) for name in SOURCES}
        restore_equivalent_sources(publishing, current)
        for name, value in publishing.items():
            write_source(name, value)
        if publishing == current:
            print("No event content changes to publish.")
            publication_summary('Sources were checked; no publishable content changed. No empty commit was created.')
            report_pending_localizations()
            return 0
        subprocess.run([sys.executable, str(ROOT / "pipelines/builders/update_events.py")], cwd=ROOT, check=True)
        subprocess.run([sys.executable, str(ROOT / "pipelines/battle_assets/build_song_pool.py")], cwd=ROOT, check=True)
        subprocess.run([sys.executable, str(ROOT / "pipelines/builders/build_anime_catalog.py")], cwd=ROOT, check=True)
        subprocess.run(["node", str(ROOT / "pipelines/builders/build-search-pronunciations.js")], cwd=ROOT, check=True)
        group_images = [str(file.relative_to(ROOT)) for file in sorted((ROOT / "media/events/banners").glob("*.svg"))]
        git("add", "--", *SOURCES, *GENERATED, *group_images)
        if not git("diff", "--cached", "--name-only"):
            print("No event data changes to publish.")
            publication_summary('Sources were checked; the generated data is unchanged.')
            report_pending_localizations()
            return 0
        date = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat()
        git("commit", "-m", f"chore(events): sync official programs and appearances {date}", capture=False)
        pushed = subprocess.run(["git", "push", "origin", "HEAD:main"], cwd=ROOT)
        if pushed.returncode == 0:
            publication_summary('Published changed source records and rebuilt their catalogs: ' + git('rev-parse', '--short', 'HEAD'))
            report_pending_localizations()
            return 0
    print("main changed repeatedly; collected data remains in the CI commits.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
