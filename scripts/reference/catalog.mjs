// Declarations are data, not entry points: no imports from an EMA package, no network, no build.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { endpoints } from "./endpoints.mjs";

const actor = "packages/ema-actor/src/",
  transcript = "packages/ema-transcript/src/",
  cognition = "packages/ema-cognition/src/",
  action = "packages/ema-action/src/",
  memory = "packages/ema-memory/src/",
  persona = "packages/ema-persona/src/",
  world = "packages/ema-world/src/",
  resident = "plugins/ema-world-room-hd0/resident/",
  app = "packages/ema/src/",
  host = "plugins/use-ema/src/";
const packages = {
  ema: [
    "应用与终端",
    "装配应用和 World 子进程。独立终端按命令使用各组件。",
    "[应用入口](../../packages/ema/src/main.ts)和 [World 入口](../../packages/ema/src/world/world-main.ts)由 use-ema 编入插件；[命令包](../../packages/ema/build.mjs)只发布 `ema`，不导出通用库。",
    "boot",
  ],
  "ema-actor": [
    "内部能力",
    "接收来信、安排观察，在同一角色会话里发言和行动。",
    "[角色宿主](../../packages/ema-actor/src/host.ts)管理实例、记忆和[时钟](../../packages/ema-actor/src/clock.ts)。[私聊](../../packages/ema-actor/src/private-chat.ts)、[世界来信](../../packages/ema-actor/src/world-dispatch.ts)和[观察](../../packages/ema-actor/src/observation.ts)接续同一份[角色记录](../../packages/ema-actor/src/session.ts)，经 [MCP](#interfaces/ActorMcp) 核实[本轮动作](../../packages/ema-actor/src/actions.ts)。",
    "actor",
  ],
  "ema-transcript": [
    "内部能力",
    "保存对话、私聊回执、轨迹和会话进度。",
    "[会话库](../../packages/ema-transcript/src/store.ts)可先记录平台确认的发言，后提交会话进度。[核对私聊回执](../../packages/ema-transcript/src/turn-receipts.ts)不重发消息。[工坊编辑与回执格式](../../packages/ema-transcript/src/studio.ts)供界面和服务共用。",
    "storage:会话与锁",
  ],
  "ema-memory": [
    "内部能力",
    "从角色已提交的记录中选取经历、查找原话，维护场景归档与索引。",
    "从[对话](#packages/ema-transcript)、经历和获准回想的邀请中[选取上文](../../packages/ema-memory/src/turn.ts)。Actor 核对授权并提供模型连接；[联想](../../packages/ema-memory/src/association.ts)在这里排队并按听众复核。当前活动独立来自[感知](#packages/ema-cognition)。",
    "memory:替换角色记忆",
  ],
  "ema-world": [
    "内部能力",
    "提供世界与频道契约、路由、访问权限、现场交互和公共书架。",
    "[World 客户端](../../packages/ema-world/src/world-client.ts)管理子进程和现场连接。子进程中的 [WorldHub](../../packages/ema-world/src/world-hub.ts)管理适配器，浏览器通过[场景入口](../../packages/ema-world/src/scene.ts)读取可见事实。",
    "world",
  ],
  "ema-core": [
    "内部能力",
    "提供配置来源、路由键、只读文件快照与终端扩展类型。",
    "这个私有包检查[文件快照](../../packages/ema-core/src/snapshot.ts)，不解释业务字段或加载插件。[Penguin 接入](#packages/ema-penguin)读取项目配置，[终端](#packages/ema)按需加载命令。",
    "storage:根目录与归属",
  ],
  "ema-budget": [
    "内部能力",
    "计算本地日期、检查价格，预留和结算模型费用。",
    "宿主按角色打开账本。只算日期时可单用[本地时钟](../../packages/ema-budget/src/local-clock.ts)，不打开账本。",
    "storage:角色正本与整理",
  ],
  "ema-penguin": [
    "内部能力",
    "连接 Penguin 模型和频道，读取项目设置，提供计费和存档写锁。",
    "负责[项目配置](../../packages/ema-penguin/src/project.ts)、[模型客户端](../../packages/ema-penguin/src/llm-client.ts)、[Penguin 频道](../../packages/ema-penguin/src/channel-world.ts)和[工坊的分账号存储](../../packages/ema-penguin/src/studio-store.ts)。角色时钟使用这里的[检查点写锁](../../packages/ema-penguin/src/runtime-lease.ts)。",
    "actor:游标与传输",
  ],
  "ema-persona": [
    "内部能力",
    "读写角色资料，生成人格提示，整理已提交的经历。",
    "[角色卡](../../packages/ema-persona/src/card.ts)和[存档](../../packages/ema-persona/src/store.ts)用于组装[已安装身份](../../packages/ema-persona/src/sync.ts)。[后台整理](../../packages/ema-persona/src/dreaming/micro-dream.ts)不执行剧本训练。",
    "memory:后台整理与回忆索引",
  ],
  "ema-training": [
    "内部能力",
    "处理训练剧本，执行训练、复盘和评估。",
    "[训练任务](../../packages/ema-training/src/unified-cli.ts)与角色上线后的[自动整理](#packages/ema-persona)分开。",
    "cli",
  ],
  "ema-cognition": [
    "内部能力",
    "按收件人分批处理来信，整理感知、附件与语音，判断观察时机。",
    "[收件箱](../../packages/ema-cognition/src/input-batcher.ts)接收 World 事实，[当前感知](../../packages/ema-cognition/src/context-perception.ts)核对现场，[注意力](../../packages/ema-cognition/src/attention.ts)判断是否到点。[对话读取](../../packages/ema-cognition/src/evidence.ts)区分来信和已确认的发言。媒体预览使用[独立工作线程](../../packages/ema-cognition/src/media-preview-worker.ts)。",
    "world:事件与来信",
  ],
  "ema-action": [
    "内部能力",
    "把角色选择的 post 和 act 对应到本轮目标和世界，检查投递条件和回执。",
    "[回合动作](#interfaces/TurnActions)只使用宿主提供的目标。[投递账本](../../packages/ema-action/src/delivery-store.ts)和[静默规则](../../packages/ema-action/src/quiet-policy.ts)不授予联系权限。[备忘](../../packages/ema-action/src/notebook.ts)、[表情收藏](../../packages/ema-action/src/sticker-store.ts)和[公开图录](../../packages/ema-action/src/public-reactions.ts)是独立按需工具。",
    "actor:任务与回复",
  ],
  "ema-action-motion": [
    "内部能力",
    "计算 3D 姿态、接触动作和表情时机。",
    "[动作与表情](../../packages/ema-action-motion/src/index.ts)供渲染端控制画面，不能据此判定角色已发言或世界已完成动作。",
    "perception",
  ],
  "use-ema": [
    "接入",
    "把 EMA 应用接入 Penguin，提供管理接口、角色工具、技能和命令。",
    "[插件](../../plugins/use-ema/src/index.ts)核对安装信息，启动[应用](#packages/ema)。[HTTP](../../plugins/use-ema/src/routes.ts) 核对访问身份，进程内 [SDK](../../plugins/use-ema/src/module.ts) 共用[操作表](#http:studio-与工坊)中的非专用项。",
    "boot",
  ],
  "ema-studio": [
    "入口",
    "登记 EMA 伴侣工坊和应用入口，提供私聊、审批和管理界面。",
    "[Studio](../../plugins/ema-studio/src/index.ts) 登记 `ema` 工作台，[挂载界面](../../plugins/ema-studio/studio/view.ts)后向 [EMA 服务](#packages/use-ema)发起操作。关闭界面不停止角色。",
    "boot",
  ],
  "ema-world-room": [
    "入口",
    "提供 Room 工作台、场景显示与来访程序，核对本机配对信息。",
    "来访插件通过 `UseEmaPlugin.rooms` 取得启动函数。配对时它把启动方案交给宿主，等待独立安装的[来访程序](migration.md#升级配对房间)就绪。[HD0 住处](world.md#hd0-与-room)的物理状态由[世界插件](#packages/ema-world-room-hd0)持有。",
    "boot",
  ],
  "ema-world-room-hd0": [
    "世界",
    "运行 HD0 住处，推进阅读和动作，向配对的 Room 提供现场。",
    "可选的[住处插件](world.md#hd0-与-room)。宿主接入 `hd0` 时，World 子进程创建 HD0World。插件不含场景素材；[Room](#packages/ema-world-room) 通过 `./acquire` 在本机读取用户从作者处取得的原件。",
    "world",
  ],
  "ema-world-qqbot": [
    "世界",
    "接收 QQ 私聊和群消息，按频道发送或撤回消息。",
    "适配器把来信交给宿主。宿主接管回复后，适配器不会再替它发一次。QQ 在原频道返回有效消息编号，才确认该条已发出。请求交出后若回执丢失，发送结果不明。",
    "world",
  ],
  "ema-world-bilibili": [
    "世界",
    "读取 B 站频道和视频，按请求分析画面、声音或提交平台操作。",
    "适配器把视频资料和视听结果分开返回。标题和简介来自详情页；画面或声音的观察结果另有取样方式、缓存和用量信息。",
    "world",
  ],
  "ema-world-web": [
    "世界",
    "接收 Web 聊天室的消息、触碰和设备数据，提供历史查询与事件订阅。",
    "Web 聊天室按会话把事件写入 SQLite，向订阅者推送发布的消息和表情。入站接口返回事件编号，确认聊天室已接收。默认宿主不把这些事件派给角色。",
    "world",
  ],
  "ema-world-real": [
    "世界",
    "按授权向其他世界提供当地时间、天气和室外温湿度。",
    "现实世界工作台可查城市，在 Penguin 插件设置保存来源，在 EMA 工坊逐项审批。适配器只返回申请方获准读取的字段。",
    "world",
  ],
  "ema-world-vrc": [
    "世界",
    "经本人确认后在本机打开 VRChat 桌面窗口，可选接入只读的 World 状态。",
    "本机桌面入口不要求设置角色。在 Penguin 中指定 `agentId` 才挂载 `vrc`。[查询连接状态](#http:vrchat)不能启动客户端、登录或选择目的地。",
    "world",
  ],
  "ema-places-telegram": [
    "命令行",
    "从获准的 Telegram 私聊接收书架推荐。",
    "可选的[本地终端命令](#cli)。它不向 Penguin 注册 World，不收取历史对话，也不向 Telegram 发送回复。内建的 `ema places list` 不需要此插件。",
    "world:公共书架",
  ],
  "ema-persona-aoi-rei": [
    "角色卡",
    "向工坊提供苍星怜的角色卡和素材。",
    "插件登记角色标识 aoi_rei 和显示名，服务通过绑定函数取得包内只读素材目录。导入后的角色存档由项目管理。",
    "actor",
  ],
  "ema-persona-sakana": [
    "角色卡",
    "向工坊提供大肥鱼（Sakana）的角色卡和素材。",
    "插件登记角色标识 sakana-kawaii 和显示名，服务通过绑定函数取得包内只读素材目录。导入后的角色存档由项目管理。",
    "actor",
  ],
};

// A description may also name source-checked operations on that contract, not additional interfaces.
const contracts = [
  ["packages/ema-core/src/config.ts", "storage:根目录与归属", {
    ConfigSource: ["标记配置快照的来源文件。相对路径以它所在的目录为准，绝对路径和 :memory: 原样保留。", "resolveConfigRelativePath"],
    RouteKey: "配置指定的世界、频道和范围。投递前须核对三者，不因路由匹配而获得授权。",
  }],
  ["packages/ema-core/src/cli.ts", "cli", {
    EmaCliModule: "终端扩展的默认命令和可选显示格式器，不是 Penguin 服务端命令。",
  }],
  ["packages/ema-penguin/src/project.ts", "storage:根目录与归属", {
    EmaGlobalConfig: ["把各模块解析的设置汇合为一份项目快照。初始化可以创建缺失的默认配置，直接读取要求文件已存在。", "ensureEmaGlobalConfig", "loadEmaGlobalConfig", "loadEmaGlobalConfigFromText"],
  }],
  [app + "main.ts", "boot:penguin-装配顺序", {
    EmaEnvironment: ["启动应用需要的项目环境。接入方提供数据根目录，可传入角色卡、记忆实现和世界安装函数。", "startEma"],
    Ema: ["应用启动成功后返回的实例。接入方用它挂载服务，结束时调用 stop 释放这一份应用的资源。", "startEma"],
  }],
  [host + "index.ts", "boot", {
    PenguinConfig: "Penguin 向插件提供数据根目录、监听地址和实际端口。宿主据此为角色配置本机 MCP 入口。",
    PenguinPluginConfig: "各插件按自己的标识读取 [Penguin 服务端设置](#slots/PluginConfigProvider.groups)。工坊不代管连接参数和密钥。",
    PenguinRunningTools: "按模型会话查询运行中的工具和任务事件。宿主只向 Actor 提供当前调用的编号、工具名和对应主任务的实参。",
    PenguinAppData: "按项目和应用标识查询数据、缓存和状态目录。",
    PenguinSetupUsage: "按项目、会话和时间范围查询每日费用。",
  }],
  ["plugins/ema-world-room/src/index.ts", "boot", {
    ProjectAccess: "从工坊进入房间时，向 Penguin 核对当前用户是否能访问这个项目。",
    ProjectMachines: "按项目查询机器及连接。房间用所选机器的当前别名核对本机已有的远端配对。",
    RoomConnection: "表示 Penguin 已连接这台机器。房间只检查连接是否存在，实况与互动仍走原配对。",
  }],
  [host + "persona-contract.ts", "boot", {
    EmaPersonaRegistry: "列出已收集的角色卡，或按角色标识查找一张卡。",
    EmaPersonaRegistrySlots: "规定角色卡插件向宿主提交哪些信息和素材读取函数。",
    EmaPersonaCardContribution: "Penguin 接收的角色卡声明，包含[卡片标识和简介](../../packages/ema-persona/src/card.ts#L6)。",
    EmaPersonaCardBundle: "角色卡插件返回的只读素材目录及来源包名。",
  }],
  [host + "world-contract.ts", "world", {
    EmaWorldPluginRegistry: "列出世界插件的声明，或按世界标识查询一项声明。",
    EmaWorldPluginRegistrySlots: "分别接收世界适配器的模块来源和房间插件的启动回调。",
    EmaWorldContribution: "Penguin 接收的[世界声明](../../packages/ema-world/src/world-ipc.ts#L16)包含标识、能力和跨世界操作，不含连接参数。",
    WorldSource: "返回已安装的模块地址，返回 `undefined` 则不挂载。适配器启动参数由 `options` 交给自己的工厂；联系人、媒体与[住处](world.md#hd0-与-room)的本机能力不经 IPC 发送。",
    EmaWorldFactoryDeps: "插件创建适配器时取得的[配置、存储和可选回调](../../packages/ema/src/installed.ts#L37)。只有接入的住处取得 `publishScene`，向应用推送现场变化。",
    WorldContact: "插件按频道核对[已配对的联系人与设备](../../packages/ema-actor/src/host.ts#L35)。回复窗口未知不等于获准；屏幕记录也只在获得授权后提供。",
  }],
  [world + "world-ipc.ts", "world", {
    EmaWorldCompanionDispatchRequest: "适配器交给应用的来信，包含来源频道、说话人、内容和可选的接收角色。",
    EmaWorldCompanionDispatchResult: "收件箱核对接收角色和回复方。接管回复不表示来信已入队，也不表示回复已发出或送达。",
    EmaWorldMediaEnrichRequest: "按世界、频道和原消息编号为待组批的来信补附件。未补入时不另发来信。",
  }],
  [world + "interfaces.ts", "world", {
    WorldCaller: "一次 World 操作由谁发起。携带调用方标识、显示名、会话和 Agent 编号，不授予权限。",
    EmaWorld: "世界适配器的启动、交互与资源释放接口。",
    EmaCtx: "适配器启动时取得的路由器和可选服务。托管模式下输入队列留在宿主。",
    EmaInput: "一次输入的来源、说话人、时间和消息编号。收到输入不表示角色已处理或已将它入档。",
    EmaRouter: "按路径前缀登记处理器，读取资源或列出已登记的路由。",
    Disposable: "调用 dispose 结束订阅或释放相应资源。",
  }],
  [world + "interfaces.ts", "world:事件与来信", {
    EmaInputBatcher: ["World 约定怎样提交输入、订阅就绪批次。宿主接入收件箱，独立适配器不自带队列。", "SimpleEmaInputBatcher.push", "SimpleEmaInputBatcher.onBatch"],
  }, cognition + "input-batcher.ts"],
  [cognition + "senses/types.ts", "world", {
    EmaTtsSynthesizer: "查询语音服务状态，或把文字合成为语音。",
  }],
  [world + "world-access.ts", "world", {
    WorldAccessPort: "世界通过此端口提供操作、申请访问或使用已获准的操作。",
  }],
  [world + "reading/discovery.ts", "world:公共书架", {
    DiscoveryCard: ["缓存里的一份公开摘录，附来源、地址、标题、抓取时间以及可选的作者和分类。`DiscoveryShelf.read` 提供条目和建议，也能单独查明是否有可读摘录。角色查询目录只取得标题等信息和[摘录标识](../../packages/ema-world/src/reading/discovery.ts#L210)。", "DiscoveryShelf.read", "readDiscoveryShelf"],
  }],
  ["plugins/ema-world-bilibili/src/media-sense.ts", "world", {
    BilibiliMediaSenseResult: "B 站视听请求的结果，含处理方式、成功状态和可用的观察内容。",
  }],
  ["packages/ema-penguin/src/world-hub.ts", "boot", {
    SharedWorldHubOptions: ["宿主通过 `extraWorlds` 登记世界。`mountAccess: false` 只传路由器，不在启动时分配跨世界访问端口或动作表。[配对房间的端口](resources.md#生命周期表)由宿主按需挂载。", "createWorldHubInstance"],
  }],
  [world + "world-hub.ts", "boot", {
    SharedWorldHub: ["World 子进程集中管理适配器、访问权限、动作和路由的对象。", "createWorldHub"],
  }],
  [world + "world-ipc.ts", "boot", {
    InstalledWorld: "World 启动后报告支持的动作、绑定和附件等能力。挂载不表示平台在线，也不授予角色操作权。",
    WorldCalls: "宿主调用同一个 World 子进程，装配世界、转交请求并操作现场。[内部请求](../../packages/ema/src/world/world-main.ts#L146)由宿主标明来源，不按 URL 推断权限。来信世界的 [act](world.md#世界与适配器) 走进程间调用，不是公开 HTTP 路由。",
    HostCalls: "World 子进程回调宿主，报告现场变化、递交来信或核对回复条件。",
  }],
  [cognition + "attention.ts", "attention", {
    AttentionState: ["结合活动、前台占用、常规观察时间和物件变化，确定下次检查时刻。`slots` 记短判断的接单时间（秒），不决定访客的许可。返回 `at: Infinity` 表示暂时没有可开始的时刻。", "attentionDue"],
  }],
  [cognition + "world-attention.ts", "attention", {
    VisibleChange: ["World 确认的物件属性变化。只汇总[同一段近旁共享中见证的变化](perception.md#现场与见证)，同一动作造成的各项变化用同一编号传入。", "Perception.add"],
    AttentionEvidence: "同一角色在同一世界里与物件有关的线索。牵挂和经历沿用来源的有效期。交到访客手里的那份茶点，按[实际交付和第一次取用](attention.md#常规观察与短判断)核对。",
    AttentionSample: ["一次判断所见的目标、独立变化次数、候选线索及已用的线索标识。", "Perception.sample"],
    AttentionOpportunity: ["变化与某条线索有关、普通变化成组，或不足以单独引发判断。常规观察先到或同时到，就不另开一轮短判断。", "evaluateWorldAttention"],
  }],
  [actor + "host.ts", "boot:挂载与运行状态", {
    LocalWorld: "留在父进程的配置、联系人和媒体能力。它们不代表平台已在线。",
    ActorStatus: ["宿主对外报告的托管状态、当前活动和下次检查时间。角色在线不代表有可来访的住处；`canVisit` 表示是否提供了来访端口。", "ActorHost.status"],
    ActorPort: ["宿主启动角色后取得的端口。角色可以接收来信与世界通知，房间的订阅与互动能力是可选的。", "startActor"],
  }],
  [actor + "clock.ts", "attention", {
    Residence: ["住处接入观察时钟，可提供现场恢复、来访端口和私聊操作。", "ObservationClock.open"],
  }],
  [actor + "observation.ts", "attention", {
    Observer: ["把按时取得的感知交给注意力，复查是否进入观察。来信可以打断观察；接单才消费这一批变化和通知。", "Observer.next", "Observer.observe"],
    WorldObservation: ["本轮事实、当面说话和主动联系的目标，以及可操作的住处。没有住处时仍能观察时间和世界通知。", "observeWorld"],
  }],
  [world + "scene.ts", "boot:打开与关闭房间", {
    OpenScene: "打开住处，返回初始状态以及请求操作、关闭现场的入口。",
    RoomPort: "住处的来访接口。watch 订阅只读实况，open 建立互动连接。订阅不等于加入现场。",
    RoomPeer: "一次来访的对端。住处通过它向原页发送现场消息或关闭连接。",
    RoomSession: "住处接收原页事件的连接。它不是角色的前台会话。HD0 在[住户端](../../plugins/ema-world-room-hd0/src/room-visit.ts)处理事件。",
  }],
  [world + "world-state.ts", "world", {
    WorldState: "某一时刻的位置、活动、物件和上一次操作结果。快照用来描述现场，不授予行动权。",
  }],
  [actor + "mcp.ts", "actor:任务与回复", {
    ActorMcp: ["为正在运行的角色会话登记本轮动作。核对同一任务的调用编号、工具名和完整参数，执行前复核授权。", "ActorMcp.routes", "ActorMcp.open", "ActorMcp.call"],
    ActorTool: "角色能使用的三种工具：发言、行动和回忆。可选对象与操作以本轮授权为准。",
  }],
  [action + "index.ts", "actor:任务与回复", {
    ActionInputs: ["发言用 `to`，行动用 `here`，回忆用 `from`。引用只在本轮有效，按实际授予的能力生成。", "TurnActions.resolve"],
    PostInput: "向本轮可达的对象发言。正文按段提交，工坊和 Room 私聊合成一句台词，QQ 回复逐条发送。",
    ActInput: "本轮的 `here` 可查询世界；`world` 指定其中一个，`action` 和按需提供的 `args` 说明要做什么。知道操作时可以直接调用。",
    TurnActions: ["为获准的对象、世界和回忆来源分配引用。解析只选出操作；Actor 核实调用，发往外部前再检查私话，结果由目标或世界返回。", "TurnActions.resolve"],
    PostTarget: "一个发言目标及其处理函数。回复、当面说话和主动联系分别授予，不能用一个目标代替另一个。",
    Worlds: ["按名称列出本轮实际开放的世界。执行前若该世界已经更换，原操作失效。", "worldNames", "TurnActions.resolve"],
  }],
  [action + "receipts.ts", "actor:提交与回执", {
    WorldPost: ["原世界确认的一条发言，带消息编号。逐条发送时只记已确认的部分，结果不明不自动重发。", "sendWorldMessages", "postReceipt", "acknowledgedMessageIds"],
  }],
  [world + "world-client.ts", "world", {
    WorldClient: ["工坊和老师 Ema 使用同一份挂载清单。适配器、访问授权和执行结果都由 World 持有。", "WorldProcess.inspect", "WorldProcess.bind", "WorldProcess.enrich"],
  }],
  [actor + "world.ts", "actor:任务与回复", {
    WorldIncoming: ["来自同一世界、同一频道的一批来信，或不带新来信的延迟提醒。只有授予回复权才提供回复目标。", "receiveWorld"],
  }],
  [actor + "actions.ts", "actor:提交与回执", {
    InboundClaim: ["同一批来信的行动和回复共用交接记录。查询动作不算执行；只有世界确认的发言才写成回复。", "InboundClaim.action", "InboundClaim.post", "recordWorldPost", "InboundClaim.remaining"],
  }],
  [actor + "session.ts", "actor:任务与回复", {
    ActorTurn: ["每轮把这位伙伴的会话记录和当时可用的现场、记忆、模型与权限交给同一个入口。私聊、世界来信和自主观察分别说明她收到了什么。", "runActorSession"],
  }],
  [memory + "turn.ts", "memory:替换角色记忆", {
    OpenTurn: ["本轮可传给角色的记忆。按剩余篇幅给出材料，可以提供查询、检索准备和缩减内容的能力。", "openArchive"],
    TurnMemory: "按实际接通的模型会话选取上文；可以接收接单、提交或失败的通知。当前活动单独来自感知。",
  }],
  [transcript + "reader.ts", "actor:游标与传输", {
    ActorSession: ["同一代角色会话保留逻辑 ID 和整理起点。换模型句柄不换身份；进度按实际送入和本轮写入的位置推进。", "ActorReader.head", "ActorReader.read"],
  }],
  [transcript + "store.ts", "actor:提交与回执", {
    ActorWrite: ["会话库分清普通写入、成功提交、无须写入与冲突。取下借用的句柄不算成功提交。", "ActorStore.update"],
  }],
  [actor + "memory.ts", "memory:替换角色记忆", {
    Memory: ["ActorHost 按角色创建并复用的记忆实现。用 id 标识实现，open 提供本轮内容。可配自主观察时的回顾与卸载时的清理。", "defaultMemory", "localMemory", "noMemory"],
    MemoryInput: ["自定义记忆本轮可用的角色、项目、实例、[感知事件](../../packages/ema-cognition/src/context-perception.ts#L5)、时刻、听众与篇幅。会话信息只含重置标识，不含记录正文。", "external"],
    MemoryTurn: ["返回本轮的上下文，可提供主动查回和提交回调。提交只通知本轮同一世界和频道新存的非空文字。", "external"],
  }],
  [transcript + "reader.ts", "memory:近期对话的选取", {
    ActorMessage: ["角色日志中的一条来信或发言。回想外部来信时，[`worldSpeaker`](../../packages/ema-cognition/src/speaker.ts) 生成的署名与原话分开，不证明跨世界身份。私聊可提交空回复表示沉默；平台确认的主动发言可以单独入档。", "actorEvidence", "committedActorTurns"],
  }, cognition + "evidence.ts"],
  [cognition + "evidence.ts", "memory:近期对话的选取", {
    ActorAudience: "本轮面向的世界、频道和可选范围。它标明听众，不授予角色档案的读取权。",
    DialogueItem: ["前台取用的一条外部消息或一对私聊记录。留空的一侧不补写，换现场也保留来源。", "actorHistory", "actorDialogue"],
  }, memory + "cognition/dialogue.ts"],
  [memory + "cognition/recall.ts", "memory:近期对话的选取", {
    ActorScene: ["从回忆索引选出的场景或时期摘要及关键事实，不含完整原文。", "sceneWindow", "recallMemory"],
  }],
  [memory + "cognition/memory-association.ts", "memory:微做梦", {
    MemoryReader: ["根据来信、已提交的交谈或注意力选中的变化，从目录中选出原文位置。不调用工具。", "memoryCue", "prepareMicroDream", "microDream"],
    MicroDream: ["本地检索和模型选取按当前快照取回的原话、位置和基准时刻。优先保留本轮所选，后台联想可作补充，按入档顺序呈现。", "microDream", "localRecollection", "recollect", "fitRecollection"],
  }],
  [memory + "cognition/projection.ts", "actor:换了现场如何接续", {
    ActorFrame: ["默认记忆与本地检索共用的对话、场景和生活经历。前台按本轮预算选取材料。", "actorFrame", "actorProjection"],
  }],
  [actor + "clock.ts", "actor:换了现场如何接续", {
    ActorBinding: ["Actor 核对角色、项目和安装授权后取得的本地绑定。来信不能指定它或绕过撤权。", "actorBinding", "currentBinding"],
  }, actor + "binding.ts"],
  [cognition + "evidence.ts", "memory:后台整理与回忆索引", {
    LiveConversationTurn: ["按频道和批次从已提交的外部交谈中读出一轮，分别保留来信、确认的发言和可选的私有表达。同源判断在本地完成，不带出发送者 ID。", "committedActorTurns"],
  }],
  [memory + "records.ts", "memory:后台整理与回忆索引", {
    MemoryItem: ["场景档案中的一轮记录。在线整理和训练共用这个结构，判断私有表达是否可信还要看来源。", "liveItem", "observedOS"],
  }, memory + "episodes.ts"],
  [memory + "records.ts", "memory:后台整理与回忆索引", {
    SceneMemoryIndexItem: ["后台把一段交谈整理成场景，保存摘要、关键事实和可选的原文位置。", "EmaMicroDreamEngine.runMicroDreamD0"],
    EpochMemoryIndexItem: ["压缩索引时把多个场景归入一个时期，保存时期摘要和来源场景编号。", "EmaMicroDreamEngine.runCompressionDreamD1"],
  }, persona + "dreaming/micro-dream.ts"],
  [persona + "state.ts", "memory:后台整理与回忆索引", {
    CompanionCognitiveState: "角色的人格、场景与时期索引、各会话的整理进度。这里的进度不是前台处理来信的游标。",
  }],
  [persona + "dreaming/micro-dream-coordinator.ts", "memory:回忆的验证", {
    MicroDreamCoordinatorStatus: ["既有索引、冷档和本次运行的整理与压缩状态。Teacher 的记忆查询只返回部分统计和最近结果，不返回对话原文。", "EmaMicroDreamCoordinator.getStatus"],
  }],
  [memory + "archive/verbatim.ts", "storage:角色正本与整理", {
    ColdArchiveEntry: ["角色冷档中的一个场景，含归档编号、场景编号、标题、背景、归档时间与逐轮原文 `items`。摘要索引另存，场景编号只在本人的档案内定位，不授予读取权。", "readColdArchiveSceneVerbatim", "readArchiveSnapshot", "archiveState"],
  }, memory + "archive/store.ts"],
  [transcript + "reader.ts", "storage:角色正本与整理", {
    ActorStoreMeta: ["会话头，含角色标识、重置标识和可选的会话进度。只取会话头时不返回消息列表。", "ActorReader.head", "ActorReader.read"],
  }],
  [transcript + "reader.ts", "storage:角色正本与整理", {
    ActorStoreMessage: ["带消息编号的入档记录。宿主按编号查找相邻的私聊来信和回复，不能只凭回执还原原话。", "ActorStore.turn"],
    ActorStoreChat: ["本地会话库中的角色信息与[消息快照](../../packages/ema-transcript/src/reader.ts)。宿主同时提交带编号的私聊消息和完成回执，后台场景索引另存。", "ActorStore", "ActorStore.append", "ActorStore.update"],
  }, transcript + "store.ts"],
  [actor + "chat.ts", "actor:提交与回执", {
    PersonaChatSession: ["应用内部的消息快照，含重置标识与可选的会话进度。[工坊聊天接口](../../plugins/use-ema/src/routes/chat.ts)只返回显示字段和消息，不含模型句柄或进度。", "getPersonaChatState", "chatStore"],
    PersonaChatMessage: ["带编号的消息。delivery 是旧气泡的回放语气，worldReceipt 是世界返回的动作回执，不是台词。设备发言按[平台确认](../../packages/ema-actor/src/actions.ts)记入同一份会话。", "prepareWorldDelivery"],
  }],
  [actor + "inbox.ts", "resources", {
    Inbox: ["角色收件箱。按角色分批处理来信和延迟提醒，并核对已交出的动作与回复。", "openInbox"],
  }],
];

const code = (s) => "`" + s + "`";
const link = (label, id) => `[${label}](#${id})`;
const fileLink = (label, file) => `[${label}](../../${file})`;
const lineOf = (node) => node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
const at = (label, file, node) => fileLink(label, file + "#L" + lineOf(node));
function table(names, rows) {
  const row = (cols) => "| " + cols.join(" | ") + " |";
  return [row(names), row(names.map(() => "---")), ...rows.map(row)].join("\n");
}
const page = (title, ...content) => ["# " + title, ...content].filter(Boolean).join("\n\n");
const pkg = (dir) => link(dir, "packages/" + dir);
const mod = (name) => link(name, "modules/" + name);
const iface = (name) => link(name, "interfaces/" + name);
const slot = (name) => link(name, "slots/" + name);
const list = (items) => items.join(" · ") || "—";
const short = (qualified) => qualified.split("#").at(-1);
const itemName = (c) =>
  c.prefix || c.key || c.worldId || c.personaId || c.name || c.titleZh || c.deps?.map(d => d.package).join(", ") || c.id;
const use = (m) =>
  Object.entries(m.requires).map(
    ([k, v]) => at(code(k), m.file, m.fields.get(k)) + " → " + iface(short(v.iface)),
  );
const provide = (m) =>
  Object.entries(m.provides).map(
    ([k, v]) => at(code(k), m.file, m.fields.get(k)) + " → " + iface(short(v)),
  );
const slotInfo = {
  "UseEmaPlugin.personas": "角色卡插件向 EMA 服务提供名称、标识和读取素材目录的函数。工坊从服务端列出可导入的角色卡。",
  "UseEmaPlugin.worlds": "插件声明世界标识和能力，提供已安装模块的地址。World 子进程调用 createWorld 创建适配器，宿主保留可选的本机能力。",
  "UseEmaPlugin.rooms": "房间插件登记一个接收启动函数的回调。住处声明的来访端可以请求打开本机配对；其他来访端只支持远端配对。",
  "PluginLibraryModule.cards": "插件提供名称、简介和分类，Penguin 据此在插件库展示卡片。",
  "PluginLibraryModule.deps": "声明插件运行所需的其他插件。[工坊](#packages/ema-studio)需要 [EMA 服务](#packages/use-ema)，服务本身不需要工坊。声明不代替在目标 Agent 上[启用技能和工作台](migration.md#升级工坊)。",
  "PluginLibraryModule.skills": "插件提供技能名称和说明文件目录，供宿主加载。执行命令时仍需核对调用者的权限。",
  "PluginLibraryModule.workbenches": "插件登记工作台名称和入口目录，Penguin 据此打开对应界面。",
  "PluginConfigProvider.groups": "Penguin 据插件声明显示「设置 → 插件」。[各插件](migration.md#升级工坊)读取自己的服务端设置，连接、默认伙伴和访问权限分开管理。",
  "HttpModule.routes": "插件声明请求路径的公共前缀和认证要求。Penguin 按前缀把请求交给绑定的处理器。",
  "PluginCliCommandsProvider.commands":
    "插件向 Penguin 注册管理员命令 penguin ema setup。独立的 [ema 命令](#packages/ema)由终端分派。",
};

function connect({ root, ast, read }, entries, types) {
  // Resolve workspace exports and the adapter’s private source imports, not dist.
  const adapter = "plugins/use-ema/";
  const { paths: aliases } = JSON.parse(read(adapter + "tsconfig.json")).compilerOptions;
  const paths = Object.fromEntries(entries.map(({ name, file }) => [name, [path.resolve(root, file)]]));
  for (const [name, targets] of Object.entries(aliases))
    paths[name] = targets.map((target) => path.resolve(root, adapter, target));
  const options = {
    noLib: true, allowJs: true, types: [], moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths,
  };
  const relative = (file) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");
  const local = (file) => /^(?:(?:packages|plugins)\/[\w-]+\/src|plugins\/ema-world-room-hd0\/resident)\/.+\.(?:m?ts|mjs)$/.test(relative(file));
  const files = new Set([...entries, ...types].map((item) => item.file));
  const checker = ts.createProgram([...files], options, {
    ...ts.createCompilerHost(options),
    getCurrentDirectory: () => root,
    readFile: () => undefined,
    fileExists: (file) => local(file) && fs.existsSync(path.resolve(root, file)),
    getSourceFile: (file) => local(file) ? ast(relative(file)) : undefined,
  }).getTypeChecker();
  const known = new Map(types.flatMap((t) => t.nodes.map((node) => [node, t])));
  const contract = (sym) => {
    if (sym?.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    return known.get(sym?.declarations?.[0]);
  };
  for (const entry of entries) {
    const module = checker.getSymbolAtLocation(ast(entry.file));
    for (const s of checker.getExportsOfModule(module)) {
      const t = contract(s);
      if (t && t.name === s.name) t.entries.push(entry);
    }
  }
  for (const t of types) {
    function visit(node) {
      const ref = ts.isTypeReferenceNode(node) ? node.typeName
        : ts.isExpressionWithTypeArguments(node) ? node.expression
        : ts.isImportTypeNode(node) ? node.qualifier : undefined;
      const target = ref && contract(checker.getSymbolAtLocation(ref));
      if (target && target !== t) {
        t.uses.add(target.name);
        target.usedBy.add(t.name);
      }
      ts.forEachChild(node, visit);
    }
    visit(t.node);
  }
}

export function catalog(ctx) {
  const { root, read, declaration, add, guidesBySymbol } = ctx;
  const modules = [],
    slots = new Map(),
    pluginIfaces = new Map();
  const inventory = new Map();
  for (const folder of ["packages", "plugins"]) {
    for (const dir of fs.readdirSync(path.join(root, folder))) {
      const base = folder + "/" + dir + "/";
      if (!fs.existsSync(path.join(root, base, "package.json"))) continue;
      if (inventory.has(dir)) throw Error("Duplicate reference package: " + dir);
      inventory.set(dir, base);
    }
  }
  const dirs = Object.keys(packages);
  if (inventory.size !== dirs.length || dirs.some((dir) => !inventory.has(dir)))
    throw Error("Update reference package boundaries: " + [...inventory.values()].join(", "));
  // Each package owns its exported paths. Copied .mjs files retain their suffix.
  function sourceOf(dir, entry) {
    const local = entry.replace(/^\.\/dist\//, "").replace(/\.js$/, ".ts");
    return inventory.get(dir) + "src/" + local;
  }
  const all = dirs.map((dir) => {
    const base = inventory.get(dir),
      file = base + "src/index.ts";
    const meta = JSON.parse(read(base + "package.json"));
    const pluginDeps = new Set();
    if (meta.files?.includes("ifaces.json")) {
      const manifest = JSON.parse(read(base + "ifaces.json"));
      for (const dep of manifest.deps ?? []) pluginDeps.add(dep.package);
      for (const entry of Object.values(manifest.ifaces)) {
        if (!pluginIfaces.has(entry.name)) pluginIfaces.set(entry.name, { ...entry, owners: [] });
        pluginIfaces.get(entry.name).owners.push(dir);
      }
      for (const name of manifest.plugin.modules) {
        const m = manifest.modules[name];
        const cls = declaration(file, name);
        const bindings = new Map(),
          fields = new Map();
        for (const member of cls.members) {
          for (const dec of ts.getDecorators(member) ?? []) {
            const call = dec.expression;
            const kind = call.expression?.text;
            if (kind === "Bind") bindings.set(call.arguments[0].text, member);
            if (kind === "Use" || kind === "Provide") {
              const key = member.name.text;
              const value = kind === "Use" ? m.requires[key]?.iface : m.provides[key];
              if (!value || short(value) !== member.type.getText())
                throw Error("Refresh ifaces.json for " + name + "." + key);
              fields.set(key, member);
            }
          }
        }
        if (fields.size !== Object.keys(m.requires).length + Object.keys(m.provides).length)
          throw Error("Missing @Use or @Provide in " + name);
        const entries = [];
        const ids = new Set(
          Object.values(m.contributes)
            .flat()
            .map((c) => c.id),
        );
        for (const id of bindings.keys())
          if (!ids.has(id)) throw Error("Refresh ifaces.json for @Bind " + id);
        for (const [key, cs] of Object.entries(m.contributes)) {
          if (!slotInfo[key]) throw Error("Document new slot: " + key);
          if (!slots.has(key)) slots.set(key, []);
          for (const c of cs) {
            const binding = bindings.get(c.id);
            const bind = binding ? at("@Bind · " + binding.name.text, file, binding) : "声明数据";
            if (!binding && (key.startsWith("UseEmaPlugin.") || c.prefix || c.key))
              throw Error("Missing @Bind: " + c.id);
            slots.get(key).push({ dir, name, c, bind });
            entries.push([slot(key), code(c.id), bind]);
          }
        }
        modules.push({
          ...m,
          dir,
          file,
          entries,
          fields,
          setup: cls.members.some((f) => f.name?.text === "setup"),
        });
      }
    }
    const [role, summary, boundary, guide] = packages[dir];
    const entries = Object.entries(meta.exports).map(([key, value]) => {
      const entry = typeof value === "string" ? value : (value.default ?? value.import);
      const file = sourceOf(dir, entry);
      return { key, entry, src: path.posix.relative(base, file), dir, file, name: meta.name + key.slice(1), private: meta.private };
    });
    return { dir, base, meta, role, summary, boundary, guide, entries, pluginDeps };
  });
  const types = contracts.flatMap(([file, guide, descriptions, implementation = file]) =>
    Object.entries(descriptions).map(([name, description]) => {
      const [purpose, ...operations] = Array.isArray(description) ? description : [description];
      const dir = file.split("/")[1], owners = pluginIfaces.get(name)?.owners ?? [dir];
      const files = owners.map((owner) => owner === dir ? file : inventory.get(owner) + "src/index.ts");
      const nodes = files.map((path) => declaration(path, name));
      const node = declaration(file, name);
      if (nodes.some((n) => n.getText() !== node.getText())) throw Error("Conflicting plugin declarations: " + name);
      return {
        file, name, purpose, operations, implementation, guide, dir, owners, node, nodes, files,
        entries: [], uses: new Set(), usedBy: new Set(),
      };
    }),
  );
  connect(ctx, all.flatMap((p) => p.entries), types);
  for (const name of pluginIfaces.keys()) {
    if (!types.some((t) => t.name === name)) throw Error("Document new plugin interface: " + name);
  }
  const registry = new Map();
  for (const m of modules) {
    for (const qualified of Object.values(m.provides)) {
      const name = short(qualified);
      for (const key of Object.keys(pluginIfaces.get(name).slots))
        registry.set(m.name + "." + key, name);
    }
  }
  const depends = (p) => {
    const deps = {
      ...p.meta.dependencies,
      ...p.meta.optionalDependencies,
      ...p.meta.devDependencies,
      ...p.meta.peerDependencies,
    };
    return all.filter((q) => Object.hasOwn(deps, q.meta.name) || p.pluginDeps.has(q.meta.name));
  };
  const received = (m) => [...registry.keys()].filter((key) => key.startsWith(m.name + "."));
  const graph = all.map((p) => ({
    dir: p.dir,
    role: p.role,
    deps: depends(p).map((q) => q.dir),
    receives: modules.filter((m) => m.dir === p.dir).flatMap(received),
    contributes: [...slots]
      .filter(([key, rows]) => registry.has(key) && rows.some((r) => r.dir === p.dir))
      .map(([key]) => key),
  }));
  const summary = (p) => [link(p.base.slice(0, -1), "packages/" + p.dir), p.role, p.summary];
  add(
    "packages",
    "索引",
    "包",
    page(
      "工作区包",
      "[ema](#packages/ema) 组装应用、World 子进程和独立终端。其余 `packages/` 是私有组件。`plugins/` 放 Penguin 插件和可选终端扩展。",
      "## 包与职责",
      table(["目录", "类别", "职责"], all.map(summary)),
      "## 如何读依赖",
      "依赖按包清单和插件的" + link("贡献槽", "slots") + "声明统计。只有 use-ema 直接编入应用入口。",
    ),
  );
  for (const p of all) {
    const { dir, meta, guide } = p;
    const owned = modules.filter((m) => m.dir === dir);
    const accepts = owned.flatMap(received);
    const offered = types.filter((t) => t.owners.includes(dir)).map((t) => iface(t.name));
    const file = p.base + "package.json";
    const manifest = fileLink("package.json", file);
    add(
      "packages/" + dir,
      "包",
      dir,
      page(
        meta.name,
        p.summary,
        "## 职责与边界",
        p.boundary + " " + link("查看运行路径", guide),
        "## 入口与导出",
        [manifest, owned.length && fileLink("ifaces.json", p.base + "ifaces.json")]
          .filter(Boolean)
          .join(" · "),
        p.entries.length && table(
          [meta.private ? "仓内导出路径" : "导出路径", "对应源码", "构建产物"],
          p.entries.map(({ key, src, entry, file }) => [code(key), fileLink(src, file), code(entry)]),
        ),
        dir === "ema" && "应用入口：" + fileLink(code("startEma"), app + "main.ts") + " · " + link("启动与退出", "boot") +
          "\n\n终端命令：" + fileLink("ema", sourceOf(dir, meta.bin.ema)) + " → " + code(meta.bin.ema) + " · " + link("命令表", "cli"),
        owned.length && "## 模块与贡献",
        owned.length &&
          table(
            ["模块", "贡献槽"],
            owned.map((m) => [mod(m.name), list(Object.keys(m.contributes).map(slot))]),
          ),
        accepts.length && "接收扩展：" + list(accepts.map(slot)),
        offered.length && "## 相关接口",
        offered.length && list(offered),
        "## 工作区关系",
        "依赖：" + list(depends(p).map((q) => pkg(q.dir))),
        "依赖本包的工作区包：" + list(all.filter((q) => depends(q).includes(p)).map((q) => pkg(q.dir))),
      ),
      { file, line: read(file).split("\n").findIndex((s) => /"name"\s*:/.test(s)) + 1 },
    );
  }

  add(
    "modules",
    "索引",
    "模块",
    page(
      "插件模块",
      "模块是 Penguin 按插件清单 `ifaces.json` 的 `plugin.modules` 加载的类。模块通过贡献槽向宿主登记扩展。打开模块名可查它使用、提供的接口和绑定的实现。",
      "## 模块装配",
      table(
        ["模块", "职责", "所属包", "贡献槽"],
        modules.map((m) => [mod(m.name), packages[m.dir][1], pkg(m.dir), list(Object.keys(m.contributes).map(slot))]),
      ),
    ),
  );
  for (const m of modules) {
    const accepted = received(m);
    add(
      "modules/" + m.name,
      "模块",
      m.name,
      page(
        m.name,
        code("@Module") +
          " · " +
          pkg(m.dir) +
          " · " +
          fileLink(code(m.name), m.file) +
          (m.setup ? " · " + fileLink(code(m.name + ".setup"), m.file) : ""),
        packages[m.dir][2],
        "## 注入与提供",
        "使用的接口（`@Use`）：" + list(use(m)),
        "提供的接口（`@Provide`）：" + list(provide(m)),
        accepted.length && "## 接收的扩展",
        accepted.length &&
          table(
            ["槽", "贡献模块"],
            accepted.map((key) => [
              slot(key),
              list((slots.get(key) ?? []).map((row) => mod(row.name))),
            ]),
          ),
        "## 贡献与绑定",
        table(["贡献槽", "ID", "绑定成员"], m.entries),
        "## 继续阅读",
        list([
          link("所属包", "packages/" + m.dir),
          link("运行路径", packages[m.dir][3]),
          link("全部模块", "modules"),
        ]),
      ),
      { file: m.file, line: lineOf(declaration(m.file, m.name)) },
    );
  }
  const provider = (t) =>
    modules
      .filter((m) => Object.values(m.provides).some((v) => short(v) === t.name))
      .map((m) => mod(m.name));
  const consumer = (t) =>
    modules
      .filter((m) => Object.values(m.requires).some((v) => short(v.iface) === t.name))
      .map((m) => mod(m.name));
  const inventoryRows = (items) =>
    table(
      ["接口或类型", "用途", "声明包", "导出路径"],
      items.map(({ name, purpose, dir, owners, entries }) => [
        iface(name), purpose, list(owners.map(pkg)),
        entries.length ? list(entries.map((e) => (e.private ? "仓内 " : "") + code(owners.length === 1 && e.dir === dir ? e.key : e.name))) : "未导出",
      ]),
    );
  add(
    "interfaces",
    "索引",
    "接口",
    page(
      "接口与数据契约",
      "打开名称可查声明和实现。导出路径中的 `.` 表示包根，`./` 开头的是子路径。标有「仓内」的入口属于私有包，不是可单独安装的 SDK。",
      "## 插件声明",
      "Penguin 按 `ifaces.json` 把提供者的实现交给声明依赖的插件模块。可从包里导入类型，不等于已取得相应服务。",
      inventoryRows(types.filter((t) => pluginIfaces.has(t.name))),
      "## 运行时契约",
      "宿主把 " + iface("EmaInput") + " 按频道交给 " + iface("WorldIncoming") + "。来信、私聊和 " + iface("WorldObservation") +
        " 各自提供输入。" + iface("ActorTurn") + " 包含伙伴的会话快照 " + iface("PersonaChatSession") + " 和本轮可用的资源。默认 " + iface("Memory") + " 把可见的记录组成 " + iface("ActorFrame") +
        "；后台另从符合条件的回合提取场景，更新 " + iface("CompanionCognitiveState") + " 中的索引。",
      inventoryRows(types.filter((t) => !pluginIfaces.has(t.name))),
    ),
  );
  for (const t of types) {
    const regs = [...registry].filter(([, v]) => v === t.name).map(([k]) => slot(k));
    const providers = provider(t),
      consumers = consumer(t);
    const wiring = providers.length || consumers.length;
    const signature = t.node.getText().replace(/\n\s*\n/g, "\n");
    add(
      "interfaces/" + t.name,
      "接口",
      t.name,
      page(
        t.name,
        t.purpose,
        list([...t.owners.flatMap((d, i) => [pkg(d), fileLink(code(t.name), t.files[i])]), link("相关运行路径", t.guide)]),
        t.entries.length
          ? "导入路径：" + list(t.entries.map((e) => (e.private ? "仓内 " : "") + fileLink(e.name, e.file)))
          : "工作区包没有导出这个名称。",
        t.operations.length && "相关实现：" + list(t.operations.map((name) => fileLink(code(name), t.implementation))),
        wiring && "## 依赖注入",
        wiring &&
          "提供者：" +
            (providers.join(" · ") || "Penguin 宿主") +
            "。使用方：" +
            (consumers.join(" · ") || "工作区模块未通过 `@Use` 直接引用") +
            "。",
        regs.length && "贡献槽：" + list(regs),
        "## 源码声明",
        "```ts\n" + signature + "\n```",
        "## 相关契约",
        t.uses.size && "声明中引用：" + list([...t.uses].map(iface)),
        t.usedBy.size && "本册中引用它的声明：" + list([...t.usedBy].map(iface)),
        link("接口索引", "interfaces"),
      ),
      { file: t.file, line: lineOf(t.node) },
    );
  }
  const rows = [...slots].sort(([a], [b]) => a.localeCompare(b, "en"));
  add(
    "slots",
    "索引",
    "贡献槽",
    page(
      "贡献槽",
      "贡献槽是模块接收扩展的入口。例如，多个世界插件都可把适配器登记到 `UseEmaPlugin.worlds`。贡献项数来自工作区声明，实际加载哪些插件取决于本机安装。",
      "## 扩展点",
      table(
        ["槽", "接收方", "贡献项数"],
        rows.map(([key, items]) => [
          slot(key),
          registry.has(key) ? iface(registry.get(key)) : "Penguin",
          items.length,
        ]),
      ),
    ),
  );
  for (const [key, items] of rows) {
    add(
      "slots/" + key,
      "贡献槽",
      key,
      page(
        key,
        slotInfo[key],
        "## 接收方",
        registry.has(key)
          ? list([
              mod(key.split(".")[0]),
              iface(registry.get(key)),
              iface(registry.get(key) + "Slots"),
            ])
          : "Penguin 宿主 · " + code(key.split(".")[0]),
        "## 贡献者",
        table(
          ["贡献模块", "名称或前缀", "实现"],
          items.map(({ name, c, bind }) => [mod(name), code(itemName(c)), bind]),
        ),
        "## 声明 ID",
        items.map(({ dir, c }) => "- " + pkg(dir) + " · " + code(c.id) +
          (c.properties ? "：" + list(Object.keys(c.properties).map(code)) : "")).join("\n"),
        key === "HttpModule.routes" && link("查看 HTTP 路由", "http"),
        key === "PluginCliCommandsProvider.commands" && link("查看命令行", "cli"),
      ),
    );
  }
  const tools = endpoints(ctx, slots, { code, link, fileLink, at, lineOf, table, page, mod, slot }, all);
  const symbols = [...guidesBySymbol.values(), ...tools].map((s) => ({ ...s, topics: new Map(s.topics) }));
  for (const { name: type, operations, implementation: file } of types) {
    for (const name of operations) {
      let symbol = symbols.find((s) => s.name === name && s.file.split("#")[0] === file);
      if (!symbol) {
        symbol = { name, file, topics: new Map() };
        symbols.push(symbol);
      }
      symbol.topics.set(type, "interfaces/" + type);
    }
  }
  const sections = new Map();
  for (const { name, file, topics } of symbols.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    const dir = file.split("/")[1];
    const section = file.startsWith("packages/")
      ? packages[dir][0] + " · " + dir
      : dir === "ema-studio"
        ? "EMA 工坊"
        : file.startsWith(host)
          ? "Penguin 宿主"
          : file.startsWith(resident)
            ? "HD0 住户"
            : "World 与房间";
    if (!sections.has(section)) sections.set(section, []);
    const reference = types.find((t) => t.name === name && t.files.includes(file));
    const links = [...topics].map(([title, id]) => link(title, id));
    if (reference) links.push(iface(name));
    sections
      .get(section)
      .push([
        fileLink(code(name), file),
        inventory.has(dir) ? pkg(dir) : code(file.split("/")[0]),
        list(links),
      ]);
  }
  add(
    "kernel",
    "索引",
    "运行时符号",
    page(
      "运行时符号",
      "这里列出手册与接口页引用的声明，以及角色工具的注册位置。打开符号可定位源码，打开相关主题可查看用法。其他包能否导入某个类型，见接口页列出的导出路径。" +
        " " + link("工作区包", "packages"),
      ...[...sections].map(
        ([name, items]) => "## " + name + "\n\n" + table(["源码符号", "所属包", "相关主题"], items),
      ),
    ),
  );
  return graph;
}
