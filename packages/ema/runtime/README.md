# EMA Life · 生活宿主与世界状态

Life 的调度和状态转换在 EMA 的 TypeScript 核心中。关闭房间不会销毁角色；
打开新房间也不能新建第二个写入者。这里没有新的自主发言或默认动作。

| 边界 | 职责 |
| --- | --- |
| ../src/life-cycle.ts | 唯一的到期判断、决策循环、恢复、退避与下次决策时间。端口负责等待，不自行重试。 |
| ../src/worlds/resident.ts、../src/cognition/lingering.ts | 共用物件、动作、完成与中断规则，以及牵挂、暂挂和召回。 |
| ../../use-ema/src/services/life-clock.ts | Penguin 端口：直接调用核心，使用项目存档和账本。 |
| life/keeper.py、life/kernel.* | 已部署阅读端口：独占存档，经私有标准流调用同一核心。核心不可用时停止，没有 Python 备用时钟。 |
| life/service.py | 恢复原有进度和下次决策时间；协调预算、注意力、感知、行动回执、生活记录。模型选择，宿主验证并执行。 |
| life/world_state.py、../src/world-state.ts | 同一份世界状态、版本校验、可见事实、可选动作与提交回执。 |
| life/home_state.py、life/{habitat,dwelling}.py、scripts/ | 住宅适配器：哪些书在手边、杯子还剩多少、什么操作可执行。 |
| ../src/cognition | 联想、连续性、视觉、回顾等纯协议。房间和服务共享公开词表，不把私有运行目录打进 UI。 |
| ../../use-ema/life | 可选的 Penguin 模型与私有联络适配器；不随核心自动加载。 |
| ../../../scripts/expression/room | 展示、交互与受限的实况传输。没有定时调度权、发布权或存档写入权。 |

## P0 · 文字与房间是两种入口

- WorldState 持有具名状态分区。旧存档沿用原来的 habitat 和 dwelling 键，worldState 只存世界版本与最近 16 条幂等回执，不另存一份房间。旧版在下次保存时会忽略这份新元数据。不同世界的存档不可互相解释。
- 角色的私人工坊对话走已有的 actor binding，向对应生活宿主的本地端口请求一次 world.view。宿主只投影本人的地点、活动、可感知的物件、最近活动结果和本轮允许的选择；这不是到访，也不生成另一个访客。不把书页、消息、屏幕或提示词交给动作端口。
- 当前对话可以仅说话。模型也可明确选择一个 intent；宿主在同一写者上重新检查当前供给、版本和时间，再以 world.choose 提交。动作提交与幂等回执同存；没有后台待办，不自动补发。正在做事时至多允许主动中断，不能叠加。原定决策不因聊天提前。
- 「已开始」记录当时的回执，绝非「已完成」。例如泡茶开始时杯子仍是空的；由生活时钟结束活动后，房间、生活决策和下一次文字观察才都能读到茶。回执不会作为角色的台词朗读。
- 暂不把此通道用于 QQ、外部 world 批次、对方身体或设备。仅已装配且已有私有授权的 Linux 写者可用；无绑定、旧版、繁忙、超时都保留文字交流，没有可确认的动作时不伪造。模型等待期间不启动第二个写入者。
- 新世界提供自身的具名分区、可观察投影、动作重验与内存变更/撤销；复用 WorldState.frame/select 和原子保存，不需要编写房间 UI。当前不是多世界全局事务或通用物理引擎。

两种接入方式共用 writer.sqlite 的立即写锁，不能同时写一份存档。旧阅读端另保留
writer.lock 防止上一版进程并写。互斥不表示存档可互换：禁止用托管端直接覆盖旧阅读目录，
也不能让旧阅读端接管 Teacher 的存档。两端仍有不同的身份、授权、账本和可用世界。

## 在仓库根目录验证独立阅读端口

要求 Node 24、Python 3.10+、工作区已有依赖。仓库根目录运行：

    pnpm test:life
    pnpm build:life /path/to/new-image
    pnpm build:life /path/to/another-image packages/use-ema/life

第一条在全新临时 HOME 中组装白名单镜像，使用虚拟读本和决策器验证：Node 写者占用时阅读端必须拒绝进入，
重开不补跑、不丢读到的位置或预算，未装浏览器时不宣称可浏览。另有不认识 HD0 的最小世界验证
同一宿主循环和端口失败时的清理。另测文字泡茶、房间改灯、重启、取消、存盘失败和另一世界的恢复。
Linux 下 packages/use-ema/tests/text-world.spec.ts 还会用临时身份、Unix 套接字和模拟模型走过工坊对话。无需打开房间、联网、付费或提供角色数据。

后两条各需一个不存在的目标目录。生成 life/ 与 scripts/ 两个同级目录，不安装、不启动服务。
第一种供离线验证，不含模型或发信适配器。第二种显式装配 Penguin 接口，仍然没有任何账号、
密钥、授权、模型资源、书页、正式绑定或用户状态。observer-entry 在构建期打成独立模块。
以上两条只生成源码运行镜像；角色状态单独保管。

### DEMO-03 · 无人到访时的首次启动与恢复

在仓库根目录运行 `node packages/ema/runtime/test-life.mjs`（即 `pnpm test:life`）。
测试自动创建临时 `HOME` 和 `LIFE_HOME`，使用合成身份 `fixtures/offline`、虚拟时钟和假决策器。
不需要启动工坊、房间或 QQ，不读取真实身份、书库或模型配置。测试结束即清理临时目录。

- 首次启动：`keeper.run_owner` 独占目录，拒绝第二个写者。第 5 秒，生活时钟触发一次决策；
  角色选择泡茶。杯子仍为空，48 秒后动作完成才有 150 毫升茶。随后正常退出。
- 恢复：第 60 秒由另一个 Python 进程打开同一目录。检查角色作用域、世界各分区、下次决策时间和
  唯一一条已完成的行动记录与退出时完全一致，不补跑决策。
- 诊断：成功时最后一行 JSON 的 `demo03` 应含 `actor: offline`、`world: hd0`、
  `next: 1797696805`、`cupMl: 150`、`receipts: 1`、`stage: completed`。这是离线验收结果，
  不表示有常驻进程。排查时区分 `resume.json` 的计划、`trajectory.sqlite` 的实际回执和
  `now.json` 的上次快照；旧快照或遗留的 `writer.lock` 文件本身不能证明在线。

## Penguin 托管：Teacher 新建角色

安装 use-ema 后，使用默认项目中已标价的聊天模型。托管 Life 直接运行在 Penguin 插件的 JavaScript 运行时，
无需另装 Python、Node.js 或配置 PATH。上面的 Python 要求仅适用于独立宿主。
Teacher 先说明持续调用费用，在确认创建时一并启用，或用 `--pause` 只注册。运行 `penguin ema setup life <id>`
检查运行状态与下一次决策；`--pause --confirm` 暂停，`--resume --confirm` 恢复。角色能聊天不表示 Life 已在线。
插件随 Penguin 自动加载；关闭 Room 不影响生活。关闭 Penguin 时停止，重开读取原存档，不补演停机时间。

- 插件同一时间只允许一个写入者管理同一份角色存档，不启动子进程，不监听端口。
  角色的休闲日/月限额由 Penguin 端现有 EMA 账本执行；
  请求中断未取得用量则保留预留。不是独立部署版的固定模型、人民币价格和第二份账本。
- 角色首次发布回执与同项目 life/<id>/owner.json 配对，state/ 保存进度，spaces/ 供同一角色的
  Studio 私有对话读取经历。暂停、断开不把旧活动说成实况。只恢复已托管且启用的绑定，不扫描或接管旧角色。
- 无书库、浏览器或联络授权时不提供这些动作。不会安装演示书、连接旧房间、自动配对 QQ 或启动外发。

## 原有独立部署（不由 Teacher 接管）

- 生产宿主为 Linux。只允许已安装的受信身份与自己的 LIFE_HOME 目录配对，保持原来的
  writer.lock、resume.json、now.json、energy.sqlite、trajectory.sqlite 和阅读目录；
  不复制、不重置、不覆盖。停止原写者再切换镜像；回退也只换镜像，不回滚经历。
- 外部部署负责提供生命服务的 installed-resident、identities.json、installed-library.json、
  已校验的 LIFE_SHELF 以及对应的已构建 EMA_SRC、模型配置和预算。缺少安装身份时不能以
  示例身份启动。可选的私有授权、浏览器桥和旧版书目仍由部署端单独维护；构建器不会搜寻本机。
- 不向任意世界公开账本或私密内容。没有浏览器桥就不提供该动作；没有相应的私有通道授权，
  安装了适配器也不等于可发送。替换世界时复用 keeper 与协议，替换世界状态和输入输出端口。
