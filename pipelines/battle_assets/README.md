# Battle资源同步

在仓库根目录运行。脚本使用Python 3.9+标准库。WAV等格式转MP3、多声部拼合及读取MP3时长需要可选的`ffmpeg`。默认清单写入`data/sources/battle/`，音频、模型与下载缓存写入`data/battle_assets/`。清单里的资源路径均相对于`--out-dir`。

## 固定名单与每日增量

游戏只出题 138 位有模型的马娘；可设为自推的是 155 位马娘（138 + 17 位缺模型角色），36 位人物/未分类不再出现在自推。名单在`data/sources/battle/allowlists.json`，是冻结名单：上游新增角色或 17 位突然有模型时只写`outside-allowlist.json`，不自动进游戏。

- `build_playable_manifest.py` 生成 `model-inventory.json`（上游 4,140 个 variant 的完整清单）和 `model-manifest.json`（138 位、276 套独有：138 决胜服 + 138 签名服装）。
- `prepare-stage-models.js` 生成去掉 NORMAL、重打包的 `.stage.glb` 与 Brotli `.br`。
- `fill-assets.js` 首次补齐 276 套模型、138 张立绘、542 个动作；只下载独有内容。
- `ingest-battle-assets.js` 每日对账：只补 138 位的新独有服装、缺图立绘、新动作库；公共设计、新角色、17 位新模型只报告。账本为 `_manifests/catalog-state.json`，报告为 `last-run.json`、`gap-report.json`、`outside-allowlist.json`。
- `sync_solo_and_voice.py` 的 Live 同步支持 1151 只有 `bgm_02`、1157/1181 无歌词、1195 目录缺 detail 的四种来源情况，统一产出伴奏 + 每位演唱者人声 + 可听区间。
- 生产环境每天北京时间 03:35 由 `umamusume-battle-assets.timer` 触发；先跑 `ingest-battle-assets.js`，再跑 `update-catalog.js` 完成校验与发布。

### 服装名称

`racewear.json` 以角色和上游模型名定位 GLB，记录文件内的 `extras.dress` 和日服衣装名。原版决胜服使用 `originalLabel`，其余衣装使用 `outfitLabel`。保留模型名作为资源键和本地选择记录，展示时保留日服原文的大小写、标点和符号。卡片编号不能替代衣装编号，例如特别周的「ほっぴん♪ビタミンハート」是 100130，「日之本一の総大将」是 100102。

名称取自[日服游戏衣装原文镜像](https://github.com/noccu/umamusu-translate/blob/fa3cb70b9f201358a890c3726a6c41f56e827d85/translations/mdb/outfits.json)的日文键，与[育成角色资料](https://github.com/Tsuyuchan-jp/umamusume-data/blob/8f6f60d94ff9e803ad1ef70643c946257d7499ea/data/characters.json)按角色交叉核对。镜像之后的名称依据 Cygames 公告更新，包括[陣風の花紺青](https://umamusume.jp/news/detail?id=155)、[熟れしめでたし実り姫](https://umamusume.jp/news/detail?id=3535)和[白光のレガリア](https://umamusume.jp/news/detail?id=3547)。[フォーエバーヤング](https://umamusume.jp/character/foreveryoung)和[マルシュロレーヌ](https://umamusume.jp/character/marchelorraine)沿用游戏中的「勝負服（角色名）」。

## 生产同步

将`BATTLE_SOURCE`设为已解包的音频及元数据目录。服务器通过`UMA_BATTLE_ASSETS_DIR`读取共享资源目录。

```sh
BATTLE_SOURCE=/path/to/decoded-battle-source
BATTLE_ASSETS=/var/www/umamusume/shared/assets/battle
python3 pipelines/battle_assets/build_song_pool.py --refresh-durations &&
python3 pipelines/battle_assets/sync_solo_and_voice.py --mode all --source-dir "$BATTLE_SOURCE" --out-dir "$BATTLE_ASSETS" --jobs 4 &&
python3 pipelines/battle_assets/sync_umadle_3d.py --all --out-dir "$BATTLE_ASSETS"
```

可用`--manifest-dir`指定输入和输出清单目录。独立构建 Solo 前将对应的 `song-pool.json` 放入该目录；编号映射来自同目录的 `model-manifest.json` 或显式提供的名称数据。脚本复用已下载的资源，HTTP支持Range时从`.part`续传。批量同步遇到下载失败会返回非零状态，重跑时复用已成功完成的文件。

使用公开镜像时省略`--source-dir "$BATTLE_SOURCE"`。生产同步剔除不足 1.2 秒的录音，保留由实际音频筛出的短录音记录到 `measured_short`。重新生成纯索引时，同一条音频复用已知时长和测长筛选结果。新出现且缺少时长的录音要等落盘后补测。

## 本地试玩包

```sh
python3 pipelines/battle_assets/sync_solo_and_voice.py --mode solo --live-ids 1001 1004 1006 --solo-per-song 8 --jobs 4
python3 pipelines/battle_assets/sync_solo_and_voice.py --mode voice --voice-ids 1001 1002 1003 1004 1005 1006 1007 1008 1009 1013 1015 1017 1030 1067 --voice-per-character 10 --jobs 6
python3 pipelines/battle_assets/sync_umadle_3d.py --sample 16
```

语音样包要求每条录音有中日双语台词。全量同步命令跳过这些采样限制。

## Live与语音数据

- `--source-dir`接收已解码的WAV/MP3和已导出的分轨与歌词表。支持识别`snd_bgm_live_<live_id>_oke_01[波形编号].wav`、`snd_bgm_live_<live_id>_chara_<chara_num_id>_01[波形编号].wav`、提取器导出的`<live_id>/bgm_01_0.wav`和`<live_id>/chara_<chara_num_id>/chara_<wave_id>.wav`，以及`m<live_id>_part.csv`、`m<live_id>_lyrics.csv`。Unity包和ACB/AWB需要先用解包工具导出音频和表。
- 可提供`live_catalog.json`补充曲名、站内歌曲ID及路径，或用`--live-catalog`指定文件。也支持通过`--source-url`从同结构的HTTP镜像读取。清单为`{"songs":[...]}`，每首记录包含`live_id`、`title`或`song_id`、`oke_path`、可选`duration_sec`、`part`、`lyrics`和`singers`。两张表可使用内嵌数组或CSV相对路径，`time`为毫秒。角色记录含`chara_num_id`、`audio_path`或波形编号到路径的`waves`字典，`slot`默认`center`。分轨表的正整数对应从1起算的波形，0代表未开口；空歌词会关闭该区间。自动发现的本地曲目没有标题时保留Live编号，站内歌曲ID留空。
- 语音源使用`voice_text_translations.jsonl`，一行一条，字段为`id`、`chara_num_id`、`category`、`audio_path`、`japanese`、`chinese`和可选`duration_sec`。同目录`name.txt`可用`1001|スペシャルウィーク|特别周|小特`格式补充名称和简称。没有本地语音索引时，可从公开语音目录分页读取。清洗依据时长、双语台词和资源路径，正式同步时会补测源数据未标注的时长。
- 默认公开Live目录提供分轨、歌词和曲目映射。只建索引且镜像没有音频时长时，索引保留`duration_sec: null`，区间止于最后一个已知时间点。语音默认使用镜像播放器的`/data/audio/`入口，也可通过`--voice-audio-base`指定独立资源源。 [公开Live曲目目录](https://uma.0xcjy.top/data/live/catalog.json) [公开语音目录](https://uma.0xcjy.top/api/characters)

```sh
python3 pipelines/battle_assets/sync_solo_and_voice.py --mode solo --bootstrap-manifest
python3 pipelines/battle_assets/sync_solo_and_voice.py --mode voice --bootstrap-manifest --jobs 8
python3 pipelines/battle_assets/sync_solo_and_voice.py --build-from-jsonl /path/to/voice_text_translations.jsonl
```

`--bootstrap-manifest`和`--build-from-jsonl`只写索引，清单标记`index_only: true`。`--limit`分别限制Live曲目数和语音原始记录数，可配合`--manifest-dir`写入独立的验证目录。歌曲起播点在发行录音有效时长内随机采样，Solo 起播点由分轨和歌词相交的区间决定。前端用 RMS 检测跳过片段开头的静音。

评级图标来自公开的游戏评级图集，按来源提供的坐标保留原始像素和透明通道。 [UmaTools 游戏评级图集](https://beta.daftuyda.moe/assets/Rank_tex.png)

## 3D资源与Three.js

```sh
python3 pipelines/battle_assets/sync_umadle_3d.py --sample 8
python3 -m unittest tests/python/test_battle_assets.py
```

模型清单保留站内全部角色。通过模型名称和游戏、语音角色目录核对`chara_num_id`，没有可验证编号的角色留空。样板模式同步指定数量角色的默认模型、12个动作及点唱机。`--all`同步所有公开Q版服装和动作。各资源的`downloaded`字段以输出目录实际文件为准。 [Umadle公开模型目录](https://umadle.me/models/index.json) [游戏角色编号](https://umapyoi.net/api/v1/character/list) [语音角色编号](https://uma.0xcjy.top/api/characters)

`src/web/vendor/three/`包含Three.js r169核心、GLTFLoader、OrbitControls、BufferGeometryUtils及MIT许可证。三个扩展模块使用相对入口，并压缩空白以满足文件行数限制。浏览器可直接用ES模块导入。 [Three.js r169](https://github.com/mrdoob/three.js/tree/r169)
