# EMA · Actor 与 HD0

同一个角色有一个 Actor Session。UseEma 接受前台输入、管理感知和注意力、持有存档写锁。World 子进程负责推进 HD0；Room 只送来互动意图、展示收到的投影。关闭 Room 不停止角色，打开 Room 不创建第二份世界。

见 [进程关系](../../../docs/reference/boot.md)、[持续感知与注意力](../../../docs/reference/life.md) 和 [资源与退出](../../../docs/reference/resources.md)。

| 边界 | 入口与职责 |
| --- | --- |
| 谁持有角色 | [ActorHost](../../use-ema/src/services/actor-host.ts) 按发布身份串行启停。[startActor](actor/managed.mjs) 绑定一个存档和一个场景。 |
| 谁推进物理世界 | [HD0World](hd0/world.mjs) 是 WorldHub 的内建适配器。[Scene](hd0/scene.mjs) 接受命令、推进活动和书页，发回可观察事实与真实结果。 |
| 什么能被注意 | [Perception](../src/cognition/world-attention.ts) 合并可见的变化，[Attention](actor/attention.mjs) 结合牵挂、经历和前台输入，[attentionDue](../src/cognition/attention.ts) 选择下一次机会。 |
| 谁判断 | [ActorRuntime](actor/service.mjs) 持有一个可重排的等待。[focus](actor/decision.mjs) 处理到期、到访、呼唤与临时注意，交给 [同一个会话](../../use-ema/src/services/actor-runner.ts)。 |
| 谁提交 | [WorldOwner](../src/world-state.ts) 重验可执行动作并给出回执。Actor 持有 [写锁](../src/life-lease.ts)，将物理检查点与角色进度原子保存到同一份 `resume.json`。感想不交给 HD0。 |
| 谁能看到 | [reduceFrame](actor/feed.mjs) 裁剪房间投影；[Room](../../../scripts/expression/room) 呈现、传递意图、上报展示结果，不创建时钟。 |

## 同一份世界，多个入口

- 私人工坊对话可以用 `world.view` 观察本人可知的事实，用 `world.choose` 提交本次提供的选项。纯文字对话不会自动制造一次房间到访。动作标识、观察版本、回执一起核对，不自动重放。
- 本地角色的已配对 Room 使用 `--host @actor`。旧 SSH 配对仍访问原主机，不靠同名角色自动切换。无绑定、旧版或设备不可用时，不伪造动作。
- “正在泡茶”不代表茶已经泡好。完成由 World 计时并回传，即使没开房间或模型还在思考。只看见一口茶不一定需要单独判断；如果能对上自己交出去的那一杯，意义就不同。
- 旧存档沿用 `habitat`、`dwelling` 和 `worldState`。后者保存版本与最近 16 条幂等回执，不另存一份房间。暂停或退出不会补演错过的推理。

## 开发与验证

仓库开发使用 Node 24 和锁文件中的依赖。在根目录运行：

    pnpm test:life
    pnpm test:room
    pnpm build:life /path/to/new-image

`test:life` 在临时 HOME 组装托管模块和隔离的兼容客户端，子进程的 PATH 只保留当前运行时所在目录。
使用虚拟时钟、合成书页与假模型：第 5 秒选择泡茶，第 53 秒完成；第 60 秒换进程重开。
最后一行 JSON 的 `cupMl` 应为 150，`receipts` 为 1，`stage` 为 completed；同时核对下一次决策时间、
额度、抢锁、存盘失败、回执去重，以及中断恢复。Linux 下工坊的 text-world 和 qq-screen 集成测试
还会通过临时身份和真实 Unix 套接字验证授权与撤销。无需打开房间或提供真实会话。

`build:life` 只构建插件所需的模块，目标目录必须不存在。不会输出独立服务、运行角色或复制存档。
测试用的兼容客户端用于读取旧部署投影或请求动作，不驱动角色。

## Penguin 托管：Teacher 新建角色

安装 use-ema 后，使用默认项目中已标价的聊天模型。常驻角色 直接运行在 Penguin 插件的 JavaScript 运行时，
普通用户无需另装解释器或配置 PATH。
Teacher 先说明持续调用费用，在确认创建时一并启用，或用 `--pause` 只注册。运行 `penguin ema setup life <id>`
检查运行状态与下一次决策；`--pause --confirm` 暂停，`--resume --confirm` 恢复。角色能聊天不表示自主决策已在线。
插件随 Penguin 自动加载；关闭 Room 不影响生活。关闭 Penguin 时停止，重开读取原存档，不补演停机时间。

- 同一份角色存档只允许一个写入者。Actor 在 UseEma 内运行，不为每个角色启动进程或监听端口。
  角色的休闲日/月限额由 Penguin 端现有 EMA 账本执行；
  请求中断未取得用量则保留预留。不是独立部署版的固定模型、人民币价格和第二份账本。
- 角色首次发布回执与同项目 life/<id>/owner.json 配对，state/ 保存进度，spaces/ 供同一角色的
  Studio 私有对话读取经历。暂停、断开不把旧活动说成实况。只恢复已托管且启用的绑定，不扫描或接管旧角色。
- 无书库、浏览器或联络授权时不提供这些动作。不会安装演示书、连接旧房间、自动配对 QQ 或启动外发。

## 旧部署的边界

旧部署的安装身份、目录、费用记录、外发授权和阅读进度都不是新角色的初始数据。
本仓不再生成独立居民的常驻入口。已有机器不会随本次代码变更停机或迁移。
不要用托管构建覆盖旧部署，也不要让两端同时写同一个存档。迁移需要逐个确认身份、写者、存档和授权。
