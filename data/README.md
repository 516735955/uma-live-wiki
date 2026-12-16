# 站点数据 / Site data

[来源记录](sources/README.md) · [人工订正](overrides/README.md) · [生成目录](generated/README.md) · [图片和字体](../media/README.md)

## 可维护源

- `sources/events/live-data.json`、`sources/events/live-cat-data.json`：已精调的公演歌单；目录构建只读。
- `sources/music/albums.json`：专辑、曲目和确认后的音源。
- `sources/characters/`：角色索引、角色详情、声优照片等浏览器按需读取的资料。
- `sources/horses/pedigree-source.json`：原型马、亲本及角色映射，生成 generated/pedigree-data.js。
- [events](sources/events/README.md)：活动、节目、声优身份和人工订正。
- [music](sources/music/README.md)：录音版本、署名、歌词及时间轴。

## 生成目录

`generated/events-catalog.json`、`generated/song-catalog.json`、`generated/creator-catalog.json`、`generated/appearance-index.json`、`generated/voice-actor-profiles.json`、`generated/catalog-manifest.json` 由 update_events.py 从源数据统一生成。服务只发布完整的一组目录。

```bash
python3 pipelines/builders/update_events.py
python3 pipelines/builders/update_events.py --check
```

仅改音乐时使用 `--music-only`。署名与歌词按版本继承，明确版本资料优先；Off Vocal 不显示歌词。歌词时间轴保留在源数据中。

## 运行快照

`sources/news/news-snapshot.json` 是最近一次完整新闻结果，`sources/news/lantis-news.json` 是 CD 新闻抓取快照。服务热加载并增量更新；缺失条目和空字段不删除已有内容。新闻、CD 新闻使用同一合并逻辑。人工订正放在 `src/shared/tool-data/news-overrides.json`，机器缓存不能覆盖它。

生产数据保存在部署目录的 `shared/data`，代码发布补入缺失的文件并关联这份数据，不用仓库底库替换线上精调。人工资料通过上述维护入口增量更新；每日自动更新由 `sync_knowledge.py` 执行，新增资料和空白字段根据免费公开来源补齐，既有人工值保留。`data/auto_update` 只保存运行期限和进度，不参与知识资料展示，不提交 Git。

图片、日志、抓取状态的分工见 [工具说明](../src/README.md)。
