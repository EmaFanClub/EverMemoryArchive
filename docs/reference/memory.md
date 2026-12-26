# 记忆与归档

要判断一句约定是否有机会影响下一次决定，分开查四件事：当时有没有发生、是否写入、是否被整理、下一次实际给了什么。即使四项都成立，也不能保证模型一定照做。

## 各份记录的职责

| 记录 | 写入与读取 | 不是 |
| --- | --- | --- |
| `chat-session.json` | 前台和确认回执写入的消息、逻辑会话和传输游标 | 各入口各一套人设 |
| `cognitive-state.json` | 场景、时期索引和 `sessionTurnCursors`，供前台按范围读取 | 逐字聊天全文 |
| `cold-archive.sqlite` | 原始回合存档，由场景的 `archiveRef` 指向 | 每次都要塞进模型的上下文 |
| `experience.json`、`episodes.json`（[`episodePath`](../../packages/ema/src/cognition/continuous-memory.ts) 沿用已有文件） | 有绑定的私有活动、展示或共同经历投影 | 眼前画面、设备权限或全量聊天 |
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
| World 与主动联络 | [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 只给第一条匹配发帖传入 `os`，没有发帖回执就不写发言。[`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 单独写设备确认时不附加 OS |
| 整理与读取 | `committedActorTurns` 从该批首条已发记录读取 `latentOS`。D0 在整批都没有 OS 时把 `innerOSArc` 留空。前台的 [`dialogueLines`](../../packages/use-ema/src/services/actor-runner.ts) 只投影台词等信息，[`privatePairs`](../../packages/ema/src/cognition/actor-memory.ts) 也不会拼回独白 |

因此，有路径确实读取了 OS，但不能从存档里有这个字段推断每轮都带入了它，更不能据此断言它改善了角色表现。

## D1 与下一轮可见性

索引超过配置的字节阈值时可进入 [`EmaMicroDreamEngine.runCompressionDreamD1`](../../packages/ema/src/dreaming/micro-dream.ts)。压缩允许改变呈现形式，但不能扩大记录原有的可见范围。

- 对外回合：[`actorDialogue`](../../packages/ema/src/cognition/actor-memory.ts) 按 World 与频道选最近可见消息，[`memoryScope`](../../packages/ema/src/cognition/actor-memory.ts) 解析绑定的记忆范围。[`sceneWindow`](../../packages/ema/src/cognition/actor-memory.ts) 在混合范围的时期中只回取可见子场景。
- 私有回合：[`actorFrame`](../../packages/ema/src/cognition/actor-turn.ts) 合并私聊对、场景与获授权的生活投影。[`actorProjection`](../../packages/ema/src/cognition/actor-turn.ts) 在预算内裁剪。是否有这份绑定由宿主决定。
- 全局人格前缀：[`prefixMemory`](../../packages/ema/src/cognition/actor-memory.ts) 排除带范围和实时生成的场景，不把一个群里的约定升级成面向所有人的规则。

## 例子：一句“以后不用表情”

先看这句话和真实答复是否都在同一频道的已提交记录里。若下一次是同一受众，近期对话、可复用的模型上下文或已整理场景都有可能提供线索；跨受众、换句柄、窗口裁剪或摘要没有保留细节时，不能仅凭 `actorSession.id` 相同就断言模型看到了它。不要用全局禁令掩盖上下文缺口。

**设备回执的边界：** [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 会尝试写入确认发言，但本身不通知 D0。后续合适的整理可以读到它，没有立即整理的保证。[`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 在平台确认后不会因本地保存失败重发。手动 `triggerD0` 证明的是“可读”，不是“已经自动触发”。

继续读 [会话游标](actor.md)、[连续经历](../CONTINUOUS-MEMORY.md) 或 [轨迹与证据](../TRAJECTORY.md)。
