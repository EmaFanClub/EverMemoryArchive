# 宿主与启动

**Penguin 调用 [`UseEmaPlugin.setup`](../../plugins/use-ema/src/index.ts)，插件在同一进程里调用 [`startEma`](../../packages/ema/src/main.ts)。** 后者是 EMA 应用的入口。应用启动 World 子进程；有人打开配对房间时才启动另一个子进程 Room。关闭房间，角色和住处仍在运行。

## 进程关系图

应用用 [`ownChild`](../../packages/ema-world/src/children.ts) 管理两个子进程。Room 通过应用订阅实况、传递[原页互动](perception.md#只看与来访)，不直接操作 World。

## 入口对照

| 组件 | 谁创建，何时使用 | 谁负责收尾 |
| --- | --- | --- |
| Penguin 插件 | [`UseEmaPlugin`](../../plugins/use-ema/src/index.ts) 核对[已安装的扩展](../../plugins/use-ema/src/index.ts#L123)，把项目和授权交给应用 | 卸载时调用[已登记的停止函数](../../plugins/use-ema/src/index.ts#L352) |
| 角色 | [`ActorHost`](../../packages/ema-actor/src/host.ts) 按角色管理[时钟](../../packages/ema-actor/src/clock.ts)、[会话](actor.md)和[记忆](memory.md) | 停止角色，释放记忆和[存档写锁](resources.md#生命周期表) |
| 外部收件箱 | [`openInbox`](../../packages/ema-actor/src/inbox.ts) 接收启动期间的来信，应用就绪后才取件 | 停止取件并等待[在途回执](resources.md#插件卸载与等待范围) |
| World 子进程 | [`WorldProcess.start`](../../packages/ema-world/src/world-client.ts) 在子进程调用 [`boot`](../../packages/ema/src/world/world-main.ts)，把适配器和可选的 [`HD0World`](../../plugins/ema-world-room-hd0/runtime/world.mjs) 接入同一个 [WorldHub](../../packages/ema-world/src/world-hub.ts) | 角色交还场景后应用关闭 World，WorldHub 释放适配器 |
| Room 子进程 | 配对来访时 [`RoomProcess.start`](../../packages/ema-world/src/children.ts) 才启动 [`start.mjs`](../../plugins/ema-world-room/runtime/start.mjs#L439) | Room 管每页的订阅，可以[空闲退出](resources.md#生命周期表) |

[应用入口](../../packages/ema/src/main.ts)管启动和退出，[World 入口](../../packages/ema/src/world/world-main.ts)在子进程装配世界。两者按资源所在进程接线：父进程接[收件与运行状态](../../packages/ema/src/world/hub-cognitive-routes.ts)和[记忆与备忘](../../packages/ema/src/world/hub-memory-memo-routes.ts)，子进程接[贴图、浏览和书架](../../packages/ema/src/world/hub-sticker-surf-routes.ts)。CLI 与 World 共用的 [加载器 installed.ts](../../packages/ema/src/installed.ts)只装载已登记的插件，不启动应用。

## Penguin 装配顺序

1. **准备应用。** 插件收集[角色卡](../../plugins/use-ema/src/index.ts#L322)。EMA 用 [`ensureEmaGlobalConfig`](../../packages/ema-penguin/src/project.ts) 读取或初始化项目配置，调用插件提供的[安装核验](../../packages/ema/src/main.ts#L57)，登记资源的释放方式。
2. **等 World 就绪。** 应用先接好[来信与现场回调](../../packages/ema-world/src/world-client.ts#L59)，再等子进程[回报已挂载的世界](../../packages/ema-world/src/world-client.ts#L117)。收到清单后，才为来访端[绑定启动函数](../../packages/ema/src/main.ts#L96)。这一步没有打开房间。
3. **先挂入口，再取件。** [应用的挂载回调](../../packages/ema/src/main.ts#L98) 让插件接好[管理接口和命令](../../plugins/use-ema/src/index.ts#L349)、[`ActorMcp.routes`](../../packages/ema-actor/src/mcp.ts) 和卸载回调。应用随后调用 [`ActorHost.restore`](../../packages/ema-actor/src/host.ts) 恢复已启用的伙伴，并[开始取件](../../packages/ema/src/main.ts#L107)，不等每位伙伴都上线。

**工坊接入。** [Studio](../../plugins/ema-studio/src/index.ts#L27) 登记 `ema` 工作台并[挂载界面](../../plugins/ema-studio/studio/view.ts#L5)。`use-ema` 的 [HTTP 入口](../../plugins/use-ema/src/routes.ts#L56)核对身份，按[操作表](../../plugins/use-ema/src/routes/index.ts#L34)把请求交给各组件。[SDK](../../plugins/use-ema/src/module.ts#L92) 共用这张表，但不能代交工坊专用操作。界面和服务共享[编辑与回执格式](../../packages/ema-transcript/src/studio.ts)。

**应用停止只有一个入口。** 启动失败、World 断线和正常卸载都调用 [`app.stop()`](../../packages/ema/src/main.ts#L52)。重复调用等待同一次清理；资源按登记的逆序释放。Room 断开只结束来访。详见[启动失败](resources.md#启动失败的边界)和[退出顺序](resources.md#插件卸载与等待范围)。

## 挂载与运行状态

**选过的世界不一定在运行。** `installed` 是[配置中记下的选择](../../plugins/use-ema/src/routes/world.ts#L13)。Penguin 按插件[声明的字段](../../packages/ema-penguin/src/project-write.ts#L173)生成设置，密钥只显示[是否已配置](../../packages/ema-world/src/settings.ts#L72)。插件用 [`WorldSettings`](../../packages/ema-penguin/src/project.ts) 解释本世界的配置，Penguin [写入对应配置段](../../packages/ema-penguin/src/project-write.ts#L198)。

| 观察位置 | 可确认的状态 |
| --- | --- |
| [`ema world ls`](../../packages/ema/src/cli/world-commands.ts#L308) → `/world/routes` | 路由归属。标为 `UseEma` 的路由在宿主执行，未匹配的请求经 [`worldFetch`](../../packages/ema-world/src/world-http.ts) 转交 World。没有公开路由的适配器也能挂载 |
| 工坊 [`GET /world-config`](../../plugins/use-ema/src/routes/world.ts#L9) | 打开或保存时[读取配置](../../plugins/ema-studio/studio/worlds.ts#L687)。`server.activeWorlds` 是[实际挂载清单](../../packages/ema-world/src/world-client.ts#L25)，QQ 网关是否就绪看 `live.qqbot.gatewayState`。[定时刷新 QQ](../../plugins/ema-studio/studio/worlds.ts#L736) 只查 [`/world/qqbot/status`](../../plugins/ema-world-qqbot/src/world-routes.ts#L106)，不刷新其他 World。工坊显示[账号默认角色](../../plugins/ema-world-qqbot/src/config.ts#L170)，[单个频道的绑定](world.md#qq-来信与主动联系)只对该频道优先 |
| [`penguin ema setup inspect qqbot`](../../plugins/use-ema/src/teacher.ts#L164) | 只查 [QQ 的挂载、连接和绑定状态](../../plugins/use-ema/src/teacher.ts#L56)。省略 `qqbot` 则列出已挂载的世界、伙伴名字和运行状态，以及[项目是否自配 TTS](../../plugins/use-ema/src/teacher.ts#L173)。这不表示[工坊点播](migration.md#升级工坊)是否可用。[列出名字](../../plugins/use-ema/src/teacher.ts#L169)不必像[展示角色卡](../../packages/ema-persona/src/card.ts#L138)那样加载头像、检查脚本 |
| [`ActorHost.status`](../../packages/ema-actor/src/host.ts) | [`GET /world/activity/status`](../../packages/ema/src/world/hub-cognitive-routes.ts#L60) 默认查询角色是否托管及运行状态。带[配对凭据的查询](../../packages/ema/src/world/hub-cognitive-routes.ts#L69)只返回原频道的[回复窗口状态](world.md#qq-来信与主动联系)。工作台的 `/health` 只证明工作台可响应 |

**启用是设置，在线是状态。** 角色可以在线而没有房间。本机来访端[不匹配当前住处](../../packages/ema-actor/src/host.ts#L192)或[不能来访](../../packages/ema-actor/src/host.ts#L350)时，工坊[隐藏「进入房间」](../../plugins/ema-studio/studio/companion-settings.ts#L37)，仍可私聊。自主观察[先核价再开账本](../../packages/ema-penguin/src/meter.ts#L76)。模型或价格暂缺时，角色仍可在线，本轮[延后再试](../../packages/ema-actor/src/observation.ts#L278)，[不发起推理、不扣费](../../plugins/use-ema/tests/teacher-setup.spec.ts#L957)。自主预算不足会[推迟常规观察](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L53)。即使[手动暂停](resources.md#运行中断与恢复)，处理私聊、[外部来信或延迟提醒](../../packages/ema-actor/src/world-dispatch.ts#L34)仍可能产生费用。

**保存、接通和生效是三件事。** 工坊和老师[绑定默认伙伴](../../packages/ema-penguin/src/project-write.ts#L254)后，目标和配置回读一致、网关就绪才确认生效，频道指定仍优先。通用[连接探测](../../packages/ema-penguin/src/project-write.ts#L224)失败时，即使 HTTP 返回 200，`success` 和 `connected` 仍为 `false`。只测试时 `saved: false`；已经写入则 `saved: true`，工坊记录[「世界配置已保存，网关未连接」](../../plugins/use-ema/src/routes/world.ts#L72)。用[同一请求编号重交相同内容](../../packages/ema-penguin/src/studio-store.ts#L98)只返回已有回执，不重写或重连。

只有[确认归属的 EMA 角色](../../packages/ema-actor/src/tools.ts#L19)接入本机 MCP 工具，不包括 Ema 或同名的其他 Agent。Penguin 建会话时识别[发言、行动和回忆](actor.md#任务与回复)三种工具，[当前任务](actor.md#提交与回执)再按权限提供收件对象、可访问的 World 和记忆来源。初次接入、更改端口或工具定义后，下一轮重开[模型会话句柄](actor.md#游标与传输)，保留角色记录。

`ema world` 是命令行客户端，`ls`、`get`、`post` 和 `defer` 都不启动监听服务。`ema world post` 供人工操作，角色[在 QQ 发言](world.md#qq-来信与主动联系)则使用 MCP 工具。未指定 `--url` 时，客户端[查找正在运行的宿主](../../packages/ema-penguin/src/world-connection.ts#L157)，找不到就报离线。QQ 的 [`status --no-probe`](../../plugins/ema-world-qqbot/src/cli.ts#L162) 只检查配置。

两个世界都有 `lobby` 频道时，`ema world defer --world web --channel lobby --cancel` [只取消 Web 里的延迟提醒](../../packages/ema-cognition/src/channel-defer.ts#L135)。没有这条提醒就返回 [`cancelled: false`](../../packages/ema/src/world/hub-cognitive-routes.ts#L41)。省略 `--world` 时，[取频道名中第一个冒号前的部分](../../packages/ema-cognition/src/input-batcher.ts#L57)，没有冒号则用 `world`。

## 工坊里的对话

**伙伴私聊和老师 Ema 是两条会话。** 选云鸢，消息就交给她。给老师 Ema 的消息进入管理员在默认项目、默认 Agent 下的独立 Penguin 会话，不写进云鸢的记忆。[`getTeacherSession`](../../plugins/ema-studio/studio/teacher-session.ts) 找不到会话时等发送再建；[`sendTeacherMessage`](../../plugins/ema-studio/studio/teacher-session.ts) 提交原文和技能选择，[`followSession`](../../plugins/ema-studio/studio/teacher.ts#L106) 恢复和跟进回复。

**选人也选定了机器。** Studio 从[本机 Room 已配对的原机](../../plugins/ema-world-room/src/device.ts#L116)和[项目中为 `use-ema` 逐台指定的机器](../../plugins/ema-studio/studio/remote-personas.ts#L25)获取远端名单，只显示[已获授权且已连接的机器](../../plugins/ema-studio/studio/remote-personas.ts#L71)上的伙伴。悬停在[对话标题](../../plugins/ema-studio/studio/personas.ts#L114)上可核对原机。工坊经[Penguin 的授权连接](../../plugins/ema-studio/studio/state.ts#L59)读写原机的存档；失联时[说明原因并提供重试](../../plugins/ema-studio/studio/personas.ts#L214)，不改投同名伙伴。[重新可见时](../../plugins/ema-studio/studio/main.ts#L265)会重新查询，也可[重新展开左栏](../../plugins/ema-studio/studio/personas.ts#L80)刷新。

同一台机器的伙伴都能私聊，只有[配对的住所](boot.md#打开与关闭房间)能来访。要改远端伙伴的设置，到原机的 Studio 操作。[工作台本地接口](../../plugins/ema-studio/workbenches/ema/index.ts#L4)只提供健康检查和宿主 Agent 列表。已有工坊见[升级工坊](migration.md#升级工坊)。

**切换对话。** [未发送的草稿](../../plugins/ema-studio/studio/chat.ts#L88)按伙伴保留，关页不保留。「QQ 群聊 · 小林」是来信[署名](../../packages/ema-cognition/src/speaker.ts#L33)，「发往 QQ 群聊」是伙伴的[外发记录](../../packages/ema-cognition/src/speaker.ts#L52)。[剧场](../../plugins/ema-studio/studio/theatre.ts#L10)只接本次私聊的台词。页面可见时约每五秒[检查一次更新](../../plugins/ema-studio/studio/chat.ts#L114)，[没有变化](../../plugins/use-ema/src/routes/chat.ts#L50)就不再下载全文。断线后按[原编号](storage.md#私聊回执与重试)[核对并重试](actor.md#中断与恢复)。

**打开「查看」不会唤醒伙伴。** 从右上角的[弹窗](../../plugins/ema-studio/studio/panels.ts#L111)查开销、[记忆档案](../../plugins/ema-studio/studio/archive.ts#L89)、活动足迹、[日常作息](../../plugins/ema-studio/studio/companion-settings.ts#L44)、世界状态和塑造记录。若想请她[查找原话](memory.md#近期对话的选取)，在[私聊](../../plugins/ema-studio/studio/chat.ts#L237)里问她。老师的「试试这句话」只填草稿，发送后才请老师回答。

## 管理操作与回执

**创建。** 手动创建、[导入角色卡](../../plugins/use-ema/src/routes/persona.ts#L61)和 Ema 预填的创建卡都要先保存。名字可以改，ID 留空会[自动生成](../../plugins/ema-studio/studio/personas.ts#L641)，创建后固定。Actor [注册 Agent](../../packages/ema-actor/src/provision.ts#L250)、[同步资料](../../packages/ema-actor/src/provision.ts#L257)，再[返回发布结果](../../plugins/use-ema/src/routes/persona.ts#L74)。默认开启自主活动，[首次启动](../../packages/ema-actor/src/provision.ts#L203)可能产生模型费用。只有[提示可以重试](../../plugins/use-ema/src/routes/persona.ts#L68)时才重交原请求；若已发布，重试[不会重复创建或唤醒已暂停的伙伴](../../plugins/use-ema/tests/workbench.spec.ts#L301)。点「和云鸢聊聊」才[进入她的私聊](../../plugins/ema-studio/studio/personas.ts#L139)。

新建或重置后[聊天记录为空](../../packages/ema-actor/src/chat.ts#L56)。剧本示例不算角色说过的话。收到第一句话时只接续[已确认归属的 Agent](../../packages/ema-actor/src/tools.ts#L19)，不借聊天补办安装。

**改称呼。** 伙伴私聊里点「伙伴设置 → 资料与称呼」，[只改当前伙伴的设置](../../plugins/ema-studio/studio/personas.ts#L255)；老师的「修改」菜单可先选人。也可请 Ema [预填伙伴](../../plugins/ema-studio/studio/teacher-proposal.ts#L43)；[按名字核对](../../packages/ema-persona/src/store.ts#L144)时，名字必须唯一指向这位伙伴。每次回复至多[预填一项修改](../../plugins/ema-studio/studio/teacher-proposal.ts#L12)。允许一次[工具审批](../../plugins/ema-studio/studio/teacher-approvals.ts#L54)和保存[编辑卡](../../plugins/ema-studio/studio/panels.ts#L82)是两件事。密钥和备份文件由你提供。

保存时只[核对这次要改的名字或称呼的旧值](../../packages/ema-persona/src/card.ts#L226)；同一项被改过就重新核对。已有伙伴[确认裁剪就单独保存头像](../../plugins/ema-studio/studio/cropper.ts#L291)，取消资料卡不会还原头像。手动查看或[保存名字和称呼](../../plugins/ema-studio/studio/personas.ts#L657)不发起模型请求。

「姐姐」是伙伴对你的称呼，不改她的署名。工坊和 Room 私聊把它作为[可用的称呼](../../plugins/use-ema/tests/actor-observation.spec.ts#L2020)；群聊只用于[已绑定的联系人在双人交谈中对伙伴说的话](../../packages/ema-actor/src/world.ts#L23)。[当前配对](../../packages/ema-actor/src/world-dispatch.ts#L150)不靠旧邀请或记忆确认。

**核对结果。** Ema 提议「姐姐」，你改成「阿姊」再保存，[角色卡的修改结果](../../packages/ema-persona/src/card.ts#L262)以写入后的「阿姊」为准。插件[先核对编辑凭据](../../plugins/use-ema/src/routes/edits.ts#L61)，只为[已保存的变更](../../plugins/use-ema/src/routes/edits.ts#L85)登记回执。提议卡在原回复显示结果，手动修改[直接显示在对话里](../../plugins/ema-studio/studio/panels.ts#L53)。重开工坊后，「上次修改」从[服务端回执](../../packages/ema-penguin/src/studio-store.ts#L127)恢复本账号在本项目对这位伙伴最后一次成功的修改。

保存不唤醒 Ema。下次给老师发消息时才附上[未告知的修改总数和最近六项记录](../../packages/ema-penguin/src/studio-store.ts#L149)。手动修改跨会话只报操作类型；提议卡只向原会话报告[伙伴编号、当时的名字和实际保存的「阿姊」](../../packages/ema-penguin/src/studio-store.ts#L156)，不附笔记正文或密钥。查询、取消、失败不计入。[主任务完成](../../plugins/ema-studio/studio/teacher-transcript.ts#L52)并[确认收讫](../../plugins/ema-studio/studio/teacher-session.ts#L161)后才标为已告知；没有结束语时所有工具都须明确成功，失败或中断则保留摘要。

**启停。** 「伙伴设置」和「查看」共用[自主活动管理表](../../plugins/ema-studio/studio/personas.ts#L257)。暂停后[仍可私聊](../../plugins/ema-studio/studio/companion-settings.ts#L24)；点[「管理自主活动」](../../plugins/ema-studio/studio/main.ts#L206)只打开表，点「启动」才尝试恢复，失败则[保留暂停](../../packages/ema-actor/src/host.ts#L407)。管理员也能用 [`teacherCommand`](../../plugins/use-ema/src/teacher.ts) 注册的命令，在授权后用 [`--confirm` 确认](../../plugins/use-ema/src/teacher.ts#L216)直接操作，不必另存卡片。[只读命令](../../plugins/use-ema/src/teacher.ts#L107) `penguin ema setup memory <id>` 只查[场景整理与索引压缩记录](memory.md#回忆的验证)，不触发整理，不返回私聊或私语。[评分器](memory.md#角色的私有表达)独立于 Ema。

## 现场变化与动作回执

宿主用 [`WorldCalls.scene`](../../packages/ema-world/src/world-ipc.ts) 向指定场景发命令。[调灯](world.md#行动与回执)的结果有两种返回方式：

- **随命令返回。** 访客调亮灯，[HD0](../../plugins/ema-world-room-hd0/runtime/world.mjs#L18) 一并返回操作结果 `value` 和现场帧 `frame`。是否让角色知道是访客动的手，另看[这次变化能否见证](perception.md#现场与见证)。
- **由现场推送。** 角色调暗灯，命令先返回 `started`。到期时 [HD0 的计时器](../../plugins/ema-world-room-hd0/runtime/world.mjs#L76) 经 `HostCalls.physical` 推送完成事件。若下一条命令先发现动作完成，也能随命令带回事件。

**你调亮灯后可以马上关掉共享。** 房间服务[继续接收原页的更改](../../plugins/ema-world-room/runtime/server/http.ts#L89)，不必等住处回话。HD0 [核对连接和事件格式](../../plugins/ema-world-room-hd0/src/room-visit.ts#L182)，不让耗时操作挡住撤回。已交给住处的操作照常处理。若共享在确认前已中断，亮度变化就不会算作[怜在近旁的见闻](../../plugins/ema-world-room-hd0/src/room-visit.ts#L173)。

[`ResidentRuntime.receive`](../../plugins/ema-world-room-hd0/resident/service.mjs) 按动作名称、开始时间和记录编号把事件交给[对应的动作](../../plugins/ema-world-room-hd0/resident/service.mjs#L128)。[轨迹库暂时不可写](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L245)时，角色仍能得知结果。下一步能否执行，要按当前现场重新核验。见[感知](perception.md)和[运行中断与恢复](resources.md#运行中断与恢复)。

## 打开与关闭房间

**去云鸢家，从她的私聊顶栏点[「进入房间」](../../plugins/ema-studio/studio/main.ts#L91)。** 有项目访问权的管理员可以这样打开[本机已配对的住所](migration.md#升级配对房间)。「EMA 房间」会核对[项目、伙伴和机器](../../plugins/ema-world-room/src/device.ts#L123)。若云鸢住在远端，原机须已连接，且 Penguin 当前连接使用的 SSH 别名须与配对时相同。

工坊先检查配对和[本机是否已登记 Room 启动入口](../../plugins/ema-world-room/src/device.ts#L135)，未通过就留在原对话。房间[打开实况](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L351)时再核对一次，失败可重试，不会自动配对或改开示例房间。本版来访程序打开住所不会启动角色，也[不算来访](perception.md#只看与来访)。要回到私聊，在 Penguin 里切回刚才的 Studio。

**住客和来访者各有自己的外观。** 进家门沿用这台设备配对的房间和人物配置。配有 [Snow](../../plugins/ema-world-room/runtime/client/set.mjs#L31) 时，Snow 是来访的「我」，住客用伙伴自己的外观。没有单独配置来访者外观时，「我」默认用[伙伴的同款形象](../../plugins/ema-world-room/runtime/rig/entry.ts#L62)。

**只想逛逛，直接打开「EMA 房间」。** 可以体验[内置示例](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L24)，或「从本机导入」已有的房间和外观。HD0 原始 ZIP 和 `.unitypackage` 由 [`acquireHD0`](../../plugins/ema-world-room-hd0/src/acquire.ts) 在内存中读取；已经解开就选「打开 HD0 文件夹」，只把 HD0 目录交给 [`acquireHD0Folder`](../../plugins/ema-world-room-hd0/src/acquire.ts)。这两种预览都不替换[已保存的房间](storage.md#用户设备)，也不连接伙伴的实况。没有素材才需[从作者处获取](../../plugins/ema-world-room-hd0/README.md)。

**在本地场景聊天，点[「只看房间 · 选择对话伙伴」](../../plugins/ema-world-room/workbenches/room/ui/app.mjs#L300)。** 这里列的是[当前工坊自己的伙伴](../../plugins/ema-world-room/workbenches/room/ui/bridge.mjs#L23)。本版 Room 的新消息[只交给原来的 HD0 入口](../../packages/ema-actor/src/private-chat.ts#L73)；未接入 HD0 时请在[工坊](boot.md#工坊里的对话)私聊。选人后点「完成」，默认只发文字；勾选「场景互动」后，发送时才[附上本轮现场](../../plugins/ema-world-room/workbenches/room/ui/bridge.mjs#L64)。

**本地房间的[「回看」](../../plugins/ema-world-room/runtime/client/boot.mjs#L152)只显示本次进入后的近期对话。** 在同一工作台页「换房间」后，回看可以是空的，按 `Enter` 仍能继续写[未发送的草稿](storage.md#私聊回执与重试)，不会自动发送。

**设备已配对时，工作台优先打开原来的家。** 「回家」显示的是配对伙伴的实况。宿主里的 [`homeRoutes`](../../plugins/ema-world-room/src/device.ts) 校验配对，按 [`launchPlan`](../../plugins/ema-world-room/src/launcher.ts) 启动 Room。回环端口已被占用就拒绝启动。Room 回报端口后，工作台才向本机 [`/workbench`](../../plugins/ema-world-room/runtime/start.mjs#L238) 取票。[同一配对、同一端口](../../packages/ema-world/src/children.ts#L83)同时打开多页也只启动一次，每页单独取票。

**怜翻到第十二页，你在 Room 看到阅读进度。** 住处把[当前书页交给怜](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L139)。发给房间的实况标明[她拿着哪本书、翻到哪一页](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L97)，不带书页正文。

**看房间与推进房间分开。** [读取描述](../../plugins/ema-world-room/runtime/scene/entry.mjs#L519)只描述当前场景。场景推进负责[恢复物件](../../plugins/ema-world-room/runtime/scene/entry.mjs#L230)，页面在[绘制时更新控件](../../plugins/ema-world-room/runtime/client/boot.mjs#L225)。房间服务和页面共用[素材包格式](../../plugins/ema-world-room/runtime/contracts/assets.mjs)与[对话回执格式](../../plugins/ema-world-room/runtime/contracts/studio-reply.mjs)，服务不需要加载工坊界面。 只有独立开发房间会把[已确认入队的本次输入](../../plugins/ema-world-room/runtime/client/boot.mjs#L665)也用作[本地排练指令](../../plugins/ema-world-room/runtime/scene/entry.mjs#L127)。显示历史消息不触发动作。

宿主用 RxJS 让不同的观看者[共用一次采样](../../plugins/ema-world-room-hd0/src/room-watch.ts#L27)。每页先收到当前实况，之后只收到看得见的变化，例如[手机上的「已发送」提示消失](resources.md#生命周期表)。你泡好茶，再喝一口，配对房间里能看到杯里的茶先多后少。普通旁观者[看不到水量](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L168)，如果只有水量变了，他们的实况和序号就都不变。

**同一时间只有一页能参与现场互动。** 房间服务用[已认证的入口、页面标识和本次连接号](../../plugins/ema-world-room/runtime/server/http.ts#L103)辨认原页。[同一条页面连接](../../plugins/ema-world-room/runtime/client/http.ts#L51)可以接收公开近况与本页的私下回应。住处用 World 的 [`RoomPort`](../../packages/ema-world/src/scene.ts) 区分只读订阅与互动连接；换页不重置[角色会话](actor.md#游标与传输)。请求送达不代表[操作完成或回应已显示](perception.md#回应与呈现)。

来访、呼唤、[获准的物件操作或移书](../../plugins/ema-world-room/runtime/server/access.ts#L100)、[带现场的私聊](../../plugins/ema-world-room/runtime/server/studio.mjs#L215)可以让新页接手互动。[住客端](../../plugins/ema-world-room-hd0/src/room-visit.ts#L139)切换后，原页只保留公开近况。单纯看实况、发送纯文字、查回执或取语音都不接手。接手也不一定是来访：你可以单独叫她一声。

| 配对目标 | 如何联系同一个角色 |
| --- | --- |
| 本机 `@actor` | 来访端的[启动方案指定 hd0](../../plugins/ema-world-room/src/launcher.ts#L75)。[本机住处匹配](../../packages/ema-world/src/children.ts#L67)后，[`pairedRoom`](../../packages/ema-actor/src/private-chat.ts) 才绑定在线角色。住处不符或角色不在线就停止，不改用 SSH。[Room 子进程](../../plugins/ema-world-room/runtime/server/real-world.mjs#L7)经 [`WorldProcess.bindRoom`](../../packages/ema-world/src/world-client.ts#L171) 传递实况，互动只认[原页标识](../../plugins/ema-world-room/runtime/server/http.ts#L63)。 |
| 已有远端配对 | 经 [SSH](../../plugins/ema-world-room/runtime/server/resident.mjs#L10) 连接原主机的配对服务。私有 `books.sock` 上的 `watch` 和 `monitor` 只[订阅实况](../../plugins/ema-world-room-hd0/resident/resident-room.ts#L42)。互动时 [`remoteRoom`](../../plugins/ema-world-room/runtime/server/contact.mjs) 为原页打开 [`owner.mjs --encounter`](../../plugins/ema-world-room-hd0/resident/owner.mjs#L73) 连接。原宿主的 [`serveEncounter`](../../plugins/ema-world-room-hd0/resident/resident-room.ts) 为[这条连接分配内部标识](../../plugins/ema-world-room-hd0/resident/resident-room.ts#L109)，[版本核对](migration.md#升级配对房间)通过后才能传递现场事件。移书也走这条连接，不另开 SSH。 |

**看得见书架，未必能挪书。** 普通只读实况[不提供操作所需的书位信息](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L167)。在配对房间里，[移书](world.md#行动与回执)看书架权限和书的状态，喝茶看茶具权限和杯里的茶。

两种接法都把互动交给[同一个角色入口](../../plugins/ema-world-room-hd0/resident/managed.mjs#L76)，本机不会启动或迁移远端角色。[私聊](storage.md#私聊回执与重试)交给对应的 Penguin，两端配对桥都使用 [`default_project`](../../packages/ema-actor/src/private-chat.ts#L209)。本机只向[提供聊天的原 HD0 住处](../../packages/ema-actor/src/private-chat.ts#L206)开放[配对回执](../../packages/ema-world/src/world-client.ts#L248)，其他住处即使支持聊天也不能读取。[远端回看](../../plugins/ema-world-room/runtime/server/studio.mjs#L13)只读该角色在 Room 和旧 Studio 的对话，每页最多 48 条非空文字，不含私有笔记。

关页后，[本地角色的 Room 会在空闲时退出](resources.md#生命周期表)，已有远端配对则可保留本机监听。两者都不靠页面维持角色和 World 的运行。
