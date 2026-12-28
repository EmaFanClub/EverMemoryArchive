# 宿主与启动

Penguin 在自己的进程里加载 `use-ema`。插件启动 World，等它装配好场景和适配器，再安排角色恢复。Room 只在打开已配对的房间时启动。角色可以在没有访客、没有 Room 进程时继续生活。

## 进程关系图

World 和 Room 都是 Penguin 的直接子进程。宿主通过 [`ownChild`](../../packages/use-ema/src/children.ts) 启动它们，分别建立双向通信通道（IPC）。本机 Room 通过宿主订阅绑定角色的实况、提交访客操作，不直接连接 World。

World 和宿主各有自己的事件循环。适配器执行同步操作时，Penguin 仍能处理宿主请求，卸载时也能[单独终止 World](resources.md#插件卸载与等待范围)。同一个 World 内的适配器和居住场景共用事件循环，仍可能相互阻塞。

## 入口对照

| 组件 | 启动条件与入口 | 持有的状态 |
| --- | --- | --- |
| Penguin 宿主 | 加载插件，调用 [`UseEmaPlugin.setup`](../../packages/use-ema/src/index.ts) | 工坊（管理角色和私聊的工作台）、输入队列及每个角色的[感知](perception.md)、[注意力](attention.md)、[会话](actor.md)和[记忆](memory.md) |
| World 子进程 | 插件调用 [`WorldProcess.start`](../../packages/use-ema/src/world-client.ts)，通过 IPC 请求 [`boot`](../../packages/use-ema/src/world-main.ts) | 该插件实例唯一的 WorldHub、内置 Channel 与居住世界 [`HD0World`](../../packages/ema/runtime/hd0/world.mjs)、已挂载的适配器及访问权限 |
| Room 子进程 | 本机配对通过校验后，[`RoomProcess.start`](../../packages/use-ema/src/children.ts#L79) 启动 [start.mjs](../../scripts/expression/room/start.mjs#L474) | 本机 HTTP 服务、显示资源和访问连接。角色存档和物件状态仍由宿主与 World 持有 |

宿主编译工坊的 `ui/*.tsx` 视图，沿用 Penguin 的组件和主题；预构建的 `studio/` 控制器通过 [`mount`](../../packages/use-ema/studio/view.ts) 挂载视图，处理对话和审批。

**在对话里改设置。** Ema 和伙伴的输入区都有「修改」菜单。选择「资料与称呼」或「预算与模型」，[编辑卡](../../packages/use-ema/studio/panels.ts#L32)会出现在对话末尾。卡片、消息和输入区共用列宽和两侧边距，卡片不写入聊天记录。在 Ema 这里选定要调整的伙伴，也不用切换对话。

**在弹窗里查记录。** 点伙伴对话右上角的「查看」，可在[弹窗](../../packages/use-ema/studio/panels.ts#L55)里查今日开销、记忆档案、活动足迹、日常作息、世界状态或塑造记录。点顶部金额也能打开开销弹窗。「显示已留感想」只切换本地显示。通过菜单或 Ema 回复里的导航链接打开卡片和弹窗，不调用模型，也不自动保存。

想调整某位伙伴的音色、暂停或恢复自主活动，可以在 Ema 的「修改」菜单里选「请 Ema 协助」下的对应项。和「试试这句话」一样，这只会填入草稿，发送给 Ema 才会调用模型。伙伴自主活动和语音合成可能另行计费。

**老师 Ema 使用独立的 Penguin 管理会话。** 插件加载时，[`teacherCommand`](../../packages/use-ema/src/services/teacher-setup.ts) 注册管理命令。管理员从默认项目的默认 Agent 打开工坊，[`getTeacherSession`](../../packages/use-ema/studio/teacher-session.ts) 只查找当前管理员在本浏览器里关联的会话。发送消息时，工坊先核对 `ema-teacher` 技能和命令，没有可用的会话才新建。

[`sendTeacherMessage`](../../packages/use-ema/studio/teacher-session.ts) 将 `ema-teacher` 的[技能选择](../../packages/use-ema/studio/teacher-session.ts#L162)与用户原文一起提交到 Penguin 的 `/api/sessions/{id}/tasks`。聊天区[只展示用户原文](../../packages/use-ema/studio/teacher-transcript.ts#L82)。工坊用工作台 SDK 的 [`followSession`](../../packages/use-ema/studio/teacher.ts#L82) 恢复最近记录，接收新回复。Penguin 发来[待审批的操作](../../packages/use-ema/studio/teacher-approvals.ts#L52)时，工坊显示工具审批选项。展开核对工具和参数后，可以点「允许这一次」或「拒绝」。发给 Ema 的话不走角色的 `/persona/chat`，不触发角色回合，也不写进角色记忆。

**在回复里确认称呼。** 对 Ema 说「我想让怜叫我姐姐」，她可以直接在回复里给出 Penguin 原生 A2UI 表单。工坊用本地伙伴名单[匹配「怜」](../../packages/use-ema/studio/teacher-proposal.ts#L39)，只有一位匹配时才显示全名供核对。你可以修改建议的称呼、取消，或点「确认」[保存到伙伴资料](../../packages/use-ema/studio/profile.ts#L43)。若伙伴已变，或称呼已在别处改过，先重新核对，不会覆盖新值。

改的是伙伴对你的称呼，不是伙伴的名字。工坊和 Room 私聊会把它作为[可用的称呼](../../packages/use-ema/tests/actor-observation.spec.ts#L1889)提示给伙伴；外部来信须是[已绑定的联系人在双人交谈中对伙伴说的话](../../packages/use-ema/src/services/inbox-receipts.ts#L43)。它不改历史署名，也不强制伙伴说出口。

在同一浏览器用同一账号回到原项目和会话，工坊可以在表单原处恢复[保存或取消的回执](../../packages/use-ema/studio/teacher-proposal.ts#L52)。手动从「资料与称呼」保存改动，当前聊天也会显示[临时状态行](../../packages/use-ema/studio/personas.ts#L513)，离开对话就不再保留。两者都不追加为 Penguin 消息，也不靠模型回忆。

要核对后台整理是否完成，管理员可以运行 `penguin ema setup memory <id>`。这条[只读命令](../../packages/use-ema/src/services/teacher-setup.ts#L183)只查宿主本次运行已有的[场景整理与索引压缩记录](memory.md#回忆的验证)，不触发整理，也不返回私聊或角色的私有想法。后台自动检查摘要的[评分器](memory.md#角色的私有表达)与 Ema 各自独立。

## Penguin 装配顺序

1. **确定数据位置。** 插件解析项目数据目录，准备 [EMA 配置](../../packages/ema/src/config.ts#L49)，创建 [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts) 和两个子进程的管理对象。此时尚未创建子进程。
2. **先接好宿主侧。** [插件](../../packages/use-ema/src/index.ts#L313)收集已安装的世界与角色卡，创建 [Companion 运行时](../../packages/use-ema/src/services/companion-runtime.ts)，挂载认知、记忆、备忘等路由。宿主在发送 `boot` 请求前就登记来信和现场变化的回调。
3. **装配 World。** 子进程按宿主提供的模块地址加载工厂，创建适配器并绑定回调。[`createWorldHubInstance`](../../packages/ema/src/world-hub.ts#L97) 先为 Channel 和外部适配器挂好访问端口，再逐一启动它们，最后启动 HD0。宿主收到的是注册项的 ID 和能力清单，适配器实例留在 World。
4. **开放入口并恢复角色。** [插件](../../packages/use-ema/src/index.ts#L355)绑定 Room 启动函数、[工坊路由](../../packages/use-ema/src/routes.ts)、[`createActorMcp`](../../packages/use-ema/src/services/actor-mcp.ts) 提供的角色工具和管理命令，登记卸载回调。[`ActorHost.restore`](../../packages/use-ema/src/services/actor-host.ts) 按角色排入恢复任务；[`companion.start`](../../packages/use-ema/src/services/companion-runtime.ts#L511) 随即开始处理积压输入，不等待所有角色上线。托管角色下一次观察的时间由[注意力](attention.md#调度与恢复)安排。

## 挂载与运行状态

| 观察位置 | 可确认的状态 |
| --- | --- |
| [`ema world ls`](../../packages/ema/src/cli/world-commands.ts#L360) → `/world/routes` | 路由归属。标为 `UseEma` 的路由在宿主执行，未匹配的请求经 [`worldFetch`](../../packages/use-ema/src/world-http.ts) 转交 World。没有公开路由的适配器也能挂载 |
| 工坊 [`GET /world-config`](../../packages/use-ema/src/routes/world-budget.ts#L123) | `server.activeWorlds` 来自宿主当前持有的适配器清单。外部连接另看实时状态，例如 QQ 网关就绪时 `live.qqbot.gatewayState` 为 `ready` |
| [`ActorHost.status`](../../packages/use-ema/src/services/actor-host.ts#L103) | 指定角色未托管、暂停、启动中、在线或离线。工坊的 `/health` 只反映插件自身的状态 |

插件只为[确认归属的 EMA 角色](../../packages/use-ema/src/services/actor-mcp-config.ts#L17)接入本机 MCP 工具，不给 Ema 的管理会话或同名的其他 Agent 安装。Penguin 在建立模型会话时识别[发言、行动和回忆](actor.md#任务与回复)三种工具，[当前任务](actor.md#提交与回执)再提供可达的对象、具体行动和记忆来源。初次接入、服务端口或工具定义改变时，下一轮重开[模型会话句柄](actor.md#游标与传输)，保留角色记录。

`ema world` 是命令行客户端，`ls`、`get`、`post` 和 `defer` 都不启动监听服务。`ema world post` 供人工操作，角色[在 QQ 发言](world.md#qq-来信与主动联系)则使用 MCP 工具。未指定 `--url` 时，客户端[查找正在运行的宿主](../../packages/ema/src/world-connection.ts#L218)，找不到就报离线。QQ 的 [`status --no-probe`](../../packages/ema-world-qqbot/src/cli.ts#L173) 只检查配置。

## 现场变化与动作回执

宿主用 [`WorldCalls.scene`](../../packages/use-ema/src/world-ipc.ts) 向指定场景发命令。World 既能随命令返回结果，也能在场景发生变化时经 `HostCalls.physical` 主动通知宿主。以阅读灯为例：

- **访客调亮灯。** 本机 Room 把操作交给已绑定的角色。[HD0](../../packages/ema/runtime/hd0/world.mjs#L15) 执行后，在同一次响应里返回操作结果 `value` 和现场帧 `frame`。宿主可直接读到新的亮度。
- **角色调暗灯。** `started` 表示动作已开始。到期后 [HD0 的计时器](../../packages/ema/runtime/hd0/world.mjs#L65) 推送完成事件；如果下一条命令先检查到动作完成，事件也可以随命令返回。两种路径都不依赖 Room 刷新。

[`ActorRuntime.receive`](../../packages/ema/runtime/actor/service.mjs#L132) 接收的是状态、变化和事件。完成事件的记录键和动作 ID 都与当前工具匹配，才能更新这次动作的回执。角色对现场变化的筛选见[感知](perception.md)；传输中断后的处理见[运行中断与恢复](resources.md#运行中断与恢复)。

## 打开与关闭房间

宿主中的 [`homeRoutes`](../../packages/ema-world-room/src/device.ts) 校验本机配对，按 [`launchPlan`](../../packages/ema-world-room/src/launcher.ts) 启动 Room。首次启动先检查回环端口；端口已被占用时拒绝启动。Room 监听成功并回报端口后，工坊才向本机 `/workbench` 取票。并发打开共享一次启动，每个页面单独取票。

- **本地角色。** 启动记录指定 `--host @actor` 时，宿主将[实况、访客动作和对话](../../packages/use-ema/src/world-client.ts#L148)绑定到启动时的角色。对话经 [`/persona/chat/receipt`](../../packages/use-ema/src/children.ts#L57) 提交。角色不在线时打开失败，不转到远端。启用现实环境的房间另经宿主向 World 申请并读取获准字段。
- **已有远程配对。** [`residentReader`](../../scripts/expression/room/server/resident.mjs) 通过 SSH 读配对主机的实况，[`studioBridge`](../../scripts/expression/room/server/studio.mjs) 把对话交给对应的 Penguin。[回看历史](../../scripts/expression/room/server/studio.mjs#L17)只读该角色在 Room 和旧 Studio 的对话，每页最多 48 条非空文字，不含私有笔记。本机启动 Room 不会启动或迁移远端角色。[旧版启动记录](../../packages/ema-world-room/README.md)需先更新。

关闭页面不一定终止 Room 进程。配对设备空闲时可以[保留本机监听](../../scripts/expression/room/start.mjs#L513)，供下次打开复用。Room 进程退出时，宿主解除本次订阅，角色和 World 继续运行。
