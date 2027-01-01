# 迁移边界

切换宿主前，先核对角色实例、实际存档路径和授权，再停掉旧写入者。新版能读旧档，不代表旧版能识别新版写下的进度。

## 升级工坊

**新版工坊只支持新装。** 旧版 `use-ema` 如果已经在这个 Agent 下登记 `ema`，请保留原安装。Penguin 目前不能无损变更[工作台归属](../../e2e/use-ema.e2e.test.ts#L133)。不要再装同名工坊、覆盖原目录或手改归属。能读旧存档不等于能接管旧工作台。

| 插件 | 本版职责 | v0.2.0 工作台 | v0.2.1 工作台 |
| --- | --- | --- | --- |
| [use-ema](../../plugins/use-ema/src/index.ts#L257) | 在伙伴原机运行角色与世界，提供 API、管理命令和技能。单独运行不需要界面 | 内置 Studio `2026.12.28.7` | 内置 Studio `2026.12.30.4` |
| [ema-studio](../../plugins/ema-studio/src/index.ts#L27) | 登记 `ema`，用于创建、管理和私聊 | 未单独分包 | 未单独分包 |
| [ema-world-room](../../plugins/ema-world-room/src/index.ts#L52) | 登记 `room`，用于逛场景和访问伙伴住所 | `2026.12.20.22` | [2026.12.30.3](../../plugins/ema-world-room/workbenches/room/package.json#L6) |

**新装 Studio 要两项。** [工坊声明依赖服务](../../plugins/ema-studio/src/index.ts#L7)，反向没有依赖。请核对宿主 `@prismshadow/penguin-core` 版本：[服务](../../plugins/use-ema/package.json#L61) 声明 `>=0.2.20`，[Studio](../../plugins/ema-studio/package.json#L45)、[HD0](../../plugins/ema-world-room-hd0/package.json#L50) 和 [Room](../../plugins/ema-world-room/package.json#L66) 均声明 `>=0.2.21`。

1. **插件库。** 按[安装说明](../../plugins/ema-studio/README.md)选择同版 `use-ema` 和 `ema-studio`。用链接导入时，将[对应的两个 `.tgz`](../../scripts/release.mjs#L241) 的下载链接分别粘贴到「插件市场 → 导入插件 → 链接」。宿主需要联网并找到 npm，不能把归档当 ZIP 上传。
2. **默认项目的默认 Agent。** 对两项都执行[「安装到 Agent」](../../e2e/use-ema.e2e.test.ts#L143)，只装进插件库不够。确认出现 [`ema` 工作台](../../plugins/ema-studio/workbenches/ema/package.json#L6)和服务的[两项技能](../../plugins/use-ema/ifaces.json#L413) `ema-world`、`ema-teacher`。给 Ema 发消息时，工坊[核对教师技能和管理命令](../../plugins/ema-studio/studio/teacher-session.ts#L75)。

**住处另选。** v0.2.1 内建 HD0。新版 `use-ema` 可以单独让伙伴常驻；要接续原房间，在伙伴原机启用对应的 [HD0](../../plugins/ema-world-room-hd0/README.md)，在来访端使用配套的 [Room](migration.md#升级配对房间)。沿用已登记的安装路径和素材，重载后核对[实际挂载清单](boot.md#挂载与运行状态)。多个合格住处同时启用时，宿主不自动选房。

**现实世界插件改名。** 从 v0.2.1 升级时，用 [`@penguinharness/ema-world-real`](../../plugins/ema-world-real/README.md) 替换 `@penguinharness/ema-real-world`，不要同时启用。两者的 World 标识都是 `real`。工坊、[设置路径](storage.md#世界与适配器)和 Room 配对不变；[安装指纹](../../plugins/use-ema/src/index.ts#L132)改变后须重新授权。

**角色、对话和世界进度留在伙伴所在机器的 [EMA 数据目录](storage.md#根目录与归属)。** 本机打开[配对住所](boot.md#打开与关闭房间)时沿用设备的房间与外观配置。配有 Snow 时，Snow 是来访的「我」。

**[跨机私聊](boot.md#工坊里的对话)不必迁移角色。** 原机已有名单和私聊服务时，在默认项目里为 `use-ema` 明确指定原机，或更新本机 Room 以读取已有配对。在本机 Studio 通过 Penguin 连接原机。Penguin 需提供[项目机器目录](../../plugins/ema-studio/studio/remote-personas.ts#L64)、授权代理、应用导航和本版插件装配所需的 [`listToolCalls`](../../plugins/use-ema/src/index.ts#L57) 等接口。[去伙伴家](boot.md#打开与关闭房间)还需要双方匹配的来访程序。

**离线验收分别核对[工作台登记](../../e2e/use-ema.install.mjs#L17)和服务。** 服务用同一份临时存档加载两次。[首次创建](../../e2e/use-ema.install.mjs#L122)时暂停自主活动。重新加载后重交创建请求，普通用户被拒，管理员[取回原结果](../../e2e/use-ema.install.mjs#L168)，伙伴仍暂停，对话和预算保留。[检查构建目录](../../plugins/use-ema/README.md)不需要重新打包。检查时模拟宿主登记和模型，不能替代在桌面上打开工作台。

## 升级配对房间

**v0.2.1 已使用 [`room-v2`](../../plugins/ema-world-room-hd0/src/room-wire.ts#L6)。** [住处与来访端](migration.md#升级工坊)匹配时可沿用原配对，不必因协议重装两端程序或重下[素材](storage.md#用户设备)。

**旧远端协议 `book-v1` 才需两端一起升级。** 更新插件不会替换配对程序。先核对[配对目标](boot.md#打开与关闭房间)，结束旧来访，用同一发布提交构建两端程序，再从 Studio 进入。

- **已有配对的来访设备。** 对已固定入口的 `penguin-v1` 配对，按[配对说明](../../plugins/ema-world-room/README.md)用 `build-host.mjs` 在原来访目录下构建完整的新程序。新入口是 `room-code/<构建标识>/plugins/ema-world-room/runtime/start.mjs`，[只有既有配对可用旧目录](../../plugins/ema-world-room/src/launcher.ts#L28)。用 `pair.mjs --update-launcher` [核对原配对并替换入口路径和摘要](../../plugins/ema-world-room/tools/pair.mjs#L98)，不要手改路径。沿用原项目、伙伴、主机、授权、房间和外观，包括已配置的来访者 Snow。
- **远端原机。** 更新 `use-ema`，把 [owner.mjs](../../plugins/ema-world-room-hd0/resident/owner.mjs) [连同依赖构建](../../plugins/use-ema/tests/resident-room.spec.ts#L95)到原 `current/life/` 目录。实况和互动[统一使用新版入口](../../plugins/ema-world-room/runtime/server/resident.mjs#L13)，不再调用旧 `feed.mjs`。要查看[轨迹、回顾或收件箱](../../plugins/ema-world-room/runtime/server/trajectory.mjs#L239)，还需分别构建同版的 [trajectory.mjs](../../plugins/ema-world-room-hd0/resident/trajectory.mjs) 和 [inbox.mjs](../../plugins/ema-world-room-hd0/resident/inbox.mjs)，仍放在原 `current/life/` 下。[已登记的伙伴](migration.md#从独立运行时迁移)保留原实例和存档，不重新登记。

**本机角色。** 保留 `--host @actor`。实况和互动走[宿主 IPC](../../packages/ema/src/world/world-client.ts#L174)，不走远端协议。

**工作台和来访程序分别更新。** 旧来访程序（如 `9bba0582`）启用 `notice-visit` 后，连续看实况约六秒就可能通知伙伴你来了。只想旁观时，先核对配对指向的来访程序，再按本版的[来访规则](perception.md#只看与来访)打开。

**让她看见和允许动手，分开授权。** 在配对工坊里，`notice-visit` 开启[来访](perception.md#只看与来访)，加上 `world-attention` 就能让访客选择分享近旁活动。使用灯和茶具另开 `world-actions`，移书只看可用的书架。`share-life` 允许隔得较远时也分享同室活动，`share-sky` 允许近旁分享天气。两者都需要 `world-attention`；天气另需 `real-world`。

**能看实况不代表能互动。** 原机的 `--watch` 和 `--watch --monitor` 只订阅实况。呼唤、移书和使用茶具走[单独的互动连接](../../plugins/ema-world-room-hd0/resident/owner.mjs#L73) `--encounter`，收到 [`room-v2` 确认](../../plugins/ema-world-room/runtime/server/contact.mjs#L50)后才能传递现场事件。版本不符就中止。

在仓库根目录运行 `node node_modules/vitest/vitest.mjs run --no-cache plugins/use-ema/tests/resident-room.spec.ts`，可在[临时目录](../../plugins/use-ema/tests/resident-room.spec.ts#L82)核对入口与本地宿主的通信。这不会更新远端入口，也不能证明实际部署的版本已经匹配。

## 从独立运行时迁移

Penguin 宿主内的 [`ActorHost`](../../packages/ema/src/actors/actor-host.ts) 接管角色启停，不再加载 Life。[查看自主活动](../../packages/ema/src/management/provision.ts#L62)或用 `penguin ema setup actor <id>` 查询，都不会接管旧档。已发布但从未托管的伙伴，只有在[没有旧运行档和旧授权](../../packages/ema/src/actors/actor-host.ts#L342)时，管理员才能在[工坊](boot.md#工坊里的对话)点「启动」首次开通。

- **本地存档。** 新实例使用 `actors/`。已绑定的旧实例可能[沿用原目录](storage.md#旧档和开发输出)，因为授权绑定了绝对路径。[`ResidentRuntime.restore`](../../plugins/ema-world-room-hd0/resident/service.mjs) 可从旧检查点接续未过期的牵挂。中断的设备操作按[提交阶段](storage.md#世界与适配器)恢复，不补发旧草稿。
- **自主活动。** 宿主只让[已登记且启用的角色](../../packages/ema/src/actors/actor-host.ts#L423)恢复运行。旧档中因单次费用高于预估而留下的 `prevent` 不代表用户暂停。[恢复时沿用角色自己的观察时间和账本](../../plugins/ema-world-room-hd0/tests/lifecycle.check.mjs#L57)，余额不足仍要等到续额；不重放上一次请求。

**已在 Penguin 登记的伙伴不要再次登记。** 更新原机程序前停止旧写入者，保留[原角色目录、实例、`owner.json` 和授权](../../packages/ema/src/actors/actor-host.ts#L262)，连同书库和整个 `state/` 原地接续。已暂停的伙伴仍暂停。

旧版 `writer.sqlite` 可能只作写锁，未建表时从 `resume.json` 恢复。[首次提交](../../packages/ema-penguin/src/runtime-lease.ts#L187)后，世界和角色进度以库中的 `checkpoint` 为准。保留数据库及事务日志，不要用旧 JSON 回退或直接降级。[已建表却缺少记录](../../packages/ema-penguin/src/runtime-lease.ts#L70)或库损坏时停写核查。

### 登记已有的独立常驻角色

只有旧主机上已经存在角色、会话、书架和授权，且未在 Penguin 登记时，才使用[原地登记工具](../../plugins/use-ema/scripts/adopt-resident.mjs)。它不创建角色，也不搬迁存档。Linux 上由同一个系统用户运行，宿主和 World 须保留原来的主目录。

1. 在源码根目录用 Node 24 构建住处依赖（`pnpm --filter "@penguinharness/ema-world-room-hd0^..." run build`），运行 `node plugins/use-ema/scripts/adopt-resident.mjs check <服务名> <角色ID>`。服务名不带 `.service`。检查只读；正在读网络章节时，显式附加 `--check-current-chapter` 才会按原阅读规则重开原章，核对版本和光标。
2. 确认没有在途投递或来信、角色模型和计价可用，停止旧服务。将同一命令的 `check` 换成 `adopt`。登记工具取得原存档的独占写锁，在原角色目录登记实例，写入指向原服务目录的 `owner.json`，将已有外联授权绑定到该实例，给检查点补上原授权的来源标识。登记完成后角色仍暂停。
3. 以 `verify` 核对实例、存档和授权。加载配套插件，确认角色处于暂停状态，再从 Studio 的「查看 → 自主活动」点「启动」，或用 `penguin ema setup actor <角色ID> --resume --confirm`。保留 `current/life` 下的身份与书库清单和原 `state` 目录，不能让新旧进程同时运行。
4. 核实新宿主持有原写锁，Room 能显示实况，再核对书的版本、页、行和行内进度。仅在旧检查点没有书签时，才[读入旧 `reader/marks.json`](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L80)。[原章不可用或已换版](../../plugins/ema-world-room-hd0/runtime/scene.mjs#L91)时保留原位，不能据此认定已经续读。确认原章已打开后再取消旧服务的自动启动。

无法核对原书、路径或授权时不切换。新宿主已经写入进度后，不要直接重启旧服务。

## 从回复标签迁移

旧对话和训练样本中的动作标签只作文本保留。工具仍是 [`post`、`act` 和 `recall`](actor.md#任务与回复)。把 `act({choice})` 改为 [`act({here, world, action, args})`](#http:现场行动与回忆)，没有参数时省略 `args`。例如[走到书桌旁](../../plugins/ema-world-room-hd0/src/room-turn.ts#L89)，用 `move` 配合 `args: {object: "desk"}`，不用地点名当动作。不要重放旧动作编号，也不要把上轮的 `here` 用在下一轮。

[`refreshDialoguePrefix`](../../packages/ema/src/personas/persona-sync.ts#L211) 只更新[能完整识别的旧版说明](../../packages/ema/src/personas/persona-sync.ts#L90)，不改源人设。自行编辑的提示和 [`ema-world` 技能](../../packages/ema/src/personas/persona-sync.ts#L55)需在 Penguin 中核对。MCP [工具定义改变](../../packages/ema/src/actors/actor-context.ts#L127)时，角色会用新的模型会话接续，保留原来的角色身份和聊天记录。

## 旧会话与回执

**先停掉共用角色目录的旧写入者，再升级。** 旧版不认识 `actor.sqlite`，两版不能靠[回合锁](storage.md#会话与锁)保持存档同步。混跑或直接降级可能丢失新进度，或再次执行同一个请求。

[`ActorStore`](../../packages/ema-transcript/src/store.ts) 按角色切换存档，不批量搬迁。[导入角色卡](../../packages/ema-persona/src/card.ts#L10)不会复制或覆盖这些会话和回执。

1. **只读时**，没有新库的角色仍读 `chat-session.json`，查[私聊回执](storage.md#私聊回执与重试)时兼容 `.turns/receipts.sqlite` 和更早的单条文件 `.turns/<摘要>`。看历史、查状态不会触发迁移。
2. **首次写入时**，先在同目录的临时库 `.actor-<UUID>.sqlite` 中用一个事务[导入会话、消息和回执](../../packages/ema-transcript/src/store.ts#L79)。旧回执同号同指纹时以单条文件为准，指纹冲突则中止。提交并关闭后用硬链接发布为 `actor.sqlite`，不覆盖已有库。新请求另行提交。
3. **切换后**，只认 `actor.sqlite`。[配对的 Room](../../plugins/ema-world-room/runtime/server/studio.mjs#L266) 也遵循这一规则。旧档保留，但不会随新消息、回执或重置而更新。不要删库让旧档重新生效。

**切换中断时先核对发布状态。** 发布前中断，下次写入可从旧档重试，不接续临时库。若已发布却未移除临时文件名，同一文件可能仍有两个硬链接，程序会拒绝打开。遇到这种情况、新库损坏或实例不符，须停写核对，不能回退到旧档。[事务日志的恢复](storage.md#会话与锁)另由 SQLite 处理。

**存档切换不等于重置模型会话。** 旧版将世界、频道和记忆范围计入模型会话的绑定。绑定不匹配时，[角色会话](../../packages/ema-actor/src/session.ts) 可从已提交的记录接续。[会话库](../../packages/ema-transcript/src/store.ts#L209)在确有变更的回合提交中移除旧的顶层 `sessionId`、`worldRouteSessionId`、`worldRouteStyleHash`、`hostSessionId` 和 `privateActor`。传输和日志中的同名字段仍有效。

需要安全隔离时，须先为各方单独创建 Actor，分别核对存档和授权。

**Room 相伴回执。** 只读旧轨迹不改库。角色首次[以写入者身份打开](../../plugins/ema-world-room-hd0/resident/journal.mjs#L296)时，在同一事务里迁移 `plan_receipts`。旧回执仍按时间、动作和结果去重，不补发新编号。旧版能读但不能继续写这张表；降级须恢复升级前的存档。

**旧 Life 活动。** 接管时先读旧检查点里的 `receipts`。缺少这一项，或上次迁入只留有旧编号标记，才查 `continuous-life.json` 或 `episodes.json`。近 72 小时内、[与原绑定一致](../../plugins/ema-world-room-hd0/resident/managed.mjs#L23)的 `life:*` 回执按原编号[一次性导入轨迹库](../../plugins/ema-world-room-hd0/resident/journal.mjs#L324)。旧文件原样保留，不作日常读取或恢复的依据。

**记忆冷档。** 首次[提交认知状态](../../packages/ema-memory/src/archive/store.ts#L64)前，仍可读取[旧 `cognitive-state.json`](../../packages/ema-memory/src/archive/verbatim.ts#L19)。接管后，原文、索引和进度只在 `cold-archive.sqlite` 更新。[新库不完整](../../packages/ema-memory/src/archive/verbatim.ts#L61)时先停写核对。不要移走整库：只剩旧文件时，无法区分首次升级和新库丢失。

新场景按[完整会话和首末位置](../../packages/ema-memory/src/micro-dream.ts#L19)编号。旧版整理中断留下的原文，只有逐条核对会话、位置和[原话](../../packages/ema-memory/src/archive/store.ts#L97)后，才能沿用旧编号补全索引。

**公共书架。** `places.sqlite` 按来源接管缓存。只有尚未接管的来源才读[旧 `public-shelf-<key>.json`](../../packages/ema-world/src/reading/shelf-store.ts#L56)。[首次写翻阅记录](../../packages/ema-world/src/reading/shelf-store.ts#L93)时，在同一事务内导入 `reading.sqlite`。缓存过期或记录清理后，都不从旧件补回。

## 适配器与 SDK

**命令包不提供库入口。** [@prism-shadow/EverMemoryArchive](../../packages/ema/package.json) 发布 `ema` 命令，不能导入包根或 `/world-sdk`、`/actor`、`/action`、`/expression`。`use-ema` 在构建时[定位](../../plugins/use-ema/tsconfig.json)并编入[应用源码](../../packages/ema/src/main.ts)；`/main` 不是仓外 SDK。工作区内的[能力包](#interfaces)仍按各自的 `exports` 引用。

适配器模块导出 `WORLD_ID`、`createWorld`，通过 [`WorldSource`](../../plugins/use-ema/src/world-contract.ts) 绑定，只在 [World 子进程](boot.md#penguin-装配顺序)创建适配器。跨世界访问改用 `ctx.access`。

**B 站与 QQ。** B 站插件须与应用一同更新。应用[提供 `openLedger`](../../packages/ema/src/world/world-main.ts#L127)，插件[用完即关](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L486)，不能混用期望共享账本的旧版。站内视频还要有 [media 回调](../../plugins/use-ema/src/world-contract.ts#L28)，只为本批获准链接提供[视频操作](../../plugins/ema-world-bilibili/src/media.ts#L48)。旧版 QQ 仍可挂载，但缺少 [contact.screen 回调](../../packages/ema/src/world/contract.ts#L151)就不能[读取配对屏幕](../../packages/ema/src/inbox/qq-screen.ts#L186)。分别核对当前链接能否使用 `inspect`、`watch`、`listen` 及配对账号能否返回屏幕记录；挂载、登录或 `capabilities.media` 不能代替这些检查。

**管理接口按操作返回结果。** [创建和导入](../../packages/ema/src/management/provision.ts#L43)的 `persona` 只含 `{ id, agentId, path }`；[修改资料](../../packages/ema/src/management/persona.ts#L26)只含 `{ id, profile }`；[修改用户笔记](../../packages/ema/src/management/archive-backup.ts#L282)只含 `{ id, memories }`。需要整份资料时再请求 `GET /persona?id=…`。

**查看资料。** `GET /persona` 和 SDK 的 [`getPersona`](../../packages/ema/src/personas/persona-store.ts) 不再附带 `trainedAgentsMd` 全文。[`artifacts` 列表](../../packages/ema/src/personas/persona-store.ts#L300)每项只含 `file`、`label`、`exists`。旧[预览链接](../../packages/ema/src/management/archive-backup.ts#L374)分别显示训练摘要、当前角色资料或记忆档案入口，不返回完整提示词。

**补充附件。** `@penguinharness/use-ema/world-contract` 的 [`EmaWorldMediaEnrichRequest`](../../packages/ema/src/world/contract.ts) 只接收 `worldId`、`channelId`、`messageId` 和 `attachment`。旧调用删去 `summary`、`senderId`、`senderName`、`timestamp`、`preferredPersonaId`。返回 `updatedInPlace: false` 表示未补入待组批消息，不会新增来信。

`worlds` 普通数据声明不变。若固定了旧版完整函数签名，按同版宿主契约核对新增的 [WorldMedia](../../plugins/use-ema/ifaces.json#L123) 并重生成接口清单，不要手改标识。[EmaResidence 的不透明标识](../../plugins/use-ema/ifaces.json#L126)现属 `@prism-shadow/ema-penguin`，[AccessOperation 的类型引用](../../plugins/use-ema/ifaces.json#L324)现属 `@prism-shadow/ema-world`。

**HD0。** `hd0-actions` 归[住处插件](world.md#hd0-与-room)。仓内其他适配器用自己的动作定义和 World 的[通用物件接口](../../packages/ema-world/src/worlds/object-lifecycle.ts)。通过 `UseEmaPlugin.worlds` 登记，WorldHub 不再接受 `hd0` 专用选项。

**VRChat。** EMA 包根与 `/world-sdk` 不再导出 `VRC_WORLD_ID`、`VrcWorld`、`VrcPhase`、`vrcWorldId` 和 `VrcHomeRequest`；[启用插件](world.md#世界与适配器)后通过 [@penguinharness/ema-world-vrc](../../plugins/ema-world-vrc/src/index.ts) 的 `WORLD_ID` 和 `createWorld` 接入，原五个名称不在插件根公开。

WorldHub 不自建输入队列。EMA 应用为受管角色[打开收件箱](../../packages/ema/src/inbox/inbox.ts)；独立运行适配器时，如需本地收集事件，须显式传入 `ctx.inputBatcher`。未指定存储时不读写旧原型目录。

[`openQueue`](../../packages/ema-cognition/src/input-batcher.ts) 在打开旧队列时用一个事务把 `input_queue` 的单一消息号主键改成 `(id, world)`，保留原顺序、时间和已有的来信凭据。重启后按[交接状态](storage.md#世界与适配器)恢复，不重排可能已经发言的批次。旧版已忽略的同号来信无法靠迁移找回。

**书架。** 用 [`readDiscoveryShelf`](../../packages/ema-world/src/reading/discovery.ts#L119) 查缓存；[`DiscoveryShelf.read`](../../packages/ema-world/src/reading/discovery.ts#L159) 返回 `{ cards, guidance, readable }`，不再提供 `chooseDiscoveries`。调用 [`readPageReceipts`](../../packages/ema-world/src/reading/shelf-store.ts#L120)时，第四个参数传起始时间或待查的内容标识数组。`recordPageReceipt` 只传角色目录、浏览范围、内容标识和打开时间，由存储核对前一次打开。

**阅读协作实验。** SDK 已移除 `conveneReading`、`interestAgent`、`continuityAgent` 和类型 `ReadingFrame`、`InterestView`、`ContinuityView`、`ReadingAgents`、`ReadingDecision`，不保留别名。删除这些导入。角色直接[查目录和翻开摘录](world.md#公共书架)，不需要先提名候选。[`npm run lab:identity`](../IDENTITY.md) 现在验证实际的阅读路径。

**对话。** 构造来信时不再传 `flowState` 或维护 `EmaConversationFlowTracker`。提示词用 [`formatBatchToXml`](../../packages/ema-cognition/src/input-xml.ts) 格式化[原消息和时间](../../packages/ema-cognition/src/world-turn.ts#L122)，不加载收件队列。

**主动发言。** [`WorldObservation`](../../packages/ema-actor/src/observation.ts) 的 `recipient.targets` 为 `readonly PostTarget[]`（[ema-action](../../packages/ema-action/src/index.ts)）。`post(text)` 改为 `post([text], check)`，执行前调用 `check()`。旧 QQ 主动目标缺少 [`prepare`](../../plugins/ema-world-qqbot/src/delivery.ts#L179) 时须升级至宿主同版；[被动通道不必提供 `offers`](../../packages/ema-actor/src/observation.ts#L66)。主动联系仍限一条，`queued` 只排队，[原群确认](../../plugins/ema-world-qqbot/src/delivery.ts#L47)才算发出。

**B 站通用类型。** 插件不再转出 `createTemporalEnvelope`、`formatAgentRelativeTime`、`EmaActionDoc`、`EmaChannel`、`EmaChannelItem`、`EmaNode`、`EmaTemporalContext` 和 `EmaTemporalEnvelope`。仓内改从 [@prism-shadow/ema-world/channel.js](../../packages/ema-world/src/channel.ts) 导入。

**B 站直播。** [订阅时指定房间](../../plugins/ema-world-bilibili/src/world.ts#L93)。收到礼物、醒目留言或大航海事件后，若要致谢，用 [`danmaku.send`](../../plugins/ema-world-bilibili/src/world-action-docs.ts#L61) 明确给出房间 `roomId` 和正文 `message`。原 `danmaku.thank_*` 和对应短名不再可用。

## 兼容路径的删除条件

只有最后一个调用者已经切换、未完成请求已有归属、需要恢复的旧档都能由新路径读取，才可删除旧入口。

- **旧排期。** `ema schedule ls` [查看旧记录](../../packages/ema/src/cli/schedule-commands.ts#L6)，`ema schedule cancel <id>` 取消指定记录。[/world/schedule](../../packages/ema/src/world/hub-cognitive-routes.ts#L242) 不再接受新排期。旧排期即使到点，也不会触发[自主观察](attention.md#调度与恢复)。
- [场景整理](memory.md#后台整理与回忆索引)时，[`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema-persona/src/dreaming/micro-dream.ts) 仅在显式回放或未接入角色日志时读取模型轨迹。在线角色日志为空时，不能改读轨迹代替已提交的对话。
