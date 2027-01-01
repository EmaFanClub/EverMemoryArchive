# Actor Session

**Actor Session 接续角色的前台会话，不负责计时。** 自主观察由 Penguin 的 [`ObservationClock`](../../packages/ema-penguin/src/observation.ts) 发起，来信不等下一次观察。即使原来的模型句柄失效，[换一个模型会话](actor.md#游标与传输)也不重置角色会话。

[来源](world.md#事件与来信)标明事情发生在哪里，不授予访问或发信权限。若连角色本人也不能接触另一方的经历，须分成独立的 Actor。

## 任务与回复

[工坊、Room 和 QQ 的来信](world.md#事件与来信)与[注意力](attention.md#从感知到行动)提出的观察分别发起任务，共用收件角色的前台。**一轮**从收到处理请求开始，到宿主提交结果或放弃为止。

**任务（Task）**是宿主交给模型的一次处理请求，**回复**是角色决定说给对方的话。一轮里可以接连行动，也可以不行动、不回复。

她根据[自己的偏好](../../plugins/use-ema/src/services/origin-store.ts#L104)、眼前的事和记得的经历选择。工坊「出场设定」中的[「通常略过」](../../plugins/ema-studio/studio/origin.ts#L97)是一种倾向，不会从[公共书架](world.md#公共书架)删去标题。

朋友去接电话时，她可以在上文里留一句「等她回来，再一起读完这页」。这句[私语](memory.md#角色的私有表达)是她此刻表达的想法（OS）。不需要工具、固定格式或老师 Ema 在场，也不要求每轮都写。

- **发言。** 用 [`post({to, messages})`](#http:角色的对外发言) 决定[向谁说什么](world.md#行动与回执)。任务结束时的普通文字不会自动送出。
- **行动。** `here` 是本轮的[现场凭证](../../plugins/use-ema/src/services/actor-runner.ts#L139)。[`act({here})`](#http:现场行动与回忆) 只列世界名。加上 `world` 可询问动作和参数，知道做法就直接给出 `world`、`action` 和所需的 `args`。世界拒绝动作时仍可返回[正常回执](../../packages/ema-action/src/index.ts#L63)（如 `stage: "rejected", reason: "unavailable"`）；凭证失效等情况返回 [MCP 工具错误 `isError: true`](../../plugins/use-ema/src/services/actor-mcp.ts#L22)。
- **回忆。** 本轮有[记忆来源 `from`](../../plugins/use-ema/src/services/actor-runner.ts#L138) 时，角色可以用 [`recall({from, query})`](#http:现场行动与回忆) [查找自己的经历](memory.md#近期对话的选取)。即使本轮没有收件对象，她[仍可了解现场、行动或回想](../../plugins/use-ema/tests/actor-mcp-session.spec.ts#L120)。

**提交**标明角色这一轮处理到了哪里。私聊正常结束时可以提交空回复。断流留下的半句话或空文本不算沉默，断流也不会撤销[原频道已经确认的发言](actor.md#提交与回执)。

## 换了现场如何接续

**换了现场，仍可沿用原来的模型会话。** [Room 私聊、一次观察和 QQ 来信](../../plugins/use-ema/tests/actor-observation.spec.ts#L1589)是三个任务。宿主先[核对绑定](../../packages/ema-actor/src/session.ts#L96)，再向 [Penguin 查询原会话的状态](../../packages/ema-penguin/src/llm-client.ts#L478)。原会话空闲可用就接着用。[谁在场、允许怎样互动](perception.md#现场与见证)以本轮为准。

宿主用 [`runActorSession`](../../packages/ema-actor/src/session.ts) 处理本轮。[前台](../../plugins/use-ema/src/services/actor-runner.ts#L179)按实际接通的会话准备输入。默认记忆和本地检索沿用句柄时，[只补入](../../plugins/use-ema/src/services/session-memory.ts#L131)还没送到前台的对话、回执和这次想起的原话；[换句柄](actor.md#中断与恢复)时可从[近期记录](memory.md#近期对话的选取)补入文字。显式选用 [`noMemory`](memory.md#替换角色记忆) 仍保留逻辑会话和已写消息，能沿用原句柄；遇到一次性图片或换句柄时，不从日志或旧档自动补回上轮文字。

| 交谈现场 | 上下文怎样接续 | 另行核实的事 |
| --- | --- | --- |
| Room 里，你说「读完这页陪我聊聊吧，听见就点个头」 | 她只请求点头。邀请和空回复成对提交 | Room 核验点头，空回复只说明她没说话 |
| QQ 群友问「现在方便吗？」 | 模型会话里已有邀请。她可以顾及约定，回一句「稍等」 | 原频道返回有效的消息 ID，才算发出 |
| 回到 Room | 已提交的群聊留在上文中，不作为新来信再处理 | 当前页码仍以现场为准 |

[`resolveActorContext`](../../plugins/use-ema/src/services/actor-context.ts) 按实例和[托管授权](boot.md#挂载与运行状态)确认能读哪一份生活档。**暂停或离线时，默认记忆仍能取回已授权的经历。** 她此刻是否在读书，只以[当前住处的在线现场](../../plugins/use-ema/src/services/actor-host.ts#L211)为准。没有住处时不从旧房间推断当前活动。撤销授权后不再读取这份生活档，也不按名字寻找旧安装。角色的聊天档仍在。

## 前台回合的状态机

**同一角色一次只处理一个前台回合。** [收件箱](../../packages/ema-cognition/src/input-batcher.ts#L361)按角色分别取件，[不同角色不必互等](../../packages/ema-cognition/tests/input-batcher.spec.ts#L54)。每个角色的来信、私聊和观察排在自己的前台。[外部行动](world.md#行动与回执)另有进度：群消息可能在任务结束前发出，设备草稿则等提交后才投递。

| 回合状态 | 推进条件 | 失败与并发 |
| --- | --- | --- |
| 排队 | [创建](../../plugins/use-ema/src/services/provision-persona.ts#L140)和前台回合按[所在角色库与登记身份](../../plugins/use-ema/src/services/chat-session.ts#L19)共用一条队列 | 不同角色库的同名伙伴互不等待。前一轮失败不阻塞下一轮，已取消的观察不执行 |
| 准备 | 需要[模型选取原话](memory.md#微做梦)时，宿主可以[一边找原话，一边核对或新建 Penguin 会话](../../plugins/use-ema/src/services/actor-runner.ts#L169)。[本轮输入备好后](../../packages/ema-penguin/src/llm-client.ts#L592)才打开事件流，确认空闲后由 `beforeSubmit` 复验绑定、登记引用 | 托管观察在出队时和预扣预算前复查事实；过期就退出（`expired`），不预扣也不发任务 |
| 接单 | Penguin 的 `POST /api/sessions/{id}/tasks` 成功后触发 [`PersistentSessionOptions`](../../packages/ema-penguin/src/sse-stream.ts) 的 `onSubmitted`；可选的 [`SessionHost`](../../plugins/use-ema/src/services/actor-context.ts) 以 `host.run` 成功为准 | 打开事件流和预扣预算不算接单。请求被拒，不消费[这批观察](attention.md#提交与消费) |
| 调用工具 | 调用成功不等于动作完成。角色按[世界回执](world.md#行动与回执)继续判断，例如 `started` 只表示已开始 | 工具被拒，任务仍可成功；后续断流也不撤销已生效的行动 |
| 等待结束 | Penguin 主任务的最后一次请求成功、不再调用工具，收到 `task_end` 后回到 `idle`。旧流没有任务标记时须先见本轮运行或输出。`SessionHost` 以 `completed` 为准 | [空闲不等于成功](../../packages/ema-penguin/tests/actor-limits.spec.ts#L32)。取消、重试耗尽、超时或断流留下的半句不提交，压缩摘要也不是回复 |
| 提交 | [会话复核当前日志](../../packages/ema-actor/src/session.ts#L114)，由 [`ActorStore.update`](../../packages/ema-transcript/src/store.ts) 写入进度 | 角色、Agent、重置代次不符或日志缩短就拒绝覆盖。写入失败不推进游标 |
| 释放 | 下一轮从已提交状态开始 | 客户端断开不撤销提交 |

等待模型时，[回合锁](storage.md#会话与锁)仍在。下一轮要等，记录已经发生的事不用等。

## 提交与回执

**工具权限来自当次任务。** Penguin 的 [MCP 请求](../../plugins/use-ema/src/services/actor-mcp.ts#L42)不带角色会话号。[`TurnActions.resolve`](../../packages/ema-action/src/index.ts) 按 `to` 或 `here` 选出操作；`from` 单独查回忆。宿主[核对同一会话正在执行的工具和完整参数](../../plugins/use-ema/src/services/actor-actions.ts#L68)才执行。同一轮可多次使用同一个 `here`，每个调用编号只受理一次。[任务结束，凭证失效](resources.md#生命周期表)。

| 入口 | 本地提交 | 外部确认 |
| --- | --- | --- |
| [`sendPersonaChatMessage`](../../plugins/use-ema/src/studio-chat.ts)：工坊与 Room 私聊 | 来信和答复成对提交，[未发言就记空回复](../../plugins/use-ema/tests/actor-observation.spec.ts#L701)。带编号时一并提交完成标记 | Room 可先收到[本轮选定的动作](../../plugins/use-ema/src/studio-chat.ts#L135)，台词仍须等提交 |
| [`worldTurn`](../../plugins/use-ema/src/services/world-dispatch.ts)：World 来信或延迟提醒 | [`recordWorldPost`](../../plugins/use-ema/src/services/chat-session.ts) 把首条确认和来信一起入档。同次回复的多个气泡逐条确认、逐条保存，不等回合结束。任务成功才[推进会话](../../plugins/use-ema/src/services/world-dispatch.ts#L136)，没有确认时补记来信。提醒不伪造来信 | 只认原频道的消息编号。交付结果不明时不记发言，也不自动补发 |
| [`runObservation`](../../plugins/use-ema/src/services/actor-runner.ts#L268)：常规观察、短判断、到访或呼唤 | [呼唤](perception.md#交谈与原位动作)不冒充私聊来信，可以只更新游标 | 当面发言和动作由[原页分别确认呈现](perception.md#回应与呈现)，设备草稿在提交后重新核验 |
| [`prepareWorldDelivery`](../../plugins/use-ema/src/services/chat-session.ts)：独立设备回执 | 核对发送时的会话代次，单独追加已确认的发言，不开新任务、不推进游标 | [主动联系 QQ](world.md#qq-来信与主动联系)的投递结果不明时不自动补发 |

[`runForeground`](../../plugins/use-ema/src/services/actor-runner.ts) 返回后，由发起方[提交会话进度](../../plugins/use-ema/src/services/actor-runner.ts#L240)。[事件流里看似成功的工具输出](../../plugins/use-ema/tests/actor-observation.spec.ts#L1664)不能替代原频道的回执。

**同一轮只取一次经历。** 默认记忆和本地检索按[本轮的身份、空间、来源和时刻](../../packages/ema-memory/src/cognition/projection.ts#L31)取用已经入档的行动结果。后续步骤可以[再看当前现场](../../plugins/ema-world-room-hd0/resident/service.mjs#L300)，调整篇幅时仍沿用[同一批回执](../../packages/ema-memory/src/cognition/continuous-memory.ts#L69)。任务只提交一次，[各步结果](world.md#行动与回执)由执行方分别确认。

## 游标与传输

[会话快照](#interfaces/PersonaChatSession)包含消息和可选的 [`ActorSession`](../../packages/ema-actor/src/session.ts) 游标。**逻辑 ID 标记这代角色会话，句柄指向当前模型会话**，默认是 Penguin 的 `sessionId`。换句柄时聊天和[逻辑 ID 仍沿用](../../packages/ema-actor/src/session.ts#L129)。

默认前台用[已有句柄](../../plugins/use-ema/src/services/actor-runner.ts#L207)续接 Penguin Server 会话。先[打开 SSE 事件流](../../packages/ema-penguin/src/llm-client.ts#L602)，由 `@prismshadow/amsp` 的 [`readSse`](../../packages/ema-penguin/src/llm-client.ts#L612) 分帧。EMA [确认会话空闲](../../packages/ema-penguin/src/llm-client.ts#L619)后才[通过 HTTP 提交任务](../../packages/ema-penguin/src/llm-client.ts#L640)。

[复盘](../../packages/ema-penguin/src/llm-client.ts#L273)和[压缩估算](../../packages/ema-training/src/dreamer.ts#L610)会读取 trace，前台不逐轮扫描。需要模型[选取记忆位置](memory.md#微做梦)时，[记忆读取器](../../plugins/use-ema/src/services/memory-reader.ts#L170)独立调用 `streamProjectModel`，不占用角色句柄。

| 字段 | 作用 |
| --- | --- |
| `id`、`start` | 首次成功提交时建立本代逻辑 ID 和起始位置。旧消息可以读，不把整份旧档再次送去整理 |
| `handle`、`transport`、`binding` | 最多复用一个句柄。核对项目、角色实例、Agent、重置代次、身份、模型、记忆实现、宿主类型和安装授权来源，不按频道分配 |
| `seen`、`late` | 同一绑定下，`seen` 只推进到[实际送入前台或本轮写入](../../packages/ema-actor/src/session.ts#L60)的最后一条之后，`late` 记下中间尚未送入的记录。[只换句柄](../../packages/ema-actor/tests/actor-session.spec.ts#L24)不抹掉缺口。两者都不表示收件人已读 |
| `episodes` | [已送回执与可见内容的摘要](../../packages/ema-memory/src/cognition/projection.ts#L85)，让同一份经历不重复占用上下文。两次行动即使文字相同也能区分，不必换会话 |
| `recalled` | 随提交记下已补入当前句柄的旧消息位置，换句柄时重算。`seen` 不能代替这份记录 |
| `privateFrom` | [当前句柄首次接过的本地私聊](../../packages/ema-actor/src/session.ts#L127)起点。供[对外发言前核对](memory.md#近期对话的选取)，不用于补入对话；换句柄时重新起算 |

**工坊私聊默认「跟随角色」。** 依次看[角色设置、EMA 全局设置](../../plugins/use-ema/src/services/model-catalog.ts#L28)、[当前 Penguin 项目的默认模型](../../plugins/use-ema/src/services/model-catalog.ts#L41)和目录推荐，避免交谈与观察仅因默认值不同就换句柄。你在当前账号和项目下为伙伴[保存的选择](../../plugins/use-ema/tests/chat-archive.spec.ts#L299)仍有效时优先使用；选回「跟随角色」并保存即可清除。只有选出的模型不同才因此换句柄。

**显式选用支持续接的 Codex 桥时，正常回合沿用 Penguin 句柄和同一条 Codex 原生线程。** 冷启动或压缩后历史不再匹配时另开线程。记忆选取用的目录不进角色线程。

**提示缓存（prompt cache）由模型服务管理。** [缓存命中量](../../packages/ema-penguin/src/llm-client.ts#L796)按复用的输入 token 计。沿用句柄不保证命中，命中也不能证明是哪次会话。[测试报告](../../packages/ema/tests/e2e/behavioral-harness.spec.ts#L79)中输入用量缺失或为零时，命中率记为 `null`；有输入且确认零命中才记 `0`。[独立桥实验](../CONTINUOUS-MEMORY.md#L233)分列角色请求和含选取的整轮。

宿主只把[本轮获准的工具](../../plugins/use-ema/src/services/actor-runner.ts#L114)挂到[实际接通的模型会话](../../packages/ema-actor/src/session.ts#L106)。任务结束时[撤下引用并等待在途调用](../../packages/ema-actor/src/session.ts#L111)。换对象或地点不必换句柄，但[工具说明的摘要](../../plugins/use-ema/src/services/actor-context.ts#L158)改变时即使名称没变也会[重新连接](../../plugins/use-ema/tests/actor-mcp-config.spec.ts#L50)。

**普通回合先取下句柄，提交后再写回。** [`runForeground`](../../plugins/use-ema/src/services/actor-runner.ts) 通过预检后、复用前从存档中取下句柄，防止下次接上未提交的内容。[`runActorSession`](../../packages/ema-actor/src/session.ts) 的结果成功提交才写回，有无台词都一样。

**一次性材料用独立的模型会话。** 例如获准私有取景、附带原图或含本地路径、文件内容、转写的附件。宿主不传旧句柄，成功提交仍更新同一份日志和游标，但[不保存这次的句柄](../../packages/ema-actor/tests/actor-session.spec.ts#L91)。这不代表服务端历史已删除。

## 回执与重置交错

来信和第一句回复写到第 9、10 条，设备确认写到第 11 条，第二句回复写到第 12 条，另一条设备确认写到第 13 条。**日志已有 13 条，前台只到第 12 条。** 提交时 `seen = 12`，第 11 条记在 `late`。下轮沿用句柄时，[`unseen`](../../packages/ema-cognition/src/evidence.ts) 把第 11、13 条列为候选。[没送入前台的记录](../../packages/ema-actor/tests/actor-session.spec.ts#L8)仍可留给下一轮。

聊天重置也要排队。[`resetPersonaChatState`](../../plugins/use-ema/src/services/chat-session.ts) 写入新的 `resetId`，清除游标。下一次成功提交建立新的逻辑 ID。旧设备回执不能跨代写入，旧编号不能取回已清除的答复或重开同一轮。重置不清空全部历史归档。

## 中断与恢复

**恢复模型会话不重发消息，也不重做动作。**

- **预检未通过。** 宿主[取消本轮尚未完成的选取](../../plugins/use-ema/tests/actor-observation.spec.ts#L1141)，保留原句柄。若已新建会话、尚在等原话，尝试[回收这个空会话](../../packages/ema-penguin/tests/actor-limits.spec.ts#L79)。开始打开事件流后就不再假定会话未用。
- **发任务前，Penguin [报告旧会话不存在](../../packages/ema-penguin/src/llm-client.ts#L487)（404）。** 宿主的 Penguin 客户端[新建会话](../../packages/ema-penguin/src/llm-client.ts#L504)，前台从同一批记录准备输入。能[带齐原话](../../plugins/use-ema/tests/actor-observation.spec.ts#L2056)就直接用，否则沿用本轮的选取结果，不会重复发起选取或角色任务。会话忙碌或网络临时故障时不另开会话。
- **任务已发起但未提交。** 请求结果不明、接单后断流或本地写入失败，下一轮从已入档的记录接起，不复用这次的句柄。旧任务不能借它调用新工具。

**回复 QQ 时断流。** 群友问「现在方便吗？」QQ 确认了「稍等」，第二句「我马上来」的回执丢失，随后任务中断。此时[来信和「稍等」已入档](../../plugins/use-ema/tests/world-dispatch.spec.ts#L67)，游标没有推进。不能把第二句记成她说过的话，也不能据此断定群友没收到。

交给 World 前，[收件箱先停用自动重试](../../plugins/use-ema/src/services/world-dispatch.ts#L78)。任务失败时，同批发言和动作都未交出，或都在[发送前](../../plugins/use-ema/tests/world-dispatch.spec.ts#L140)、[执行前](../../plugins/use-ema/src/services/companion-runtime.ts#L263)被明确拒绝，来信才可重新排队。只要有一项已生效或结果不明，就不自动重放。见[停机与恢复的边界](storage.md#世界与适配器)。

**私聊断线。** [`privateTurn`](../../plugins/use-ema/src/module.ts) 按[角色、项目、来源和回合编号](storage.md#私聊回执与重试)查回已提交的答复。重发时核对去掉首尾空白的正文。换正文会[报冲突](../../plugins/use-ema/src/services/turn-receipts.ts#L39)；只改附件字段仍取原答复，不会重新看图。只有认领记录时不自动重做，旧式无编号请求不保证防重。

- **工坊。** 点击「核对并重试上条」，[`submit`](../../plugins/ema-studio/studio/chat.ts) 沿用原编号和原请求，不重跑已提交的任务或朗读。直接再发会开启新一轮。
- **配对房间。** 同一页面已收到动作，随后却[查不到该编号](../../plugins/ema-world-room/runtime/client/boot.mjs#L425)，就按结果不明处理，不再补发来信。
- **独立前台。** 无论是否共享现场，页面仍活跃时只核对[当前这次交谈的编号](../../plugins/ema-world-room/workbenches/room/ui/bridge.mjs#L49)。查回的结果只含文字，查不到也不重发。

Room 客户端 [`deliverTurn`](../../packages/ema-world/src/turn-delivery.ts) 以成功、编号匹配且 `say` 为字符串的回执确认答复。空串表示沉默。她只选了点头时，[前台 Room](../../plugins/ema-world-room/tests/packages.test.mjs#L57) 只显示点头，不把动作念出来。先有动作、随后任务失败，仍不能把缺失的台词算作沉默。
