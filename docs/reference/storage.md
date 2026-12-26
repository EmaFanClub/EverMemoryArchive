# 存储与恢复

重启后，同一个角色要接上谈话、回到刚才的生活现场，还要知道哪些来信尚未处理。三件事的进度可以不同，所以**一个逻辑会话需要多份记录**。判断文件用途，先看丢失它会改变什么。

- **正本。** `chat-session.json` 记已提交的对话，`resume.json` 记现场检查点。能接上聊天不代表能恢复读到哪一页、灯有没有关。
- **可重新生成的视图。** 现场恢复后，运行时会再写 `now.json` 供界面查看。反过来，界面快照不能还原整个现场。
- **并发协调。** `.actor-turn.sqlite` 让同一角色的回合排队，不存聊天正文，也不是每轮新建一个文件。见[会话与锁](storage.md#会话与锁)。

## 先看风险

1. **占空间：先按目录看大小。** 分开统计历史安装包、开发输出、浏览器和本机安装的模型、媒体与运行档。运行档里优先查聊天全文、冷档、World 消息与事件、宿主追踪和追加日志。它们各有用途，没有统一的保存天数。不要为省空间先删几个锁文件。
2. **小文件多：看谁按次创建。** 私聊请求的 `.turns/` 按请求增长，宿主追踪可能一天写多份，图片按内容分散存放。对比之下，每个角色的锁路径固定。先确认重复下载、已停用的开发产物和产品提供的显式移除入口，再考虑为长期增长的记录设计归档与回收。
3. **丢失后难补：不要按后缀清理。** 实例身份、授权、登录态、检查点、原话、未完成队列和防重记录直接影响恢复或重试。先确认实际数据根、写入进程和可恢复范围；不能把重置聊天、导出快照或结束进程当成全量备份。

下文的保留期指具体记录的筛选或清理条件，不代表到点就有进程删文件，也不代表 SQLite 删除行后文件立刻缩小。

## 根目录与归属

从正在用的 `config.toml` 往下找。[`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) 优先用 Penguin 提供的插件数据目录；缺省由 [`resolveEmaPluginDataDir`](../../packages/ema/src/config-types.ts) 定位到 `<dataRoot>/projects/default_project/agents/system_agent/app/data/ema`，默认数据根是 `~/.penguin/data`。首次 [`ensureEmaGlobalConfig`](../../packages/ema/src/config.ts) 建配置、角色和世界目录。写有数据库路径不表示这个插件已安装或已经建库。

| 用途 | 位置与范围 |
| --- | --- |
| EMA 插件 | 配置文件所在目录。下文的 `actors/`、`studio-voices/` 相对这里，不跟着角色目录搬迁 |
| 角色 | `personas_dir/<角色 ID>/`，默认在插件的 `personas/` 下。每个角色一份，不按聊天频道分目录 |
| 世界 | `world.data_dir`，默认 `worlds/`。各适配器可另配 `[world.<id>].db_path`；相对库路径由 [`loadEmaGlobalConfigFromText`](../../packages/ema/src/config.ts) 按配置文件解析 |
| Penguin 项目 | `app_data_dir` 默认是项目目录。其下 `agents/<agentId>/` 是宿主分配给 Agent 的目录，不能等同于 EMA 角色目录 |

## 角色正本与整理

角色创建或导入时，`persona.toml`、剧本、头像、包描述等定义角色；训练过的角色还可能有 `trained-checkpoint.json`、`training-sessions.json`。[`publishedInstance`](../../packages/use-ema/src/services/persona-store.ts) 从 `.creation.json` 取实例标识，重建同名目录不等于原实例。口味选择在 `origin-taste.json`，[`studioVoice`](../../packages/use-ema/src/services/studio-voice.ts) 另按角色和实例保存语音 ID，不是录音。

| 角色目录内 | 发生什么时写，谁再读 | 增长和恢复代价 |
| --- | --- | --- |
| `chat-session.json` | 聊天和投递回执提交原话、会话与游标；下一轮和后台整理读这里 | 按整份 JSON 更新，历史越长读写成本越高。未见按天轮转。重置会话不清其他库 |
| `cold-archive.sqlite`、`cognitive-state.json` | 整理时先存原始回合，再提交场景索引和整理游标。后续压缩索引不清原件 | 冷档可能已写而摘要未提交。只有索引无法回查原文，只有冷档也没有完整整理进度。见[记忆与归档](memory.md#从提交到-d0) |
| `personal-memo.sqlite`、`stickers.sqlite` 与 `stickers/` | [`EmaPersonalMemoStore`](../../packages/ema/src/personal/memo-store.ts) 存有范围的备忘、待办和书签；[`EmaStickerStore`](../../packages/ema/src/personal/sticker-store.ts) 按内容去重并索引图片 | 收藏是用户或角色主动保留的资料。图片目录可能含手动放入的原件，重新扫描不能保证恢复全部标签和备注 |
| `activities.sqlite` | [`EmaActivityStore`](../../packages/ema/src/activities/store.ts) 给调度器保存未完事项、计划、投递及浏览记录 | 默认写入时清理超过 14 天的已看网址并限制到 5000 条，活动 tick 默认保留 200 条；不是全库上限 |
| `places.sqlite`、`public-shelf-<key>.json`、`reading.sqlite` | 按路线保存浏览指引、按来源刷新公共书架缓存、按实际打开的摘录记回执 | 重新拉取书架不能还原指引和阅读史。[`readOfferedPage`](../../packages/use-ema/src/services/reading.ts) 触发写入时保留 90 天内最近 6000 条 |
| `budget.sqlite`、`dream-telemetry.jsonl` | 整理引擎追加用量日志；[`getOrCreateBudgetLedgerForPersona`](../../packages/use-ema/src/services/budget-ledger.ts) 管理角色预算账本，同步流程读日志补记消耗 | 未见统一轮转。预算影响是否继续活动，日志可能还未入账 |
| `trajectory.sqlite` | [`noteTurn`](../../packages/use-ema/src/services/trajectory-store.ts) 记录回合时间、路线摘要和工具尝试，供回看 | 写入时按结束时间保留 90 天内最近 6000 条；不是聊天全文，也不是下文的生活轨迹库 |

## 会话与锁

这三个 SQLite 文件不建业务表。写入方用 `BEGIN IMMEDIATE` 取得互斥权，关闭连接时释放，不靠删除文件解锁。文件还在不代表有活跃写者。

| 位置 | 保护什么 | 为什么单独存在 |
| --- | --- | --- |
| 角色目录 `.actor-turn.sqlite` | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 把聊天和自主回合排成一队，跨插件实例覆盖推理到提交 | 热重载时两个实例也不能同时推进同一角色。遇忙等待，可中止 |
| 角色目录 `.chat-session.lock.sqlite` | [`withArchiveLock`](../../packages/use-ema/src/services/chat-session.ts) 只保护聊天档的短写入，重读合并后用临时文件替换 | 推理未结束时独立设备回执仍可先落盘。长锁和短锁合并会阻塞这条路 |
| `actors/<角色 ID>/state/writer.sqlite` | [`acquireArchiveWriter`](../../packages/ema/src/archive-writer.ts) 在恢复前独占运行档，到运行时关闭才释放 | 防止第二个时钟接管同一份现场；遇忙不能另起一份继续写 |

另有一类**不是锁**的文件：[`turnReceipt`](../../packages/use-ema/src/services/turn-receipts.ts) 在角色目录的 `.turns/<摘要>` 为每个新请求保存指纹、阶段和时间，不存正文。回复从已提交的对话对恢复。150 秒只用于判断是否可能还在工作，超时不自动重试；历史已重置也不能重放已结束的请求。未见按期回收。要减小文件数，应先保留这种防重语义，再评估合并存储。会话本身见[游标与传输](actor.md#游标与传输)。

## 世界与适配器

**生活现场。** [`ActorHost.binding`](../../packages/use-ema/src/services/actor-host.ts) 核对 `actors/<角色 ID>/owner.json` 的实例和启用状态、`spaces/<角色路径摘要>/grant.json` 的授权及 `state/` 的来源。可选的 `outside-grant.json` 管外部联系。只拷角色目录、改变绝对路径或换同名实例，都可能使绑定失效。

| 位置（相对该 Actor） | 写入、读取与恢复 |
| --- | --- |
| `state/resume.json`、`state/now.json` | [`ActorRuntime.persist`](../../packages/ema/runtime/actor/service.mjs) 覆盖保存恢复用检查点，含物理现场和进行中的工作。宿主确认的检查点是恢复依据；`now.json` 供观察当前状态，不能倒过来替代它。已有经历但丢失检查点时可能拒绝启动 |
| `state/reader/marks.json` | HD0 阅读时按版本记录进度，可能早于下一次检查点；恢复优先用已有书签，不是角色目录里的网页阅读史 |
| `state/trajectory.sqlite` | [`Journal`](../../packages/ema/runtime/actor/journal.mjs) 写生活回合和动作回执，供回看与连续经历读取；打开及运行中按 30 天清理。不是角色目录里的 90 天库 |
| `spaces/<摘要>/experience.json`、`episodes.json` | [`publish`](../../packages/ema/runtime/actor/continuity.mjs) 分别写近期活动、感受与已展示的话（至多 32 KiB），以及单独的 72 小时终态记录（至多 2048 条、512 KiB），供获授权的回合读取。它们不是现场检查点，短期回执也未必能完整重建 |
| 同一空间的 `shared-access.json`、`shared-moments.json` | 前者约束共享范围，后者记最近 12 组共同经历，每组至多 6 次状态。[`sharedRecall`](../../packages/ema/src/cognition/shared-moments.ts) 只看最近 7 天有更新的记录，一次最多取 3 组 |
| 同一空间的 `inbox-mode.json`、`inbox.sqlite`、`response-gesture.json` | 接收设置、来信处理记录、短时响应提示。[`recordReceipt`](../../packages/use-ema/src/services/inbox-receipts.ts) 不存来信正文，写入时按入队时间清理 30 天前记录。提示不是已送达证明 |

**消息和外部世界。** 下列路径默认相对 `world.data_dir`。[适配器启动](../../packages/use-ema/src/world-main.ts) 按安装项和配置选库。一般插件取用共享存储接口才会打开 `<id>-world.sqlite`；Web、B 站自管主库，若再取用该接口则另开 `<id>-plugin-store.sqlite`。不能按名字推断每个插件一定有两份库。

| 数据 | 谁写谁读，哪些会留下 |
| --- | --- |
| `input-batcher.sqlite` | [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 保存入站消息，重启把已组批未完成项放回待处理。完成批次时只清已完成且创建超过一小时的行，不清积压。删库可能丢来信 |
| `access/grants.sqlite`、`channel-world.sqlite` | [`AccessStore`](../../packages/ema/src/access-store.ts) 存授权现态与决策记录；[`PenguinChannelWorld`](../../packages/ema/src/worlds/penguin-channel-world.ts) 存频道状态与已见消息 ID，未见统一过期。丢失可能改变授权或重复处理 |
| `qqbot-world.sqlite` | [`SqliteWorldStore`](../../packages/ema/src/worlds/sqlite-store.ts) 存消息、回复窗口、观察与逐日额度。新写时清同频道过期窗口、清超过 24 小时的观察记录，不是消息只留一天 |
| `web-world.sqlite` | 工坊或 Room 的 `studio:chat` 文字提交后，若有 Web 适配器，[`WebWorld.recordStudioTurn`](../../packages/ema-world-web/src/world.ts) 会尝试将双方的非空正文另存到 `web:chatroom:<角色 ID>` 的社交索引。这份副本不能证明消息来自 Web、已在界面显示或已由平台送达。[`WebWorldStorage`](../../packages/ema-world-web/src/web-storage.ts) 删会话不连带删除事件和索引，角色活动库的 14 天规则也不适用 |
| `bilibili-world.sqlite` | [`BilibiliSocialStore`](../../packages/ema-world-bilibili/src/world-social-store.ts) 留下社交内容与已见事件。内存去重集合有限，不等于磁盘有总上限 |
| 登录与连接 | QQ 的 `app_secret_file` 可指向外部文件。B 站的 `bilibili-profile/`、`bilibili-cookies.json`、`bilibili-storage-state.json` 及登录二维码属于登录流程，退出账号用对应入口。独立 CLI 可使用工作目录的 `.bilibili-profile`。不要把这些目录当公共附件 |
| `media-scratchpad/`、`surf-cache/` | [`EmaMediaScratchpad.prune`](../../packages/ema/src/media-scratchpad.ts) 保存媒体时按最后访问 7 天和 500 MiB 默认预算淘汰。只计 `index.sqlite` 已索引的原件 `orig/` 和预览 `preview/`，保护当前项、尽力删文件。浏览图片另按内容去重，单张限 5 MiB，未见同等总量淘汰 |
| `real-world/settings.json`、VRC | 现实适配器覆盖保存设置。[`VrcWorld`](../../packages/ema/src/worlds/vrc.ts) 的连接状态不等于另有聊天存档；查实际安装的适配器和宿主 |

**重启后会不会重复发？** 设备主动发 QQ 时，平台已确认的消息不因本地归档失败自动补发。[`ActorRuntime.open`](../../packages/ema/runtime/actor/service.mjs) 发现中断在提交阶段，会记为结果未明而不重放。回复来信则还要看 `input-batcher.sqlite` 中的批次是否已完成；中途崩溃可能再次处理，不能保证只发一次。

**显示设备也可能存真副本。** Room 在浏览器 IndexedDB 的 `ema-rooms/installed` 按房间与项目保存场景和人物资源，同键替换，可显式移除。工坊的 `ema-portrait-v1/roles` 可记住模型和纹理，卸下显示不等于忘记本机模型。Windows 配对安装还可能在 `%LOCALAPPDATA%/EMA/` 下保存 `Rooms/device.json`、`HD0-Visit/<访问 ID>/` 内的连接配置和 `installed/` 实体资源。清浏览器站点数据不会替你卸载这份安装。见[世界与适配器](world.md)。

## 运行与退出

- **谁管日志。** Penguin 的 `server.lock`、`api-token` 用于连接宿主。项目下 `agents/<agentId>/traces/<日期>/*.jsonl` 由宿主记录，EMA 可查找追踪，不用它代替在线聊天档。子进程标准输出和错误流是否写成文件取决于启动者。角色自己的追加日志是 `dream-telemetry.jsonl`。
- **谁管 Agent。** [`compileAndSyncPersonaDetails`](../../packages/use-ema/src/services/persona-sync.ts) 在宿主的 `agent_state/` 同步 `AGENTS.md`、技能和系统配置。生成的前缀与 `memory/user/` 的用户笔记不是同一种资料，不能把整个目录当可重建缓存。
- **正常退出和异常残留。** 配置、认知索引、聊天等先写临时文件再改名；失败或断电可能留下 `.tmp`、`.tmp-…`。配置和认知索引的 `.lock` 在竞争时按修改时间判断 30 秒陈旧期；共同经历另有自己的写锁，不能套用这个期限。SQLite 的 `-journal`、`-wal`、`-shm` 可能参与事务与恢复，不作为独立垃圾处理。关闭顺序见[资源与退出](resources.md)。
- **创建和恢复。** 角色目录旁的 `.new-…`、`.creating-…` 用于创建，后者可能正等原请求继续。恢复时在角色和宿主 Agent 的父目录分别暂存 `.restore-…`、`.restore-agent-…`。操作中断后要先核对实例有没有发布，不能把所有隐藏目录当空壳。
- **快照能恢复多少。** [`handleBackupSnapshotRoute`](../../packages/use-ema/src/routes/backup-snapshot.ts) 导出的便携快照包含角色定义、认知状态及部分活动、备忘和笔记；可选冷档至多 500 个场景、3 MiB。先看 `warnings` 和 `truncated`。它不是聊天、Actor 现场、授权、各 World、预算和宿主状态的完整副本。

## 旧档和开发输出

- [`ActorHost.paths`](../../packages/use-ema/src/services/actor-host.ts) 仅在新的角色运行目录不存在、旧 `life/<角色 ID>/owner.json` 存在时沿用旧目录。[`episodePath`](../../packages/ema/src/cognition/continuous-memory.ts) 发现旧 `continuous-life.json` 也会原地使用。旧名字不是迁移完成的证明。独立运行的旧绑定还可能指向 `~/.local/share/ema/actor-spaces/`，要按启动方式确认。
- 旧独立常驻实例的 `energy.sqlite` 是另一份用量账，不是每个托管角色都会创建。开发用 Room 示例手动保存视角时写入工作目录下的 `.ema/room/local-spot.json`，与正式现场检查点无关。
- 开发工作树的构建目录、测试输出、历史发布包和离线副本不属于上述运行档。区分仍被安装引用的产物、唯一实验结果与可重建副本，再决定是否保留。
