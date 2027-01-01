# EMA · Actor

[`ActorHost`](src/host.ts) 按角色管理实例、观察时钟和记忆。[收件箱](src/inbox.ts)处理世界来信，[私聊](src/private-chat.ts)直接排进前台；没人说话时，[`Observer`](src/observation.ts)决定何时观察。

[来信和私聊](src/world.ts)与观察共用[角色会话](src/session.ts)。[本轮连接](src/connection.ts)核对授权，按实际句柄接续[记忆](src/memory.ts)。[动作](src/actions.ts)通过 [MCP](src/mcp.ts) 核实调用，执行不等模型终稿。

[世界确认的发言](../../docs/reference/actor.md#提交与回执)即时写入[会话库](../ema-transcript/src/store.ts)，整轮成功才保存进度和可续句柄。见[群友问到哪一页、独处时翻页](../../docs/reference/actor.md#任务与回复)。

[角色时钟](src/clock.ts)独占[检查点写锁](../ema-penguin/src/runtime-lease.ts)。没有住处也能收到通知、按授权行动。关闭来访窗口不会停止 [HD0](../../plugins/ema-world-room-hd0/README.md)。

## 开发与验证

仓库开发使用 Node 24 和锁文件中的依赖。在根目录运行：

    pnpm --filter "@penguinharness/ema-world-room^..." --filter "@penguinharness/ema-world-room-hd0^..." run build
    pnpm --filter @prism-shadow/ema-actor run test
    pnpm test:runtime
    pnpm test:room
    pnpm test:memory

离线检查使用虚拟时钟、临时存档和模拟平台回执。验证相同的 Action 能在 Studio 和观察中使用、泡茶结束前没有茶、送出的那杯茶能影响注意力，以及设备使用中重启不会重发。无需正式角色、聊天凭证或安装镜像。

## 在 Penguin 中启动

由 [use-ema](../../plugins/use-ema/README.md#administrator-cli) 登记并启停。首次启动前确认模型费用。`penguin ema setup actor <id>` 检查运行状态；[暂停自主活动](../../docs/reference/boot.md#工坊里的对话)仍能私聊。
[升级旧角色](../../docs/reference/migration.md#从独立运行时迁移)前核对身份、存档和授权，不能让两端同时写一份存档。
