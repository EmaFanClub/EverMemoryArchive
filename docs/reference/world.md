# World 与输入

一个 World 可以提供浏览、查看状态或设备动作，却不一定把每条观察交给 Actor。判断输入是否生效，要找到实际接收这条输入的回调，而不只是看注册表。

## 哪些 World 在运行

| 要确认 | 看哪里 |
| --- | --- |
| 插件声明了什么 | `/world-config` 的 `worldPlugins` 来自 UseEma 收到的贡献，内建 HD0 和 Channel 不在其中 |
| 子进程挂载了什么 | [`boot`](../../packages/use-ema/src/world-main.ts) 根据 Hub 注册表返回 ID 和能力。[工坊](../../packages/use-ema/src/routes/world-budget.ts) 的 `server.activeWorlds` 包括内建 HD0、Channel 以及已挂载但没有公共路由的 Real。IPC 断开后列表清空，`server.online` 变为 `false` |
| 哪个入口处理请求 | `ema world ls` 读取 `/world/routes`，列出两端的路由。标为 `UseEma` 的记忆、预算等路径在父端处理，不是适配器 |
| 平台是否连上 | 查看对应的 `live` 状态，例如 `live.qqbot.gatewayState`。World 进程在线不保证 QQ 已连通 |

## 同一个 HD0

1. [`HD0World`](../../packages/ema/runtime/hd0/world.mjs) 随 WorldHub 挂载。一个适配器可以持有多个隔离的 [`Scene`](../../packages/ema/runtime/hd0/scene.mjs)，每个打开的存档只有一份物理状态。装了适配器不代表角色在线。
2. UseEma 通过 [`WorldProcess.openScene`](../../packages/use-ema/src/world-client.ts) 只传入 [`worldCheckpoint`](../../packages/ema/runtime/hd0/checkpoint.mjs) 选出的字段。书架、杯盘、移动、动作耗时、阅读进度和设备状态由 World 负责。角色的愿望和读书感想不进入物理模拟。
3. [`openTextWorld`](../../packages/use-ema/src/services/text-world.ts) 为已绑定的私人工坊取得当前观察；本地 Room 将交互交给同一角色。两者都不复制场景。选择仍需 World 按当前版本和可用动作重验。旧部署的客户端不为本地托管角色做备用写者。
4. [`Scene.execute`](../../packages/ema/runtime/hd0/scene.mjs) 接受动作。泡茶开始时杯子仍是空的；实际完成后，World 主动回传一次结果。UseEma 写入存档，更新[感知与经历](attention.md)，Room 可以只看见经过裁剪的实况。无须等下一次推理或有人再打开房间。

[`offers`](../../packages/ema/runtime/hd0/activity.mjs) 在场景中确定动作、目的地和物件。Studio 和无人说话时的观察共用这份来源，Studio 只取本地可执行的子集。两者都调用 [`enact`](../../packages/ema/runtime/hd0/activity.mjs) 改变场景。模型只选标识，不能用参数把目标换掉。

房间中 [`roomAction`](../../packages/use-ema/src/services/room-turn.ts) 把工具请求交给 [`readHD0Motion`](../../packages/ema/src/worlds/hd0-actions.ts) 检查。直接动作、需先结束当前活动的目标和等待确认的邀请由实况区分。说出「我同意」不会替任何人按下同意。

例如，她正在拿起手机准备联系你时，HD0 的 [`handle`](../../packages/ema/runtime/hd0/device.mjs) 负责设备占用和使用凭据。Studio 能看见手机正被使用，此前列出的冲突动作也不能再执行。草稿、收件人和发送权限不随设备进入 HD0。

## QQ 来信经过哪里

1. [`QQBotWorld.handleInboundEvent`](../../packages/ema-world-qqbot/src/world.ts) 识别来信、目标与重复事件。观察桥也能送入现场事件。两条来源的去重条件并不完全相同。
2. [`QQBotWorld.scheduleOnInboundHook`](../../packages/ema-world-qqbot/src/world.ts) 调用插件工厂接入的 `onInbound`。[`createWorld`](../../packages/ema-world-qqbot/src/index.ts) 在 World 子进程接收来信，经 IPC 交给 UseEma 的 `dispatchToCompanion`。
3. [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 解析目标角色，取消相应延迟，向自己的 [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 推送输入。返回 `handledByAgent: true` 表示由伴侣管线接手，不能据此声称已经回复。
4. 批次回调复核接收者，经 [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 进入 [`inbound`](../../packages/use-ema/src/services/world-dispatch.ts) 和 [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts)。原始输入与匹配本次路线的确认发言在提交时进入日志，之后才通知记忆整理。

## 输入队列的所有者

| 位置 | 实际含义 |
| --- | --- |
| [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) | UseEma 持有唯一的托管输入队列，持久化在 `world.dataDir/input-batcher.sqlite` |
| [`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) | World 子进程不创建输入队列，也不再给适配器传入空实现；托管 QQ 只通过 `dispatchToCompanion` 投递一次 |
| [`EmaCtx`](../../packages/ema/src/interfaces.ts) | 仅当 SDK 调用者显式注入本地队列时才有 `inputBatcher`。未指定存储的 SDK 队列使用内存，不再共享原型的临时数据库 |

**当前边界：** [`WebWorld.ingest`](../../packages/ema-world-web/src/world.ts)、[`BilibiliInboundIngestor`](../../packages/ema-world-bilibili/src/world-ingest.ts) 和内置 Channel 可以记录各自的事件。这些事件不会因此自动唤醒托管 Actor。Studio 的对话走自己的前台入口，不依赖 Web World 观察到一条消息。

## 声明能力与实际动作

- [`EmaWorldPluginRegistry`](../../packages/use-ema/src/world-contract.ts) 只列元数据，不能在宿主创建实例；[`EmaWorld`](../../packages/ema/src/interfaces.ts) 定义 `start` 和 `interact`。由 World 子进程加载已安装模块并调用工厂。
- [`WorldAccess`](../../packages/ema/src/world-access.ts) 管理跨 World 的操作授权。发现了提供者、获得授权、实际执行成功分别有不同的证据。[授权规则](../WORLD-ACCESS.md)
- [`BilibiliWorld.start`](../../packages/ema-world-bilibili/src/world.ts) 挂接读写端点。QQ 收到原始视频链接，只证明链接到达；不能推断角色已经选择打开、看到了画面，或 Room 收到了活动状态。
- [`RealWorld.start`](../../packages/ema-real-world/src/index.ts) 在 World 内接入环境数据。房间插件通过 `UseEmaPlugin.rooms` 绑定启动器，不是 World 提供者。启用 `real-world` 后，[配对房间](../../scripts/expression/room/server/real-world.mjs) 经 [`WorldProcess.bindRoom`](../../packages/use-ema/src/world-client.ts) 申请和读取字段。来源在「现实世界」设置，审批在「EMA 工坊 → 世界 → 访问权限」，不沿用旧版本机授权。
- 除了清单里的贡献，宿主还可以按配置加入 [`VrcWorld`](../../packages/ema/src/worlds/vrc.ts)，Hub 内部也会创建 [`PenguinChannelWorld`](../../packages/ema/src/worlds/penguin-channel-world.ts)。所以不能把贡献者数量当作运行实例数。

## 分享视频后 Room 能看见什么

**不能直接把分享链接显示成“她正在看”。** 这里有三种独立的证据：

| 要确认 | 从哪里查 |
| --- | --- |
| 是否选了视听动作 | [`dispatchBilibiliActionEndpoint`](../../packages/ema-world-bilibili/src/world-routes.ts) 分派 `watch` 和 `listen`，参数可以是网址或 BV 号。收到链接不等于走到这个分支 |
| 实际感知到什么 | [`BilibiliAuthMediaController.watchVideoFrames`](../../packages/ema-world-bilibili/src/world-auth-media.ts) 与 [`BilibiliAuthMediaController.listenVideoAudio`](../../packages/ema-world-bilibili/src/world-auth-media.ts) 返回 [`BilibiliMediaSenseResult`](../../packages/ema-world-bilibili/src/media-sense.ts)。看 `success`、`modality` 和 `cached`：只有元数据不是看过画面，命中缓存不是此刻正在播放 |
| 房间此时展示什么 | [`ActorRuntime.emit`](../../packages/ema/runtime/actor/service.mjs) 写入生活快照。[`reduceFrame`](../../packages/ema/runtime/hd0/frame.mjs) 只向房间投影实况所需字段。房间端的 [`residentReader`](../../scripts/expression/room/server/resident.mjs) 读取帧，[`describe`](../../scripts/expression/room/client/resident-feed.mjs) 和 [`homeTitle`](../../scripts/expression/room/scene/household-state.mjs) 决定活动标题 |

HD0 的 [`browse`](../../packages/ema/runtime/hd0/activity.mjs) 是场景内的浏览动作；房间里的 `music` 是 [`hd0House`](../../packages/ema/src/worlds/hd0-actions.ts) 中的虚拟唱片活动。这两者都不是 Bilibili World 的播放回执。在上述代码中，单次视听结果不会自动变成一段有起止时间的 Room 活动。

## 哪些才算说过

World 的回复文本可能只是草稿。前台从工具结果筛选路线一致的发帖回执，设备另有确认回调；两者都用 [`appendConfirmedSpeech`](../../packages/use-ema/src/services/chat-session.ts) 去重。平台确认发送不代表用户读过。设备路径的落盘失败另见 [记忆与归档](memory.md)。
