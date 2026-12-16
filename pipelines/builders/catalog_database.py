"""Publish an indexed catalog and its exact compatibility exports in one WAL transaction."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from contextlib import closing
import argparse
import json
from pathlib import Path
import sqlite3

CATALOG_FILES = (
    "generated/catalog-manifest.json", "generated/events-catalog.json", "generated/song-catalog.json",
    "generated/creator-catalog.json", "generated/appearance-index.json", "generated/voice-actor-profiles.json",
)
SCHEMA = """
CREATE TABLE IF NOT EXISTS catalog_files (
  name TEXT PRIMARY KEY, content TEXT NOT NULL, build_id TEXT NOT NULL,
  mtime_ns INTEGER NOT NULL, size INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS venues (id TEXT PRIMARY KEY, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS songs (id TEXT PRIMARY KEY, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS creators (id TEXT PRIMARY KEY, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS voice_actors (id TEXT PRIMARY KEY, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS appearances (owner_type TEXT, owner_id TEXT, content TEXT NOT NULL,
  PRIMARY KEY(owner_type, owner_id));
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, venue_id TEXT REFERENCES venues, content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events ON DELETE CASCADE,
  position INTEGER NOT NULL, date TEXT, venue_id TEXT REFERENCES venues, UNIQUE(event_id,position)
);
CREATE TABLE IF NOT EXISTS event_cast (
  event_id TEXT NOT NULL REFERENCES events ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions ON DELETE CASCADE,
  position INTEGER NOT NULL, voice_actor_id TEXT, character_id TEXT, content TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS performances (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
  position INTEGER NOT NULL, song_id TEXT REFERENCES songs, version_id TEXT, content TEXT NOT NULL,
  UNIQUE(session_id,position)
);
CREATE TABLE IF NOT EXISTS performance_cast (
  performance_id TEXT REFERENCES performances ON DELETE CASCADE,
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, position INTEGER NOT NULL,
  PRIMARY KEY(performance_id,entity_type,position)
);
CREATE INDEX IF NOT EXISTS sessions_venue_idx ON sessions(venue_id);
CREATE INDEX IF NOT EXISTS cast_event_idx ON event_cast(event_id);
CREATE INDEX IF NOT EXISTS cast_session_idx ON event_cast(session_id);
CREATE INDEX IF NOT EXISTS cast_actor_idx ON event_cast(voice_actor_id);
CREATE INDEX IF NOT EXISTS performance_song_idx ON performances(song_id);
CREATE INDEX IF NOT EXISTS performance_cast_idx ON performance_cast(entity_type, entity_id);
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _index_events(db, events):
    def add_cast(event_id, session_id, cast):
        db.executemany("INSERT INTO event_cast VALUES(?,?,?,?,?,?)", (
            (event_id, session_id, i, row.get("voice_actor_id"), row.get("character_id"), encode(row))
            for i, row in enumerate(cast or [])))

    # A regrouping can move a session between events. Drop all changed groups
    # first so their stable session and performance IDs can be reused.
    previous = {row[0] for row in db.execute("SELECT id FROM events")}
    changed = []
    for event in events:
        key = event["id"]
        if key in previous and db.execute("SELECT content FROM events WHERE id=?", (key,)).fetchone()[0] == encode(event):
            previous.remove(key)
        else:
            changed.append(event)
    db.executemany("DELETE FROM events WHERE id=?", ((key,) for key in previous))
    for event in changed:
        key, venue = event["id"], event.get("venue_id") or None
        db.execute("INSERT INTO events VALUES(?,?,?)", (key, venue, encode(event)))
        add_cast(key, None, event.get("cast"))
        for i, session in enumerate(event.get("sessions") or []):
            sid = session["id"]
            db.execute("INSERT INTO sessions VALUES(?,?,?,?,?)",
                       (sid, key, i, session.get("date") or event.get("date"), session.get("venue_id") or venue))
            add_cast(key, sid, session.get("cast"))
            for j, song in enumerate(session.get("performances") or []):
                db.execute("INSERT INTO performances VALUES(?,?,?,?,?,?)",
                           (song["id"], sid, j, song.get("song_id") or None, song.get("version_id"), encode(song)))
                # Guests and roles need not form one-to-one pairs.
                for kind in ("voice_actor", "character"):
                    db.executemany("INSERT INTO performance_cast VALUES(?,?,?,?)",
                                   ((song["id"], kind, uid, k) for k, uid in enumerate(song.get(kind + "_ids") or [])))


def _replace_rows(db, table, rows):
    previous = {row[0] for row in db.execute(f"SELECT id FROM {table}")}
    seen = set()
    for row in rows:
        key = row["id"]
        if not key or key in seen:
            raise ValueError(f"Invalid or duplicate {table} ID: {key}")
        seen.add(key)
        db.execute(f"""INSERT INTO {table} VALUES(?,?) ON CONFLICT(id)
                       DO UPDATE SET content=excluded.content WHERE content<>excluded.content""", (key, encode(row)))
    db.executemany(f"DELETE FROM {table} WHERE id=?", ((key,) for key in previous - seen))


def import_catalog(data_dir, database, *, documents=None):
    docs = documents or {name: json.loads((data_dir / name).read_bytes()) for name in CATALOG_FILES}
    build_id = docs["generated/catalog-manifest.json"]["build_id"]
    if not build_id or any(docs[name].get("build_id") != build_id for name in CATALOG_FILES):
        raise ValueError("Catalog revision mismatch")
    events = docs["generated/events-catalog.json"]["events"]
    songs = docs["generated/song-catalog.json"]["songs"]
    venues = json.loads((data_dir / "sources/events/venues.json").read_bytes())["venues"]
    if not events or not songs:
        raise ValueError("Refusing to publish an empty catalog")
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=FULL")
        db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        db.execute("PRAGMA defer_foreign_keys=ON")
        expected_files = {}
        for name in CATALOG_FILES:
            stat = (data_dir / name).stat()
            expected_files[name] = (build_id, stat.st_mtime_ns, stat.st_size)
        published_files = {name: (revision, stamp, size) for name, revision, stamp, size in
                           db.execute("SELECT name, build_id, mtime_ns, size FROM catalog_files")}
        if published_files == expected_files:
            published_venues = dict(db.execute("SELECT id, content FROM venues"))
            if len(published_venues) == len(venues) and all(
                    published_venues.get(row["id"]) == encode(row) for row in venues):
                return build_id
        for name, metadata in expected_files.items():
            db.execute("INSERT OR REPLACE INTO catalog_files VALUES(?,?,?,?,?)",
                       (name, (data_dir / name).read_bytes().decode("utf-8"), *metadata))
        _replace_rows(db, "venues", venues)
        _replace_rows(db, "songs", songs)
        _replace_rows(db, "creators", docs["generated/creator-catalog.json"]["creators"])
        _replace_rows(db, "voice_actors", docs["generated/voice-actor-profiles.json"]["voice_actors"])
        _index_events(db, events)
        db.execute("DELETE FROM appearances")
        for kind in ("characters", "voice_actors"):
            db.executemany("INSERT INTO appearances VALUES(?,?,?)",
                           ((kind, key, encode(value)) for key, value in docs["generated/appearance-index.json"][kind].items()))
        sessions = [session for event in events for session in event["sessions"]]
        for table, expected in (("events", len(events)), ("sessions", len(sessions)),
                                ("performances", sum(len(s.get("performances") or []) for s in sessions))):
            if db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] != expected:
                raise ValueError(f"{table} count mismatch")
        violation = db.execute("PRAGMA foreign_key_check").fetchone()
        if violation:
            raise ValueError(f"Invalid catalog relation: {violation}")
    return build_id


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data_dir", type=Path)
    args = parser.parse_args()
    from pipelines.builders.catalog_publication import publication_lock, pending_path
    with publication_lock(args.data_dir / "auto_update"):
        if pending_path(args.data_dir).exists():
            parser.error("Finish the interrupted publication before importing")
        print(import_catalog(args.data_dir, args.data_dir / ".catalog.sqlite3"))
