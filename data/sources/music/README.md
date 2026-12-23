# 音乐版本元数据

## 歌词派生字段

`lyrics.json` 中的录音版本可以包含 `translation_by_id`、`kana_by_id`、
`romaji_by_id` 和 `reading_source_by_id`。这些对象都以规范歌词行的
`lyric_line_id` 为键，不能改变正文的行序。`kana_by_id` 和
`romaji_by_id` 是辅助显示层，缺失时页面保留日文原文。人工或来源确认
的字段优先于自动生成字段。

```bash
# 使用已安装的 kuromoji 词典补充缺失的假名和罗马音
npm run build:lyric-readings

# 通过独立的 LyriMuse 引擎补缺失歌词或时间轴
UMA_LYRIMUSE_BIN=/opt/lyrimuse/bin/lyrimuse-engine \
  python3 pipelines/synchronization/sync_music_metadata.py --lyrimuse --limit 40
```

服务器的增量同步依次运行音乐元数据、读音补全和目录生成。
运行 `bash deploy/scripts/build-lyrimuse.sh` 可从上游源码构建独立的 Linux 命令行程序。
设置 `UMA_LYRIMUSE_BIN` 指向该程序，或将它放进服务的 PATH。没有可执行文件时，
其余数据源继续更新。二进制、缓存、账号和第三方凭据不入库。

从同一录音 ID 获取的已有中文译文，只有在原文和时间都核对通过后才填入空行。
手工补译写入 `translation_by_id`，并给对应的 `translation_source_by_id` 写入
`manual`。纯文本和部分对时歌词仍能阅读，未对时的行不能定位播放。

LyriMuse 通过 `search-lyrics` 的 JSONL 输出接入。采集端不会复制其缓存、
登录态或私有数据，也不会把 LyriMuse 进程常驻在页面服务中。候选只有在
有歌词正文并通过版本身份校验后才进入本站，现有人工字段始终保留。

时间轴行可以附带 `end_ms` 和 `words`。`words` 的每项包含 `text`、
`start_ms` 和 `end_ms`，不会把仅有逐行时间的歌词伪装成逐字歌词。

这个目录保存不能从专辑和演出目录本身推导出来的版本级资料。`update_events.py` 会把它们合并到生成的歌曲与创作者目录中。

数据模型区分四个层级：

- 歌曲（work）：拥有稳定的歌曲 ID。
- 录音版本（recording version）：只在确认存在不同实际录音时拆分。
- 发行收录（release）：某个版本在专辑中的具体收录。
- 现场表演（performance）：某个版本在某场演出中的表演。

## 合并规则

1. 人工维护的非空记录和 `version-overrides.json` 始终保留。
2. 官方 Lantis 商品页用于确认收录曲对应的作词、作曲和编曲；默认只补空白分工，不覆盖已有非空署名。
3. 社区音乐目录与 Umamusume Wiki 只在曲名、录音版本和收录信息能够唯一对应时补空白；标题相同但身份不唯一的条目跳过。
4. 网易云音乐的已录入试听 ID 用于补全该录音的时间轴、歌词和缺失署名，不作为唯一资料源。
5. UtaTen 只补全能够同时匹配曲名和演唱者的日文歌词与缺失署名。
6. LRCLIB 只补全时间轴，并且只在它的歌词文本与已接受的歌词逐字规范化后完全一致时写入。
7. 不确定的翻译、拼音、假名或版本映射保持空白。Off Vocal / Instrumental 版本不继承歌词；短版只保存它实际演唱的歌词。

创作者使用稳定 ID；同一人的别名和所属信息在 `creators.json` 中合并。署名落在录音版本上，缺失字段在构建时直接继承原版，前端不额外标记继承状态。

弦乐编曲使用 `strings_arranger`，与普通编曲 `arranger` 分别保存、展示；同一人同时承担两项岗位时保留两条署名，不用备注替代岗位。具体岗位及所属机构只按对应来源录入，不从同专辑其他曲目推断。

`lyrics.json` 使用共享歌词文档：规范正文中的每一行拥有稳定 `lyric_line_id`，录音版本只引用自己实际唱到的行。完整录音、Game Size 和 Short Version 可以共用正文，但各自保留独立行序列。来源文本若与规范展示文本不同，只在 `raw_line_overrides` 中保存差异。`lyric-timings.json` 仍按真实录音保存时间轴，以 `recording_id`、`lyric_document_id` 和 `lyric_line_id` 关联，不因标点归一或正文去重丢失时间。

## 维护命令

```bash
# 校验已提交文件，不访问网络
python3 pipelines/synchronization/sync_music_metadata.py --check

# 增量补全官方署名和已有试听的录音元数据
python3 pipelines/synchronization/sync_music_metadata.py

# 补全仍缺少的原文歌词，再为文本一致的版本补时间轴
python3 pipelines/synchronization/sync_music_metadata.py --utaten-only
python3 pipelines/synchronization/sync_music_metadata.py --lrclib-only

# 从结构化社区目录补空白署名，并从 Wiki 补唯一匹配的原文歌词
python3 pipelines/synchronization/sync_music_metadata.py --community-only

# 不访问网络，只重建规范歌词、录音行序列和时间轴引用
python3 pipelines/synchronization/sync_music_metadata.py --normalize-lyrics-only

# 只重新构建音乐及其关联索引，不刷新活动、节目和声优来源
python3 pipelines/builders/update_events.py --music-only
```

考察 `source-status.json` 中的查询时间和状态，优先处理新录音，再轮流回查缺失的歌词和译文。
使用 `--refresh VERSION_ID` 可重新核对指定录音，已标记人工维护的内容会保留。

### 从本地源码构建 LyriMuse

脚本默认使用 [LyriMuse v1.15.1](https://github.com/Yudaotor/lyrimuse/tree/v1.15.1)。
Linux 适配只在临时目录中替换桌面应用的 macOS 目录监听和磁盘检测，采集使用上游搜索接口。
也可指定已经检出的源码目录和编译目标位置。

```bash
LYRIMUSE_SOURCE=/path/to/lyrimuse/lyrimuse-engine \
LYRIMUSE_OUTPUT=/path/to/lyrimuse-engine \
deploy/scripts/build-lyrimuse.sh
```

编译目标为 Linux amd64。只在采集任务执行期间启动，网页服务无需加载引擎。
