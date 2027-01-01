# 记忆与归档

**归档留下发生过的事，记忆找回当时的记录，角色判断它们有什么关系。** 你问怜「上次说去河堤看流星，最早提的是哪天？」她要分清最初的邀请、后来约好的时间，以及你们到底去没去。

## 替换角色记忆

**不加记忆也能接着聊。** 只要「周六去看流星吧」还在当前模型会话里，怜就能接着谈。另开会话能否找回这句话，取决于宿主为她选择的记忆实现。

| 宿主选择 | 前台能用什么 | 后台做什么 |
| --- | --- | --- |
| [`defaultMemory`](../../plugins/use-ema/src/services/session-memory.ts)（默认） | 近期交谈、已确认的活动和场景，能按原话查找。`standard` 保留这些能力，`actor` 还可用[模型选取](memory.md#微做梦) | 整理场景和索引。启用模型选取时，[注意到的变化](attention.md#从感知到行动)也可触发联想 |
| [`localMemory`](../../plugins/use-ema/src/services/session-memory.ts) | [本机检索](memory.md#本地检索与持续联想)能顺着线索查多条原话。[沿用会话时跳过已记下的位置](../../plugins/use-ema/tests/actor-observation.spec.ts#L1935) | 可在[自主观察时回顾](../../plugins/ema-world-room-hd0/resident/memory.mjs#L34)。用注意力选中的变化或已发出的新回复在后台找旧话，不请模型选取或整理索引 |
| [`noMemory`](../../plugins/use-ema/src/services/session-memory.ts)（普通 Agent） | 处理来信和观察，保留[当前活动](../../packages/ema-cognition/src/context-perception.ts#L21)，不读邀请账或补入旧经历，也没有主动查回的 `from` | 照常观察和行动，不作额外回顾、联想或整理 |

**眼前的事实不靠回忆提供。** Actor 从[感知](../../packages/ema-cognition/src/context-perception.ts#L21)直接取现场。替换或关闭记忆后，仍能按授权带入[当前活动和书页](../../plugins/use-ema/tests/memory-port.spec.ts#L161)，按当前配对提供[可用的称呼](boot.md#管理操作与回执)。注意力仍能安排观察，角色照常发言和行动。选读[公共书架](world.md#公共书架)上的摘录是 World 提供的行动，不依赖记忆实现。[交谈](storage.md#角色正本与整理)和[动作回执](world.md#行动与回执)照常入档。恢复运行可以读检查点，不等于给模型补回旧经历；角色自身的模型调用仍按原规则计费。

不指定时，宿主[使用默认记忆](../../plugins/use-ema/src/services/actor-host.ts#L177)。可信宿主可在装载插件前设置 [`UseEmaPlugin.memory`](../../plugins/use-ema/src/index.ts#L280)。下面让 `pilot` 不加记忆，`reader` 在本地检索，其他角色沿用默认记忆。

```ts
import { moduleDefOf, type ManifestTable } from "@prismshadow/penguin-core/kernel";
import { UseEmaPlugin, defaultMemory, localMemory, noMemory } from "@penguinharness/use-ema";
export function emaModule(manifests: ManifestTable) {
  const plugin = new UseEmaPlugin();
  plugin.memory = id => {
    if (id === "pilot") return noMemory();
    if (id === "reader") return localMemory();
    return defaultMemory();
  };
  return moduleDefOf(UseEmaPlugin, { manifests, instances: new Map([[UseEmaPlugin, plugin]]) });
}
```

宿主为每位角色[首次使用时安装并复用同一份记忆](../../plugins/use-ema/src/services/actor-host.ts#L184)。换装要卸载并重新加载插件，不能用聊天指令切换。自定义 [Memory](#interfaces/Memory) 用稳定且唯一的 `id` 区分实现，卸载时可用 `dispose` 释放资源。[换实现会换模型会话](../../plugins/use-ema/tests/memory-port.spec.ts#L157)，不换角色。

自定义实现的 `open` 按[本轮条件](#interfaces/MemoryInput)和剩余字节数返回[上下文](#interfaces/MemoryTurn)。宿主提供角色、项目、实例、时刻、事件和当前听众；`log` 只带重置标识，[不传聊天正文或旧档](../../plugins/use-ema/src/services/session-memory.ts#L94)。要允许主动查回，再提供 `recall`。替换 `open` 不会继承[内置实现的归档权限](../../plugins/use-ema/src/services/session-memory.ts#L79)、旧邀请或后台整理。

例如，[只记上次交谈第一句的实现](../../plugins/use-ema/tests/memory-port.spec.ts#L33)可以按项目、角色实例、重置标识和频道分开保存。交谈[提交后](../../packages/ema-actor/src/session.ts#L62)，`commit` 才收到本轮同一世界和频道的[非空文字](../../plugins/use-ema/src/services/session-memory.ts#L100)，每条 [MemoryLine](../../plugins/use-ema/src/services/session-memory.ts#L19) 只含发言方、正文和时间。期间由设备单独写入的发言不算本轮内容；[中途断线](../../plugins/use-ema/tests/memory-port.spec.ts#L186)不会把上一句盖掉，[通知失败](../../plugins/use-ema/src/services/session-memory.ts#L104)也不会撤销已经提交的交谈。

**住处也可以有自己的记录本。** [驻端时钟](../../packages/ema-penguin/src/observation.ts#L157)通过 [`AutonomousMemory`](../../packages/ema-penguin/src/observation.ts) 接入。使用 HD0 自带的记录本时，[定时观察](../../plugins/ema-world-room-hd0/resident/memory.mjs#L34)可从[已有条目](../../plugins/ema-world-room-hd0/resident/association.mjs#L29)找出与访客、天气或物件有关的旧线索，[随这次观察带入](../../plugins/ema-world-room-hd0/resident/service.mjs#L326)。它在本机查找，不靠模型记住上文，也不同于[为以后回合找原话](memory.md#本地检索与持续联想)的后台联想。`noMemory()` 不建记录本；[只替换 `open`](../../plugins/use-ema/src/services/session-memory.ts#L82) 也不继承内置记录本。自定义 `autonomous` 可以显式调用 `prior()` 使用住处的记录本。

`record` 接收[世界的执行结果](../../plugins/ema-world-room-hd0/resident/service.mjs#L367)，早于角色保存检查点；Room 共读在[相伴回执入账](../../plugins/ema-world-room-hd0/resident/service.mjs#L412)后通知，同一回执只通知一次。记忆接收失败不改变已发生的事。

## 连续记忆与联想

你提议周六去河堤看流星，随后改口：「说错了，是周日。」怜答应周日去。她听到改期后才知道新时间，最初的邀请仍是周六。[架构设计](../../specs/ARCHITECTURE.md)从她得知每件事的时刻算起，提出两项目标。

- **最近 72 小时，完整接续。** 来信、发言、亲历的变化和行动结果按先后相连。接着昨天的事往下想，无需先想起关键词。换世界、重连模型或插入许多闲谈，都不应让经历缺页。
- **最近 30 天，遇到线索就能关联。** 眼前的人、事物或情境勾起旧事时，角色应在回应前想起那段经过，包括后续的更正。

**前台用的是当时能拿到的记录。** 沿用会话时只补变化，重建时从近期记录接起。交谈和[常规观察](attention.md#从感知到行动)都能勾起旧事。两段时间都不是删除期限。

**后台找线索，不替角色作答。** 默认记忆可以把交谈[整理成场景](memory.md#后台整理与回忆索引)，未整理的原话也能从聊天档查。启用联想时，后台可先记下相关位置，留给后续回合核对，不往已发出的任务里追加旧话。

## 多处关联

**入档位置区分记录，不判定两句话说的是不是同一件事。** 周六和周日你各发一次「天阴了」，是[两条内容相同的来信](../../packages/ema-memory/tests/memory-association.spec.ts#L83)。断线后[按原编号查回](actor.md#中断与恢复)同一封已提交的私聊，不会多出一条。

周日，你补了一句「雨太大，今晚不去了」。记忆可以找回邀请、改期和这句答复，怜要结合当时的交谈判断你取消的是哪次约会。只找到前两句，不能断定约定仍然有效。

如果听到的是「她说今晚不去了」，怜知道的是有人这样转述。只凭「她」或一个名字，未必能看出谁取消了什么。她可以[核对原话](memory.md#近期对话的选取)，也可以问「你说的是去河堤那次吗？」或先不下结论。

[来信的来源](world.md#事件与来信)和[当时的署名](../../packages/ema-memory/tests/actor-recall.spec.ts#L27)能帮她分辨谁说了什么。发信人可能换昵称，也可能[与别人同名](../../packages/ema-memory/tests/memory-association.spec.ts#L64)。换个世界听到「我叫小禾」，怜还得自己判断是否相识。

三周后，你说「今晚总算放晴了」。单凭「放晴」两个字，未必能找到「流星」。若怜想起那场雨，她可以提议再去，也可以只陪你看看天。想起上次的邀请，不等于今天又收到一次邀请。

## 当前覆盖

**默认记忆和本地检索都能直接接续近期对话，不必等后台整理。** 当前仍受篇幅、选取和时机限制，不能保证三天无缺页、一个月必关联。

| 材料 | 前台现在能用到什么 | 可能漏掉什么 |
| --- | --- | --- |
| 交谈 | [同一角色会话](actor.md#换了现场如何接续)沿用上文，重连时从已提交的对话末尾恢复 | 恢复按篇幅取舍，今天的约定也可能被后来的留言挤掉 |
| 活动 | 按[结果确认的时间](../../plugins/ema-world-room-hd0/resident/journal.mjs#L209)取近 72 小时已入档的回执，按开始时间排列，区分完成、中断和失败 | [从新到旧取材](../../packages/ema-memory/src/cognition/continuous-memory.ts#L98)，填满篇幅即可停，最多保留 2048 项。片段占用[剩余篇幅](../../packages/ema-memory/src/cognition/projection.ts#L80)，至多 [4 KiB](../../packages/ema-memory/src/cognition/continuous-memory.ts#L42) |
| 上文之外的交谈 | [本地检索](memory.md#本地检索与持续联想)或[模型选取](memory.md#微做梦)按线索找原话。角色也能[主动核对](memory.md#近期对话的选取) | 转题、后台选取未完成或原话放不下时，可能漏掉关键的更正 |

**行动和感受各有自己的时间。** 她读到半页停下来，世界确认她开始休息时就[保留刚才读到的位置](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L207)。即使这轮回答超时，阅读也已中断。她若留下感想，另记一笔。

HD0 记录本把[眼前情景和物件变化勾起的牵挂](../../packages/ema-world/src/cognition/lingering.ts#L85)带入观察，注意力不再另查。[走到书桌旁](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L312)会留下移动记录，改变她能做的事，不重新取一轮回忆。桌边勾起的愿望若[还没出现在她的观察里](../../plugins/ema-world-room-hd0/tests/reading-attention.check.mjs#L372)，就留给下一轮。接着读同一本书又立刻休息时，[前一次中断已经续上](../../plugins/ema-world-room-hd0/tests/reading-attention.check.mjs#L358)。

**进度与结果属于[同一次行动](../../plugins/ema-world-room-hd0/resident/journal.mjs#L175)。** Room 能显示调灯进度，[近期经历](../../plugins/ema-world-room-hd0/tests/memory-continuous.check.mjs#L105)等[完成或取消](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L183)才记结果。查书失败算一次经历，已经在休息时再选休息不另记一次开始。她回想过调灯，后来拿起手机发消息，[换了设备也不重复回顾](../../plugins/ema-world-room-hd0/tests/delivery.check.mjs#L324)。

**回顾不会消耗经历。** 在 Room 一起读过书，近期经历和长期回顾都取自[同一份相伴回执](../../plugins/ema-world-room-hd0/resident/journal.mjs#L113)。同一次共读只凭[这张回执](../../plugins/ema-world-room-hd0/resident/continuity.mjs#L117)进入近期经历，感想可以另记。供反思的短清单只留最近[八条](../../plugins/ema-world-room-hd0/resident/reflection.mjs#L86)。清单用完，回执仍在；只出现在清单里的事也不能据此补进历史。

```text
HD0 行动结果、Room 相伴回执
            ↓
    trajectory.sqlite
       ├─ 近 72 小时 → 本轮取用的经历
       └─ 近 30 天   → Room 的 7 天或 30 天回顾
```

**Room「生活轨迹」里的长期回顾**由来访端按[7 天或 30 天](../../plugins/ema-world-room/runtime/server/trajectory.mjs#L140)汇总，不写入角色记忆。HD0 从[行动日志](../../plugins/ema-world-room-hd0/resident/review-store.mjs#L51)提取[常规观察和重试中的选择](../../plugins/ema-world-room-hd0/resident/review-store.mjs#L29)。[跨日重复](../../plugins/ema-world-room/runtime/server/trajectory-review.ts#L191)只算已生效或完成的行动，不用聊天或私有笔记推测偏好。[旧主题仍可查看，私有正文不显示](../../plugins/ema-world-room/runtime/tests/room-review.test.mjs#L78)。

## 在场与入档

你在 Room 调亮阅读灯，在私聊里发出「从第三章接着读」。灯光能否被看见、何时值得留意，取决于[她能感知的范围](perception.md#现场与见证)和[注意力](attention.md#从感知到行动)。你的话则直接作为来信处理。

她没有答话。正常提交后，你的原话和她的空回复[一起入档](actor.md#提交与回执)。这只能确认你提过建议、她没开口。她是否答应、读到了哪里，要分别看她的回应和[阅读进度](storage.md#世界与适配器)。

**她当面说的话看[原页的呈现回执](perception.md#回应与呈现)。** 原页确认完整显示的台词，才会出现在[她近期说过的话](../../plugins/ema-world-room-hd0/resident/service.mjs#L398)中。她选好却没展示的台词、你未发送的草稿，都不能当成交谈留给她。

工坊的「摘录最近一句」由你发起。它取[最近一条非空来信](../../plugins/use-ema/src/routes/archive-backup.ts#L212)的前 60 个可见字符，保留来源和署名，写入用户笔记。若最后一条来信来自 QQ 群，就按群聊来信摘录；没有来信时不写笔记。

## 角色的私有表达

她可以接着自己的[私语](actor.md#任务与回复)往下想，**不必把每个念头写成笔记。** 换会话后未必找得回没留档的私语。聊天档里没写，不代表她没想过，也不代表 Penguin 没有[会话追踪](storage.md#运行与退出)。

按设计，用户授权后，老师 Ema 可以旁观角色当轮表达的想法，不能读取模型的隐藏推理。**目前 Ema 还不能实时旁观。** 后台的[自动评分器](../../packages/ema-persona/src/dreaming/forgetting-teacher.ts#L29)事后抽查已保存的材料，与 Ema 的管理会话无关。

## 本地检索与持续联想

**来信当场查，持续联想只在后台做。** `localMemory` 不请模型选取原话或整理索引。角色自己的模型调用照常计费。

[`localRecollection`](../../packages/ema-memory/src/cognition/memory-association.ts) 跳过本轮已带入的对话，向前查找，不限 30 天，也不必先排进[模型的 16 KiB 目录](../../packages/ema-memory/tests/memory-association.spec.ts#L135)。最多回看 [2,048 个原始位置，含空缺](../../packages/ema-memory/tests/memory-association.spec.ts#L144)；每条计入正文和本轮线索词去重后的 UTF-8 字节数，[累计不超过 256 KiB](../../packages/ema-memory/tests/memory-association.spec.ts#L157)。

**直接匹配至多选四条。** [最相关的一条和最近的一条](../../packages/ema-memory/src/cognition/memory-association.ts#L284)优先，其余按相关程度补足。同一位置只算一次，即使旧话反复出现，[较新的短句](../../packages/ema-memory/tests/memory-association.spec.ts#L103)也有机会入选。排序决定先尝试带入哪几条，不判定哪一句算数。

还能[沿着听过的话继续找](../../packages/ema-memory/src/cognition/memory-association.ts#L320)，包括从上文出发。比如先找到[「铜版画送给雁翎」](../../packages/ema-memory/tests/memory-association.spec.ts#L54)。另两句都提到雁翎，一句说她去参加婚礼，另一句说她把货物暂存在黑曜礼堂。若还有一句「黑曜礼堂转交给长老」，就优先沿礼堂找下去。货物是不是铜版画，还要怜判断。每个线索词只追一次，直接和间接合计最多选五条。

即使「是周日」已在上文，问起看流星最初提的是哪一天，仍可能[补入更早的原话](../../packages/ema-memory/tests/memory-association.spec.ts#L90)，让怜按先后对照。[同一个人也可能在说两件事](../../packages/ema-memory/tests/memory-association.spec.ts#L164)。只问「那件事呢？」未必找得到，只凭同名也可能找错。没选中或放不下的原话仍在档案里。

**后台只为下一轮准备。** [注意力](attention.md#提交与消费)选中了阅读灯变暗，[接单](../../packages/ema-actor/src/session.ts#L126)后就可以在后台找旧话，比如「阅读灯调整亮度前先把折页夹好」。本轮观察不等也不追加，提交成功才留下找到的位置。

交谈时，后台不用来信再查一遍。整批来信来自同一世界、同一频道的同一个人，且怜在这里[发出了新回复](../../plugins/use-ema/tests/memory-reader.spec.ts#L40)，才会在提交后用回复另找线索。沉默或照抄来信不算。找完不唤醒角色。

下轮[沿用同一模型会话](../../packages/ema-memory/src/association.ts#L157)时，本地检索用来信或新选中的变化[复核上次的位置](../../packages/ema-memory/tests/memory-association.spec.ts#L127)。本轮选中的原话优先，已就绪的联想只能补空位。[此前补入且游标仍记着的位置不再占名额](../../packages/ema-memory/tests/actor-turn.spec.ts#L310)。[不相关、没有新线索或还没找完](../../plugins/use-ema/tests/memory-port.spec.ts#L215)就跳过，不等也不再留。会话失效后[重建](../../packages/ema-memory/src/turn.ts#L81)也不带这份联想。

回复引起的联想只供[原来信人](../../packages/ema-memory/src/association.ts#L220)接着交谈时使用。观察引起的联想须仍在有效期内，有[指定的交流范围](../../packages/ema-memory/src/association.ts#L161)时还要核对世界、频道和听众范围。没有指定时，换个世界、换个人也可能想起私聊，但不能随意[照原话转述](memory.md#近期对话的选取)。

## 微做梦

**微做梦是当场按线索联想，预测哪些旧话可能有用，再找回原话。** 它不等角色主动调用 [recall](memory.md#近期对话的选取)，也不改写[归档索引](memory.md#后台整理与回忆索引)。 使用 Penguin 传输和默认项目时，[角色配置](../NATIVE.md)中的 `memory = "actor"` 才启用[模型选取](../../plugins/use-ema/src/services/session-memory.ts#L70)。默认的 `standard` 不请模型选取，仍可[整理索引](memory.md#后台整理与回忆索引)。

线索来自[文字来信](../../packages/ema-memory/src/association.ts#L199)或[注意力选中的变化](attention.md#提交与消费)。一次性取景、图片不发起选择。[迟到的附件](../../plugins/use-ema/src/services/companion-runtime.ts#L292)不作为新来信再次选取。

[记忆读取器](../../packages/ema-memory/src/association.ts#L233)用 [`prepareMicroDream`](../../packages/ema-memory/src/cognition/memory-association.ts) 从新到旧列出[近期对话](memory.md#近期对话的选取)没带入的候选，选好位置后用 [`recollect`](../../packages/ema-memory/src/cognition/memory-association.ts) 按当前可见范围取回原话。先按每条写全日期和来源的篇幅排目录，16 KiB 内[放得下整条原话](../../packages/ema-memory/tests/actor-turn.spec.ts#L599)才算候选。已带入的近 72 小时原话只作背景。**没有候选，不发起选取。** 有可选的近 30 天原话，才算这段时间有缺口。随后[补入更多候选](../../packages/ema-memory/tests/actor-turn.spec.ts#L501)不改变等待规则。

- **观察中选中了变化。** [执行端接单时](../../plugins/use-ema/tests/actor-observation.spec.ts#L985)就能在后台选取，不限近 30 天。观察不等结果，也不往已经送出的任务里追加原话。
- **文字来信，近 30 天有缺口。** 先看能否复用已有结果。若还要按[本轮来信](../../plugins/use-ema/tests/actor-observation.spec.ts#L1080)另选，能[直接带齐](memory.md#回忆的边界)就省去这次请求；否则由模型选，也能选更早的旧事。同时可以[准备角色会话](actor.md#前台回合的状态机)，等输入齐备才发任务。
- **文字来信，只有更早的候选。** 前台不等。[交谈提交后](../../packages/ema-actor/src/session.ts#L62)，后台读取器用 [`whenActorIdle`](../../packages/ema-actor/src/session.ts) 等前台空闲，用已提交的来信和她已确认的发言选取。你说「想起那次[归还孔雀蓝折伞](../../plugins/use-ema/tests/actor-observation.spec.ts#L1899)的事了」，后台可能找到四十天前改约到钟亭的原话。等你问「最后约在哪？」她才可能用上。选取时还没有这句追问。

**先前想到的，不一定就是这次问的。** 怜想到「秋游改去白鹭湖」，你问「从哪站上车？」时，关键的是[「下次改从柳桥站上车」](../../plugins/use-ema/tests/actor-observation.spec.ts#L1154)。近 30 天有缺口时，只有角色的逻辑会话和绑定不变，且[选取指令、完整目录、线索都相同](../../plugins/use-ema/tests/actor-observation.spec.ts#L1202)，才能复用同一次选取。目录多一句更正也算不同。

- **输入相同。** 已有有效结果就用，仍在选就等这一份。请求结束却失败或没选中，时限内还能按本次来信选一次。若原观察失败或选取超时，[前台不等它结算，也不重复发送尚未结束的同一请求](../../plugins/use-ema/tests/memory-reader.spec.ts)。
- **输入不同。** 本轮选取与先前的联想可以并行。前台[只等本轮选取](../../plugins/use-ema/tests/actor-observation.spec.ts#L1179)，已有的联想可作补充，晚到的留待以后。本轮选中的原话[优先放进上文](../../packages/ema-memory/tests/actor-turn.spec.ts#L659)。联想只占余量，也可能带入无关的话。本轮没选到时，可优先带入[最近一份后台结果](../../packages/ema-memory/src/association.ts#L254)。重建上文时可为它腾出较早对话占的篇幅，其他联想仍只占余量。

**后台选好后不唤醒角色。** 发起联想的观察须成功提交，结果才能留给后续回合。[记忆读取器](../../packages/ema-memory/src/association.ts#L42)暂存输入指纹和原话位置，[后续的交谈或观察](../../plugins/use-ema/tests/actor-observation.spec.ts#L1258)用 [`recollect`](../../packages/ema-memory/src/cognition/memory-association.ts) 按新快照和当前现场重取。在这条模型选取路径上，即使本轮没有新线索，仍能用已有结果。

[`memoryReader`](../../plugins/use-ema/src/services/memory-reader.ts) 使用同一模型，不带私语或工具，只接受目录里的位置。现场变化也可能增加一次模型调用，用量单列为 `memory_recall`。同一宿主上，每个角色[后台一次只选一份](../../plugins/use-ema/tests/actor-observation.spec.ts#L1303)，忙时只保留最新待办。前台最多另选一次，不等排队中的待办。过期或源回合失败的联想[不再占用前台等待时间](../../plugins/use-ema/tests/memory-reader.spec.ts#L69)。等待相同输入的结果与本轮选取共用[8 秒取消时限](../../packages/ema-memory/src/association.ts#L238)。到时用已有材料继续，用量仍结算。后台排队不计入时限，整轮可能超过 8 秒。

模型选好但尚未补入的位置只在进程内暂存，重启、重置或换绑定后失效。补入的位置随[会话游标](actor.md#游标与传输)提交。复用会话时，游标保留最近 [2,048 个位置](../../packages/ema-memory/src/cognition/memory-association.ts#L12)，换频道也不重送。即使新建会话能[带齐原话](memory.md#回忆的边界)，沿用句柄时仍须核实[所有额外位置都在这个句柄的 `recalled` 里](../../packages/ema-memory/src/cognition/projection.ts#L144)，才能只送正常增量，省去选取。[句柄失效或断流后没有可用句柄](../../plugins/use-ema/tests/actor-observation.spec.ts#L1032)时，同一逻辑会话仍可用就绪的位置重建上文。

## 近期对话的选取

**近期对话按角色选取，不按聊天窗口分配条数。** [沿用原模型会话](actor.md#换了现场如何接续)时，前台补入新增的对话和[迟到的回执](../../plugins/use-ema/tests/actor-observation.spec.ts#L1823)。只有[实际放进上文](../../packages/ema-memory/src/cognition/projection.ts#L92)的记录才算补过，私聊按来回一对算，外部发言逐条算。新建会话时，从[聊天档末尾向前选取](../../packages/ema-memory/src/cognition/dialogue.ts#L21)，再按[入档顺序](../../packages/ema-memory/tests/actor-turn.spec.ts#L746)交给她。

- 房间和工坊的私聊取同一来源、同一批次中[相邻的来信和答复](../../packages/ema-cognition/src/evidence.ts#L148)。正式提交的空回复算作沉默，只有来信的残段不算。没有批次号的旧 Studio 对话只取有台词的完整记录。
- 外部来信和发言不因相邻就配成问答。另一群的普通发言标作[「别处」](../../packages/ema-memory/src/cognition/dialogue.ts#L14)，标记只说明来源，不是转述许可，也不会自行拦截转述。她用 [`post({to, messages})`](../../packages/ema-actor/src/mcp.ts#L108) 连发两句，只把得到 [World 的发送确认](world.md#qq-来信与主动联系)的部分记作说过的话。断流时见[已发出的消息如何入档](actor.md#中断与恢复)。

内置记忆从[本轮日志、过往经历与获准查看的邀请](../../packages/ema-memory/src/turn.ts#L38)中[选取上文](../../packages/ema-memory/src/cognition/dialogue.ts#L21)。准备目录和查原话时，按[同一角色、时刻和听众](../../packages/ema-cognition/src/evidence.ts#L197)复用已核对的记录。独立预览没有前台快照时，[内置记忆按已核对的绑定扫描](../../packages/ema-memory/src/turn.ts#L49)，只取能放下的最近一段。外部实现不走这条路径。回合中途[重置聊天](../../packages/ema-actor/src/actions.ts#L25)后，查回不再返回旧话。

**[你在工坊看记录](boot.md#工坊里的对话)和怜主动回想是两件事。** 怜在自己的回合里用 [`mcp__ema__recall`](#http:现场行动与回忆) 核对原话，`from` 指向本轮提供的本人记忆。默认记忆和本地检索都按 `query` 匹配连续的文字，忽略空白与大小写。比如「第三章 接着读」能找到「从第三章接着读」，「第三章 读书」不会拆成两个词分别查。

[`recallMemory`](../../packages/ema-memory/src/cognition/recall.ts) 依次查本人的聊天、近期经历和归入她名下的场景，最多返回四条。聊天档中已找到的发言，[不会再用同一回合的归档副本重复列出](../../packages/ema-memory/tests/actor-recall.spec.ts#L160)。结果区分来信、本人发言、经历、摘要和记下的事。**摘要不能当作逐字引语。**

**回忆原话不等于可以转述给眼前的人。** 角色准备当面发言、主动联系或[回复外部来信](../../packages/ema-actor/src/actions.ts#L33)时，Action 在实际发出前检查记忆标出的 `privateWords` 和[本轮取回的文字](../../packages/ema-action/src/index.ts#L68)。默认记忆和本地检索会标出[本地私聊、场景摘要和关键事实等](../../packages/ema-memory/src/cognition/projection.ts#L94)。[逐条比对](../../packages/ema-action/src/private-quote.ts#L3)时，连续相同 8 个 Unicode 码点，或一方完整包含另一方且短的一方[至少 4 个码点](../../packages/ema-memory/tests/actor-turn.spec.ts#L893)，都会拦下。**这里只比较文字，不判断语义。** 她自己说过的「那到时候见」也可能被拦，换个说法却可能传出同一件事。

即使[不加记忆](../../plugins/use-ema/tests/actor-observation.spec.ts#L1862)，同一模型会话也可能听过你在工坊或 Room 里说的私话。对外发言前，[发言检查](../../packages/ema-actor/src/actions.ts#L34)用这个句柄[实际接过的双方私聊](../../packages/ema-cognition/src/evidence.ts#L256)核对；若游标还记着[补入旧话的位置](../../packages/ema-cognition/src/evidence.ts#L250)，对应的[私聊来信和答复](../../plugins/use-ema/tests/actor-observation.spec.ts#L2068)都要核对。检查不把旧话再交给模型或记忆实现。换句柄后只看本轮实际带入和查回的文字。一次外部回复拆成多条时，还会拼起来检查。

**来信以一条为单位。** 聊天档和新归档[逐条查找正文](../../packages/ema-memory/tests/actor-recall.spec.ts#L198)。同批来信各自保留时间，从最后一条往前查。日期、来源和署名列在引文外。群里小禾说「从第三章」，另一人接「接着读」，查「从第三章接着读」不会拼出一句话。只在署名里出现的「小禾」也不算正文。

有些旧档把时间、频道和署名写在正文前。只有时间格式有效、频道与索引一致、有署名且未标为「多人」、正文起点明确，才从这种记录中[取回原话](../../packages/ema-memory/tests/actor-recall.spec.ts#L80)。无法分清的整段不作引语，原档仍保留。

## 后台整理与回忆索引

**[默认记忆的整理器](../../plugins/use-ema/src/services/companion-runtime.ts#L103)只整理外部频道的交谈，包括私信。** 外部来信或延迟接话的回合提交后，宿主[通知后台](../../plugins/use-ema/src/services/companion-runtime.ts#L165)。后台从[本代起点与已整理进度中较晚的一处](../../packages/ema-cognition/src/evidence.ts#L61)按频道续读[已提交的记录](../../packages/ema-cognition/src/evidence.ts#L56)，跳过 Room、工坊和旧 Studio 私聊。[同次发送的连续气泡](../../packages/ema-cognition/src/evidence.ts#L123)归入同一轮，夹进独立回执就按原顺序分段。若扫描时[聊天已重置](../../packages/ema-memory/tests/actor-recall.spec.ts#L145)，就丢弃这批记录。分批整理不等于分群隔离，乙群的上文仍可能带入[甲群的场景摘要](../../packages/ema-memory/src/cognition/recall.ts#L180)。

**交谈整理成场景（[D0](../../packages/ema-persona/src/dreaming/micro-dream.ts#L103)）。** 记忆包从[已提交的对话准备材料](../../packages/ema-memory/src/micro-dream.ts#L14)，[在线整理器](../../packages/ema-persona/src/dreaming/micro-dream.ts#L90)调用模型提取摘要和关键事实。摘要有效且[整理进度没有被其他任务推进](../../packages/ema-persona/src/dreaming/micro-dream.ts#L140)，才把原文、索引和新进度一起写入[冷档](storage.md#角色正本与整理)。这不启动[剧本训练](../../packages/ema-training/src/dataset.ts#L34)。[终端命令 ema dream](../../packages/ema/src/cli/training-commands.ts#L421)另用[训练引擎](../../packages/ema-training/src/dreamer.ts)复盘、评分和评估人格调整，不是在线联想或 D0/D1 的入口。

**多个场景归入一个时期（[D1](../../packages/ema-persona/src/dreaming/micro-dream.ts#L174)）。** 索引超出容量时，后台尝试[合并较早的场景](../../packages/ema-memory/src/memory-index.ts#L125)。默认[先抽取场景编号](../../packages/ema-persona/src/dreaming/micro-dream.ts#L66)，只读样本原话，同轮重试用同一批。压缩后通过[盲读校验](../../packages/ema-memory/src/forgetting.ts#L36)且[原索引未被更新](../../packages/ema-persona/src/dreaming/micro-dream.ts#L232)才替换索引，原文不变。

整理、压缩和校验每次[返回用量](../../packages/ema-persona/src/dreaming/micro-dream.ts#L90)，宿主就按阶段记入[角色的必要开销](../../plugins/use-ema/src/services/companion-lifecycle.ts#L154)，即使摘要无效或候选索引未通过。D0 汇总中包含的 D1 用量不重复入账。

[未训练的角色卡](../../packages/ema-persona/src/sync.ts#L144)和[训练后的人格](../../packages/ema-persona/src/sync.ts#L308)都由 Persona 生成身份说明。宿主读取实际安装的[身份说明](../../plugins/use-ema/src/services/persona-sync.ts#L24)，用它核算篇幅并[判断原句柄能否续用](../../plugins/use-ema/src/services/actor-context.ts#L118)。角色卡末尾的情景记忆索引不算身份。管理端仍能查看[旧索引的内容](../../plugins/use-ema/src/routes/hub-memory-memo-routes.ts#L81)；知道场景编号，就能[直接核对原文](../../plugins/use-ema/src/routes/hub-memory-memo-routes.ts#L75)，不依赖索引可读。

## 回忆的边界

**托管角色每轮的身份、当前活动和记忆共用一份篇幅。** 默认 [32 KiB](../../packages/ema-memory/src/cognition/dialogue.ts#L5)，宿主[显式指定上限](../../packages/ema-actor/src/context.ts#L22)时以 `ceiling` 为准，[可以更小也可以更大](../../plugins/use-ema/tests/actor-observation.spec.ts#L924)，不会自动放宽。先扣除身份占用的 UTF-8 字节；当前活动能完整放下时，先为它留出篇幅，其余才供记忆使用。

[相邻记录](../../packages/ema-memory/src/cognition/dialogue.ts#L10)的日期和来源相同时只写一次，听到的话与自己说过的话分开列。[场景摘要和事实](../../packages/ema-memory/src/cognition/recall.ts#L54)合计最多占 [4 KiB](../../packages/ema-memory/src/cognition/recall.ts#L19)。[上文放不下](../../packages/ema-memory/src/cognition/projection.ts#L53)时优先保留最近的交谈；单条太长也可能只带入节选。取舍不改写原档。

**本地检索和模型选取共用同一套取舍规则。** [`fitRecollection`](../../packages/ema-memory/src/cognition/memory-association.ts) 对每份结果[先尝试近 30 天的原话](../../packages/ema-memory/tests/actor-turn.spec.ts#L638)，再试更早的。组内按选取次序取舍，最后按入档顺序呈现。沿用会话时，只用新增对话和迟到回执留下的余量。重建上文若需腾位置，近 30 天的原话只能换下 72 小时以前的交谈，[更早的原话](../../packages/ema-memory/tests/actor-turn.spec.ts#L618)只能换下 30 天以前的交谈。两者都不占用活动回执的篇幅。[一条也放不下](../../packages/ema-memory/tests/actor-turn.spec.ts#L713)时保留原上文。

**选中不等于能送到角色面前。** 没有显式上限时，默认窗口最多[增加 8 KiB](../../packages/ema-memory/src/turn.ts#L31)，连同身份和当前活动不超过 40 KiB。两种检索用这段余量的时机不同。

- **本地检索只补没放下的原话。** 问「秋游改去哪里了？」时，本机找到了[「秋游改去白鹭湖了」](../../plugins/use-ema/tests/actor-observation.spec.ts#L1950)那段话。昨天的留言已经占满 32 KiB，固定窗口放不下它。新建会话或从 404 重建时，若允许扩展，本地检索只把本轮选中却没放下的原话[用余量再试一次](../../packages/ema-memory/tests/actor-turn.spec.ts#L105)，不挤掉已放好的内容。近期对话、后台联想和会话续接都不借这段余量。
- **模型选取前先试能否带齐。** 近 30 天有缺口且需要另请模型选取时，内置记忆在获准后、发出前按新建会话试装。保留已有对话、场景和活动回执，还能[完整带齐其余原话](../../packages/ema-memory/src/cognition/projection.ts#L122)，才可省去请求。相比尚未补入旧事的上文，增加的 UTF-8 字节数不能超过省下的[选取指令、目录、分隔符和线索](../../plugins/use-ema/src/services/memory-reader.ts#L21)的总字节数。原来的选取可能换掉长句，不能保证比选取后的正文更短，也不能据此推算 token。

**需要模型选取时，另发一次请求。** 除了固定指令，输入包括最多 16 KiB 的目录和最多 1,024 个字符的线索。[`prepareMicroDream`](../../packages/ema-memory/src/cognition/memory-association.ts) 用当时的快照备好这些材料和可选位置，后台不必带着整个现场或聊天档排队。

多条来信合在一起超长时，[`memoryCue`](../../packages/ema-memory/src/cognition/memory-association.ts) [优先保留最后一条来信](../../packages/ema-memory/tests/actor-turn.spec.ts#L405)。这一条本身就过长时取首尾；她已确认的发言只用剩下的篇幅。线索里完整出现的消息，按入档位置从目录的近期背景中省去。[私聊来回两句都完整时](../../packages/ema-memory/tests/actor-turn.spec.ts#L566)才省去这一对。

**先装基础候选和背景，再分配余量。** 两部分各自写明日期和来源，相邻记录同日同来源时只写时分，[原话保持完整](../../packages/ema-memory/tests/actor-turn.spec.ts#L698)。省出的空间先补近 30 天的原话，再补更早的。每组先放原排序中最匹配的一条，再按混合检索补至多四条直接匹配，尽量带上首条的[前后各一条](../../packages/ema-memory/tests/actor-turn.spec.ts#L449)。随后沿线索再找至多一条，最后从新到旧填空。原先靠余量带入的记录可能被换掉。

**混合检索合并两份排序。** 一份看[当时线索中的词](../../packages/ema-memory/tests/actor-turn.spec.ts#L479)在原话里有没有出现；另一份比较整词和相邻汉字对，考虑它们有多少见、在这句话里有多集中。按来信查找时，只拿收到的正文作线索，不拿昵称和她的回答来匹配。

**准备选取目录时，可以顺着线索找一条不相邻的原话。** 你问「谁最后收到了那幅[铜箔画](../../packages/ema-memory/tests/actor-turn.spec.ts#L958)？」目录里有一句她听到的原话：「铜箔画暂存 Juniper 手上。」你没提 Juniper，原话却给了一个新线索。隔了许多句的「Juniper 次日转交阿岚」也可能因此进入候选。人名相同，不能证明转交的就是这幅画。准备目录时[不会拿这条新候选继续找](../../packages/ema-memory/tests/actor-turn.spec.ts#L975)阿岚的其他消息。[模型](memory.md#微做梦)在一次请求里看完整线索，可以一条也不选。

**角色读的是补入的原话，不是目录。** 每轮还有[现场事实、来信和当轮可用的世界](../../packages/ema-actor/src/session.ts#L110)。沿用模型会话时，这些输入、角色回复和工具结果都可能逐轮累积。单次选取和本轮记忆的上限，不是整段会话的上下文上限。

[四天后](../../plugins/use-ema/tests/actor-observation.spec.ts#L896)，你们在 Room 和工坊又聊了七轮，她也向别人问候过一次。只要篇幅容得下，重建上文时仍能找到「从第三章接着读」。下一轮沿用会话，不再重送。

即使挤出了上文，也可能[按原话片段找回](../../packages/ema-memory/tests/actor-recall.spec.ts#L48)。找不到不等于你没说过；书签能说明读到哪一页，却不能告诉她你希望从哪一章接着读。

## 回忆的验证

[离线容量对照](../../scripts/memory-replay.mjs#L110)假定知道正确位置，分别核对重建和沿用会话时能带入多少原话。[月外回放](../CONTINUOUS-MEMORY.md#L123)估算后续回合的容量。[四天前的密集交谈](../CONTINUOUS-MEMORY.md#L140)则用合成来信实际调用选择器，区分目录里有、实际选中、及时带入。两者都不测答对率。

[阅读灯的离线对照](../CONTINUOUS-MEMORY.md#L103)核对注意到什么、何时多一次请求、原话何时进入上文。[旧版一次盲选与见题检索的对照](../CONTINUOUS-MEMORY.md#L51)没有随注意力更新。[会话准备与原话选取](../CONTINUOUS-MEMORY.md#L258)比较等待时间和额外带入的原话。[冷首轮的记忆窗口](../CONTINUOUS-MEMORY.md#L274)比较固定和按需扩大的代价。

[混合检索与连续联想的对照](../CONTINUOUS-MEMORY.md#L161)固定线索和篇幅，检查带齐和遗漏的原话。[连续记忆基线与消融实验](../CONTINUOUS-MEMORY.md)还要求核对三天内的缺失，在一个月内换种说法，看她能否自然关联。两段交谈，一段因雨取消，另一段真的看到了流星。后来都有人说「今晚放晴了」，看怜能否分清自己经历了哪一段、当时谁在场。日常谈话中无端翻出旧事也算问题。

即使[本轮输入含有原话](../../plugins/use-ema/tests/actor-observation.spec.ts#L916)，也要看她怎样用。你问「上次我提议从哪儿读？」她能答出「第三章」，又没把提议当成约定或阅读进度，才算用对。若在外部频道提议，还要核对摘要有没有写成承诺。

**在线整理读的是角色的聊天档，不是模型的输出流。** 从[历史追踪](../../packages/ema-penguin/src/trace-parser.ts#L181)还原 QQ 发言时，只认同一轮主任务中[调用编号相符](../../packages/ema-penguin/tests/grounded-turns.spec.ts#L56)的 `mcp__ema__post` 调用和成功回执。世界、频道和发送条数必须吻合，消息编号与 `sentMessages` 中的正文逐条对应。不能从普通回复、命令参数或 Shell 输出推断她在 QQ 说过什么。

`included` [只列出本轮材料的类别](../../packages/ema-memory/src/cognition/projection.ts#L100)。按需读取的活动若[尚有未读记录](../../packages/ema-memory/src/cognition/projection.ts#L114)，不报告确切的遗漏条数。[索引的抽样校验](../../packages/ema-persona/src/dreaming/micro-dream.ts#L211)只检查选中的事实。这些信息不能证明她用对了哪句话，或推算她平时会忘掉多少。

[档案统计](../../plugins/use-ema/src/services/companion-lifecycle.ts#L71)能从既有索引和冷档读取。Ema 可另查[本次运行的整理结果](../../plugins/use-ema/src/services/teacher-setup.ts#L111)：最近一次整理是否写入索引，最近一次压缩前后索引有多大、新索引是否采用。两次记录未必来自同批交谈。没有运行中的整理器，不等于没有旧档。
