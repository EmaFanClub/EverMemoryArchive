# 资源与退出

找资源的所有者，不能只找哪里调用了 `dispose()`。还要看什么时候接手、失败时谁负责，以及调用者是否真的等到了结束。这是当前实现的生命周期表，不是已经具备完整 RAII 保证的声明。

## 生命周期表

| 资源 | 取得与持有 | 结束或移交 |
| --- | --- | --- |
| 生活写者 `writer.sqlite` | [`acquireLifeLease`](../../packages/ema/src/life-lease.ts) 在恢复前取得；`Life` 持有 | [`Life.close`](../../packages/ema/runtime/life/service.mjs) 停止等待，等活动调用返回，清理能量账本后关租约 |
| 托管角色 worker | [`LifeHost`](../../packages/use-ema/src/services/life-host.ts) 按角色持有 worker 和启停转换链 | 暂停或关闭时取消规划并等待对应 `close` |
| 独立 Gate 与进程信号 | [`runOwner`](../../packages/ema/runtime/life/standalone.mjs) | `finally` 移除信号监听，关闭 gate，再关闭 Life |
| 前台回合与归档写锁 | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 和 [`withArchiveLock`](../../packages/use-ema/src/services/chat-session.ts) | 回合和短写各自在 `finally` 关闭 SQLite；前者覆盖推理，后者不等网络 |
| World 注册与启动句柄 | [`createWorldHubInstance`](../../packages/ema/src/world-server.ts) 持有注册、授权端口、操作和 `start` 返回的句柄 | Hub 逆序释放；工厂外部打开的插件存储另由 setup 跟踪 |
| 消息队列、延迟、暂存、备忘与调度器 | [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) | 取消订阅、停表、释放各自存储。并非所有在途工作都有可等待的结束点 |
| 预算账本 | [`getOrCreateBudgetLedgerForPersona`](../../packages/use-ema/src/services/budget-ledger.ts) 按数据库路径缓存，主体变化时更换 | [`closeAllBudgetLedgers`](../../packages/use-ema/src/services/budget-ledger.ts) 关闭模块级缓存，不是单个角色的私有析构 |
| 模型传输句柄 | [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 决定复用与替换 | 前台持久会话不随本地句柄的丢弃自动删除；服务端历史有独立寿命 |

## 启动失败的边界

[`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) 在创建各 World、装配 Hub 和注册扩展路由的局部 `try` 内有清理。Hub 的启动循环也会回收已启动的句柄和未启动实例。这两层都有机会接触同一个实例，不能把它们当成严格的一次所有权转移。

工厂返回实例、挂载、向 Hub 移交、注册宿主退出回调是不同时间点。尤其是 Hub 已返回但扩展路由注册失败时，外层按 World 清理，并没有走正常的 `hub.dispose()`。随后预算接入、调度器启动也早于 `effect` 注册。

## 正常卸载与异步缺口

插件登记的顺序是：等待 `life.dispose()`，然后依次调用 Companion、预算账本、Hub、插件存储的清理。第一步的拒绝没有被后面的逐项保护覆盖。

- 本仓核对过的 Penguin Core `0.2.21` 中，`bootModules` 的 `drain` 同步调用 `dispose()`，不等待返回的 Promise。不能从注册了异步 `effect` 推断宿主已等完。升级宿主时重新核对这个契约。
- [`EmaActivityScheduler.disposeAsync`](../../packages/ema/src/activities/scheduler.ts) 会等在途 tick；同步的 `dispose` 只是发起它。上层使用的是同步形式。
- [`EmaMicroDreamCoordinator.dispose`](../../packages/ema/src/dreaming/micro-dream-coordinator.ts) 取消待处理通知和定时器，不提供正在整理的任务全部结束的证明。
- [安装用例](../../e2e/use-ema.install.mjs) 在清理时主动 `await`，不能用这个条件更强的替身证明宿主也会等待。

这些是从调用关系能确认的边界，不是某台正式机器已经发生资源泄漏的结论。修改时同时检查 [启动顺序](boot.md) 和 [迁移边界](migration.md)。
