# Actor Session

这里的“单会话”指一个角色有一份连续的已提交日志和一个前台游标。网络连接、模型服务的会话 ID 和对方所在的频道都不是角色身份。也不存在一个常驻的 `ActorSession` 对象独自管理所有资源。

## 一轮如何执行

1. [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 按角色 ID 串行排队。传入角色目录时，还在该目录的 `.actor-turn.sqlite` 上取得即时事务，覆盖读档、推理、提交。[注意力](attention.md) 只选择时机，无人说话时的观察和聊天共用这条队列。
2. [`resolveActorContext`](../../packages/use-ema/src/services/actor-context.ts) 读取角色资料、日志快照、模型与宿主。身份描述包含角色目录、风格前缀摘要、作者修订和模型。已绑定的角色不在观察回合重新注册 Agent。
3. [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 准备冷启动和复用时的输入。它调用 [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts)，得到模型结果和一个尚未执行的 `commit`。
4. 调用者决定哪些结果成立。[`updateChatSession`](../../packages/use-ema/src/services/chat-session.ts) 在短时写锁内重读最新存档、合并回执，最后用临时文件替换 `chat-session.json`。不能用模型调用前的旧对象直接覆盖磁盘。

**预扣、接单、发出、归档是四件事。** 观察出队时和实际预扣前都要核对现场。现场已过期就以 `expired` 结束，不扣预算也不提交。[`PersistentSessionOptions`](../../packages/ema/src/cognition/sse-stream.ts) 的 `beforeSubmit` 只做提交前检查和预扣。Penguin 的 `POST /tasks` 或工坊的 `host.run` 成功后，`onSubmitted` 才通知观察者和收件记录；打开事件流或创建会话都不算接单。

## 一次 Task 里能做什么

**回复是说的话，不是给程序的操作单。** 角色可以直接回答，也可以先用工具、看结果、接着做别的事。工坊和 Room 展示最后的回答，不把工具调用前的过渡文字拼到里面。World 不把最终文字自动发给别人。

例如，你说「听见就点点头吧」。角色可以调用 `penguin ema act room.nod`，然后结束任务，不必为了让程序读到动作再说一句话。Room 收到动作后仍要核对现场；没有台词就没有气泡和语音。若此时断线，重新查询只返回已提交的回合，不重放动作。

- Penguin 按当前 Session 的配置提供和审批工具。观察不切换权限，也不在结束后补写权限。显式隔离的离线评测仍可挂自己的审批回调。
- [`ActorActions`](../../packages/use-ema/src/services/actor-actions.ts) 是 UseEma 提供的 [Penguin 命令](#cli)，不是另一个执行循环。`penguin ema act` 查看当前场景，加标识请求操作。宿主提供项目、Agent 和 Session；参数不选择角色、存档或收件人。没有登记中的任务，命令就没有操作对象。
- 只有在拿到实际 Session ID、即将提交任务时才绑定。正常结束、断流、取消都在 `finally` 解除，并等已进入的操作返回。这个绑定与角色的长期游标不是同一种资源。
- 相机可用时，[`sightTool`](../../packages/ema/src/cognition/conversation-sight.ts) 把一次取景的观察结果交还当前任务。视觉模型不替角色回答，不把图片存进对话，也不因此更换 Session。

## 谁决定提交什么

| 来源 | 调用者 | 提交边界 |
| --- | --- | --- |
| Studio、Room 文字 | [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) | 成对提交消息，成功结束的任务也可以没有台词。语气和动作来自工具，Room 另行确认执行 |
| World 来信、延迟与空闲唤醒 | [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) | 有来信就记来信，只追加匹配路线且有真实回执的发言 |
| 到期、来访或新变化引起的注意 | [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) | 观察推进同一游标，不捏造用户消息。允许无言、无动作；设备草稿不是发言，已确认的同路发帖才记入日志 |
| 独立到达的设备确认 | [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) | 在短写锁内追加已确认发言，不创建假用户消息，不占住模型调用等待设备 |

例如，发帖工具已经返回了本频道的消息 ID，随后事件流断开，或者聊天存档已被重置。[`WorldPostLog`](../../packages/ema/src/cognition/world-posts.ts) 校验回执后，[`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 已把同路确认通知原始输入批次；即使这一轮没能归档，[`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts) 下次 `flush` 也不会重发这批来信。只有命令、被拒绝或别的频道的回执，都不能阻止失败批次重试。正常归档时，`appendWorldPosts` 只把当轮私记附到同路首条确认发言，独立设备回执不带这份私记。

## 游标与传输

[`ActorSession`](../../packages/ema/src/cognition/actor-session.ts) 是 [`PersonaChatSession`](../../packages/use-ema/src/services/chat-session.ts) 中持久化的一小段状态。它不是整个聊天文件。

| 字段 | 含义 |
| --- | --- |
| `id` | 首次成功提交时创建的逻辑 ID。显式重置换代后，下一次提交建立新的 ID |
| `start` | 这代游标开始时已有的消息数量。旧消息可读，不将整个旧档重新送去整理 |
| `handle`、`transport`、`binding` | 当前可复用的一个传输句柄、宿主种类与绑定摘要。跨项目、受众、身份、模型或授权边界时不沿用 |
| `seen`、`late` | 已推进到的消息位置，以及推理期间到达、仍需供后续可见性判断的半开区间 |
| `episodes` | 已提供的生活片段摘要，用于决定能否省去相同片段；不是身份 |

[`PenguinServerLLMClient.runInPersistentSession`](../../packages/ema/src/cognition/llm-client.ts) 在确认远端会话不存在时可重新创建并使用完整输入。临时查询失败并不按会话丢失处理。换掉本地句柄也不等于销毁远端历史。

观察结果的 `included` 按这一次实际提交的输入记录。复用句柄时省去相同的 72 小时片段，就不报 `continuous`；片段变化或会话确认丢失后重新送入时才再报。片段变化本身不更换句柄。

## 回执与重置交错

假设推理开始时有 8 条消息。第 9 条是推理中途到达的设备确认，随后前台提交两条。现在 `seen = 11`，`late = [8, 9)`，这样即使复用原句柄，第 9 条仍能通过 [`unseen`](../../packages/ema/src/cognition/actor-session.ts) 的检查。是否实际展示还取决于受众和窗口大小。

[`resetPersonaChatState`](../../packages/use-ema/src/services/chat-session.ts) 写入新的 `resetId`。旧一代发出的结果不能借迟到回执改写这一代。重置聊天不是清空全部历史归档。继续查 [记忆与归档](memory.md) 或 [资源与退出](resources.md)。
