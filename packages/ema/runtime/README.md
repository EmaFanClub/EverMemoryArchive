# EMA · 运行时与住处的分工

[`ActorLoop`](../../ema-actor/src/runtime/actor/service.mjs) 持有角色的时钟、观察调度和写锁。没有住处也能感知时间、接收已接入世界的通知并按授权行动，不创建物理场景。[HD0](../../../plugins/ema-world-room-hd0/README.md) 是可选的住处，Room 是来访端，二者都不持有第二个角色。

见[进程关系](../../../docs/reference/boot.md)、[来访与见闻](../../../docs/reference/perception.md)、[注意力](../../../docs/reference/attention.md)和[资源与退出](../../../docs/reference/resources.md)。

| 边界 | 入口与职责 |
| --- | --- |
| 谁持有角色 | [ActorHost](../../../plugins/use-ema/src/services/actor-host.ts) 按发布身份串行启停。[startActor](../../ema-actor/src/runtime/actor/managed.mjs) 在宿主绑定存档，只有唯一合格的[住处](../../../docs/reference/world.md#hd0-与-room)才接入场景。 |
| 谁推进物理世界 | 以 HD0 为例，[World 子进程](../../../plugins/use-ema/src/world-main.ts)把 [HD0World](../../../plugins/ema-world-room-hd0/runtime/world.mjs) 挂到 WorldHub。[Scene](../../../plugins/ema-world-room-hd0/runtime/scene.mjs) 接受命令、推进活动和书页，发回可观察事实与真实结果。 |
| 何时观察 | [感知](../../ema-actor/src/cognition/world-attention.ts)合并同一段共享里亲眼见到的变化。[注意力](../../ema-actor/src/cognition/attention.ts)结合这些变化、到访、呼唤、活动进度和前台忙闲，决定何时观察。 |
| 谁处理观察 | [ActorLoop](../../ema-actor/src/runtime/actor/service.mjs) 把观察交给[处理来信的同一个前台](../../../plugins/use-ema/src/services/actor-runner.ts)。[接单](../../../docs/reference/actor.md#前台回合的状态机)时才划去这次提交的变化和通知，后来发生的事留到下一轮。 |
| 谁提交 | Actor 持有[写锁](../../ema-actor/src/archive-writer.ts)，在 `writer.sqlite` 保存角色进度。接入住处时同一事务更新该住处的物理状态；没有住处时保留原场景，不读写其中的物件。 |
| 谁能看到 | 宿主用 [RxJS 让各页共享同一次采样](../../../plugins/ema-world-room-hd0/src/room-watch.ts)。新页先收到当前实况，此后只有[这页能看到的内容](../../../plugins/ema-world-room-hd0/src/hd0-view.ts)变了，实况才更新，序号加一。[当面的回应和操作结果](../../../plugins/ema-world-room-hd0/src/room-actor.ts)只发给[原页](../../../plugins/ema-world-room-hd0/src/room.ts)，由它核对你是否仍愿意接话或允许这个动作。 |

## 同一份世界，多个入口

- 角色用 `act` 查询和行动，用 `post` 发言。工坊文字对话不产生来访。观察时可以查看住处；要对来访者做动作，还得看[原页此刻允许什么](../../../docs/reference/perception.md#交谈与原位动作)。
- 已配对的本机房间使用 `--host @actor`。SSH 配对仍访问原主机。[配套更新](../../../docs/reference/migration.md#升级配对房间)后，实况和交互共用页面连接。只看不占用互动位置，断线也不是离开。
- 「正在泡茶」不代表茶已经泡好。完成由 World 计时并回传，即使没开房间或角色还在思考。她看见你喝了一口茶，也可以选择继续读书。
- 旧存档沿用 `habitat`、`dwelling` 和 `worldState`。后者保存版本与最近 16 条幂等回执，不另存一份房间。暂停或退出不会补演错过的推理。

## 开发与验证

仓库开发使用 Node 24 和锁文件中的依赖。在根目录运行：

    pnpm --filter @prism-shadow/EverMemoryArchive... run build
    pnpm test:runtime
    pnpm test:room
    pnpm test:memory

离线检查使用虚拟时钟、临时存档和模拟平台回执。验证相同的 Action 能在 Studio 和观察中使用、泡茶结束前没有茶、送出的那杯茶能影响注意力，以及设备使用中重启不会重发。无需正式角色、聊天凭证或安装镜像。

## Penguin 托管：Teacher 新建角色

启用 `use-ema`，使用默认项目中已标价的聊天模型。常驻角色直接运行在 Penguin 插件的 JavaScript 运行时，
普通用户无需另装解释器或配置 PATH。
Teacher 先说明持续调用费用，在确认创建时一并启用，或用 `--pause` 只注册。运行 `penguin ema setup actor <id>`
检查运行状态与下次注意力机会；`--pause --confirm` 暂停，`--resume --confirm` 恢复。角色能聊天不表示已经托管。
插件随 Penguin 自动加载；关闭 Room 不影响生活。关闭 Penguin 时停止，重开读取原存档，不补演停机时间。

- 同一份角色存档只允许一个写入者。Actor 在 UseEma 内运行，不为每个角色启动进程或监听端口。
  角色的休闲日/月限额由 Penguin 端现有 EMA 账本执行；
  请求中断未取得用量则保留预留。不是独立部署版的固定模型、人民币价格和第二份账本。
- 角色首次发布回执与同项目 `actors/<id>/owner.json`（已有项目保持授权绑定的旧路径）配对。`state/` 保存进度，`spaces/` 限定共享范围。
  Studio 在授权范围内读取已入档的经历。暂停、断开不把旧活动说成实况。只恢复已托管且启用的绑定，不扫描或接管旧角色。
- 无书库、浏览器或联络授权时不提供这些动作。不会安装演示书、连接旧房间、自动配对 QQ 或启动外发。

## 旧部署的边界

旧部署的安装身份、目录、费用记录、外发授权和阅读进度都不是新角色的初始数据。
本仓不再生成独立居民的常驻入口。已有机器不会随本次代码变更停机或迁移。
不要用托管构建覆盖旧部署，也不要让两端同时写同一个存档。迁移需要逐个确认身份、写者、存档和授权。
