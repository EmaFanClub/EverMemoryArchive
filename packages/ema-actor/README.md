# EMA · Actor

**从入口读起。** [世界来信与私聊](src/world.ts)分别由 `receiveWorld` 和 `receivePrivate` 处理。无人说话时，[`Observer`](src/observation.ts) 根据感知和注意力决定何时观察，由 `observeWorld` 把现场交给同一个角色。

[角色会话](src/session.ts)按实际接通的模型会话补入记忆。[本轮动作](src/actions.ts)把获准的目标、世界和记忆来源交给 `TurnActions`。宿主从 [`./mcp.js`](src/mcp.ts) 加载 `ActorMcp`，提供[当前任务的调用记录](../../plugins/use-ema/src/services/penguin-tools.ts)。核实请求后就能执行，不等模型终稿。

[世界确认的发言](../../docs/reference/actor.md#提交与回执)即时写入[会话库](../ema-transcript/src/store.ts)，整轮成功才保存进度和可续句柄。见[群友问到哪一页、独处时翻页](../../docs/reference/actor.md#任务与回复)。

## 同一份世界，多个入口

[驻端时钟](../ema-penguin/src/observation.ts)负责计时和[检查点写锁](../ema-penguin/src/runtime-lease.ts)。没有住处也能收到世界通知并按授权行动。接入 [HD0](../../plugins/ema-world-room-hd0/README.md) 后，关闭来访窗口不停止住处。见[进程关系](../../docs/reference/boot.md)。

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
