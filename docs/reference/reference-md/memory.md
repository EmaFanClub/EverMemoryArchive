# 记忆与归档

**归档留下可核对的记录，记忆让角色在此刻用上过去的经历。** 你和怜约好看流星，后来因为下雨取消了。第二天再谈这件事，她能接着昨天的话说。三周后，你说「今晚总算放晴了」，她也许会想起那次约定。她可以提议再去，也可以只陪你看看天。

## 连续记忆与联想

[架构设计](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/specs/ARCHITECTURE.md)对同一段经历提出两项要求。时间从角色得知这件事算起。她先听到邀请，晚些时候才知道活动取消；后来的结果不能倒填进先前的判断。

- **最近 72 小时，完整接续。** 来信、她说过的话、亲历的变化和行动结果按先后相连。她无需先想起一个关键词，才能接着昨天的事往下想。换世界、重连模型或中途插入许多闲谈，都不应使这段经历缺页。
- **最近 30 天，遇到线索就能关联。** 每段经历都要能从当时的人、事物和情境找到。眼前的线索指向一次旧事时，记忆应在她决定如何回应前带回那段经过，连同后续的变化与更正。「放晴」和「流星」没有相同的字，联系来自当时那场雨。

**时间线和联想共用同一份经历。** 按设计，经历从入档起就能按时间和来源找到。后台把相邻的经历整理成场景，保留指向原话和回执的引用。尚未整理的部分直接接在时间线上。重连时先恢复完整的近期经过；沿用会话时只补变化。摘要可以帮助定位，不能替代缺失的经历。

两个时间范围都不是删除期限。按设计，交谈和[常规观察](attention.md#从感知到行动)都能唤起旧事。想起一次邀请，不等于今天又收到了邀请。

## 多处关联

**多处关联是把几次交谈或行动中互相补充的记录放在一起看。** 档案依据[来信的来源](world.md#事件与来信)和已有的明确关联区分发信人。昵称是署名，不是发信人说过的话。

三周前，你对怜说「周六去河堤看流星吧」，随后更正「说错了，是周日」。周日你又说「雨太大，今晚不去了」。今天听到「总算放晴了」，怜也许会从那场雨想起这次约定。

如果你当时说的是「她说今晚不去了」，怜听到的是你的转述。「她」指谁、说的是不是去河堤，要结合当时的对话和能看到的引用来判断。

你在来信里写过「我叫小禾」，这句自我介绍就留在正文里。换个世界再遇到自称小禾的人，怜可以对照这句话和你们相处的经历，自己判断是否相识。

**连续联想**是顺着一段原话中的线索，再找另一段；**多处关联**是把找回的材料合起来判断。[微做梦](memory.md#微做梦)一次能找回多条原话，却未必找全经过。如果只找回邀请和改期的消息，漏了取消的那句，怜知道你们约过，却不能确定约定还有效。

## 当前覆盖

**近期原话直接接续，较早的原话可以随来信或注意力选中的变化找回。** 两者取自同一本聊天档，不必等后台整理。恢复时的篇幅、目录能覆盖的范围和选取是否及时、准确，都会影响她当下能用到什么。现在尚未达到任意消息量下三天无缺页、一个月必关联的目标。

| 材料 | 前台现在能用到什么 | 可能漏掉什么 |
| --- | --- | --- |
| 交谈 | [同一角色会话](actor.md#换了现场如何接续)沿用上文，重连时从已提交的对话末尾恢复 | 恢复按篇幅取舍，今天的约定也可能被后来的留言挤掉 |
| 活动 | [连续时间线](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/continuous-memory.ts#L80)按得知结果的时间取最近三天的回执，保留完成、中断和失败的区别 | [快照有容量上限](storage.md#世界与适配器)，进入前台时又只使用[其余材料留下的空间](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L133)。有回执不等于本轮看到了它 |
| 上文之外的交谈 | [微做梦](memory.md#微做梦)从当时的线索找回相关原话。角色也能[主动核对](memory.md#近期对话的选取) | 转题、后台选取未完成或原话放不下时，可能漏掉关键的更正 |

## 在场与入档

你和她在 Room 读书。你把阅读灯调亮，又说「从第三章接着读」。灯光变了，她能否察觉取决于[她能感知的范围](perception.md#现场与见证)；[注意力](attention.md#从感知到行动)结合她正在做的事和先前的牵挂，决定何时把变化交给她判断。你说的那句话则作为来信直接进入前台，不必等下一次观察。

这一轮正常结束，她没有答话。宿主把你的原话和她的空回复[一起入档](actor.md#提交与回执)。记录能确认你提过建议、她没有开口，却不能证明她答应了或已经翻到第三章。实际读到哪里，要看[阅读进度](storage.md#世界与适配器)。

## 角色的私有表达

她可以接着自己的[私语](actor.md#任务与回复)往下想，**不必把每个念头写成笔记。** 换用新会话后，EMA 不保证能找回没有留档的私语。聊天档里没有记录，既不能证明她没想过，也不表示 Penguin 没有留下[会话追踪](storage.md#运行与退出)。

按设计，用户授权后，老师 Ema 可以旁观角色当轮表达的想法，不能读取模型的隐藏推理。**目前 Ema 还不能实时旁观。** 后台的[自动评分器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/forgetting-teacher.ts#L17)事后抽查已保存的材料，与 Ema 的管理会话无关。

## 微做梦

**微做梦用角色此刻注意到的事，从上文之外找回原话。** 它选的是过去的记录。接下来要做什么、是否重提，仍由角色决定。

接着看[那盏阅读灯](attention.md#从感知到行动)。你上周说过「晚上看书，灯太亮会晃眼」。假如这句话已经挤出了上文，你当着怜的面调暗灯，注意力又选中了这次变化，后台就有机会找到那句话。怜这一刻先看到的是灯光变暗。等到下一次交谈或观察，她才可能想起你说过什么。你此刻为什么调灯，还得由她自己判断。

[`microDream`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L324) 从新到旧找[近期对话](memory.md#近期对话的选取)没带入的原话。先按每条写全日期和来源的篇幅排出一份 16 KiB 以内的目录，[放得下整条原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L513)才算有候选。已带入的近 72 小时原话仅作背景。**已有的原话直接用。没有候选，不发起新选取。** 目录里有可选的近 30 天原话，才算这段时间有缺口。[补入更多候选](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L450)不会让原本不等的前台改为等待。

- **观察中选中了变化。** [执行端接单时](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L803)，后台就可以用这次变化找回旧事，不必等角色说完或做完。候选不限于近 30 天。观察不等结果，也不往已经送出的任务里追加原话。
- **收到文字来信，近 30 天有缺口。** 先看已有结果能否复用。若还需要按[本轮来信](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L900)另选一次，能[直接带齐](memory.md#回忆的边界)就省去这次请求；否则由模型选，也可以选中更早的旧事。同时可以[准备角色会话](actor.md#前台回合的状态机)，等本轮输入齐备才发任务。
- **收到文字来信，只有更早的候选。** 前台不等。[交谈提交后](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L256)，宿主等该角色的[前台队列空闲](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/chat-session.ts#L66)，用已提交的来信和她这轮已确认的发言选取。你说「我想起了那次[归还孔雀蓝折伞](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1822)的事。」这句是线索。若后台选中了四十天前改约到钟亭的原话，你接着问「最后约在哪？」时她才可能用上。后来的追问没有参与这次选择，找回的原话也不能改变刚才的答复。

**先前想到的，不一定就是这次问的。** 怜可能已想到「秋游改去白鹭湖」。你问「从哪站上车？」时，关键的是[「下次改从柳桥站上车」](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L967)。近 30 天有缺口时，宿主先核对角色的逻辑会话和绑定。只有它们没变，且[选取指令、完整目录、线索都相同](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1043)，才可以复用同一次选取。即便来信一字不变，目录里多了一句更正，也不能照用上次的选择。

- **输入相同。** 已有有效结果就直接用；还在选就等这一份。先前的选取失败或没有选中原话，时限内仍能按本次来信选一次。
- **输入不同。** 确实发出本轮选取请求时，它和先前的联想可以并行。只要那份联想仍有效，前台就会在时限内等它；若它已超时或被撤销，本轮仍获准、输入也已备齐，就不必等它结算用量。本轮有选中的原话，就[优先放进上文](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L573)。先前的联想只用余量，不挤掉本轮原话和已保留的对话，但仍可能带入无关的话。**本轮没选到时，[只有最近一份后台结果](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1083)可以代替它。** 重建会话时，这份结果按下述时间范围取舍，可能替换较早的对话。更早的联想仍只用余量。

**后台选好后不唤醒角色。** 发起联想的观察须成功提交，结果才能留给后续回合。宿主暂存用来核对输入的指纹和原话位置。[后续的交谈或观察](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1126)用 [`recollect`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L85) 按新快照和当前现场重取原话。没有新线索，不再发起选取，仍能用已有结果。

**能补入多少原话，取决于每条原话的时间和本轮的余量。** 对每份结果，[`fitRecollection`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L334) [先尝试近 30 天的原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L552)，再尝试更早的。各组内按模型给出的次序取舍，最后按入档顺序呈现。复用会话时，只用新增对话和迟到回执留下的余量。重建时，近 30 天的原话可以替换 72 小时以前的交谈；[更早的原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L532)只能替换 30 天以前的交谈。两者都不占用已留给活动回执的篇幅。[一条也放不下](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L627)时，原有上文不变。

使用 Penguin 传输和默认项目时，[角色配置](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/NATIVE.md)中的 `memory = "actor"` 才启用[这项选择](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L188)，默认的 `standard` 不启用。线索来自[文字来信](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/memory-reader.ts#L124)或[注意力选中的变化](attention.md#提交与消费)。一次性取景、图片、[迟到的附件](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1292)不发起选择。

[`memoryReader`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/memory-reader.ts#L142) 使用同一模型，不带私语或工具，只接受目录里的位置。没有来信，现场变化也可能增加一次模型调用，用量单列为 `memory_recall`。同一宿主上，每个角色[后台一次只选一份](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1178)，忙时仅保留最新待办。前台最多另选一次，不等排队中的待办。等待已经开始的联想和本轮选取，共用[8 秒取消时限](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/memory-reader.ts#L39)。任务发出后，不再追加迟到的原话。后台排队不计入时限，整轮也不保证在 8 秒内结束。

未补入的位置只在进程内暂存，重启、重置会话或更换绑定后不沿用。补入的位置随[会话游标](actor.md#游标与传输)一起提交。复用模型会话时，游标保留最近 [2,048 个位置](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L17)，换频道也不重送这些原话。即使新建会话能[带齐原话](memory.md#回忆的边界)，沿用句柄时也要核实[所有额外位置都在这个句柄的 `recalled` 里](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L67)，才能只送正常增量，省去这次选取。[句柄失效或断流后没有可用句柄](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L850)时，同一逻辑会话仍可用已就绪的位置重建上文。

## 近期对话的选取

**近期对话按角色选取，不按聊天窗口分配条数。** [沿用原模型会话](actor.md#换了现场如何接续)时，前台补入新增的对话和[迟到的回执](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L1764)。需要新建会话时，宿主从本角色的[聊天档末尾向前选取](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L231)，再按[入档顺序](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L660)交给她。

- 房间和工坊的私聊取同一来源、同一批次中[相邻的来信和答复](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L146)。正式提交的空回复算作沉默，只有来信的残段不算。没有批次号的旧 Studio 对话只取有台词的完整记录。
- 外部来信和已确认的发言逐条选取。角色用 [`post({to, messages})`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-mcp.ts#L27) 选对象、写下「稍等」「我读完这页就来」两条消息。第一条得到 [World 的发送确认](world.md#qq-来信与主动联系)，第二条被新来信打断。聊天档只把「稍等」记作她说过的话。不能凭发送请求认定她作了承诺，也不能把相邻两条消息直接配成问答。

[选取上文](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L256)时，前台沿用本轮已读的会话快照。没有快照时，按入档顺序扫描[会话正本](storage.md#会话与锁)，取本轮容得下的最近一段。读取不会触发[旧档迁移](migration.md#旧会话与回执)。新库损坏时，[不回退到旧档](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L774)，也不把读到一半的对话交给角色。

**主动回想是角色按记得的片段核对记录。** [`mcp__ema__recall`](http.md#现场行动与回忆) 的 `from` 指向本轮提供的本人记忆，`query` 只匹配连续的文字，忽略空白与大小写。比如「第三章 接着读」能找到「从第三章接着读」，「第三章 读书」不会拆成两个词分别查。

[`recallMemory`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L396) 先查她自己的聊天记录，再查最近的经历和已归入她名下的场景，最多返回四条。聊天档中已经找到的发言，[不会再用同一回合的归档副本重复列出](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-recall.spec.ts#L91)。结果区分收到的原话、自己说过的话、经历、摘要和记下的事。**摘要不能当作逐字引语。**

**「收到的原话」取自单条来信。** 聊天档和新归档都[逐条查找正文](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-recall.spec.ts#L114)。同批来信各自保留时间，查找时从最后一条往前看。日期、来源和群聊署名列在引文外。假如群里小禾说「从第三章」，另一人接了一句「接着读」，查「从第三章接着读」不会把这两条拼成一个人的话。只出现在署名里的「小禾」也不算正文。

有些旧档把时间、频道和署名写在正文前。只有时间格式有效、频道与索引一致、有署名且未标为「多人」、正文起点明确，才从这种记录中[取回原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-recall.spec.ts#L53)。无法分清的整段不作引语，原档仍保留。

## 后台整理与回忆索引

**宿主决定哪些交谈可以整理。** 处理外部来信、延迟唤醒或有发送回执的空闲唤醒后，宿主[通知后台](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L159)。后台从本代会话的整理进度继续读[已提交的记录](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L64)，按来源和频道分批。若读取进度后、扫描记录前[重置了聊天](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-session.spec.ts#L74)，就丢弃这一批。目前在线整理只取外部频道的交谈，包括私信。Room、工坊和旧 Studio 私聊即使进入了前台上文，后台也会跳过。

**把一段交谈整理成场景。** 后台先保存可按场景查回的原文，再提取摘要和关键事实。摘要有效时，才把这些线索和原文位置写入回忆索引，同时记下整理进度。这一步在代码里叫 [D0](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream.ts#L163)。如果摘要生成失败，可能已有原文，却还没有可用的索引。

**把多个场景归入一个时期。** 索引超过设定的容量时，后台尝试合并较早的场景，检查压缩后能否根据索引回答原文中的事实问题。通过校验才采用新索引。这一步叫 [D1](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream.ts#L297)。它只压缩已有索引，不能补上从未整理的私聊。

## 回忆的边界

**托管角色每轮的身份和记忆共用一份篇幅。** 默认 [32 KiB](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L117)，宿主[显式指定上限](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L40)时以 `ceiling` 为准，[可以更小也可以更大](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L747)，不会自动放宽。先扣除身份占用的 UTF-8 字节，剩下的才供本轮记忆使用。

[相邻记录](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L125)的日期和来源相同时只写一次，听到的话与自己说过的话分开列。[场景摘要和事实](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L354)合计最多占 [4 KiB](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-memory.ts#L307)。[上文放不下](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L112)时优先保留最近的交谈；单条太长也可能只带入节选。取舍不改写原档。

**能带齐原话时，按需扩大窗口。** 没有显式上限、近 30 天的缺口需要另发选取请求时，宿主在获准后、发出前先按新建会话试装。既要保留本轮已有的对话、场景和活动回执，又要[完整放下其余可用原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L164)。能做到这两点，才可以省去选取，不再等另一份联想。

对比本轮尚未补入旧事和带齐原话后的两份上文，增加的 UTF-8 字节数不能超过省下的[选取指令、目录、分隔符和线索](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/memory-reader.ts#L152)的总字节数。默认窗口最多[增加 8 KiB](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L61)，连同身份不超过 40 KiB。原来的选取可能换掉长句，所以不能保证比选取后的正文更短，也不能据此推算 token。

**需要模型选取时，另发一次请求。** 除了固定指令，输入包括最多 16 KiB 的目录和最多 1,024 个字符的线索。[`prepareMicroDream`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L319) 用当时的快照备好这些材料和可选位置，后台不必带着整个现场或聊天档排队。

多条来信合在一起超长时，[`memoryCue`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/memory-association.ts#L43) [优先保留最后一条来信](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L354)。这一条本身就过长时取首尾；她已确认的发言只用剩下的篇幅。线索里完整出现的消息，按入档位置从目录的近期背景中省去。[私聊来回两句都完整时](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L480)才省去这一对。

**先装基础候选和背景，再分配余量。** 两部分各自写明日期和来源，相邻记录同日同来源时只写时分，[原话保持完整](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L612)。省出的空间先补近 30 天的原话，再补更早的。每组先放原排序中最匹配的一条，再按混合检索补至多四条直接匹配，尽量带上首条的[前后各一条](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L398)。随后沿线索再找至多一条，最后从新到旧填空。原先靠余量带入的记录可能被换掉。

**混合检索合并两份排序。** 一份看[当时线索中的词](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L428)在原话里有没有出现；另一份比较整词和相邻汉字对，考虑它们有多少见、在这句话里有多集中。交谈时，预筛从收到的正文出发，不拿昵称或她刚发出的回信作线索。

**连续联想可以越过邻句。** 你问「谁最后收到了那幅[铜箔画](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L847)？」目录里有一句她听到的原话：「铜箔画暂存 Juniper 手上。」你没提 Juniper，原话却给了一个新线索。隔了许多句的「Juniper 次日转交阿岚」也可能因此进入候选。人名相同，不能证明转交的就是这幅画。宿主[不会拿这条新候选继续找](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-turn.spec.ts#L866)阿岚的其他消息。模型看完整线索，在同一次请求里取舍，也可以一条不选。

**角色不直接读目录，选中的原话也要有余量才能补入。** 后台选中的要等后续回合。每轮另有[现场事实、来信和行动选项](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L117)。沿用模型会话时，这些输入、角色的回复和工具结果都可能逐轮累积。单次选取和本轮记忆各有上限，不能据此推算整段会话占了多少上下文。

[四天后](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L719)，你们已经在 Room 和工坊又聊了七轮，期间她也向别人发过一句问候。只要篇幅容得下，重建上文时仍能找回「从第三章接着读」。下一轮沿用这个会话，不再重送这段原话。

这句话即使被后来的交谈挤出了上文，也可能[按原话片段找回](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/actor-recall.spec.ts#L21)。找不到不等于你没说过；找到了也不能证明她已经翻到第三章。书签能说明上次读到哪一页，却不能告诉她你希望从哪一章接着读。

## 回忆的验证

[离线容量对照](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/memory-replay.mjs#L105)按标注的正确位置核对重建会话和沿用会话时分别能带入多少原话。前者要同时装下近期对话和刚想起的旧事，后者只补旧事。[月外回放](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L121)估算后续回合的容量。[四天前的密集交谈](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L138)则用合成来信实际调用选择器做当轮盲测，区分目录里有、实际选中、及时带入。两者都没有测角色能否正确作答。

[阅读灯的离线对照](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L103)沿着同一段经历，核对她先后注意到什么、何时多了一次请求、原话在哪一轮进入上文。[旧版一次盲选与见题检索的对照](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L51)只测当时能否补齐原话，没有随注意力的变化更新。[会话准备与原话选取](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L256)对照等待时间和额外带入的原话。[冷首轮的记忆窗口](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L272)比较固定和按需扩大的代价。

[混合检索与连续联想的对照](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L159)固定线索和篇幅，比较各自能带齐哪些原话，又漏了哪些。沿用[连续记忆基线与消融实验](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md)时，还要逐件核对三天内的缺失，一个月内换种说法看她能否自然关联。把「因雨取消」改成「一起看到了」，或换一个没参加的人，检查她是否随事实改变判断。日常谈话中无端翻出旧事，也算问题。

聊天档能证明你提过「第三章」。重取原话时，要认清这是谁的提议；若同样的话说在外部频道，还要看摘要有没有把提议写成承诺。即使[本轮输入含有原话](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L739)，也要看她怎样用。比如你只问：「上次我提议从哪儿读？」她能答出「第三章」，又没把提议误当成阅读进度，才算用对了这段记忆。

**在线整理读的是角色的聊天档，不是模型的输出流。** 从[历史追踪](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/trace-parser.ts#L180)还原 QQ 发言时，只认同一轮主任务中[调用编号相符](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/grounded-turns.spec.ts#L65)的 `mcp__ema__post` 调用和成功回执。世界、频道和发送条数必须吻合，消息编号与 `sentMessages` 中的正文逐条对应。不能从普通回复、命令参数或 Shell 输出推断她在 QQ 说过什么。

`included` [只列出本轮材料的类别](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L138)。`dream-telemetry.jsonl` 记录整理开销和[候选索引的抽样校验结果](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream.ts#L460)。两者都不能证明她注意到、用对了哪句话，也不能据此推算她平时会忘掉多少。

在工坊点「问 Ema」，发出「小林最近整理过记忆吗？」后，Ema 可以[查询本次运行的整理结果](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L148)：最近一次整理是否把场景写入索引，最近一次压缩前后索引有多大、是否采用了新索引。两次记录未必来自同一批交谈。查不到记录，不代表过去没有整理过。
