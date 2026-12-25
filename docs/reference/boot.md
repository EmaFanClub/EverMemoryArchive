# 宿主与启动

EMA 有 **三个 main**。UseEma 是 Penguin 加载的父插件。它启动一个 World，在打开已配对的本机房间时再按需启动一个 Room。Life、Actor 和记忆都在 UseEma 内。

## 进程关系图

图表示启动和持有关系，不是在线快照。房间未打开时可以只有父进程和 World；安装更多适配器、创建更多角色都不会增加 main。

## 入口对照

| 入口 | 启动位置 | 持有什么 |
| --- | --- | --- |
| UseEma | Penguin 调用 [`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) | 角色、生活时钟、[Actor Session](actor.md)、[记忆](memory.md)、工坊路由、输入队列和两个子进程句柄 |
| World | [`WorldProcess.start`](../../packages/use-ema/src/world-client.ts) 启动 [`boot`](../../packages/use-ema/src/world-main.ts) | 一个 [`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) 创建的 Hub，统一挂载各 World 的适配器、权限端口和存储 |
| Room | [`RoomProcess.start`](../../packages/use-ema/src/children.ts) 启动 [start.mjs](../../scripts/expression/room/start.mjs) | 本机 HTTP、房间画面、实况与交互。配对和取票仍由宿主内的 [`homeRoutes`](../../packages/ema-world-room/src/device.ts) 负责 |

## Penguin 装配顺序

1. [`collectWorldContributions`](../../packages/use-ema/src/index.ts) 读取已安装插件绑定的模块来源和元数据。[`collectPersonaContributions`](../../packages/use-ema/src/index.ts) 收集角色卡。两者都不启动角色或适配器。
2. UseEma 创建 [`LifeHost`](../../packages/use-ema/src/services/life-host.ts) 与 [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts)，在父进程挂载认知、记忆、备忘等路由。
3. [`ownChild`](../../packages/use-ema/src/children.ts) 使用 `fork`，明确指定 `detached: false`。World 从已安装模块调用 `createWorld`，绑定入站回调，创建 Hub，再把已挂载的能力和路由表交还父端。宿主不再创建备用 Hub。
4. UseEma 接入房间工作台，挂载 [`createUseEmaRoutes`](../../packages/use-ema/src/routes.ts) 与 [`teacherCommand`](../../packages/use-ema/src/services/teacher-setup.ts)，注册卸载回调，调用 [`LifeHost.restore`](../../packages/use-ema/src/services/life-host.ts) 排入恢复。此后 Companion 才重放待处理输入并启动活动调度。

## 谁在运行

`/world/routes` 包含两侧的路由。认知和记忆请求在父进程处理；适配器请求经 [`worldFetch`](../../packages/use-ema/src/world-http.ts) 交给 World。反向入站、感知与送达回执走同一条 [IPC](../../packages/use-ema/src/world-ipc.ts)。[`runWorldCliCommand`](../../packages/ema/src/cli/world-commands.ts) 只处理 `ls`、`get`、`post`、`defer`，是客户端，不监听端口。找不到正在运行的宿主时直接报离线，旧配置中的 host、port、url 不再用来寻找其他服务；需要指定目标时用 `--url`。QQ 的探测和发送也经同一个适配器，`status --no-probe` 只查配置。

已注册、已挂载、平台已连接、消息已送达是不同状态。看 [World 与输入](world.md) 查适配器；看 [`LifeHost.status`](../../packages/use-ema/src/services/life-host.ts) 查角色；不要用工坊 `/health` 代替两者。

## 打开与关闭房间

[`open`](../../packages/ema-world-room/src/device.ts) 先向本机 `/workbench` 取票。只有明确拒绝连接且本机配对允许冷启动时，才校验 [`launchPlan`](../../packages/ema-world-room/src/launcher.ts) 并调用 UseEma 提供的启动函数。并发打开共享启动，不共享入场票。收到 ready 后保留 IPC。已经存在的外部服务不会被接管或终止。

若配对对象在另一台机器，[`residentReader`](../../scripts/expression/room/server/resident.mjs) 通过 SSH 读取实况；[`studioBridge`](../../scripts/expression/room/server/studio.mjs) 将对话送往对应的 Penguin。Room 不在本地复制远端角色。

插件卸载时，UseEma 在第一次等待前就断开两个子进程的 IPC。子进程在父端异常消失时也按断开信号退出。详见 [资源与退出](resources.md)。
