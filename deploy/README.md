# 部署

`scripts/` 存放发布、排空与回滚入口，`release/` 存放打包和数据合并工具，`nginx/` 和 `systemd/` 存放服务配置。构建命令从仓库根目录执行。线上运维入口继续安装到 `/var/www/umamusume/deploy/`。

首次切换目录结构时，更新程序在独立目录转换上一版输入和线上增量，再合并新版本。原实例保持运行，候选实例通过自检后才切换流量。`shared/media/` 保留已发布的图片，旧实例继续使用原路径。旧链接由 `release/legacy-paths.json` 解析。回滚和排空完成前保留旧资源。

站点使用 `/var/www/umamusume`，Node 实例交替监听 8080、8081。`current` 指向正式代码，`shared/data` 指向当前完整资料目录；新闻数据库、翻译缓存和来源进度位于 `shared/runtime`，跨发布及代码回滚保留。

运行时翻译缓存保存在 `data/auto_update/trans_cache.json`。仓库的 `src/server/trans-cache.json` 和旧发布共享缓存作为初始翻译种子，只读取；新译文写入运行时目录。本机 `.impeccable/config.json` 属于设计工具状态，不参与代码发布。

## 听音挑战资源

游戏只出题 138 位有模型的马娘；可设为自推的是 155 位马娘，36 位人物/未分类已移出自推。名单冻结在 `data/sources/battle/allowlists.json`。每日北京时间 03:35 由 `umamusume-battle-assets.timer` 执行：`ingest-battle-assets.js` 只补 138 位的新独有服装、缺图立绘和动作库，`update-catalog.js` 校验后原子发布。公共设计、新角色、17 位缺模型角色只写报告，不自动进游戏。

服务器素材保留 276 套可玩独有模型（138 决胜服 + 138 签名服装）、138 张立绘、52 首 Live、542 个动作（13 个 active）、250 首整曲和 70,600 条语音。骏川手纲的模型不再进入游戏；旧公共服装和骏川手纲模型在发布排空后移入 `_retired`（骏川手纲直接删除），7 天后由每日任务清理。

`bash deploy/scripts/check-battle-server.sh --verify` 检查已发布的曲库和服务。`node pipelines/battle_assets/measure-tempo.js <素材目录>` 从整曲和 Live 伴奏分析节拍，结果存入 `_manifests/tempo.json`。更新后重载曲库。

猜歌曲使用 `song/full/index.json` 和 `song/full/音轨编号.mp3`。发布时按编号核对完整录音，已验证的文件直接复用。缺失项记录在索引的 `missing` 中。单人、联机、练习与复盘共用本站 128 kbps 录音。

素材与原清单采用相同的相对路径。将新增条目写入 `UMA_BATTLE_ASSETS_DIR/_manifests/additions.json`，仅包含本次新增的数组。键 `models`、`chara-voice`、`chara-solo`、`song` 分别与模型、语音、独唱、歌曲清单的行结构对应。原版衣装在 variant 中附上数字 `costumeId` 与正式名称 `originalLabel`。立绘的 `portraits` 字段按角色 ID 映射到 `portraits/角色编号01.png` 或同名 WebP。请使用未被在玩对局引用的新路径。

服务用实际出题函数验证练习、2 秒、5 秒和 10 秒的四选一、盲选和合唱，校验通过后原子替换同目录的 `published.json`。重复提交同一新增条目会跳过。查看结果可执行 `journalctl -u umamusume-battle-assets.service`。

### 听音挑战恢复检查

在服务器项目目录下运行 `sudo bash deploy/scripts/check-battle-server.sh`，查看实例、内存、内核告警和线上版本。运行 `sudo bash deploy/scripts/check-battle-server.sh --verify`，逐首核对整曲的码率和时长，按四档试听时长和两种作答方式出题，并比对服务实际返回的可用曲数。`--refresh` 手动处理导入清单并执行相同检查。

从装有 Playwright 的本地仓库依次执行以下两条命令。第一条使用匿名访客实际答题、重听并核对请求来源，第二条检查四个大厅的布局。测试在后台静音运行。

```bash
UMA_LAYOUT_BASE=https://umamusumelivewiki.top BROWSER_CHANNEL=chrome node tests/browser/test-battle-browser.js 49262 --library
UMA_LAYOUT_BASE=https://umamusumelivewiki.top BROWSER_CHANNEL=chrome node tests/browser/test-battle-browser.js 49262 --layouts
```

## 更新

`umamusume-update.timer` 每小时北京时间第 07、22、37、52 分钟检查 main。作业解析完整提交号，确认对应的 GitHub Code checks 已通过，再用双实例流程发布。外部采集独立写入 `data-sync` 分支，生产机收到更新后直接处理。服务器通过确定提交的来源包发布。立即执行相同流程：

```bash
sudo systemctl start umamusume-update.service
systemctl list-timers umamusume-update.timer
journalctl -u umamusume-update.service -n 80 --no-pager
```

本机发布已提交的确定版本：

```bash
npm ci --include=dev --no-audit --no-fund
node deploy/release/package-release.js HEAD /tmp/uma-release.tgz
```

自动发布遇到旧实例正在排空时，保留当前站点并等待下一轮。准备源码、构建资料和启动备用实例前各检查一次可用内存，至少保留 640 MiB。备用实例验收后，发布媒体前需要 384 MiB，切换流量前需要 256 MiB。任一步余量不足时保持原站服务，撤销本次媒体变动并停止本次启动的备用实例。

本地已有线上版本的提交时，可用 `node deploy/release/package-release.js --base <线上提交号> HEAD /tmp/uma-release.tgz` 打增量包。增量包保留完整代码和有变动的资料、图片。服务器从上次发布的原始输入补齐未变动的文件，再与线上资料合并。基准提交不符或缺文件时中止，改用完整包。自动发布按提交读取 Git 文件树，按 Git 对象 ID 校验复用文件和下载内容。文件树不完整、变更过多或下载失败时回退到完整归档。

增量打包从指定提交提取代码、已修改的输入，以及构建页面所需的图片。没有数据、媒体或构建依赖变动，且线上没有待处理任务时，候选实例复用已发布的目录文件重建独立 SQLite 库。缺少导出、版本不一致或重建失败时运行完整构建。旧实例保留对局及回放，释放空闲缓存。排空且内存足够时立即重试待发布目录。

上传压缩包和 update.sh 后执行以下命令。

```bash
sudo bash update.sh /var/www/umamusume /tmp/uma-release.tgz
```

服务器在 `deploy/source-cache/<提交号>.prepared` 保留当前发布的完整输入，独立于在线写入的资料和图片。首次发布或缓存缺失时，可用 `node deploy/release/package-release.js <线上提交号> /tmp/uma-previous-release.tgz` 打包上一版，将旧包作为更新脚本的第三个参数。脚本核对上一版的提交号与运行版本一致。发布成功后可删除手动上传的临时包。完整包下载中断时最多尝试三次并续传。服务器按 Node 版本和锁文件复用构建依赖。

发布串行执行，旧提交不能覆盖已上线的新提交。GitHub compare 判断完整提交关系，不局限于最近 100 个提交。发布器等待已有来源采集结束，最长六小时，期间旧站正常服务。它将 Git 真正改动的字段应用到独立的完整资料副本，保留线上新增记录与未改动字段，重建目录后启动备用实例。候选 API、入口和资源检查通过后，原子切换资料指针、代码指针和后台任务所有者，再平滑重载 nginx。来源、构建或检查失败时旧站继续服务；切换后公网验收失败，恢复旧站并保留运行时新闻和译文。

切换后新访问和新对局直接使用正式实例。已有听音对局通过原版本号继续访问旧实例。发布和回滚后，服务器每 5 秒在本机检查旧实例，连续两次确认没有连接、单人对局、待回听的复盘或房间后释放端口。查询失败时保留实例。未提供会话状态的旧版本沿用 30 分钟保护期，之后还要确认没有连接。只有正式实例能启动后台采集和翻译，SQLite 翻译任务还使用事务领取。保留当前、上一版及端口仍引用的代码和完整资料目录；旧页面引用的其他内容版本资源至少保留 30 天。在线 SQLite 备份保留最近七份。首次迁移的旧新闻来源在旧实例停止后合并，保留较新的归档版本。

恢复上一版代码并继续使用当前资料、新闻及译文：

```bash
sudo bash /var/www/umamusume/deploy/rollback.sh
```

恢复前先用当前资料验证上一版接口；失败就保留现站。部署工具和定时入口保存在稳定的 `deploy` 目录，代码回滚不会把发布器退回旧版。定时器会跳过此次回滚的提交，等 main 有新提交时恢复发布。连续发布时，备用端口仍在服务的情况下保留现站，等端口释放后再切换。

## 资源与版本

`prepare-release.js` 自动处理页面、原生模块、懒加载模板和血统 iframe 的 JS/CSS 引用，资源按内容生成文件名。发布构建使用锁定版本的 esbuild 合并压缩启动模块，页面模板继续按需导入；构建依赖不随发布包运行。发布版按原有层叠顺序合并入口样式，仅预加载已打包的启动入口。入口 HTML 和可变 data JS 重新校验，`assets` 长期缓存。本地图片带发布版本参数，同路径订正随新页面取得新图；无版本图片重新校验。已打开的上一版页面仍可读取原脚本资源。

`/api/release` 返回进程启动时的提交；入口 HTML 和 release.json 记录同一提交。检查实际运行版本，不以文件复制成功代替上线成功。

## 自动刷新

发布时的活动图片预缓存只处理缺图及来源变化。后台复核每批最多12条、约90秒，优先新内容，每条成功或失败后保存进度；失败按活动与来源URL记录并逐步延长重试间隔。已有完整缓存继续提供服务，不因七天复核期限阻塞发布。

观看链接先检查具体资源身份；YouTube优先使用公开oEmbed，搜索页保留为目录入口，不按单个视频判定失效。公开元数据可读不代表会员或地区限制解除。有效的已归档检查在一天内复用，网络失败按提供方合并、逐步退避，未实际请求的链接单独计为延后检查。旧版完整片尾缺少独立出演状态时保留待核对信息，不重复下载完整STAFF字幕，也不自动把出演名单标为完整。

Full Gate新增剧集按官方CMS视频ID匹配官方频道订阅源或观看页的精确公开时间，保存原始时间及来源，再转换为日本时间。已有人工日期优先；缺少可靠日期时保留资料并报告待补，不从周播规律推算。广播仅公布月份时保留月份精度，列表与详情使用同一日期说明。

已有完整双语归档的新闻若来源返回404或410，复核间隔从七天逐步延长至三十天；原文、中文和历史版本保留。其他临时来源错误继续重试。原型马、声优来源错误保存具体对象及URL并退避，不覆盖已接受资料。拼音字典由GitHub构建生成，生产发布复用随包字典，后台来源更新不改写已发布的代码资源。

生产机的 `umamusume-knowledge.timer` 每分钟调用 `python3 pipelines/synchronization/sync_knowledge.py --scheduled`。采集服务取得资料锁、核对当前发布版本后，优先检查近期活动、官方节目和歌单，各来源默认每 5 分钟到期。完整维护每 30 分钟检查一次。单个来源失败会保留已有内容，其余来源照常更新。浏览器在活动页可见时每 20 秒核对版本，返回前台时也会检查。

GitHub 的 `verified-data-sync` 计划每 10 分钟采集 Google 歌单、YouTube 节目和新增缩略图。定时任务、main 推送和服务器补采都在取得执行机会后复查清单。三个快速来源均已成功检查且未满 8 分钟时跳过采集。歌单与节目并行采集，核实后分别发布。缩略图使用本轮的节目列表。失败来源交给新的 GitHub 运行器再试一次，重试前重新读取清单，跳过已恢复项。若重新采集节目，则同步检查新增缩略图。每日 UTC 02:23 的任务检查声优、血统、场馆和赛马人物资料，漏跑时由下次定时或 main 任务在资料满 24 小时后补跑。手动执行 `gh workflow run event-sync.yml --ref main` 可立即采集快速来源，增加 `-f deep=true` 单独运行资料回补，增加 `-f recovery=true` 则先检查是否仍需采集。采集结果只发布到 `data-sync` 分支。失败时保留已有数据，成功检查即使内容无变化也会在距上次记录满 8 分钟时更新检查时间。代码发布仍只跟随通过 Code checks 的 main。

生产端每分钟通过 Git 的公开分支引用检查 `data-sync` 提交号，按固定提交从 jsDelivr、Raw 或 Contents API 读取清单和变更项。引用查询不可用时可用分支清单和 REST 查询回补。每次检查拒绝较旧的清单，并校验下载文件的大小、SHA-256 及来源格式。已安装文件也会核对大小与摘要，缺失或受损时自动重新下载，校验通过后原子替换并重新安排下游任务。快照保存在跨版本的 `data/auto_update/overseas`，下载失败时保留上次有效数据。应用和下游重建进度写入 `runner.json`。代码增量发布每轮最多请求 12 个 Git Blob，超过 1 MiB 的文件直接从 Raw 下载，以减少部署对匿名 API 额度的占用。

访问 `/api/release?data=1` 查看来源检查和接收时间、待处理依赖、内存延迟、补触发状态和目录版本。`delivery.readable_at` 记录主实例从活动列表接口读到这一版目录的时间。主实例每 30 秒检查。快速来源超过 20 分钟、低频来源超过 30 小时未检查时标记上游延迟。邮件限频不影响采集、补触发、接收、发布或登录验证码。

- YouTube 频道订阅和上传列表都无法读取时，采集器并行检查官方频道的视频页和直播页。两页都通过频道校验才能视作清单恢复。单集详情暂时不可用时，核对频道、PakaTube、已核实记录与官方公告，沿用旧资料时保留原核验时间。未播节目须有一小时内的核验或本轮获取的对应公告。
- 普通提醒每 12 小时最多合发一封。YouTube 仍受限且 PakaTube 清单与已核实资料一致时，继续重试并保留降级状态，持续 24 小时再提醒。新节目无法核实、资料冲突、调度延迟、采集异常、文件接收失败、翻译暂停等持续 10 分钟后纳入摘要。等待翻译超过 2 小时的新闻统一列出篇数和最多 3 个标题，发送成功后按文章与首次未完成版本批量记账。
- 补触发失效、国内接收端超过 12 分钟没有成功检查清单、目录等待超过 10 分钟、接口超过 5 分钟未读到新目录时，可提前通知，合计每小时最多一封。上次目录构建成功且系统主动等待内存时，等待阈值为 30 分钟，给对局结束后的自动重试留出时间。
- 同类问题在恢复前只通知一次。重启和版本切换沿用共享的发送记录。发信失败 15 分钟后重试，每次发送前重新检查，已恢复的问题不补发。

服务器通过 systemd 的 `LoadCredentialEncrypted` 为接收任务加载 `uma-dispatch-token`。仓库所有者只为本仓库授予 Actions 读写权限。配置或轮换时，用系统的隐藏输入将令牌经标准输入交给 `systemd-creds encrypt --with-key=host --name=uma-dispatch-token`，核验密文后原子替换 `/etc/credstore.encrypted/uma-dispatch-token`，只允许 root 读取。下一轮接收任务会加载新凭据，无需重启网站。保留旧版 `UMA_DISPATCH_TOKEN` 兼容读取。凭据不会通过环境变量传给采集子进程。

快速来源 12 分钟或低频来源 25 小时没有检查时，接收任务会请求 GitHub 补采。上游明确报错时分别提前到 5 分钟、1 小时重试。两类请求成功后分别等待 10 分钟、30 分钟，互不阻塞。请求失败按 5、10、20、40、60 分钟退避，并遵循限流响应。无法读取清单时先重试接收。未配置令牌时 GitHub 定时采集、推送采集和服务器接收继续运行。来源逾期且缺凭据、授权返回 401、连续两次请求失败时分别告警。GitHub 返回到期时间时，提前七天提醒轮换。

检查 `/api/release?data=1` 中的 `data_sync.dispatch`。若 GitHub 返回运行编号，可用 `run_id` 核对 Actions 任务。`status` 为 200 或 204 只表示已受理。确认恢复还要看 `waiting_since` 清空、各来源 `received` 为真、`status` 正常，以及有数据变动时对应发布步骤已完成。

每个发布目录的 `data/.catalog.sqlite3` 在一次 WAL 事务中保存活动、场次、会场、歌单、歌曲、出演、声优与创作者索引及六份目录导出。候选版本从合并后的资料重建库，校验关联和实际 API 读取后切换。页面服务优先读取同一事务的导出，保留 JSON 兼容读取。发布中断时沿用上一份完整快照，由下一轮任务补建。可通过 `/api/release?data=1` 的 `catalog_storage` 查看读取方式。离线重建可用 `python3 pipelines/builders/catalog_database.py data`，不要分开复制运行中的数据库及 WAL 文件。

官方频道通知地址为 `/api/video-notification`。低频任务负责申请续订。通知仅提前一次常规节目检查，五分钟内合并重复提示。服务不保存通知正文，不采纳其中的节目、链接或日期，也不使用通知调用有写权限的接口。节目资料仍须经过官方渠道核实。

官方节目先复用有效的频道目录，同时读取校验频道 ID 的官方 RSS 补充新视频；完整目录读取失败时也可由 RSS 提供近期条目。历史视频元数据每批最多十二项，新视频优先；重复失败按记录延长复核间隔，历史记录最长三十天，新增待核对视频最长一天。原有资料和失败原因继续保留，来源暂不可访问不会改写已确认日期或标成重新验证成功。

已核实的公开视频时刻、日期及来源保存在 `official-programs.json`，丢失下载缓存后仍可正确重建。旧元数据不覆盖更新的记录，同一视频的低清缩略图不替换已有高清图；显式人工字段及逐场修正保持优先。活动译文按字段保存人工、百度、原文复用或术语表归属，复用中文不记为百度翻译。人工译文对应的日文原文改变时保留旧归档并列入人工复核，不自动改写人工译文。

公开视频先复用已验证元数据缓存；详情提取失败时有限重试不同公开客户端，再读取同一官方观看页中的公开视频JSON。已录制的游戏实况还可从官方频道订阅源读取精确发布时间，核对视频及频道ID；直播、预告与预约首播不使用该日期作为播出时间。每条都核对视频ID、官方频道和实际日期，不使用近似日期冒充播出日期。仍失败的来源保留上一次有效资料与失败原因，后续重试。翻译只使用百度；余额不足时保留原文与待译状态，维护者或助手后续维护main时主动人工补译并归档，不接入其他翻译提供方。

完整的历史节目先比较官方列表标题；未变化且核对时间未到期时复用归档。新增、改标题、未来播出或资料不完整的节目优先补元数据，历史元数据每七天复核。旧记录复核失败进入 `metadata_recheck_pending`，继续保留已有记录；新增候选无法取得真实日期、频道等关键字段时保留待处理并报告失败，不生成估算条目。

生产端先发布原始资料及已有翻译，在后续维护周期内处理活动、角色、动画和原型马的新增译文。新闻继续使用新闻队列。`pipelines/localization/localize-entities.js` 首次运行只为已有历史日文建立人工待译队列。之后新增或改变的说明按字段、按段翻译，成功后同时写实体中文字段和原文/译文归档。已有中文、规范姓名、歌名、专辑名与歌词保持各自资料规则。`entity_localizations.json`、`event_localizations.json` 和通用翻译缓存均随共享运行目录保留。

百度返回 54004 后暂停常规翻译，保留原文、全部译文缓存和待译任务。主实例每 6 小时用一个短词检查一次恢复状态，成功后自动恢复队列。补充余额后也可立即执行 `sync_knowledge.py --resume-translation --force --only event-localization entity-localization`，无需重启。标题与正文片段共用原文缓存，同文段在一次正文处理中去重。数字、星级或专名保护标记校验失败的结果保存在 `rejected:` 项中供订正，网络错误可重试。维护任务输出请求数与请求字符数，访客读取不发起翻译。

人工中文活动资料在 `data/sources/events/localizations.json` 维护，原始文本改变后旧译文不会套用。机器译文写入共享运行状态。无需翻译的既有内容复用已存译文。服务端沿用既有环境变量或本地配置。来源或翻译暂时失败会保留已有资料、记录失败并重试。成功来源仍可发布，失败运行不会被报告成全量完成。

活动封面缓存于 `media/events/cache`，映射位于 `data/auto_update/event-images.json`。快速更新只补齐缺图或来源已改变的图片，常规维护另外检查旧图。列表读取 480 像素预览，详情读取 960 像素预览，查看原图时读取原图。更新时验证新图及两种预览后原子替换，失败保留旧图。无有效缓存时使用本地系列或类型默认封面。发布在旧站运行时预热新目录封面，媒体与映射跨发布保留。

旧实例等待对局结束且没有其他连接时，释放可从磁盘重载的资料缓存，保留对局和复盘。生产机可用内存低于 512 MiB 时，自动采集只串行检查近期来源，暂缓目录构建和完整维护。低于 256 MiB 时暂停本轮采集。待发布的变化保留在原有任务记录中，可用内存恢复后按原调度继续。

官网新闻每 5 分钟检查第一页，每 30 分钟刷新完整索引。其他知识资料每 30 分钟检查到期状态。生产端专辑采集成功后半小时再查，失败后 10 分钟可重试。官方角色、原型马与血统、音乐署名与歌词、声优资料、动画及关联等常规任务仍按日执行，失败一小时后可重试。

新闻详情只读取 SQLite 归档。新官方公告待译时先显示原文，修订版待译时标明上一版译文，并可切换到最新原文。官方更换公告编号时，只有发布时间、标题、规范化正文、链接与图片一致才合并列表展示，旧编号仍可直接阅读。跨编号自动复用限定为已审核译文。历史译文通过 `archive_news.py --import-translations` 导入。来源暂时不可达时保留已有归档。

新闻补充源由现有 news 调度器调用 `pipelines/synchronization/sync_news_sources.py`，复用新闻 SQLite 和翻译队列。常规运行增量采集，`--backfill` 沿各来源的公开归档读到末页。使用 `python3 pipelines/synchronization/sync_news_sources.py --database /tmp/uma-news.sqlite --backfill` 回补全部已配置来源，可用 `--source` 重跑指定来源。使用同一数据库和 `--report` 核对覆盖日期、条数、失败项和待判定候选。来源配置见 `data/sources/news/news-sources.json`，确认的同文关系见 `data/overrides/news-source-curation.json`，已维护的话题见 `data/sources/news/news-topics.json`。

六个固定来源（动画第三季、《芦毛灰姑娘》、Sprinters’ Story、Animate Times、GAME Watch、CGWORLD）通过同一调度器更新。其他媒体经过逐篇核对的历史新闻使用 `python3 pipelines/synchronization/sync_news_sources.py --import-history data/sources/news/news-historical-articles.json` 导入对应新闻库；可重复执行。该文件保存各稿的原发布地址、日期、正文与译文，发布者不加入定时采集。

百度凭据从环境变量 `BAIDU_APPID`、`BAIDU_SECRET` 或服务器本地 `src/server/baidu.conf.json` 读取；合作者在本地配置，或经 SSH 执行服务器更新命令。配置文件、SQLite、WAL/SHM 和运行状态不提供 HTTP 下载。`pipelines/maintenance/smoke-translation.js` 默认使用离线检查，只有显式传入 `--live` 才调用百度。

`shared/data/auto_update` 保存最近一次执行状态和来源进度，跨发布保留；它不是审阅台。全流程只使用免费公开来源与本地解析，不调用付费模型。已有非空资料与人工订正保留，无法确定的字段留空；来源未披露的内容、无法唯一匹配的身份和未解析的新网站结构不编造补齐。图片只保存页面需要的本地版本，视频与音频保留来源链接。

服务器检查状态或立即执行某一项：

```bash
python3 pipelines/synchronization/sync_knowledge.py --status
python3 pipelines/synchronization/sync_knowledge.py --force --only characters pedigree-source pedigree-build
```

主机运行依赖包括 Python 的 Pillow、beautifulsoup4、openpyxl、lxml、html5lib、OpenCC，以及 `pdftotext` 或 pypdf。另需 FFmpeg、Tesseract（片尾识别使用日文模型）及支持 `--js-runtimes` 的 yt-dlp。由部署维护者预装和更新这些依赖，发布脚本检查就绪状态。普通本地预览用 `--no-crawl`，不会后台修改源数据。

GitHub 检查 Google 表格时以上一份已接受的 CSV 为基准，生产端只增补新场次和匹配的后续曲目，保留人工修订。表格为空、分场重复或场次减少时保留原文件。场次按日期、标题和场别匹配，无法唯一对应的条目进入 `sheet_apply_report.json`。手工歌单的备注和角色信息保留。

## 账户服务

启用账户前，将正式站点的 Node.js 升至受支持的 Node.js 24 LTS。两个实例通过同一份 systemd 环境文件读取账户配置。环境文件仅供服务管理读取，放在网站目录之外。

- `UMA_ACCOUNT_ENABLED=1` 开启账户服务。公共目录可由游客浏览，收藏需登录。
- `UMA_ACCOUNT_ORIGIN` 填本站 HTTPS origin，末尾无斜杠。正式实例开启账户后监听回环地址，Nginx 以实际连接地址设置 `X-Real-IP`。
- `UMA_ACCOUNT_DB` 填发布目录外的绝对路径，例如 `/var/www/umamusume/shared/private/accounts.sqlite`。两套 Node 实例和回滚后的账号版本使用同一文件。
- `UMA_ACCOUNT_SECRET` 使用至少 32 字节的独立随机值。验证码验证和请求限流使用它。实例切换时读取同一份值。
- `UMA_ACCOUNT_MAIL_KEY` 和 `UMA_ACCOUNT_MAIL_FROM` 分别为 Resend 的发信密钥与已验证域名下的发件地址。两项均未配置时仅开放密码登录，启用邮箱通道后验证实际收信。
- `UMA_ACCOUNT_MAINTAINERS` 可配置额外维护者邮箱，多个地址以逗号分隔。两位初始维护者账号由服务预建，生产环境通过邮箱验明身份后设置密码，或由服务器管理员单独配置初始凭据。

Nginx 对 `/api/account/` 禁用代理缓存，头像上传代理上限为 6 MiB，应用将原始图片限制在 3 MiB。账号 JSON 响应返回 `Cache-Control: private, no-store`，各实例从同一账户库读取会话。发布和代码回滚沿用已有流程，先验证公开页，再验证登录会话、收藏和订正状态仍可读取。

在线备份可用 `node deploy/release/backup-accounts.js <在线账户库> <新备份路径>`。脚本验证 SQLite 快照并拒绝覆盖已有备份。备份目录采用与在线库相同的访问限制，备份与站点发布包分开保存。恢复前先把备份复制到新的数据库路径，用隔离实例验证数据，再停止所有正在访问需恢复文件的实例并切换到已验证路径。

## 验证

```bash
node tests/deployment/test-release.js
node tests/deployment/test-data-sync.js
node tests/deployment/test-deployment-state.js
node tests/integration/test-accounts.js
node deploy/release/check-deployment.js https://umamusumelivewiki.top <完整提交号>
systemctl is-active umamusume@8080 umamusume@8081
```

部署检查针对准备好的发布包，核对 HTML、进程、发布包提交及全部入口/懒加载资源，并检查根地址、直链、目录 API 和新闻快照。PC 实际交互使用现有回归场景复核。
