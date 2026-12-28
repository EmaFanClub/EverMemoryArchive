# 宿主与启动

Penguin 在自己的进程里加载 `use-ema`。插件启动 World，等它装配好场景和适配器，再安排角色恢复。Room 只在打开已配对的房间时启动。角色可以在没有访客、没有 Room 进程时继续生活。

## 进程关系图

World 和 Room 都是 Penguin 的直接子进程。宿主通过 [`ownChild`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/children.ts#L10) 启动它们，分别建立双向通信通道（IPC）。本机 Room 通过宿主订阅绑定角色的实况、提交访客操作，不直接连接 World。

World 和宿主各有自己的事件循环。适配器执行同步操作时，Penguin 仍能处理宿主请求，卸载时也能[单独终止 World](resources.md#插件卸载与等待范围)。同一个 World 内的适配器和居住场景共用事件循环，仍可能相互阻塞。

## 入口对照

| 组件 | 启动条件与入口 | 持有的状态 |
| --- | --- | --- |
| Penguin 宿主 | 加载插件，调用 [`UseEmaPlugin.setup`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L270) | 工坊（管理角色和私聊的工作台）、输入队列及每个角色的[感知](perception.md)、[注意力](attention.md)、[会话](actor.md)和[记忆](memory.md) |
| World 子进程 | 插件调用 [`WorldProcess.start`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L42)，通过 IPC 请求 [`boot`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-main.ts#L64) | 该插件实例唯一的 WorldHub、内置 Channel 与居住世界 [`HD0World`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/world.mjs#L6)、已挂载的适配器及访问权限 |
| Room 子进程 | 本机配对通过校验后，[`RoomProcess.start`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/children.ts#L79) 启动 [start.mjs](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/start.mjs#L474) | 本机 HTTP 服务、显示资源和访问连接。角色存档和物件状态仍由宿主与 World 持有 |

宿主编译工坊的 `ui/*.tsx` 视图，沿用 Penguin 的组件和主题；预构建的 `studio/` 控制器通过 [`mount`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/view.ts#L5) 挂载视图，处理伙伴私聊、老师 Ema 的管理会话和审批。已有工坊见[升级工坊](migration.md#升级工坊)。

## 工坊里的对话

**左栏决定你在和谁说话。** 在 EMA Studio 里选中伙伴，输入框就切到她的私聊。来自 QQ 等渠道的消息另列[来源和署名](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L118)，例如「QQ 群聊 · 小林」，不会显示成你在工坊说的话。昵称只用于[辨认发言者](world.md#事件与来信)，不能证明身份。

重选伙伴或回到页面时，工坊会核对记录。停留在当前对话时，约每五秒[检查一次更新](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/chat.ts#L110)，[没有变化](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L135)就不再下载整段对话。切走或隐藏页面会暂停检查。若发送后未取得完整回执，可用「核对并重试上条」沿用[原编号](storage.md#私聊回执与重试)；直接再发会算作新消息。

**在对话里改设置。** Ema 和伙伴的输入区都有「修改」菜单。选「资料与称呼」「调整音色」或「自主活动」，[编辑卡](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/panels.ts#L81)就在对话末尾展开。在 Ema 这里选定要修改的伙伴，也不用切换对话。

**在弹窗里查记录。** 点伙伴对话右上角的「查看」，可在[弹窗](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/panels.ts#L110)里查今日开销、记忆档案、活动足迹、日常作息、世界状态或塑造记录。点顶部金额也能查开销。「显示已留感想」只切换本地显示。

从菜单查看或修改不调用模型，也不会向 Ema 发消息。「试试这句话」只填草稿，发送给 Ema 才会调用模型。恢复自主活动和使用语音合成可能产生后续费用。

**请 Ema 预填。** 对 Ema 说「我想让怜叫我姐姐」，她可以在回复里展开和「修改」菜单相同的「资料与称呼」编辑卡。工坊用本地名单[匹配「怜」](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-proposal.ts#L45)。唯一匹配后，核对全名和称呼，再决定修改、保存或取消。

每条回复最多提议一项修改。Penguin 的 A2UI 表单只用来选择编辑器和[预填相应字段](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-proposal.ts#L11)，不能代替你保存。密钥在设置里亲自填写，恢复备份时自己选择文件。重置会话还要核对影响并确认。

「姐姐」是伙伴对你的称呼，不是伙伴的名字。工坊和 Room 私聊会把它作为[可用的称呼](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1889)提示给伙伴；外部来信须是[已绑定的联系人在双人交谈中对伙伴说的话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/inbox-receipts.ts#L43)。它不改历史署名，也不强制伙伴说出口。

**老师 Ema 使用独立的 Penguin 管理会话。** 插件加载时，[`teacherCommand`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L280) 注册管理命令。工坊通过 [`getTeacherSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-session.ts#L117) 查找当前管理员在默认项目、默认 Agent 下关联的会话。没有可用会话时，等你发送消息才新建。[`sendTeacherMessage`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-session.ts#L174) 将技能选择和用户原文提交给 Penguin，工作台 SDK 的 [`followSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher.ts#L105) 恢复最近记录并接收回复。给 Ema 的消息不触发伙伴回合，也不写进伙伴记忆。

等待回复时，Ema 名字旁的三个点表示仍在处理。调用工具后，可展开摘要查看进度。Penguin 请求[工具审批](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-approvals.ts#L54)时，可核对参数后允许一次或拒绝。若本轮失败，工坊在回复之外[显示原因或中断提示](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-transcript.ts#L12)，不把错误当成 Ema 的回答。

**保存不会唤醒 Ema。** 下次你主动给她发消息时，工坊才附上[未告知的修改总数和最近六项记录](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/studio-receipts.ts#L145)。手动修改只带操作类型，限同一账号和项目。Ema 提议的修改只随原会话发送。查询、取消和保存失败都不算。

例如，把卡里的「姐姐」改为「阿姊」再保存，这条回执会注明伙伴的编号、当时的名字和实际保存的「阿姊」。之后若从菜单另改一次，Ema 只知道又改过，不能认定现在仍是「阿姊」。回执不附笔记正文或密钥。工坊在[回复完成并确认收讫](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-session.ts#L161)后才清掉待发送标记；若中途断线，下次消息仍可能带上同一摘要。

要核对后台整理是否完成，管理员可以运行 `penguin ema setup memory <id>`。这条[只读命令](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L148)只查宿主本次运行已有的[场景整理与索引压缩记录](memory.md#回忆的验证)，不触发整理，也不返回私聊或角色的私有想法。后台自动检查摘要的[评分器](memory.md#角色的私有表达)与 Ema 各自独立。

## Penguin 装配顺序

1. **确定数据位置。** 插件解析项目数据目录，准备 [EMA 配置](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/config.ts#L49)，创建 [`ActorHost`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L40) 和两个子进程的管理对象。此时尚未创建子进程。
2. **先接好宿主侧。** [插件](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L313)收集已安装的世界与角色卡，创建 [Companion 运行时](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L1)，挂载认知、记忆、备忘等路由。宿主在发送 `boot` 请求前就登记来信和现场变化的回调。
3. **装配 World。** 子进程按宿主提供的模块地址加载工厂，创建适配器并绑定回调。[`createWorldHubInstance`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-hub.ts#L97) 先为 Channel 和外部适配器挂好访问端口，再逐一启动它们，最后启动 HD0。宿主收到的是注册项的 ID 和能力清单，适配器实例留在 World。
4. **开放入口并恢复角色。** [插件](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L355)绑定 Room 启动函数、[工坊路由](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes.ts#L1)、[`createActorMcp`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp.ts#L11) 提供的角色工具和管理命令，登记卸载回调。[`ActorHost.restore`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L143) 按角色排入恢复任务；[`companion.start`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L511) 随即开始处理积压输入，不等待所有角色上线。托管角色下一次观察的时间由[注意力](attention.md#调度与恢复)安排。

## 挂载与运行状态

| 观察位置 | 可确认的状态 |
| --- | --- |
| [`ema world ls`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli/world-commands.ts#L360) → `/world/routes` | 路由归属。标为 `UseEma` 的路由在宿主执行，未匹配的请求经 [`worldFetch`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-http.ts#L6) 转交 World。没有公开路由的适配器也能挂载 |
| 工坊 [`GET /world-config`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/routes/world-budget.ts#L123) | `server.activeWorlds` 来自宿主当前持有的适配器清单。外部连接另看实时状态，例如 QQ 网关就绪时 `live.qqbot.gatewayState` 为 `ready` |
| [`ActorHost.status`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L103) | 指定角色未托管、暂停、启动中、在线或离线。工坊的 `/health` 只反映插件自身的状态 |

插件只为[确认归属的 EMA 角色](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp-config.ts#L17)接入本机 MCP 工具，不给 Ema 的管理会话或同名的其他 Agent 安装。Penguin 在建立模型会话时识别[发言、行动和回忆](actor.md#任务与回复)三种工具，[当前任务](actor.md#提交与回执)再提供可达的对象、具体行动和记忆来源。初次接入、服务端口或工具定义改变时，下一轮重开[模型会话句柄](actor.md#游标与传输)，保留角色记录。

`ema world` 是命令行客户端，`ls`、`get`、`post` 和 `defer` 都不启动监听服务。`ema world post` 供人工操作，角色[在 QQ 发言](world.md#qq-来信与主动联系)则使用 MCP 工具。未指定 `--url` 时，客户端[查找正在运行的宿主](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-connection.ts#L218)，找不到就报离线。QQ 的 [`status --no-probe`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/cli.ts#L173) 只检查配置。

## 现场变化与动作回执

宿主用 [`WorldCalls.scene`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-ipc.ts#L32) 向指定场景发命令。World 既能随命令返回结果，也能在场景发生变化时经 `HostCalls.physical` 主动通知宿主。以阅读灯为例：

- **访客调亮灯。** 本机 Room 把操作交给已绑定的角色。[HD0](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/world.mjs#L15) 执行后，在同一次响应里返回操作结果 `value` 和现场帧 `frame`。宿主可直接读到新的亮度。
- **角色调暗灯。** `started` 表示动作已开始。到期后 [HD0 的计时器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/world.mjs#L65) 推送完成事件；如果下一条命令先检查到动作完成，事件也可以随命令返回。两种路径都不依赖 Room 刷新。

[`ActorRuntime.receive`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L132) 接收的是状态、变化和事件。完成事件的记录键和动作 ID 都与当前工具匹配，才能更新这次动作的回执。角色对现场变化的筛选见[感知](perception.md)；传输中断后的处理见[运行中断与恢复](resources.md#运行中断与恢复)。

## 打开与关闭房间

宿主中的 [`homeRoutes`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/device.ts#L63) 校验本机配对，按 [`launchPlan`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/src/launcher.ts#L15) 启动 Room。首次启动先检查回环端口；端口已被占用时拒绝启动。Room 监听成功并回报端口后，工坊才向本机 `/workbench` 取票。并发打开共享一次启动，每个页面单独取票。

- **本地角色。** 启动记录指定 `--host @actor` 时，宿主将[实况、访客动作和对话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-client.ts#L148)绑定到启动时的角色。对话经 [`/persona/chat/receipt`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/children.ts#L57) 提交。角色不在线时打开失败，不转到远端。启用现实环境的房间另经宿主向 World 申请并读取获准字段。
- **已有远程配对。** [`residentReader`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/server/resident.mjs#L75) 通过 SSH 读配对主机的实况，[`studioBridge`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/server/studio.mjs#L300) 把对话交给对应的 Penguin。[回看历史](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/server/studio.mjs#L17)只读该角色在 Room 和旧 Studio 的对话，每页最多 48 条非空文字，不含私有笔记。本机启动 Room 不会启动或迁移远端角色。[旧版启动记录](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/README.md)需先更新。

关闭页面不一定终止 Room 进程。配对设备空闲时可以[保留本机监听](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/start.mjs#L513)，供下次打开复用。Room 进程退出时，宿主解除本次订阅，角色和 World 继续运行。
