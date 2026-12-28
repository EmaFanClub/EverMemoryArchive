# Actor Session

**Actor Session 是一个角色接续交谈、观察和行动的前台会话。** 角色从房间转到群聊，先前的约定仍是她的经历。宿主按角色保存对话和处理进度，不为每个聊天窗口另起一份。

**来源标明事情发生在哪里，不授予访问权。** 群里的人不会因此看到房间实况，角色也不会因此获得发信权限。若安全要求连角色本人也不能接触另一方的经历，须分别创建独立的 Actor。

## 任务与回复

**一轮**从角色收到处理请求开始，到宿主记录结果或放弃本轮为止。[工坊、Room 和 QQ 的来信](world.md#事件与来信)按角色排队。没有来信时，[注意力](attention.md#从感知到行动)也可以提出一次观察。

**任务（Task）**是宿主交给模型的一次处理请求，**回复**是角色决定说给对方的话。一次任务可以多次调用工具，也可以没有回复。

**角色的表达先属于她自己。** 朋友去接电话时，她可以在自己的上文里留一句「等她回来，再一起读完这页」。这样的[私语](memory.md#角色的私有表达)叫 OS。没有老师 Ema 旁观也一样，不必调用工具、遵循固定格式或每轮都写字。

- **发言。** 用 [`post({to, messages})`](http.md#角色的对外发言) 决定[向谁说什么](world.md#行动与回执)。任务结束时的普通文字不会自动送出。
- **行动。** 用 [`act({choice})`](http.md#现场行动与回忆) 选择一项具体行动。例如，她可以只请求[点头](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/room-turn.ts#L36)，不说一句话。`queued` 只表示请求已受理，是否执行由 [Room 核验](world.md#行动与回执)。
- **回忆。** 记不清约定时，用 [`recall({from, query})`](http.md#现场行动与回忆) [查找自己的经历](memory.md#近期对话的选取)。即使本轮没有收件对象，她[仍能回想和行动](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-mcp-session.spec.ts#L125)。

**提交**是宿主把本轮能确认的记录和处理进度一起写入本地会话。私聊任务正常结束而没有发言，可以提交空回复。断流留下的空文本不算沉默。

## 换了现场如何接续

**换了现场，普通回合仍可沿用同一个模型会话。** [Room 私聊、一次观察和 QQ 来信](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1373)是三个任务。默认入口下，只要绑定不变、原会话空闲可用，宿主就把它们交给同一个 Penguin 会话。每次仍要交代当前现场和许可；从旧档[只补入](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L183)新增对话、迟到的回执和[这次想起的原话](memory.md#微做梦)。需要新会话时，从角色自己的[近期记录](memory.md#近期对话的选取)接起。

| 交谈现场 | 上下文怎样接续 | 另行核实的事 |
| --- | --- | --- |
| Room 里，你说「读完这页陪我聊聊吧，听见就点个头」 | 她只请求点头。邀请和空回复成对提交 | 点头由 Room 核验。空回复只说明她没说话 |
| QQ 群里有人问「现在方便吗？」 | 模型会话里已有邀请，宿主不再发送一遍。她可以顾及约定，回一句「稍等」 | 原频道返回有效的消息 ID，才把「稍等」记为已发送 |
| 回到 Room | 已提交的群聊留在上文中，不作为新来信再处理 | 当前读到哪一页要看房间实况，不能从先前的邀请推断 |

**角色可用的现场快照取决于安装授权与在线状态。** 准备本轮输入时，[`resolveActorContext`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L114) 核对实例、绑定和[托管状态](boot.md#挂载与运行状态)。角色在线时，回复 QQ 也可参考自己的有效现场快照。暂停或离线时，先前的经历仍可供参考，但不把旧快照当作当前现场。托管授权撤销后，宿主不再读取原绑定的生活档，也不回退到旧的独立安装。角色自己的聊天档仍在。

## 前台回合的状态机

**同一角色一次只处理一个前台回合。** 长期会话用游标标记处理进度。单轮任务与外部效果各自推进，因此群消息可能在任务结束前就已发出。

```
长期会话    无游标 → 首次提交建立一代 → 后续提交更新同一游标
            显式重置聊天 → 清除游标 → 下次提交建立新一代
单个回合    排队 → 准备 → 等接单 → 执行 Task → 待提交 → 已提交 → 释放
            提交前失败或取消 → 不推进已处理位置 → 释放
外部效果    任务中请求发帖 → 平台可以在任务结束前确认发送
            选定点头 → Room 可在台词提交前核验 → 执行或拒绝
            主动联系草稿 → 本轮提交后使用设备 → 已发送、已取消或结果不明
```

| 回合状态 | 推进条件 | 失败与并发 |
| --- | --- | --- |
| 排队 | [`enqueueCompanionTurn`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L30) 接收请求，取得同一角色的执行权才开始准备 | 前一轮失败不阻塞下一轮。排队中的观察若已取消，轮到它时直接退出 |
| 准备 | 文字来信需要[微做梦](memory.md#微做梦)时，宿主可以[一边找原话，一边核对或新建 Penguin 会话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L172)。[本轮输入备好后](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/llm-client.ts#L619)才打开事件流，确认会话空闲，再由 `beforeSubmit` 复验绑定、登记可用的引用 | 托管观察在出队时和预算预扣前复查事实；过期就以 `expired` 退出，不预扣也不发任务 |
| 等接单 | 默认由 Penguin 接单，`POST /api/sessions/{id}/tasks` 成功返回后触发 [`PersistentSessionOptions`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/sse-stream.ts#L80) 的 `onSubmitted`。此时[选中的变化](attention.md#提交与消费)可触发后台联想。使用可选的 [`SessionHost`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L110) 时以 `host.run` 成功为准 | 打开事件流和预算预扣都不算接单。请求被拒，注意力不消费这批观察 |
| 执行中，调用工具 | 角色选择操作，执行方把拒绝、排队、开始或完成等结果交回同一任务，角色可以接着判断 | 工具拒绝不等于任务失败；已发生的效果不因后续断流而撤销 |
| 执行中，等待结束 | Penguin 主任务的最后一次请求成功且不再调用工具，收到 `task_end` 后回到 `idle`。没有任务标记的旧事件流须先见到本轮运行或输出，再回到 `idle`。可选的 `SessionHost` 以 `completed` 为准 | [空闲不等于成功](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-limits.spec.ts#L81)。取消、重试耗尽、超时或提前断流留下的半句不提交。上下文压缩的摘要也不是回复 |
| 待提交 | [`ActorStore.update`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L489) 先合并任务执行期间到达的消息，再将本轮记录和游标一起提交 | 角色、Agent、重置代次不符或日志缩短就拒绝覆盖。写入失败不推进已处理位置 |
| 已提交 | 入口收尾并释放执行权，下一轮从已提交状态开始 | 此后即使客户端断开，也不会把这次提交改回未完成 |

**前台排队不等于锁住聊天记录。** 不同宿主实例通过 [`.actor-turn.sqlite`](storage.md#会话与锁) 协调同一角色的执行权。等待模型时不占用 `actor.sqlite` 的写事务，设备可以独立写入回执。

## 提交与回执

**工具的权限来自当前任务，不来自 HTTP 连接。** [`ActorActions.call`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-actions.ts#L94) 先核对本轮提供的引用，再确认同一 Penguin 会话的主任务正在执行相应工具、参数一致。每个调用编号在本轮最多执行一次。[任务一结束，引用就失效](resources.md#生命周期表)。

| 入口 | 本地提交 | 外部确认 |
| --- | --- | --- |
| [`sendPersonaChatMessage`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/studio-chat.ts#L69) 处理工坊与 Room 的私聊 | 来信和 `post` 选定的答复成对提交；[未发言就记空回复](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L545)。有回合编号时，完成标记与这对消息、游标一起提交 | Room 先收到[本轮选定的动作](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/studio-chat.ts#L160)时，仍须核验现场。看到点头不代表答复已经提交 |
| [`worldTurn`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/world-dispatch.ts#L61) 处理 World 来信、延迟或空闲唤醒 | 正常结束时，来信[逐条保留署名](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/world-dispatch.ts#L52)，连同原频道确认的发言和游标一起提交。唤醒不伪造来信 | 宿主收到首条确认或得知发送结果不明，就[通知输入队列](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/world-dispatch.ts#L98)。停止重试不等于确认发送 |
| [`runObservation`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L276) 处理来访、变化或定时观察 | 不补来信，可以只更新游标 | [当面发言](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1498)须由原客户端确认展示；设备草稿在提交后还要重新核验 |
| [`prepareWorldDelivery`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L181) 返回的回调收到设备确认 | 核对发送时的会话代次，单独追加已确认的发言，不开启新任务，不推进前台游标 | [主动联系 QQ](world.md#qq-来信与主动联系)时，设备投递结果不明不自动补发 |

[`runForeground`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L90) 将任务结果交给发起方提交。宿主按世界、频道和平台消息编号去重。[事件流里看似成功的工具输出](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1453)不能替代发送回执，[角色的私语](memory.md#角色的私有表达)也不算对外发言。

## 游标与传输

宿主读到的[会话快照](interfaces/PersonaChatSession.md)包含消息和可选的 [`ActorSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L7) 游标。**EMA 的逻辑 ID 标记这代角色会话；默认传输下，句柄是 Penguin 的 `sessionId`。** 换句柄不重置聊天，[逻辑 ID 仍沿用](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L83)。

| 字段 | 作用 |
| --- | --- |
| `id`、`start` | 首次成功提交时建立本代逻辑 ID 和起始位置。旧消息可以读，不把整份旧档再次送去整理 |
| `handle`、`transport`、`binding` | 最多保留一个可复用句柄。核对项目、角色实例与 Agent、重置代次、身份与模型、宿主类型和安装授权来源，不按世界或频道分配句柄 |
| `seen`、`late` | `seen` 是提交后日志的长度，`late` 标记已经写入但本轮尚未见到的区间。两者都不表示收件人已读 |
| `episodes` | 已提供的生活片段摘要。复用时可省去相同的片段；内容变化不会迫使角色更换句柄 |
| `recalled` | 当前句柄已带回的旧消息位置。只记确实放入上文、随后成功提交的记录，不能只凭 `seen` 推定她已收到。换句柄时重新计算 |

**工坊里的角色私聊默认「跟随角色」。** 未手动选模型时，默认入口依次查[角色设置、EMA 全局设置](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/model-catalog.ts#L28)和[当前 Penguin 项目的默认模型](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/model-catalog.ts#L41)，再考虑目录推荐。这样不会仅因目录推荐与项目默认不同，就在交谈和观察之间换句柄。当前账号在这个项目里为该伙伴[保存的选择](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/chat-archive.spec.ts#L340)仍有效时会覆盖默认值。选回「跟随角色」并保存即可清除覆盖。实际模型变了，换句柄，不清空聊天。

**显式选用支持续接的 Codex 桥时，正常回合沿用 Penguin 句柄和同一条 Codex 原生线程。** 桥按会话管理线程。冷启动或压缩后历史不再匹配时，另开线程。[微做梦](memory.md#微做梦)需要模型选取原话时另发请求，不把目录送进角色线程。

**提示缓存（prompt cache）由模型服务管理。** 会话游标记录送过什么，[缓存命中量](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/llm-client.ts#L823)记录这次有多少输入 token 被复用。沿用句柄不保证命中，命中也不能证明是哪次会话。[测试报告](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/native-dialogue.spec.ts#L254)中，输入用量缺失或总量为零时，命中率记为 `null`；有输入、确认零命中才记为 `0`。[独立桥实验](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L231)分别统计角色请求和含选取的整轮。

**工具和现场分开。** 换了交谈对象、走到别处，改变的是本轮可用的引用，不必重新登记工具。宿主把[工具说明的摘要](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L167)计入模型会话的绑定。工具说明改变时，即使名称没变，也会[重新连接一次](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-mcp-config.spec.ts#L38)，沿用原来的逻辑 ID 和聊天记录。

**普通回合。** 模型可能已经收到任务，宿主却没收到应答。为免下次接上未提交的对话，[`runForeground`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L90) 在预检通过后、复用前从存档移除句柄，保留逻辑 ID、已处理位置和对话。只有 [`runActorSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L58) 的结果成功提交，存档才重新记下句柄。成功但没有台词也一样。

**带有一次性材料的回合单独使用模型会话。** 例如，本轮获准使用私有取景工具、附带原图，或附件带有本地路径、文件内容或转写。宿主不传入旧句柄，成功提交时仍更新同一份日志和游标，但[不保存这次的句柄](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-session.spec.ts#L135)。下一轮从已提交的记录接续。不保留句柄不代表服务端历史已被删除。

## 回执与重置交错

从角色已处理的 8 条记录开始。推理时，设备确认了先前发出的消息，写入第 9 条；前台随后提交来信和答复，写入第 10、11 条。此时 `seen = 11`，但模型还没见过第 9 条。宿主从零开始计数，用 `late = [8, 9)` 标出它。下一轮复用句柄时，[`unseen`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L50) 让这条确认进入候选，不重送第 10、11 条。

正常的聊天重置也要排队。[`resetPersonaChatState`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L192) 写入新的 `resetId`，下一次成功提交才建立新的逻辑 ID。旧代设备回执不能写入新一代，旧编号也不能取回已清除的答复或重开同一轮。重置聊天不会清空全部历史归档。

## 中断与恢复

**恢复模型会话本身不重发消息，也不重做动作。** 中断发生的时机决定了下一轮能否沿用原会话。

- **预检未通过。** 会话准备失败，宿主[取消本轮尚未完成的选取](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L939)，保留原句柄。若等原话时已新建会话，但本轮输入还没备好就中断，宿主尝试[回收这个空会话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-limits.spec.ts#L113)。一旦开始打开事件流，即使还没发送任务，也不再假定会话未用。
- **查询旧会话返回 404。** [`PenguinServerLLMClient.runInPersistentSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/llm-client.ts#L490) 确认句柄已失效后新建会话。宿主从同一份快照恢复：已确认能[带齐原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1858)就用这份完整输入，否则按原规则选取，不补发第二次选取请求。角色任务仍只发一次。忙碌或临时网络故障不触发这条路径。
- **任务已发起但未提交。** 请求结果不明、接单后超时断流或本地写入失败时，下一轮从已提交记录接起，不复用这次的句柄。旧任务不能借它调用下一轮的工具。

**回复 QQ 时断流。** 如果发送请求还没交给 World，或交出的请求都被明确拦截（`blocked`），这批来信[可以重新排队](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L203)。只要有一条已确认或交出后结果不明，[输入队列](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/input-batcher.ts#L318)就会在收尾时把这批来信标为完成，避免重发。若进程在标记写入前崩溃，原批次[仍可能重试](storage.md#世界与适配器)。

例如，QQ 确认了「稍等」，第二句「我马上来」的回执丢失，随后模型断流。若聊天未重置，宿主[单独保存来信和「稍等」](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/world-dispatch.ts#L114)，不推进失败回合的游标，也不把第二句记成已发出的承诺。

**私聊断线。** [`privateTurn`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/module.ts#L655) 按角色、来源、项目和回合编号核对[私聊回执](storage.md#私聊回执与重试)。首次发送先占号，再执行任务。占号不等于完成：同号重试只能取回已提交的答复，失败或结果不明时不会自动重做。未带编号的兼容请求没有这项去重保障。

- **工坊里的角色私聊。** 发送结果未确认时，点击「核对并重试上条」，[`submit`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/chat.ts#L241) 沿用原编号和原请求。已提交就取回答复，不重跑任务或朗读。直接发送相同文字会开启新一轮。
- **配对房间。** 同一页面已收到动作，随后却[查不到该编号](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/client/boot.mjs#L447)，就按结果不明处理，不再补发来信。
- **独立前台。** 共享现场的页面仍活跃时，只核对[尚未结束的本轮编号](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/workbenches/room/ui/bridge.mjs#L43)。查回的结果只含文字，查不到也不重发。

**动作不能代替答复回执。** Room 客户端 [`deliverTurn`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/turn-delivery.ts#L17) 只把成功、编号匹配且 `say` 为字符串的回执认作完成。空串表示没有台词。例如，她选了点头但没说话，[前台 Room](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/tests/packages.test.mjs#L54) 只显示点头，不把动作描述念出来。若先收到动作，任务却失败了，不能把缺失的台词算作沉默。
