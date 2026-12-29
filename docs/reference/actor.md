# Actor Session

**Actor Session 是一个角色接续交谈、观察和行动的前台会话。** 她从房间转到群聊，先前的约定和对话进度仍属于她。

[来源](world.md#事件与来信)标明事情发生在哪里，不授予访问或发信权限。若连角色本人也不能接触另一方的经历，须分成独立的 Actor。

## 任务与回复

[工坊、Room 和 QQ 的来信](world.md#事件与来信)和[注意力](attention.md#从感知到行动)提出的观察按角色排队。**一轮**从收到处理请求开始，到宿主提交结果或放弃为止。

**任务（Task）**是宿主交给模型的一次处理请求，**回复**是角色决定说给对方的话。角色可多次调用工具，也可以不回复。

朋友去接电话时，她可以在上文里留一句「等她回来，再一起读完这页」。这句[私语](memory.md#角色的私有表达)是她此刻表达的想法（OS）。不需要工具、固定格式或老师 Ema 在场，也不要求每轮都写。

- **发言。** 用 [`post({to, messages})`](#http:角色的对外发言) 决定[向谁说什么](world.md#行动与回执)。任务结束时的普通文字不会自动送出。
- **行动。** 用 [`act({choice})`](#http:现场行动与回忆) 选择具体行动。她可以只请求[点头](../../packages/use-ema/src/services/room-turn.ts#L36)；`queued` 表示受理，执行仍要由 [Room 核验](world.md#行动与回执)。
- **回忆。** 本轮有[记忆来源 `from`](../../packages/use-ema/src/services/actor-runner.ts#L139) 时，角色可以用 [`recall({from, query})`](#http:现场行动与回忆) [查找自己的经历](memory.md#近期对话的选取)。即使本轮没有收件对象，她[仍能回想和行动](../../packages/use-ema/tests/actor-mcp-session.spec.ts#L125)。

**提交**把本轮能确认的记录和处理进度一起写入本地会话。私聊正常结束时可以提交空回复；断流留下的半句话或空文本不算沉默。

## 换了现场如何接续

**换了现场，仍可沿用原来的模型会话。** [Room 私聊、一次观察和 QQ 来信](../../packages/use-ema/tests/actor-observation.spec.ts#L1448)是三个任务。绑定不变、原会话空闲可用时，默认交给同一个 Penguin 会话。每次带上当前现场和许可，[默认记忆](memory.md#替换角色记忆)从旧档[只补入](../../packages/use-ema/src/services/session-memory.ts#L119)新增对话、迟到的回执和[这次想起的原话](memory.md#微做梦)。新会话从[近期记录](memory.md#近期对话的选取)接起。

| 交谈现场 | 上下文怎样接续 | 另行核实的事 |
| --- | --- | --- |
| Room 里，你说「读完这页陪我聊聊吧，听见就点个头」 | 她只请求点头。邀请和空回复成对提交 | Room 核验点头，空回复只说明她没说话 |
| QQ 群友问「现在方便吗？」 | 模型会话里已有邀请。她可以顾及约定，回一句「稍等」 | 原频道返回有效的消息 ID，才算发出 |
| 回到 Room | 已提交的群聊留在上文中，不作为新来信再处理 | 当前页码仍以现场为准 |

[`resolveActorContext`](../../packages/use-ema/src/services/actor-context.ts) 按实例和[托管授权](boot.md#挂载与运行状态)确认能读哪一份生活档。**暂停或离线时，默认记忆仍能取回已授权的经历。** 她此刻是否在读书，只以[在线时的现场](../../packages/use-ema/src/services/actor-host.ts#L154)为准。撤销授权后不再读取这份生活档，也不按名字寻找旧安装。角色的聊天档仍在。

## 前台回合的状态机

**同一角色一次只处理一个前台回合。** 每次提交更新会话游标。[外部行动](world.md#行动与回执)有自己的进度：群消息可能在任务结束前发出，设备草稿则等提交后才投递。

| 回合状态 | 推进条件 | 失败与并发 |
| --- | --- | --- |
| 排队 | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 等待该角色的执行权 | 前一轮失败不阻塞下一轮。轮到已取消的观察时直接退出 |
| 准备 | 需要[微做梦](memory.md#微做梦)时，宿主可以[一边找原话，一边核对或新建 Penguin 会话](../../packages/use-ema/src/services/actor-runner.ts#L194)。[本轮输入备好后](../../packages/ema/src/cognition/llm-client.ts#L619)才打开事件流，确认空闲后由 `beforeSubmit` 复验绑定、登记引用 | 托管观察在出队时和预扣预算前复查事实；过期就退出（`expired`），不预扣也不发任务 |
| 接单 | Penguin 的 `POST /api/sessions/{id}/tasks` 成功后触发 [`PersistentSessionOptions`](../../packages/ema/src/cognition/sse-stream.ts) 的 `onSubmitted`；可选的 [`SessionHost`](../../packages/use-ema/src/services/actor-context.ts) 以 `host.run` 成功为准 | 打开事件流和预扣预算不算接单。请求被拒，不消费[这批观察](attention.md#提交与消费) |
| 调用工具 | 每次调用的结果交回同一任务，角色可继续判断 | 工具被拒，任务仍可成功；后续断流也不撤销已生效的行动 |
| 等待结束 | Penguin 主任务的最后一次请求成功、不再调用工具，收到 `task_end` 后回到 `idle`。旧流没有任务标记时须先见本轮运行或输出。`SessionHost` 以 `completed` 为准 | [空闲不等于成功](../../packages/ema/tests/actor-limits.spec.ts#L81)。取消、重试耗尽、超时或断流留下的半句不提交，压缩摘要也不是回复 |
| 提交 | [`ActorStore.update`](../../packages/ema/src/actor-store.ts) 合并期间收到的消息，再写入本轮记录和游标 | 角色、Agent、重置代次不符或日志缩短就拒绝覆盖。写入失败不推进游标 |
| 释放 | 下一轮从已提交状态开始 | 客户端断开不撤销提交 |

等待模型时，[回合锁](storage.md#会话与锁)仍在，聊天档可独立写入设备回执。

## 提交与回执

**工具权限来自当次任务。** [`ActorActions.call`](../../packages/use-ema/src/services/actor-actions.ts) 核对本轮提供的引用、同一 Penguin 会话主任务正在执行的工具及参数。每个调用编号在本轮最多执行一次，[任务一结束，引用就失效](resources.md#生命周期表)。

| 入口 | 本地提交 | 外部确认 |
| --- | --- | --- |
| [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts)：工坊与 Room 私聊 | 来信和答复成对提交，[未发言就记空回复](../../packages/use-ema/tests/actor-observation.spec.ts#L580)。带编号时一并提交完成标记 | Room 可先收到[本轮选定的动作](../../packages/use-ema/src/studio-chat.ts#L160)，台词仍须等提交 |
| [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts)：World 来信、延迟或空闲唤醒 | 来信[逐条保留署名](../../packages/use-ema/src/services/world-dispatch.ts#L50)，连同原频道确认的发言和游标提交。唤醒不伪造来信 | 首条确认或已交出但结果不明，都要[通知输入队列](../../packages/use-ema/src/services/world-dispatch.ts#L99) |
| [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts)：到访、变化或定时观察 | 不补来信，可以只更新游标 | [当面发言](../../packages/use-ema/tests/actor-observation.spec.ts#L1566)由原客户端确认展示，设备草稿在提交后重新核验 |
| [`prepareWorldDelivery`](../../packages/use-ema/src/services/chat-session.ts)：设备回执 | 核对发送时的会话代次，单独追加已确认的发言，不开新任务、不推进游标 | [主动联系 QQ](world.md#qq-来信与主动联系)的投递结果不明时不自动补发 |

[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 把任务结果交给发起方提交。宿主按世界、频道和平台消息编号去重，[事件流里看似成功的工具输出](../../packages/use-ema/tests/actor-observation.spec.ts#L1523)不作发送凭证。

**同一轮只取一次经历。** 默认记忆和本地检索按[本轮的身份、空间、来源和时刻](../../packages/ema/src/cognition/actor-turn.ts#L91)取用已经入档的行动结果。后续步骤可以[更新可选动作](../../packages/use-ema/src/services/actor-runner.ts#L45)，调整篇幅时仍沿用[同一批回执](../../packages/ema/src/cognition/continuous-memory.ts#L69)。任务只提交一次，[各步结果](world.md#行动与回执)由执行方分别确认。

[姿态](../../packages/ema/runtime/actor/contact.mjs#L146)只能按当前现场确认。Room 在[整句台词显示完毕](../../scripts/expression/room/tests/room-visit.test.mjs#L242)后，送回原编号和当时的现场版本。即使下一轮已开始，原客户端在有效期内[确认了上一句](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L262)，也只在原来那一轮的最后一步记一次。

## 游标与传输

[会话快照](#interfaces/PersonaChatSession)包含消息和可选的 [`ActorSession`](../../packages/ema/src/cognition/actor-session.ts) 游标。**逻辑 ID 标记这代角色会话，句柄指向当前模型会话**，默认是 Penguin 的 `sessionId`。换句柄时聊天和[逻辑 ID 仍沿用](../../packages/ema/src/cognition/actor-session.ts#L88)。

| 字段 | 作用 |
| --- | --- |
| `id`、`start` | 首次成功提交时建立本代逻辑 ID 和起始位置。旧消息可以读，不把整份旧档再次送去整理 |
| `handle`、`transport`、`binding` | 最多复用一个句柄。核对项目、角色实例、Agent、重置代次、身份、模型、记忆实现、宿主类型和安装授权来源，不按频道分配 |
| `seen`、`late` | `seen` 是提交后日志的长度，`late` 标记已经写入但本轮尚未见到的区间。两者都不表示收件人已读 |
| `episodes` | [已送活动片段的摘要](../../packages/ema/src/cognition/actor-turn.ts#L152)，用于省去重复内容，不存回执正文。片段变化不需要换句柄 |
| `recalled` | 随提交记下已补入当前句柄的旧消息位置，换句柄时重算。`seen` 不能代替这份记录 |
| `privateFrom` | [当前句柄首次接过的本地私聊](../../packages/ema/src/cognition/actor-session.ts#L86)起点。供[对外发言前核对](memory.md#近期对话的选取)，不用于补入对话；换句柄时重新起算 |

**工坊私聊默认「跟随角色」。** 依次看[角色设置、EMA 全局设置](../../packages/use-ema/src/services/model-catalog.ts#L28)、[当前 Penguin 项目的默认模型](../../packages/use-ema/src/services/model-catalog.ts#L41)和目录推荐，避免交谈与观察仅因默认值不同就换句柄。你在当前账号和项目下为伙伴[保存的选择](../../packages/use-ema/tests/chat-archive.spec.ts#L340)仍有效时优先使用；选回「跟随角色」并保存即可清除。只有选出的模型不同才因此换句柄。

**显式选用支持续接的 Codex 桥时，正常回合沿用 Penguin 句柄和同一条 Codex 原生线程。** 冷启动或压缩后历史不再匹配时另开线程。[微做梦](memory.md#微做梦)的选取请求独立，目录不进角色线程。

**提示缓存（prompt cache）由模型服务管理。** [缓存命中量](../../packages/ema/src/cognition/llm-client.ts#L823)按复用的输入 token 计。沿用句柄不保证命中，命中也不能证明是哪次会话。[测试报告](../../packages/ema/tests/native-dialogue.spec.ts#L254)中输入用量缺失或为零时，命中率记为 `null`；有输入且确认零命中才记 `0`。[独立桥实验](../CONTINUOUS-MEMORY.md#L231)分列角色请求和含选取的整轮。

换了交谈对象或地点，只换本轮可用的引用。[工具说明的摘要](../../packages/use-ema/src/services/actor-context.ts#L142)也参与会话绑定，说明改变时即使名称没变，也会[重新连接一次](../../packages/use-ema/tests/actor-mcp-config.spec.ts#L38)。

**普通回合先取下句柄，提交后再写回。** [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 通过预检后、复用前从存档中取下句柄，防止下次接上未提交的内容。[`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 的结果成功提交才写回，有无台词都一样。

**一次性材料用独立的模型会话。** 例如获准私有取景、附带原图或含本地路径、文件内容、转写的附件。宿主不传旧句柄，成功提交仍更新同一份日志和游标，但[不保存这次的句柄](../../packages/ema/tests/actor-session.spec.ts#L135)。这不代表服务端历史已删除。

## 回执与重置交错

角色已处理 8 条记录。推理时，设备确认的消息写到第 9 条；前台随后把来信和答复写到第 10、11 条。此时 `seen = 11`。按零起点计数，第 9 条属于模型还没见过的 `late = [8, 9)`。下一轮复用句柄时，[`unseen`](../../packages/ema/src/cognition/actor-session.ts) 只把这条确认补进候选。

聊天重置也要排队。[`resetPersonaChatState`](../../packages/use-ema/src/services/chat-session.ts) 写入新的 `resetId`，清除游标。下一次成功提交建立新的逻辑 ID。旧设备回执不能跨代写入，旧编号不能取回已清除的答复或重开同一轮。重置不清空全部历史归档。

## 中断与恢复

**恢复模型会话不重发消息，也不重做动作。**

- **预检未通过。** 宿主[取消本轮尚未完成的选取](../../packages/use-ema/tests/actor-observation.spec.ts#L1015)，保留原句柄。若已新建会话、尚在等原话，尝试[回收这个空会话](../../packages/ema/tests/actor-limits.spec.ts#L113)。开始打开事件流后就不再假定会话未用。
- **旧会话返回 404。** [`PenguinServerLLMClient.runInPersistentSession`](../../packages/ema/src/cognition/llm-client.ts) 新建会话，从同一快照恢复。能[带齐原话](../../packages/use-ema/tests/actor-observation.spec.ts#L1937)就直接用，否则按原规则选取。选取不发第二次，角色任务也只发一次。忙碌或临时网络故障不触发重建。
- **任务已发起但未提交。** 请求结果不明、接单后断流或本地写入失败，下一轮从已提交记录接起，不复用这次的句柄。旧任务不能借它调用新工具。

**回复 QQ 时断流。** 请求未交给 World 或全部被明确拦截（`blocked`），这批来信[可以重新排队](../../packages/use-ema/tests/actor-observation.spec.ts#L232)。只要有一条获平台确认，或交出后结果不明，[输入队列](../../packages/ema/src/input-batcher.ts#L360)就停止自动重试，等本轮[收尾时才标记这批来信已完成](../../packages/ema/src/input-batcher.ts#L528)。标记写入前若进程崩溃，[仍可能重试](storage.md#世界与适配器)。

例如，QQ 确认了「稍等」，第二句「我马上来」的回执丢失，随后模型断流。若聊天未重置，宿主[单独保存来信和「稍等」](../../packages/use-ema/src/services/world-dispatch.ts#L115)，不推进游标，不把第二句记成承诺。若是[由活动调度发起的联系](../../packages/use-ema/tests/world-dispatch.spec.ts#L48)，首条确认仍计入联系间隔和履约记录，任务失败原因另记。

**私聊断线。** [`privateTurn`](../../packages/use-ema/src/module.ts) 按[原请求的编号和来源](storage.md#私聊回执与重试)查回已提交的答复。只有认领记录时不自动重做，旧式无编号请求不保证防重。

- **工坊。** 点击「核对并重试上条」，[`submit`](../../packages/use-ema/studio/chat.ts) 沿用原编号和原请求，不重跑已提交的任务或朗读。直接再发会开启新一轮。
- **配对房间。** 同一页面已收到动作，随后却[查不到该编号](../../scripts/expression/room/client/boot.mjs#L447)，就按结果不明处理，不再补发来信。
- **独立前台。** 共享现场的页面仍活跃时，只核对[尚未结束的本轮编号](../../packages/ema-world-room/workbenches/room/ui/bridge.mjs#L43)。查回的结果只含文字，查不到也不重发。

Room 客户端 [`deliverTurn`](../../packages/ema/src/turn-delivery.ts) 以成功、编号匹配且 `say` 为字符串的回执确认答复。空串表示沉默。她只选了点头时，[前台 Room](../../packages/ema-world-room/tests/packages.test.mjs#L54) 只显示点头，不把动作念出来。先有动作、随后任务失败，仍不能把缺失的台词算作沉默。
