# 迁移边界

切换宿主前，先核对角色实例、实际存档路径和授权，再停掉旧写入者。新版能读旧档，不代表旧版能识别新版写下的进度。

## 升级工坊

**EMA Studio 和 EMA 房间各有一个插件包。** Penguin 应用中心按机器、Agent 和工作台列出入口。管理员可能同时看到本机和远端的两组图标，远端图标下方标有机器名。每个入口对应一个工作台，不是一份角色存档。

| 入口 | 插件包与职责 | v0.2.0 工作台 | v0.2.1 源码对应的工作台 |
| --- | --- | --- | --- |
| EMA 伴侣工坊（Studio） | [`@penguinharness/use-ema`](../../packages/use-ema/src/index.ts#L245) 提供 `ema`，用于创建、管理和私聊 | `2026.12.28.7` | [Studio 2026.12.30.4](../../packages/use-ema/workbenches/ema/package.json#L6) |
| EMA 房间（Room） | [`@penguinharness/ema-world-room`](../../packages/ema-world-room/src/index.ts#L52) 提供 `room`，用于逛场景和访问伙伴住所 | `2026.12.20.22` | [Room 2026.12.30.3](../../packages/ema-world-room/workbenches/room/package.json#L6) |

**住处是独立世界插件。** `use-ema` [声明依赖](../../packages/use-ema/src/index.ts#L196) [`@penguinharness/ema-world-room-hd0`](../../packages/ema-world-room-hd0/README.md)，支持依赖解析的插件市场可随同安装。老宿主或手工侧载时，在伙伴原机确认住处已启用；若出现 [`hd0_missing`](../../packages/use-ema/src/services/actor-host.ts#L254)，重载后检查[实际挂载清单](boot.md#挂载与运行状态)是否列出 `hd0`。原存档和配对继续用，不必重新获取素材。

核对宿主的 `@prismshadow/penguin-core` 版本：[Studio](../../packages/use-ema/package.json#L63) 声明 `>=0.2.20`，[HD0](../../packages/ema-world-room-hd0/package.json#L50) 和 [Room](../../packages/ema-world-room/package.json#L66) 均声明 `>=0.2.21`。

从 0.1.2 升级前，先看[旧会话与回执](migration.md#旧会话与回执)，停止共用存档的旧进程。`use-ema` 与已安装的 World 适配器要一起更新。

**先装入插件库，再启用工作台。** 从 Penguin 插件市场选择对应版本，或按[安装说明](../../packages/use-ema/README.md)把 [GitHub Release 归档](../../scripts/release.mjs#L230)中对应插件的 `.tgz` 下载链接粘贴到「插件市场 → 导入插件 → 链接」。链接安装需要宿主联网并找到 npm，不能把 `.tgz` 当 ZIP 上传。

1. **插件库**保存供宿主加载的程序包。标准安装位置是 Penguin 数据根下的 `plugins/node_modules/@penguinharness/`，各包有自己的目录。
2. **Agent** 持有实际启用的工作台。在插件详情点[「安装到 Agent」](../../e2e/use-ema.e2e.test.ts#L130)或「更新」。默认项目、默认 Agent 的工作台在 `projects/default_project/agents/default_agent/agent_state/workbenches/` 下的 `ema/` 和 `room/`。

只更新插件库，Agent 可能仍用旧界面。按提示重启后，核对各工作台的 `penguin.version`。Studio 还带有[两项技能](../../packages/use-ema/ifaces.json#L406) `ema-world` 和 `ema-teacher`，给 Ema 发消息时会[核对技能和管理命令](../../packages/use-ema/studio/teacher-session.ts#L75)。

**角色、对话和世界进度留在伙伴所在机器的 [EMA 数据目录](storage.md#根目录与归属)。** 本机打开[配对住所](boot.md#打开与关闭房间)时沿用设备的房间与外观配置。配有 Snow 时，Snow 是来访的「我」。

**[跨机私聊](boot.md#工坊里的对话)不必迁移角色。** 原机已有名单和私聊服务时，在默认项目里为 `use-ema` 明确指定原机，或更新本机 Room 以读取已有配对。更新本机 Studio 并在 Penguin 中连接原机。Penguin 需提供[项目机器目录](../../packages/use-ema/studio/remote-personas.ts#L64)、授权代理、应用导航和本版插件装配所需的 [`listToolCalls`](../../packages/use-ema/src/index.ts#L67) 等接口。[去伙伴家](boot.md#打开与关闭房间)还需要双方匹配的来访程序。

**离线验收用同一份临时存档加载两次插件。** [首次创建](../../e2e/use-ema.install.mjs#L110)时暂停自主活动。重新加载后重交创建请求，普通用户被拒，管理员[取回原结果](../../e2e/use-ema.install.mjs#L152)，伙伴仍暂停，对话和预算保留。[检查构建目录](../../packages/use-ema/README.md)不需要重新打包。检查时模拟宿主登记和模型，不能替代在桌面上打开更新后的工作台。

## 升级配对房间

**远端住所从 `book-v1` 升到 [`room-v2`](../../packages/ema-world-room-hd0/src/room-wire.ts#L6)，两端的配对程序要用同一发布提交构建。** 更新插件不会替换这两端的程序。先核对[配对目标](boot.md#打开与关闭房间)，结束旧来访，更新两端后再从 Studio 进入。[旧配对](storage.md#用户设备)不必重下素材。

- **已有配对的来访设备。** 对已固定入口的 `penguin-v1` 配对，按[配对说明](../../packages/ema-world-room/README.md)用 `build-host.mjs` 在原来访目录下构建完整的新程序。新入口是 `room-code/<构建标识>/packages/ema-world-room/runtime/start.mjs`，[只有既有配对可用旧目录](../../packages/ema-world-room/src/launcher.ts#L29)。用 `pair.mjs --update-launcher` [核对原配对并替换入口路径和摘要](../../packages/ema-world-room/tools/pair.mjs#L98)，不要手改路径。沿用原项目、伙伴、主机、授权、房间和外观，包括已配置的来访者 Snow。
- **远端原机。** 更新 `use-ema`，把 [owner.mjs](../../packages/ema-world-room-hd0/resident/owner.mjs) [连同依赖构建](../../packages/use-ema/tests/resident-room.spec.ts#L95)到原 `current/life/` 目录。实况和互动[统一使用新版入口](../../packages/ema-world-room/runtime/server/resident.mjs#L13)，不再调用旧 `feed.mjs`。要查看[轨迹、回顾或收件箱](../../packages/ema-world-room/runtime/server/trajectory.mjs#L238)，还需分别构建同版的 [trajectory.mjs](../../packages/ema-world-room-hd0/resident/trajectory.mjs) 和 [inbox.mjs](../../packages/ema/runtime/actor/inbox.mjs)，否则可能读到旧记录。[已登记的伙伴](migration.md#从独立运行时迁移)保留原实例和存档，不重新登记。
- **本机角色。** 配套更新本机 Room、来访程序和 `use-ema`，保留 `--host @actor`。实况和互动走[宿主 IPC](../../packages/use-ema/src/world-client.ts#L147)，不走远端协议。

**工作台和来访程序分别更新。** 旧来访程序（如 `9bba0582`）启用 `notice-visit` 后，连续看实况约六秒就可能通知伙伴你来了。只想旁观时，先核对配对指向的来访程序，再按本版的[来访规则](perception.md#只看与来访)打开。

**让她看见和允许动手，分开授权。** 在配对工坊里，`notice-visit` 开启[来访](perception.md#只看与来访)，加上 `world-attention` 就能让访客选择分享近旁活动。使用灯和茶具另开 `world-actions`，移书只看可用的书架。`share-life` 允许隔得较远时也分享同室活动，`share-sky` 允许近旁分享天气。两者都需要 `world-attention`；天气另需 `real-world`。

**能看实况不代表能互动。** 原机的 `--watch` 和 `--watch --monitor` 只订阅实况。呼唤、移书和使用茶具走[单独的互动连接](../../packages/ema-world-room-hd0/resident/owner.mjs#L73) `--encounter`，收到 [`room-v2` 确认](../../packages/ema-world-room/runtime/server/contact.mjs#L50)后才能传递现场事件。版本不符就中止。

在仓库根目录运行 `node node_modules/vitest/vitest.mjs run --no-cache packages/use-ema/tests/resident-room.spec.ts`，可在[临时目录](../../packages/use-ema/tests/resident-room.spec.ts#L82)核对入口与本地宿主的通信。这不会更新远端入口，也不能证明实际部署的版本已经匹配。

## 从独立运行时迁移

Penguin 宿主内的 [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts) 接管角色启停，不再加载 Life。[查看自主活动](../../packages/use-ema/src/services/companion-settings.ts#L111)或用 `penguin ema setup actor <id>` 查询，都不会接管旧档。已发布但从未托管的伙伴，只有在[没有旧运行档和旧授权](../../packages/use-ema/src/services/actor-host.ts#L171)时，管理员才能在[工坊](boot.md#工坊里的对话)点「启动」首次开通。

- **本地存档。** 新实例使用 `actors/`。已绑定的旧实例可能[沿用原目录](storage.md#旧档和开发输出)，因为授权绑定了绝对路径。[`ActorRuntime.restore`](../../packages/ema-world-room-hd0/resident/service.mjs) 可从旧检查点接续未过期的牵挂。中断的设备操作按[提交阶段](storage.md#世界与适配器)恢复，不补发旧草稿。
- **自主活动。** 宿主只让[已登记且启用的角色](../../packages/use-ema/src/services/actor-host.ts#L252)恢复运行。旧档中因单次费用高于预估而留下的 `prevent` 不代表用户暂停。[恢复时沿用角色自己的观察时间和账本](../../packages/ema-world-room-hd0/tests/lifecycle.check.mjs#L56)，余额不足仍要等到续额；不重放上一次请求。

**已在 Penguin 登记的伙伴不要再次登记。** 更新原机程序前停止旧写入者，保留[原角色目录、实例、`owner.json` 和授权](../../packages/use-ema/src/services/actor-host.ts#L102)，连同书库和整个 `state/` 原地接续。已暂停的伙伴仍暂停。

旧版 `writer.sqlite` 可能只作写锁，未建表时从 `resume.json` 恢复。[首次提交](../../packages/ema/src/archive-writer.ts#L106)后，世界和角色进度以库中的 `checkpoint` 为准。保留数据库及事务日志，不要用旧 JSON 回退或直接降级。[已建表却缺少记录](../../packages/ema/src/archive-writer.ts#L55)或库损坏时停写核查。

### 登记已有的独立常驻角色

只有旧主机上已经存在角色、会话、书架和授权，且未在 Penguin 登记时，才使用[原地登记工具](../../packages/use-ema/scripts/adopt-resident.mjs)。它不创建角色，也不搬迁存档。Linux 上由同一个系统用户运行，宿主和 World 须保留原来的主目录。

1. 在源码根目录用 Node 24 运行 `node --import ./packages/ema-world-room-hd0/tests/resolve.mjs packages/use-ema/scripts/adopt-resident.mjs check <服务名> <角色ID>`。服务名不带 `.service`。检查只读；正在读网络章节时，显式附加 `--check-current-chapter` 才会按原阅读规则重开原章，核对版本和光标。
2. 确认没有在途投递或来信、角色模型和计价可用，停止旧服务。将同一命令的 `check` 换成 `adopt`。登记工具取得原存档的独占写锁，在原角色目录登记实例，写入指向原服务目录的 `owner.json`，将已有外联授权绑定到该实例，给检查点补上原授权的来源标识。登记完成后角色仍暂停。
3. 以 `verify` 核对实例、存档和授权。加载配套插件，确认角色处于暂停状态，再从 Studio 的「查看 → 自主活动」点「启动」，或用 `penguin ema setup actor <角色ID> --resume --confirm`。保留 `current/life` 下的身份与书库清单和原 `state` 目录，不能让新旧进程同时运行。
4. 核实新宿主持有原写锁，Room 能显示实况，再核对书的版本、页、行和行内进度。仅在旧检查点没有书签时，才[读入旧 `reader/marks.json`](../../packages/ema-world-room-hd0/runtime/scene.mjs#L80)。[原章不可用或已换版](../../packages/ema-world-room-hd0/runtime/scene.mjs#L91)时保留原位，不能据此认定已经续读。确认原章已打开后再取消旧服务的自动启动。

无法核对原书、路径或授权时不切换。新宿主已经写入进度后，不要直接重启旧服务。

## 从回复标签迁移

旧对话和训练样本中的动作标签只作文本保留。工具仍是 [`post`、`act` 和 `recall`](actor.md#任务与回复)。把 `act({choice})` 改为 [`act({here, world, action, args})`](#http:现场行动与回忆)，没有参数时省略 `args`。例如[走到书桌旁](../../packages/use-ema/src/services/room-turn.ts#L100)，用 `move` 配合 `args: {object: "desk"}`，不用地点名当动作。不要重放旧动作编号，也不要把上轮的 `here` 用在下一轮。

[`refreshDialoguePrefix`](../../packages/use-ema/src/services/persona-sync.ts#L280) 只更新[能完整识别的旧版说明](../../packages/use-ema/src/services/persona-sync.ts#L140)，不改源人设。自行编辑的提示和 [`ema-world` 技能](../../packages/use-ema/src/services/persona-sync.ts#L98)需在 Penguin 中核对。MCP [工具定义改变](../../packages/use-ema/src/services/actor-context.ts#L137)时，角色会用新的模型会话接续，保留原来的角色身份和聊天记录。

## 旧会话与回执

**先停掉共用角色目录的旧写入者，再升级。** 旧版不认识 `actor.sqlite`，两版不能靠[回合锁](storage.md#会话与锁)保持存档同步。混跑或直接降级可能丢失新进度，或再次执行同一个请求。

[`ActorStore`](../../packages/ema/src/actor-store.ts) 按角色切换存档，不批量搬迁。[导入角色卡](../../packages/use-ema/src/services/persona-store.ts#L206)不会复制或覆盖这些会话和回执。

1. **只读时**，没有新库的角色仍读 `chat-session.json`，查[私聊回执](storage.md#私聊回执与重试)时兼容 `.turns/receipts.sqlite` 和更早的单条文件 `.turns/<摘要>`。看历史、查状态不会触发迁移。
2. **首次写入时**，先在同目录的临时库 `.actor-<UUID>.sqlite` 中用一个事务[导入会话、消息和回执](../../packages/ema/src/actor-store.ts#L311)。旧回执同号同指纹时以单条文件为准，指纹冲突则中止。提交并关闭后用硬链接发布为 `actor.sqlite`，不覆盖已有库。新请求另行提交。
3. **切换后**，只认 `actor.sqlite`。[配对的 Room](../../packages/ema-world-room/runtime/server/studio.mjs#L267) 也遵循这一规则。旧档保留，但不会随新消息、回执或重置而更新。不要删库让旧档重新生效。

**切换中断时先核对发布状态。** 发布前中断，下次写入可从旧档重试，不接续临时库。若已发布却未移除临时文件名，同一文件可能仍有两个硬链接，程序会拒绝打开。遇到这种情况、新库损坏或实例不符，须停写核对，不能回退到旧档。[事务日志的恢复](storage.md#会话与锁)另由 SQLite 处理。

**存档切换不等于重置模型会话。** 旧版将世界、频道和记忆范围计入模型会话的绑定。绑定不匹配时，[`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 可从已提交的记录接续。[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 在确有变更的提交中移除旧的顶层 `sessionId`、`worldRouteSessionId`、`worldRouteStyleHash`、`hostSessionId` 和 `privateActor`。传输和日志中的同名字段仍有效。

需要安全隔离时，须先为各方单独创建 Actor，分别核对存档和授权。

**Room 相伴回执。** 只读旧轨迹不改库。角色首次[以写入者身份打开](../../packages/ema-world-room-hd0/resident/journal.mjs#L298)时，在同一事务里迁移 `plan_receipts`。旧回执仍按时间、动作和结果去重，不补发新编号。旧版能读但不能继续写这张表；降级须恢复升级前的存档。

**旧 Life 活动。** 接管时先读旧检查点里的 `receipts`。缺少这一项，或上次迁入只留有旧编号标记，才查 `continuous-life.json` 或 `episodes.json`。近 72 小时内、[与原绑定一致](../../packages/ema-world-room-hd0/resident/managed.mjs#L23)的 `life:*` 回执按原编号[一次性导入轨迹库](../../packages/ema-world-room-hd0/resident/journal.mjs#L332)。旧文件原样保留，不作日常读取或恢复的依据。

**记忆冷档。** 首次[提交认知状态](../../packages/ema/src/compaction/archive-store.ts#L57)前，仍可读取[旧 `cognitive-state.json`](../../packages/ema/src/compaction/verbatim.ts#L11)。接管后，原文、索引和进度只在 `cold-archive.sqlite` 更新。[新库不完整](../../packages/ema/src/compaction/verbatim.ts#L53)时先停写核对。不要移走整库：只剩旧文件时，无法区分首次升级和新库丢失。

新场景按[完整会话和首末位置](../../packages/ema/src/dreaming/micro-dream.ts#L126)编号。旧版整理中断留下的原文，只有逐条核对会话、位置和[原话](../../packages/ema/src/compaction/archive-store.ts#L90)后，才能沿用旧编号补全索引。

**公共书架。** `places.sqlite` 按来源接管缓存。只有尚未接管的来源才读[旧 `public-shelf-<key>.json`](../../packages/ema/src/activities/shelf-store.ts#L56)。[首次写翻阅记录](../../packages/ema/src/activities/shelf-store.ts#L93)时，在同一事务内导入 `reading.sqlite`。缓存过期或记录清理后，都不从旧件补回。

## 适配器与 SDK

宿主与适配器需一起更新。模块导出 `WORLD_ID`、`createWorld`，通过 [`WorldSource`](../../packages/use-ema/src/world-contract.ts) 绑定，只在 [World 子进程](boot.md#penguin-装配顺序)创建适配器。跨世界访问改用 `ctx.access`。

**HD0。** 移除从 EMA 包根或 `/world-sdk` 导入的 `hd0-actions` 符号。外部适配器用自己的动作定义和 SDK 的[通用物件接口](../../packages/ema/src/worlds/object-lifecycle.ts)。[住处插件](world.md#hd0-与-room)通过 `UseEmaPlugin.worlds` 登记，WorldHub 不再接受 `hd0` 专用选项。

WorldHub 不再自建输入队列。托管角色使用宿主的 [`CompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts)；独立使用 SDK 时，如需本地收集事件，须显式传入 `ctx.inputBatcher`。未指定存储时不再读写旧原型目录。

[`openQueue`](../../packages/ema/src/input-batcher.ts) 在打开旧队列时用一个事务把 `input_queue` 的单一消息号主键改成 `(id, world)`，保留原顺序、时间和已有的来信凭据。重启后按[交接状态](storage.md#世界与适配器)恢复，不重排可能已经发言的批次。旧版已忽略的同号来信无法靠迁移找回。

**书架。** 用 [`readDiscoveryShelf`](../../packages/ema/src/activities/discovery.ts#L117) 查缓存；[`DiscoveryShelf.read`](../../packages/ema/src/activities/discovery.ts#L127) 返回 `{ cards, guidance, readable }`，不再提供 `chooseDiscoveries`。调用 [`readPageReceipts`](../../packages/ema/src/activities/shelf-store.ts#L120)时，第四个参数传起始时间或待查的内容标识数组。`recordPageReceipt` 只传角色目录、浏览范围、内容标识和打开时间，由存储核对前一次打开。

**阅读协作实验。** SDK 已移除 `conveneReading`、`interestAgent`、`continuityAgent` 和类型 `ReadingFrame`、`InterestView`、`ContinuityView`、`ReadingAgents`、`ReadingDecision`，不保留别名。删除这些导入。角色直接[查目录和翻开摘录](world.md#公共书架)，不需要先提名候选。[`npm run lab:identity`](../IDENTITY.md) 现在验证实际的阅读路径。

**对话。** 构造来信时不再传 `flowState` 或维护 `EmaConversationFlowTracker`，[提供原消息与时间](../../packages/ema/src/prompts/world-turn.ts#L71)即可。

**B 站直播。** [订阅时指定房间](../../packages/ema-world-bilibili/src/world.ts#L103)。收到礼物、醒目留言或大航海事件后，若要致谢，用 [`danmaku.send`](../../packages/ema-world-bilibili/src/world-action-docs.ts#L61) 明确给出房间 `roomId` 和正文 `message`。原 `danmaku.thank_*` 和对应短名不再可用。

## 兼容路径的删除条件

只有最后一个调用者已经切换、未完成请求已有归属、需要恢复的旧档都能由新路径读取，才可删除旧入口。

- **旧排期。** `ema schedule ls` [查看旧记录](../../packages/ema/src/cli/schedule-commands.ts#L6)，`ema schedule cancel <id>` 取消指定记录。[/world/schedule](../../packages/use-ema/src/routes/hub-cognitive-routes.ts#L269) 不再接受新排期。旧排期即使到点，也不会触发[自主观察](attention.md#调度与恢复)。
- [场景整理](memory.md#后台整理与回忆索引)时，[`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 仅在显式回放或未接入角色日志时读取模型轨迹。在线角色日志为空时，不能改读轨迹代替已提交的对话。
