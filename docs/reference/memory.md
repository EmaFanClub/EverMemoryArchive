# 记忆与归档

**留下原话、整理成场景、在下一轮想起，是三件事。** 聊天档保存同一角色在不同现场的交谈。后台只把符合条件的回合整理成场景。前台可以直接接续已提交的对话，不必等后台整理完。

## 各份记录的职责

| 记录 | 保存的内容 | 用途 |
| --- | --- | --- |
| `chat-session.json` | 本角色已提交的消息、来源和会话游标 | 接续近期对话，向后台提供符合整理条件的回合 |
| `cold-archive.sqlite` | 进入整理流程的原始回合 | 按场景标识回查已归档的原文 |
| `cognitive-state.json` | 场景、时期和已整理位置 | 用摘要和关键事实回忆经历，场景可用 `archiveRef` 指向冷档 |
| `experience.json`、`episodes.json` | 近期活动、感受与已展示的台词，以及单独记录的活动结果 | 通过生活档绑定向角色提供经历。72 小时是活动结果的选取窗口，不是聊天的保存期限 |

角色还可以主动保存有范围的备忘与书签。各份记录的写入者、保留条件与恢复关系见[存储与恢复](storage.md)。

## 动作、说话与回执

角色说过的话、执行过的动作和客户端展示过的台词，分别有自己的证据。

- **交谈。** [前台提交](actor.md#提交与回执)保留来信和已确认的发言。外部频道按 [`routePosts`](../../packages/use-ema/src/services/inbox-receipts.ts) 核对世界、频道与消息回执。设备草稿和模型写下的回复不算已发送。
- **现场动作。** [`Journal.finish`](../../packages/ema/runtime/actor/journal.mjs) 按回合号和动作记录已经确认的结果。尚在进行时只记开始，由 [`Journal.result`](../../packages/ema/runtime/actor/journal.mjs) 接收后到的终态。[`timeline`](../../packages/ema/runtime/actor/continuity.mjs) 不按预计结束时间推算完成。
- **台词展示。** [`Contact.acknowledge`](../../packages/ema/runtime/actor/contact.mjs) 核对客户端、回合号、现场版本和有效期。Room 确认展示的台词可以进入私有经历；展示回执只说明台词出现过，不代表对方看见或同意。

## 角色留下的感受

OS 是角色自愿留下的当时感受。角色可以用 [`penguin ema act note`](#cli) 记一句，独处时的自然文字也可作为感想。这份记录与台词分开，不采集模型的内部推理。

工坊和 Room 的 [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) 把感受写入回复的 `os` 字段。对外发言时，[`appendWorldPosts`](../../packages/use-ema/src/services/chat-session.ts) 只把本轮感受附在首条确认发出的消息上。独立到达的设备回执不附感受。

整理外部回合时，后台将该批首条发言的 `os` 记为 `latentOS`。整批都没有记录时，场景的 `innerOSArc` 留空。前台不会把 `os` 拼进对话。旧轨迹与离线训练由 [`splitActorText`](../../packages/ema/src/cognition/turn-evidence.ts) 解析成对标签；在线的 [`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 只处理旧私密标记。

## 从提交到 D0

D0 把符合条件的一批回合整理成一个场景。[`createCompanionMicroDreamCoordinator`](../../packages/use-ema/src/services/companion-lifecycle.ts) 从角色的聊天档读取已提交记录，不从模型的对话历史推断她说过什么。

**工坊、Room 与旧 Studio 私聊保留在聊天档，在线 D0 跳过这些记录。** 角色可在前台参考原话，但不会因此把私聊和感受交给后台模型。QQ 私信属于外部来信，可以和其他外部回合一样参与整理。

1. [`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 在处理来信、延迟唤醒或符合条件的空闲唤醒后通知 [`EmaMicroDreamCoordinator.notifyBatchProcessed`](../../packages/ema/src/dreaming/micro-dream-coordinator.ts)。后台依次处理，可以合并通知。单独的设备发言由 [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 尝试写入，留待后续整理。
2. [`committedActorTurns`](../../packages/ema/src/cognition/actor-memory.ts) 从本代起点与已整理位置中较晚的一处开始，按实际提交批次分组。切换 World 或频道时结束本批，保留事情发生的场合。
3. [`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 先将原始回合写进冷档，再请求摘要。只有摘要有效时才一起更新场景索引和游标。因此，冷档可能先于可用的摘要出现。

## D1 与下一轮可见性

索引超过配置的字节阈值时，[`EmaMicroDreamEngine.runCompressionDreamD1`](../../packages/ema/src/dreaming/micro-dream.ts) 可以把较早的场景归入时期。D1 压缩的是已有索引，不能为从未进入索引的交谈补写摘要。

除了[近期对话](memory.md#近期对话的选取)，角色下一轮还可以参考两类材料：

- **场景与时期。** [`memoryScope`](../../packages/ema/src/cognition/actor-memory.ts) 标明来源。[`sceneWindow`](../../packages/ema/src/cognition/actor-memory.ts) 允许角色回忆自己在不同场合的经历。显式指定范围的查询只返回该范围的内容；一个时期若混有其他来源，就回取匹配的子场景。[`prefixMemory`](../../packages/ema/src/cognition/actor-memory.ts) 不把实时经历写进通用人格前缀。
- **生活经历。** 生活档绑定有效时，[`actorFrame`](../../packages/ema/src/cognition/actor-turn.ts) 汇集角色自己的近期活动、感受和已确认的结果。能回忆先前的活动，不代表[当前仍在现场](actor.md#换了现场如何接续)。

[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 的 `included` 标明本轮实际送入的材料类别。模型能[沿用已有上文](actor.md#游标与传输)时，这份清单不包括原会话里已经有的对话。

## 近期对话的选取

**近期对话按角色选取，不按聊天窗口分配条数。** 无论是否绑定生活档，[`actorHistory`](../../packages/ema/src/cognition/actor-memory.ts) 都从本角色的聊天档末尾向前选取，再按[入档顺序](../../packages/ema/tests/actor-turn.spec.ts#L171)呈现。别的角色的记录不参与选取。

- **本地私聊成对选取。** 工坊 `webui:chat` 和 Room `hd0:room` 的来信与答复须同源、相邻、属于同一次提交。明确提交的空回复表示沉默，保留来信，不补台词。缺少答复则整对不取。无批次号的旧 `studio:chat` 只接受有台词的完整对话。
- **外部消息逐条选取。** 一次群聊可以有多位发言者，也可以没有回复。独立设备确认发出的消息按入档位置加入，不与相邻来信拼成问答。

[`actorProjection`](../../packages/ema/src/cognition/actor-turn.ts) 把对话、场景和生活经历放进同一份上文，连同标记最多 **8200 个 UTF-8 字节**。这是本轮记忆的容量，不是存档上限。空间不足时，先精简较早的场景和活动，给[尚未见过的回执](../../packages/use-ema/tests/actor-observation.spec.ts#L834)留出空间。对话仍放不下时，从最早的一条或一对开始舍去。单次交谈过长也可能只带入节选。原档保持不变。

四天前，你在 Room 说「从第三章接着读」，她没有答话。随后你们又在 Room 和工坊聊了七轮，期间她还在 QQ 发过一句问候。[恢复上文](../../packages/use-ema/tests/actor-observation.spec.ts#L572)时，若篇幅容得下，你的原话和那句问候仍按先后顺序出现。下一轮沿用同一会话，就不再重送。她当时的沉默也不会被补成一句「好」。

进入过投影不代表已经形成长期记忆。[`ema memory read`](#cli) 按场景读取冷档，不能搜索整份私聊。另见[连续经历](../CONTINUOUS-MEMORY.md)、[轨迹与证据](../TRAJECTORY.md)和[会话与锁](storage.md#会话与锁)。
