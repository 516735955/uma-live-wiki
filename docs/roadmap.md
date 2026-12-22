# Roadmap — Uma Musume Live Wiki

Reviewed 2026-12-22 against [the production release](https://github.com/516735955/uma-live-wiki/commit/762f38622bf88950c66bad6e8a1eff77e8f436bc). For scope, missing data and operations, see the [product guide](product.md), [content states](content-states.md) and [deployment guide](../deploy/README.md).

## Open work

### Racing and horse records

- Fill gaps in full results, actual earnings and historical odds. Separate unpublished and inapplicable values from missing imports, parsing errors and conflicting sources.
- Resolve ambiguous runner identities and missing parents. Check the conflicting reports of Fair Breeze’s birth date against the original registration. Preserve reviewed corrections and old links.
- Check remaining honor criteria, qualifying races and course layouts for the year in question. Verify the date, source and attribution of portraits and farm photographs.

### Chinese coverage

- Complete Chinese translations of the remaining horse biographies and review new racing records. Prioritize paragraphs used on public detail pages, including dates, names, amounts and units.
- Fill missing Chinese event summaries and descriptions of voice actors’ birthplaces and agencies from public sources. Keep original titles, credits and lyrics alongside any verified Chinese text.
- Review translations whose source text changed. Preserve human edits and flag the affected passages.

### Listening challenge and music

- Fill gaps in full tracks, concert recordings and character credits. Check pickups and tempo changes against the exact recording used for each question.
- On the song page, highlight the current line and let readers jump to it. Pause automatic scrolling when they scroll away. Enable seeking only for lines timed to the active recording.

### Collection and publication

- Enable the existing server retry for late GitHub runs once repository authorization is available. Verify one delayed run, one successful receipt and the return to normal scheduling without duplicate work.
- Measure the time from a new cast or setlist entry to its appearance on the event, venue, song and performer pages. Identify which records are waiting when a catalog build is deferred to protect a live match.

## Suggested next features

These proposals are ranked by the value they could add to existing pages. They have no scheduled release.

### 1. What changed between two shows?

Start with the [two 7th EVENT shows in Tokyo](https://umamusumelivewiki.top/zh-Hans/events/live-numbered-7th-event-2026-06-20) on June 20–21, 2026. Both have 26 setlist entries. Seven pairs match by title and nine match by song ID. One performance of *Special Record!* is labeled *Ever After Ver.* Preserve both labels.

Show which songs moved, which were unique to one show and who sang each one. For example, *VOLTAGE* moved from the opener to song 18. Link each difference to its original row.

Match songs by ID, then compare the credited version, live arrangement and performers for each occurrence. For the [Seoul dates](https://umamusumelivewiki.top/zh-Hans/events/live-numbered-7th-event-2027-03-13), compare the announced casts and leave any unpublished setlist out of the comparison. An absent list gives no evidence that a song was dropped.

### 2. What changed since I last checked?

Show the previous and current values when a followed session changes its time, venue or announced cast. Distinguish a new announcement from a correction to the archive. Link to the evidence and the exact session.

Start with one verified schedule change. It should update the existing calendar entry and produce one notice even if the reader follows both the event and a performer. Ignore retries, spelling changes and image refreshes.

### 3. Where did these two characters appear together?

Let a reader select two characters and see shared sessions, recordings and works. Label a shared performance only when the credits name both participants for that song. Open the relevant credit or setlist row directly.

Later add common races, opponents, head-to-head records and pedigree paths in a separate real-horse view. Show the source of each connection and the period covered.

### 4. Why did I miss that question?

After a round, pair a missed answer with one distinguishing clue and its source. A listening result can open the exact recording and credited singers. A historical clue can open the race result that supports it. Return to the same review position.

Offer a short, unranked practice set built from recurring mistakes. Keep answers out of active matches and keep each game's existing entry points.

## Other opportunities

### Search and navigation

- Expand the search across catalogs to episodes, venues and future products. Check Chinese, Japanese and English aliases, nicknames and romanizations. Show which name matched and where it occurs.
- Link directly to individual performances, media credits, recording versions and pedigree nodes. Keep the selection and return position after a rename or a change in sort order.
- Generate link previews for people, works, events, products and places that lack them. Keep racing pages free of share buttons.
- Add language and region fields where releases differ. Give new products, organizations, social accounts and artwork stable identities.

### Characters and voice actors

- Add missing manga, game, stage and supporting characters. Document dorms, teams, classes, student councils, rivalries and forms of address in the work where they apply.
- Build character timelines for announcements, game debuts, outfits, appearances and merchandise. Allow comparisons by work or version.
- Fill public profile and portrait gaps. Add sourced agency history, interviews, official accounts, broadcasts and event photographs. Require a distinct use case before adding agency or label pages.
- Identify recurring tour partners and duet partners from session and recording credits. Keep those relationships distinct from fictional relationships and private life.

### Real racing, people and places

- Add dated retirement reports, memorial sites, public visiting programs and farm access changes. Track succession, operating entities and historical names with sources.
- Expand public career histories and relevant appearances for jockeys, trainers and breeders. Keep a jockey's results tied to represented horses.
- Explore sectional times, historical trends, course changes and winning streaks with an explicit coverage period. Connect race dates, anniversaries and historical highlights to the calendar.
- Assess sire records, progeny results and male-line continuation as a separate research topic. Limit related character lists to represented horses.

### Manga, game stories and stage works

- Index series, volumes, chapters, productions and actual performances with verified release dates, summaries, credits, music and official access links.
- Link chapters and stage performances to characters, songs, events and real races where sources establish the connection. Add a reading order and serialization calendar.

### Music and recordings

- Fill gaps in digital releases, video discs, live arrangements and credits for musicians, backing vocals, bands, recording and choreography.
- Document music used in games and promotional videos. Check first and latest performances, lineup changes, official videos, karaoke and regional availability.
- Extend the creator graph to explain paths through recordings, characters, singers, works and performances. Consider a dedicated player or lyric reader if the additional context needs more space.

### Events, programs and travel

- Complete missing sessions, casts, hosts and episode media. Record chapters, segments, outfits and production staff when credited.
- Connect further official sources and ticketing platforms to the same session. Track application, lottery result, payment, merchandise, doors, replay expiry and disc release dates separately.
- Add publisher, duration, region, availability and format to streams and replays, including Niconico, ABEMA and ticketed platforms.
- Fill venue-specific gaps in seating plans, capacities by layout and dated access information. Link footage and photos to the venue configuration used for that show.
- Explore a tour by city or adjacent stop. Combine confirmed venue access, tickets, merchandise and schedules into a trip view. Show distances only for reliable coordinates.
- Extend regional maps to public farms, memorials, collaboration sites and filming locations. Use dated maps when discussing historical courses.

### Reporting, galleries and memories

- Connect official posts, appearance comments, backstage photos, interviews and reports to the relevant session and later releases. Preserve the original link and publication date.
- Build sourced birthday, anniversary and race commemorations. Assemble visual histories by outfit, work and year, including concept art, game cards, manga and collaborations.
- Attach every image to its original context and credit. Agree on submission, attribution and withdrawal rules before accepting fan art or photography.

### Products, publications and collaborations

- Cover figures, plush, acrylic goods, badges, clothing, household goods, food, stationery, digital goods and publications. Reuse release identities for CDs and discs.
- Distinguish variants, sets, blind boxes, regional editions and reissues. Record vendor, brand, product number, list price, sales window and availability.
- Link official stores, pop-ups, onsite sales, bonuses, exclusives, prize campaigns, capsule goods and regional collaborations. Keep past offers discoverable.
- Add product timelines, release calendars, series checklists and personal collection states from wanted to received.

### Game reference and planning tools

- Connect training versions, support cards, outfits, rarity, release dates and story credits. Link in-game races to historical ones only with evidence.
- Index skills, aptitude, growth, event choices, rewards, shops, exchanges, reruns and version changes by region. Define update sources before adding team planning, song unlock or collection tools.

### News, calendars and personal features

- Add work, music, agency, venue and vendor sources. Extend calendars to reservations, anniversaries, regional releases and availability windows. Schedule precise reminders only for confirmed times with known time zones.
- Explore opt-in weekly summaries and external reminders. Let readers restrict them by topic, region and change type.
- Let readers track attendance, episode and reading progress, and recent visits. Support importing personal schedules and saved items, with selective sharing. Keep personal activity private by default.
- Explore contributor credits and discussion only with an agreed scope for moderation and withdrawals.

### Research and maintenance

- Build source-backed topics around classic generations, Triple Crown winners, lineage, tours and creator collaborations. Include random discovery and explain why related records appear.
- Show coverage and denominators in annual reviews and trend comparisons. Leave out appearance-count rankings.
- Explore what was publicly known on a selected date. Distinguish the event date, source publication date and the date the archive learned about it.
- Prioritize high-impact gaps by the number of affected pages. A missing performer credit may affect a session, a song and two profiles. Show one actionable correction with the source and affected records.
- For new sources, identify which fields they can verify and for which period. Treat an unreachable source as unknown. Keep availability observations separate from the underlying record. Track original image URLs, entity links and verification dates when repairing broken media. Consider a public change history only if record-level notes prove insufficient.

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
- **Races and horses**: JRA/NAR determine results; JBIS, registration data, and other reliable sources supplement pedigree, breeder, and historical identity. Wikidata is a cross-catalog clue. The racing archive uses free public sources and does not depend on paid Windows-only databases. [JRA](https://www.jra.go.jp/), [NAR](https://www.keiba.go.jp/), [JBIS](https://www.jbis.or.jp/), [Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access/en)
- **Farms and visits**: visitor guides, farm sites, and official project notices determine public location, programs, and current access conditions. [Racehorse hometown guide](https://uma-furusato.com/)
- **Events and programs**: organizers determine names, schedules, and venues; official franchise material proves appearances; ticket sources determine sales conditions only. Public channels provide program identity and media metadata. Tuned setlists retain their established source priority. [YouTube data](https://developers.google.com/youtube/v3/docs/playlistItems)
- **People**: the person, agency, and label determine public fields and accounts; do not fill unpublished years. [Haikyo example](https://haikyo.co.jp/profile/profile.php?ActorID=12722), [Machico profile](https://columbia.jp/artist-info/machico/prof.html)
- **Products and channels**: official releases prove collaborations and launches; vendors determine SKU, specification, and reissue; sales pages determine channel status. Keep catalog facts separate from temporary sales status. [Official goods](https://umamusume.jp/goods/), [RTTT goods](https://umamusume.jp/contents/anime/roadtothetop/goods)
- **Social and maps**: public accounts, original posts, and official facility data establish identity and time; OpenStreetMap may supplement coordinates. Retain photo and post context. [Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API), [X query documentation](https://docs.x.com/x-api/posts/search/introduction)
- **Community and Chinese clues**: Umamusu Wiki, Fandom, Moegirl, and GameTora help find gaps, Chinese search terms, and relationships; they do not directly overwrite canonical entities. [Umamusu Wiki](https://umamusu.wiki/), [Fandom](https://umamusume.fandom.com/wiki/Umamusume_Wiki)
- **Experience references**: LL-Fans, Bandori.Fans, and Bandori Party inform dates, indexes, outfits, and cross-links; genchi.collector informs event/session/timeline handling, and SeatView provides an external venue-view entry. Borrow only what is needed; do not copy platform or approval workflows. [LL-Fans](https://www.ll-fans.jp/data), [Bandori.Fans](https://bandori.fans/zh-Hans/database), [Bandori Party](https://bandori.party/costumes/), [genchi.collector](https://github.com/StarSailAI/genchi.collector), [SeatView](https://seat.genchi.top/zh/)

After normalization, existing generators provide the catalogs and details required by pages. Generated data is not a second editing entry; multiple sources verify one fact and must not produce conflicting answers in the frontend.
