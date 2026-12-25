# World 与输入

一个 World 可以提供浏览、查看状态或设备动作，却不一定把每条观察交给 Actor。判断输入是否生效，要找到实际接收这条输入的回调，而不只是看注册表。

## QQ 来信经过哪里

1. [`QQBotWorld.handleInboundEvent`](../../packages/ema-world-qqbot/src/world.ts) 识别来信、目标与重复事件。观察桥也能送入现场事件。两条来源的去重条件并不完全相同。
2. [`QQBotWorld.scheduleOnInboundHook`](../../packages/ema-world-qqbot/src/world.ts) 调用插件工厂接入的 `onInbound`。[`createWorld`](../../packages/ema-world-qqbot/src/index.ts) 在 World 子进程接收来信，经 IPC 交给 UseEma 的 `dispatchToCompanion`。
3. [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 解析目标角色，取消相应延迟，向自己的 [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 推送输入。返回 `handledByAgent: true` 表示由伴侣管线接手，不能据此声称已经回复。
4. 批次回调复核接收者，经 [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 进入 [`inbound`](../../packages/use-ema/src/services/world-dispatch.ts) 和 [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts)。原始输入与匹配本次路线的确认发言在提交时进入日志，之后才通知记忆整理。

## 两个同名的输入端

| 位置 | 实际含义 |
| --- | --- |
| [`EmaCtx`](../../packages/ema/src/interfaces.ts) | SDK 给 World 的接口，声明了 `inputBatcher` |
| [`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) | 此处传给 World 的 `push` 为空操作，`onBatch` 只返回空释放句柄 |
| [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) | 真正的托管消息队列，通过工厂参数 `dispatchToCompanion` 接入 QQ |

**当前边界：** [`WebWorld.ingest`](../../packages/ema-world-web/src/world.ts) 和 [`BilibiliInboundIngestor`](../../packages/ema-world-bilibili/src/world-ingest.ts) 中的 `ctx.inputBatcher.push` 本身不能证明输入进入了托管 Actor。也不能直接把空队列换成真实队列而保留 QQ 的双路径。切换必须同时明确每条事件只由哪条路径投递。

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
| 房间此时展示什么 | [`Life.emit`](../../packages/ema/runtime/life/service.mjs) 写入生活快照。[`reduceFrame`](../../packages/ema/runtime/life/feed.mjs) 只向房间投影实况所需字段。房间端的 [`residentReader`](../../scripts/expression/room/server/resident.mjs) 读取帧，[`describe`](../../scripts/expression/room/client/resident-feed.mjs) 和 [`homeTitle`](../../scripts/expression/room/scene/household-state.mjs) 决定活动标题 |

Life 的 [`browse`](../../packages/ema/runtime/life/activity.mjs) 是生活内的浏览动作；房间里的 `music` 是 [`hd0House`](../../packages/ema/src/worlds/hd0-actions.ts) 中的虚拟唱片活动。这两者都不是 Bilibili World 的播放回执。在上述代码中，单次视听结果不会自动变成一段有起止时间的 Room 活动。

## 哪些才算说过

World 的回复文本可能只是草稿。前台从工具结果筛选路线一致的发帖回执，设备另有确认回调；两者都用 [`appendConfirmedSpeech`](../../packages/use-ema/src/services/chat-session.ts) 去重。平台确认发送不代表用户读过。设备路径的落盘失败另见 [记忆与归档](memory.md)。
