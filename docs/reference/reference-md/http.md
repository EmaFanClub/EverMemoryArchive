# HTTP 路由

Penguin 按插件前缀选择处理器，再用相对路径和请求方法找到具体操作。下表列出源码中可以注册的路径；是否已启用取决于本机安装和配置。

## 插件前缀

[HttpModule.routes](slots/HttpModule.routes.md) · [World：观察、行动与回执](world.md)

| 模块 | 挂载前缀 | 宿主认证 | 顺序 | 贡献标识 | 绑定 |
| --- | --- | --- | --- | --- | --- |
| [UseEmaPlugin](modules/UseEmaPlugin.md) | `/api/ema/mcp` | none | 8 | `UseEmaRoutes.mcp` | [@Bind · mcp](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L262) |
| [UseEmaPlugin](modules/UseEmaPlugin.md) | `/api/plugins/@penguinharness/use-ema` | user | 69 | `UseEmaRoutes.routes` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L261) |
| [EmaRoomPlugin](modules/EmaRoomPlugin.md) | `/api/plugins/@penguinharness/ema-world-room` | user | 69 | `EmaRoomRoutes.routes` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/index.ts#L42) |
| [EmaRealWorldPlugin](modules/EmaRealWorldPlugin.md) | `/api/plugins/@penguinharness/ema-real-world` | user | 69 | `EmaRealityRoutes.routes` | [@Bind · routes](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L86) |

[`createActorMcp`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp.ts#L11) 只把 `POST /api/ema/mcp` 交给 MCP SDK。请求的 `Host` 必须是回环地址，且不能带 `Origin`。表中的 `none` 表示不走工坊的用户认证。

[角色工具](interfaces/ActorTool.md)固定为发言、行动和回忆。增删 World 不改变工具名和参数结构，只改变本轮提供的对象与选项。

[`ActorActions.call`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L94) 先核对本轮提供的引用，再核对同一会话[主任务正在执行的工具调用](interfaces/PenguinRunningTools.md)。工具名和完整参数必须一致。同一任务按调用编号分别受理，每个编号只用一次。排到执行时还要确认任务和调用仍然有效。

## 角色的对外发言

[`post({to,messages})`](interfaces/PostInput.md) · [`mcp__ema__post`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp.ts#L27)

工坊私聊、Room 和 QQ 都要显式调用 `post` 才能发言。任务结束时的普通文字是角色的私语，不会自动发给对方。

`to` 指向本轮可达的对象。回复原频道、向来访者说话、[主动联系 QQ 群](world.md#qq-来信与主动联系)各用对应的引用。World 负责使用设备，客户端负责台词的声音表现。

`messages` 至少包含一段非空正文。工坊和 Room 私聊每轮接受一次发言，多段用换行合成一句台词。QQ 回复逐条发送。观察中向来访者说话或主动联系 QQ 群，每个对象只收一条。`queued` 只表示排队，发言以[实际回执](actor.md#提交与回执)为准。

## 现场行动与回忆

[`act({choice})`](interfaces/ActInput.md) · [`mcp__ema__act`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp.ts#L31)

`choice` 指向本轮的一项[具体行动](interfaces/Choice.md)。记录指定时段的邀请、记下对方的回应、放大看一处细节，各有自己的引用。记录邀请不能代替发言。

居住场景的行动回执中，`started` 表示开始，`completed` 才表示完成。若回执包含 `choices`，这是按行列出的选项文本，每行是 `choice: 引用 说明`。旧引用随之失效，即使新文本为空也一样。若列出「查看刚才行动的进展」，用它的新引用查询，不必重复执行。

[`recall({from,query})`](interfaces/RecallInput.md) · [`mcp__ema__recall`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp.ts#L35)

`from` 指向本轮的回忆来源，与收件对象 `to` 无关。没有收件对象也能回想。`query` 填关键词或记得的一段原话。忽略大小写和空白后按连续文字匹配，不分词，也不做语义搜索。例如「约定 第三章」匹配不到「约定明天读第三章」。 [近期对话与主动回想](memory.md#近期对话的选取)

## Studio 与工坊

工坊管理接口挂在 `/api/plugins/@penguinharness/use-ema`，使用 Penguin 用户认证。下表列出相对路径。`GET /persona/chat` 读取角色会话，`POST /persona/chat` 发送消息或重置。工坊私聊带 `turnId` 时，可用原编号和原文重试。对应模块： [UseEmaPlugin](modules/UseEmaPlugin.md)

`POST /persona/chat/receipt` 供 Room 使用。`send` 提交带编号的消息，`status` 只查结果，不会重发。两个入口按角色、来源和项目分别核对编号。 [私聊回执与重试](storage.md#私聊回执与重试)

菜单与 Ema 提议共用[工坊编辑器](boot.md#入口对照)。编辑提交到各自的业务接口，`/studio/receipts` 只管理提议、结果和摘要回执。它与对话模型、音色和自主活动设置都要求桌面或密码登录的管理员身份。

| 相对路径 | 方法 | 分派或处理器 |
| --- | --- | --- |
| `/` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L162) |
| `/health` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L162) |
| `/presets` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L185) |
| `/agents` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L198) |
| `/generate-agent` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L207) |
| `/install-personality` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L231) |
| `/quick-setup` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L255) |
| `/models` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L281) |
| `/persona-cards` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L306) |
| `/persona/import` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L315) |
| `/personas` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L360) |
| `/persona` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L369) |
| `/persona/create` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L395) |
| `/persona/profile` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L404) |
| `/persona/update` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L415) |
| `/persona/avatar` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L435) |
| `/persona/append-line` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L449) |
| `/persona/story` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L449) |
| `/persona/train` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L474) |
| `/persona/qq-screen` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L494) |
| `/persona/chat/receipt` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L501) |
| `/persona/chat` | GET | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L525) |
| `/persona/chat` | POST | [module.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L543) |
| `/persona/archive` | GET | [archive-backup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/archive-backup.ts#L67) |
| `/persona/trajectory` | GET | [archive-backup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/archive-backup.ts#L67) |
| `/persona/archive/memory-edit` | POST | [archive-backup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/archive-backup.ts#L189) |
| `/persona/archive/open-loop` | POST | [archive-backup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/archive-backup.ts#L386) |
| `/persona/memory` | POST | [archive-backup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/archive-backup.ts#L461) |
| `/persona/artifact` | GET | [archive-backup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/archive-backup.ts#L594) |
| `/persona/backup` | GET | [backup-snapshot.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/backup-snapshot.ts#L97) |
| `/persona/backup/restore` | POST | [backup-snapshot.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/backup-snapshot.ts#L340) |
| `/world-config` | GET | [world-budget.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-budget.ts#L46) |
| `/world-config` | POST | [world-budget.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-budget.ts#L167) |
| `/budget` | GET | [world-budget.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-budget.ts#L601) |
| `/budget` | PUT / POST | [world-budget.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-budget.ts#L656) |
| `/budget/approvals/:id` | POST | [world-budget.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-budget.ts#L678) |
| `/settings/voice` | GET / POST | [`voiceSetup`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/voice-setup.ts#L19) |
| `/desktop/vrc` | POST | [`createVrcDesktop`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/vrc-desktop.ts#L19) |
| `/access/worlds` | GET / POST | [`worldAccessRoute`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-access.ts#L6) |
| `/studio/receipts` | GET / POST | [`studioReceipts`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/studio-edits.ts#L44) |
| `/persona/model` | GET / POST | [`studioModel`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/studio-model.ts#L22) |
| `/persona/tone` | GET / POST | [`studioActorSetting`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-settings.ts#L72) |
| `/persona/activity` | GET / POST | [`studioActorSetting`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-settings.ts#L72) |
| `/persona/voice` | POST | [`createUseEmaRoutes`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes.ts#L46) |
| `/persona/origin-taste` | GET / POST | [`originRequest`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/origin-store.ts#L46) |

## Room 与 Real World

这两组管理请求各用本插件的前缀。Room 的 `/status` 查询本机配对，`/open` 在房间就绪后返回访问地址。现实世界插件（Real World）供所有者查询状态、搜索城市和配置数据源。跨世界访问由工坊的 `/access/worlds` 审批。

| 插件 | 相对路径 | 方法 | 分派 |
| --- | --- | --- | --- |
| Room | `/status` | POST | [device.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/device.ts#L70) |
| Room | `/open` | POST | [device.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/device.ts#L70) |
| Real World | `/state` | GET | [admin.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/admin.ts#L17) |
| Real World | `/configure` | POST | [admin.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/admin.ts#L24) |
| Real World | `/search` | POST | [admin.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/admin.ts#L25) |

## World 路由约定

下列 `/world/` 路径也接在工坊插件前缀后。宿主路由器先处理请求，没有匹配时才通过进程间通信（IPC）转给 World 子进程。`:id` 表示路径参数，`*` 表示处理器继续解析余下的路径。路由入口： [`createUseEmaRoutes`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes.ts#L46)

## World 子进程 · Hub 与内建通道

WorldHub 汇总宿主和世界适配器登记的路由。内建频道可查消息；启用 VRChat 适配器后还可查它的连接状态。

| 注册路径或分派前缀 | 源码 |
| --- | --- |
| `/world/routes` | [world-hub.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-hub.ts#L139) |
| `/world/channel/*` | [penguin-channel-world.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/worlds/penguin-channel-world.ts#L212) |
| `/world/vrc/status` | [vrc.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/worlds/vrc.ts#L68) |

## Penguin 宿主 · 认知、记忆与素材

宿主用 `/world/pending` 查询待处理的来信。`GET /world/memory/scenes` 列出记忆索引，`epoch` 展开一个时期包含的场景，`scene` 按场景编号从原文档案读取回合，不依赖索引可读。

| 注册路径或分派前缀 | 源码 |
| --- | --- |
| `/world/defer` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L84) |
| `/world/pending` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L121) |
| `/world/dream/status` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L174) |
| `/world/activity/status` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L175) |
| `/world/dream/trigger` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L177) |
| `/world/senses/status` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L266) |
| `/world/activity/tick` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L278) |
| `/world/schedule` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L322) |
| `/world/budget/status` | [hub-cognitive-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-cognitive-routes.ts#L488) |
| `/world/memory/context` | [hub-memory-memo-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-memory-memo-routes.ts#L103) |
| `/world/memory/scenes` | [hub-memory-memo-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-memory-memo-routes.ts#L104) |
| `/world/memory/scene` | [hub-memory-memo-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-memory-memo-routes.ts#L105) |
| `/world/memory/epoch` | [hub-memory-memo-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-memory-memo-routes.ts#L106) |
| `/world/personal/memos` | [hub-memory-memo-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-memory-memo-routes.ts#L108) |
| `/world/personal/memos/:id/action` | [hub-memory-memo-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-memory-memo-routes.ts#L200) |
| `/world/personal/reactions` | [hub-sticker-surf-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-sticker-surf-routes.ts#L80) |
| `/world/personal/discoveries` | [hub-sticker-surf-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-sticker-surf-routes.ts#L100) |
| `/world/personal/stickers` | [hub-sticker-surf-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-sticker-surf-routes.ts#L131) |
| `/world/surf/actions/browse` | [hub-sticker-surf-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-sticker-surf-routes.ts#L243) |
| `/world/surf/actions/fetch-image` | [hub-sticker-surf-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/hub-sticker-surf-routes.ts#L295) |

## QQ Bot

适配器接收平台事件，按频道查询、发送或撤回消息。发送结果要核对回复所在的频道和平台返回的消息编号。

| 注册路径或分派前缀 | 源码 |
| --- | --- |
| `/world/qqbot` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L101) |
| `/world/qqbot/status` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L108) |
| `/world/qqbot/channels` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L115) |
| `/world/qqbot/channels/:channelId/items` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L133) |
| `/world/qqbot/actions/message.post` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L145) |
| `/world/qqbot/actions/message.recall` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L246) |
| `/world/qqbot/actions/probe` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L279) |
| `/world/qqbot/actions/reconfigure` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L292) |
| `/world/qqbot/webhook` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L316) |
| `/world/qqbot/observer/push` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L335) |
| `/world/qqbot/observer/faces` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world-routes.ts#L356) |

## Web

Web 聊天室默认使用 `/world/web` 前缀。客户端用 `/input` 提交事件，按会话从 `history` 读取近期发布记录，或通过 `stream` 订阅后续事件。

| 注册路径或分派前缀 | 源码 |
| --- | --- |
| `/world/web` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L161) |
| `/world/web/status` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L176) |
| `/world/web/parts` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L190) |
| `/world/web/parts/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L232) |
| `/world/web/nodes/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L243) |
| `/world/web/channels` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L254) |
| `/world/web/channels/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L262) |
| `/world/web/channels/:id/items` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L273) |
| `/world/web/items/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L317) |
| `/world/web/actions` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L329) |
| `/world/web/actions/:actionName` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L335) |
| `/world/web/sessions/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L350) |
| `/world/web/messages/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L365) |
| `/world/web/events/:id` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L376) |
| `/world/web/input` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L401) |
| `/world/web/events` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L402) |
| `/world/web/sessions/:id/messages` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L404) |
| `/world/web/sessions/:id/touch` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L426) |
| `/world/web/sessions/:id/telemetry` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L444) |
| `/world/web/sessions/:id/history` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L467) |
| `/world/web/stream` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L493) |
| `/world/web/sessions/:id/stream` | [web-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/web-routes.ts#L504) |

## Bilibili

可按频道读取弹幕、评论或私信，也可查询可用动作并提交请求。账户登录状态与具体动作的结果分别返回。

| 注册路径或分派前缀 | 源码 |
| --- | --- |
| `/world/bilibili/*` | [world.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world.ts#L470) |
| `/world/bilibili` | [world.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world.ts#L475) |
| `/world/bilibili/parts` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L151) |
| `/world/bilibili/parts/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L158) |
| `/world/bilibili/messages/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L175) |
| `/world/bilibili/danmaku/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L184) |
| `/world/bilibili/comments/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L194) |
| `/world/bilibili/dms/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L208) |
| `/world/bilibili/dispatches` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L218) |
| `/world/bilibili/channels` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L226) |
| `/world/bilibili/channels/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L232) |
| `/world/bilibili/nodes/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L259) |
| `/world/bilibili/items/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L268) |
| `/world/bilibili/actions` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L280) |
| `/world/bilibili/actions/*` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L286) |
| `/world/bilibili/auth/status` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L299) |
| `/world/bilibili/auth/qr/start` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L303) |
| `/world/bilibili/auth/qr/cancel` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L310) |
| `/world/bilibili/auth/logout` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L317) |
| `/world/bilibili/status` | [world-routes.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-bilibili/src/world-routes.ts#L324) |
