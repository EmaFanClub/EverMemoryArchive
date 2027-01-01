# 资源与退出

[EMA 应用](boot.md#进程关系图)在 Penguin 进程内持有角色、收件箱和两个子进程的连接。关闭 Room 只结束来访；[暂停伙伴](boot.md#工坊里的对话)会释放她的场景与存档写锁，不禁止私聊。停止应用会关闭这份应用持有的资源，保留[各伙伴的启用设置](storage.md)。

## 生命周期表

| 资源 | 持有者与存期 | 释放条件 |
| --- | --- | --- |
| 写锁和检查点 `writer.sqlite` | [`ObservationClock.open`](../../packages/ema-penguin/src/observation.ts) 在读取检查点之前取得[独占写锁](../../packages/ema-penguin/src/runtime-lease.ts#L130)，持续到该角色关闭 | 恢复失败也要释放。正常关闭时先等在途操作结束，再尝试关闭场景，最后释放写锁 |
| 居住场景和动作计时器 | [HD0](../../plugins/ema-world-room-hd0/runtime/world.mjs) 按打开的存档持有场景，宿主为每次打开分配[独立句柄](../../packages/ema/src/world/world-client.ts#L153) | 关闭场景清除计时器。旧句柄收到的迟到帧不能进入重开的场景 |
| 页面实况 | 第一页打开时，[房间服务](../../plugins/ema-world-room/runtime/server/http.ts#L120)开始订阅。本机通过 [`WorldProcess.bindRoom`](../../packages/ema/src/world/world-client.ts#L174) 对接[角色端口](../../plugins/ema-world-room-hd0/resident/managed.mjs#L76)，后开的页面先收到当前画面 | [最后一页关闭](../../plugins/ema-world-room/runtime/server/http.ts#L46)就退订并清除画面。上游断开不能从旧画面恢复互动，也不代表访客已经告别 |
| 原页互动 | [同一条页面连接](boot.md#打开与关闭房间)只把私下的回应交给发起页。本机经受控子进程的 IPC，远端由这一页独占一条 [SSH 互动连接](../../plugins/ema-world-room/runtime/server/contact.mjs#L12) | [另一页接手](../../plugins/ema-world-room-hd0/src/room-visit.ts#L139)时，旧页只保留公开近况。互动断开即撤销许可，不转交、不重放。[明确离开](perception.md#时效与断线)才是离开的证据 |
| 房间的环境读取权限 | 启用现实环境且[本机住处匹配](../../packages/ema/src/world/children.ts#L133)时，首次读取或申请才[挂载访问端口](../../packages/ema/src/world/world-main.ts#L169)。不匹配仍可访问已配对的远端住所，但本机天气[返回未连接](../../packages/ema/src/world/world-client.ts#L201) | Room 进程断开后宿主[请求 `leaveRoom`](../../packages/ema/src/world/world-client.ts#L261)，移除该端口及[内存中的规则](../../packages/ema-world/src/world-access.ts#L379)。这不会关闭住处 |
| Web 聊天室订阅 | 每个聊天室实例[按会话推送](../../plugins/ema-world-web/src/world.ts#L675)，各会话共用[一个心跳计时器](../../plugins/ema-world-web/src/world.ts#L697) | [注销会话](../../plugins/ema-world-web/src/world.ts#L427)关闭它的订阅，不影响其他会话。最后一位订阅者退出就停发心跳 |
| QQ 网关 | [重连](../../plugins/ema-world-qqbot/src/gateway.ts#L144)时先停掉上一条连接的心跳和重试 | 旧连接的[鉴权](../../plugins/ema-world-qqbot/src/gateway.ts#L404)或[消息处理](../../plugins/ema-world-qqbot/src/gateway.ts#L330)即使稍后报错，也不会让新连接掉线 |
| B 站浏览与轮询 | 主动浏览[按开始时的绑定选账本](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L486)。[默认不轮询](../../plugins/ema-world-bilibili/src/index.ts#L74)，扩展[启用后](../../plugins/ema-world-bilibili/src/world.ts#L467)同类请求不重叠 | 停用时[取消排队中的浏览](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L139)。[停止轮询](../../plugins/ema-world-bilibili/src/world.ts#L483)后，迟到的[评论](../../plugins/ema-world-bilibili/src/world-ingest.ts#L305)和[私信](../../plugins/ema-world-bilibili/src/world-ingest.ts#L393)不再写入 |
| 前台回合租约 | [`enqueueCompanionTurn`](../../packages/ema/src/actors/chat-session.ts) 用[回合锁](storage.md#会话与锁)按角色串行执行，租约覆盖推理到提交 | 无论成功或失败都在 `finally` 中释放，不阻塞设备回执写入 |
| 本轮工具调用权 | Actor [为获准的对象和世界分配引用](../../packages/ema-actor/src/actions.ts#L21)，[`ActorMcp.open`](../../packages/ema-actor/src/mcp.ts) 向实际模型会话登记本轮能力 | 任务结束、失败或取消时[撤销登记](../../packages/ema-actor/src/mcp.ts#L56)，再等在途操作结束。排队中尚未执行的调用随登记失效；卸载时清空登记 |
| 公共书架 | `item` 标识[同一角色实例、浏览范围和摘录](../../packages/ema-world/src/reading/discovery.ts#L210)。它不是凭证，重读要有本轮 `here` 并重新通过授权 | World 只为[对应的实例](../../packages/ema/src/world/hub-sticker-surf-routes.ts#L170)取消后台刷新。角色离线不删除缓存或翻阅记录 |
| 模型会话句柄 | [角色会话](../../packages/ema-actor/src/session.ts#L69)根据当前绑定决定复用或替换 | 更换本地句柄不删除角色日志，也不向模型服务发送删除历史的请求 |
| 预算账本 | [按角色打开](../../packages/ema/src/budget-ledger.ts#L17)，迟到的结算先[核对实例](../../packages/ema/src/budget-ledger.ts#L22) | [查余额](../../packages/ema/src/management/world-budget.ts#L230)和[登记用量](../../packages/ema/src/budget-ledger.ts#L42)各自持有连接，操作结束就关闭，多个进程只共享账本文件 |

**只看实况不会打扰怜。** 你看见床边的手机从「打开中」变成「使用中」，或「已发送」提示消失，都是[房间在更新画面](../../plugins/ema-world-room-hd0/src/room-watch.ts#L38)。[开始或停止观看](../../plugins/ema-world-room-hd0/src/room-watch.ts#L59)也不会让她多想一次、翻查回忆或改变下次观察的时间。设备真正空出来会影响她能做什么，即使没人看也要[按时处理](../../packages/ema-penguin/src/observation.ts#L222)。她是否已醒，仍看[住处的回执](world.md#行动与回执)。

**Room 的空闲期。** 本地角色的 Room 每 15 秒检查一次。[还有页面连着](../../plugins/ema-world-room/runtime/start.mjs#L481)时，哪怕一直只看也不会因空闲退出。没有活跃或正在建立的连接，距最后一次有效请求（含[成功取票](../../plugins/ema-world-room/runtime/start.mjs#L242)）超过 155 秒就[退出子进程](../../plugins/ema-world-room/runtime/start.mjs#L482)，下次再开。已有远程配对可[保留本机监听](../../plugins/ema-world-room/runtime/start.mjs#L483)，不因此延长远端的实况订阅。

## 启动失败的边界

**World 就绪前不会开始取件。** 应用为[启动握手](../../packages/ema/src/world/world-client.ts#L116)设置 35 秒计时器。报错或超时会停止子进程，等它退出。若启动任一步失败，[`startEma`](../../packages/ema/src/main.ts) 等已取得的资源[逆序释放](../../packages/ema/src/main.ts#L110)再报告错误，不在父进程另建 Hub。

子进程按适配器的装配进度移交清理责任：

1. [World 子进程](../../packages/ema/src/world/world-main.ts#L79)先核对已安装模块和导出的工厂，再逐个创建适配器。每个实例一创建就[交给 Hub 保管](../../packages/ema/src/world/world-main.ts#L103)，之后的绑定或下一个工厂失败也能释放它。
2. [WorldHub](../../packages/ema-world/src/world-hub.ts#L36) 在适配器启动成功后改为持有返回的句柄。出错时先释放未完成启动的实例，再逆序释放已有句柄。单个清理函数抛错不妨碍后续清理。
3. [World 退出](../../packages/ema/src/world/world-main.ts#L201)时取消待处理的 HTTP 请求，关闭[公共书架](../../packages/ema/src/world/hub-sticker-surf-routes.ts#L179)、Hub 及按需打开的插件存储。

**角色和 Room 分别启动。** 单个[角色恢复](../../packages/ema/src/actors/actor-host.ts#L500)失败时，宿主把该角色标为离线。Room 进程启动后，宿主最多等 35 秒接收[端口就绪通知](../../packages/ema/src/world/children.ts#L127)。进程提前退出、通知无效或超时均视为启动失败，清理后可以重试。就绪后的[取票失败](../../plugins/ema-world-room/src/device.ts#L52)只拒绝本次访问，不能据此判断进程已退出。

## 运行中断与恢复

- **暂停角色。** [`ActorHost.setEnabled`](../../packages/ema/src/actors/actor-host.ts) 先保存停用状态，再按该角色的启停顺序执行关闭。宿主中断观察，[`ObservationClock.close`](../../packages/ema-penguin/src/observation.ts) 停表并等待在途操作。绑定已失效或常规观察仍在决策时，不用关闭时的状态覆盖已保存的进度。
- **单个场景失效。** [HD0 的计时回调](../../plugins/ema-world-room-hd0/runtime/world.mjs#L76) 在推进或发布失败时移除该场景，发送空帧通知宿主停止对应角色。其他场景可以继续运行。若此时手动恢复该角色，宿主会[等旧场景释放写锁](../../packages/ema/src/actors/actor-host.ts#L421)，再核对角色实例、授权和启用状态。等待期间已暂停或重建的角色不会被这次请求启动。
- **World 断线。** [IPC 通道](../../packages/ema-world/src/fork-ipc.ts#L36)拒绝未完成的调用，不重放。应用[清空挂载清单](../../packages/ema/src/world/world-client.ts#L103)，通知关联场景离线，释放上下文和待确认动作。断线触发[整个应用收尾](../../packages/ema/src/main.ts#L102)，不会自动重启 World。未能转交的适配器请求返回 `503`。
- **Room 断线。** 应用只[释放这一端的互动和实况订阅](../../packages/ema/src/world/world-client.ts#L258)。World 和角色继续运行；下次配对打开时可[重新启动 Room](../../packages/ema/src/world/children.ts#L102)。

重新打开存档时，宿主从[同一份检查点](../../packages/ema-penguin/src/observation.ts#L96)恢复角色，只接续当前住处的物理状态。中断只能停止本地等待，不能撤回已经发出的消息。见[设备投递的恢复边界](storage.md#世界与适配器)和[动作回执](boot.md#现场变化与动作回执)。

## 插件卸载与等待范围

**先停用入口，再释放它们依赖的服务。** Penguin 调用[插件登记的停止函数](../../plugins/use-ema/src/index.ts#L326)。[`startEma`](../../packages/ema/src/main.ts) 用同一个清理栈处理启动失败、卸载和断线；反复调用 `stop()` 返回[同一个 Promise](../../packages/ema/src/main.ts#L51)。

1. 撤下[本次接入的转发](../../plugins/use-ema/src/index.ts#L329)与[来访启动函数](../../packages/ema/src/main.ts#L96)。收件箱停止取件并等待在途回执，随后关闭已创建的 Room。
2. [`ActorHost.dispose`](../../packages/ema/src/actors/actor-host.ts) 撤销角色工具，等启停和角色任务结束，再[释放整理器和记忆实例](../../packages/ema/src/actors/actor-host.ts#L515)。正常退出时 World 仍可用，角色先[交还场景](../../packages/ema/src/world/world-client.ts#L158)再[释放存档写锁](../../packages/ema-penguin/src/observation.ts#L268)。
3. 应用[关闭 World](../../packages/ema/src/main.ts#L65)，清理媒体暂存区，最后释放[插件交付的本机资源](../../plugins/use-ema/src/index.ts#L114)。某项清理报错，其余项目仍会执行。

**子进程退出。** [`ownChild`](../../packages/ema/src/world/children.ts) [断开 IPC](../../packages/ema/src/world/children.ts#L34) 后等待子进程退出，5 秒未退出就发出 `SIGKILL`。即便父端异常消失，[World](../../packages/ema/src/world/world-main.ts#L201) 和 [Room](../../plugins/ema-world-room/runtime/start.mjs#L462) 也各自监听断开信号，进入清理时另设 3 秒的退出计时器。两者都不限制宿主中所有清理任务的总耗时。

调用清理函数与等待清理完成是两件事：

- Penguin Core `0.2.21` 的 `bootModules` 用 `drain` 同步调用已登记的清理函数，不等待返回的 Promise。[离线安装检查](../../e2e/use-ema.install.mjs#L185)逐个等待清理完成，不能据此判断桌面宿主何时已退出。
- 收件箱取消等待入场的任务和未到期的提醒，给[正在处理的批次](../../packages/ema-cognition/src/input-batcher.ts#L630)和已开始的延迟接话[合计最多 5 秒](../../packages/ema/src/inbox/inbox.ts#L318)收尾。超时不代表未发出，重启按[交接记录](storage.md#世界与适配器)恢复。
- [记忆整理器](../../packages/ema-persona/src/dreaming/micro-dream-coordinator.ts#L148) 不再接收新任务，清空未开始的通知与定时器，等已启动的整理队列结束。这与收件箱的 5 秒期限分开。
