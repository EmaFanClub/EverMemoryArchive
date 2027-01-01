# EMA · 角色会话

**一个角色只有一个前台会话。** 工坊与 Room 私聊、已接入的世界来信和自主观察依次进入 [`runActorSession`](src/session.ts)。换听众不换角色；谁能听见、哪些动作可用，由[宿主](../../plugins/use-ema/src/services/actor-context.ts)逐轮核验。

[`@prism-shadow/ema-actor`](src/session.ts) 按实际接通的模型会话准备输入，提交请求前取下将复用的句柄，任务结束后撤下本轮工具并等待在途调用。只有整轮成功才保存可续句柄和进度。进度按实际送入和本轮写入的记录计算，不按日志总长计算。

[世界确认的发言](../../docs/reference/actor.md#提交与回执)逐条写入[会话库](../ema-transcript/src/store.ts)。首批记录可先确定这一代的整理起点，之后即使断流，[整理器](../ema-cognition/src/evidence.ts)也不会跳过已确认的发言。宿主可[替换或关闭额外记忆](../../docs/reference/memory.md#替换角色记忆)。

## 同一份世界，多个入口

[注意力](../ema-cognition/src/attention.ts)判断何时观察；[驻端时钟](../ema-penguin/src/observation.ts)发起观察，持有[检查点写锁](../ema-penguin/src/runtime-lease.ts)。没有住处也能收到世界通知并按授权行动。接入 [HD0](../../plugins/ema-world-room-hd0/README.md) 后，关闭来访窗口不停止住处。见[进程关系](../../docs/reference/boot.md)。

## 开发与验证

仓库开发使用 Node 24 和锁文件中的依赖。在根目录运行：

    pnpm --filter "@penguinharness/ema-world-room^..." --filter "@penguinharness/ema-world-room-hd0^..." run build
    pnpm --filter @prism-shadow/ema-actor run test
    pnpm test:runtime
    pnpm test:room
    pnpm test:memory

离线检查使用虚拟时钟、临时存档和模拟平台回执。验证相同的 Action 能在 Studio 和观察中使用、泡茶结束前没有茶、送出的那杯茶能影响注意力，以及设备使用中重启不会重发。无需正式角色、聊天凭证或安装镜像。

## Penguin 托管：Teacher 新建角色

由 [use-ema](../../plugins/use-ema/README.md#administrator-cli) 登记并启停。首次启动前确认模型费用。`penguin ema setup actor <id>` 检查运行状态；[暂停自主活动](../../docs/reference/boot.md#工坊里的对话)仍能私聊。

## 旧部署的边界

[迁移旧角色](../../docs/reference/migration.md#从独立运行时迁移)前逐一核对身份、存档和授权，不让两端同时写一份存档。
