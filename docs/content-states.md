# Content Specification

This specification applies to site directories, details, and news. Display facts only when supported by sources. First determine the role of a section on the page, then choose whether to show content, a state, or nothing.

## 内容状态

| State | Standard copy | Use case |
| --- | --- | --- |
| `uncollected` | 尚未收录{subject} | Missing field, empty record, unknown state, or no source obtained |
| `not_announced` | 官方尚未公布{subject} | An official source explicitly says it has not been announced |
| `not_published` | {subject}未公开 | A source explicitly says the material is not public |
| `not_applicable` | {subject}不适用 | The record type makes the content inapplicable |
| `confirmed_none` | 已确认没有{subject} | Clear evidence confirms that the fact does not exist |
| `loading` | 正在加载{subject}… | A request or data operation is in progress |
| `error` | {subject}加载失败 | The current request failed |
| `filtered` | 没有符合条件的{subject} | Data exists, but the current search or filter has no matches |

Record facts may be stored by section in an entity's `content_status`. Explicit factual states record `source_url` and verification date `checked_at`. Request state is managed by the page. Existing content remains visible during refresh; initial loading, request failure, missing data, and no filter results each use the corresponding state. Request errors take priority and provide retry when reloading is possible. Clearing search or filters clears those conditions and returns to page one.

Pages reuse `content-state`. Ordinary states use a compact one-line explanation; `subject` follows the section name, such as 「曲目」「创作资料」「演出记录」. `retry` and `clear` correspond to executable actions. `reason` only explains a confirmed fact specific to that section, such as 「该录音为纯音乐，无歌词」.

## Page Hierarchy

- **Site entry**　Open archives retain navigation. Legacy entity URLs and section links continue to resolve while preserving page context and return position.
- **Core sections**　Core entry points remain with the entity and explain missing data inside the section. Clearly inapplicable sections may be omitted, with legacy links showing the specific reason. Omit the lyrics entry when every recording of a song is confirmed instrumental.
- **Supplementary modules**　Show a heading and content when content exists. Omit the whole module when it does not. When a failed read is recoverable, provide retry at the corresponding location.
- **Fields**　Core identity fields retain names and missing states; optional fields appear according to actual content. Compact tables use 「—」 for missing values, and missing images use the appropriate placeholder or text cover.

## Archive Presentation

| Page | Content rule |
| --- | --- |
| Songs | Recordings, credits, lyrics, and appearances are core sections. Credit information shows credited versions. Anime links appear according to actual content. |
| Albums | Tracks are the core section. Empty lists use `content_status.tracks`; existing tracks remain visible and play actions target recordings with actual audio. |
| Characters and voice actors | Identity, songs, anime appearances, and event appearances use stable entry points. Character pedigree entry points rely on explicit prototype mappings. |
| Anime | Works and episodes separately organize characters, staff, music, and viewing entry points. Sections are generated from original available data; filters affect only the current result. |
| Events | Sessions and lineups follow actual data. Setlist blocks appear with existing setlists. Cancelled sessions retain announcements and known appearances while omitting setlist blocks. |
| Creators and staff | Identity is core; songs, collaborations, and work links follow specific credits and participation scope. |
| Prototype horses | Identity is core; profile, career, results, races, honors, and retirement data appear as factual records. |
| News | The article body is core. Original, translation, archive state, and read failure are shown separately; missing Chinese displays 「尚未收录中文译文」. |

## Time, Identity, and Relationships

- **活动与场次**　父活动页承载活动身份、总日期、地点及系列。场次选择器位于页首，使用实际场次名和日期，已有取消状态同步显示。场次详情使用本场的简介、阵容、媒体和曲目。旧场次链接打开父活动并选中对应场次。
- **演出时间**　显示统一的日期与时间。日本时间的 24:00 及以上归入实际次日。动画以首播或首发为主，其他渠道单独展示。资料精度为日期时只显示日期。
- **出演身份**　现场曲目和阵容区分以马娘角色出演、以其他身份出演的马娘声优和其他人员。声优履历标明非马娘身份出演。歌曲出演记录聚焦赛马娘角色。历史记录按父活动归组，保留实际出演场次的标签和链接。
- **音乐录音**　录音版本和发行分别保存。同一录音可关联多张专辑，作品用途按片头曲、片尾曲和插曲等实际使用范围展示。作品级资料与单集资料保留各自的证据和范围。作品归属和发行系列分别用于检索。
- **音源**　播放操作对应具体录音。播放器显示实际音质和试听状态，音源确认前显示目标档位。唱片资料、发行封面和站内音源各自判断可用性。
- **场地**　已确认的同一场地共用一个 `venue_id` 与统一展示名。不同厅和不同巡演城市分别记录。线上播出和待定地点使用对应的文字状态。
- **搜索**　目录使用共享检索规则。搜索、排序和筛选通过 URL 恢复，前进、后退和实体跳转保留对应语境。

## Sources and Chinese Content

Source originals, Chinese translations, and human corrections are stored separately. Chinese follows the site's canonical names for characters, voice actors, and works; formal Japanese names, original credits, and lyrics remain unchanged, with verified Chinese shown alongside them. Automatic updates merge by stable source identity and field, with human corrections taking priority. Only new or materially changed source text enters translation; archived translations are read directly. Images, titles, and body text each belong to their own source record.

Supplementary news sources include official announcements directly related to the Uma Musume project, work or release news, program updates, and interviews or behind-the-scenes reports with concrete production information. News retains the original entry point, applicable region, and related progress. Reprints of the same article are grouped as one news item, while important reschedules, cancellations, new lineups, and release changes are retained separately. Interviews and behind-the-scenes reports use a Chinese summary with an original-source entry point.

数据维护入口见[数据说明](../data/README.md)，公共组件与检验命令见[运行与维护工具](../src/README.md)。
