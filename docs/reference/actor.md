# Actor Session

**Actor Session 是同一个角色连续处理来信和现场观察的前台会话。** 它由一份已提交的聊天日志和一个前台游标组成。日志记下哪些对话已经成立，游标标明处理到了哪里、下一次能否接着用上次的模型会话。角色换频道、换连接或沉默一轮，都能接着这份记录往下走。只有显式重置聊天才另起一代。

你在 Room 里说「听见就点点头，不用回答」。她还没点头，QQ 群里又有人问「现在方便吗？」这两件事由同一个角色依次处理，但群里的人没有因此获得房间里的私聊内容。**连续的是作决定的角色，允许带入的经历则取决于这一轮面对谁。**

## 一次 Task 里能做什么

**一轮**从工坊、Room 或 World 请求角色处理一件事开始，到本地提交结果或放弃本轮为止。没有来信时，[注意力](attention.md#从感知到行动)也可以提出一次观察。

**Task（任务）是交给执行环境的一次处理请求。** 宿主插件把这一轮的输入交给 Penguin 的 Agent 会话，请它以该角色的身份处理。工坊直接提供执行环境时，对应一次 `host.run`。排队时就已过期的观察不会发起 Task；一个 Task 内可以多次调用工具。

- **输入：这次让她知道什么？** 可以是一条私聊、同一频道的一批来信，或没有人说话时的一次现场观察。宿主按受众附上可见的旧经历和本轮能用的工具。来信放在 `<Input>` 中；历史、现场和工具返回的事实都不是新来信。
- **行动：她请求做什么？** 角色可以先用 `penguin ema act` 查看现场，再用 `penguin ema act room.nod` 请求点头。房间当时允许点头，工具才会返回 `queued`。这表示请求排入本轮，实际动作仍由 Room 核验。工具返回后，她可以继续判断，不需要另起一轮。
- **回复：任务最后留下什么文字？** 回复是本次任务的最终文字，不含中途的过渡语，也不能证明对方收到了它。工坊可以把它作为台词，独处时它可能只是一句感想。只说「我点头了」不会触发点头，写好一句群回复也不会自动发出。
- **沉默：没有文字时发生了什么？** 上例可以只请求点头，也可以什么都不做。要看任务是否正常结束，再分别看有没有动作和展示回执。断流留下的空文本不能当成一次成功的沉默。

文字和行动经过不同的入口。Penguin 的事件流由 [`collectReply`](../../packages/ema/src/cognition/turn-evidence.ts) 拼接最终文字，[`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 隔离旧的私密标记。[`ActorActions`](../../packages/use-ema/src/services/actor-actions.ts) 则按项目、Agent 和实际会话 ID 核对 `penguin ema act`，命令参数不能切换角色或收件人。Penguin 仍按原会话的配置审批工具。即使准许使用 [`sightTool`](../../packages/ema/src/cognition/conversation-sight.ts)，一次取景也只是给当前任务补充观察，不由视觉模型替她回答。

## 前台回合的状态机

**同一角色一次只让一个前台回合读档、判断和提交。** 执行环境接单，注意力才把这次观察算作已处理；平台确认，才算消息发出；下图的「提交」特指本地写入会话。图中名称概括实际转移，不是存档里的状态码。

```
长期会话    无游标 → 首次提交建立一代 → 后续提交更新游标 → 显式重置后重新开始
单个回合    排队 → 准备 → 等接单 → 执行（可反复用工具）→ 待提交 → 已提交 → 释放
失败出口    提交前失败或取消 → 释放已取得的执行权，保留原游标
外部效果    任务中发帖 → 平台回执可以早于任务结束
            房间动作排队 → Room 收到请求后再核验、执行或拒绝
            主动联系草稿 → 本轮提交后才使用设备 → 已发送、取消或结果不明
```

| 回合状态 | 谁推动下一步 | 失败或交错时怎么办 |
| --- | --- | --- |
| 排队 | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 接收请求，取得同一角色的执行权才开始准备 | 前一轮失败不阻塞下一轮。排队中的观察若已取消，轮到它时直接退出 |
| 准备 | 宿主插件读日志、核对身份与受众，选取或创建模型会话。会话就绪后绑定工具，执行 `beforeSubmit` 检查 | 托管观察在出队时和预算预扣前复查事实；过期就以 `expired` 退出，不预扣也不发任务 |
| 等接单 | Penguin 的 `POST /api/sessions/{id}/tasks` 或工坊的 `host.run` 成功返回，才触发 [`PersistentSessionOptions`](../../packages/ema/src/cognition/sse-stream.ts) 的 `onSubmitted` | 打开事件流和预算预扣都不算接单。请求被拒，注意力不消费这批观察 |
| 执行中，调用工具 | 角色选择操作，执行方把拒绝、排队、开始或完成等结果交回同一任务，角色可以接着判断 | 工具拒绝不等于任务失败；已发生的效果不因后续断流而撤销 |
| 执行中，等待结束 | Penguin 事件流出现运行或输出证据后回到 `idle`，或工坊报告 `completed`，进入待提交 | 任务失败、超时或提前断流则退出，不用最后一个文字片段冒充完整结果 |
| 待提交 | 入口核对结果；[`updateChatSession`](../../packages/use-ema/src/services/chat-session.ts) 重读最新存档，合并消息与游标 | 角色、Agent、重置代次不符或日志缩短就拒绝覆盖。写入失败不推进本地游标 |
| 已提交 | 入口收尾并释放执行权，下一轮从已提交状态开始 | 此后即使客户端断开，也不会把这次提交改回未完成 |

这里的 `.actor-turn.sqlite` 只解决**谁现在有权跑这一轮**。进程内按角色排队；传入角色目录时，还用这个文件上的事务防止插件重载期间两个实例同时接手。它不存聊天正文，也不是等待处理的收件箱。独立的设备确认只需取得短时写锁，不用等推理结束。见[会话与锁](storage.md#会话与锁)。

## 谁决定提交什么

**角色决定说什么、请求做什么；执行方确认发生了什么；发起这一轮的入口决定把什么写进日志。** [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 返回任务结果和一个尚未执行的 `commit`，所以任务结束并不等于本地已提交。

| 入口 | 本轮可以写进聊天日志的内容 | 还需要谁确认 |
| --- | --- | --- |
| [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) 处理工坊与 Room 的文字对话 | 来信和回复成对写入；回复正文可以为空 | Room 核对当下许可并执行动作。聊天记录不能证明对方看到了点头 |
| [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 处理 World 来信、延迟或空闲唤醒 | 有来信就记来信；只把本次世界和频道确认发出的文字记作发言。唤醒不伪造来信 | 平台提供匹配路线的消息 ID；平台接受不证明人已读 |
| [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 处理来访、变化或定时观察 | 不补用户消息，可以只更新游标。面向外部频道时，同样只记有回执的发言 | 房间观察中的台词需原客户端确认展示；主动联系的设备草稿在本轮提交后还要重新核验 |
| [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 收到独立设备确认 | 只追加已经确认的发言，不开启新任务，不推进前台游标 | [设备投递](world.md#她什么时候能主动发-qq)另记已发送、已取消或结果不明；结果不明不自动补发 |

同一路线和消息 ID 的回执只记一次。若角色用 `penguin ema act note` 留了感受，[`appendWorldPosts`](../../packages/use-ema/src/services/chat-session.ts) 只给本轮同路首条确认发言附上这份私记。独立设备确认不会借用正在进行的任务的私记。

## 一轮如何执行

回到开头，跟着「现在方便吗？」这条群消息走一轮。假设 Room 允许点头，QQ 已接通，来信恰好赶上前一轮还在执行。

1. **房间内。** 她请求点头，工具返回 `queued`，随后任务正常结束，没有台词。工坊把你的话和空回复成对提交，把动作请求交给 Room。即使房间此时拒绝执行，也不能把空回复改写成「我已经点头」。
2. **切到群里。** 群消息先排队。上轮释放后，角色保留逻辑会话 ID，但不沿用记得房间私聊的连接。她得到的是这个群的来信和可见的群聊经历。
3. **群里已发出，任务却断流。** 她通过发帖工具回复「方便」。[`WorldPostLog`](../../packages/ema/src/cognition/world-posts.ts) 已核对工具结果，[`routePosts`](../../packages/use-ema/src/services/inbox-receipts.ts) 确认是这个群；入口立即通知原批次。随后事件流在任务结束前断开，本轮没有提交聊天日志。两件事可以同时成立：平台已接受「方便」，本地却没有这轮完整对话。
4. **原批次还会重试吗？** [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 在本次批处理收尾时把已确认的批次标为完成，不会因为断流再问她一遍。若失败前只有命令、被拒绝的调用或另一频道的回执，原批次仍可重试。

这不是跨平台事务。批次的确认标记在内存中；如果进程已收到平台确认，却在队列标记完成前崩溃，重启会把遗留的 `batched` 行恢复为 `pending`。当前实现不能保证这种情况下只发送一次，也不会从模型最后的文字重建丢失的回执。

## 游标与传输

[`ActorSession`](../../packages/ema/src/cognition/actor-session.ts) 是 [`PersonaChatSession`](../../packages/use-ema/src/services/chat-session.ts) 中的一小段持久状态。它帮助下一轮判断能否接着用旧连接，并不持有整个运行时。

| 字段 | 下一轮如何使用 |
| --- | --- |
| `id`、`start` | 首次成功提交时建立本代逻辑 ID 和起始位置。旧消息可以读，不把整份旧档再次送去整理 |
| `handle`、`transport`、`binding` | 只保留一个可复用句柄。项目、角色与 Agent、作者与模型身份、传输方式、私有授权、世界、频道和记忆范围须匹配 |
| `seen`、`late` | 区分前台已经处理到的位置和推理中途插入、尚未呈现的回执。位置不代表某个人已经读过消息 |
| `episodes` | 已提供的生活片段摘要。复用时可省去相同的片段；内容变化不会迫使角色更换句柄 |

[`resolveActorContext`](../../packages/use-ema/src/services/actor-context.ts) 确定角色身份与宿主，[`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 判断绑定。不能复用时，冷启动只重建当前受众可见、预算内的输入，不是发送整份日志。复用时，观察结果的 `included` 按实际输入报告；省去重复的 72 小时片段就不报 `continuous`。实际可见范围参见[记忆与归档](memory.md#d1-与下一轮可见性)。

[`PenguinServerLLMClient.runInPersistentSession`](../../packages/ema/src/cognition/llm-client.ts) 查询旧句柄明确返回 404 时，才按远端会话丢失处理，改用本轮的冷启动输入。忙碌、临时网络故障和身份不符都不是丢失的证据。换掉本地句柄不会删除服务端历史。

## 回执与重置交错

推理开始时日志有 8 条。第 9 条是途中到达的独立设备确认，随后前台提交两条。若只记 `seen = 11`，下一轮就会错误地以为角色见过第 9 条。因此游标同时保留 `late = [8, 9)`。即使复用句柄，[`unseen`](../../packages/ema/src/cognition/actor-session.ts) 仍把它视作候选，再按受众和窗口决定是否展示。

正常的聊天重置也要排队。[`resetPersonaChatState`](../../packages/use-ema/src/services/chat-session.ts) 写入新的 `resetId`，下一次成功提交才建立新的逻辑 ID。旧代设备回执不能改写新一代。重置聊天不会清空全部历史归档。

## 中断后从哪里继续

- **来信抢先。** [`ActorRuntime.input`](../../packages/ema/runtime/actor/service.mjs) 能让在途的背景短判断或主动联系失效，阻止尚未交出的草稿继续发送。它不强行终止每个正在运行的 Task，也不能收回已交给平台的消息。
- **观察被取消或过期。** [`Attention.attended`](../../packages/ema/runtime/actor/attention.mjs) 只在接单时消费本次实际提交的观察，后来发生的变化仍留给下一轮。接单后若受众变化，托管观察仍结算已返回的用量，但不向失效的受众提交结果。常规判断中断后的下次时机由[注意力](attention.md#谁拥有时钟)重新安排。
- **连接中断或宿主停止。** 成功、失败和取消都会解除本次工具登记，等已进入的操作返回。停止本地等待不能证明远端已停止，已开始的物理动作看 World 回执，不因重连重做。详见[资源与退出](resources.md)。
- **Room 没拿到回复。** 使用回合编号的 [`turnReceipt`](../../packages/use-ema/src/services/turn-receipts.ts) 路径可以只读查询已提交的消息对，空回复也能证明该轮结束。恢复时不重播动作或语音；无法判明上次结果时，不盲目重启任务。
