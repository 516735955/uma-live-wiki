# Roadmap — Uma Musume Live Wiki

> This roadmap is maintained in English. It preserves the project’s scope, current work, future capability map, boundaries, source responsibilities, and research references below. Shipped behavior is documented by the relevant module guides; roadmap items are not automatically commitments.

Updated 2026-12-13. This file keeps remaining deliverables and optional directions; shipped usage and maintenance are documented by each module.

## Current work

### Racing and horse relationship archive

- Complete missing full results, earned prize money, and odds. Distinguish source-not-published, not-applicable, not-collected, parser omission, and source conflict.
- Verify runner identities, missing parents, and Fair Breeze’s birth-date conflict while retaining manual corrections and legacy URLs.
- Verify honor systems and qualifying races, historical course parameters, and the date, ownership, and source of people and farm images.

### Torenā listening challenge

- Complete original victory-outfit art and models by character and outfit ID; verify card, sharing, ranking, and outfit coverage.
- Complete full-song and Live tracks and correct timing for tempo changes and pickup songs.
- Finish incremental file ingestion from both sources, character links, and new-question-bank publishing before enabling scheduled updates.
- Next, link unlocked achievements to card appearances.

### Chinese content consistency

- Complete Chinese for prototype horses and new #14 material through the #14 workflow.
- Fill event summaries, voice-actor birthplace/agency and other explanatory fields. Review natural full paragraphs, names, dates, amounts, and units rather than dictionary hits alone.
- Reuse shared terminology, fixed-field dictionaries, and the pretranslation cache. Store source text, Chinese translation, and human edits separately; automatic updates preserve human values and recheck translations after source changes.
- Pages read prepared Chinese directly; waiting for a translation API during detail navigation is not completion. Body, title, and image remain attached to one record, and a request from a previous page must not overwrite the new page.
- Preserve official song/album names, original credits, and Japanese lyrics. Show a verified Chinese name or translation alongside them; do not label the original as untranslated content.

### Future entertainment features: direction confirmed, gameplay pending

- Find relationships between two Uma Musume using shared songs, events, works, real races, and prototype-horse kinship, with context and sources for each relationship.
- Build a horse-guessing game by reusing character, prototype-horse, results, and honor data.
- Keep same-race queries, head-to-head matrices, and extra relationship paths in entertainment/exploration; #14 supplies only base facts and page links.

## Future capability map

The following preserves the capability ceiling of the original map for future topic selection; it does not mean all items are active. Completed base profiles, catalogs, player queues, pedigree viewing, anime works/episodes/participation, and shared display are not listed again. Before starting an item, verify the current implementation and build only what remains.

### 1. Shared site capabilities

- Add missing venues, products, organizations, social links, and image identities to stable entities without regenerating existing character, person, horse, song, release, or event IDs.
- Extend local search across catalogs for Chinese, Japanese, English, former translations, nicknames, and romanization, showing the matched entity and location.
- Improve source, date, external-link, and reverse-relationship components for new topics while reusing routes and return context.
- Add share previews for people, works, events, products, and places; reuse existing deep links and keep #14 free of share buttons.
- When useful, provide public corrections/additions, RSS, calendar subscriptions, exportable personal data, or read-only queries.
- Add language and region dimensions where release data supports them; full-site multilingual support is not a prerequisite for current Chinese content work.

### 2. Characters and the franchise world

- Add official manga, game, stage, and important supporting characters not yet in the catalog, using the same identity and translation system.
- Turn static roommate data into sourced dorm relationships and organize teams, classes, student council, family terms, friends, and rivals.
- Build character networks, dorm/team browsing, thematic groups, comparisons, and relationship paths with explicit work/version context.
- Add manga, game, stage, and merchandise histories without rebuilding existing anime, song, or event participation.
- Build timelines for character announcement, implementation, appearances, birthday art, outfits, and merchandise.
- Build outfit archives linking art, game versions, work frames, live costumes, and products.

### 3. Voice actors and franchise participants

- Fill missing public person fields, reliable photos, agency history, official accounts, and interview links without rebuilding existing voice-actor pages.
- Add related broadcasts, public interviews, and photos to existing song, anime, and event participation without expanding into unrelated entertainment filmographies.
- Show partner and tour relationships from actual co-singing, appearances, and programs; never infer private relationships from sharing a stage.
- Support birthday, confirmed appearance, and release following; keep personal following local to the browser initially.
- If agency or label pages are separately proposed, establish their value first; an anime institution appearing in staff credits does not automatically create an atomic page.

### 4. Horses and pedigrees

- Remaining horse base data, results, prizes, honors, people, farms, and race pages belong to the racing archive above; automatic backfill reuses existing APIs and does not create another horse database.
- Later additions may cover public retirement life, memorial facilities, graves, reliable current reports, and commemorative reporting, with location and status time-scoped.
- Professional sire records, complete progeny results, and male-line continuation are separate potential topics; #14 does not collect all descendants or create non-prototype horse pages from them.
- Reuse existing three-generation ancestors, siblings, two-generation descendants, breeding records, source cards, and character links; new relationship tools belong to entertainment.

### 5. Races, meetings, and tracks

- Base races, sessions, complete results, tracks, honors, and official replays belong to #14.
- Later work may add sourced records, sectional data, historical trends, and comparisons; completeness and statistical scope must be explicit.
- Same-race, common-opponent, head-to-head, and winning-streak exploration belongs to entertainment/statistics, not this base-page batch.
- Combine race calendars, historical-today entries, prototype-horse anniversaries, and unified date events.
- Track transport, public visits, and place maps may connect to travel features; current maps must not replace historical courses.

### 6. Jockeys, trainers, farms, and clubs

- #14 defines current person, farm, and club pages and their scope; only represented prototype horses enter an object’s related Uma Musume list.
- Later additions may cover reliable public careers, portraits, historical roles, and franchise-related public appearances; jockey records remain focused on related prototype horses.
- Update farm public status, historical placement, and visiting programs from official sources; do not expand a complete farm-horse catalog.
- Verify succession, brands, operating entities, and real-organization history individually; do not treat fictional families as real clubs.
- Owners remain prototype-horse fields only; stables/training bases are horse fields only; do not aggregate prizes for people or organizations.

### 7. Manga, game stories, and stage works

- Extend the existing anime model separately for manga, volumes, chapters, stages, and actual sessions; do not rebuild the anime catalog.
- Record reliable titles, dates, summaries, appearances, voice actors/actors, creators, music, and official reading or purchase channels.
- Build fact indexes linking works and chapters to existing characters, music, events, and real races; do not invent relationships when evidence is insufficient.
- Provide release/serialization timelines and a lightweight reading path; #14 supplies current anime-episode race links.
- Do not restore anime-history timelines, shot-by-shot research, adaptation commentary, or spoiler modules as roadmap items.

### 8. Music, versions, and creators

- Complete unstructured digital releases, video discs, and well-supported special live arrangements without duplicating existing song, recording, album, or creator identities.
- Add reliably credited musicians, backing vocals, recording, bands, and choreography without inventing roles the franchise does not use.
- Extend music-use records to games, promotional videos, and other official works while reusing existing anime and event music relationships.
- Complete first/latest live appearances, cast changes, official MV/Live/karaoke records, and platform region/availability status.
- **Remaining lyrics experience**: reuse lyric text, version selection, translation switching, and timing data; add playback highlighting, current-line positioning, and click-to-seek. Design a standalone reading entry only if needed; it is not part of the completed #11 anime batch.
- A future full player page may add recording context; do not rebuild the bottom player, persistent queue, play action, or add-to-queue action.
- Extend the existing creator graph with explainable character, voice-actor, work, and performance paths instead of creating a second collaboration graph.

### 9. Live events, onsite activities, and official programs

- Fill missing sessions, reliable casts, official program episodes, hosts, and related media in the existing event/session catalog; do not create a parallel event index.
- Connect new event sources to source discovery, later-announced backfill, setlist worksheets, and failure recovery while preserving tuned setlists.
- Add announcement, ticket application/result, payment, merchandise, opening, replay, and disc-release milestones; milestone changes must not create duplicate events.
- Add program themes, chapters, public information, MCs, special segments, outfits, and onsite personnel when sourced.
- Add publisher, duration, live/replay/clip, region, and availability fields, connecting Niconico, ABEMA, and streaming-ticket records.
- Build tour routes, city distribution, setlist/cast changes, and event retrospectives; event pages remain centered on cast and setlist.

### 10. Venues, places, and travel

- Build venue pages with canonical and former names, address, coordinates, layout-specific capacity, seating, official site, and transport.
- Link actual events, programs, footage, and photos; seating views may link external sources such as SeatView.
- Build maps and regional filters for venues, public farms/memorials, collaboration locations, and filming sites.
- Support navigation among the same venue, city, nearby places, and adjacent tour stops; calculate distance only from reliable coordinates.
- Combine venue, schedule, ticket, merchandise, and program data into a travel view using current official opening conditions.

### 11. Social updates, reporting, and event memories

- Organize public accounts and original links for the franchise, works, voice actors, vendors, and related media.
- Link announcements, appearance comments, backstage photos, interviews, and photo reports while retaining publication time and event context.
- Build official social records and timelines for birthdays, anniversaries, race commemorations, and product releases.
- Link event retrospectives to announcements, performances, photos, reports, and later releases; include only public franchise-related material.

### 12. Products, publications, and collaborations

- Build archives for figures, plush, acrylic goods, badges, clothing, household goods, food, stationery, digital goods, and publications.
- Distinguish series, character/specification variants, sets, blind boxes, first/reissue/region editions; reuse existing release identities for CDs/discs.
- Record vendor, brand, channel, product number, list price, reservation/release time, and sales status.
- Organize CyStore, work shops, vendors, venue sales, pop-ups, and official overseas channels, retaining ended-sales history.
- Link shop/purchase bonuses, venue exclusives, Ichiban Kuji, capsule goods, prizes, collaboration food, and regional collaborations.
- Provide character product timelines, complete series, new/reissue calendars, and personal owned, reserved, wanted, missing, and arrived states.

### 13. Galleries, outfits, and visual archives

- Organize official art, concepts, uniforms, victory outfits, casual clothes, and game outfits with version and publication date.
- Extend to manga color pages, game cards, event photography, birthday/anniversary art, race celebrations, and product/collaboration visuals.
- Attribute each image to its work, episode, event, product, or social record, then aggregate by character without context-free duplicate albums.
- Build visual/outfit histories and annual/work galleries while reusing the current viewer, anime covers/episode art, and source mechanism.
- Build fan-art, photography, and memory displays only after confirming submission scope; retain author, original link, and withdrawal entry.

### 14. Game data and tools

- Bridge training versions, support cards, outfits, rarity, implementation dates, and related characters/stories.
- Organize main story, training, story events, character stories, and support-card stories; link game races to real races only with evidence.
- Later provide queries for skills, aptitudes, growth rates, unique performances, training-event choices/rewards, and version changes.
- Organize gacha, reruns, shops, exchanges, rewards, and event timelines, distinguishing Japanese, global, and other regional versions.
- Provide character/card collection, song unlock, story reading, and team planning only after defining sources and update rules.

### 15. News, calendars, and proactive reminders

- Extend the existing news service with official work, music, vendor, agency, and venue sources and entity links.
- Unify birthdays, anniversaries, programs, events, work/music/product releases, and reservations into date events for “today”, “upcoming”, and calendar views.
- Preserve time zones for exact times; do not invent midnight for date-only data; pending records must not produce precise reminders.
- Initial in-site following and reminders belong to [#15](#15-account-login-and-personal-features). Later extend product categories, regions, personal schedules, import/export, and iCalendar/RSS.
- Optional external reminders and weekly new/revised-data digests must reuse event identity and never notify twice for one announcement.

### 16. Search, graphs, statistics, and topics

- Search works, episodes, characters, people, songs, places, and products globally, showing hit location and reusing canonical names and aliases.
- Queries for shared songs/appearances/works/races, real pedigrees, and relationship paths belong to later exploration/entertainment features.
- Build performance changes, participation coverage, race trends, collaboration, and annual reviews with explicit statistical scope; do not restore the cancelled unhelpful appearance-count ranking page.
- Explore data public at a selected date through a time machine, map exploration, random discovery, and lightweight relationship recommendations.
- Provide precise anchors for event sessions, recordings, setlist rows, media, roles/people, and pedigree nodes; preserve context after entity renaming or resorting.
- Fact-based Triple Crown, classic generations, lineage, creator collaboration, and tour topics may cite canonical data; work interpretation and spoilers are not default additions.

### 17. Personal and community features

- Bookmarks, event/anime progress, and correction tracking belong to [#15](#15-account-login-and-personal-features), reusing #14 correction context.
- Later extend local recent history, product owned/reserved/wanted states, and reading progress for other works while retaining personal import and selective sharing.
- Photo submissions, contributor records, discussion, and submission displays remain potential directions requiring separate scope; automatic updates must not depend on a new review desk.

### 18. Data maintenance and long-term operation

- Reuse existing source refresh, missing-field backfill, request recovery, and incremental publishing for new topics.
- Define field responsibility, source identity, applicable period, and manual-value precedence for every new source; fill only uniquely matched blanks and correct automatic facts only from confirmed sources.
- Continuously check identities, relationships, image ownership, missing citations, and conflicts; add checks for real failures without frozen contracts or extra gates.
- Record observations for unavailable video, ended sales, public visits, and account changes separately; unknown never means unchanged or invalid.
- Retain original URL, local path, linked entity, and update time; image repair and regeneration use the same chain.
- Provide a public update page only when genuinely needed; internal maintenance keeps existing scripts and simple tools and does not require manual approval for every automatic sync.

## Long-term boundaries

- Build around the Uma Musume franchise and directly related music, performances, works, real racing, and products. A future capability becomes an implementation batch only after the user selects it.
- Preserve stable identities, source facts, sources, human Chinese, Google Doc-verified material, and tuned setlists; do not overwrite existing work in bulk for a unified model.
- Represent characters, real horses, performance/production participation, and fictional settings separately; real-horse kinship is not a character family relationship.
- Never build an owner catalog or atomic owner pages. Stables and training bases are horse fields only. Clubs mean real clubs/groups; prize money belongs to horses and races.
- Non-prototype runners receive only a base card and necessary relationships; full results must not automatically create standalone pages. Farm, club, jockey, and trainer lists focus on represented prototype horses.
- Do not restore anime timelines, standalone animation-company pages/institution filters, shot-by-shot research, work interpretation, or spoiler modules. Current anime links connect only explicit races and episodes.
- Do not provide betting, prediction, odds recommendations, or gambling referrals; odds in historical results are data fields.
- People records contain public franchise-relevant data only, not private life or rumors; farm visits follow official rules and verification dates.
- Products do not provide second-hand valuation or trading; game tools must not automate gameplay or undermine fair play.
- Content pages continue reusing site navigation, Hero, sections, filters, person tags, colors, images, and player components. The zero-build Vue/Node/Python and cross-platform maintenance baseline remains.
- Verification remains proportional to actual project risk; do not add compliance programs, source migrations, credential governance, or enterprise release engineering for hypothetical scenarios.

## Source responsibilities and research references

The following preserves the original map’s research entry points and source responsibilities; it does not claim that every external page is currently rechecked. Verify the exact page and fact at implementation time.

- **Characters and official content**: official Uma Musume character, Contents, and work sites determine public facts and formal identities; use the relevant publisher/producer for manga, stage, and regional versions. [Characters](https://umamusume.jp/character), [Contents](https://umamusume.jp/contents/)
- **Work participation and viewing**: work sites, per-episode original credits, and official platform data determine titles, dates, Cast/Staff, and viewing links; maintain official resources and relationship evidence separately. [RTTT](https://umamusume.jp/contents/anime/roadtothetop/)
- **Music and releases**: official release pages such as Lantis determine tracks and credits; J-WID resolves ambiguity, and MusicBrainz supplies open identifiers without overriding confirmed data. [Lantis](https://www.lantis.jp/release-item/LACA-9814.html), [J-WID](https://www2.jasrac.or.jp/eJwid/main?trxID=F00100), [MusicBrainz](https://musicbrainz.org/doc/MusicBrainz_API)
- **Races and horses**: JRA/NAR determine results; JBIS, registration data, and other reliable sources supplement pedigree, breeder, and historical identity. Wikidata is a cross-catalog clue. #14 uses free public sources and does not depend on paid Windows-only databases. [JRA](https://www.jra.go.jp/), [NAR](https://www.keiba.go.jp/), [JBIS](https://www.jbis.or.jp/), [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access/en)
- **Farms and visits**: visitor guides, farm sites, and official project notices determine public location, programs, and current access conditions. [Racehorse hometown guide](https://uma-furusato.com/)
- **Events and programs**: organizers determine names, schedules, and venues; official franchise material proves appearances; ticket sources determine sales conditions only. Public channels provide program identity and media metadata. Tuned setlists retain their established source priority. [YouTube data](https://developers.google.com/youtube/v3/docs/playlistItems)
- **People**: the person, agency, and label determine public fields and accounts; do not fill unpublished years. [Haikyo example](https://haikyo.co.jp/profile/profile.php?ActorID=12722), [Machico profile](https://columbia.jp/artist-info/machico/prof.html)
- **Products and channels**: official releases prove collaborations and launches; vendors determine SKU, specification, and reissue; sales pages determine channel status. Keep catalog facts separate from temporary sales status. [Official goods](https://umamusume.jp/goods/), [RTTT goods](https://umamusume.jp/contents/anime/roadtothetop/goods)
- **Social and maps**: public accounts, original posts, and official facility data establish identity and time; OpenStreetMap may supplement coordinates. Retain photo and post context. [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API), [X query documentation](https://docs.x.com/x-api/posts/search/introduction)
- **Community and Chinese clues**: Umamusu Wiki, Fandom, Moegirl, and GameTora help find gaps, Chinese search terms, and relationships; they do not directly overwrite canonical entities. [Umamusu Wiki](https://umamusu.wiki/), [Fandom](https://umamusume.fandom.com/wiki/Umamusume_Wiki)
- **Experience references**: LL-Fans, Bandori.Fans, and Bandori Party inform dates, indexes, outfits, and cross-links; genchi.collector informs event/session/timeline handling, and SeatView provides an external venue-view entry. Borrow only what is needed; do not copy platform or approval workflows. [LL-Fans](https://www.ll-fans.jp/data), [Bandori.Fans](https://bandori.fans/zh-Hans/database), [Bandori Party](https://bandori.party/costumes/), [genchi.collector](https://github.com/StarSailAI/genchi.collector), [SeatView](https://seat.genchi.top/zh/)

After normalization, existing generators provide the catalogs and details required by pages. Generated data is not a second editing entry; multiple sources verify one fact and must not produce conflicting answers in the frontend.
