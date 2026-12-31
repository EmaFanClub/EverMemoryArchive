# EMA · 角色运行时

[`ActorLoop`](src/runtime/actor/service.mjs) 持有时钟、观察调度和写锁。没有住处也能接收来信，感知时间和已接入的世界，按授权行动。宿主可[替换或关闭额外记忆](../../docs/reference/memory.md#替换角色记忆)，不影响普通会话。

| 边界 | 入口与职责 |
| --- | --- |
| 启停 | [ActorHost](../../plugins/use-ema/src/services/actor-host.ts) 按发布身份串行启停。[startActor](src/runtime/actor/managed.mjs) 绑定存档，只有唯一合格的[住处](../../docs/reference/world.md#hd0-与-room)才接入场景。 |
| 收件 | World 提供[输入事实](../ema-world/src/interfaces.ts)。宿主核对收件人，向[收件箱](../ema-cognition/src/input-batcher.ts)投递外部来信。工坊和 Room 私聊直接排进前台。 |
| 观察 | [感知](../ema-cognition/src/world-attention.ts)合并同一段共享里亲眼见到的变化。[注意力](src/cognition/attention.ts)结合到访、呼唤、活动进度和前台忙闲决定何时观察。 |
| 处理 | 观察和来信进入[同一个前台](../../plugins/use-ema/src/services/actor-runner.ts)。[接单](../../docs/reference/actor.md#前台回合的状态机)时才划去已提交的变化和通知，后来发生的事留到下一轮。 |
| 行动 | 角色从[本轮目标和世界](../ema-action/src/index.ts)中选择向谁发言、做什么。宿主核验权限，目标或世界执行并返回[回执](../../docs/reference/actor.md#提交与回执)。模型的普通终稿不自动发送。 |
| 提交 | Actor 持有[写锁](src/archive-writer.ts)，在 `writer.sqlite` 保存角色进度。接入住处时同一事务更新该住处的物理状态；没有住处时保留原场景。 |

## 同一份世界，多个入口

[HD0](../../plugins/ema-world-room-hd0/README.md) 是可选住处，Room 是来访端。关闭来访窗口后，[World](../../plugins/ema-world-room-hd0/runtime/scene.mjs) 继续推进已开始的活动。只看不等于来访；[当面的回应和操作结果](../../plugins/ema-world-room-hd0/src/room-actor.ts)只发给原页。见[进程关系](../../docs/reference/boot.md)、[见闻与动作](../../docs/reference/perception.md)和[已有配对](../../docs/reference/migration.md#升级配对房间)。

## 开发与验证

仓库开发使用 Node 24 和锁文件中的依赖。在根目录运行：

    pnpm --filter "@penguinharness/ema-world-room^..." --filter "@penguinharness/ema-world-room-hd0^..." run build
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
