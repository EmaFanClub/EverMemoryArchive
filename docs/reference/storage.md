# 存储与恢复

**对话、生活现场和待处理来信各有正本。** `chat-session.json` 保存已提交的对话，`resume.json` 和书签恢复灯光、阅读进度等现场。宿主另用 `input-batcher.sqlite` 保存待处理的频道来信。界面快照 `now.json` 可从现场重建，不能反过来还原现场。

## 空间与恢复风险

- **空间。** 运行档、开发输出和设备安装分开统计。聊天、冷档、世界消息、回执和宿主追踪分别增长。下文的保留期仅适用于指定记录，到期未必立即清理，SQLite 删行也未必缩小文件。
- **恢复。** 缓存不能还原实例、授权、登录态或原话。丢失队列可能漏信，丢失[私聊回执](storage.md#私聊回执与重试)可能重复执行。[锁文件](storage.md#会话与锁)路径固定，删除文件不能解锁。

## 根目录与归属

以正在使用的 `config.toml` 为准。[`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) 优先用 Penguin 提供的插件数据目录；缺省由 [`resolveEmaPluginDataDir`](../../packages/ema/src/config-types.ts) 定位到 `<dataRoot>/projects/default_project/agents/system_agent/app/data/ema`，数据根默认 `~/.penguin/data`。[`ensureEmaGlobalConfig`](../../packages/ema/src/config.ts) 首次创建配置、角色和世界目录，不预建所有数据库。

| 用途 | 位置与范围 |
| --- | --- |
| EMA 插件 | 配置文件所在目录，包括 `actors/`、`studio-voices/`，不随角色目录搬迁 |
| 角色 | `personas_dir/<角色 ID>/`，默认在插件的 `personas/` 下，不按频道拆分 |
| 世界 | `world.data_dir`，默认 `worlds/`。各适配器可另配 `[world.<id>].db_path`；相对库路径由 [`loadEmaGlobalConfigFromText`](../../packages/ema/src/config.ts) 按配置文件解析 |
| Penguin 项目 | `app_data_dir` 默认指向项目目录。其下 `agents/<agentId>/` 属于宿主 Agent，独立于角色目录 |

## 角色正本与整理

`persona.toml`、剧本、头像与包描述定义角色；训练时可生成 `trained-checkpoint.json`、`training-sessions.json`。[`publishedInstance`](../../packages/use-ema/src/services/persona-store.ts) 从 `.creation.json` 取实例标识，同名目录不能代替原实例。`origin-taste.json` 保存口味选择；[`studioVoice`](../../packages/use-ema/src/services/studio-voice.ts) 按角色和实例保存语音 ID，不含录音。

| 角色目录内 | 写入与使用 | 增长和恢复代价 |
| --- | --- | --- |
| `chat-session.json` | 聊天和投递回执提交原话、会话与游标，下一轮和后台整理读取 | 整份 JSON 更新，不按天轮转。重置聊天不清空其他库 |
| `cold-archive.sqlite`、`cognitive-state.json` | [整理](memory.md#从提交到-d0)先存原文，再提交场景索引和游标 | 压缩索引不清原件；中断时冷档可能已有原文却缺少整理进度 |
| `personal-memo.sqlite`、`stickers.sqlite` 与 `stickers/` | [`EmaPersonalMemoStore`](../../packages/ema/src/personal/memo-store.ts) 按范围存备忘、待办和书签；[`EmaStickerStore`](../../packages/ema/src/personal/sticker-store.ts) 按内容去重并索引图片 | 目录可含手动加入的原件，重扫未必能恢复标签与备注 |
| `activities.sqlite` | [`EmaActivityStore`](../../packages/ema/src/activities/store.ts) 保存未完事项、计划、投递及浏览记录 | 写入时默认保留 14 天内至多 5000 条已看网址；活动 tick 另保留 200 条 |
| `places.sqlite`、`public-shelf-<key>.json`、`reading.sqlite` | 书架缓存可刷新，不能借此还原浏览指引和阅读史 | [`readOfferedPage`](../../packages/use-ema/src/services/reading.ts) 保存摘录打开回执，写入时保留 90 天内最近 6000 条 |
| `budget.sqlite`、`dream-telemetry.jsonl` | 整理引擎追加用量日志；[`getOrCreateBudgetLedgerForPersona`](../../packages/use-ema/src/services/budget-ledger.ts) 管理角色账本 | 日志用于补记消耗，未入账部分不能从账本还原 |
| `trajectory.sqlite` | [`noteTurn`](../../packages/use-ema/src/services/trajectory-store.ts) 记回合时间、路线摘要和工具尝试，不存聊天全文 | 写入时按结束时间保留 90 天内最近 6000 条 |

## 会话与锁

下面三处只负责协调写入。写入方用 `BEGIN IMMEDIATE` 取得互斥权，关闭连接时释放。文件仍在不表示有写入者。

| 位置 | 保护范围 | 冲突与恢复 |
| --- | --- | --- |
| 角色目录 `.actor-turn.sqlite` | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 将聊天和自主回合串行执行，覆盖推理到提交 | 跨插件实例互斥，等待可中止 |
| 角色目录 `.chat-session.lock.sqlite` | [`withArchiveLock`](../../packages/use-ema/src/services/chat-session.ts) 短时锁住聊天档，重读合并后用临时文件替换 | 推理期间独立设备回执仍可先写入 |
| `actors/<角色 ID>/state/writer.sqlite` | [`acquireArchiveWriter`](../../packages/ema/src/archive-writer.ts) 从恢复前到运行时关闭独占运行档 | 阻止第二个时钟同时接管现场 |

## 私聊回执与重试

**回执防止同一请求再次执行。** [`privateTurn`](../../packages/use-ema/src/module.ts) 按角色、来源、项目和 `turnId` 区分请求。工坊 `/persona/chat` 带 `projectId` 与 `turnId` 时用 `webui:<项目>`，只查工坊消息。旧式无编号请求不写回执，不能防重。Room `/persona/chat/receipt` 沿用 `studio:<项目>`，可恢复 `hd0:room` 或旧 `studio:chat` 中匹配的消息对。

[`turnReceipt`](../../packages/use-ema/src/services/turn-receipts.ts) 首次认领新请求时，向角色目录的 `.turns/receipts.sqlite` 增加一行，只记键摘要、请求指纹、阶段与时间。查询和同号重试不新增记录，指纹冲突不执行。旧 `.turns/<摘要>` 优先读取，原地只读。新回合不再逐个建文件，旧空间不回收，新记录不按期删除。

[断线后](actor.md#中断与恢复)从聊天档取回同来源、同号且相邻的来信与答复。答复为空也算完成。重置聊天后，成功回执仍阻止重跑，不能恢复原文。未完成的请求若不在本进程执行且已认领满 150 秒，查询返回 `uncertain`。失败或结果未明不自动重试；换编号是另一轮。

已有库文件为空、缺表或损坏时，无法区分建库中断与原记录丢失。[回执查询](../../packages/use-ema/tests/turn-receipts.spec.ts)返回 `uncertain`，不自动重建。应先停写核查，从可信副本恢复，不能删库重试。

## 世界与适配器

**生活现场。** [`ActorHost.binding`](../../packages/use-ema/src/services/actor-host.ts) 核对 `actors/<角色 ID>/owner.json` 的实例和启用状态、`spaces/<角色路径摘要>/grant.json` 的授权及 `state/` 的来源。可选的 `outside-grant.json` 管外部联系。只拷角色目录、改路径或替换实例都可能使绑定失效。

| 位置（相对该 Actor） | 写入、读取与恢复 |
| --- | --- |
| `state/resume.json`、`state/now.json` | [`ActorRuntime.persist`](../../packages/ema/runtime/actor/service.mjs) 覆盖保存现场和进行中的工作。恢复只认宿主确认的检查点；已有经历却丢失检查点时可能拒绝启动 |
| `state/reader/marks.json` | HD0 按版本记录进度。书签可能比检查点新，恢复时优先用它 |
| `state/trajectory.sqlite` | [`Journal`](../../packages/ema/runtime/actor/journal.mjs) 记录生活回合与动作回执，打开及运行中按 30 天清理，独立于角色目录的 90 天轨迹库 |
| `spaces/<摘要>/experience.json`、`episodes.json` | [`publish`](../../packages/ema/runtime/actor/continuity.mjs) 分别写近期活动、感受与已展示的话（上限 32 KiB），以及 72 小时内的终态记录（上限 2048 条、512 KiB）。二者供授权读取，不替代检查点 |
| 同一空间的 `shared-access.json`、`shared-moments.json` | 共享范围与最近 12 组共同经历，每组至多 6 次状态。[`sharedRecall`](../../packages/ema/src/cognition/shared-moments.ts) 只看最近 7 天有更新的记录，一次最多取 3 组 |
| 同一空间的 `inbox-mode.json`、`inbox.sqlite`、`response-gesture.json` | 接收设置、来信处理记录、短时响应提示。[`recordReceipt`](../../packages/use-ema/src/services/inbox-receipts.ts) 不存正文，写入时清理入队已逾 30 天的记录。提示不证明送达 |

**消息和外部世界。** 路径默认相对 `world.data_dir`。[适配器启动](../../packages/use-ema/src/world-main.ts)时按配置选库。插件取用共享存储接口才打开 `<id>-world.sqlite`；Web、B 站自管主库，另取用共享接口时才开 `<id>-plugin-store.sqlite`。

| 数据 | 写入、保留与恢复 |
| --- | --- |
| `input-batcher.sqlite` | [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 重启后将未完成批次放回队列。批次完成时只清创建逾一小时且已完成的记录 |
| `access/grants.sqlite`、`channel-world.sqlite` | [`AccessStore`](../../packages/ema/src/access-store.ts) 存授权现态与决策记录；[`PenguinChannelWorld`](../../packages/ema/src/worlds/penguin-channel-world.ts) 存频道状态与已见消息 ID。丢失可能改变授权或重复处理 |
| `qqbot-world.sqlite` | [`SqliteWorldStore`](../../packages/ema/src/worlds/sqlite-store.ts) 存消息、回复窗口、观察与每日额度。写入时清同频道过期窗口及超过 24 小时的观察记录，不按此期限删消息 |
| `web-world.sqlite` | [Web 聊天室](world.md#世界与适配器)保留消息和事件。工坊与 Room 新私聊不再写副本；[旧索引仍可查](../../packages/ema-world-web/tests/web-world.spec.ts#L739)，升级不回收这部分空间。[`WebWorldStorage.deleteSession`](../../packages/ema-world-web/src/web-storage.ts) 只删会话，不删事件和索引 |
| `bilibili-world.sqlite` | [`BilibiliSocialStore`](../../packages/ema-world-bilibili/src/world-social-store.ts) 存社交内容与已见事件；内存去重上限不限制磁盘占用 |
| 登录与连接 | QQ 的 `app_secret_file` 可指向外部文件。B 站的 `bilibili-profile/`、`bilibili-cookies.json`、`bilibili-storage-state.json` 与登录二维码用于认证；独立 CLI 还可能用工作目录的 `.bilibili-profile`。按账号退出，不公开这些文件 |
| `media-scratchpad/`、`surf-cache/` | [`EmaMediaScratchpad.prune`](../../packages/ema/src/media-scratchpad.ts) 保存时默认按最后访问时间（7 天）和容量（500 MiB）清理 `index.sqlite` 索引的 `orig/` 和 `preview/`，保护当前项。浏览图片另按内容去重，单张限 5 MiB，无同等总限额 |
| `real-world/settings.json`、VRC | 现实适配器覆盖保存设置。[`VrcWorld`](../../packages/ema/src/worlds/vrc.ts) 的连接状态不证明聊天已归档 |

**QQ 重放边界。** 重启时，[`ActorRuntime.open`](../../packages/ema/runtime/actor/service.mjs) 取消尚未提交的设备操作，提交中断则标为结果未明。两者都不补发，平台确认后本地归档失败也不补发。回复来信时若进程在批次完成标记写入前崩溃，重启后仍可能再次处理。

**设备副本。** 浏览器 IndexedDB 中，Room 的 `ema-rooms/installed` 按房间与项目保存场景和人物资源；工坊的 `ema-portrait-v1/roles` 可记住模型与纹理，卸下显示不删除模型。Windows 配对安装还可能在 `%LOCALAPPDATA%/EMA/` 下保存 `Rooms/device.json`、`HD0-Visit/<访问 ID>/` 中的连接配置与 `installed/` 资源。清浏览器数据不移除这份安装。

## 运行与退出

- **宿主追踪。** `server.lock`、`api-token` 用于连接 Penguin。项目追踪 `agents/<agentId>/traces/<日期>/*.jsonl` 不能替代聊天档。子进程输出由启动者决定是否保存。
- **Agent 目录。** [`compileAndSyncPersonaDetails`](../../packages/use-ema/src/services/persona-sync.ts) 在 `agent_state/` 同步 `AGENTS.md`、技能和系统配置。`memory/user/` 还保存用户笔记，不能将整个目录视作缓存。
- **临时文件。** 配置、认知索引和聊天档先写临时文件再改名，异常时可能留下 `.tmp`、`.tmp-…`。配置和认知索引 `.lock` 的 30 秒陈旧期不适用于其他锁。SQLite 的 `-journal`、`-wal`、`-shm` 可能参与事务与恢复，应与主库一并保护。见[资源与退出](resources.md)。
- **创建与恢复。** 角色目录旁的 `.new-…`、`.creating-…` 用于创建；`.restore-…`、`.restore-agent-…` 分别在角色和宿主 Agent 的父目录暂存恢复数据。中断后先核对实例发布状态与在途请求。
- **便携快照。** [`handleBackupSnapshotRoute`](../../packages/use-ema/src/routes/backup-snapshot.ts) 导出角色定义、认知状态及部分活动、备忘和笔记；可选冷档上限 500 个场景、3 MiB。按 `warnings`、`truncated` 核对缺项。快照不能完整恢复聊天、现场、授权、世界、预算和宿主状态。

## 旧档和开发输出

- [`ActorHost.paths`](../../packages/use-ema/src/services/actor-host.ts) 仅在新运行目录不存在、旧 `life/<角色 ID>/owner.json` 存在时沿用旧目录。旧独立实例还可能绑定到 `~/.local/share/ema/actor-spaces/`。[`episodePath`](../../packages/ema/src/cognition/continuous-memory.ts) 发现 `continuous-life.json` 会原地使用。
- 旧独立实例的 `energy.sqlite` 单独记用量。Room 开发示例手动保存视角时写工作目录下的 `.ema/room/local-spot.json`，不参与正式现场恢复。
- 构建目录、测试输出和历史发布包另计，保留仍被安装引用的产物及唯一实验结果。
