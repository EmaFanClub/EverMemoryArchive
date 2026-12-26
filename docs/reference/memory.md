# 记忆与归档

角色在不同现场接续的是自己的经历。一次交谈结束后，聊天档留下双方说过的话；后台可以把其中一部分整理成场景；下一次判断再按来源、时间与输入预算选取片段。**原话仍在、已有摘要、本轮能用，是三个不同的状态。**

同一个 Actor 换了谈话对象，仍可参考发生在别处的事。她如何回应、愿意和谁谈起，由她结合眼前的关系与场合判断。若两组经历必须彼此隔离，应分别创建独立的 Actor。见[换了现场如何接续](actor.md#换了现场如何接续)。

## 各份记录的职责

| 记录 | 保存的内容 | 用途 |
| --- | --- | --- |
| `chat-session.json` | 本角色已提交的消息、来源和会话游标 | 接续近期对话，为后台整理提供原始记录 |
| `cold-archive.sqlite` | 进入整理流程的原始回合 | 按场景标识回查已归档的原文 |
| `cognitive-state.json` | 场景、时期和已整理位置 | 用摘要和关键事实回忆经历，场景可用 `archiveRef` 指向冷档 |
| `experience.json`、`episodes.json` | 近期活动、感受与已展示的台词，以及单独记录的活动结果 | 通过生活档绑定向角色提供经历。72 小时是活动结果的选取窗口，不是聊天的保存期限 |

角色还可以主动保存有范围的备忘与书签。各份记录的写入者、保留条件与恢复关系见[存储与恢复](storage.md)。

## 动作、说话与回执

同一回合里，角色可能先行动、再说话，也可能始终沉默。每件事都由相应的记录确认。

- **本地交谈。** [`privateOrigin`](../../packages/ema/src/cognition/actor-memory.ts) 区分工坊的 `webui:chat` 和 Room 的 `hd0:room`，旧 `studio:chat` 保留原标记。来信和回复成对提交。静默时保留来信，回复正文为空，不补台词。
- **对外发言。** [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 和 [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 通过 [`routePosts`](../../packages/use-ema/src/services/inbox-receipts.ts) 核对发言的 World、频道和消息回执。未答的来信可以单独入档。设备草稿和模型的最终回答都不算已发送。
- **现场动作。** [`Journal.finish`](../../packages/ema/runtime/actor/journal.mjs) 按回合号和动作记录已经确认的结果。尚在进行时只记开始，由 [`Journal.result`](../../packages/ema/runtime/actor/journal.mjs) 接收后到的终态。[`timeline`](../../packages/ema/runtime/actor/continuity.mjs) 不按预计结束时间推算完成。
- **台词展示。** [`Contact.acknowledge`](../../packages/ema/runtime/actor/contact.mjs) 核对客户端、回合号、现场版本和有效期。Room 确认展示的台词可以进入私有经历；展示回执只说明台词出现过，不代表对方看见或同意。

## 角色留下的感受

OS 是角色自愿留下的当时感受。角色可以用 [`penguin ema act note`](#cli) 记一句，独处时的自然文字也可作为感想。这份记录与台词分开，不采集模型的内部推理。

工坊和 Room 的 [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) 把感受写入回复的 `os` 字段。对外发言时，[`appendWorldPosts`](../../packages/use-ema/src/services/chat-session.ts) 只把本轮感受附在首条确认发出的消息上。独立到达的设备回执不附感受。

后台整理从该批首条发言读取 `latentOS`。整批都没有记录时，场景的 `innerOSArc` 留空。前台的 [`dialogueLines`](../../packages/use-ema/src/services/actor-runner.ts) 和私聊记录只还原对话，不把感受拼成台词。旧轨迹与离线训练由 [`splitActorText`](../../packages/ema/src/cognition/turn-evidence.ts) 解析成对标签；在线的 [`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 只处理旧私密标记。

## 从提交到 D0

D0 把符合条件的一批回合整理成一个场景。[`createCompanionMicroDreamCoordinator`](../../packages/use-ema/src/services/companion-lifecycle.ts) 从角色自己的聊天档取已提交记录，不向模型服务拼接历史。

**本地私聊保留在聊天档，在线 D0 跳过它们。** 当前角色能参考工坊或 Room 的私聊，不等于已获授权把原话和感受另交给后台整理模型。QQ 私信属于外部来信，和其他外部回合一样可以参与整理。

1. [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 在处理来信、延迟唤醒或符合条件的空闲唤醒后通知 [`EmaMicroDreamCoordinator.notifyBatchProcessed`](../../packages/ema/src/dreaming/micro-dream-coordinator.ts)。后台依次处理，可以合并通知。单独的设备发言由 [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 尝试写入，留待后续整理。
2. [`committedActorTurns`](../../packages/ema/src/cognition/actor-memory.ts) 从本代起点与已整理位置中较晚的一处开始，按实际提交批次分组。切换 World 或频道时结束本批，保留事情发生的场合。
3. [`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 先将原始回合写进冷档，再请求摘要。只有摘要有效时才一起更新场景索引和游标。因此，冷档可能先于可用的摘要出现。

## D1 与下一轮可见性

索引超过配置的字节阈值时，[`EmaMicroDreamEngine.runCompressionDreamD1`](../../packages/ema/src/dreaming/micro-dream.ts) 可以把较早的场景归入时期。D1 压缩的是已有索引，不能为从未进入索引的交谈补写摘要。

下一次判断可以同时参考三类材料：

- **近期对话。** 有生活档绑定时，[`actorFrame`](../../packages/ema/src/cognition/actor-turn.ts) 通过 [`privatePairs`](../../packages/ema/src/cognition/actor-memory.ts) 从各入口的本地私聊合计取最近至多 6 组。每组须是同一来源、同一批次的相邻记录；没有批次号的旧 Studio 档只接受有台词的完整对话。[`actorDialogue`](../../packages/ema/src/cognition/actor-memory.ts) 另取最近至多 12 条外部消息。没有这份绑定时，本地私聊与外部对话共用 12 条的窗口。
- **场景与时期。** [`memoryScope`](../../packages/ema/src/cognition/actor-memory.ts) 标明来源。[`sceneWindow`](../../packages/ema/src/cognition/actor-memory.ts) 允许角色回忆自己在不同场合的经历。显式指定范围的查询只返回该范围的内容；一个时期若混有其他来源，就回取匹配的子场景。[`prefixMemory`](../../packages/ema/src/cognition/actor-memory.ts) 不把实时经历写进通用人格前缀。
- **生活经历。** 绑定有效时，角色在外部交谈中也能参考近期活动与确认结果。过去的经历不能代替当前现场，也不会授予谈话对象查看房间或操控设备的权限。

这些条数是上限。[`actorProjection`](../../packages/ema/src/cognition/actor-turn.ts) 还会按输入预算裁剪。模型会话可以复用时，已送过的内容不必全部重发。[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 的 `included` 只报告本轮实际提交的片段类别，不列出模型已有的上下文。见[游标与传输](actor.md#游标与传输)。

## 短窗之外的原话

两人在 Room 约好「下次从第三章读起」。四天后，如果中间没有新的私聊，这句话仍可能在最近 6 组里。若后来又聊了 7 组，即使回到同一间屋里，这句约定也已离开短窗。

这时若需要新建模型会话，原话可能仍在本地，却没有进入这次判断。[`ema memory read`](#cli) 按场景读取冷档，不能搜索整份私聊。同一角色能接续自己的经历，不保证每个细节都能随时想起。

继续读[连续经历](../CONTINUOUS-MEMORY.md)、[轨迹与证据](../TRAJECTORY.md) 或[会话与锁](storage.md#会话与锁)。
