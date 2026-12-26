# 宿主与启动

EMA 有 **三个 main**。UseEma 是 Penguin 加载的父插件。它启动一个 World，在打开已配对的本机房间时再按需启动一个 Room。[持续感知与注意力](attention.md)、Actor Session 和记忆在 UseEma 内。不另起常驻服务或模型会话。

## 进程关系图

图表示启动和持有关系，不是在线快照。房间未打开时可以只有父进程和 World；安装更多适配器、创建更多角色都不会增加 main。

## 入口对照

| 入口 | 启动位置 | 持有什么 |
| --- | --- | --- |
| UseEma | Penguin 调用 [`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) | 角色的感知与注意力、[Actor Session](actor.md)、[记忆](memory.md)、工坊路由、输入队列和两个子进程句柄 |
| World | [`WorldProcess.start`](../../packages/use-ema/src/world-client.ts) 启动 [`boot`](../../packages/use-ema/src/world-main.ts) | 一个 [`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) 创建的 Hub，持有内建 [`HD0World`](../../packages/ema/runtime/hd0/world.mjs)、Channel 和已安装的适配器、权限端口与存储 |
| Room | [`RoomProcess.start`](../../packages/use-ema/src/children.ts) 启动 [start.mjs](../../scripts/expression/room/start.mjs) | 本机 HTTP、房间画面、实况与交互。配对和取票仍由宿主内的 [`homeRoutes`](../../packages/ema-world-room/src/device.ts) 负责 |

## Penguin 装配顺序

1. UseEma 解析项目数据目录，在宿主内创建 World、Room 两个进程句柄的管理对象和 [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts)。这时还没有启动子进程或角色。
2. [`collectWorldContributions`](../../packages/use-ema/src/index.ts) 读取已安装插件绑定的模块来源和元数据。[`collectPersonaContributions`](../../packages/use-ema/src/index.ts) 收集角色卡。接着 [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 创建托管运行时，UseEma 在父进程挂载认知、记忆、备忘等路由。
3. [`ownChild`](../../packages/use-ema/src/children.ts) 使用 `fork`，明确指定 `detached: false`。World 装配内建的 HD0 和 Channel，并从已安装模块调用 `createWorld`，绑定入站回调，创建 Hub。启动成功后，World 把注册表中的适配器 ID 和能力交给父端，不传实例或另一份路由表。
4. UseEma 接入房间工作台，挂载 [`createUseEmaRoutes`](../../packages/use-ema/src/routes.ts) 与 [`teacherCommand`](../../packages/use-ema/src/services/teacher-setup.ts)，注册卸载回调，调用 [`ActorHost.restore`](../../packages/use-ema/src/services/actor-host.ts) 排入恢复。此后 Companion 才重放待处理输入。托管角色只由 [注意力](attention.md#谁拥有时钟) 安排下一次机会，不启动重复的空闲时钟。

## 谁在运行

`/world/routes` 包含两侧的路由。认知和记忆请求在父进程处理；适配器请求经 [`worldFetch`](../../packages/use-ema/src/world-http.ts) 交给 World。反向入站、感知与送达回执走同一条 [IPC](../../packages/use-ema/src/world-ipc.ts)。[`runWorldCliCommand`](../../packages/ema/src/cli/world-commands.ts) 只处理 `ls`、`get`、`post`、`defer`，是客户端，不监听端口。找不到正在运行的宿主时直接报离线，旧配置中的 host、port、url 不再用来寻找其他服务；需要指定目标时用 `--url`。QQ 的探测和发送也经同一个适配器，`status --no-probe` 只查配置。

已注册、已挂载、平台已连接、消息已送达是不同状态。看 [World 与输入](world.md) 查 `/world-config` 的挂载列表和平台状态；看 [`ActorHost.status`](../../packages/use-ema/src/services/actor-host.ts) 查角色；不要用工坊 `/health` 代替两者。

## 打开与关闭房间

[`open`](../../packages/ema-world-room/src/device.ts) 校验本机配对与 [`launchPlan`](../../packages/ema-world-room/src/launcher.ts)，调用 UseEma 提供的启动函数。首次打开时，端口被占用就停止，不接管外部服务。只有 UseEma 持有的 Room 从 IPC 确认就绪后，工坊才向本机 `/workbench` 取票。并发打开共享启动，不共享入场票。旧版配对只需[更新启动记录](../../packages/ema-world-room/README.md)，不必重新导入房间或外观。

两个子进程都用 [`connect`](../../packages/use-ema/src/fork-ipc.ts) 和父进程通信。启用现实环境时，Room 通过 UseEma 向 World 申请和读取已授权字段；不在房间中创建第二份适配器或权限库。

**本地角色：** 启动记录明确指定 `--host @actor` 时，[访客端口](../../scripts/expression/room/server/real-world.mjs) 使用既有 IPC，绑定启动时的角色。实况来自同一份 World 投影，操作交回该 Actor；对话用 Studio 的回执接口。没有在线绑定就停止，不尝试 SSH。本地书架初始为空，不借用远端书库或演练读本。这里不提供旧远端专用的声音、历史、轨迹或 QQ 屏幕读取。

**旧远端配对的边界：** 启动本机 Room 并不会迁移远端角色。现有 [`residentReader`](../../scripts/expression/room/server/resident.mjs) 通过 SSH 读配对主机的实况，[`residentNode`](../../scripts/expression/room/server/identity.mjs) 仍会检查旧主机的服务状态，但不启动它。[`studioBridge`](../../scripts/expression/room/server/studio.mjs) 将对话送往对应的 Penguin。旧配对的 QQ 屏幕由同一宿主的 [插件接口](../../packages/use-ema/src/services/qq-screen.ts) 读取，不再执行安装目录的脚本。配对授权、设备、在线账号必须仍然一致。Room 进程已就绪，不代表已看到这个角色的实况。

插件卸载时，UseEma 在第一次等待前就断开两个子进程的 IPC。子进程在父端异常消失时也按断开信号退出。详见 [资源与退出](resources.md)。
