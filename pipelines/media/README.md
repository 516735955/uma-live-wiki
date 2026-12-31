# Media pipelines

Reusable image processing helpers and asset synchronization scripts.

## Lossless WebP standard (`lossless_webp.py`)

All new image ingestion pipelines should call `pipelines.media.lossless_webp.encode_lossless`:

- **PNG / BMP / TIFF**: Encoded to lossless WebP (`cwebp -lossless -z 9` when available at `method >= 5`, otherwise Pillow `lossless=True, exact=True`). Stored as `.webp` **only** when strictly smaller than the original bytes; otherwise the original file is kept.
- **JPEG**: Bitstream kept untouched as `.jpg` (re-encoding JPEG to lossless WebP typically inflates size by 2x–5x).
- **WebP / Animated (GIF, APNG, animated WebP)**: Kept untouched so no frames or bytes are wasted.
- **Atomic writes**: All files are written to a sibling temp file and replaced atomically after decode verification.

## Character gallery asset sync (`sync_character_assets.py`)

The production runner reads full illustrations from the official character directory
with `sync_official_visuals.py`. A roster change queues this step separately from
the community catalogs. The daily pass also picks up new costumes for existing
characters. The collector keeps the original PNG bytes and transparency, skips
unchanged files and publishes the manifest atomically. Uniforms, racing outfits,
stage outfits, character designs and portraits use the official visual categories.
The gallery serves smaller previews separately. The guessing game keeps its own
approved roster and crops. Detail pages reserve the side portrait for staff.

The daily character-assets step uses `--refresh-releases` even when no new image files need downloading.
The [trainee catalog](https://api.dotgg.gg/cgfw/getgacha?game=umamusume&type=trainees) joins on character and normalized costume name.
The [support catalog](https://api.dotgg.gg/cgfw/getgacha?game=umamusume&type=supports) joins on card number.
Missing releases retain the last known date. The server includes an initial catalog for existing installations.

Gallery labels use original Japanese outfit names and Chinese image titles.
Support titles are indexed by the card number from the [card catalog](https://wiki.biligame.com/umamusume/支援卡/json) and [Simplified Chinese edition](https://wiki.biligame.com/umamusume/简中协助卡一览).
New support cards without a translated title display the character and card type until the translation is added.
The [story event calendar](https://wikiwiki.jp/vip_umamusu/ストーリーイベント) supplies launch dates for event stills.
Episode art uses the anime catalog. Original social post IDs encode the publication time in the
[Snowflake format](https://github.com/twitter-archive/snowflake/blob/snowflake-2010/src/main/scala/com/twitter/service/snowflake/IdWorker.scala).
Only verified year, month or day precision is displayed. Missing dates sort last.
File timestamps, wiki uploads and local sync times never determine release order.

Syncs filtered, deduplicated official character assets to `/var/www/umamusume/shared/character_assets/` (outside Git, configurable via `UMA_CHARACTER_ASSETS_DIR` or `--output-root`):

```text
/var/www/umamusume/shared/character_assets/
├── manifest.json                 # Full index: source, category, char_ids, sha256, dims, bytes, strategy
├── state/
│   ├── umamusu_cargo.json        # Primary source last check / recentchanges cursor
│   └── uma_0xcjy_version.json    # Secondary source _version.json & completion marker
├── chars/<character-id>/<cat>/   # Single-character assets (lowercase ASCII + hyphens)
└── shared/<cat>/                 # Multi-character assets stored once, indexed to all char_ids
```

The manifest keeps each source URL, MIME type, source byte count and source
timestamp. Character names must resolve to an exact canonical `CHAR_INDEX` ID.
Unknown names are reported in the sync report and are never turned into a new
slug. Downloads are limited to 32 MiB per file. The daily runner records its
result in `data/auto_update/character-assets.json`.

### Inclusion and deduplication rules

1. **Primary source (`umamusu.wiki` Cargo `Gallery_Image`)**:
   - Kept categories: `support`, `story`, `valentines`, `1koma`, `socials`, `anime`, `stamp`, `stand`, `chibi`.
   - Excluded types: `merch`, `miscellaneous`, `other`.
   - Excluded duplicate shared outfits in `gameasset`: `Gym Clothes`, `Starting Future`, `Glorious Azure [A/B]`, `New Stars Rose [A/B]`, `Snowy Integrity [A/B]`, `Road of Radiance [A/B]`, `Gate of Infinity [A/B]`, `Trailblazer Bash!`, `Hope's Herald`.
2. **Secondary source (`uma.0xcjy.top` `/api/images`)**:
   - **Skipped**: `Turnaround`, `Mini Turnaround`, `头像` (`push_icon`).
   - **Kept**: Only `立绘` (`stand`) and `Q版` (`chibi`) whose `chara_stand_*` / `petit_chr_*` asset stem is absent from `umamusu.wiki`.
3. **Deduplication**:
   - Multi-character images are stored once under `shared/<cat>/` and listed against every character ID in `manifest.json`.
   - Cross-source duplicates are skipped using normalized game-asset stems.

### Commands

```bash
# Preview pending assets without downloading
python3 pipelines/media/sync_character_assets.py --dry-run

# Incremental sync (default; skips unchanged SHA1/timestamp or unchanged _version.json)
python3 pipelines/media/sync_character_assets.py --incremental --workers 1 --webp-method 4 --refresh-releases

# Initial bulk backfill (recommended on a workstation before rsyncing to server)
python3 pipelines/media/sync_character_assets.py --full --workers 4 --webp-method 6 --output-root /path/to/stage
```

### Scheduled incremental updates

Registered as the `character-assets` step inside `pipelines/synchronization/sync_knowledge.py` (runs daily in production via `umamusume-knowledge.service` with `--source both --incremental --workers 1 --webp-method 4 --refresh-releases`, protected by `.sync.lock`). A failed source retains its last good data. The other source still updates. A weekly complete listing also checks for files added without a version bump. Summer and winter uniforms are included. Gallery sync runs on the production host and is skipped during automated GitHub refreshes.
