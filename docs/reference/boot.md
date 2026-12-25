# 宿主与启动

**五个入口不等于五个进程。** 同一个 Penguin 宿主可以加载 EMA 和 Room 两个插件。前者在宿主内装配 WorldHub 和托管 Life，后者注册房间路由。托管 Life 按角色启动时钟，不为每个角色另开进程。

## 进程关系图

[托管 Life 和独立 Life](life.md#谁拥有时钟) 都要先通过 [`acquireLifeLease`](../../packages/ema/src/life-lease.ts) 取得 `writer.sqlite` 的写锁。**同一份生活存档同时只能有一个写者。** 打开 Room 不会再启动一份 Life，也不会新建一份 [Actor Session](actor.md)。

## 入口对照

| 场景 | 源码入口 | 进程边界 |
| --- | --- | --- |
| Penguin 托管 | [`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) | 宿主调用插件。`LifeHost` 在进程内调用 [`startClock`](../../packages/ema/runtime/life/managed.mjs)，不为每个角色启动子进程 |
| 房间工作台 | [`homeRoutes`](../../packages/ema-world-room/src/device.ts) | [`EmaRoomPlugin.setup`](../../packages/ema-world-room/src/index.ts) 在宿主中注册路由。`status` 只查配对，`open` 才会连接或按需启动独立的 Room 服务 |
| 独立居民 | [`runOwner`](../../packages/ema/runtime/life/standalone.mjs) | 单独启动的 Node 进程持有生活时钟。[`openGate`](../../packages/ema/runtime/life/gate.mjs) 在进程内监听本地套接字 |
| 命令行 | [`runEmaCli`](../../packages/ema/src/cli.ts) | 每次执行 `ema` 都从这里分派子命令。`ema run` 进入 [`createMinimalPrototype`](../../packages/ema/src/minimal.ts)，不是托管入口 |
| 独立 World 服务 | [`ensureSharedWorldServer`](../../packages/ema/src/world-server.ts) | `ema world serve` 直接在 CLI 进程里监听 HTTP，不再派生服务进程，也不启动完整的伴侣运行时 |

**怎样数进程？** 先运行 `ema world serve`，再用另一个终端执行 `ema world ls` 查询它。查询时有两个 CLI 进程，查询结束后只剩服务端。[`runWorldCliCommand`](../../packages/ema/src/cli/world-commands.ts) 只在 `serve` 分支启动监听；`ls` 通过 [`resolveWorldHubConnection`](../../packages/ema/src/world-server.ts) 选择目标，也能直接请求 Penguin 托管的 Hub。

## Penguin 装配顺序

1. `setup` 解析项目数据目录和配置，用 [`collectWorldContributions`](../../packages/use-ema/src/index.ts) 收集 World 工厂。角色卡注册表在后面装配。此时注册信息还不是运行中的实例。
2. 创建感知与媒体暂存、[`LifeHost`](../../packages/use-ema/src/services/life-host.ts) 和 [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts)。后者打开 `input-batcher.sqlite`、订阅批次，并在构造期间就发起 `flush()` 恢复待处理输入。发起不等于已经跑完。
3. 逐个调用工厂，绑定感知和回复入口。[`createWorldHubInstance`](../../packages/ema/src/world-server.ts) 先注册各 World 的身份和操作，再调用 `start(ctx)`。随后挂上认知、记忆、贴纸等路由。
4. 插件保存 Hub，接入 Bilibili 预算，调用 `startConfiguredActivitySchedulers`，再通过 `effect` 注册退出回调。这里有明确的[失败清理边界](resources.md)。
5. [`collectPersonaContributions`](../../packages/use-ema/src/index.ts) 收集角色卡，设置 [`createUseEmaRoutes`](../../packages/use-ema/src/routes.ts) 和 [`teacherCommand`](../../packages/use-ema/src/services/teacher-setup.ts)，最后调用 [`LifeHost.restore`](../../packages/use-ema/src/services/life-host.ts)。它枚举绑定目录并异步排入恢复，不等待全部角色在线。

## 谁在运行

注册表能列出一个 World，表示宿主发现了它。`start` 返回表示挂载步骤结束。能否连接平台、能否处理输入、能否发出消息，还要分别确认。详见 [World 与输入](world.md)。

`/health` 是工作台 API 的状态。托管 Life 的 `online`、`starting`、`paused`、`offline` 和 `unmanaged` 来自 [`LifeHost.status`](../../packages/use-ema/src/services/life-host.ts)。已能对话、已申请恢复、已有写者和最近一次主动发送成功是四件事。

## 独立服务与 Room

[`assemble`](../../packages/ema/runtime/build-life.mjs) 在独立构建时把 `standalone.mjs` 打成镜像中的 `life/service.mjs`。不要把这个输出名误认成同名的源码入口。托管构建改用 `managed.mjs`。两端共用 [`Life.open`](../../packages/ema/runtime/life/service.mjs) 和 [`driveLife`](../../packages/ema/src/life-cycle.ts)，各自提供模型、等待与设备适配。

独立 Life 通过 [`invoke`](../../packages/ema/runtime/life/standalone.mjs) 按次运行 `plan.mjs` 做决策。安装并启用对应适配器时，浏览和联络也可以分别启动 `browser.mjs` 和 `private-route-cli.mjs`。这些子进程完成任务就退出。托管路径则直接调用 [`planner`](../../packages/use-ema/src/services/life-model.ts) 提供的决策函数。

**打开房间。** [`open`](../../packages/ema-world-room/src/device.ts) 先向本机 `/workbench` 申请访问票据。只有连接明确被拒绝（`ECONNREFUSED`）且配置了可用的 `penguin-v1` 启动器，才由 [`startRoom`](../../packages/ema-world-room/src/launcher.ts) 启动 [start.mjs](../../scripts/expression/room/start.mjs)。收到就绪通知后，宿主断开启动用的 IPC，再取票。连接超时不会触发启动。

**连接另一台机器上的角色。** Room 通过 SSH 访问角色所在的主机。看实况时，[`residentReader`](../../scripts/expression/room/server/resident.mjs) 接收远端 `feed.mjs` 从 `now.json` [提取的活动状态](../../packages/ema/runtime/life/feed.mjs)。发文字时，[`studioBridge`](../../scripts/expression/room/server/studio.mjs) 通过远端的 [`postOnHost`](../../scripts/expression/room/server/studio.mjs) 请求 Penguin 的 `/persona/chat/receipt`，由 [`handleWorkbenchRequest`](../../packages/use-ema/src/module.ts) 交给 Studio。读取旧消息、探测回执和看实况都不会启动新的角色回合。
