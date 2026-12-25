# 宿主与启动

要找 EMA 的 main，先看谁启动了它。Penguin 加载插件、独立服务恢复居民、命令行启动原型，是三种不同的程序入口。打开 Room 不会创建一份平行的 Life。

## 入口对照

| 场景 | 源码入口 | 它负责什么 |
| --- | --- | --- |
| Penguin 托管 | [`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) | 装配插件、世界、HTTP 和 Teacher，发起已托管角色的恢复 |
| 独立居民 | [`runOwner`](../../packages/ema/runtime/life/standalone.mjs) | 打开指定生活存档，绑定本地端口，运行到进程停止 |
| 独立 World 服务 | [`ensureSharedWorldServer`](../../packages/ema/src/world-server.ts) | 提供 World HTTP 入口，不因此获得完整的伴侣运行时 |
| 命令行 | [`runEmaCli`](../../packages/ema/src/cli.ts) | 分发子命令；`ema run` 仍进入 [`createMinimalPrototype`](../../packages/ema/src/minimal.ts) |
| 房间工作台 | [`homeRoutes`](../../packages/ema-world-room/src/device.ts) | 检查本机配对、按需打开房间；不是角色时钟 |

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

Room 的文字对话经 [`postOnHost`](../../scripts/expression/room/server/studio.mjs) 请求 `/persona/chat/receipt`，再由 [`handleWorkbenchRequest`](../../packages/use-ema/src/module.ts) 进入 Studio。读取旧消息、探测回执、查看生活画面都不是再开一次角色回合。
