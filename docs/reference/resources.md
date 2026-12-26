# 资源与退出

**关房间**只结束这次观看，角色和 World 仍可继续运行。**暂停角色**会中断这个角色的观察，关闭其场景和绑定的本机实况，释放存档写锁；其他角色不受影响。

**卸载插件**才会同时要求所有托管角色、World 和 Room 停止。5 秒是宿主强制终止卡住的子进程前的等待时间，不保证所有资源在 5 秒内释放。查文件位置、写入者和恢复依据，见[存储与恢复](storage.md)。

## 生命周期表

| 资源 | 取得与持有 | 结束或移交 |
| --- | --- | --- |
| 角色存档写锁 `writer.sqlite` | [`acquireArchiveWriter`](../../packages/ema/src/archive-writer.ts) 在恢复前取得；`ActorRuntime` 持有 | [`ActorRuntime.close`](../../packages/ema/runtime/actor/service.mjs) 撤销等待和观察者，等在途操作结束，按绑定和回合状态决定是否保存进度，最后关闭场景并释放租约 |
| 托管角色（Penguin 进程内） | [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts) 按角色持有 worker 和启停转换链 | 暂停或关闭时中断在途观察并等待对应 `close` |
| Room、World 子进程 | [`ownChild`](../../packages/use-ema/src/children.ts) 保存进程句柄、IPC 和退出 Promise | 宿主卸载先断 IPC。正常退出等 exit，卡住的子进程在 5 秒后强制终止。父进程异常消失时，两个子进程各自监听 disconnect |
| 当次工具绑定 | [`ActorActions.open`](../../packages/use-ema/src/services/actor-actions.ts) 在提交前关联本次实际使用的 Session | [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 在成功、失败和取消后解除；插件卸载时撤销登记，不重写权限 |
| 前台回合与归档写锁 | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 和 [`withArchiveLock`](../../packages/use-ema/src/services/chat-session.ts) | 回合和短写各自在 `finally` 关闭 SQLite；前者覆盖推理，后者不等网络 |
| World 注册与启动句柄 | [`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) 持有注册、授权端口、操作和 `start` 返回的句柄 | Hub 逆序释放；World 再关闭账本和按需打开的插件存储 |
| HD0 物理进度 | [`WorldProcess.openScene`](../../packages/use-ema/src/world-client.ts) 分配每次打开独有的句柄。[这里的 HD0](../../packages/ema/runtime/hd0/world.mjs) 只为正在执行的工作计时 | 关场景清除定时器；旧句柄不能向新绑定投递。场景失效会通知对应角色，World 断开则所有对应角色离线 |
| 本机实况订阅 | [`WorldProcess.bindRoom`](../../packages/use-ema/src/world-client.ts) 向 [`startActor`](../../packages/ema/runtime/actor/managed.mjs) 返回的角色端口订阅实况，并绑定动作和文字端口 | Room 断开时退订并清除临时在场关系，不释放角色写锁。反过来，角色关闭时会通知宿主断开这个 Room |
| 房间的环境读取端口 | [`WorldProcess.bindRoom`](../../packages/use-ema/src/world-client.ts) 只给启用现实环境的配对房间绑定申请和读取。首次调用时挂载的是 `hd0` 的临时访问端口，不是物理世界实例 | Room 断连后 [`WorldCalls.leaveRoom`](../../packages/use-ema/src/world-ipc.ts) 注销该端口和临时许可，不关闭其他世界。World 退出时 Hub 一并释放 |
| 消息队列、延迟、备忘与调度器 | [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) | 取消订阅、停表、释放各自存储。并非所有在途工作都有可等待的结束点 |
| 预算账本 | [`getOrCreateBudgetLedgerForPersona`](../../packages/use-ema/src/services/budget-ledger.ts) 按数据库路径缓存，主体变化时更换 | [`closeAllBudgetLedgers`](../../packages/use-ema/src/services/budget-ledger.ts) 关闭模块级缓存，不是单个角色的私有析构 |
| 模型传输句柄 | [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 决定复用与替换 | 前台持久会话不随本地句柄的丢弃自动删除；服务端历史有独立寿命 |

## 启动失败的边界

[`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) 在同一个失败出口关闭 Actor、子进程和父端资源栈。World 启动失败会拒绝 setup，不在父进程重建 Hub。Room 冷启动失败则收回本次子进程，下一次打开才能重试。

在 World 中，工厂阶段由 [`boot`](../../packages/use-ema/src/world-main.ts) 负责尚未移交的实例。Hub 接手后，统一登记内置 HD0、Channel 和外部适配器，先挂完所有端口再逐个启动。适配器不用自注册，也拿不到其他实例的注册表。每次成功启动，清理责任从实例的 `dispose` 转到 `start` 返回的句柄。启动失败先清理尚未完成启动的实例，再按相反顺序释放已取得的句柄。适配器清理先于账本和插件存储。

## 正常卸载与异步缺口

插件的退出回调先发起 Room、World 断开和角色停止，再等待，最后释放绑定、Companion、账本和媒体暂存。[`ownChild`](../../packages/use-ema/src/children.ts) 的 5 秒期限针对子进程退出，不是等待每次调用的超时，也不保证宿主已经等完回调。

World 意外断开时，[`connect`](../../packages/use-ema/src/fork-ipc.ts) 拒绝未完成的调用。[`WorldProcess.start`](../../packages/use-ema/src/world-client.ts) 注册的断开回调清空适配器，通知所绑定的角色离线，释放待处理的上下文句柄并取消待确认的响应动作。取消本地动作不能撤回已经发给平台的消息。详见[变化与回执怎么传](boot.md#变化与回执怎么传)。

- 本仓核对过的 Penguin Core `0.2.21` 中，`bootModules` 的 `drain` 同步调用 `dispose()`，不等待返回的 Promise。不能从注册了异步 `effect` 推断宿主已等完。升级宿主时重新核对这个契约。
- [`EmaActivityScheduler.disposeAsync`](../../packages/ema/src/activities/scheduler.ts) 会等在途 tick；同步的 `dispose` 只是发起它。上层使用的是同步形式。
- [`EmaMicroDreamCoordinator.dispose`](../../packages/ema/src/dreaming/micro-dream-coordinator.ts) 取消待处理通知和定时器，不提供正在整理的任务全部结束的证明。
- [安装用例](../../e2e/use-ema.install.mjs) 在清理时主动 `await`，不能用这个条件更强的替身证明宿主也会等待。

这些是从调用关系能确认的边界，不是某台正式机器已经发生资源泄漏的结论。修改时同时检查 [启动顺序](boot.md) 和 [迁移边界](migration.md)。
