# 记忆与归档

她刚在 Room 调暗了灯，拿起手机准备联系朋友。朋友看不见那盏灯，她却仍然知道自己刚做了什么。她可以说「房间里舒服多了」，也可以只问一句「还醒着吗？」**同一个 Actor 的经历应当连续。想得起来，和愿不愿意讲给眼前的人听，是两件事。**

换谈话对象会改变她怎么说，不应替她换掉过去。如果出于安全要求，两组经历必须彼此隔离，就应分别创建独立的 Actor。当前实现还存在[切换现场时的断点](actor.md#切换现场时的实现差距)：有些经历在她做决定之前就被系统按频道筛掉了。

## 各份记录的职责

- **原话和摘要。** `chat-session.json` 保存已提交消息。把回合整理成场景叫 D0，把场景索引进一步压缩、归入时期叫 D1。索引与游标在 `cognitive-state.json`，场景的 `archiveRef` 指向 `cold-archive.sqlite` 里的原始回合。能回查不等于每轮都发送全文。
- **生活和回执。** 有私有绑定时，`experience.json` 提供近期活动、感受、共同经历和已展示的话；`episodes.json` 提供最近 72 小时已得知的活动结果，不把进行中的事写成完成。
- **主动留下的内容。** 备忘与书签有自己的范围。来信不会自动变成全局行为规则。文件位置、两份同名的 `trajectory.sqlite` 和保留条件见[存储与恢复](storage.md)。

## 从提交到 D0

托管端在 [`createCompanionMicroDreamCoordinator`](../../packages/use-ema/src/services/companion-lifecycle.ts) 为引擎注入 `readActorTurns`。这个读者从角色的聊天存档读取已提交记录，不去模型服务拼历史。

[`committedActorTurns`](../../packages/ema/src/cognition/actor-memory.ts) 从本代 `start` 和已整理游标较大者开始。没有 Actor 游标时不读旧模型会话兜底。它跳过 Studio 等不参与这条整理流的消息，按实际追加批次分组，遇到另一个 World 或频道时结束本批。**分批整理可以保留事情发生的场合**，不表示下一批属于另一个角色，也不删除上一批。

[`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 在入站批次、延迟唤醒和满足回执条件的空闲唤醒后通知 [`EmaMicroDreamCoordinator.notifyBatchProcessed`](../../packages/ema/src/dreaming/micro-dream-coordinator.ts)。整理在后台串行执行，通知可合并，不能把一次通知解释成对所有积压记录的无限扫描。

[`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 先按场景标识保存原始记录，再请求摘要。摘要无效时不推进游标。摘要有效时在状态锁内更新场景索引和游标。已有冷档并不证明摘要已提交。独立轨迹回放有自己的来源，与在线 Actor 日志不是两条同时生效的读路径。

**设备回执的边界：** [`prepareQQDelivery`](../../packages/use-ema/src/services/chat-session.ts) 会尝试写入确认发言，但本身不通知 D0。后续整理可以读到它，没有立即整理的保证。[`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 在平台确认后不会因本地保存失败重发。手动 `triggerD0` 证明的是“可读”，不是“已经自动触发”。

## OS 到底在哪里被用到

这里的 OS 是角色愿意留下的感受，不是模型服务的内部推理。现在没有每轮必填的独白。判断它是否生效，需要分别检查“有记录”“参与整理”和“下一次输入可见”。

| 阶段 | 实际读取与写入 |
| --- | --- |
| 来源 | 角色可以用 [`penguin ema act note`](#cli) 留一句感受。独处时的自然文字也可作为当时的感想。[`splitActorText`](../../packages/ema/src/cognition/turn-evidence.ts) 只在旧轨迹和离线训练里读成对标签；在线的 [`publicSpeech`](../../packages/ema/src/cognition/turn-evidence.ts) 只处理旧私密标记，不从台词中提取新记忆或动作 |
| 工坊 | [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) 把自愿留下的 `os` 放进回复记录。Studio 私聊不属于上述 World D0 来源 |
| World 与主动联络 | [`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 和面向外部频道的 [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 只把同一 World、同一频道确认发出的消息记为角色发言。没有回复的来信也可以单独入档。[`appendWorldPosts`](../../packages/use-ema/src/services/chat-session.ts) 只给首条发言附上本轮的 `note`，存为 `os`。设备草稿和最终回答都不算发帖；独立到达的设备确认不附 OS |
| 整理与读取 | `committedActorTurns` 从该批首条已发记录读取 `latentOS`。D0 在整批都没有 OS 时把 `innerOSArc` 留空。前台的 [`dialogueLines`](../../packages/use-ema/src/services/actor-runner.ts) 只投影台词等信息，[`privatePairs`](../../packages/ema/src/cognition/actor-memory.ts) 也不会拼回独白 |

因此，有路径确实读取了 OS，但不能从存档里有这个字段推断每轮都带入了它，更不能据此断言它改善了角色表现。

## 动作、说话与回执

例如，角色先调暗灯光，再说「这样舒服些」。这不是一条笼统的“已执行”记录：

- **灯调暗了吗？** [`Journal.finish`](../../packages/ema/runtime/actor/journal.mjs) 核对同一回合号和动作。若 World 已在回答结束前结算，就直接记完成或中断；仍在进行则只记开始，由 [`Journal.result`](../../packages/ema/runtime/actor/journal.mjs) 核对后到的终态。[`timeline`](../../packages/ema/runtime/actor/continuity.mjs) 不按预计结束时间补写完成。一次无动作的成功回合也不算一次实体操作。
- **那句话显示了吗？** [`Contact.acknowledge`](../../packages/ema/runtime/actor/contact.mjs) 按客户端、回合号、现场版本和有效期核对一次性 `spoken` 回执。先动作后说话时，原计划可能没有 `wantsSpeech`。反过来，有开口意愿或转头回执 `shown` 也不能代替 `displayed`。轨迹只记展示时间，已显示的文字才可进入私有经历。
- **没说话就没有私聊记录吗？** 工坊成对提交来信和回复。[`privatePairs`](../../packages/ema/src/cognition/actor-memory.ts) 保留同一批次、同一私聊里紧邻的两条记录；回复正文明确为空时，保留用户原话并让 `self` 为空。不用独白代替台词，不拼接孤立来信；旧档没有批次号时只接受有台词的完整对话。

## D1 与下一轮可见性

索引超过配置的字节阈值时可进入 [`EmaMicroDreamEngine.runCompressionDreamD1`](../../packages/ema/src/dreaming/micro-dream.ts)。**已经写入、整理成摘要、下一轮实际想得起来，不能互相推断。** 最近的原话不必等 D0 就能用；有了摘要，也可能在检索时落选。

**现在，换个场合可能接不上刚才的事。** 除了篇幅有限，还有三处会在模型作答前改变它拿到的线索：

1. **近期对话。** [`actorDialogue`](../../packages/ema/src/cognition/actor-memory.ts) 只取同一 World、同一频道的近期消息，连角色自己刚说过的话也照此过滤。绑定后的 Room 和工坊私聊则由 [`actorFrame`](../../packages/ema/src/cognition/actor-turn.ts) 取私聊对、场景和生活经历。她在 QQ 答应稍后读书，回到 Room 时这句承诺可能不在输入里。
2. **整理后的场景。** [`memoryScope`](../../packages/ema/src/cognition/actor-memory.ts) 根据当前路线确定范围，[`sceneWindow`](../../packages/ema/src/cognition/actor-memory.ts) 只取匹配的场景。一个时期若包含多个范围，就只取其中匹配的子场景。[`prefixMemory`](../../packages/ema/src/cognition/actor-memory.ts) 也不把实时经历写进通用人格前缀。给经历标明出处和让她只能想起这一处的事，效果不同。
3. **主动联系。** [`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 先整理她的近期经历，但在主动联系外部对象时，不把这份经历和现场观察交给模型。开头的例子里，灯确实调暗了，回执也可能还在；轮到她决定怎样开口时，刚才调灯这件事却可能不在输入里。

**发给谁是另一个问题。** [`routePosts`](../../packages/use-ema/src/services/inbox-receipts.ts) 核对发帖回执属于哪个 World、哪个频道，避免把发给甲的话记成发给乙。它不判断角色应该记得什么，更不能替她判断一句话说给谁听才合适。

[`actorProjection`](../../packages/ema/src/cognition/actor-turn.ts) 还会按输入预算裁剪。[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 的 `included` 只报告本轮实际提交的片段类别。复用句柄时，没重发的相同片段不报 `continuous`，不表示上轮内容已消失。72 小时是选取回执的窗口，不是强制更换句柄的期限。见[游标与传输](actor.md#游标与传输)。

## 例子：一句“以后不用表情”

一个朋友说「和我聊天以后不用表情」。她可以记得这位朋友的偏好，和别人聊天照样用表情。反过来，同一个朋友换到另一个频道，约定也没有因此失效。若她没接上，先核对原话和答复是否已提交，再查摘要是否保留细节、这次输入或沿用的上下文里是否有线索。仅凭 `actorSession.id` 相同不能确认连续性，把个人偏好写成全局禁令也解决不了这个问题。

继续读[连续经历](../CONTINUOUS-MEMORY.md)、[轨迹与证据](../TRAJECTORY.md) 或[会话与锁](storage.md#会话与锁)。
