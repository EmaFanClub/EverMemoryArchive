# 存储与恢复

**一条 QQ 消息可能留下三类记录。** [世界](storage.md#世界与适配器)记录平台消息，队列记录还有什么要处理，[角色档](storage.md#角色正本与整理)记录她听到和说了什么。看到平台消息不代表角色已读，队列完成也不代表她发了言。

## 空间与恢复风险

- **空间。** 以下按实际写入者列出。没有使用某项功能时，对应文件可能不存在。保留期只适用于指定记录；到期未必立即清理，SQLite 删行也未必缩小文件。
- **恢复。** 对话、现场、世界和授权分开保存。只带走角色目录，不能恢复她正在做的事。丢失队列可能漏信，丢失[私聊回执](storage.md#私聊回执与重试)可能重复执行。迁移前先停写，连同各库的事务日志一起保留；不要用展示画面、缓存或宿主追踪代替正本。

## 根目录与归属

[`UseEmaPlugin.setup`](../../plugins/use-ema/src/index.ts) 优先用 Penguin 提供的插件数据目录；缺省由 [`resolveEmaPluginDataDir`](../../packages/ema-penguin/src/paths.ts) 定位到 `<dataRoot>/projects/default_project/agents/system_agent/app/data/ema`，数据根默认 `~/.penguin/data`。[`ensureEmaGlobalConfig`](../../packages/ema-penguin/src/project.ts) 准备角色和世界目录，仅在缺少 `config.toml` 时创建默认文件。也可指定外部文件，例如 [`ema places list --persona ID --config PATH`](../../packages/ema/src/cli/places.ts#L6) 通过 [`loadEmaGlobalConfig`](../../packages/ema-penguin/src/project.ts) 读取；文件不存在则报错，不补建。

[`loadEmaGlobalConfigFromText`](../../packages/ema-penguin/src/project.ts) 将同一份 TOML 交给各模块解析：[世界](../../packages/ema-world/src/settings.ts)、[活动](../../packages/ema-penguin/src/activities.ts)、[预算](../../packages/ema-budget/src/config.ts)、[认知](../../packages/ema-cognition/src/profile.ts)、[语音](../../packages/ema-cognition/src/senses/config.ts)、[模型](../../packages/ema-penguin/src/model.ts)和[沙箱](../../packages/ema-penguin/src/sandbox-policy.ts)。`[world.<id>]` 下的平台字段由 [QQ](../../plugins/ema-world-qqbot/src/config.ts)、[B 站](../../plugins/ema-world-bilibili/src/config.ts)、[Web](../../plugins/ema-world-web/src/config.ts) 或[内置频道](../../packages/ema-penguin/src/channel-world.ts)各自解释；缺少某个 World 的表不影响其他 World 启动。

| 归属 | 默认位置 | 负责的记录 |
| --- | --- | --- |
| 插件 | `config.toml` 所在目录 | 解析语音设置不加载语音引擎。工坊保存时[加锁后重读并更新对应配置段](../../packages/ema-penguin/src/project-write.ts#L112) |
| 角色 | `personas_dir/<角色 ID>/`，默认为插件下的 `personas/` | 角色定义、对话、记忆和预算，不按频道拆分 |
| 生活现场 | 插件下的 `actors/<角色 ID>/` | `state/` 存现场和行动，`spaces/<角色路径摘要>/` 绑定私有空间 |
| 世界 | `world.data_dir`，默认 `worlds/` | 收件队列、权限、平台消息和媒体。[`parseWorldSettings`](../../packages/ema-world/src/settings.ts) 以配置文件所在目录为基准解析 `[world.<id>].db_path` 的相对路径；未指定时 [`worldDbPath`](../../packages/ema-world/src/settings.ts) 默认取 `<id>-world.sqlite` |
| Penguin | `app_data_dir` 默认指向项目目录 | `agents/<agentId>/` 下是宿主 Agent 的配置、笔记和追踪，独立于角色目录 |

## 角色正本与整理

[`publishedInstance`](../../plugins/use-ema/src/services/persona-store.ts) 从角色目录的 `.creation.json` 取实例标识。[创建角色](../../plugins/use-ema/src/services/provision-persona.ts#L175)时登记，同名重建不继承旧实例的授权。

| 角色定义与选择 | 谁在何时保存 |
| --- | --- |
| `package.json`、`persona.toml`、`script/*.toml`、`avatar.png` | [创建或修改角色](../../packages/ema-persona/src/card.ts#L186)时写入。训练工具按配置生成数据集、[训练检查点 `trained-checkpoint.json`](../../packages/ema-training/src/unified-cli.ts#L613)和 `AGENTS.md`，不是每轮对话都生成 |
| `origin-taste.json` | [确认出场设定](../../plugins/use-ema/src/services/origin-store.ts#L69)时核对版本并保留最近 8 版 |
| 插件下的 `studio-voices/<角色 ID>-<实例>` | [`studioVoice`](../../plugins/use-ema/src/services/studio-voice.ts) 在选音色时记录语音 ID，改回继承时移除。不含录音或密钥 |

角色目录按需使用 **8 个业务库和 1 个回合锁文件**。[旧档](migration.md#旧会话与回执)、[事务日志](storage.md#运行与退出)、生活现场和世界消息另计。

| 角色目录顶层 | 谁写入什么 | 提交与恢复边界 |
| --- | --- | --- |
| `actor.sqlite` | [`ActorStore`](../../packages/ema-transcript/src/store.ts) 保存对话和会话进度。发言凭[原频道的回执](world.md#qq-来信与主动联系)入档，设备确认不必等角色交谈结束 | 补入旧话时，[游标](actor.md#游标与传输)只记原文位置。带编号的私聊保存[完成回执](storage.md#私聊回执与重试)，重置清除对话但保留防重记录 |
| `cold-archive.sqlite` | 保存认知状态、[场景原文与索引](../../packages/ema-memory/src/archive/store.ts#L273)。[后台整理](memory.md#后台整理与回忆索引)把新场景、索引和整理进度[一并提交](../../packages/ema-persona/src/dreaming/micro-dream.ts#L138) | 失败不发布半份场景，不影响已提交的对话。压缩索引不删原文 |
| `personal-memo.sqlite` | [`EmaPersonalMemoStore`](../../packages/ema-action/src/notebook.ts) 保存用户管理的备忘、待办和书签。不会自动写入角色记忆或触发活动 | [单条更新](../../packages/ema-action/src/notebook.ts#L468)同时检查编号和范围；[列表与汇总](../../packages/ema-action/src/notebook.ts#L496)可在同一读事务中查看 |
| `stickers.sqlite` 与 `stickers/` | [`EmaStickerStore`](../../packages/ema-action/src/sticker-store.ts) 按内容去重，保存用户为角色收藏的表情、标签和备注。浏览[公开图录](../../plugins/use-ema/src/routes/hub-sticker-surf-routes.ts#L34)不加入收藏，收藏不触发发图 | 导入外部图片时[先写文件再插入索引](../../packages/ema-action/src/sticker-store.ts#L268)，中断可能留下未索引图片。目录也可含手动加入的原件，重扫不能还原全部备注 |
| `activities.sqlite` | [`EmaActivityStore`](../../packages/ema-action/src/delivery-store.ts) 按联络路线记下来信时间和主动投递。宿主另读[未完事项和旧日记](../../plugins/use-ema/src/services/activity-archive.ts#L109) | [旧排期](migration.md#兼容路径的删除条件)只可查看或取消，不会到点唤醒角色 |
| `places.sqlite` | World 解析[去处设置](../../packages/ema-world/src/reading/options.ts#L34)与[阅读兴趣](../../packages/ema-world/src/reading/options.ts#L82)，按浏览范围保存[订阅和偏好](../../packages/ema-world/src/reading/places.ts#L138)。[公共书架](world.md#公共书架)只收[来自指定站点的 HTTPS 网址](../../packages/ema-world/src/reading/discovery.ts#L27)，[更新缓存](../../packages/ema-world/src/reading/discovery.ts#L107)时按规范网址替换同址条目，每源至多 24 条，仅用 72 小时内的内容 | [翻阅记录](../../packages/ema-world/src/reading/shelf-store.ts#L110)只留时间、内容标识与先后关系，写入时保留 90 天内最近 6000 条。记录失败仍可翻开，不能凭历史还原摘录 |
| `budget.sqlite` | [`getOrCreateBudgetLedgerForPersona`](../../plugins/use-ema/src/services/budget-ledger.ts) 管理本地账本。[私聊用量](../../plugins/use-ema/src/studio-chat.ts#L98)归发起请求的实例，不能记到同名的新伙伴。[外部来信与延迟提醒](../../plugins/use-ema/tests/world-dispatch.spec.ts#L116)、[关联回忆](../../plugins/use-ema/src/services/memory-reader.ts#L31)和[后台整理](../../plugins/use-ema/src/services/companion-lifecycle.ts#L154)直接记账。[首次查询](../../plugins/use-ema/src/routes/world-budget.ts#L230)也可能建库 | D0 归档、D1 压缩按[每次调用返回的用量](../../packages/ema-persona/src/dreaming/micro-dream.ts#L98)记到原实例，不以摘要采纳为前提。日、月预算用 [`localClock`](../../packages/ema-budget/src/local-clock.ts) 按[预算时区](../../packages/ema-budget/src/index.ts#L533)划分。自主活动先[核额并预留](../../packages/ema-budget/src/index.ts#L246)，中断可留下预留额。账面费用是估算，并非平台账单 |
| `trajectory.sqlite` | [`noteTurn`](../../plugins/use-ema/src/services/trajectory-store.ts) 记时间、路线摘要和工具尝试，不存聊天全文 | 写入和清理在同一事务内，按结束时间保留 90 天内最近 6000 条。轨迹漏记不回滚聊天 |

**同一网址不一定是同一页。** 书架按[来源、规范网址、标题和摘录](../../packages/ema-world/src/reading/discovery.ts#L123)区分页面。同址改标题或摘录就算新页，只改署名不算。同一浏览范围内，目录可显示[上次翻开的时间](../../packages/ema-world/src/reading/discovery.ts#L240)。同日再打开，足迹也可显示「再次翻开同一条摘要」；周统计的[跨日重访](../../plugins/use-ema/src/services/trajectory.ts#L112)只计跨过服务端本地自然日的重访，还包括其他探索。

**一次事务只保证其中的写入一起生效。** [主动投递记录](../../packages/ema-action/src/delivery-store.ts#L228)按世界、频道、范围和平台消息号防重。[日限额按角色统计，冷却与未回复次数按路线核对](../../packages/ema-action/src/delivery-store.ts#L122)。账本既不安排下一次联系，也不能代替聊天原文。

**持久性取决于写入方式。** [冷档](../../packages/ema-memory/src/archive/verbatim.ts#L47)、[活动](../../packages/ema-action/src/delivery-store.ts#L28)、[备忘](../../packages/ema-action/src/notebook.ts#L358)、[贴图](../../packages/ema-action/src/sticker-store.ts#L212)和[预算](../../packages/ema-budget/src/index.ts#L47)显式启用预写日志（WAL）。活动库还设置 `synchronous=NORMAL`：应用进程崩溃后可以恢复已提交的事务，断电或系统崩溃则可能丢失最近的提交。

**分库的取舍。** 整理、预算和轨迹各自提交，不与对话一起回滚。不同库不争用同一把 SQLite 写锁，但各有连接、索引与日志。宿主复用[投递存储](../../plugins/use-ema/src/services/companion-runtime.ts#L79)，轨迹库每次写完就关闭。备忘查询只读[快照](../../plugins/use-ema/src/routes/hub-memory-memo-routes.ts#L165)；[修改备忘](../../plugins/use-ema/src/routes/hub-memory-memo-routes.ts#L143)和[操作收藏](../../plugins/use-ema/src/routes/hub-sticker-surf-routes.ts#L116)都随请求关闭连接。

## 会话与锁

**回合锁管谁可以推理，短事务管哪些记录一起生效。** [复用模型会话](actor.md#游标与传输)时，[取下旧句柄](../../packages/ema-actor/src/session.ts#L137)和随提交写回分属两次短事务。等待模型或平台时不占用 `actor.sqlite` 的写锁。

[外部发言](actor.md#提交与回执)按世界、频道和平台消息号防重，不能跨重置写入。一个角色会话可有多轮，一轮可多次 `post`。[同一次发送](../../packages/ema-actor/src/actions.ts#L131)的气泡逐条确认，分批入档：`actorTurn` 标记这批记录的起点，后续气泡用 `actorPost` [指回首批](../../packages/ema-transcript/tests/actor-store.spec.ts#L116)。[会话库](../../packages/ema-transcript/src/store.ts#L246)只返回实际追加的记录位置，[独立设备](../../plugins/use-ema/src/services/chat-session.ts#L148)的回执即使夹在中间也不归这次发送。首批实际写入可[同时保存本代会话和整理起点](../../packages/ema-transcript/src/store.ts#L249)。收尾时 [`ActorStore.update`](../../packages/ema-transcript/src/store.ts) 才提交会话进度。

| 位置 | 保护范围 | 冲突与恢复 |
| --- | --- | --- |
| 角色目录 `.actor-turn.sqlite` | Actor [按角色排队](../../packages/ema-actor/src/session.ts#L13)，再由[宿主取得独占写入权](../../plugins/use-ema/src/services/chat-session.ts#L38)防止多个实例同时开轮，先取锁再读快照，直到收尾才释放。创建时尚未发布目录，只在进程内排队 | 遇 `SQLITE_BUSY` 等 40 毫秒再试，等待可中止；回合结束时释放 |
| `actors/<角色 ID>/state/writer.sqlite` | [`acquireRuntimeLease`](../../packages/ema-penguin/src/runtime-lease.ts) 在读取检查点前取得独占锁，直至[角色关闭](../../packages/ema-penguin/src/observation.ts#L268)。提交检查点不释放锁 | 启动失败即释放；运行中第二个写入者不能接管，其他连接也不能用这个库查看实况 |

`.actor-turn.sqlite` 只用于互斥；`writer.sqlite` 还负责[恢复现场](storage.md#世界与适配器)，采用[独占模式和 `synchronous=FULL`](../../packages/ema-penguin/src/runtime-lease.ts#L139)，每次[原子更新](../../packages/ema-penguin/src/runtime-lease.ts#L151) `checkpoint` 的唯一一行。关闭连接或进程退出会释放锁，不要删文件解锁。

**写入中断。** 若 `actor.sqlite-journal` 需要回滚，[只读查询可能暂时失败](../../packages/ema-transcript/tests/actor-store.spec.ts#L246)。写入方在预读前调用 [`ActorStore.recover`](../../packages/ema-transcript/src/store.ts)，让 SQLite 先恢复已提交的状态。不要手动删除日志，也不要改读旧档。

[`readSavedChat`](../../plugins/use-ema/src/services/chat-session.ts) 取全量历史时，[`ActorReader.read`](../../packages/ema-transcript/src/reader.ts) 仍要读取和解析全部消息。需要恢复时，[只读旧档](migration.md#旧会话与回执)仅限尚未切换到新库的角色。

**现场旧档。** [`resume.json`](../../packages/ema-penguin/src/runtime-lease.ts#L53) 只用于读取符合条件的旧检查点。首次提交到 `writer.sqlite` 后，缺行或损坏也不回退。见[旧档迁移与截断风险](migration.md#从独立运行时迁移)。

## 私聊回执与重试

**草稿只留在当前页。** 工坊按[机器、项目和伙伴 ID](../../plugins/ema-studio/studio/state.ts#L54)分别暂存草稿和待确认的消息。[重试](../../plugins/ema-studio/studio/chat.ts#L56)只向原机提交同一条消息和编号。已发送的消息和回执也保存在原机。

本地房间的「换房间」会暂存[按伙伴分开的输入](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L253)。未选伙伴时写的草稿可在第一次选人后接着写；若已写过给这位伙伴的草稿，优先恢复那一份。刷新、关页或进入配对实况都不会带入这些文字。只有提交后才涉及回执。

[`privateTurn`](../../plugins/use-ema/src/routes/chat.ts) 按角色、来源、项目和 `turnId` 区分请求。工坊 `/persona/chat` 带 `projectId` 和 `turnId` 时用 `webui:<项目>`，只查工坊消息。独立 Room 通过 `/persona/chat/receipt`、[本机配对 Room](../../plugins/use-ema/src/children.ts#L66) 直接调用同一[回执处理器](../../plugins/use-ema/src/routes/chat.ts#L17)。两者都用 `studio:<项目>`，可恢复 `hd0:room` 或旧 `studio:chat` 的消息对。旧式无编号请求不写回执。

[`turnReceipt`](../../plugins/use-ema/src/services/turn-receipts.ts) 在 `actor.sqlite` 中只存键摘要、请求指纹、阶段和时间，不存正文，也不按年龄删除。同号重试不另建记录，指纹冲突不执行。

**先查旧答复，再认领编号。** 发送时，[`ActorStore.turn`](../../packages/ema-transcript/src/store.ts) 在[同一事务](../../plugins/use-ema/tests/turn-receipts.spec.ts#L113)里查找相邻的私聊消息对，必要时认领新编号。只有认领成功的一方执行，不持锁等待模型。[私聊成功](../../packages/ema-actor/src/world.ts#L75)时，来信、答复（可为空）、游标和 `done` 在同一事务内生效。认领后若进程中断，模型或平台可能已处理请求，不能据此重发。

[断线回查](actor.md#中断与恢复)只读不认领。回执、消息对和工坊需要的对话记录都来自[同一份快照](../../packages/ema-transcript/src/store.ts#L155)。重置不会把旧答复接到新对话里。旧档已有[相邻的来信和答复](../../plugins/use-ema/src/routes/chat.ts#L133)时，即使回执仍为 `claimed` 也可恢复。

- **重置后**，[`ActorStore.reset`](../../packages/ema-transcript/src/store.ts) 将 `claimed` 改为 `failed`。`done` 对应的消息对已清除时返回 `retired`。保留凭据的编号仍能防重，只有消息、没有凭据的旧对话不能。
- **只有认领记录时**，本进程仍在执行或认领未满 150 秒，查询返回 `working`；否则返回 `uncertain`。这不是清理期限。[失败或结果未明](../../plugins/use-ema/tests/turn-receipts.spec.ts)都不自动重试。
- **已有库为空、缺表或损坏时**，无法确认是否已经执行，回执查询返回 `uncertain`。先停写核查，不删库重试。

## 世界与适配器

**生活现场。** [`ActorHost.binding`](../../plugins/use-ema/src/services/actor-host.ts) 核对实例、目录和授权。下表路径相对 `actors/<角色 ID>/`。同一个文件名 `trajectory.sqlite` 在这里记录**行动及其结果**，在角色目录记录**回合与工具摘要**，两者不能互换。

| 位置 | 谁在何时写入 | 恢复边界 |
| --- | --- | --- |
| `owner.json`、`spaces/<摘要>/grant.json` | 分别保存实例与启用状态、角色路径与现场来源。首次托管时[一同发布](../../plugins/use-ema/src/services/actor-host.ts#L328)，此后启停只更新 `owner.json` | 路径、项目或实例不匹配时不接入 |
| `state/writer.sqlite` | 没有住处时，[`ObservationClock.persist`](../../packages/ema-penguin/src/observation.ts) 只提交角色进度和时钟，不覆盖原来的物理状态。接入 HD0 时，[`ResidentRuntime.persist`](../../plugins/ema-world-room-hd0/resident/service.mjs) 在同一事务中保存现场与书签 | HD0 恢复[一天内最近四条已展示的台词和上次床边动作](../../plugins/ema-world-room-hd0/resident/service.mjs#L100)，不补演未确认的回应。有轨迹却缺检查点时[拒绝启动](../../plugins/ema-world-room-hd0/resident/service.mjs#L40) |
| `state/trajectory.sqlite` | [`Journal`](../../plugins/ema-world-room-hd0/resident/journal.mjs) 在 `rounds` 里按步记行动，`execution` 只存本步回执；Room 的 `plan_receipts` [按回执编号去重](../../plugins/ema-world-room-hd0/resident/journal.mjs#L363) | 同一秒发生的两次动作分开记，收到同一编号只记一次。[没有编号的旧记录](migration.md#旧会话与回执)保留原规则。打开及运行中按 30 天清理 |
| `outside-grant.json`、`spaces/<摘要>/shared-access.json` | 前者只在[接管旧实例](../../plugins/use-ema/scripts/adopt-resident.mjs#L97)时可带入已有外部联系授权；后者由宿主的 [`sharedAccess`](../../plugins/use-ema/src/services/shared-turn.ts) 读取 | 运行时不因收到来信就签发授权 |
| `spaces/<摘要>/shared-moments.json` | 角色[记下邀请、时段或回应](world.md#qq-来信与主动联系)后[加锁、复验授权再替换](../../plugins/use-ema/src/services/shared-turn.ts#L50)，最多 12 组，每组至多 6 次状态 | [`sharedRecall`](../../plugins/use-ema/src/services/shared-turn.ts) 只看最近 7 天有更新的记录，一次最多取 3 组 |
| 同一空间的 `inbox.sqlite` | [主动修改接收方式](../../packages/ema-cognition/src/inbox-store.ts#L108)才写设置。此前兼读[旧 `inbox-mode.json`](../../packages/ema-cognition/src/inbox-store.ts#L62)。[收件回执](../../packages/ema-cognition/src/inbox-store.ts#L117)只记阶段、时间和尝试次数等，不存正文 | 设置不授予发言权，收件也不证明送达。写入时清理入队已逾 30 天的回执 |

**一份角色存档，按住处分开现场。** [读取检查点](../../packages/ema-penguin/src/runtime-lease.ts#L104)时，角色时钟始终接续；只有选中的住处能读回自己的现场。HD0 的 `awaySince` 只记[确认离开](perception.md#时效与断线)的时间，不保存可继续用的来访许可。

读旧检查点时，先在内存中[把旧现场归给 `hd0`](../../packages/ema-penguin/src/runtime-lease.ts#L78)。没有住处时，[更新角色](../../packages/ema-penguin/src/runtime-lease.ts#L183)会在 `actor` 列按住处分开专属笔记，不改 `world` 列；首次保存现场才将旧物理进度写入 [`hd0` 独立槽](../../packages/ema-penguin/src/runtime-lease.ts#L169)。`readRuntimeCheckpoint` 保留原有字段，不保证旧程序能读回新布局。

**短判断记[接单时间](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L363)（`pulseSlots`），不等答复。** 观察中用到了牵挂或经历，就另记相应的编号和有效期（`attended`）。有新记录，接单时就[尝试写入检查点](../../plugins/ema-world-room-hd0/resident/service.mjs#L340)。写入失败不取消任务，正常收尾时再写。重启后按已保存的时间计算[剩余次数](attention.md#常规观察与短判断)，不重放暂存的变化和通知。

**书签与书分开。** HD0 [随现场保存](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L111)版本、阅读位置、行内进度和页末状态。纸书的书签归 `habitat.marks`，电子书按版本记入 `bookmarks`，不存章节正文。只有[旧检查点缺少书签字段](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L80)时才读 `state/reader/marks.json`。恢复时若[章节打不开或版本变化](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L91)，保留原位，不把旧进度套在新版上。旧档标有电子书版本却只找到[不同版本的空书](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L102)时，现场停止恢复，保留原档。

**观察按轮记，行动按步记。** 推理前，[同一次写入](../../plugins/ema-world-room-hd0/resident/journal.mjs#L422)为首步分配编号，记下[可见的事实](../../plugins/ema-world-room-hd0/resident/journal.mjs#L36)和召回，不预列所有可能的动作。各步的 `turn` 指向首行，不复制观察。宿主在[保存现场后记录动作的开始或即时结果](../../plugins/ema-world-room-hd0/resident/service.mjs#L157)。收尾时，[一次事务](../../plugins/ema-world-room-hd0/resident/journal.mjs#L138)写入各步共同的任务结局。重启时未收尾的任务记为中断；已开始的家务仍按[原动作编号和起止时间](../../plugins/ema-world-room-hd0/tests/memory-trajectory.check.mjs#L84)接收一次终态。

`writer.sqlite` 和 `trajectory.sqlite` 没有跨库事务。动作完成时若轨迹库被占用，[原记录仍是「已开始」](../../plugins/ema-world-room-hd0/resident/journal.mjs#L367)。下次发布或重启只补记结果，不重做动作。依据是检查点里的[最后一次回执](../../plugins/ema-world-room-hd0/resident/service.mjs#L159) `dwelling.last`。缺少回执的结果保留未知；只有读取旧格式时，才按[旧档的前后状态](../../plugins/ema-world-room-hd0/tests/memory-continuous.check.mjs#L40)核实行动。

**历史来自回执，当前状态来自正在运行的现场。** 宿主[核对角色和授权](../../plugins/use-ema/src/services/actor-host.ts#L260)，从[只读轨迹库](../../plugins/ema-world-room-hd0/resident/journal.mjs#L82)取最近 72 小时内已知的结果。写入尚未提交时[只看到此前已提交的行](../../plugins/ema-world-room-hd0/tests/memory-continuous.check.mjs#L199)；遇到独占锁不等解锁。暂停后，先[以只读方式核对检查点](../../packages/ema-penguin/src/runtime-lease.ts#L113)，来源与授权一致才能取历史；[当前状态](../../plugins/ema-world-room-hd0/resident/managed.mjs#L60)和设备权限不从旧档恢复。历史和实况不再另写 `episodes.json` 或 `experience.json`。见[记忆的覆盖范围](memory.md#当前覆盖)。

**实况不经文件转发。** Room 通过[现场连接](boot.md#打开与关闭房间)订阅[按权限裁剪的画面](../../plugins/ema-world-room-hd0/src/room-watch.ts#L30)。断线后不能从上一帧推断当前状态；连接期间即便很久没有变化，也不靠读写 `now.json` 维持实况。

**消息和外部世界。** 路径默认相对 `world.data_dir`。[适配器启动](../../plugins/use-ema/src/world-main.ts)时按配置选库。插件取用共享存储接口才打开 `<id>-world.sqlite`；Web、B 站自管主库，另取用共享接口时才开 `<id>-plugin-store.sqlite`。

| 数据 | 写入、保留与恢复 |
| --- | --- |
| `input-batcher.sqlite` | [`SimpleEmaInputBatcher`](../../packages/ema-cognition/src/input-batcher.ts) 按世界和消息号防重，[不同世界同号](../../packages/ema-cognition/tests/input-batcher.spec.ts#L15)各自独立。[补附件](world.md#事件与来信)还要核对频道，且原消息仍在等候组批。清理只删创建逾一小时且已完成的记录 |
| `access/grants.sqlite` | [`AccessStore`](../../packages/ema-world/src/access-store.ts) 按账号、项目、World、提供方和范围保存授权决定。[编号相同也不能覆盖另一项授权](../../packages/ema-world/src/access-store.ts#L51)。拒绝或撤回后须先[重置](../../packages/ema-world/src/world-access.ts#L229)才能重新授权。工坊另表保存[修改回执和已读进度](../../plugins/use-ema/src/services/studio-receipts.ts#L55)、[私聊模型选择](../../plugins/use-ema/src/routes/studio-model.ts#L48)，按配置、项目和账号隔离，不授予权限或改变项目默认模型 |
| `channel-world.sqlite` | [`PenguinChannelWorld`](../../packages/ema-penguin/src/channel-world.ts) 保存[已见消息编号、频道和登记时间](../../packages/ema-penguin/src/channel-world.ts#L201)，丢失后可能重复处理。正文只在进程里[保留最近 200 条](../../packages/ema-penguin/src/channel-world.ts#L309) |
| `qqbot-world.sqlite` | [`SqliteWorldStore`](../../packages/ema-world/src/worlds/sqlite-store.ts) 存消息、回复窗口、观察与每日额度。写入时清同频道过期窗口及超过 24 小时的观察记录，不按此期限删消息 |
| `web-world.sqlite` | [Web 聊天室](world.md#世界与适配器)保留消息和事件。工坊与 Room 新私聊不再写副本；[旧索引仍可查](../../plugins/ema-world-web/tests/web-world.spec.ts#L735)，升级不回收这部分空间。[`WebWorldStorage.deleteSession`](../../plugins/ema-world-web/src/web-storage.ts) 只删会话，不删事件和索引 |
| `bilibili-world.sqlite` | [`BilibiliSocialStore`](../../plugins/ema-world-bilibili/src/world-social-store.ts) 存社交内容与已见事件；内存去重上限不限制磁盘占用 |
| 登录与连接 | QQ 密钥可由 `app_secret_file` 指定，也可能[直接写在插件配置里](../../plugins/ema-world-qqbot/src/settings.ts#L47)。B 站的 [`bilibili-profile/`](../../plugins/ema-world-bilibili/src/index.ts#L78)、[登录文件](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L192) `bilibili-cookies.json`、`bilibili-storage-state.json` 和二维码与社交库分开。不要公开这些文件 |
| `media-scratchpad/`、`surf-cache/` | 空闲或只收文字时不建附件目录。[首次存取](../../packages/ema-cognition/src/media-scratchpad.ts#L224)才打开 `index.sqlite`。保存时 [`EmaMediaScratchpad.prune`](../../packages/ema-cognition/src/media-scratchpad.ts) 按最后访问时间和容量清理 `orig/`、`preview/`（默认 7 天、500 MiB），保护当前项。[浏览图片](../../packages/ema-world/src/reading/surf-feeds.ts#L502)另按内容去重，单张限 5 MiB，无同等总限额 |
| `real-world/settings.json`、VRC | 现实适配器[覆盖保存设置](../../plugins/ema-world-real/src/broker.ts#L96)。[`VrcWorld`](../../plugins/ema-world-vrc/src/vrc.ts) 的连接状态不证明聊天已归档 |

**收件箱里的「完成」不代表送达。** 回复和[来信世界的动作](world.md#世界与适配器)共用一批来信。交出前，宿主先[标为 `handoff`](../../packages/ema-cognition/src/input-batcher.ts#L273)，[写不成就不发](../../plugins/use-ema/tests/world-dispatch.spec.ts#L180)。[重开收件箱](../../packages/ema-cognition/src/input-batcher.ts#L130)会重排仍在处理的 `batched`，把 `handoff` 结为完成。即使记下交接、尚未发出就停机，也不自动重发。平台确认和本地入档并非一次事务，可能已经发出却没留下原文。

**重启后的设备投递。** HD0 在 [`ResidentRuntime.attach`](../../plugins/ema-world-room-hd0/resident/service.mjs) 中取消尚未提交的设备操作（`cancelled`），把提交中断的操作标为结果未明（`uncertain`）。两者都不补发，平台确认后本地归档失败也不补发。

## 用户设备

清理浏览器数据不会移除 Windows 配对安装，清除插件目录也不会清除浏览器里的数据。

| 位置 | 写入与边界 |
| --- | --- |
| Room 与工坊的 IndexedDB | Room 的 [`ema-rooms/installed`](../../plugins/ema-world-room/workbenches/room/ui/library.mjs#L7) 按浏览器来源和项目保存 `.ema-room` 与外观副本，不复制内置示例。[直接打开 HD0 原文件或目录](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L272) 不写入这个库。工坊的 [`ema-portrait-v1/roles`](../../plugins/ema-studio/studio/portrait.ts#L98) 保存模型与纹理。开启本地拍照时，[照片和开关](../../plugins/ema-world-room/runtime/client/life-photos.mjs#L11)按浏览器来源和角色隔离，最多 24 张 |
| 浏览器本地存储 | 工坊在 [`sessionStorage`](../../plugins/ema-studio/studio/personas.ts#L95) 按工作台路径记住当前选择，恢复远端对话时[重新核对名单](../../plugins/ema-studio/studio/personas.ts#L558)；[`localStorage`](../../plugins/ema-studio/studio/teacher-session.ts#L69) 记 Teacher 会话号。Room 可在本机保存[语音开关](../../plugins/ema-world-room/runtime/client/voice-choice.mjs#L15)和[灯光、便笺等场景状态](../../plugins/ema-world-room/runtime/scene/home.mjs#L59)，不替代宿主检查点 |
| 配对房间[本地发件箱](../../plugins/ema-world-room/runtime/client/boot.mjs#L417) | 用 `localStorage` 或 `sessionStorage` 至多保留[两条已提交的文字、编号和时间](../../packages/ema-world/src/turn-delivery.ts#L57)，用于断线回查，不存草稿。只有确认未送达，才可在[提交后 15 分钟内](../../packages/ema-world/src/turn-delivery.ts#L43)补发原文，不延续现场许可 |
| Windows `%LOCALAPPDATA%/EMA/` | [配对工具](../../plugins/ema-world-room/tools/pair.mjs#L121)写 `Rooms/device.json`、`HD0-Visit/<访问 ID>/room.json.workbench` 和 `installed/` 下的住客外观。新配对记录[场景原件的路径和摘要](../../plugins/ema-world-room/runtime/server/penguin.mjs#L24)，请保留原件。旧配对沿用 `installed/world.ema-room`。连接地址由 `room.json` 提供 |

## 运行与退出

- **宿主追踪。** `server.lock`、`api-token` 用于连接 Penguin。项目追踪 `agents/<agentId>/traces/<日期>/*.jsonl` 不能替代聊天档。子进程输出由启动者决定是否保存。
- **Agent 目录。** [`compileAndSyncPersonaDetails`](../../plugins/use-ema/src/services/persona-sync.ts) 在 `agent_state/` 同步 `AGENTS.md`、技能和 `system_config.yaml`。[角色工具接入](../../plugins/use-ema/src/services/penguin-tools.ts#L84)只维护自己的 MCP 配置。`config.toml` 可含 Agent 独立配置；工坊把[用户笔记](../../plugins/use-ema/src/routes/archive-backup.ts#L260)另写成 `memory/user/*.md`，不能将整个目录视作缓存。
- **临时文件。** 配置[先写临时文件再替换](../../packages/ema-penguin/src/project-write.ts#L67)。配置锁的[30 秒陈旧期](../../packages/ema-penguin/src/project-write.ts#L21)不适用于其他锁。SQLite 的 `-journal`、`-wal`、`-shm` 可能参与事务与恢复，应与主库一并保护。见[资源与退出](resources.md)。
- **创建与恢复。** 角色目录旁的 `.new-…`、`.creating-…` 用于创建；`.restore-…`、`.restore-agent-…` 分别在角色和宿主 Agent 的父目录暂存恢复数据。中断后先核对实例发布状态与在途请求。
- **便携快照。** [`exportBackup`](../../plugins/use-ema/src/routes/backup-snapshot.ts) 导出角色定义、认知状态及部分活动、备忘和笔记。认知状态和可选冷档从[同一份快照](../../plugins/use-ema/src/routes/backup-snapshot.ts#L112)读取，认知状态上限 2 MiB，冷档上限 500 个场景、3 MiB，超出即拒绝。恢复到新角色时[一并写入](../../plugins/use-ema/src/routes/backup-snapshot.ts#L253)。不含浏览指引、书架缓存与翻阅记录，也不能完整恢复聊天、现场、授权、世界、预算和宿主状态。

## 旧档和开发输出

- 旧 `dream-telemetry.jsonl` 不再写入。查看预算不从该文件补记历史消耗。
- [`ActorHost.paths`](../../plugins/use-ema/src/services/actor-host.ts) 仅在新运行目录不存在、旧 `life/<角色 ID>/owner.json` 存在时沿用旧目录。显式接管时按 HD0 的[安装绑定](../../plugins/ema-world-room-hd0/resident/identity.ts)核对旧实例，[保留原路径](../../plugins/use-ema/src/services/actor-host.ts#L212)：`~/.local/share/<原实例>/state/` 与 `~/.local/share/ema/actor-spaces/`，不复制成第二份现场。
- 旧实例的[安装书目](../../plugins/ema-world-room-hd0/runtime/reading-habitat.mjs#L83)和 [`state/shelf/` 中的原书与版本信息](../../plugins/ema-world-room-hd0/runtime/reading-library.mjs#L27)是阅读所需原件，不能从书签还原。
- 旧独立实例的 [Room 取景](../../plugins/ema-world-room-hd0/src/private-lens.ts#L38) 由 HD0 [读写已有的 `energy.sqlite`](../../plugins/ema-world-room-hd0/resident/energy.ts#L30)，缺库不新建，也不改用角色账本。用量超过预估时仍由 [`Energy.settle`](../../plugins/ema-world-room-hd0/resident/energy.ts) 按实结算；用量不明时保留预留额。余额不足会拒绝下次取景，撤回授权后不返回观察结果。
- Room 开发示例手动保存视角时写工作目录下的 `.ema/room/local-spot.json`，不参与正式现场恢复。
- 构建目录、测试输出和历史发布包另计，保留仍被安装引用的产物及唯一实验结果。
