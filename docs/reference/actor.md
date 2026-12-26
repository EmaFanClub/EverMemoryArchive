# Actor Session

**Actor Session 是同一个角色接续交谈、观察和行动的前台会话。** 换了听众，她仍然经历过刚才的事。谁能听见她说话、她能用哪件设备、消息能发到哪里，由当时的现场和授权决定。

**接续经历不等于转发对话。** 她记得一件事，不会因此自动说给别人听，也不会因此得到新的操作权限。若安全要求连角色本人也不能知道另一边发生的事，应分别创建独立的 Actor。

## 任务与回复

**一轮**从角色收到处理请求开始，到宿主记录结果或放弃本轮为止。[工坊、Room 和 QQ 的来信](world.md#事件与来信)按角色排队。没有来信时，[注意力](attention.md#从感知到行动)也可以提出一次观察。

**Task（任务）**是宿主交给模型会话的一次处理请求。**回复**是任务正常结束时的最终文字，可以为空。**提交**是宿主将本轮确认的记录和处理进度一起写入本地会话。模型接单、宿主提交、平台确认发送是三个不同的事件。

- **输入。** 一条私聊或同一频道的一批来信放在 `<Input>` 中。现场观察、旧经历和工具返回的事实都不是新来信。
- **行动。** 一个任务可以多次调用工具。她可以用 `penguin ema act` 查看现场，再用 `penguin ema act room.nod` 请求点头。`queued` 只表示请求已排入本轮，实际动作仍由 Room 核验。
- **文字。** 回复不含调用工具前的过渡语。工坊和 Room 可以把它作为台词，独处时它可能只是一句感想。说「我点头了」不会触发点头，写出群回复也不会自动发帖。
- **沉默。** 任务正常结束而没有台词，她可能只请求了点头，也可能什么都没做。断流留下的空文本不算沉默。

[`collectReply`](../../packages/ema/src/cognition/turn-evidence.ts) 从事件流拼接最终文字，[`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 隔离旧的私密标记。[`ActorActions`](../../packages/use-ema/src/services/actor-actions.ts) 按项目、Agent 和实际会话 ID 核对本轮可用的工具。命令参数不能切换角色或收件人。

## 换了现场如何接续

**换频道不必换模型会话。** 角色绑定不变、模型会话可用时，普通文字回合成功提交后，下一轮可以沿用原有上下文。以 Room 和 QQ 群之间的三轮交谈为例：

| 这一轮 | 可以接上的经历 | 本轮单独确认的事 |
| --- | --- | --- |
| Room 里，你说「读完这页陪我聊聊吧，听见就点个头」 | 她只请求点头。你的邀请和她的空回复成对入档 | 点头请求仍由 Room 核验。空回复不能证明点过头 |
| QQ 群里有人问「现在方便吗？」 | 她可以想起刚才的邀请，不必在群里复述 | 原频道返回有效的消息 ID 后，才把「稍等」记为已发送 |
| 回到 Room | 已确认并入档的「稍等」可以成为上文，群里的提问不会再算一次新来信 | 本轮可用动作取决于房间实况。不会重播刚才的点头或群消息 |

即使需要新建模型会话，[`actorDialogue`](../../packages/ema/src/cognition/actor-memory.ts) 也能选出跨频道的近期对话，标明哪些话说在别处。已绑定的角色还通过 [`assembleActorTurn`](../../packages/use-ema/src/services/actor-context.ts) 读取自己的[经历](memory.md#d1-与下一轮可见性)。记得刚才读到哪一页，不代表此刻仍停在那一页；称呼相似也不证明两处的说话人相同。

## 前台回合的状态机

**同一角色一次只处理一个前台回合。** 长期会话用游标标记处理进度。单轮任务与外部效果各自推进，因此群消息可能在任务结束前就已发出。

```
长期会话    无游标 → 首次提交建立一代 → 后续提交更新同一游标
            显式重置聊天 → 清除游标 → 下次提交建立新一代
单个回合    排队 → 准备 → 等接单 → 执行 Task → 待提交 → 已提交 → 释放
            提交前失败或取消 → 不推进已处理位置 → 释放
外部效果    任务中请求发帖 → 平台可以在任务结束前确认发送
            点头请求排队 → Room 核验 → 执行或拒绝
            主动联系草稿 → 本轮提交后使用设备 → 已发送、已取消或结果不明
```

| 回合状态 | 推进条件 | 失败与并发 |
| --- | --- | --- |
| 排队 | [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 接收请求，取得同一角色的执行权才开始准备 | 前一轮失败不阻塞下一轮。排队中的观察若已取消，轮到它时直接退出 |
| 准备 | 宿主读日志，决定是否续用模型会话，在 `beforeSubmit` 核验绑定并登记本轮工具 | 托管观察在出队时和预算预扣前复查事实；过期就以 `expired` 退出，不预扣也不发任务 |
| 等接单 | 默认由 Penguin 接单，`POST /api/sessions/{id}/tasks` 成功返回后触发 [`PersistentSessionOptions`](../../packages/ema/src/cognition/sse-stream.ts) 的 `onSubmitted`。工坊另有完整会话接口时以 `host.run` 成功为准 | 打开事件流和预算预扣都不算接单。请求被拒，注意力不消费这批观察 |
| 执行中，调用工具 | 角色选择操作，执行方把拒绝、排队、开始或完成等结果交回同一任务，角色可以接着判断 | 工具拒绝不等于任务失败；已发生的效果不因后续断流而撤销 |
| 执行中，等待结束 | Penguin 事件流出现运行或输出证据后回到 `idle`，或工坊报告 `completed`，进入待提交 | 任务失败、超时或提前断流则退出，不用最后一个文字片段冒充完整结果 |
| 待提交 | 入口核对结果；[`updateChatSession`](../../packages/use-ema/src/services/chat-session.ts) 重读最新存档，合并消息与游标 | 角色、Agent、重置代次不符或日志缩短就拒绝覆盖。写入失败不推进已处理位置 |
| 已提交 | 入口收尾并释放执行权，下一轮从已提交状态开始 | 此后即使客户端断开，也不会把这次提交改回未完成 |

[`.actor-turn.sqlite`](storage.md#会话与锁) 协调不同宿主实例的执行权，不存聊天正文。独立设备回执可以在推理期间写入。

## 提交与回执

[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 返回任务结果，发起这一轮的入口再决定调用 `commit` 时写入什么。

| 入口 | 聊天日志 | 外部确认 |
| --- | --- | --- |
| [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) 处理工坊与 Room 的文字对话 | 来信和回复成对写入；回复正文可以为空 | Room 核对当下许可并执行动作。聊天记录不能证明对方看到了点头 |
| [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 处理 World 来信、延迟或空闲唤醒 | 有来信就记来信；只把本次世界和频道确认发出的文字记作发言。唤醒不伪造来信 | 平台提供匹配路线的消息 ID；平台接受不证明人已读 |
| [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 处理来访、变化或定时观察 | 不补用户消息，可以只更新游标。面向外部频道时，同样只记有回执的发言 | 房间观察中的台词需原客户端确认展示；主动联系的设备草稿在本轮提交后还要重新核验 |
| [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 收到独立设备确认 | 只追加已经确认的发言，不开启新任务，不推进前台游标 | [主动联系 QQ](world.md#qq-来信与主动联系)时，设备投递结果不明不自动补发 |

同一路线和消息 ID 的回执只记一次。若角色用 `penguin ema act note` 留了感受，[`appendWorldPosts`](../../packages/use-ema/src/services/chat-session.ts) 只给本轮同路首条确认发言附上这份私记。独立设备确认不会借用正在进行的任务的私记。

## 游标与传输

[`ActorSession`](../../packages/ema/src/cognition/actor-session.ts) 是 [`PersonaChatSession`](../../packages/use-ema/src/services/chat-session.ts) 中的一小段持久状态。逻辑 ID 标记这代角色会话，句柄指向当前可复用的模型会话。**换句柄不等于重置聊天。**

| 字段 | 作用 |
| --- | --- |
| `id`、`start` | 首次成功提交时建立本代逻辑 ID 和起始位置。旧消息可以读，不把整份旧档再次送去整理 |
| `handle`、`transport`、`binding` | 最多保留一个可复用句柄。核对项目、角色实例与 Agent、重置代次、身份与模型、宿主类型和安装授权来源，不按世界或频道分配句柄 |
| `seen`、`late` | 区分前台已经处理到的位置和推理中途插入、尚未呈现的回执。位置不代表某个人已经读过消息 |
| `episodes` | 已提供的生活片段摘要。复用时可省去相同的片段；内容变化不会迫使角色更换句柄 |

**普通回合。** 模型可能已经收到任务，宿主却没收到应答。为免下次接上未提交的对话，[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 通过预检、即将复用旧会话时，先从存档中移除句柄，保留逻辑 ID、已处理位置和对话。只有 [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 的结果成功提交，存档才重新记下句柄。成功但没有台词也一样。

**带有一次性材料的回合单独使用模型会话。** 例如，本轮获准使用私有取景工具、附带原图，或附件带有本地路径、文件内容或转写。宿主不传入旧句柄，成功提交时仍更新同一份日志和游标，但[不保存这次的句柄](../../packages/ema/tests/actor-session.spec.ts#L76)。下一轮从已提交的记录接续。不保留句柄不代表服务端历史已被删除。

## 回执与重置交错

推理开始时日志有 8 条。第 9 条是途中到达的独立设备确认，随后前台提交两条。若只记 `seen = 11`，下一轮就会错误地以为角色见过第 9 条。因此游标同时保留 `late = [8, 9)`。即使复用句柄，[`unseen`](../../packages/ema/src/cognition/actor-session.ts) 仍把它视作候选。实际带入多少记录还取决于上下文容量。

正常的聊天重置也要排队。[`resetPersonaChatState`](../../packages/use-ema/src/services/chat-session.ts) 写入新的 `resetId`，下一次成功提交才建立新的逻辑 ID。旧代设备回执不能改写新一代。重置聊天不会清空全部历史归档。

## 中断与恢复

**恢复模型会话本身不重发消息，也不重做动作。** 中断发生的时机决定了下一轮能否沿用原会话。

- **预检未通过。** 任务没发出，原句柄保留。下一轮绑定仍匹配就可以尝试续用。
- **查询旧句柄返回 404。** [`PenguinServerLLMClient.runInPersistentSession`](../../packages/ema/src/cognition/llm-client.ts) 另开会话，用已提交记录补齐本轮输入。忙碌或临时网络故障不等于会话丢失。
- **任务已发起但未提交。** 请求结果不明、接单后超时断流或本地写入失败时，下一轮从已提交记录接起，不复用这次的句柄。旧任务不能借它调用下一轮的工具。

**发帖后断流。** 如果 QQ 已确认发出「稍等」，随后模型断流，群友仍可能读到这句话。回到 Room 时，本地只能从已提交的邀请接起。[`routePosts`](../../packages/use-ema/src/services/inbox-receipts.ts) 核对原频道回执后，[`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 会在收尾时将该批次标为完成。若进程在标记写入前崩溃，原批次[仍可能重试](storage.md#世界与适配器)。

**私聊断线。** [`privateTurn`](../../packages/use-ema/src/module.ts) 按角色、来源、项目和回合编号核对[私聊回执](storage.md#私聊回执与重试)。工坊和 Room 即使用了相同的编号，也不会认领对方的回复。

- **工坊。** 发送结果未确认时，点击「核对并重试上条」，[`submit`](../../packages/use-ema/workbenches/ema/ui/src/chat.ts) 沿用原编号和原请求。已提交就取回答复，不重跑任务或朗读。直接发送相同文字会开启新一轮。
- **Room。** 客户端 [`deliverTurn`](../../packages/ema/src/turn-delivery.ts) 只把成功、编号匹配且 `say` 为字符串的回执认作完成。空串表示没有台词，缺字段不算。查回已提交的结果不重播语音或动作。
