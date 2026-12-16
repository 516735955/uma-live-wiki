---
name: Uma Musume Live Wiki
description: An officially inspired deep-blue textured archive connecting Uma Musume anime, events, songs, albums, characters, and voice actors.
colors:
  navy: "#20283b"
  navy-deep: "#141a29"
  cobalt: "#3157ed"
  cobalt-dark: "#213aa8"
  brand-orange: "#ff7b16"
  brand-orange-light: "#ffa932"
  paper: "#f5f4f9"
  white: "#ffffff"
  surface-muted: "#f5f6fb"
  line: "#e3e5ef"
  text: "#26272b"
  text-muted: "#5f5f6a"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  xl: "24px"
typography:
  display:
    fontFamily: "Microsoft YaHei, PingFang SC, Hiragino Sans, Yu Gothic UI, Yu Gothic, Meiryo, Noto Sans CJK SC, Noto Sans CJK JP, system-ui, sans-serif"
    fontSize: "clamp(1.55rem, 2.8vw, 2.35rem)"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0"
  title:
    fontFamily: "Microsoft YaHei, PingFang SC, Hiragino Sans, Yu Gothic UI, Yu Gothic, Meiryo, Noto Sans CJK SC, Noto Sans CJK JP, system-ui, sans-serif"
    fontSize: "clamp(1.55rem, 2.6vw, 2.35rem)"
    fontWeight: 900
    lineHeight: 1.18
  body:
    fontFamily: "Microsoft YaHei, PingFang SC, Hiragino Sans, Yu Gothic UI, Yu Gothic, Meiryo, Noto Sans CJK SC, Noto Sans CJK JP, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Microsoft YaHei, PingFang SC, Hiragino Sans, Yu Gothic UI, Yu Gothic, Meiryo, Noto Sans CJK SC, Noto Sans CJK JP, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 800
    lineHeight: 1.3
components:
  archive-search:
    backgroundColor: "{colors.white}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: "46px"
  capsule-filter-active:
    backgroundColor: "{colors.cobalt}"
    textColor: "{colors.white}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: "34px"
  entity-hero:
    backgroundColor: "{colors.white}"
    textColor: "{colors.navy-deep}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "18px 24px"
  data-table:
    backgroundColor: "{colors.white}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
---

Empty, loading, and error states for content modules uniformly follow the [content-state specification](../content-states.md).

# Design System: Uma Musume Live Wiki

## Overview

**Creative North Star: "An official archive in a blue-and-orange structure"**

This is a fan archive built around Uma Musume LIVE information. The blue-and-orange brand treatment in the top navigation is the only public-interface brand source. Inside the archive, white paper surfaces carry long lists and tables so factual relationships among anime, events, songs, albums, characters, voice actors, and creators remain clear. Pages are not isolated dashboards, but one archive system that supports continuous relationship browsing and returning at any time.

All peer archive directories share one skeleton: no duplicate title, count, or back area; each page starts directly with the shared search, select, and filter controls, followed by a result list or data table. Atomic details use the standard breadcrumb, detail hero, and relationship sections; a non-layout-shifting contextual back button appears only when moving from one atomic detail to another. Event details directly reuse the carefully tuned live setlist. Album lists retain cover cards and `View more` hover feedback, while character lists retain the legacy colored character cards. Information takes priority over decoration: do not use pink, warm filter panels, oversized red reset buttons, AI-like microcopy, side color bars, or nested cards.

**Key Characteristics:**

- The top navigation uses the sole brand blue-and-orange treatment; non-person detail heroes use the same identity area, while character and voice-actor heroes use the canonical two-color pair from character data.
- Peer directories start with the same search, select, and filter controls; do not repeat navigation information in a page header.
- Search and select controls use restrained rounded white surfaces; filters, pagination, and detail sections use one capsule language, with blue gradients for active states.
- White paper surfaces carry data; relationship chips consist of a character-color circular avatar and the Chinese name.
- Desktop is the primary acceptance surface: verify complete scanning and relationship reading at 1440px and 1920px first, then narrow at 900px/700px/480px, while keeping core functions usable at 390px.

## Colors

Deep navy and blue establish space and structure, white provides the reading surface, and orange handles navigation, detail identity, character cards, and a small number of key interactions. Character-card colors come from the character records themselves and appear only on character cards and avatar boundaries.

### Primary

- **Deep navy** (#20283b): navigation, body headings, table rules, and primary text.
- **Brand cobalt** (#3157ed): top navigation, archive-detail identity areas, search focus, and structural emphasis.
- **Deep brand blue** (#213aa8): the dark end of blue gradients, body links, and selected states.
- **Brand orange** (#ff7b16): navigation, detail identity labels, and the start of key interactions.
- **Bright brand orange** (#ffa932): the end of the brand-orange gradient.

### Secondary

- **Character pair** (provided by canonical entity data): identity colors for character heroes, related voice-actor heroes, character cards, avatar borders, and person relationship chips; never duplicate this as a second hand-written mapping.

### Neutral

- **Paper gray** (#f5f4f9): archive-page background.
- **White** (#ffffff): surfaces for search, selects, data tables, detail sections, and cover cards.
- **Surface gray** (#f5f6fb): table headers and secondary archive areas.
- **Body black** (#26272b): body copy and record names.
- **Muted gray** (#5f5f6a): dates, counts, and secondary information.
- **Structural line** (#e3e5ef): table rows, sections, and control boundaries.

**The Blue Active Rule.** Filter and pagination active states uniformly use a deep-navy-to-cobalt gradient. Orange is reserved for navigation, detail identity, character cards, and key interactions; pink, warm filter containers, and oversized red reset actions must not compete with the archive hierarchy.

## Typography

**Display Font:** Microsoft YaHei, with PingFang SC, Hiragino Sans, Yu Gothic, Meiryo, Noto Sans CJK and system sans-serif fallbacks.

**Body Font:** The same Chinese sans-serif stack.

**Character:** Chinese atomic-page titles are bold and direct. Directory pages add no duplicate title or tiny English subtitle. Body copy stays plain and scannable; do not create false technicality with monospace fonts or dense English labels.

### Hierarchy

- **Display** (900, clamp(2rem, 5vw, 3rem), 1): the main Chinese title on the home and atomic-detail pages.
- **Title** (900, clamp(1.55rem, 2.6vw, 2.35rem), 1.18): the entity-detail Hero title.
- **Headline** (900, 1.2rem, 1.4): important record names; use labels or disclosure summaries for body groups instead of repeating section headings.
- **Body** (400, 14px, 1.5–1.75): tables, sources, relationships, and explanations.
- **Label** (700–900, 14px, 1.3): search, selects, filters, headers, and counts.

**The Clear Record Rule.** Keep primary record text readable. The Hero title expresses the entity name; sections and content groups must not create duplicate headings or rules, and key content must not be hidden in tiny notes or side explanations.

## Layout

Archive pages are at most about 1280px wide and use a single-column record flow. Directories begin with search and selects, followed by filter capsules and a white-paper list. Anime, staff, and creator pages show no aggregate total; pagination keeps only page numbers and previous/next actions. Entity details begin with the `首页 › 分组 › 目录 › 当前条目` breadcrumb, then use a white Hero for image, identity, and facts. Anime works use a large complete key visual and episodes use that episode's landscape still; identity, dates, synopsis, viewing actions, and episode navigation are layered. Other records retain their compact heroes and do not fill space with overview statistic cards.

Controls are normally 40–44px high with capsule corners; filter items are 34px high. Event, song, and album directories use full-width cover rows; album directories retain cover cards and `View more` hover, while character directories retain each character's primary-color card. Below 900px controls wrap; below 700px heroes and directories switch to mobile layouts; below 480px sections remain usable and covers, avatars, and key records remain readable. Long tables scroll horizontally only where necessary.

The anime directory uses the album directory's existing cover grid. Work and episode pages use the existing entity Hero, section tabs, and character/voice-actor tags; overview and viewing entry points belong in the Hero. The work page begins with 「剧集」, and both work and episode pages provide 「角色」「音乐」「制作人员」「剧照」「相关信息」 in that order. The staff directory uses the existing full-row creator list and pagination.

Anime content remains fact-first: platform icon buttons, version switching, and the single episode navigator sit in the Hero, while stills use a separate section. Music uses purpose labels and the existing album-release component to express real relationships. The Staff index provides name or role search and 40-item pagination; work and episode Staff use a fully expanded role table by default, with order determined by the shared sorting function. Organizations are grouped by the current credit and shown as secondary text; episode labels remain clickable. Credit sources and completeness states are stored in the archive data.

Person anime participation is organized by work, version, role, and the scope of the current credits. The RTTT theatrical and web versions each have a version level, with episode labels inside the web version. Character pages do not repeat the person's own name, and voice-actor multiple roles and historical identities are retained. A staff Hero photo or SVG area uses a fixed square ratio and remains layout-stable while loading.

## Elevation & Depth

Brand blue-and-orange, white paper, and low-intensity blue-gray shadows create the layered surface. Navigation and non-person heroes use the same blue-orange structure for recognition, while character and voice-actor heroes use the canonical character pair. Thin borders and light shadows separate white surfaces from the page background. Directory rows, album covers, relationship nodes, and character cards may lift slightly on hover and return when feedback ends. Filters and data tables use neither heavy shadows nor warm panels.

### Shadow Vocabulary

- **Paper separation** (`0 5px 12px rgba(49,87,237,.10)`): lightly separates search, selects, and pagination capsules from the background.
- **Directory hover** (`0 8px 20px rgba(49,87,237,.11)`): brief feedback for directory rows or cover cards on hover.
- **Brand hover** (`0 5px 12px rgba(255,123,22,.16)`): feedback for orange relationship and source buttons.

**The Texture-First Rule.** Depth comes first from official-style texture, content covers, and the contrast with white paper. Shadows explain a surface or interaction state; they do not replace information structure.

## Shapes

Search and selects use restrained 8px corners; filters, back, and pagination use capsules (999px); archive sections and detail heroes use 8–12px corners. Tables do not nest layers of cards; rows are separated by rules and alternating very pale blue-gray. Character cards retain their character-color border, colored background, and `View more` overlay. Relationship chips are not colored capsules, but circular avatars plus Chinese names.

## Components

### Buttons

- **Shape:** Action buttons are capsules by default, with a minimum height of 40px; clearing filters also uses a white capsule, never a large red warning block.
- **Primary:** Key interactions may use orange; filter and pagination active states use a deep-navy-to-cobalt gradient with white text.
- **Hover / Focus:** Use an orange border and slight scale or translation; keep a clear orange focus outline without changing layout dimensions.
- **Secondary:** Back, source, and relationship entries use white backgrounds, deep-blue text, and pale-blue/orange borders.

### Chips

- **Style:** Filter chips use white backgrounds, fine borders, and capsule corners; active chips use a deep-navy-to-cobalt gradient fill.
- **Relation:** Character relationship chips use a character-color circular avatar plus the Chinese name, link to the character or voice actor, and use no tiny English identity note.

### Cards / Containers

- **Directory:** Events, songs, and albums use white full-row directories; albums retain cover cards and `View more` hover.
- **Anime:** Anime directories reuse the album grid and hover effect; the official key visual is fully shown in a uniform 2:3 slot with equal-height cards. Work name, year, and format sit below the image; work and unit details use a white record flow.
- **Character:** Character lists retain the legacy colored character cards, character art, primary-color border, and hover overlay.
- **Hero:** Songs, albums, events, creators, and prototype horses use the sole brand blue-orange treatment; characters and voice actors use the canonical character pair. Anime Heroes give key visuals and episode stills enough space; other Heroes stay compact with a light body surface and naturally wrapping long titles.
- **Surface:** White paper surfaces carry sections and tables; avoid nested cards, side color bars, and decorative metric cards.
- **Disclosure:** 角色歌曲、声优歌曲、歌曲收录、署名差异和创作者作品共用同一摘要、箭头、打开动效和展开面板。
- **Relation graph:** 创作者合作图沿用血统图的节点、连线、选中态和点击详情卡语言；节点卡可扫描，不使用占满桌面的放射圆阵。
- **Creator:** 创作者目录采用单行列表，姓名、岗位标签与所属组织横向对齐。制作人员和创作者的目录、详情与合作图统一使用真实照片或 A 排印字章：浅色方章、一个大字与蓝橙角标，完整姓名显示在图外。原创 SVG 不提供原图查看。音乐封面保持原图。

### Inputs / Fields

- **Search:** White background, 8px corners, 46px height, a search icon on the left, and an orange border with a subtle focus ring.
- **Select:** White background, 8px corners, native select behavior, a shared arrow, and 46px height.
- **Filter:** All archives share `.ui-filter-group` and capsule buttons; active uses one blue gradient and reset uses a neutral white background.

### Navigation

- **Style:** Brand-blue textured navigation provides site entry. “音乐” and “资料库” expand on click and close on a second click, outside click, or Escape; hover never opens them. Only child items navigate. The home page uses a full-height vertical expansion and scrolls within the navigation when height is limited; inner-page menus float above content without pushing the body. Music is fixed to “歌曲 / 专辑 / 创作者”, and the archive is fixed to “角色 / 声优 / 动漫 / 制作人员 / 其他”; never promote an item under “其他” into top navigation. Navigation, section, and short-purpose labels show complete words, dates remain complete, and long event titles may wrap naturally.
- **State:** Directory records, relationship chips, song titles, albums, characters, and voice actors use real clickable relationships. Atomic pages return to directories through the canonical breadcrumb; moving between atomic pages additionally provides a floating contextual back action.
- **Mobile:** Five primary entries remain reachable on one screen, with grouped children expanding below navigation. Sections wrap as complete labels and long tables scroll locally; do not solve space through hidden entry points.
- **Long records:** Once a Hero leaves the viewport, show a compact identity and section bar below the main navigation; switching still performs the original section action. The compact bar attaches to the main navigation, sharing one sticky layer and native scroll rebound rather than independent lagging position animations; dropdown menus sit above it. Directory search and filters stick within the results area; the in-flow container is transparent, and the sticky state uses the site's light texture and a fine divider while preserving height. Mobile places extra filters behind an expandable button to avoid multiple fixed panels.

### Original Images and Profile Facts

真实封面、照片、剧照与宿舍关系图共用 PhotoSwipe 查看器，使用白色工具栏、海军蓝蒙版及本站蓝橙反馈，不显示底部操作说明。预览先显示，原图渐进替换；桌面提供缩放、适应窗口、100%、打开原图和关闭，手机将次要动作收进“更多”。所有控件在悬停、焦点和按下状态保持尺寸；仅多图图库显示切图按钮和当前位置。失败保留预览并提供重试和来源，关闭恢复入口焦点与滚动位置，减少动态效果偏好时取消动效。合成 SVG、图标与占位图不提供入口。

Character and voice-actor profiles use white description lists. Use two columns on desktop and one on mobile, align labels and values, and do not fill factual space with local gray label backgrounds or summary numbers.

### Anime Surface

- **Catalog:** 作品筛选只使用既有搜索、形式与状态胶囊；不设置年份筛选，网络短篇归入短篇动画。封面卡保持专辑网格与 `View more` 悬停。
- **Detail:** 概览、观看入口、版本切换和剧集导航位于共享 Hero。上映、舞台见面会和作品专题节目按类型放在「相关信息」，默认显示三项并支持展开。活动关联实际版本、单元和场次，日期紧邻标题，箭头位于行末。日期标签保持完整，空间不足时整条信息上下排列。剧照以 3 列桌面 / 2 列移动网格呈现。
- **Content:** 已选栏目采用现有栏目样式。用途使用标签，机构使用次级文字，岗位使用紧凑描述列表。音乐按歌曲、录音与发行信息组织，播放／暂停与加入按钮对应明确版本。真实赛事、相关活动和作品级相关新闻各有一张资料卡，集中在「相关信息」。
- **Disclosure:** 封面与次要信息按实际插槽分配列，缺少内容时不占空列。音乐用途标签位于标题下方，在手机端始终可见。制作人员名单默认完整显示，搜索保留岗位和机构上下文；歌曲等可展开资源维持自己的展开状态。
- **Staff:** Staff 目录直接复用创作者整行列表与分页，保留人物各自的照片或 SVG。作品及单集页所有岗位使用共享顺序和紧凑岗位表，默认完整显示，提供姓名、岗位及机构搜索。岗位内按当次署名的机构分组，每组显示一次机构标签和对应人员；未标机构的人员单独成组，不从相邻公司或人物资料推断归属。不另造组织筛选或组织目录。
- **Participation:** 制作人员、角色、声优、创作者和活动的动画参与共用紧凑作品列表。外层分配封面与正文两列，正文中的版本、岗位、机构与逐话标签连续对齐，不生成空列。机构使用轻底细边标签及适度的“机构：”前缀，不据此推断永久雇主。角色与声优使用同级“动画出演／活动出演”栏目；活动列表显示实际场次标签。人物的歌曲列表显示完整演唱阵容，当前人物优先，其余人员保留原始顺序。
- **Coverage:** 完整片尾署名依据逐集资料核查结果标记，尚未取得完整名单的单元保留 `partial_transcript`、`main_only` 或缺失状态。同类原子页的栏目与顺序固定，缺资料的栏目使用统一空状态。

### Archive Table

The table is the foundation of archive reading: white background, pale-gray header, deep-blue rule, 14px body text, and a subtle hover. Event details reuse the mature live setlist; songs, performers, characters, and sources remain navigable. Sources and missing information stay explicit and are never fabricated.

Playable music resources share right-side play/pause and add buttons, including song recordings, album tracks, person works, and event setlists. Play uses orange; add uses a blue outline. Hover changes color without moving layout, and adding briefly shows a check in the same position. The action column is sized to the actual buttons, with 44px touch targets. Historical hand-curated setlists expose these actions through a presentation adapter while retaining the original setlist text.

## Do's and Don'ts

### Do:

- **Do** use the sole brand blue-orange treatment, white paper surfaces, and canonical character pairs.
- **Do** validate details, relationship graphs, and long tables at 1440px and 1920px before checking mobile compatibility.
- **Do** start every peer directory directly with the shared search, select, and filter components.
- **Do** retain album cover cards and `View more` hover, plus colored character cards and character-color avatar chips.
- **Do** let anime, events, songs, albums, characters, and voice actors navigate through real relationships and return to the original browsing position.
- **Do** keep overview and viewing entry points in the Hero; express body content with fixed sections, compact relationship labels, and shared disclosure components. Reuse the event-record list for anime-related events.
- **Do** let Staff search, pagination, work participation, and organization labels reuse the existing creator-record language, and record credit coverage truthfully in data.
- **Do** keep primary records clear at desktop and 390px mobile widths, respecting `prefers-reduced-motion`.

### Don't:

- **Don't** create separate title/count areas, filters, selects, or table components for peer archives.
- **Don't** use pink, warm filter panels, oversized red resets, AI-like microcopy, tiny English subtitles, side bars, or nested cards.
- **Don't** replace real records and relationship tables with metric cards, large gradient backgrounds, or decorative statistics.
- **Don't** turn relationship chips into generic avatar-free labels, or spread character colors into a warm full-page background.
- **Don't** center lyrics, credit tables, profiles, or collaborative works in narrow columns, or sacrifice desktop reading width to accommodate mobile.
- **Don't** change the archive top-navigation hierarchy of “角色 / 声优 / 动漫 / 制作人员 / 其他”.
- **Don't** overwrite hand-tuned live-setlist sources or infer unsupported appearance relationships.
- **Don't** expand Staff organization labels into an organization directory or filter, or describe a unit with only main-staff data as a complete ending-credit list.
- **Don't** invent extra statistic cards or independent pagination for anime pages, or turn native disclosure into a custom player control.
