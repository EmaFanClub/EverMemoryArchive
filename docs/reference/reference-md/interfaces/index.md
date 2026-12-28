# 接口与数据契约

从表中选择类型，打开名称可查完整声明和相关实现。导出路径中的 `.` 表示包根，`./` 开头的是子路径。「未导出」表示包入口没有导出这个名称。

## 插件声明

Penguin 按 `ifaces.json` 把提供者的实现交给声明依赖的插件模块。可从包里导入类型，不等于已取得相应服务。

| 接口或类型 | 用途 | 声明包 | 导出路径 |
| --- | --- | --- | --- |
| [PenguinConfig](PenguinConfig.md) | Penguin 向插件提供数据根目录、监听地址和实际端口。宿主据此为角色配置本机 MCP 入口。 | [use-ema](../packages/use-ema.md) | `.` |
| [PenguinRunningTools](PenguinRunningTools.md) | 按会话查询正在执行的工具调用和本轮事件。宿主核对主任务的调用编号、工具名和完整参数。 | [use-ema](../packages/use-ema.md) | `.` |
| [PenguinAppData](PenguinAppData.md) | 按项目和应用标识查询数据、缓存和状态目录。 | [use-ema](../packages/use-ema.md) | `.` |
| [PenguinSetupUsage](PenguinSetupUsage.md) | 按项目、会话和时间范围查询每日费用。 | [use-ema](../packages/use-ema.md) | `.` |
| [EmaPersonaRegistry](EmaPersonaRegistry.md) | 列出已收集的角色卡，或按角色标识查找一张卡。 | [use-ema](../packages/use-ema.md) | `.` · `./persona-contract` |
| [EmaWorldPluginRegistry](EmaWorldPluginRegistry.md) | 列出世界插件的声明，或按世界标识查询一项声明。 | [use-ema](../packages/use-ema.md) | `.` · `./world-contract` |

## 运行时契约

宿主以 [EmaInput](EmaInput.md) 接收来信。回合提交后，[PersonaChatSession](PersonaChatSession.md) 表示可读的会话快照。前台选取近期对话，组成 [ActorFrame](ActorFrame.md)；后台另从符合条件的回合提取场景，更新 [CompanionCognitiveState](CompanionCognitiveState.md) 中的索引。

| 接口或类型 | 用途 | 声明包 | 导出路径 |
| --- | --- | --- | --- |
| [EmaPersonaRegistrySlots](EmaPersonaRegistrySlots.md) | 规定角色卡插件向宿主提交哪些信息和素材读取函数。 | [use-ema](../packages/use-ema.md) | `.` · `./persona-contract` |
| [EmaPersonaCardContribution](EmaPersonaCardContribution.md) | 工坊展示角色卡所需的标识、名称和简介。 | [use-ema](../packages/use-ema.md) | `.` · `./persona-contract` |
| [EmaPersonaCardBundle](EmaPersonaCardBundle.md) | 角色卡插件返回的只读素材目录及来源包名。 | [use-ema](../packages/use-ema.md) | `.` · `./persona-contract` |
| [EmaWorldPluginRegistrySlots](EmaWorldPluginRegistrySlots.md) | 分别接收世界适配器的模块来源和房间插件的启动回调。 | [use-ema](../packages/use-ema.md) | `.` · `./world-contract` |
| [EmaWorldContribution](EmaWorldContribution.md) | 世界插件声明的标识、能力、配置项及可申请的跨世界操作。 | [use-ema](../packages/use-ema.md) | `.` · `./world-contract` |
| [EmaWorldFactoryDeps](EmaWorldFactoryDeps.md) | 创建适配器时传入的配置、存储和可选的来信、媒体处理函数。 | [use-ema](../packages/use-ema.md) | `.` · `./world-contract` |
| [EmaWorldCompanionDispatchRequest](EmaWorldCompanionDispatchRequest.md) | 适配器交给宿主的来信，包含来源频道、说话人、内容和可选的接收角色。 | [use-ema](../packages/use-ema.md) | `.` · `./world-contract` |
| [EmaWorldCompanionDispatchResult](EmaWorldCompanionDispatchResult.md) | 宿主指定接收角色和回复方。接管回复不表示来信已入队，也不表示回复已发出或送达。 | [use-ema](../packages/use-ema.md) | `.` · `./world-contract` |
| [EmaWorldMediaEnrichRequest](EmaWorldMediaEnrichRequest.md) | 按原消息编号补交迟到的附件和摘要。 | [use-ema](../packages/use-ema.md) | `./world-contract` |
| [EmaActor](EmaActor.md) | 适配器收到的操作方标识和会话信息，不是宿主托管的角色实例。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [EmaWorld](EmaWorld.md) | 世界适配器的启动、交互与资源释放接口。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [EmaCtx](EmaCtx.md) | 适配器启动时取得的路由器和可选服务。托管模式下输入队列留在宿主。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [EmaInput](EmaInput.md) | 一次输入的来源、说话人、时间和消息编号。收到输入不表示角色已处理或已将它入档。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [EmaInputBatcher](EmaInputBatcher.md) | 接收单条输入，在一批消息就绪时通知订阅者。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [EmaRouter](EmaRouter.md) | 按路径前缀登记处理器，读取资源或列出已登记的路由。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [Disposable](Disposable.md) | 调用 dispose 结束订阅或释放相应资源。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [EmaTtsSynthesizer](EmaTtsSynthesizer.md) | 查询语音服务状态，或把文字合成为语音。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [WorldAccessPort](WorldAccessPort.md) | 世界通过此端口提供操作、申请访问或使用已获准的操作。 | [ema](../packages/ema.md) | `.` · `./world-sdk` |
| [BilibiliMediaSenseResult](BilibiliMediaSenseResult.md) | B 站视听请求的结果，含处理方式、成功状态和可用的观察内容。 | [ema-world-bilibili](../packages/ema-world-bilibili.md) | `.` |
| [SharedWorldHub](SharedWorldHub.md) | World 子进程集中管理适配器、访问权限、动作和路由的对象。 | [ema](../packages/ema.md) | `.` |
| [WorldCalls](WorldCalls.md) | 宿主调用 World 子进程，启动适配器、转交请求或操作现场。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [HostCalls](HostCalls.md) | World 子进程回调宿主，报告现场变化、递交来信或核对回复条件。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [AttentionState](AttentionState.md) | 用于决定下次观察时机的忙闲状态、时限和近期调用记录。 | [ema](../packages/ema.md) | `.` |
| [VisibleChange](VisibleChange.md) | 一件可见物件的某项属性在变化前后的值。 | [ema](../packages/ema.md) | `.` |
| [AttentionEvidence](AttentionEvidence.md) | 把目标与交付、牵挂或经历关联起来的限时线索。 | [ema](../packages/ema.md) | `.` |
| [AttentionSample](AttentionSample.md) | 一次判断所用的可见目标、变化次数、相关线索和已用线索标识。 | [ema](../packages/ema.md) | `.` |
| [AttentionOpportunity](AttentionOpportunity.md) | 判断结果：有关联、多项变化或暂无机会，并列出匹配的线索。 | [ema](../packages/ema.md) | `.` |
| [ActorStatus](ActorStatus.md) | 宿主对外报告的托管状态、当前活动和下次检查时间。角色在线与本轮能否发言是两项判断。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [ActorPort](ActorPort.md) | 宿主启动常驻角色后取得的本地端口。它转交来信通知和房间请求，也可订阅现场变化。 | [ema](../packages/ema.md) | 未导出 |
| [WorldObservation](WorldObservation.md) | 常驻角色交给前台的一次观察。现场事实、可联系的对象与可选行动可以同时出现。注意力选中的变化另作联想线索，接单后才可用。 | [ema](../packages/ema.md) | 未导出 |
| [WorldState](WorldState.md) | 某一时刻的现场快照，列出角色位置、活动、物件和可选动作。 | [ema](../packages/ema.md) | `.` |
| [ActorTool](ActorTool.md) | 角色的三种工具：发言、行动、回忆。接入不同世界时，工具名称和参数结构保持不变。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [PostInput](PostInput.md) | 向本轮可达的对象发言。正文按段提交，工坊和 Room 私聊合成一句台词，QQ 回复逐条发送。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [ActInput](ActInput.md) | 用本轮的引用选择一项具体行动。行动所针对的对象、时段等由该选项确定。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [Choice](Choice.md) | 宿主把一项行动的说明和执行函数绑定在一起。角色用临时引用选择这项行动。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [RecallInput](RecallInput.md) | 从自己的经历中查找一段连续文字，忽略大小写与空白。回忆来源独立于收件对象。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [OpenScene](OpenScene.md) | 打开居住场景，返回初始状态和用于发送请求、关闭场景的方法。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [ActorSession](ActorSession.md) | 宿主按游标补入新消息和迟到的回执，记住本句柄已经取回的原文位置。句柄失效不改变角色的逻辑会话。 | [ema](../packages/ema.md) | `.` |
| [ActorAudience](ActorAudience.md) | 本轮面向的世界、频道和可选范围。它标明听众，不授予角色档案的读取权。 | [ema](../packages/ema.md) | `.` |
| [ActorMessage](ActorMessage.md) | 角色日志中的一条来信或发言。回想外部来信时，[`worldSpeaker`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/channel.ts#L20) 生成的署名与原话分开，不证明跨世界身份。私聊可提交空回复表示沉默；平台确认的主动发言可以单独入档。 | [ema](../packages/ema.md) | `.` |
| [ActorScene](ActorScene.md) | 从回忆索引选出的场景或时期摘要及关键事实，不含完整原文。 | [ema](../packages/ema.md) | `.` |
| [DialogueItem](DialogueItem.md) | 前台取用的一条外部消息或一对私聊记录。留空的一侧不补写，换现场也保留来源。 | [ema](../packages/ema.md) | 未导出 |
| [MemoryReader](MemoryReader.md) | 根据来信、已提交的交谈或注意力选中的变化，从目录中选出原文位置。不调用工具。 | [ema](../packages/ema.md) | `.` |
| [MicroDream](MicroDream.md) | 按本轮快照取回的原话、位置和计算时间范围的基准时刻。后台暂存选取输入的指纹和原话位置。本轮选中的原话优先，之前的联想可以补充，按入档顺序呈现。 | [ema](../packages/ema.md) | `.` |
| [ActorFrame](ActorFrame.md) | 宿主在本地汇集的对话、场景和生活经历。前台按本轮预算选取材料。 | [ema](../packages/ema.md) | `.` |
| [ActorBinding](ActorBinding.md) | 核对角色、项目和安装授权后取得的本地绑定。它决定可读的生活经历，不由来信指定。 | [ema](../packages/ema.md) | `.` |
| [LiveConversationTurn](LiveConversationTurn.md) | 后台整理的一轮输入。在线路径按已提交的外部交谈分批，分别保留来信、确认的发言和可选的私有表达。 | [ema](../packages/ema.md) | `.` |
| [MemoryItem](MemoryItem.md) | 场景档案中的一轮记录。在线整理和训练共用这个结构，判断私有表达是否可信还要看来源。 | [ema](../packages/ema.md) | `.` |
| [SceneMemoryIndexItem](SceneMemoryIndexItem.md) | 后台把一段交谈整理成场景，保存摘要、关键事实和可选的原文位置。 | [ema](../packages/ema.md) | `.` |
| [EpochMemoryIndexItem](EpochMemoryIndexItem.md) | 压缩索引时把多个场景归入一个时期，保存时期摘要和来源场景编号。 | [ema](../packages/ema.md) | `.` |
| [CompanionCognitiveState](CompanionCognitiveState.md) | 角色的人格、场景与时期索引、各会话的整理进度。这里的进度不是前台处理来信的游标。 | [ema](../packages/ema.md) | `.` |
| [MicroDreamCoordinatorStatus](MicroDreamCoordinatorStatus.md) | 本次运行的整理与压缩状态。Teacher 的记忆查询只返回部分统计和最近结果，不返回对话原文。 | [ema](../packages/ema.md) | `.` |
| [ActorStoreMeta](ActorStoreMeta.md) | 会话头，含角色标识、重置标识和可选的会话进度。读取会话头时不返回消息列表。 | [ema](../packages/ema.md) | 未导出 |
| [ActorStoreMessage](ActorStoreMessage.md) | 带消息编号的入档记录。宿主按编号查找相邻的私聊来信和回复，不能只凭回执还原原话。 | [ema](../packages/ema.md) | 未导出 |
| [ActorStoreChat](ActorStoreChat.md) | 本地会话库中的角色信息与消息快照。宿主同时提交带编号的私聊消息和完成回执，后台场景索引另存。 | [ema](../packages/ema.md) | `.` |
| [PersonaChatSession](PersonaChatSession.md) | 宿主读取的角色会话快照，包含消息、重置标识和会话进度。工坊可在无记录时展示默认问候。 | [use-ema](../packages/use-ema.md) | `.` · `./module` |
| [PersonaChatMessage](PersonaChatMessage.md) | 宿主使用的带编号消息。delivery 是旧气泡的回放语气，worldReceipt 是世界动作回执。外部发言逐条取得平台发送确认后，正文才入档。 | [use-ema](../packages/use-ema.md) | `.` · `./module` |
| [CompanionRuntime](CompanionRuntime.md) | 宿主接收来信、安排延后处理并协调后台整理的服务。 | [use-ema](../packages/use-ema.md) | 未导出 |
| [CompanionRuntimeDeps](CompanionRuntimeDeps.md) | 创建托管服务所需的数据目录、配置、媒体暂存区和可选的角色与世界接口。 | [use-ema](../packages/use-ema.md) | 未导出 |
