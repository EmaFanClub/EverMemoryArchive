# 资源与退出

资源随持有它的组件释放。Room 退出只解除这次访问；[暂停自主活动](boot.md#工坊里的对话)会释放场景和存档写锁，角色仍能处理来信。**卸载插件不必先暂停伙伴。** 卸载按依赖顺序收尾，保留每位伙伴的启用设置，重新加载时[恢复已启用的角色](boot.md#penguin-装配顺序)。磁盘上保留的记录见[存储与恢复](storage.md)。

## 生命周期表

| 资源 | 持有者与存期 | 释放条件 |
| --- | --- | --- |
| 写锁和检查点 `writer.sqlite` | [`ActorLoop.open`](../../packages/ema-actor/src/runtime/actor/service.mjs) 在读取检查点之前取得[独占写锁](../../packages/ema-actor/src/archive-writer.ts#L130)，持续到该角色关闭 | 恢复失败也要释放。正常关闭时先等在途操作结束，再尝试关闭场景，最后释放写锁 |
| 居住场景和动作计时器 | [HD0](../../plugins/ema-world-room-hd0/runtime/world.mjs) 按打开的存档持有场景，宿主为每次打开分配[独立句柄](../../plugins/use-ema/src/world-client.ts#L135) | 关闭场景清除计时器。旧句柄收到的迟到帧不能进入重开的场景 |
| 页面实况 | 第一页打开时，[房间服务](../../plugins/ema-world-room/runtime/server/http.ts#L120)开始订阅。本机通过 [`WorldProcess.bindRoom`](../../plugins/use-ema/src/world-client.ts#L156) 对接[角色端口](../../plugins/ema-world-room-hd0/resident/managed.mjs#L74)，后开的页面先收到当前画面 | [最后一页关闭](../../plugins/ema-world-room/runtime/server/http.ts#L46)就退订并清除画面。上游断开不能从旧画面恢复互动，也不代表访客已经告别 |
| 原页互动 | [同一条页面连接](boot.md#打开与关闭房间)只把私下的回应交给发起页。本机经受控子进程的 IPC，远端由这一页独占一条 [SSH 互动连接](../../plugins/ema-world-room/runtime/server/contact.mjs#L12) | [另一页接手](../../plugins/ema-world-room-hd0/src/room-actor.ts#L139)时，旧页只保留公开近况。互动断开即撤销许可，不转交、不重放。[明确离开](perception.md#时效与断线)才是离开的证据 |
| 房间的环境读取权限 | 启用现实环境且[本机住处匹配](../../plugins/use-ema/src/children.ts#L125)时，首次读取或申请才[挂载访问端口](../../plugins/use-ema/src/world-main.ts#L154)。不匹配仍可访问已配对的远端住所，但本机天气[返回未连接](../../plugins/use-ema/src/world-client.ts#L183) | Room 进程断开后宿主[请求 `leaveRoom`](../../plugins/use-ema/src/world-client.ts#L243)，移除该端口及[内存中的规则](../../packages/ema-world/src/world-access.ts#L379)。这不会关闭住处 |
| Web 聊天室订阅 | 每个聊天室实例[按会话推送](../../plugins/ema-world-web/src/world.ts#L683)，各会话共用[一个心跳计时器](../../plugins/ema-world-web/src/world.ts#L705) | [注销会话](../../plugins/ema-world-web/src/world.ts#L435)关闭它的订阅，不影响其他会话。最后一位订阅者退出就停发心跳 |
| QQ 网关 | [重连](../../plugins/ema-world-qqbot/src/gateway.ts#L144)时先停掉上一条连接的心跳和重试 | 旧连接的[鉴权](../../plugins/ema-world-qqbot/src/gateway.ts#L404)或[消息处理](../../plugins/ema-world-qqbot/src/gateway.ts#L330)即使稍后报错，也不会让新连接掉线 |
| B 站浏览与轮询 | 主动浏览[按开始时的绑定选账本](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L489)。[默认不轮询](../../plugins/ema-world-bilibili/src/index.ts#L76)，扩展[启用后](../../plugins/ema-world-bilibili/src/world.ts#L477)同类请求不重叠 | 停用时[取消排队中的浏览](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L142)。[停止轮询](../../plugins/ema-world-bilibili/src/world.ts#L493)后，迟到的[评论](../../plugins/ema-world-bilibili/src/world-ingest.ts#L305)和[私信](../../plugins/ema-world-bilibili/src/world-ingest.ts#L393)不再写入 |
| 前台回合租约 | [`enqueueCompanionTurn`](../../plugins/use-ema/src/services/chat-session.ts) 用[回合锁](storage.md#会话与锁)按角色串行执行，租约覆盖推理到提交 | 无论成功或失败都在 `finally` 中释放，不阻塞设备回执写入 |
| 本轮工具调用权 | [`ActorActions.open`](../../plugins/use-ema/src/services/actor-actions.ts) 为实际模型会话登记本轮的收件对象、[现场凭证和可用的 World](../../plugins/use-ema/src/services/actor-actions.ts#L13)、可选的记忆来源 | [`runForeground`](../../plugins/use-ema/src/services/actor-runner.ts) 在任务结束、失败或取消时撤销登记，再等在途操作结束。排队中尚未执行的调用随登记失效；卸载时清空登记 |
| 公共书架 | `item` 标识[同一角色实例、浏览范围和摘录](../../plugins/use-ema/src/services/reading.ts#L66)。它不是凭证，重读要有本轮 `here` 并重新通过授权 | World 只为[对应的实例](../../plugins/use-ema/src/services/reading.ts#L27)取消后台刷新。角色离线不删除缓存或翻阅记录 |
| 模型会话句柄 | [`runActorSession`](../../packages/ema-actor/src/cognition/actor-session.ts) 根据当前绑定决定复用或替换 | 更换本地句柄不删除角色日志，也不向模型服务发送删除历史的请求 |
| 预算账本 | 宿主和 World 分别按数据库路径[缓存账本](../../plugins/use-ema/src/services/budget-ledger.ts#L23)，角色实例改变时更换 | 各进程卸载时关闭缓存。迟到的整理用量[先核对原角色实例](../../plugins/use-ema/src/services/budget-ledger.ts#L22)，临时打开的账本随用随关 |

**只看实况不会打扰怜。** 你看见床边的手机从「打开中」变成「使用中」，或「已发送」提示消失，都是[房间在更新画面](../../plugins/ema-world-room-hd0/src/room-watch.ts#L38)。[开始或停止观看](../../plugins/ema-world-room-hd0/src/room-watch.ts#L59)也不会让她多想一次、翻查回忆或改变下次观察的时间。设备真正空出来会影响她能做什么，即使没人看也要[按时处理](../../packages/ema-actor/src/runtime/actor/service.mjs#L219)。她是否已醒，仍看[住处的回执](world.md#行动与回执)。

**Room 的空闲期。** 本地角色的 Room 每 15 秒检查一次。[还有页面连着](../../plugins/ema-world-room/runtime/start.mjs#L481)时，哪怕一直只看也不会因空闲退出。没有活跃或正在建立的连接，距最后一次有效请求（含[成功取票](../../plugins/ema-world-room/runtime/start.mjs#L242)）超过 155 秒就[退出子进程](../../plugins/ema-world-room/runtime/start.mjs#L482)，下次再开。已有远程配对可[保留本机监听](../../plugins/ema-world-room/runtime/start.mjs#L483)，不因此延长远端的实况订阅。

## 启动失败的边界

**World 决定插件能否完成装配。** [宿主](../../plugins/use-ema/src/world-client.ts#L103) 为启动握手设置 35 秒计时器。启动报错或到期会请求子进程停止。父端等待退出，[`setup`](../../plugins/use-ema/src/index.ts#L287) 走统一清理路径并向 Penguin 报错，不在宿主内另建 Hub。

子进程按适配器的装配进度移交清理责任：

1. [World 子进程](../../plugins/use-ema/src/world-main.ts#L72)先核对已安装模块和导出的工厂，再逐个创建适配器。每个实例一创建就[交给 Hub 保管](../../plugins/use-ema/src/world-main.ts#L97)，之后的绑定或下一个工厂失败也能释放它。
2. [WorldHub](../../packages/ema-world/src/world-hub.ts#L36) 在适配器启动成功后改为持有返回的句柄。出错时先释放未完成启动的实例，再逆序释放已有句柄。单个清理函数抛错不妨碍后续清理。
3. [World 退出](../../plugins/use-ema/src/world-main.ts#L186)时取消待处理的 HTTP 请求，关闭[公共书架](../../plugins/use-ema/src/routes/hub-sticker-surf-routes.ts#L318)、Hub、预算账本及按需打开的插件存储。

**角色和 Room 分别启动。** 单个[角色恢复](../../plugins/use-ema/src/services/actor-host.ts#L339)失败时，宿主把该角色标为离线。Room 进程启动后，宿主最多等 35 秒接收[端口就绪通知](../../plugins/use-ema/src/children.ts#L119)。进程提前退出、通知无效或超时均视为启动失败，清理后可以重试。就绪后的[取票失败](../../plugins/ema-world-room/src/device.ts#L52)只拒绝本次访问，不能据此判断进程已退出。

## 运行中断与恢复

- **暂停角色。** [`ActorHost.setEnabled`](../../plugins/use-ema/src/services/actor-host.ts) 先保存停用状态，再按该角色的启停顺序执行关闭。宿主中断观察，[`ActorLoop.close`](../../packages/ema-actor/src/runtime/actor/service.mjs) 停表并等待在途操作。绑定已失效或常规观察仍在决策时，不用关闭时的状态覆盖已保存的进度。
- **单个场景失效。** [HD0 的计时回调](../../plugins/ema-world-room-hd0/runtime/world.mjs#L76) 在推进或发布失败时移除该场景，发送空帧通知宿主停止对应角色。其他场景可以继续运行。若此时手动恢复该角色，宿主会[等旧场景释放写锁](../../plugins/use-ema/src/services/actor-host.ts#L266)，再核对角色实例、授权和启用状态。等待期间已暂停或重建的角色不会被这次请求启动。
- **World 进程断开。** [IPC 通道](../../plugins/use-ema/src/fork-ipc.ts#L36)先拒绝尚未完成的调用，不自动重发。宿主随后[清空挂载清单](../../plugins/use-ema/src/world-client.ts#L91)，通知关联角色离线，释放上下文句柄，取消待确认的响应动作。新的适配器请求返回 `503`。插件不会自动重启 World。

重新打开存档时，宿主从[同一份检查点](../../packages/ema-actor/src/runtime/actor/service.mjs#L26)恢复角色，只接续当前住处的物理状态。中断只能停止本地等待，不能撤回已经发出的消息。见[设备投递的恢复边界](storage.md#世界与适配器)和[动作回执](boot.md#现场变化与动作回执)。

## 插件卸载与等待范围

**先交还场景，再关闭 World。** [插件的卸载回调](../../plugins/use-ema/src/index.ts#L325)同时通知 Room、角色和 Companion 停止，保留与 World 的通信。角色等在途操作结束，若有场景就[通知 World 关闭](../../plugins/use-ema/src/world-client.ts#L140)，最后[释放存档写锁](../../packages/ema-actor/src/runtime/actor/service.mjs#L349)。

[`ActorHost.dispose`](../../plugins/use-ema/src/services/actor-host.ts) 撤销工具登记、[释放记忆实例](../../plugins/use-ema/src/services/actor-host.ts#L346)，等启停任务结束后停止其余角色。检索会[取消未完成的工作](../../plugins/use-ema/src/services/memory-reader.ts#L114)，已发出的模型请求仍要结算。即使某项清理失败，插件也会等三方收尾，再[关闭 World](../../plugins/use-ema/src/index.ts#L324)，最后逆序释放房间绑定、账本、媒体暂存和其他注册，并报告错误。

**子进程退出。** [`ownChild`](../../plugins/use-ema/src/children.ts) [断开 IPC](../../plugins/use-ema/src/children.ts#L32) 后等待子进程退出，5 秒未退出就发出 `SIGKILL`。即便父端异常消失，[World](../../plugins/use-ema/src/world-main.ts#L186) 和 [Room](../../plugins/ema-world-room/runtime/start.mjs#L462) 也各自监听断开信号，进入清理时另设 3 秒的退出计时器。两者都不限制宿主中所有清理任务的总耗时。

调用清理函数与等待清理完成是两件事：

- Penguin Core `0.2.21` 的 `bootModules` 用 `drain` 同步调用已登记的清理函数，不等待返回的 Promise。[离线安装检查](../../e2e/use-ema.install.mjs#L185)逐个等待清理完成，不能据此判断桌面宿主何时已退出。
- [Companion](../../plugins/use-ema/src/services/companion-runtime.ts#L344) 关闭收件入口，取消等待入场的任务和延迟提醒，[最多等 5 秒](../../plugins/use-ema/src/services/companion-runtime.ts#L352)让[各角色正在处理的批次](../../packages/ema-actor/src/input-batcher.ts#L644)结束，再关闭收件箱、整理器和投递存储。超时不代表消息未发出，重启按[收件箱里的记录](storage.md#世界与适配器)处理。
- [记忆整理器](../../packages/ema-persona/src/dreaming/micro-dream-coordinator.ts#L148) 清除待处理通知和定时器，已开始的整理任务没有统一的等待接口。
