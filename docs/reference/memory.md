# 记忆与归档

要判断一句约定是否有机会影响下一次决定，分开查四件事：当时有没有发生、是否写入、是否被整理、下一次实际给了什么。即使四项都成立，也不能保证模型一定照做。

## 各份记录的职责

| 记录 | 写入与读取 | 不是 |
| --- | --- | --- |
| `chat-session.json` | 前台和确认回执写入的消息、逻辑会话和传输游标 | 各入口各一套人设 |
| `cognitive-state.json` | 场景、时期索引和 `sessionTurnCursors`，供前台按范围读取 | 逐字聊天全文 |
| `cold-archive.sqlite` | 原始回合存档，由场景的 `archiveRef` 指向 | 每次都要塞进模型的上下文 |
| `trajectory.sqlite` | 生活回合、动作和展示回执，保留 30 天 | 聊天正文、模型推理或待执行的计划 |
| `experience.json` | 有私有绑定时，提供近期活动、感受、共同经历和已展示的话 | 眼前画面或对方已读的证明 |
| `episodes.json`（[`episodePath`](../../packages/ema/src/cognition/continuous-memory.ts) 沿用已有文件） | 最近 72 小时的结构化活动结果 | 聊天、感受正文或正在进行的活动 |
| `personal-memo.sqlite` | 角色显式使用的备忘与书签，有自己的范围 | 从所有来信强制提取的行为规则 |

## 从提交到 D0

托管端在 [`createCompanionMicroDreamCoordinator`](../../packages/use-ema/src/services/companion-lifecycle.ts) 为引擎注入 `readActorTurns`。这个读者从角色的聊天存档读取已提交记录，不去模型服务拼历史。

[`committedActorTurns`](../../packages/ema/src/cognition/actor-memory.ts) 从本代 `start` 和已整理游标较大者开始。没有 Actor 游标时不读旧模型会话兜底。它跳过 Studio 等不参与这条整理流的消息，按实际追加批次分组，在不同 World 或频道之间截断。同一人连续说了两句，不一定是同一次提交。

[`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 在入站批次、延迟唤醒和满足回执条件的空闲唤醒后通知 [`EmaMicroDreamCoordinator.notifyBatchProcessed`](../../packages/ema/src/dreaming/micro-dream-coordinator.ts)。整理在后台串行执行，通知可合并，不能把一次通知解释成对所有积压记录的无限扫描。

[`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 先按场景标识保存原始记录，再请求摘要。摘要无效时不推进游标。摘要有效时在状态锁内更新场景索引和游标。已有冷档并不证明摘要已提交。独立轨迹回放有自己的来源，与在线 Actor 日志不是两条同时生效的读路径。

## OS 到底在哪里被用到

这里的 OS 是角色愿意留下的感受，不是模型服务的内部推理。现在没有每轮必填的独白。判断它是否生效，需要分别检查“有记录”“参与整理”和“下一次输入可见”。

| 阶段 | 实际读取与写入 |
| --- | --- |
| 来源 | 角色可以用 [`penguin ema act note`](#cli) 留一句感受。独处时的自然文字也可作为当时的感想。[`splitActorText`](../../packages/ema/src/cognition/turn-evidence.ts) 只在旧轨迹和离线训练里读成对标签；在线的 [`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 只处理旧私密标记，不从台词中提取新记忆或动作 |
| 工坊 | [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) 把自愿留下的 `os` 放进回复记录。Studio 私聊不属于上述 World D0 来源 |
| World 与主动联络 | [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 和面向外部频道的 [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 只提交同一 World、同一频道确认发出的消息。[`appendWorldPosts`](../../packages/use-ema/src/services/chat-session.ts) 只给首条附上本轮的 `note`，存为 `os`。设备草稿和最终回答都不算发帖；独立到达的设备确认不附 OS |
| 整理与读取 | `committedActorTurns` 从该批首条已发记录读取 `latentOS`。D0 在整批都没有 OS 时把 `innerOSArc` 留空。前台的 [`dialogueLines`](../../packages/use-ema/src/services/actor-runner.ts) 只投影台词等信息，[`privatePairs`](../../packages/ema/src/cognition/actor-memory.ts) 也不会拼回独白 |

因此，有路径确实读取了 OS，但不能从存档里有这个字段推断每轮都带入了它，更不能据此断言它改善了角色表现。

## 动作、说话与回执

例如，角色先调暗灯光，再说「这样舒服些」。这不是一条笼统的“已执行”记录：

- **灯调暗了吗？** [`Journal.finish`](../../packages/ema/runtime/actor/journal.mjs) 核对同一回合号和动作。若 World 已在回答结束前结算，就直接记完成或中断；仍在进行则只记开始，由 [`Journal.result`](../../packages/ema/runtime/actor/journal.mjs) 核对后到的终态。[`timeline`](../../packages/ema/runtime/actor/continuity.mjs) 不按预计结束时间补写完成。一次无动作的成功回合也不算一次实体操作。
- **那句话显示了吗？** [`Contact.acknowledge`](../../packages/ema/runtime/actor/contact.mjs) 按客户端、回合号、现场版本和有效期核对一次性 `spoken` 回执。先动作后说话时，原计划可能没有 `wantsSpeech`。反过来，有开口意愿或转头回执 `shown` 也不能代替 `displayed`。轨迹只记展示时间，已显示的文字才可进入私有经历。
- **没说话就没有私聊记录吗？** 工坊成对提交来信和回复。[`privatePairs`](../../packages/ema/src/cognition/actor-memory.ts) 保留同一批次、同一私聊里紧邻的两条记录；回复正文明确为空时，保留用户原话并让 `self` 为空。不用独白代替台词，不拼接孤立来信；旧档没有批次号时只接受有台词的完整对话。

## D1 与下一轮可见性

索引超过配置的字节阈值时可进入 [`EmaMicroDreamEngine.runCompressionDreamD1`](../../packages/ema/src/dreaming/micro-dream.ts)。压缩允许改变呈现形式，但不能扩大记录原有的可见范围。

- 对外回合：[`actorDialogue`](../../packages/ema/src/cognition/actor-memory.ts) 按 World 与频道选最近可见消息，[`memoryScope`](../../packages/ema/src/cognition/actor-memory.ts) 解析绑定的记忆范围。[`sceneWindow`](../../packages/ema/src/cognition/actor-memory.ts) 在混合范围的时期中只回取可见子场景。
- 私有回合：[`actorFrame`](../../packages/ema/src/cognition/actor-turn.ts) 合并私聊对、场景与获授权的生活投影。[`actorProjection`](../../packages/ema/src/cognition/actor-turn.ts) 在预算内裁剪。是否有这份绑定由宿主决定。
- 全局人格前缀：[`prefixMemory`](../../packages/ema/src/cognition/actor-memory.ts) 排除带范围和实时生成的场景，不把一个群里的约定升级成面向所有人的规则。

[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 对照本轮实际提交的输入报告 `included`。复用句柄且活动片段相同时，省去重复前缀，Inspector 也不报 `continuous`。片段变化时按预算发送新片段；确认远端句柄失效后，改送本轮完整输入。72 小时是选取回执的窗口，不是强制更换句柄或删除已送内容的期限。

## 例子：一句“以后不用表情”

先看这句话是否在对应频道的已提交记录里，再核对当时有没有答复。若下一次是同一受众，近期对话、可复用的模型上下文或已整理场景都有可能提供线索；跨受众、换句柄、窗口裁剪或摘要没有保留细节时，不能仅凭 `actorSession.id` 相同就断言模型看到了它。不要用全局禁令掩盖上下文缺口。

**设备回执的边界：** [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 会尝试写入确认发言，但本身不通知 D0。后续合适的整理可以读到它，没有立即整理的保证。[`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 在平台确认后不会因本地保存失败重发。手动 `triggerD0` 证明的是“可读”，不是“已经自动触发”。

继续读 [会话游标](actor.md)、[连续经历](../CONTINUOUS-MEMORY.md) 或 [轨迹与证据](../TRAJECTORY.md)。
