# 宿主与启动

Penguin 加载 `use-ema`，先启动 World、装配已启用的世界插件，再安排角色恢复。**角色常驻不需要工坊、[住处](world.md#hd0-与-room)或 Room。** 只有打开配对房间才需要 Room 子进程。

## 进程关系图

宿主通过 [`ownChild`](../../plugins/use-ema/src/children.ts) 分别启动 World 和 Room，两个子进程各自与宿主双向通信（IPC）。同一宿主实例[只启动一个 World](../../plugins/use-ema/src/world-client.ts#L45)。本机 Room 经宿主订阅只读实况，另为[来访的原页](perception.md#只看与来访)传递互动，不直接操作 World。

World 有独立的事件循环。适配器执行同步操作时，Penguin 仍能响应请求，卸载时也能[单独终止 World](resources.md#插件卸载与等待范围)。同一个 World 内的适配器和居住场景仍可能相互阻塞。

## 入口对照

| 组件 | 启动条件与入口 | 持有的状态 |
| --- | --- | --- |
| EMA 服务 | Penguin 调用 [`UseEmaPlugin.setup`](../../plugins/use-ema/src/index.ts) | [角色登记](../../plugins/use-ema/src/services/provision-persona.ts)、[管理权限检查](../../plugins/use-ema/src/routes.ts#L61)、[外部收件箱](world.md#事件与来信)、每位常驻角色的 [`ObservationClock`](../../packages/ema-penguin/src/observation.ts)、[感知](perception.md)、[注意力](attention.md)、[会话](actor.md)和[记忆](memory.md) |
| EMA 伴侣工坊 | [`EmaStudioPlugin`](../../plugins/ema-studio/src/index.ts) 登记 `ema` 工作台，用户按需打开 | 私聊、管理和审批界面。伙伴与世界请求仍发往 [`use-ema` 的原接口](../../plugins/use-ema/src/index.ts#L259)，来访配对由 [Room](../../plugins/ema-world-room/src/device.ts) 核对 |
| World 子进程 | 插件调用 [`WorldProcess.start`](../../plugins/use-ema/src/world-client.ts)，通过 IPC 请求 [`boot`](../../plugins/use-ema/src/world-main.ts) | 该实例唯一的 WorldHub、内置 Channel、[公共书架](world.md#公共书架)、已挂载的适配器及访问权限。可选住处如 [`HD0World`](../../plugins/ema-world-room-hd0/runtime/world.mjs) 在这里推进物理状态 |
| Room 子进程 | 本机配对通过校验后，[`RoomProcess.start`](../../plugins/use-ema/src/children.ts) 启动 [start.mjs](../../plugins/ema-world-room/runtime/start.mjs#L439) | 回环 HTTP 服务、显示资源、实况订阅和原页连接。角色存档和物件状态仍由宿主与 World 持有 |

[工作台入口](../../plugins/ema-studio/workbenches/ema/index.ts#L11)只提供健康检查和宿主 Agent 列表。宿主编译 `ui/*.tsx` 视图，`studio/` 控制器通过 [`mount`](../../plugins/ema-studio/studio/view.ts) 挂载视图。已有工坊见[升级工坊](migration.md#升级工坊)。

## 工坊里的对话

**在 EMA Studio 左栏点云鸢，就能在当前窗口继续和她聊。** 只有同名的伙伴才显示来源或伙伴 ID。想知道云鸢住在哪台机器上，可以把鼠标停在她的名字或[对话标题](../../plugins/ema-studio/studio/personas.ts#L115)上。

**本机 Studio 按项目汇总名单。** 有默认项目访问权的管理员可以看到[本机 Room 已配对的原机](../../plugins/ema-world-room/src/device.ts#L116)和[项目中为 `use-ema` 逐台指定的机器](../../plugins/ema-studio/studio/remote-personas.ts#L25)上的伙伴。工坊[只向其中已获授权且已连接的机器取名单](../../plugins/ema-studio/studio/remote-personas.ts#L71)，不改插件登记或 Penguin 的保活设置。

**名单没加载成功时，** 左栏会[说明原因并提供重试](../../plugins/ema-studio/studio/personas.ts#L215)。还没有可选伙伴时，欢迎页也显示这条提示。如果原机尚未连接，点「机器管理」在 Penguin 里连接。工坊[重新可见时](../../plugins/ema-studio/studio/main.ts#L265)会再次查询，也可点「切换对话」[重新展开左栏](../../plugins/ema-studio/studio/personas.ts#L81)刷新。

**对话、存档和 World 都留在原机。** 工坊经 [Penguin 的授权连接](../../plugins/ema-studio/studio/state.ts#L59)读写对话。失联或失去访问权限时，即使本机有同名、同 ID 的伙伴，也不会把消息改发给她。

名单里的伙伴都可以私聊。即使两位伙伴住在同一台机器上，也只能[进入已配对的那一间房](boot.md#打开与关闭房间)。要改远端伙伴的设置，在原机上打开 Studio。本机 Ema 和「修改」菜单只管理本机伙伴。

**没有伙伴时，第一位收信人是老师 Ema。** 在欢迎页点「手动创建伙伴」，填上名字「云鸢」和希望她怎么称呼你。伙伴 ID 留空会[自动生成](../../plugins/ema-studio/studio/personas.ts#L647)，也可自填，创建后固定。保存后仍在 Ema 的对话里，点「和云鸢聊聊」才[进入她的私聊](../../plugins/ema-studio/studio/personas.ts#L140)。

在同一工坊切换收信人时，[未发送的草稿](../../plugins/ema-studio/studio/chat.ts#L88)留在各自的输入框，关页后不保留。工坊按存档显示每句话的来路和去向：「QQ 群聊 · 小林」是来信的[署名](../../plugins/use-ema/src/services/chat-session.ts#L132)，「发往 QQ 群聊」是伙伴的[外发记录](../../plugins/use-ema/src/services/chat-session.ts#L150)。[剧场](../../plugins/ema-studio/studio/theatre.ts#L10)只接这段私聊中的台词。

重选伙伴或回到页面时，工坊会核对记录。停留时约每五秒[检查一次更新](../../plugins/ema-studio/studio/chat.ts#L114)，[没有变化](../../plugins/use-ema/src/services/chat-session.ts#L166)就不再下载整段对话。切走或隐藏页面会暂停检查。发送后若断线，「核对并重试上条」沿用[原编号](storage.md#私聊回执与重试)，见[恢复规则](actor.md#中断与恢复)。

**创建后默认启动自主活动。** 手动创建、[导入角色卡](../../plugins/use-ema/src/module.ts#L323)或保存 Ema 预填的创建卡，都在 Penguin [注册 Agent](../../plugins/use-ema/src/services/provision-persona.ts#L184)、[同步资料](../../plugins/use-ema/src/services/provision-persona.ts#L206)后加入名单。若中断，保留草稿，重试原请求。[首次启动](../../plugins/use-ema/src/services/provision-persona.ts#L124)后可能使用模型预算。启动失败不丢资料，重交已完成的请求[不会重复创建或唤醒已暂停的伙伴](../../plugins/use-ema/tests/workbench.spec.ts#L351)。

**对话从真实发言开始。** 新建或重置后，[聊天记录为空](../../plugins/use-ema/src/services/chat-session.ts#L98)。剧本中的示例用来塑造角色，不算她发过的消息。收到第一句话时，宿主只接续[已确认归属的 Agent](../../plugins/use-ema/src/services/actor-mcp-config.ts#L17)，不替残缺的安装补注册。

**暂停的是自主活动，私聊仍然可用。** 在伙伴私聊中，「伙伴设置 → 自主活动」和「查看 → 自主活动」打开[同一张管理表](../../plugins/ema-studio/studio/personas.ts#L258)。管理员也可以在 Ema 的「修改 → 自主活动」中选人。运行或启动中可点「暂停」，输入框上方随即显示[「自主活动已暂停，仍可聊天」](../../plugins/ema-studio/studio/companion-settings.ts#L24)。点这条提示或「日常作息」里的[「管理自主活动」](../../plugins/ema-studio/studio/main.ts#L206)只打开管理表，点「启动」才尝试恢复，失败则[保留暂停](../../plugins/use-ema/src/services/actor-host.ts#L353)。

**启用是设置，在线是状态。** 角色可以在线而没有房间。本机来访端[不匹配当前住处](../../plugins/use-ema/src/services/actor-host.ts#L176)或[不能来访](../../plugins/use-ema/src/services/actor-host.ts#L297)时，工坊[隐藏「进入房间」](../../plugins/ema-studio/studio/companion-settings.ts#L37)，仍可私聊。自主观察[先核价再开账本](../../plugins/use-ema/src/services/budget-ledger.ts#L120)。模型或价格暂缺时，角色仍可在线，本轮[延后再试](../../packages/ema-penguin/src/observation.ts#L465)，[不发起推理、不扣费](../../plugins/use-ema/tests/teacher-setup.spec.ts#L996)。自主预算不足会[推迟常规观察](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L53)。即使[手动暂停](resources.md#运行中断与恢复)，处理私聊、[外部来信或延迟提醒](../../plugins/use-ema/src/services/world-dispatch.ts#L124)仍可能产生费用。

**在对话里修改设置。** 在怜的私聊里，点「伙伴设置 → 资料与称呼」或「调整音色」，[只能改怜的设置](../../plugins/ema-studio/studio/personas.ts#L256)。在老师 Ema 的「修改」菜单里可以先选人。[编辑卡](../../plugins/ema-studio/studio/panels.ts#L81)始终开在当前对话里。

保存时，工坊只[核对这次要改的名字或称呼的旧值](../../plugins/use-ema/src/services/persona-store.ts#L777)。若别人先改了同一项，工坊拒绝覆盖，请重新核对。新建伙伴的头像随创建提交；已有伙伴[确认裁剪就单独保存头像](../../plugins/ema-studio/studio/cropper.ts#L291)，随后取消资料提议也不会还原头像。

**在弹窗里查记录。** 伙伴对话右上角的「查看」用[弹窗](../../plugins/ema-studio/studio/panels.ts#L110)展示今日开销、记忆档案、活动足迹、日常作息、世界状态或塑造记录。[日常作息](../../plugins/ema-studio/studio/companion-settings.ts#L44)与私聊提示读取同一个伙伴状态，在线时另列活动、注意力和常规定时。点顶部金额也能查开销。「显示已留感想」只切换本地显示。

**打开资料、[查看记忆档案](../../plugins/ema-studio/studio/archive.ts#L91)或手动[保存名字和称呼](../../plugins/ema-studio/studio/personas.ts#L663)，都不调用模型，也不触发伙伴回合。** 想让怜[查找原话](memory.md#近期对话的选取)，就在左栏选她，[私聊](../../plugins/ema-studio/studio/chat.ts#L237)问「上次我们读到哪儿了？」在 Ema 的对话里，「试试这句话」只填草稿，发送后才请老师回答。语音合成也可能产生费用。

**请 Ema 预填。** 说「我想让怜叫我姐姐」，Ema 可以在回复里展开同一张「资料与称呼」编辑卡。工坊用本地名单[匹配「怜」](../../plugins/ema-studio/studio/teacher-proposal.ts#L45)。唯一匹配后，核对全名和称呼，再决定修改、保存或取消。

每条回复最多提议一项修改。Penguin 的 A2UI 表单只选编辑器、[预填相应字段](../../plugins/ema-studio/studio/teacher-proposal.ts#L11)，由你保存。密钥亲自填写，恢复备份时自己选文件。重置会话还须核对影响并确认。

「姐姐」是伙伴对你的称呼，不是伙伴的名字。工坊和 Room 私聊会把它作为[可用的称呼](../../plugins/use-ema/tests/actor-observation.spec.ts#L2093)提示给伙伴；外部来信须是[已绑定的联系人在双人交谈中对伙伴说的话](../../plugins/use-ema/src/services/world-dispatch.ts#L265)。[当前配对](../../plugins/use-ema/src/services/world-dispatch.ts#L260)不靠旧邀请或记忆确认。这个偏好不改署名，也不强制伙伴说出口。

**老师 Ema 使用独立的 Penguin 管理会话。** 给她的消息不触发伙伴回合，也不写进伙伴记忆。插件加载时，[`teacherCommand`](../../plugins/use-ema/src/services/teacher-setup.ts) 注册管理命令。[`getTeacherSession`](../../plugins/ema-studio/studio/teacher-session.ts) 查找当前管理员在默认项目、默认 Agent 下关联的会话，找不到就等发送时再建。[`sendTeacherMessage`](../../plugins/ema-studio/studio/teacher-session.ts) 提交技能选择和用户原文，工作台 SDK 的 [`followSession`](../../plugins/ema-studio/studio/teacher.ts#L106) 恢复最近记录并接收回复。

等待回复时，Ema 名字旁会出现三个点。可展开工具摘要查看进度。Penguin 请求[工具审批](../../plugins/ema-studio/studio/teacher-approvals.ts#L54)时，核对参数后允许一次或拒绝。允许工具调用不等于保存编辑卡。失败时，工坊在回复之外[显示原因或中断提示](../../plugins/ema-studio/studio/teacher-transcript.ts#L12)。

**回执展示保存的结果。** 把怜对你的称呼从「阿岚」改为「小满」，保存后看到「已修改称呼：阿岚 → 小满」。Ema 预填的卡在原回复里显示结果，手动修改的回执[直接显示在对话里](../../plugins/ema-studio/studio/panels.ts#L52)。旧问候保持原样。切换伙伴再回来或刷新页面，「上次修改」从[服务端回执](../../plugins/use-ema/src/services/studio-receipts.ts#L139)恢复本账号在本项目对这位伙伴最后一次成功的修改。

**保存不会唤醒 Ema。** 下次你给 Ema 发消息时，工坊才附上[未告知的修改总数和最近六项记录](../../plugins/use-ema/src/services/studio-receipts.ts#L163)。查询、取消和失败不计入简报。手动修改在本账号、本项目内跨会话告知，只带操作类型；Ema 提议的修改只随原会话发送。

例如，你把提议卡里的「姐姐」改成「阿姊」再保存。这项若列入简报，Ema 会看到[伙伴编号、当时的名字和实际保存的「阿姊」](../../plugins/use-ema/src/services/studio-receipts.ts#L170)。若随后从菜单另改一次，Ema 只知道又改过。简报不附笔记正文或密钥。

只有[主任务完成](../../plugins/ema-studio/studio/teacher-transcript.ts#L52)并[确认收讫](../../plugins/ema-studio/studio/teacher-session.ts#L161)后，工坊才把这批修改标为已告知。若只有工具调用、没有结束语，所有工具都须明确成功。工具回执不能授权打开编辑卡。失败或中断时，摘要留到下次发送。

管理员也能用教师命令创建或启停伙伴。授权后用 [`--confirm` 确认](../../plugins/use-ema/src/services/teacher-setup.ts#L257)就直接执行，结果返回调用者，无需再保存编辑卡。[只读命令](../../plugins/use-ema/src/services/teacher-setup.ts#L128) `penguin ema setup memory <id>` 可查本次运行的[场景整理与索引压缩记录](memory.md#回忆的验证)，不触发整理，不返回私聊或私语。后台[评分器](memory.md#角色的私有表达)独立于 Ema。

## Penguin 装配顺序

1. **确定数据位置。** 插件解析项目数据目录，用 [`ensureEmaGlobalConfig`](../../packages/ema-penguin/src/project.ts) 准备 EMA 配置，创建 [`ActorHost`](../../plugins/use-ema/src/services/actor-host.ts) 和子进程管理对象。此时尚未创建子进程。
2. **登记入口。** 宿主收集[模块地址与世界声明](../../plugins/use-ema/src/index.ts#L328)和角色卡。由 [`createCompanionRuntime`](../../plugins/use-ema/src/services/companion-runtime.ts) 准备外部收件箱，登记认知、记忆与备忘路由，接好[来信和现场变化的回调](../../plugins/use-ema/src/world-client.ts#L52)。
3. **装配世界。** World 子进程[加载已安装的模块](../../plugins/use-ema/src/world-main.ts#L77)，调用各自的 `createWorld`，通过 [`extraWorlds`](../../plugins/use-ema/src/world-main.ts#L111) 交给 [`createWorldHubInstance`](../../packages/ema-penguin/src/world-hub.ts)。只有[选中的住处](world.md#hd0-与-room)接收现场推送接口，启动时不挂载[环境访问端口](resources.md#生命周期表)。宿主只接收[实际挂载的标识和能力](../../plugins/use-ema/src/world-ipc.ts#L33)，查询状态、变更绑定或[补全附件](../../plugins/use-ema/src/world-client.ts#L132)都交给同一个 World 执行。
4. **开放入口，恢复角色。** [插件](../../plugins/use-ema/src/index.ts#L368)绑定 Room 启动函数、[服务路由](../../plugins/use-ema/src/routes.ts)、[`createActorMcp`](../../plugins/use-ema/src/services/actor-mcp.ts) 提供的角色工具和管理命令，登记卸载回调。[`ActorHost.restore`](../../plugins/use-ema/src/services/actor-host.ts) 只恢复已登记且启用的角色，按角色安排[下一次观察](attention.md#调度与恢复)。装配期间的来信先入队，角色工具就绪后[开始取件](../../plugins/use-ema/src/services/companion-runtime.ts#L356)，不等所有角色上线。旧投递记录不能代替[角色登记](../../plugins/use-ema/src/services/actor-host.ts#L303)，绑定 QQ 频道也不等于启动角色。

## 挂载与运行状态

**选过的世界不一定在运行。** `installed` 是[配置中记下的选择](../../plugins/use-ema/src/routes/world-budget.ts#L35)。服务按已接入插件[声明的字段](../../plugins/use-ema/src/routes/world-budget.ts#L102)生成设置，密钥只显示[是否已配置](../../plugins/use-ema/src/routes/world-budget.ts#L65)。插件用 [`WorldSettings`](../../plugins/use-ema/src/world-contract.ts) 解释本世界的配置，服务[核对字段并写入对应配置段](../../plugins/use-ema/src/routes/world-budget.ts#L217)。

| 观察位置 | 可确认的状态 |
| --- | --- |
| [`ema world ls`](../../packages/ema/src/cli/world-commands.ts#L308) → `/world/routes` | 路由归属。标为 `UseEma` 的路由在宿主执行，未匹配的请求经 [`worldFetch`](../../plugins/use-ema/src/world-http.ts) 转交 World。没有公开路由的适配器也能挂载 |
| 工坊 [`GET /world-config`](../../plugins/use-ema/src/routes/world-budget.ts#L85) | 打开或保存时[读取配置](../../plugins/ema-studio/studio/worlds.ts#L687)。`server.activeWorlds` 是[实际挂载清单](../../plugins/use-ema/src/world-client.ts#L30)，QQ 网关是否就绪看 `live.qqbot.gatewayState`。[定时刷新 QQ](../../plugins/ema-studio/studio/worlds.ts#L736) 只查 [`/world/qqbot/status`](../../plugins/ema-world-qqbot/src/world-routes.ts#L106)，不刷新其他 World。工坊显示[账号默认角色](../../plugins/ema-world-qqbot/src/config.ts#L170)，[单个频道的绑定](world.md#qq-来信与主动联系)只对该频道优先 |
| [`penguin ema setup inspect qqbot`](../../plugins/use-ema/src/services/teacher-setup.ts#L202) | 只查 [QQ 的挂载、连接和绑定状态](../../plugins/use-ema/src/services/teacher-setup.ts#L60)。省略 `qqbot` 则列出已挂载的世界、伙伴名字和运行状态，以及是否配置了语音。[列出名字](../../plugins/use-ema/src/services/teacher-setup.ts#L207)不必像[展示角色卡](../../plugins/use-ema/src/services/persona-store.ts#L162)那样加载头像、检查脚本 |
| [`ActorHost.status`](../../plugins/use-ema/src/services/actor-host.ts) | [`GET /world/activity/status`](../../plugins/use-ema/src/routes/hub-cognitive-routes.ts#L137) 默认查询角色是否托管及运行状态。带[配对凭据的查询](../../plugins/use-ema/src/routes/hub-cognitive-routes.ts#L146)只返回原频道的[回复窗口状态](world.md#qq-来信与主动联系)。工作台的 `/health` 只证明工作台可响应 |

**保存、接通和生效是三件事。** 工坊和老师使用[同一项绑定操作](../../plugins/use-ema/src/services/world-binding.ts#L38)。保存默认伙伴后，只有当前 World 回报了相同的目标、连接就绪且配置回读一致，才能确认生效。单个频道的指定仍优先。写入配置后若连接失败，工坊会记录[「QQ 配置已保存，网关未连接」](../../plugins/use-ema/src/services/studio-changes.ts#L86)。用[同一请求编号重交相同内容](../../plugins/use-ema/src/services/studio-receipts.ts#L100)只返回已有回执，不重写配置或重连。

只有[确认归属的 EMA 角色](../../plugins/use-ema/src/services/actor-mcp-config.ts#L17)接入本机 MCP 工具，不包括 Ema 或同名的其他 Agent。Penguin 建会话时识别[发言、行动和回忆](actor.md#任务与回复)三种工具，[当前任务](actor.md#提交与回执)再按权限提供收件对象、可访问的 World 和记忆来源。初次接入、更改端口或工具定义后，下一轮重开[模型会话句柄](actor.md#游标与传输)，保留角色记录。

`ema world` 是命令行客户端，`ls`、`get`、`post` 和 `defer` 都不启动监听服务。`ema world post` 供人工操作，角色[在 QQ 发言](world.md#qq-来信与主动联系)则使用 MCP 工具。未指定 `--url` 时，客户端[查找正在运行的宿主](../../packages/ema-penguin/src/world-connection.ts#L218)，找不到就报离线。QQ 的 [`status --no-probe`](../../plugins/ema-world-qqbot/src/cli.ts#L162) 只检查配置。

两个世界都有 `lobby` 频道时，`ema world defer --world web --channel lobby --cancel` [只取消 Web 里的延迟提醒](../../packages/ema-cognition/src/channel-defer.ts#L135)。没有这条提醒就返回 [`cancelled: false`](../../plugins/use-ema/src/routes/hub-cognitive-routes.ts#L102)。省略 `--world` 时，[取频道名中第一个冒号前的部分](../../packages/ema-cognition/src/input-batcher.ts#L61)，没有冒号则用 `world`。

## 现场变化与动作回执

宿主用 [`WorldCalls.scene`](../../plugins/use-ema/src/world-ipc.ts) 向指定场景发命令。[调灯](world.md#行动与回执)的结果有两种返回方式：

- **随命令返回。** 访客调亮灯，[HD0](../../plugins/ema-world-room-hd0/runtime/world.mjs#L18) 一并返回操作结果 `value` 和现场帧 `frame`。是否让角色知道是访客动的手，另看[这次变化能否见证](perception.md#现场与见证)。
- **由现场推送。** 角色调暗灯，命令先返回 `started`。到期时 [HD0 的计时器](../../plugins/ema-world-room-hd0/runtime/world.mjs#L76) 经 `HostCalls.physical` 推送完成事件。若下一条命令先发现动作完成，也能随命令带回事件。

**你调亮灯后可以马上关掉共享。** 房间服务[继续接收原页的更改](../../plugins/ema-world-room/runtime/server/http.ts#L89)，不必等住处回话。HD0 [核对连接和事件格式](../../plugins/ema-world-room-hd0/src/room-actor.ts#L182)，不让耗时操作挡住撤回。已交给住处的操作照常处理。若共享在确认前已中断，亮度变化就不会算作[怜在近旁的见闻](../../plugins/ema-world-room-hd0/src/room-actor.ts#L173)。

[`ActorRuntime.receive`](../../plugins/ema-world-room-hd0/resident/service.mjs) 按动作名称、开始时间和记录编号把事件交给[对应的动作](../../plugins/ema-world-room-hd0/resident/service.mjs#L130)。[轨迹库暂时不可写](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L245)时，角色仍能得知结果。下一步能否执行，要按当前现场重新核验。见[感知](perception.md)和[运行中断与恢复](resources.md#运行中断与恢复)。

## 打开与关闭房间

**去云鸢家，从她的私聊顶栏点[「进入房间」](../../plugins/ema-studio/studio/main.ts#L91)。** 有项目访问权的管理员可以这样打开[本机已配对的住所](migration.md#升级配对房间)。「EMA 房间」会核对[项目、伙伴和机器](../../plugins/ema-world-room/src/device.ts#L123)。若云鸢住在远端，原机须已连接，且 Penguin 当前连接使用的 SSH 别名须与配对时相同。

工坊先检查配对和[本机是否已登记 Room 启动入口](../../plugins/ema-world-room/src/device.ts#L135)，未通过就留在原对话。房间[打开实况](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L351)时再核对一次，失败可重试，不会自动配对或改开示例房间。本版来访程序打开住所不会启动角色，也[不算来访](perception.md#只看与来访)。要回到私聊，在 Penguin 里切回刚才的 Studio。

**住客和来访者各有自己的外观。** 进家门沿用这台设备配对的房间和人物配置。配有 [Snow](../../plugins/ema-world-room/runtime/client/set.mjs#L31) 时，Snow 是来访的「我」，住客用伙伴自己的外观。没有单独配置来访者外观时，「我」默认用[伙伴的同款形象](../../plugins/ema-world-room/runtime/rig/entry.ts#L62)。

**只想逛逛，直接打开「EMA 房间」。** 可以体验[内置示例](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L24)，或「从本机导入」已有的房间和外观。HD0 原始 ZIP 和 `.unitypackage` 由 [`acquireHD0`](../../plugins/ema-world-room-hd0/src/acquire.ts) 在内存中读取；已经解开就选「打开 HD0 文件夹」，只把 HD0 目录交给 [`acquireHD0Folder`](../../plugins/ema-world-room-hd0/src/acquire.ts)。这两种预览都不替换[已保存的房间](storage.md#用户设备)，也不连接伙伴的实况。没有素材才需[从作者处获取](../../plugins/ema-world-room-hd0/README.md)。

**在本地场景聊天，点[「只看房间 · 选择对话伙伴」](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L300)。** 这里列的是[当前工坊自己的伙伴](../../plugins/ema-world-room/workbenches/room/ui/bridge.mjs#L23)。本版 Room 的新消息[只交给原来的 HD0 入口](../../plugins/use-ema/src/studio-chat.ts#L132)；未接入 HD0 时请在[工坊](boot.md#工坊里的对话)私聊。选人后点「完成」，默认只发文字；勾选「场景互动」后，发送时才[附上本轮现场](../../plugins/ema-world-room/workbenches/room/ui/bridge.mjs#L64)。

**本地房间的[「回看」](../../plugins/ema-world-room/runtime/client/boot.mjs#L152)只显示本次进入后的近期对话。** 在同一工作台页「换房间」后，回看可以是空的，按 `Enter` 仍能继续写[未发送的草稿](storage.md#私聊回执与重试)，不会自动发送。

**设备已配对时，工作台优先打开原来的家。** 「回家」显示的是配对伙伴的实况。宿主里的 [`homeRoutes`](../../plugins/ema-world-room/src/device.ts) 校验配对，按 [`launchPlan`](../../plugins/ema-world-room/src/launcher.ts) 启动 Room。回环端口已被占用就拒绝启动。Room 回报端口后，工作台才向本机 [`/workbench`](../../plugins/ema-world-room/runtime/start.mjs#L238) 取票。[同一配对、同一端口](../../plugins/use-ema/src/children.ts#L99)同时打开多页也只启动一次，每页单独取票。

**怜翻到第十二页，你在 Room 看到阅读进度。** 住处把[当前书页交给怜](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L139)。发给房间的实况标明[她拿着哪本书、翻到哪一页](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L97)，不带书页正文。

**看房间与推进房间分开。** [读取描述](../../plugins/ema-world-room/runtime/scene/entry.mjs#L519)只描述当前场景。场景推进负责[恢复物件](../../plugins/ema-world-room/runtime/scene/entry.mjs#L230)，页面在[绘制时更新控件](../../plugins/ema-world-room/runtime/client/boot.mjs#L225)。房间服务和页面共用[素材包格式](../../plugins/ema-world-room/runtime/contracts/assets.mjs)与[对话回执格式](../../plugins/ema-world-room/runtime/contracts/studio-reply.mjs)，服务不需要加载工坊界面。 只有独立开发房间会把[已确认入队的本次输入](../../plugins/ema-world-room/runtime/client/boot.mjs#L665)也用作[本地排练指令](../../plugins/ema-world-room/runtime/scene/entry.mjs#L127)。显示历史消息不触发动作。

宿主用 RxJS 让不同的观看者[共用一次采样](../../plugins/ema-world-room-hd0/src/room-watch.ts#L27)。每页先收到当前实况，之后只收到看得见的变化，例如[手机上的「已发送」提示消失](resources.md#生命周期表)。你泡好茶，再喝一口，配对房间里能看到杯里的茶先多后少。普通旁观者[看不到水量](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L168)，如果只有水量变了，他们的实况和序号就都不变。

**同一时间只有一页能参与现场互动。** 房间服务用[已认证的入口、页面标识和本次连接号](../../plugins/ema-world-room/runtime/server/http.ts#L103)辨认原页。[同一条页面连接](../../plugins/ema-world-room/runtime/client/http.ts#L51)可以接收公开近况与本页的私下回应。住处用 World 的 [`RoomPort`](../../packages/ema-world/src/scene.ts) 区分只读订阅与互动连接；换页不重置[角色会话](actor.md#游标与传输)。请求送达不代表[操作完成或回应已显示](perception.md#回应与呈现)。

来访、呼唤、[获准的物件操作或移书](../../plugins/ema-world-room/runtime/server/access.ts#L100)、[带现场的私聊](../../plugins/ema-world-room/runtime/server/studio.mjs#L224)可以让新页接手互动。[住客端](../../plugins/ema-world-room-hd0/src/room-actor.ts#L139)切换后，原页只保留公开近况。单纯看实况、发送纯文字、查回执或取语音都不接手。接手也不一定是来访：你可以单独叫她一声。

| 配对目标 | 如何联系同一个角色 |
| --- | --- |
| 本机 `@actor` | 来访端的[启动方案指定 hd0](../../plugins/ema-world-room/src/launcher.ts#L75)。[本机住处匹配](../../plugins/use-ema/src/children.ts#L107)后，[`pairedRoom`](../../plugins/use-ema/src/children.ts) 才绑定在线角色。住处不符或角色不在线就停止，不改用 SSH。[Room 子进程](../../plugins/ema-world-room/runtime/server/real-world.mjs#L7)经 [`WorldProcess.bindRoom`](../../plugins/use-ema/src/world-client.ts#L162) 传递实况，互动只认[原页标识](../../plugins/ema-world-room/runtime/server/http.ts#L63)。 |
| 已有远端配对 | 经 [SSH](../../plugins/ema-world-room/runtime/server/resident.mjs#L9) 连接原主机的配对服务。私有 `books.sock` 上的 `watch` 和 `monitor` 只[订阅实况](../../plugins/ema-world-room-hd0/resident/resident-room.ts#L42)。互动时 [`remoteRoom`](../../plugins/ema-world-room/runtime/server/contact.mjs) 为原页打开 [`owner.mjs --encounter`](../../plugins/ema-world-room-hd0/resident/owner.mjs#L73) 连接。原宿主的 [`serveEncounter`](../../plugins/ema-world-room-hd0/resident/resident-room.ts) 为[这条连接分配内部标识](../../plugins/ema-world-room-hd0/resident/resident-room.ts#L109)，[版本核对](migration.md#升级配对房间)通过后才能传递现场事件。移书也走这条连接，不另开 SSH。 |

**看得见书架，未必能挪书。** 普通只读实况[不提供操作所需的书位信息](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L167)。在配对房间里，[移书](world.md#行动与回执)看书架权限和书的状态，喝茶看茶具权限和杯里的茶。

两种接法都把互动交给[同一个角色入口](../../plugins/ema-world-room-hd0/resident/managed.mjs#L75)，本机不会启动或迁移远端角色。[私聊](storage.md#私聊回执与重试)交给对应的 Penguin，两端配对桥都使用 [`default_project`](../../plugins/use-ema/src/children.ts#L64)。本机只向[提供聊天的原 HD0 住处](../../plugins/use-ema/src/index.ts#L315)开放[配对回执](../../plugins/use-ema/src/world-client.ts#L239)，其他住处即使支持聊天也不能读取。[远端回看](../../plugins/ema-world-room/runtime/server/studio.mjs#L14)只读该角色在 Room 和旧 Studio 的对话，每页最多 48 条非空文字，不含私有笔记。

关页后，[本地角色的 Room 会在空闲时退出](resources.md#生命周期表)，已有远端配对则可保留本机监听。两者都不靠页面维持角色和 World 的运行。
