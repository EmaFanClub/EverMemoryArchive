# 宿主与启动

Penguin 加载 `use-ema` 插件接入 EMA。角色的[感知](perception.md)、[注意力](attention.md)、[Actor Session](actor.md) 和[记忆](memory.md)都在 **Penguin 宿主进程**内运行。插件启动一个 World 子进程；打开已配对的本机房间时，才按需启动 Room。

## 进程关系图

三个启动入口不都创建新进程。Penguin 在自己的进程里调用插件入口；World 与 Room 是它管理的同级子进程。增加角色或适配器不会为它们各起一个进程。

## 入口对照

| 入口 | 启动位置 | 持有什么 |
| --- | --- | --- |
| Penguin 宿主 | Penguin 调用插件的 [`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) | 角色运行时、工坊路由、输入队列、存档写锁和子进程句柄 |
| World | [`WorldProcess.start`](../../packages/use-ema/src/world-client.ts) 启动 [`boot`](../../packages/use-ema/src/world-main.ts) | [`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) 创建唯一的 Hub，管理内置居住场景（HD0，[`HD0World`](../../packages/ema/runtime/hd0/world.mjs)）、Channel、已安装的适配器、权限端口与存储 |
| Room | [`RoomProcess.start`](../../packages/use-ema/src/children.ts) 启动 [start.mjs](../../scripts/expression/room/start.mjs) | 本机 HTTP、房间画面、实况与交互。配对和取票仍由宿主内的 [`homeRoutes`](../../packages/ema-world-room/src/device.ts) 负责 |

## 变化与回执怎么传

图中的“变化 · 回执”不需要另起服务。以[总览里的阅读灯](README.md#行动的结果如何影响下一轮)为例，World 既能主动推送，也能随命令返回结果。两者复用与宿主之间的同一条[双向进程通信通道（IPC）](../../packages/use-ema/src/fork-ipc.ts)。

1. **角色调暗灯。** 宿主通过 [`WorldCalls.scene`](../../packages/use-ema/src/world-ipc.ts) 发送命令。`started` 只表示开始，灯还没暗。动作到期时，World 可通过 [`HostCalls.physical`](../../packages/use-ema/src/world-ipc.ts) 主动送回带有完成事件的现场帧，不用等 Room 心跳或角色再次提问。若处理下一条命令时先发现动作已完成，事件也可以随该命令返回。
2. **来访者把灯调亮。** 本机 Room 把操作交给绑定的角色，角色再请求 HD0 执行。[`HD0World.request`](../../packages/ema/runtime/hd0/world.mjs) 在一次往返里返回 `{ value, frame }`，既有操作结果，也有亮度变化，不用再发一次查询。[`Scene.frame`](../../packages/ema/runtime/hd0/scene.mjs) 传的是状态、变化和事件，不是屏幕画面。

两条路径都把现场帧交给 [`ActorRuntime.receive`](../../packages/ema/runtime/actor/service.mjs)。更新当前工具的回执要对上记录键和动作 ID；亮度变化能否进入[感知](perception.md)，还要看双方是否共同见证。宿主通过 [`WorldProcess.bindRoom`](../../packages/use-ema/src/world-client.ts) 订阅这个角色的实况，只将可见部分转给 Room。Room 不直接订阅整个 World。

**断线不等于动作没发生。** World 断开时，未完成的 IPC 调用被拒绝，关联角色离线；宿主仍能对新的适配器路由请求返回 `503`。插件不自动重启 World，也不重发失败的 IPC 调用。下次插件启动时，[`ActorRuntime.open`](../../packages/ema/runtime/actor/service.mjs) 从宿主已保存的进度恢复，[`WorldProcess.openScene`](../../packages/use-ema/src/world-client.ts) 分配新句柄，旧场景的迟到帧不能进入新场景。可对照[进程与断线用例](../../packages/use-ema/tests/world-process.spec.ts)。

## 为什么保留 World 子进程

分进程是现行[架构约定](../../specs/ARCHITECTURE.md)，不是传递变化和回执的必要条件。World 还运行所有已挂载的适配器。分开后，适配器的同步阻塞不会直接占住 Penguin 的事件循环；卸载时若子进程卡住，宿主还能[单独终止它](resources.md#正常卸载与异步缺口)。但这些适配器和 HD0 共用一个 World，彼此没有进程隔离。

把 World 放进 Penguin 可以省掉一个常驻进程，不必跨进程序列化现场帧、[转发和取消 HTTP 流](../../packages/use-ema/src/world-http.ts)或移交 QQ 观察连接（[`WorldProcess.handleUpgrade`](../../packages/use-ema/src/world-client.ts)）。但仍要保证同一场景只有一个写入者，核对迟到的回执属于哪个动作。比如 QQ 可能已经收到消息，宿主却没拿到确认，换成函数调用也不能盲目重发。

目前没有必要为传递变化和回执合并进程。若实测常驻内存或 IPC 耗时成了瓶颈，再评估宿主能否承受适配器阻塞或崩溃，以及插件卸载能否可靠收尾。

## Penguin 装配顺序

1. 插件解析项目数据目录，在宿主内创建 World、Room 的进程管理对象和 [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts)。这时还没有启动子进程或角色。
2. [`collectWorldContributions`](../../packages/use-ema/src/index.ts) 读取已安装插件绑定的模块来源和元数据。[`collectPersonaContributions`](../../packages/use-ema/src/index.ts) 收集角色卡。接着 [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 创建托管运行时，插件在宿主内挂载认知、记忆、备忘等路由。
3. [`ownChild`](../../packages/use-ema/src/children.ts) 使用 `fork`，明确指定 `detached: false`。World 装配内建的 HD0 和 Channel，并从已安装模块调用 `createWorld`，绑定入站回调，创建 Hub。启动成功后，World 把注册表中的适配器 ID 和能力交给父端，不传实例或另一份路由表。
4. 插件接入房间工作台，挂载 [`createUseEmaRoutes`](../../packages/use-ema/src/routes.ts) 与 [`teacherCommand`](../../packages/use-ema/src/services/teacher-setup.ts)，注册卸载回调，调用 [`ActorHost.restore`](../../packages/use-ema/src/services/actor-host.ts) 排入恢复。此后 Companion 才重放待处理输入。托管角色只由[注意力](attention.md#谁拥有时钟)安排下一次机会，不启动重复的空闲时钟。

## 谁在运行

`/world/routes` 包含两侧的路由。认知和记忆请求在宿主处理；适配器请求经 [`worldFetch`](../../packages/use-ema/src/world-http.ts) 交给 World。适配器通过 [`HostCalls`](../../packages/use-ema/src/world-ipc.ts) 把来信和感知通知交给宿主。并非所有操作都只需一次往返。例如 [`replyToQQBotChannel`](../../packages/ema-world-qqbot/src/outbound.ts) 发送 QQ 回复前要向宿主申请并复核，平台返回消息 ID 后才通知宿主已发送。

[`runWorldCliCommand`](../../packages/ema/src/cli/world-commands.ts) 只处理 `ls`、`get`、`post`、`defer`，是客户端，不监听端口。找不到正在运行的宿主时直接报离线，旧配置中的 host、port、url 不再用来寻找其他服务；需要指定目标时用 `--url`。QQ 的探测和发送也经同一个适配器，`status --no-probe` 只查配置。

已注册、已挂载、平台已连接、消息已发送是不同状态。看[世界与适配器](world.md#世界与适配器)查路由归属、`/world-config` 的挂载列表和平台状态；看 [`ActorHost.status`](../../packages/use-ema/src/services/actor-host.ts) 查角色；不要用工坊 `/health` 代替两者。

## 打开与关闭房间

[`open`](../../packages/ema-world-room/src/device.ts) 校验本机配对与 [`launchPlan`](../../packages/ema-world-room/src/launcher.ts)，调用宿主提供的启动函数。首次打开时，端口被占用就停止，不接管外部服务。只有宿主启动的 Room 通过 IPC 确认就绪后，工坊才向本机 `/workbench` 取票。并发打开共享启动，不共享入场票。旧版配对只需[更新启动记录](../../packages/ema-world-room/README.md)，不必重新导入房间或外观。

两个子进程各用 [`connect`](../../packages/use-ema/src/fork-ipc.ts) 与宿主通信。启用现实环境时，Room 通过宿主向 World 申请和读取已授权字段；不在房间中创建第二份适配器或权限库。

**本地角色：** 启动记录明确指定 `--host @actor` 时，[访客端口](../../scripts/expression/room/server/real-world.mjs) 使用既有 IPC，绑定启动时的角色。实况来自同一份 World 投影，操作交回该 Actor；对话用 Studio 的回执接口。没有在线绑定就停止，不尝试 SSH。本地书架初始为空，不借用远端书库或演练读本。这里不提供旧远端专用的声音、历史、轨迹或 QQ 屏幕读取。

**旧远端配对的边界：** 启动本机 Room 并不会迁移远端角色。现有 [`residentReader`](../../scripts/expression/room/server/resident.mjs) 通过 SSH 读配对主机的实况，[`residentNode`](../../scripts/expression/room/server/identity.mjs) 仍会检查旧主机的服务状态，但不启动它。[`studioBridge`](../../scripts/expression/room/server/studio.mjs) 将对话送往对应的 Penguin。旧配对的 QQ 屏幕由同一宿主的 [插件接口](../../packages/use-ema/src/services/qq-screen.ts) 读取，不再执行安装目录的脚本。配对授权、设备、在线账号必须仍然一致。Room 进程已就绪，不代表已看到这个角色的实况。

关闭 Room 会解除本次订阅和临时在场关系，不停止角色或 World。插件卸载时，宿主在第一次等待前就断开两个子进程的 IPC。子进程在父端异常消失时也按断开信号退出。详见[资源与退出](resources.md)。
