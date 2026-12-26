# Actor Session

**Actor Session 是同一个角色接续交谈、观察和行动的前台会话。** 换了听众，她仍然经历过刚才的事。谁能听见她说话、她能用哪件设备、消息能发到哪里，由当时的现场和授权决定。

你在 Room 对正在读书的她说「读完这页，陪我聊聊吧。听见就点个头，不用回答」。这时 QQ 群里有人问「现在方便吗？」她可以想到你还在等她，回一句「稍等」，却不必告诉群里的人你们约了什么。再回到房间，群里那句已经发出的「稍等」也可以成为她下一次判断的依据。

**接续经历不等于转发对话。** 她记得一件事，不会把这件事自动说给别人听，也不会因此得到新的操作权限。若安全要求连角色本人也不能知道另一边发生的事，应分别创建独立的 Actor。

## 一次 Task 里能做什么

**一轮**从请求角色处理一件事开始，到本地提交结果或放弃本轮为止。[工坊、Room 和 QQ 的来信](world.md#三种交谈的实际入口)按角色排队。没有来信时，[注意力](attention.md#从感知到行动)也可以提出一次观察。

**Task（任务）是宿主交给执行环境的一次处理请求。** 默认由 Penguin 的 Agent 会话接单。只有宿主另外提供完整的会话接口时，工坊和 Room 的交谈才改用 `host.run`。排队时就已过期的观察不会发起 Task；一个 Task 内可以多次调用工具。

- **输入：这次发生了什么？** 可以是一条私聊、同一频道的一批来信，或没有人说话时的一次现场观察。来信放在 `<Input>` 中；旧经历、现场和工具返回的事实都不是新来信。
- **行动：她请求做什么？** 角色可以先用 `penguin ema act` 查看现场，再用 `penguin ema act room.nod` 请求点头。房间当时允许点头，工具才会返回 `queued`。这表示请求排入本轮，实际动作仍由 Room 核验。工具返回后，她可以继续判断，不需要另起一轮。
- **回复：任务最后留下什么文字？** 回复是任务完成时的最终文字，不包含调用工具前的过渡语。工坊和 Room 可以把它作为台词，独处时它可能只是一句感想。说「我点头了」不会触发点头。要在群里发言，还得请求发帖，等原频道确认。
- **沉默：没有文字时发生了什么？** 上例可以只请求点头，也可以什么都不做。要看任务是否正常结束，再分别看有没有动作和展示回执。

文字和行动经过不同的入口。Penguin 的事件流由 [`collectReply`](../../packages/ema/src/cognition/turn-evidence.ts) 拼接最终文字，[`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 隔离旧的私密标记。[`ActorActions`](../../packages/use-ema/src/services/actor-actions.ts) 则按项目、Agent 和实际会话 ID 核对 `penguin ema act`，命令参数不能切换角色或收件人。Penguin 仍按原会话的配置审批工具。即使准许使用 [`sightTool`](../../packages/ema/src/cognition/conversation-sight.ts)，一次取景也只是给当前任务补充观察，不由视觉模型替她回答。

## 换了现场如何接续

**消息的来处和角色的身份分开记录。** [`receivedMessage`](../../packages/use-ema/src/services/world-dispatch.ts) 记录来信的编号、时间、说话人、世界和频道。工坊私聊记作 `webui` / `webui:chat`，Room 交谈记作 `hd0` / `hd0:room`，QQ 来信保留 `qqbot` 和原频道。即使两处说了[一模一样的话](../../packages/use-ema/tests/chat-archive.spec.ts#L28)，也能按来源区分。

回到开头的例子。假设都是普通文字回合，模型会话可用，角色绑定没变，各轮正常提交。

| 这一轮 | 可以接上的经历 | 本轮单独确认的事 |
| --- | --- | --- |
| Room 里你请她读完陪你聊聊 | 你的邀请和她的空回复成对入档，表示她没有说话 | 点头请求仍由 Room 核验。空回复不能证明点过头 |
| QQ 群里有人问「现在方便吗？」 | 她可以想起刚才的邀请，不必在群里复述 | 原频道返回有效的消息 ID 后，才把「稍等」记为已发送 |
| 回到 Room | 已确认并入档的「稍等」可以成为上文，群里的提问不会再算一次新来信 | 本次能做什么，重新看房间实况。不会重播刚才的点头或群消息 |

**换频道不必换模型会话。** [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 不会仅因切换世界、频道或联系设备就更换会话句柄。即使需要新建模型会话，[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 也从同一角色的记录中选取近期对话和经历。

[`actorDialogue`](../../packages/ema/src/cognition/actor-memory.ts) 可以选出不同频道的近期对话，并标明哪些话说在别处。已绑定的角色还通过 [`assembleActorTurn`](../../packages/use-ema/src/services/actor-context.ts) 读取自己的私聊、场景和生活经历。处理 QQ 来信或主动联系时，宿主不会在这份经历里附上新的房间实况。记得刚才读到哪一页，不代表此刻仍停在那一页。取用范围和篇幅见[记忆与归档](memory.md#d1-与下一轮可见性)。

**读取记录、展示给人、向外发送是三件事。** [工坊聊天页](../../packages/use-ema/workbenches/ema/ui/src/chat.ts#L65)展示它从接口取得的记录，Room 按回合编号查询答复，QQ 只把实际发送的消息交给目标频道。称呼相似也不能证明两个地方的说话人是同一个人。

## 前台回合的状态机

**同一角色一次只处理一个前台回合。** 分三层看它的进度：长期会话记到哪里，这一轮任务做到了哪一步，外部世界实际发生了什么。下图的「提交」专指把本轮结果写入本地会话。任务结束不等于提交成功，提交成功也不代表动作已经完成。

```
长期会话    无游标 → 首次提交建立一代 → 后续提交更新同一游标
            显式重置聊天 → 清除游标 → 下次提交建立新一代
单个回合    排队 → 准备 → 等接单 → 执行 Task → 待提交 → 已提交 → 释放
            提交前失败或取消 → 不推进游标 → 释放
外部效果    任务中请求发帖 → 平台可以在任务结束前确认发送
            点头请求排队 → Room 核验 → 执行或拒绝
            主动联系草稿 → 本轮提交后使用设备 → 已发送、已取消或结果不明
```

| 回合状态 | 谁推动下一步 | 失败或交错时怎么办 |
| --- | --- | --- |
| 排队 | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 接收请求，取得同一角色的执行权才开始准备 | 前一轮失败不阻塞下一轮。排队中的观察若已取消，轮到它时直接退出 |
| 准备 | 宿主读日志，决定是否续用模型会话，在 `beforeSubmit` 核验绑定并登记本轮工具 | 托管观察在出队时和预算预扣前复查事实；过期就以 `expired` 退出，不预扣也不发任务 |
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

还是开头那条「现在方便吗？」。这次只改变一个条件：平台确认发送后，任务的事件流断了。

1. **房间内。** 她请求点头，工具返回 `queued`，随后任务正常结束，没有台词。宿主把你的话和空回复成对提交，把动作请求交给 Room。即使房间此时拒绝执行，也不能把空回复改写成「我已经点头」。
2. **切到群里。** 上轮释放后，宿主可以接着用同一个模型会话处理群消息。本轮能否在原群发言，另按 QQ 的授权和回复窗口核验。
3. **群里已发出，任务却断流。** 她通过发帖工具回复「稍等」。[`WorldPostLog`](../../packages/ema/src/cognition/world-posts.ts) 核对工具结果，[`routePosts`](../../packages/use-ema/src/services/inbox-receipts.ts) 核对原频道，入口随即通知原批次。事件流在任务结束前断开，本轮没有提交聊天日志。
4. **原批次还会重试吗？** [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 在本次批处理收尾时把已确认的批次标为完成，不会因为断流再问她一遍。若失败前只有命令、被拒绝的调用或另一频道的回执，原批次仍可重试。
5. **回到房间。** 本地游标还停在上次提交的位置，群里却可能已经有人看到了「稍等」。不能凭本地少了一轮就断定没发过，也不能把模型会话里的文字当成投递证明。

这不是跨平台事务。批次的确认标记在内存中；如果进程已收到平台确认，却在队列标记完成前崩溃，重启会把遗留的 `batched` 行恢复为 `pending`。当前实现不能保证这种情况下只发送一次，也不会从模型最后的文字重建丢失的回执。

## 游标与传输

[`ActorSession`](../../packages/ema/src/cognition/actor-session.ts) 是 [`PersonaChatSession`](../../packages/use-ema/src/services/chat-session.ts) 中的一小段持久状态。逻辑 ID 标记这代角色会话，句柄指向当前可复用的模型会话。**换句柄不等于重置聊天。**

| 字段 | 下一轮如何使用 |
| --- | --- |
| `id`、`start` | 首次成功提交时建立本代逻辑 ID 和起始位置。旧消息可以读，不把整份旧档再次送去整理 |
| `handle`、`transport`、`binding` | 最多保留一个可复用句柄。核对项目、角色实例与 Agent、重置代次、身份与模型、宿主类型和安装授权来源，不按世界或频道分配句柄 |
| `seen`、`late` | 区分前台已经处理到的位置和推理中途插入、尚未呈现的回执。位置不代表某个人已经读过消息 |
| `episodes` | 已提供的生活片段摘要。复用时可省去相同的片段；内容变化不会迫使角色更换句柄 |

[`resolveActorContext`](../../packages/use-ema/src/services/actor-context.ts) 确定角色实例、作者修订、模型和宿主。普通回合的绑定一致、句柄存在、日志长度不小于 `seen` 时，宿主尝试续用模型会话。安装授权中的 `studio:chat` 标记本地私有经历的存档范围，不改写新来信的出处。角色实例或授权来源在任务中途改变时，旧结果不能借新授权提交。

**带有一次性材料的回合单独使用模型会话。** 例如，本轮获准使用私有取景工具、附带原图，或附件带有本地路径、文件内容或转写。宿主不传入旧句柄，成功提交时仍更新同一份日志和游标，但[不保存这次的句柄](../../packages/ema/tests/actor-session.spec.ts#L76)。下一轮从已提交的记录接续。不保留句柄不代表服务端历史已被删除。

**连接丢失。** [`PenguinServerLLMClient.runInPersistentSession`](../../packages/ema/src/cognition/llm-client.ts) 查询旧句柄明确返回 404，才按远端会话丢失处理，另建模型会话并使用本轮完整输入。忙碌、临时网络故障和身份不符都不是丢失的证据。

## 回执与重置交错

推理开始时日志有 8 条。第 9 条是途中到达的独立设备确认，随后前台提交两条。若只记 `seen = 11`，下一轮就会错误地以为角色见过第 9 条。因此游标同时保留 `late = [8, 9)`。即使复用句柄，[`unseen`](../../packages/ema/src/cognition/actor-session.ts) 仍把它视作候选。实际带入多少记录还取决于上下文容量。

正常的聊天重置也要排队。[`resetPersonaChatState`](../../packages/use-ema/src/services/chat-session.ts) 写入新的 `resetId`，下一次成功提交才建立新的逻辑 ID。旧代设备回执不能改写新一代。重置聊天不会清空全部历史归档。

## 中断后从哪里继续

- **来信抢先。** [`ActorRuntime.input`](../../packages/ema/runtime/actor/service.mjs) 能让在途的背景短判断或主动联系失效，阻止尚未交出的草稿继续发送。它不强行终止每个正在运行的 Task，也不能收回已交给平台的消息。
- **观察被取消或过期。** [`Attention.attended`](../../packages/ema/runtime/actor/attention.mjs) 只在接单时消费本次实际提交的观察，后来发生的变化仍留给下一轮。接单后若受众变化，托管观察仍结算已返回的用量，但不向失效的受众提交结果。常规判断中断后的下次时机由[注意力](attention.md#谁拥有时钟)重新安排。
- **连接中断或宿主停止。** 成功、失败和取消都会解除本次工具登记，等已进入的操作返回。停止本地等待不能证明远端已停止，已开始的物理动作看 World 回执，不因重连重做。详见[资源与退出](resources.md)。
- **Room 断线。** 客户端 [`deliverTurn`](../../packages/ema/src/turn-delivery.ts) 只接受成功且编号匹配、`say` 为字符串的回执。空串表示没有台词，断流或缺字段不等于沉默。[`turnReceipt`](../../packages/use-ema/src/services/turn-receipts.ts) 沿用原项目与 `turnId` 组成的回查键。[回查](../../packages/use-ema/src/module.ts#L510)同时识别 `hd0:room` 和旧 `studio:chat` 的配对记录，不把工坊新消息当作 Room 的答复，不重播语音或动作。
