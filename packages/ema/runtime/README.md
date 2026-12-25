# EMA Life · 生活宿主与世界状态

Life 的调度和状态转换在 EMA 的 TypeScript 核心中。关闭房间不会销毁角色；
打开新房间也不能新建第二个写入者。这里没有新的自主发言或默认动作。

具体入口、时钟归属与释放顺序见 [EMA Reference · Life 与时钟](../../../docs/reference/life.md) 和 [资源与退出](../../../docs/reference/resources.md)。

| 边界 | 职责 |
| --- | --- |
| ../src/life-cycle.ts | 唯一的到期判断、决策循环、恢复、退避与下次决策时间。端口负责等待，不自行重试。 |
| ../src/worlds/resident.ts、../src/cognition/lingering.ts | 共用物件、动作、完成与中断规则，以及牵挂、暂挂和召回。 |
| [life-host.ts](../../use-ema/src/services/life-host.ts)、[managed.mjs](life/managed.mjs) | Penguin 端口：宿主按角色恢复，托管时钟调用共用的生活循环。 |
| ../src/life-lease.ts | 两个端口在读取任何进度前，都必须取得同一个存档的独占写锁。 |
| life/standalone.mjs、life/service.mjs | 独立端口：恢复书签、活动和账本；由同一个 driveLife 调度，不再经外部解释器转发。 |
| ../src/world-state.ts | 世界状态分区、版本校验、可见事实、选择与提交回执。 |
| life/home.mjs、life/reading*.mjs、life/dwelling.mjs | 居住与阅读适配器：可见物件、书页和书签、杯盘等。 |
| life/feed.mjs、../src/worlds/hd0-view.ts | 在实况源头筛掉私有字段；房间用同一组解码器再验证一次。 |
| ../src/cognition | 联想、连续性、视觉、回顾等纯协议。房间和服务共享公开词表，不把私有运行目录打进 UI。 |
| ../../use-ema/life | 可选的 Penguin 模型与私有联络适配器；不随核心自动加载。 |
| ../../../scripts/expression/room | 展示、交互与受限的实况传输。没有定时调度权、发布权或存档写入权。 |

## 文字与房间是两种入口

- WorldOwner 持有具名状态分区。旧存档沿用原来的 habitat 和 dwelling 键，worldState 只存世界版本与最近 16 条幂等回执，不另存一份房间。旧版在下次保存时会忽略这份新元数据。不同世界的存档不可互相解释。
- 角色的私人工坊对话走已有的 actor binding，向对应生活宿主的本地端口请求一次 world.view。宿主只投影本人的地点、活动、可感知的物件、最近活动结果和本轮允许的选择；这不是到访，也不生成另一个访客。不把书页、消息、屏幕或提示词交给动作端口。
- 当前对话可以仅说话。模型也可明确选择一个 intent；宿主在同一写者上重新检查当前供给、版本和时间，再以 world.choose 提交。动作提交与幂等回执同存；没有后台待办，不自动补发。正在做事时至多允许主动中断，不能叠加。原定决策不因聊天提前。
- 「已开始」记录当时的回执，绝非「已完成」。例如泡茶开始时杯子仍是空的；由生活时钟结束活动后，房间、生活决策和下一次文字观察才都能读到茶。回执不会作为角色的台词朗读。
- 暂不把此通道用于 QQ、外部 world 批次、对方身体或设备。仅已装配且已有私有授权的 Linux 写者可用；无绑定、旧版、繁忙、超时都保留文字交流，没有可确认的动作时不伪造。模型等待期间不启动第二个写入者。
- 新世界提供自身的具名分区、可观察投影、动作重验与内存变更/撤销；复用 WorldOwner.frame/select 和原子保存，不需要编写房间 UI。当前不是多世界全局事务或通用物理引擎。

写锁是同一状态目录下的 `writer.sqlite` 即时事务。互斥不等于存档通用：两个端口有不同的身份、
授权、账本和可用世界。不要让托管端接管旧阅读目录，也不能把新角色的存档交给独立端口。
房间关闭不影响生活；运行时停机则停止，不补演停机时段。

## 开发与验证

仓库开发使用 Node 24 和锁文件中的依赖。在根目录运行：

    pnpm test:life
    pnpm test:room
    pnpm build:life /path/to/new-image
    pnpm build:life /path/to/another-image packages/use-ema/life

`test:life` 在临时 HOME 组装独立镜像，子进程的 PATH 只保留当前运行时所在目录。
使用虚拟时钟、合成书页与假模型：第 5 秒选择泡茶，第 53 秒完成；第 60 秒换进程重开。
最后一行 JSON 的 `cupMl` 应为 150，`receipts` 为 1，`stage` 为 completed；同时核对下一次决策时间、
额度、抢锁、存盘失败、回执去重，以及中断恢复。Linux 下工坊的 text-world 和 qq-screen 集成测试
还会通过临时身份和真实 Unix 套接字验证授权与撤销。无需打开房间或提供真实会话。

独立端口的 SSH 入口需要非交互环境可用的 Node 24。启动命令会检查固定的用户安装目录和 /opt/node 下的 24.x，并核对目标服务与镜像身份。

两条构建命令都要求目标目录不存在，只生成 `life/` 下的 JS 文件，不安装、不启动。
第一条不含模型或发信适配器；第二条显式加入 Penguin 接口。镜像中没有身份、凭据、
状态、授权、浏览器桥、书库、房间或角色资源。托管插件仅装配自己的决策入口和规则，
不携带独立服务、实况服务器或其写入命令。

## Penguin 托管：Teacher 新建角色

安装 use-ema 后，使用默认项目中已标价的聊天模型。托管 Life 直接运行在 Penguin 插件的 JavaScript 运行时，
普通用户无需另装解释器或配置 PATH。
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
  writer.sqlite、resume.json、now.json、energy.sqlite、trajectory.sqlite 和阅读目录；
  不复制、不重置、不覆盖。先停旧写者，再切换镜像和启动命令为 `node --no-warnings life/service.mjs`。
  同步切换房间读取端与写入客户端，保持已有协议。若回退，成对还原镜像、启动命令与客户端，不回滚经历。
  不依赖文件锁兼容更早的部署；切换前需确认旧进程确实退出。
- 外部部署负责提供生命服务的 installed-resident、identities.json、installed-library.json、
  已校验的 LIFE_SHELF 以及对应的已构建 EMA_SRC、模型配置和预算。缺少安装身份时不能以
  示例身份启动。可选的私有授权、浏览器桥和旧版书目仍由部署端单独维护；构建器不会搜寻本机。
- 不向任意世界公开账本或私密内容。没有浏览器桥就不提供该动作；没有相应的私有通道授权，
  安装了适配器也不等于可发送。替换世界时复用 driveLife 与协议，替换世界状态和输入输出端口。
