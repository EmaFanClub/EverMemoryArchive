# Actor Session

这里的“单会话”指一个角色有一份连续的已提交日志和一个前台游标。网络连接、模型服务的会话 ID 和对方所在的频道都不是角色身份。也不存在一个常驻的 `ActorSession` 对象独自管理所有资源。

## 一轮如何执行

1. [`enqueueCompanionTurn`](../../packages/use-ema/src/services/chat-session.ts) 按角色 ID 串行排队。传入角色目录时，还在该目录的 `.actor-turn.sqlite` 上取得即时事务，覆盖读档、推理、提交。[注意力](attention.md) 只选择时机，无人说话时的观察和聊天共用这条队列。
2. [`resolveActorContext`](../../packages/use-ema/src/services/actor-context.ts) 读取角色资料、日志快照、模型与宿主。身份描述包含角色目录、风格前缀摘要、作者修订和模型。已绑定的角色不在观察回合重新注册 Agent。
3. [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 准备冷启动和复用时的输入。它调用 [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts)，得到模型结果和一个尚未执行的 `commit`。
4. 调用者决定哪些结果成立。[`updateChatSession`](../../packages/use-ema/src/services/chat-session.ts) 在短时写锁内重读最新存档、合并回执，最后用临时文件替换 `chat-session.json`。不能用模型调用前的旧对象直接覆盖磁盘。

## 谁决定提交什么

| 来源 | 调用者 | 提交边界 |
| --- | --- | --- |
| Studio、Room 文字 | [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) | 同一次追加用户与角色消息；镜头改写了未说出的草稿时，不保留原传输句柄 |
| World 来信、延迟与空闲唤醒 | [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) | 有来信就记来信，只追加匹配路线且有真实回执的发言 |
| 到期、来访或新变化引起的注意 | [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) | 观察只推进同一游标，不伪造用户消息。和 Studio 共用 [`readWorldAction`](../../packages/ema/src/world-state.ts)，允许无言、无动作；设备草稿不是发言 |
| 独立到达的设备确认 | [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) | 在短写锁内追加已确认发言，不创建假用户消息，不占住模型调用等待设备 |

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

## 回执与重置交错

假设推理开始时有 8 条消息。第 9 条是推理中途到达的设备确认，随后前台提交两条。现在 `seen = 11`，`late = [8, 9)`，这样即使复用原句柄，第 9 条仍能通过 [`unseen`](../../packages/ema/src/cognition/actor-session.ts) 的检查。是否实际展示还取决于受众和窗口大小。

[`resetPersonaChatState`](../../packages/use-ema/src/services/chat-session.ts) 写入新的 `resetId`。旧一代发出的结果不能借迟到回执改写这一代。重置聊天不是清空全部历史归档。继续查 [记忆与归档](memory.md) 或 [资源与退出](resources.md)。
