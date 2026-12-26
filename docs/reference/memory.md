# 记忆与归档

**角色可以接着刚才的话往下想，不必等后台整理。** 前台沿用上文，处理眼前的交谈和观察。与此同时，后台从部分已入档的交谈中提取摘要和关键事实，供日后回忆。此刻能接上话，不保证很久以后还能想起原话。

## 在场与入档

你和她在 Room 读书。你把阅读灯调亮，又说「从第三章接着读」。灯光变了，她能否察觉取决于[她能感知的范围](perception.md#现场与见证)；[注意力](attention.md#从感知到行动)结合她正在做的事和先前的牵挂，决定何时把变化交给她判断。你说的那句话则作为来信直接进入前台，不必等下一次观察。

这一轮正常结束，她没有答话。宿主把你的原话和她的空回复[一起入档](actor.md#提交与回执)。记录能确认你提过建议、她没有开口，却不能证明她答应了或已经翻到第三章。实际读到哪里，要看[阅读进度](storage.md#世界与适配器)。

## 角色的私有表达

**角色不必把每个念头写成笔记。** 她可以在当前会话里接着自己的[私语](actor.md#任务与回复)往下想。 换用新会话时，EMA 不保证能找回没留档的话。聊天档里没有记录，不能证明她没想过，也不能据此断定 Penguin 没留下[会话追踪](storage.md#运行与退出)。

按设计，用户按需请来并授权的 Teacher 只能旁观角色当轮表达出来的想法，不能读取模型的隐藏推理。**目前 Teacher 还不能实时旁观。**

角色可以选择用 [`penguin ema act note`](#cli) 记一笔。私聊提交时，宿主把笔记[存入回复](../../packages/use-ema/src/studio-chat.ts#L209)的 `os` 字段。即使没有台词，工坊也能[单独显示](../../packages/use-ema/workbenches/ema/ui/src/chat.ts#L100)。后台的[自动评分器](../../packages/ema/src/dreaming/forgetting-teacher.ts#L17)在事后抽查[已确认的记录](../../packages/ema/src/cognition/turn-evidence.ts#L102)，不是用户请来的 Teacher。

## 近期对话的选取

**近期对话按角色选取，不按聊天窗口分配条数。** [沿用原模型会话](actor.md#换了现场如何接续)时，前台只补入新增的对话和[迟到的回执](../../packages/use-ema/tests/actor-observation.spec.ts#L944)。需要新建会话时，宿主从本角色的[聊天档末尾向前选取](../../packages/ema/src/cognition/actor-memory.ts#L180)，再按[入档顺序](../../packages/ema/tests/actor-turn.spec.ts#L175)交给她。

- 房间和工坊的私聊取同一来源、同一批次中[相邻的来信和答复](../../packages/ema/src/cognition/actor-memory.ts#L128)。正式提交的空回复算作沉默，只有来信的残段不算。没有批次号的旧 Studio 对话只取有台词的完整记录。
- 外部来信和已确认的发言逐条选取，不能仅凭相邻就把两条消息配成问答。比如，她打算在 QQ 连发「稍等」「我读完这页就来」。第一条得到了[发送确认](world.md#qq-来信与主动联系)，第二条被新来信打断。回合提交后，聊天档只把「稍等」记作她的发言，不能把第二句当成承诺。

[选取上文](../../packages/ema/src/cognition/actor-memory.ts#L216)时，前台沿用本轮已读的会话快照。没有快照时，按入档顺序扫描[会话正本](storage.md#会话与锁)，取本轮容得下的最近一段。读取不会触发[旧档迁移](migration.md#旧会话与回执)。新库损坏时，[不回退到旧档](../../packages/ema/tests/actor-turn.spec.ts#L288)，也不把读到一半的对话交给角色。

**在线整理读的是角色的聊天档，不是模型的输出流。** 从[历史追踪](../../packages/ema/src/cognition/trace-parser.ts#L180)还原 QQ 发言时，只认同一轮主任务中[调用编号相符](../../packages/ema/tests/grounded-turns.spec.ts#L65)的 `mcp__ema__post` 调用和成功回执。世界、频道和发送条数必须吻合，消息编号与 `sentMessages` 中的正文逐条对应。不能从普通回复、命令参数或 Shell 输出推断她在 QQ 说过什么。

## 后台整理与回忆索引

**宿主决定哪些交谈可以整理。** 处理外部来信、延迟唤醒或有发送回执的空闲唤醒后，宿主[通知后台](../../packages/use-ema/src/services/companion-runtime.ts#L159)。后台从本代会话的整理进度继续读[已提交的记录](../../packages/ema/src/cognition/actor-memory.ts#L57)，按来源和频道分批。若读取进度后、扫描记录前[重置了聊天](../../packages/ema/tests/actor-session.spec.ts#L74)，就丢弃这一批。目前在线整理只取外部频道的交谈，包括私信。Room、工坊和旧 Studio 私聊即使进入了前台上文，后台也会跳过。

**把一段交谈整理成场景。** 后台先保存可按场景查回的原文，再提取摘要和关键事实。摘要有效时，才把这些线索和原文位置写入回忆索引，同时记下整理进度。这一步在代码里叫 [D0](../../packages/ema/src/dreaming/micro-dream.ts#L163)。如果摘要生成失败，可能已有原文，却还没有可用的索引。

**把多个场景归入一个时期。** 索引超过设定的容量时，后台尝试合并较早的场景，检查压缩后能否根据索引回答原文中的事实问题。通过校验才采用新索引。这一步叫 [D1](../../packages/ema/src/dreaming/micro-dream.ts#L297)。它只压缩已有索引，不能补上从未整理的私聊。

## 回忆的边界

下一次交谈或观察时，前台可以同时取用近期原话、[索引中的摘要和关键事实](../../packages/ema/src/cognition/actor-memory.ts#L312)以及有权读取的生活经历。其中，取自索引的内容[最多占 4096 字节](../../packages/ema/src/cognition/actor-memory.ts#L267)，每个场景先放摘要，再放事实。这些材料连同标记合计[不超过 8200 个 UTF-8 字节](../../packages/ema/src/cognition/actor-turn.ts#L95)。空间不足时，先精简较早的场景和活动，再从最早的一条外部消息或一对私聊开始舍去。单次交谈太长也可能只带入节选。取舍不改写原档。

[四天后](../../packages/use-ema/tests/actor-observation.spec.ts#L611)，你们已经在 Room 和工坊又聊了七轮，期间她也向别人发过一句问候。只要篇幅容得下，重建上文时仍能找回「从第三章接着读」。下一轮沿用这个会话，不再重送这段原话。

如果后来的交谈把这句话挤出了可带入的范围，她在重建上文时就可能想不起来了。原话还在 Room 私聊记录里，后台却没有为它生成场景摘要。书签只能说明上次读到哪一页，不能告诉她你希望从哪一章接着读。

## 回忆的验证

聊天档能证明你提过「第三章」。重取原话时，要认清这是谁的提议；若同样的话说在外部频道，还要看摘要有没有把提议写成承诺。即使[本轮输入含有原话](../../packages/use-ema/tests/actor-observation.spec.ts#L631)，也要看她怎样用。比如你只问：「上次我提议从哪儿读？」她能答出「第三章」，又没把提议误当成阅读进度，才算用对了这段记忆。

`included` [只列出本轮材料的类别](../../packages/ema/src/cognition/actor-turn.ts#L125)。`dream-telemetry.jsonl` 记录整理开销和[候选索引的抽样校验结果](../../packages/ema/src/dreaming/micro-dream.ts#L460)。两者都不能证明她注意到、用对了哪句话，也不能据此推算她平时会忘掉多少。

在工坊角色页点「问 Teacher」，可以[查询本次运行的整理结果](../../packages/use-ema/src/services/teacher-setup.ts#L183)：最近一次整理是否把场景写入索引，最近一次压缩前后索引有多大、是否采用了新索引。两次记录未必来自同一批交谈。查不到记录，不代表过去没有整理过。
