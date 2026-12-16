# Unified event sources

This directory contains maintainable source records for the unified event catalog.
Use the builders to update the [generated catalogs](../../generated/README.md). Run the commands below from the repository root.

## Files

- `series.json`: stable identities and display names for recurring event/program series.
- `official-programs.json`: official broadcast metadata collected from the official YouTube channel and official portal announcements. It is refreshed through the canonical builder with `python3 pipelines/collectors/crawl_official_programs.py` and remains usable offline after it is committed.
- `voice-actor-details.json`: cited biographical fields refreshed from Japanese Wikipedia, official-agency portrait fallbacks for people absent from the local photo index, and reviewed per-person corrections in `overrides.json`.
- `voice-actor-identities.json`: the canonical registry of stable voice-actor IDs, names, and aliases. Generated catalogs never read their previous output to recover an identity.
- `overrides.json`: small, reviewed corrections for source conflicts, aliases, missing cast, or intentionally hidden records. `additional_events` holds cited events missing from the upstream snapshots, using the same structured cast and session fields as official programs, with explicit `kind`, `mode`, and `venue` for onsite activities. This is the only hand-edited event correction layer.

## Update workflow

Run `python3 pipelines/synchronization/sync_knowledge.py --recent` to check due event,
program and setlist sources and publish changed catalogs. Add `--force` to
check immediately. New physical locations with Eventernote place IDs get
a venue page. Use `venues.json`, `venue-profiles.json` and
`venue-localizations.json` for reviewed names, location and access details.

Run `python3 pipelines/builders/update_events.py`. The command reads all existing event,
live, character, and voice sources, then atomically writes:

- `data/generated/events-catalog.json`
- `data/generated/song-catalog.json`
- `data/generated/creator-catalog.json`
- `data/generated/appearance-index.json`
- `data/generated/voice-actor-profiles.json`
- `data/generated/catalog-manifest.json`

`data/generated/song-catalog.json` is the shared music relationship index. It groups explicit
song versions under one work while retaining every original title, album track,
audio URL, live performance, character, and verified voice-actor relationship.
Setlist spellings and version annotations remain intact in `data/generated/events-catalog.json`.
All user-facing relationship pages read these generated indexes; no parallel
statistics or compatibility indexes are generated.

Run `python3 pipelines/builders/update_events.py --check` in verification. It rebuilds in
memory, validates dates, evidence, episode continuity, identities, cast status,
profile-field accounting, stable IDs, and references, and checks that the generated files
match the source inputs without writing anything.

The command records SHA-256 digests of `data/sources/events/live-data.json` and
`data/sources/events/live-cat-data.json` before and after every build and fails if either changes.
Their hand-tuned setlist HTML is never normalized or rewritten.

Run `python3 pipelines/collectors/crawl_official_programs.py --dry-run` before an official
program update. The same implementation used by the server discovers known
program series, validates a complete in-memory catalog, and writes an ignored
`program_refresh_report.json`. Discovery may add a new stable program or fill
an empty field. A different value for an existing nonempty field is reported
for review and is not applied automatically. Existing records that temporarily
disappear from an upstream listing are retained. Sources and media links are
additive. Running the command without `--dry-run` applies the safe result and
atomically rebuilds all generated catalogs; it does not refresh voice-actor
biographies.

## Evidence rules

Every published event cast relationship carries its evidence kind and resolves
to exactly one canonical Uma Musume voice-actor/character pair. Festival
artists, presenters, staff, and other people remain in source snapshots rather
than the event cast. A non-Uma singer on a collaboration song is retained only
on that exact setlist row. The order of preference is:
official announcement, official YouTube metadata, curated official-source
confirmation, then Eventernote. External sources may corroborate the same fact,
but the builder publishes one canonical value for each event field and one
canonical relationship for each entity. A cast is never guessed from an
unstructured title or a casual name mention.

PakaTube character programs are limited to full official episodes with a clear
program format, including gameplay, board games, drawing/chat streams,
watch-alongs, official on-location editions, and named talk/radio series.
Commercials, music videos, Shorts, trailers, anime clips, and one-off
promotional assets are excluded. A structured official character credit is
resolved through the single current character-to-voice-actor mapping; ordinary
mentions in a title or description never create an appearance. Historical
former performers remain separate profile facts and do not replace the current
mapping.

Official special-program discovery also reads portal announcements for
PakaSpace watch-alongs and externally produced TV appearances. Multi-day
programs keep per-session dates and casts. When the same appearance already has
a hand-curated setlist record, `overrides.json` aliases the announcement to that
record so the official source is added without duplicating or replacing the
setlist.

`setlists.csv` supplies song and performer credits for uniquely
matched sessions. `data/sources/events/live-data.json` and `data/sources/events/live-cat-data.json` supply curated
tables, roles and annotations. Unmatched or ambiguous sessions are recorded in
`sheet_apply_report.json`. The builder never infers a song from cast or media.
