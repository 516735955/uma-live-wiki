# 赛马娘演出综合站

**从一首歌、一场演出，找到它背后的角色、声优与作品。**

赛马娘演出综合站是爱好者共同维护的中文资料站。这里串联现场歌单、录音与专辑、动画逐集资料、角色和声优履历，也记录作品背后的真实竞赛与原型马。

[**进入网站**](https://umamusumelivewiki.top/)

## 从这里开始

- [**看演出**](https://umamusumelivewiki.top/zh-Hans/events)　按活动和场次查阵容、现场曲目及相关节目。
- [**听音乐**](https://umamusumelivewiki.top/zh-Hans/music/songs)　从歌曲查录音版本、演唱者和收录专辑。可播放的录音支持加入队列和切换音质。
- [**读动画资料**](https://umamusumelivewiki.top/zh-Hans/database/anime)　从作品或单集查角色、制作人员、音乐与观看入口。
- [**认识角色和声优**](https://umamusumelivewiki.top/zh-Hans/database/characters)　沿人物履历找到共同出演、歌曲和作品，也可以从[声优目录](https://umamusumelivewiki.top/zh-Hans/database/voice-actors)反查。
- [**查原型马**](https://umamusumelivewiki.top/zh-Hans/database/horses)　查看原型档案、成绩和血统，顺着档案回到对应角色。
- [**看新闻**](https://umamusumelivewiki.top/zh-Hans/news)　浏览企划公告、活动消息和音乐发行资讯。

## 参与共建

发现漏项或错误，可以通过[资料订正](https://umamusumelivewiki.top/zh-Hans/contribute/fix)提供对应页面和来源。本站为爱好者维护的非官方资料站，角色图片、音乐和影像资料的权利归各权利方。

[内容规范](docs/content-states.md) · [路线图](docs/roadmap.md) · [产品与设计](docs/README.md)

## 项目结构

| 目录 | 维护内容 |
| --- | --- |
| [src](src/README.md) | 网页、服务端、游戏和共享模块 |
| [data](data/README.md) | 来源记录、人工订正和生成的目录 |
| [media](media/README.md) | 角色、声优、音乐、活动和其他媒体 |
| [pipelines](pipelines/README.md) | 采集、同步、翻译、校验和构建 |
| [tests](tests/README.md) | 数据、接口、浏览器与部署回归 |
| [deploy](deploy/README.md) | 打包、分批发布、切换和回滚 |

在仓库根目录运行 `npm ci` 和 `npm run serve` 可预览站点。新闻归档、缓存和游戏资源的初始化见各目录说明。
