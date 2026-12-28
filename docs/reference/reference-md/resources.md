# 资源与退出

资源随持有它的组件释放。Room 退出只解除这次访问；暂停角色会关闭该角色的场景和存档写锁；插件卸载才同时停止所有托管角色和两个子进程。进程的启动依赖见[宿主与启动](boot.md)，磁盘上保留的记录见[存储与恢复](storage.md)。

## 生命周期表

| 资源 | 持有者与存期 | 释放条件 |
| --- | --- | --- |
| 存档写锁 `writer.sqlite` | [`ActorRuntime.open`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L25) 在读取检查点之前取得[独占写锁](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/archive-writer.ts#L1)，持续到该角色关闭 | 恢复失败也要释放。正常关闭时先等在途操作结束，再尝试关闭场景，最后释放写锁 |
| 居住场景和动作计时器 | [HD0](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/world.mjs#L1) 按打开的存档持有场景，宿主为每次打开分配[独立句柄](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L128) | 关闭场景清除计时器。旧句柄收到的迟到帧不能进入重开的场景 |
| 本机实况与临时在场关系 | [`WorldProcess.bindRoom`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L148) 订阅启动时绑定的[角色端口](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/managed.mjs#L71) | Room 断开时退订并清除临时在场关系。反过来，角色端口关闭也会通知宿主断开绑定的 Room |
| 房间的环境读取权限 | 启用现实环境后，首次读取或申请时，World 为 `hd0` [挂载访问端口](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-main.ts#L153) | Room 断开后宿主请求 `leaveRoom`，移除该端口及[内存中的规则](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-access.ts#L379)。这不会关闭 HD0 场景 |
| 前台回合租约与会话写入 | [`enqueueCompanionTurn`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L30) 通过 `.actor-turn.sqlite` 按角色串行执行，租约覆盖推理；[会话库](storage.md#会话与锁) `actor.sqlite` 只在写入时开启短事务 | 每笔写入单独提交或回滚。设备回执不等前台结束；前台无论成功或失败都在 `finally` 中释放租约 |
| 本轮工具调用权 | [`ActorActions.open`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L77) 为实际模型会话登记本轮的收件对象、现场行动和角色自己的记忆来源 | [`runForeground`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L90) 在任务结束、失败或取消时撤销登记，再等在途操作结束。排队中尚未执行的调用随登记失效；卸载时清空登记 |
| 模型会话句柄 | [`runActorSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L58) 根据当前绑定决定复用或替换 | 更换本地句柄不删除角色日志，也不向模型服务发送删除历史的请求 |
| 预算账本 | 宿主和 World 分别按数据库路径[缓存账本](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/budget-ledger.ts#L20)，角色实例改变时更换 | 各进程退出插件运行时调用 `closeAllBudgetLedgers` 关闭本模块的缓存，暂停单个角色不会清空全部账本 |

## 启动失败的边界

**World 决定插件能否完成装配。** [宿主](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L104) 为启动握手设置 35 秒计时器。启动报错或到期会请求子进程停止。父端等待退出，[`setup`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L380) 走统一清理路径并向 Penguin 报错，不在宿主内另建 Hub。

子进程按适配器的装配进度移交清理责任：

1. [World 子进程](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-main.ts#L79) 调用各个工厂。创建中途出错时，按创建的相反顺序清理已返回的实例。
2. [WorldHub](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-hub.ts#L41) 接手后，每个适配器在 `start` 成功前由实例自身负责清理，成功后改用返回的句柄。若后续启动失败，Hub 先清理尚未完成启动的实例，再逆序释放已取得的句柄。某个清理函数抛错不会跳过其他适配器。
3. [World 退出](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-main.ts#L185)时取消待处理的 HTTP 请求，依次释放已登记的 Hub、预算账本和按需打开的插件存储。

**角色和 Room 分别启动。** 单个[角色恢复](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L159)失败时，宿主把该角色标为离线。Room 进程启动后，宿主最多等 35 秒接收[端口就绪通知](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/children.ts#L102)。通知无效或超时会收回该进程，下次打开可以重试。就绪后的[取票失败](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/device.ts#L51)只拒绝本次访问，不能据此判断进程已退出。

## 运行中断与恢复

- **暂停角色。** [`ActorHost.setEnabled`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L130) 先保存停用状态，再按该角色的启停顺序执行关闭。宿主中断观察，[`ActorRuntime.close`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L448) 停表并等待在途操作。绑定已失效或定时回合仍在决策时，不用关闭时的状态覆盖已保存的进度。
- **单个场景失效。** [HD0 的计时回调](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/world.mjs#L71) 在推进或发布失败时移除该场景，发送空帧通知宿主停止对应角色。其他场景可以继续运行。
- **World 进程断开。** [IPC 通道](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/fork-ipc.ts#L25) 拒绝尚未完成的调用，不自动重发。宿主[清空适配器清单](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L89)，通知关联角色离线，释放上下文句柄，取消待确认的响应动作。新的适配器请求返回 `503`。插件不会自动重启 World。

中断本地等待无法撤回已经发往平台的消息。下一次打开存档时，宿主从 [`resume.json` 的检查点](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L29)恢复。对中断的设备发送，已进入提交阶段的记为 `uncertain`，此前中断的记为 `cancelled`，都不重新发送。正常的现场结果通过[动作回执](boot.md#现场变化与动作回执)返回。

## 插件卸载与等待范围

[`UseEmaPlugin.setup` 登记的 `stop`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L304) 在第一次等待前就发起 Room、World 断开和角色停止。[`ActorHost.dispose`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L224) 撤销工具登记，[取消本宿主的联想请求](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/memory-reader.ts#L105)，等启停任务结束后停止仍存活的角色。即使一项清理失败，插件也等三项都结束，再逆序释放房间绑定、Companion、账本和媒体暂存。这样已发出的请求可以在预算账本关闭前完成记账。

**5 秒是宿主发出强制终止信号前的等待时间。** [`ownChild`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/children.ts#L10) 断开 IPC 后等待子进程退出，5 秒未退出就发出 `SIGKILL`。即便父端异常消失，[World](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-main.ts#L185) 和 [Room](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/start.mjs#L497) 也各自监听断开信号，进入清理时另设 3 秒的退出计时器。两者都不限制宿主中所有清理任务的总耗时。

调用清理函数与等待清理完成是两件事：

- Penguin Core `0.2.21` 的 `bootModules` 用 `drain` 同步调用已登记的清理函数，不等待返回的 Promise。[安装用例](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/e2e/use-ema.install.mjs#L161)则逐个等待，两者的返回时刻不同。
- [Companion](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L525) 退订输入、关闭延迟队列和备忘存储。它调用调度器的同步 `dispose`，由 [`disposeAsync`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/activities/scheduler.ts#L535) 在当前调度结束后关闭存储；Companion 不等待这一步。
- [记忆整理器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream-coordinator.ts#L258) 清除待处理通知和定时器，已开始的整理任务没有统一的等待接口。
