# Incremental character and voice-actor data collection workflow

> English is the authoritative working language for this document. It defines the same incremental, evidence-first workflow: preserve committed data and reviewed translations, collect official character ordering and assets, retain source URLs and dates, keep uncertain pedigree or identity facts explicitly unresolved, and publish generated indexes only after stable-ID, relationship, image, and cold-start checks pass. The detailed stage requirements below remain the operational checklist.

> General rule: existing records are the base; collect new records incrementally. Follow one rule for official ordering, classification, and asset selection, while preserving human-confirmed translations and facts.
> All runtime data lives in the repository's `data/` directory. Scripts resolve paths from their own location; frontend pages render these files dynamically, so changes take effect after refresh.

---

## Stage 0 | Detect New Characters (Entry Point)

The current automated entry is `sync_knowledge.py` → `sync_character_sources.py`. Every sync reorders by the order of character links in the official DOM, even when no new character exists; local characters absent from the official site retain their relative order. The page groups Uma Musume and academy-related characters; official classification controls grouping, while historical prototype-horse mappings remain independent. 吾妻 belongs to the academy-related group and also has a historical prototype.

Character-card `img` reads the official `list_thumb` (296×389), preserves transparency, and is also used for ordinary relationship icons. Circular avatar `av` reads the square bust portrait from `top_thumb`, reusing `make_avatar.py` to composite the character's primary-color circular background, shadow, and soft edge, outputting 200×200. Concert setlists, appearance records, and pedigree graphs use this background version. Never use a transparent bust directly as `av`. Full-body art and SNS images do not replace these two fields. `--only ID ... --refresh-assets` is for targeted repair and must not overwrite existing translations.

New pedigree display nodes and direct parents require Chinese, Japanese, and English names, sex, birth year, birth country, and source. When no established translation exists, record a site translation and its state; unpublished facts use a sourced unknown state. Incomplete automatically collected data is written to ignored `data/auto_update/pedigree_pending.json` for review and is not published as a complete pedigree. `auto_source` does not waive completeness checks. Prototype links must be accepted both on first direct open and when reached from another section; they must not depend on first visiting the prototype-horse list.

### Relationship Verification for New Characters

Both manual and automatic updates verify sibling, descendant, and breeding relationships, cross-matching the current site character index and prototype mappings; never rely on memory to decide whether a horse has been adapted as a character. Real-racehorse relationships and Uma Musume relationships are recorded separately. “No matching character,” “not verified,” and “source confirms no record” are distinct states. Parents and ancestors reuse canonical nodes; siblings and descendants are generated from complete parent-child relationships; uncertain historical pedigrees remain unknown.

For a new mare, read the direct foal branch for that horse from JBIS; never mistake the branch of its mother or sister for the subject. Save foaling year, result, sire, foal, and sources, then match characters to generate bidirectional breeding relationships. Preserve original records for a sire not yet adapted as a character; rematch saved records when that character is later added. The year here is the foaling year, not the mating year. An unsourced empty array is not verification complete, and an automatic-source marker does not waive breeding-data review; incomplete material remains pending. 吾妻's historical breeding facts are known but specific subjects are not yet verified, and are explicitly recorded as `unresolved`.

Final acceptance checks list ordering and classification, transparent art and primary-color circular avatars, trilingual and source fields, both ends of family/breeding relationships, cold start, and in-site navigation; retain existing characters, notes, and annotations.

| Item | Description |
|---|---|
| Data source | `https://umamusume.jp/character/` (parse `/character/{id}` links in page order) |
| Comparison baseline | Existing `id` list in `data/sources/characters/character-index-data.js` |
| Output | Official character `id` list not yet present in `data/sources/characters/character-index-data.js` |

The script then reads the title of each official character page for the Japanese name and uses it to locate the corresponding block on the Moegirlpedia appearances page; Chinese name, CV, and detail fields all follow that Moegirlpedia block.

Character intake is data-ready only when the Moegirlpedia appearances page provides the corresponding entry and Chinese name. Stage 0 uses `pipelines/maintenance/check_new_characters.py` to detect official additions and combines the appearances-page parse with them to produce the work queue.

## Stage 1 | Intake a New Character (Official Assets)

| Step | Target | Description |
|---|---|---|
| 1.1 | `media/characters/official/{id}.png` | **Card image**: extract `{cid}_01.png` from the official character page, scale to the existing card height, and save it |
| 1.2 | `media/characters/avatars/{id}.png` | Composite the official `top_thumb` bust with the character's primary-color circular background (200×200) |
| 1.3 | `data/sources/characters/character-index-data.js` | Append: `id / zh / ja / en / cv_zh / cv / img / page(Moegirlpedia link) / main / sub` |

- **Order must match the official site**: after appending, reorder the entire `CHAR_INDEX` by the appearance order of official-page IDs.
- **Chinese name/CV**: extract from the Moegirlpedia appearances page (for example, エフフォーリア=乐透心 and ファレノプシス=蝴蝶兰); Moegirlpedia may list a CV even when the official site has not announced one (for example, 浅见春那).
- **main/sub colors**: read canonical primary and secondary colors from the official character page; preserve confirmed character pairs and do not regenerate the white secondary color.

## Stage 1.5 | Moegirlpedia Illustration (Character Detail)

| Target | Description |
|---|---|
| `media/characters/illustrations/{id}.png` | Original character illustration from the Moegirlpedia appearances page (`UPDCH_XX_00.png`; remove `!/fw/300` and similar scaling parameters to obtain the original), compress to 600px wide, and **preserve transparency** |
| `media/characters/avatars/{id}.png` | Avatar with the character primary-color circular background; composite from `top_thumb`. For custom cropping, run `pipelines/media/make_avatar.py` and retain the same circular-background rules |

### Optional Avatar Generation Specification (`make_avatar.py`)

```
python3 pipelines/media/make_avatar.py <cid> <transparent-illustration-path> [window-side-override]
```

1. Automatic positioning: top of head (first non-empty row), face width (largest span within the top 12%), and shoulder line (where span exceeds 1.9× face width).
2. Square-window side = max(face width/0.55, shoulder distance×1.15), with per-character overrides (for example, 真诚=440).
3. Display the window at 1.2×, aligning the head center (35% from head top to shoulder line) with the canvas center.
4. Primary-color circular background d=195 (with margin) + **lower-right shadow** (Gaussian blur) + circular soft-edge mask.
5. Supersample at 800×800 → downscale to 200 with LANCZOS.

Use a manual square-window override for wide, spread hair illustrations (such as 真诚), and inspect avatar composition after generation.

Store downloaded transparent illustration originals in `media/characters/illustrations/`. Generate avatars from a temporary copy and write products to `media/characters/avatars/`, preserving the detail-page illustration size of 600×1056 and its alpha channel.

## Stage 2 | Character Detail Page (Moegirlpedia)

| Item | Description |
|---|---|
| Source | The character's `umamusume-intro` block on the Moegirlpedia appearances page |
| Parse | `umamusume-intro` structure: name / CV / birthday·height·weight·three sizes / profile |
| Output | Append to `data/sources/characters/character-detail-data.js`: `'id': {"html":..., "zh":..., "ja":..., "en":..., "cv_zh":..., "color":...}` |

## Stage 3 | Pedigree Data (Fact Maintenance + Automatic Derivation)

| Step | Source | Output |
|---|---|---|
| 3.1 Parent facts and character mapping | **JBIS-Search** and specific racehorse pedigree pages on **netkeiba**; confirmed character-prototype mappings | `data/sources/horses/pedigree-source.json` |
| 3.2 Generate browser data | Source data above + `data/sources/characters/character-index-data.js` | `python3 pipelines/builders/build_pedigree.py` → `data/generated/pedigree-data.js` (`PED_REL`) |
| 3.3 Validate data | Cross-check source data, character index, and generated output | `python3 pipelines/maintenance/check_pedigree.py` |

During maintenance, manually edit only explicit facts in `data/sources/horses/pedigree-source.json`; never edit derived relationships directly:

- Traverse ancestors completely for three generations; retain real horses without character pages as nodes.
- Derive siblings only when they share a sire or dam and already have a character page.
- Derive descendants only within two generations when they have character pages, retaining every non-character intermediate generation in the path.
- Derive shared breeding ancestors along descendant paths and record relationship objects and linked paths. Maintain breeding year, result, and sources for a character mare/stallion association in the node's `breeding_partners`; `foal` means foals exist and `no_foal` means no foal.

Cross-site horse-name matching is confirmed jointly by race records, birth information, and the direct-parent combination. Current source data contains 1,223 verified direct-parent records: 22 marked `jbis` and 1,201 marked `netkeiba`. All 160 racehorse-character mappings use `kind: "horse"`; when character and prototype names differ, express that through the node name and the trilingual `real_name_zh`, `real_name`, and `real_name_en` fields.

`data/generated/pedigree-data.js` provides three generations of ancestors, character descendants within two generations, character siblings, related parents, and breeding records. Breeding histories for 43 character mares have been verified; the current output contains 70 character-horse pairs and 88 year-by-year records, including 22 no-foal records. All 160 real-racehorse character pages embed the interactive pedigree component; the character detail page is the sole user entry point, and the browser generates the graph dynamically from `PED_REL`.

## Stage 4 | New Voice Actors (Driven by New Character CVs)

**Incremental queue** = `cv_zh` values present in `CHAR_INDEX` but absent from `data/sources/characters/va-photos-data.js`.

Portrait-fetch priority:

| Priority | Source | Retrieve |
|---|---|---|
| ① | Moegirlpedia (`pageimages` thumbnail) | Portrait + infobox birthday |
| ② | Agency website `og:image` | Official publicity portrait |
| ③ | Twitter avatar (unavatar/wsrv proxy) or manual | Avatar |

Processing rules:

- Normalize to **300px-wide JPEG q75** → `media/voice-actors/portraits/va_{voice-actor-name}.jpg`.
- Append to `data/sources/characters/va-photos-data.js`: `{cv_zh: {img, page, title, birth}}`.
- **Cards**: generated dynamically by frontend `vaList()` / `renderVoiceList()`; no HTML edit is needed.
- **Assigned-character relationship**: the current character and current voice actor are a one-to-one mapping, with detail links to `/database/characters/{id}`; former voice actors remain historical data and do not enter the current assignment mapping.
- Special case: for a character whose voice actor changed, set `cv_former` (Simplified Chinese) / `cv_former_ja` (Japanese) in data.

Stable voice-actor IDs, canonical names, and aliases are maintained together in `data/sources/events/voice-actor-identities.json`. `update_events.py` generates event, song, and voice-actor records from this registry and the character index; it never uses the previous generated output to determine identity. When a new voice actor is found, the generator first assigns a stable `va-auto-*` ID; after the Chinese name and aliases are confirmed, register that identity in the file.

## Stage 5 | Scheduled Jobs and Deployment

| Task | Method |
|---|---|
| Unified catalog refresh | The production timer runs `python3 pipelines/synchronization/sync_knowledge.py --scheduled` every minute. It processes due sources, consumes updates from `data-sync` and publishes the affected catalogs together. |
| Official program catalog | Part of the automatic chain; can also be run manually with `python3 pipelines/builders/update_events.py --refresh-programs` |
| Character/voice-actor pipeline | The automatic chain detects and fetches; after a new character is found, manually verify translation, identity registration, pedigree, and other items according to this workflow |
| Lantis news | Decoupled from the archive and using the same mechanism as official news: on-demand background backfill with a 30-minute TTL, merging results into the `sources/news/news-snapshot.json` snapshot |
| Deploy to server | Use [the production updater](../../deploy/README.md) after Code checks pass. It validates the candidate before switching traffic and lets the previous instance finish active games. |

---
