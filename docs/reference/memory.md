# 记忆与归档

**归档留下可核对的记录，记忆让角色在此刻用上过去的经历。** 你和怜约好看流星，后来因为下雨取消了。第二天她能接着昨天的话说。三周后，你说「今晚总算放晴了」，她也许会提议再去，也可以只陪你看看天。

## 替换角色记忆

**角色判断眼前的事，记忆负责从过去取材。** 你说「雨太大，今晚不去了」。即使不加记忆，只要这句话还在模型会话里，怜也能接着谈。另开模型会话后能否重新找到它，则取决于宿主为她装了哪种记忆。

| 宿主选择 | 前台能用什么 | 后台做什么 |
| --- | --- | --- |
| [`defaultMemory`](../../packages/use-ema/src/services/session-memory.ts)（默认） | 近期交谈、已确认的活动和场景，能按原话查找。`standard` 保留这些能力，`actor` 还可用[模型选取](memory.md#微做梦) | 整理场景和索引。启用模型选取时，[注意到的变化](attention.md#从感知到行动)也可触发联想 |
| [`localMemory`](../../packages/use-ema/src/services/session-memory.ts) | 沿用同一份可见记录。收到文字来信时[在本机选原话](../../packages/ema/src/cognition/memory-association.ts#L236)，跨月也可查。直接匹配至多四条，再沿线索找一条。[沿用会话时跳过已记下的位置](../../packages/use-ema/tests/actor-observation.spec.ts#L1923) | 保留[自主观察中的回顾](../../packages/ema/runtime/actor/memory.mjs#L19)和阅读线索，不请模型选取，不预选下一轮的原话，也不整理索引 |
| [`noMemory`](../../packages/use-ema/src/services/session-memory.ts)（普通 Agent） | 处理来信和观察，保留[眼前的身体与活动](../../packages/ema/src/cognition/actor-turn.ts#L65)，不从旧档补入经历，也没有主动查回的 `from` | 照常观察和行动，不作额外回顾、联想或整理 |

**眼前的事实不靠回忆提供。** 替换或关闭记忆后，宿主仍按授权带入[当前活动和书页](../../packages/use-ema/tests/memory-port.spec.ts#L127)，按当前配对提供[可用的称呼](boot.md#工坊里的对话)。注意力仍能安排观察，角色照常发言和行动。[交谈](storage.md#角色正本与整理)和[动作回执](world.md#行动与回执)照常入档。恢复运行可以读检查点，不等于给模型补回旧经历；角色自身的模型调用仍按原规则计费。

可信宿主在装载插件前设置 [`UseEmaPlugin.memory`](../../packages/use-ema/src/index.ts#L266)。下面沿用宿主的模块清单，让 `pilot` 不加记忆，`reader` 在本地检索，其他角色沿用默认记忆。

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

宿主为每位角色[创建并复用一份记忆](../../packages/use-ema/src/services/actor-host.ts#L68)。换装要卸载并重新加载插件，不能用聊天指令切换。自定义 [Memory](#interfaces/Memory) 用稳定且唯一的 `id` 区分实现，卸载时可用 `dispose` 释放资源。[换实现会换模型会话](../../packages/use-ema/tests/memory-port.spec.ts#L123)，不换角色。

自定义实现的 `open` 按[本轮条件](#interfaces/MemoryInput)和剩余字节数返回[上下文](#interfaces/MemoryTurn)。宿主提供角色、项目、实例、时刻、事件和当前听众；`log` 只带重置标识，[不传聊天正文或旧档](../../packages/use-ema/src/services/session-memory.ts#L94)。要允许主动查回，再提供 `recall`。换掉 `open` 不会继承[内置实现的归档权限](../../packages/use-ema/src/services/session-memory.ts#L64)、旧邀请、阅读线索或后台整理。

例如，[只记上次交谈第一句的实现](../../packages/use-ema/tests/memory-port.spec.ts#L20)可以按项目、角色实例、重置标识和频道分开保存。交谈[提交后](../../packages/use-ema/src/services/actor-runner.ts#L274)，`commit` 才收到本轮同一世界和频道新增的[非空文字](../../packages/use-ema/src/services/session-memory.ts#L97)，每条 [MemoryLine](../../packages/use-ema/src/services/session-memory.ts#L21) 只含发言方、正文和时间。换了频道不串话；[中途断线](../../packages/use-ema/tests/memory-port.spec.ts#L152)不会把上一句盖掉，[通知失败](../../packages/use-ema/src/services/session-memory.ts#L101)也不会撤销已经提交的交谈。

要让角色独处时也能回顾，可实现 [`autonomous`](../../packages/ema/runtime/actor/managed.d.mts#L5)。角色启动时创建一份记录本：`observe` 根据[眼前的事实](../../packages/ema/runtime/actor/service.mjs#L299)补充回忆，`record` 接收动作结果。HD0 按[世界的执行结果](../../packages/ema/runtime/actor/service.mjs#L365)通知，早于角色保存检查点；Room 共读则在[相伴回执入账](../../packages/ema/runtime/actor/service.mjs#L408)后通知，[同一张票只通知一次](../../packages/ema/runtime/tests/memory-continuous.check.mjs#L179)。记忆接收失败不改变已发生的事。

## 连续记忆与联想

[架构设计](../../specs/ARCHITECTURE.md)对同一段经历提出两项目标。时间从角色得知这件事算起。怜先听到邀请，晚些时候才知道活动取消，不能把后来的结果倒填进先前的判断。

- **最近 72 小时，完整接续。** 来信、发言、亲历的变化和行动结果按先后相连。接着昨天的事往下想，无需先想起关键词。换世界、重连模型或插入许多闲谈，都不应让经历缺页。
- **最近 30 天，遇到线索就能关联。** 眼前的人、事物或情境勾起旧事时，角色应在回应前想起那段经过，包括后续的更正。「放晴」和「流星」没有相同的字，联系来自那场雨。

**时间线和联想共用同一份经历。** 按设计，入档后就能按时间和来源找到。后台把相邻经历整理成场景，保留原话和回执的位置。未整理的部分直接接在时间线上。重连时恢复近期经过，沿用会话时只补变化。摘要用于定位，不能替代经历。

两段时间都不是删除期限。交谈和[常规观察](attention.md#从感知到行动)都能唤起旧事。想起邀请，不等于今天又收到一次邀请。

## 多处关联

**多处关联是把几次交谈或行动中互相补充的记录放在一起看。** 档案按[来信的来源](world.md#事件与来信)和明确的关联区分发信人。昵称是署名，不是说过的话。

你说「周六去河堤看流星吧」，随后更正「说错了，是周日」。周日又说「雨太大，今晚不去了」。回想这件事，三句话都重要。

换成「她说今晚不去了」，怜听到的就是转述。「她」指谁、说的是不是去河堤，要结合当时的对话和可见的引用判断。

「我叫小禾」是正文里的一句自我介绍。换个世界再遇到自称小禾的人，怜可以对照这句话和相处的经历，自己判断是否相识。

**连续联想**是顺着一段原话再找另一段；多处关联是合起来判断。[微做梦](memory.md#微做梦)一次能找回多条原话。若只找到邀请和改期，漏了取消，怜知道你们约过，却不能确定约定还有效。

## 当前覆盖

**默认记忆直接接续近期对话。** 启用[微做梦](memory.md#微做梦)后，还能随来信或注意力选中的变化找回较早的原话。两者都从聊天档读取，不必等后台整理。当前仍受篇幅、选取和时机限制，不能保证三天无缺页、一个月必关联。

| 材料 | 前台现在能用到什么 | 可能漏掉什么 |
| --- | --- | --- |
| 交谈 | [同一角色会话](actor.md#换了现场如何接续)沿用上文，重连时从已提交的对话末尾恢复 | 恢复按篇幅取舍，今天的约定也可能被后来的留言挤掉 |
| 活动 | 按[结果确认的时间](../../packages/ema/runtime/actor/journal.mjs#L215)取近 72 小时已入档的回执，按开始时间排列，区分完成、中断和失败 | [从新到旧取材](../../packages/ema/src/cognition/continuous-memory.ts#L98)，填满篇幅即可停，最多保留 2048 项。片段占用[剩余篇幅](../../packages/ema/src/cognition/actor-turn.ts#L150)，至多 [4 KiB](../../packages/ema/src/cognition/continuous-memory.ts#L42) |
| 上文之外的交谈 | [微做梦](memory.md#微做梦)从当时的线索找回相关原话。角色也能[主动核对](memory.md#近期对话的选取) | 转题、后台选取未完成或原话放不下时，可能漏掉关键的更正 |

**行动和感受各有自己的时间。** 她读到半页停下来，世界确认她开始休息时就[保留刚才读到的位置](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L205)。即使这轮回答超时，阅读也已中断。她若留下感想，另记一笔。

[走到书桌旁](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L284)会留下移动记录，更新可选动作，不重新取一轮回忆。桌边勾起的愿望若[还没出现在她的观察里](../../packages/ema/runtime/tests/reading-attention.check.mjs#L331)，就留给下一轮。接着读同一本书又立刻休息时，[前一次中断已经续上](../../packages/ema/runtime/tests/reading-attention.check.mjs#L317)。

**进度与结果属于[同一次行动](../../packages/ema/runtime/actor/journal.mjs#L178)。** Room 能显示调灯进度，[近期经历](../../packages/ema/runtime/tests/memory-continuous.check.mjs#L110)等[完成或取消](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L181)才记结果。查书失败算一次经历，已经在休息时再选休息不另记一次开始。她回想过调灯，后来拿起手机发消息，[换了设备也不重复回顾](../../packages/ema/runtime/tests/delivery.check.mjs#L276)。

**回顾不会消耗经历。** 在 Room 一起读过书，近期经历和长期回顾都取自[同一份相伴回执](../../packages/ema/runtime/actor/journal.mjs#L116)。供反思的短清单只留最近[八条](../../packages/ema/runtime/actor/reflection.mjs#L86)。[清单用完，回执仍在](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L312)；只出现在清单里的事也不能据此补进历史。

```text
HD0 行动结果、Room 相伴回执
            ↓
    trajectory.sqlite
       ├─ 近 72 小时 → 本轮取用的经历
       └─ 近 30 天   → 跨日行动回顾
```

**30 天回顾**从[行动日志](../../packages/ema/runtime/actor/review-store.mjs#L50)读取[常规观察和重试中的选择](../../packages/ema/runtime/actor/review-store.mjs#L28)。统计[跨日重复的行动](../../packages/ema/src/cognition/trajectory-review.ts#L231)时只算已生效或已完成的步骤，不用聊天或私有笔记推测偏好。配对 Room 仍能展示[旧版已经提供的主题](../../scripts/expression/room/tests/room-review.test.mjs#L122)。

## 在场与入档

你在 Room 调亮阅读灯，说「从第三章接着读」。灯光能否被看见、何时值得留意，取决于[她能感知的范围](perception.md#现场与见证)和[注意力](attention.md#从感知到行动)。你的话则直接作为来信处理。

她没有答话。正常提交后，你的原话和她的空回复[一起入档](actor.md#提交与回执)。这只能确认你提过建议、她没开口。她是否答应、读到了哪里，要分别看她的回应和[阅读进度](storage.md#世界与适配器)。

## 角色的私有表达

她可以接着自己的[私语](actor.md#任务与回复)往下想，**不必把每个念头写成笔记。** 换会话后未必找得回没留档的私语。聊天档里没写，不代表她没想过，也不代表 Penguin 没有[会话追踪](storage.md#运行与退出)。

按设计，用户授权后，老师 Ema 可以旁观角色当轮表达的想法，不能读取模型的隐藏推理。**目前 Ema 还不能实时旁观。** 后台的[自动评分器](../../packages/ema/src/dreaming/forgetting-teacher.ts#L26)事后抽查已保存的材料，与 Ema 的管理会话无关。

## 微做梦

**微做梦用角色此刻注意到的事，从上文之外找回原话。** 是否重提，由角色决定。

你上周说「晚上看书，灯太亮会晃眼」。这句话已挤出上文。今天你当着怜的面调暗[那盏阅读灯](attention.md#从感知到行动)，她先看到灯光变暗。如果注意力选中了这次变化，下一次交谈或观察时她才可能因此想起你的话。你为什么调灯，仍须她自己判断。

[`microDream`](../../packages/ema/src/cognition/memory-association.ts) 从新到旧找[近期对话](memory.md#近期对话的选取)没带入的原话。先按每条写全日期和来源的篇幅排目录，16 KiB 内[放得下整条原话](../../packages/ema/tests/actor-turn.spec.ts#L583)才算候选。已带入的近 72 小时原话只作背景。**没有候选，不发起选取。** 有可选的近 30 天原话，才算这段时间有缺口。随后[补入更多候选](../../packages/ema/tests/actor-turn.spec.ts#L485)不改变等待规则。

- **观察中选中了变化。** [执行端接单时](../../packages/use-ema/tests/actor-observation.spec.ts#L880)就能在后台选取，不限近 30 天。观察不等结果，也不往已经送出的任务里追加原话。
- **文字来信，近 30 天有缺口。** 先看能否复用已有结果。若还要按[本轮来信](../../packages/use-ema/tests/actor-observation.spec.ts#L976)另选，能[直接带齐](memory.md#回忆的边界)就省去这次请求；否则由模型选，也能选更早的旧事。同时可以[准备角色会话](actor.md#前台回合的状态机)，等输入齐备才发任务。
- **文字来信，只有更早的候选。** 前台不等。[交谈提交后](../../packages/use-ema/src/services/actor-runner.ts#L274)，宿主等[前台队列空闲](../../packages/use-ema/src/services/chat-session.ts#L66)，用已提交的来信和她已确认的发言选取。你说「想起那次[归还孔雀蓝折伞](../../packages/use-ema/tests/actor-observation.spec.ts#L1887)的事了」，后台可能找到四十天前改约到钟亭的原话。等你问「最后约在哪？」她才可能用上。选取时还没有这句追问。

**先前想到的，不一定就是这次问的。** 怜想到「秋游改去白鹭湖」，你问「从哪站上车？」时，关键的是[「下次改从柳桥站上车」](../../packages/use-ema/tests/actor-observation.spec.ts#L1043)。近 30 天有缺口时，只有角色的逻辑会话和绑定不变，且[选取指令、完整目录、线索都相同](../../packages/use-ema/tests/actor-observation.spec.ts#L1119)，才能复用同一次选取。目录多一句更正也算不同。

- **输入相同。** 已有有效结果就用，仍在选就等这一份。请求结束却失败或没选中，时限内还能按本次来信选一次。若原观察失败或选取超时，[前台不等它结算，也不重复发送尚未结束的同一请求](../../packages/use-ema/tests/memory-reader.spec.ts)。
- **输入不同。** 本轮选取与先前的联想可以并行。前台在时限内等待有效的联想；若它已超时或撤销，本轮仍获准且输入齐备，就不必等它结算用量。本轮选中的原话[优先放进上文](../../packages/ema/tests/actor-turn.spec.ts#L643)。先前的联想只用余量，不挤掉已保留的对话，但可能带入无关的话。**本轮没选到时，[只有最近一份后台结果](../../packages/use-ema/tests/actor-observation.spec.ts#L1159)可以代替它。** 这份结果在重建会话时可能替换较早的对话，更早的联想仍只用余量。

**后台选好后不唤醒角色。** 发起联想的观察须成功提交，结果才能留给后续回合。宿主暂存输入指纹和原话位置，[后续的交谈或观察](../../packages/use-ema/tests/actor-observation.spec.ts#L1203)用 [`recollect`](../../packages/ema/src/cognition/memory-association.ts) 按新快照和当前现场重取。没有新线索，不再发起选取，仍能用已有结果。

[`fitRecollection`](../../packages/ema/src/cognition/memory-association.ts) 对每份结果[先尝试近 30 天的原话](../../packages/ema/tests/actor-turn.spec.ts#L622)，再试更早的。组内按选取次序取舍，最后按入档顺序呈现。沿用会话时，只用新增对话和迟到回执留下的余量。重建时，近 30 天的原话可替换 72 小时以前的交谈，[更早的原话](../../packages/ema/tests/actor-turn.spec.ts#L602)只能替换 30 天以前的交谈。两者都不占用活动回执的篇幅。[一条也放不下](../../packages/ema/tests/actor-turn.spec.ts#L697)时保留原上文。

默认记忆使用 Penguin 传输和默认项目时，[角色配置](../NATIVE.md)中的 `memory = "actor"` 才启用[这项选择](../../packages/use-ema/src/services/session-memory.ts#L71)，`standard` 不启用模型选取。线索来自[文字来信](../../packages/use-ema/src/services/memory-reader.ts#L103)或[注意力选中的变化](attention.md#提交与消费)。一次性取景、图片、[迟到的附件](../../packages/use-ema/tests/actor-observation.spec.ts#L1369)不发起选择。

[`memoryReader`](../../packages/use-ema/src/services/memory-reader.ts) 使用同一模型，不带私语或工具，只接受目录里的位置。现场变化也可能增加一次模型调用，用量单列为 `memory_recall`。同一宿主上，每个角色[后台一次只选一份](../../packages/use-ema/tests/actor-observation.spec.ts#L1255)，忙时只保留最新待办。前台最多另选一次，不等排队中的待办。过期或源回合失败的联想[不再占用前台等待时间](../../packages/use-ema/tests/memory-reader.spec.ts#L38)。等待有效联想与本轮选取共用[8 秒取消时限](../../packages/use-ema/src/services/memory-reader.ts#L171)。到时用已有材料继续，迟到的结果不追加入本轮，用量仍结算。后台排队不计入时限，整轮可能超过 8 秒。

未补入的位置只在进程内暂存，重启、重置或换绑定后失效。补入的位置随[会话游标](actor.md#游标与传输)提交。复用会话时，游标保留最近 [2,048 个位置](../../packages/ema/src/cognition/memory-association.ts#L10)，换频道也不重送。即使新建会话能[带齐原话](memory.md#回忆的边界)，沿用句柄时仍须核实[所有额外位置都在这个句柄的 `recalled` 里](../../packages/use-ema/src/services/session-memory.ts#L137)，才能只送正常增量，省去选取。[句柄失效或断流后没有可用句柄](../../packages/use-ema/tests/actor-observation.spec.ts#L927)时，同一逻辑会话仍可用就绪的位置重建上文。

## 近期对话的选取

**近期对话按角色选取，不按聊天窗口分配条数。** [沿用原模型会话](actor.md#换了现场如何接续)时，前台补入新增的对话和[迟到的回执](../../packages/use-ema/tests/actor-observation.spec.ts#L1816)。需要新建会话时，宿主从本角色的[聊天档末尾向前选取](../../packages/ema/src/cognition/actor-memory.ts#L238)，再按[入档顺序](../../packages/ema/tests/actor-turn.spec.ts#L730)交给她。

- 房间和工坊的私聊取同一来源、同一批次中[相邻的来信和答复](../../packages/ema/src/cognition/actor-memory.ts#L154)。正式提交的空回复算作沉默，只有来信的残段不算。没有批次号的旧 Studio 对话只取有台词的完整记录。
- 外部来信和发言逐条选取，不把相邻消息直接配成问答。她用 [`post({to, messages})`](../../packages/use-ema/src/services/actor-mcp.ts#L27) 连发两句，只把得到 [World 的发送确认](world.md#qq-来信与主动联系)的部分记作说过的话。断流时见[已发出的消息如何入档](actor.md#中断与恢复)。

[选取上文](../../packages/ema/src/cognition/actor-memory.ts#L263)、准备目录和查原话时，按[同一角色、时刻和听众](../../packages/ema/src/cognition/actor-memory.ts#L194)复用核对过的记录。没有快照，按入档顺序扫描[会话正本](storage.md#会话与锁)，只取最近能容下的一段。读取不触发[旧档迁移](migration.md#旧会话与回执)。新库损坏时[不回退到旧档](../../packages/ema/tests/actor-turn.spec.ts#L844)，也不把半份对话交给角色。

**主动回想是角色按记得的片段核对记录。** [`mcp__ema__recall`](#http:现场行动与回忆) 的 `from` 指向本轮提供的本人记忆。默认记忆和本地检索都按 `query` 匹配连续的文字，忽略空白与大小写。比如「第三章 接着读」能找到「从第三章接着读」，「第三章 读书」不会拆成两个词分别查。

[`recallMemory`](../../packages/ema/src/cognition/actor-memory.ts) 依次查本人的聊天、近期经历和归入她名下的场景，最多返回四条。聊天档中已找到的发言，[不会再用同一回合的归档副本重复列出](../../packages/ema/tests/actor-recall.spec.ts#L91)。结果区分来信、本人发言、经历、摘要和记下的事。**摘要不能当作逐字引语。**

**回忆原话不等于可以转述给眼前的人。** 角色准备当面发言、主动联系或[回复外部来信](../../packages/use-ema/src/services/actor-runner.ts#L164)时，宿主检查记忆标出的 `privateWords` 和[本轮取回的文字](../../packages/use-ema/src/services/actor-runner.ts#L188)。显式查回的文字没有听者凭据。[逐条比对](../../packages/ema/src/cognition/private-quote.ts#L3)时，连续相同 8 个 Unicode 码点，或一方完整包含另一方且短的一方[至少 4 个码点](../../packages/ema/tests/actor-turn.spec.ts#L871)，都会拦下。这有时也会误拦她自己说过的「那到时候见」。

即使[不加记忆](../../packages/use-ema/tests/actor-observation.spec.ts#L1851)，同一模型会话也可能听过你在工坊或 Room 里说的私话。对外发言前，宿主用这个句柄[实际接过的双方私聊](../../packages/use-ema/src/services/actor-runner.ts#L181)核对，不因此把旧话交给记忆实现或再写进提示。换句柄后不沿用这份范围，但本轮带入的原话仍受保护。一次外部回复拆成多条时，还会拼起来检查。

**来信以一条为单位。** 聊天档和新归档[逐条查找正文](../../packages/ema/tests/actor-recall.spec.ts#L114)。同批来信各自保留时间，从最后一条往前查。日期、来源和署名列在引文外。群里小禾说「从第三章」，另一人接「接着读」，查「从第三章接着读」不会拼出一句话。只在署名里出现的「小禾」也不算正文。

有些旧档把时间、频道和署名写在正文前。只有时间格式有效、频道与索引一致、有署名且未标为「多人」、正文起点明确，才从这种记录中[取回原话](../../packages/ema/tests/actor-recall.spec.ts#L53)。无法分清的整段不作引语，原档仍保留。

## 后台整理与回忆索引

**[默认记忆的整理器](../../packages/use-ema/src/services/companion-runtime.ts#L201)只整理外部频道的交谈，包括私信。** 处理外部来信、延迟唤醒或有发送回执的空闲唤醒后，宿主[通知后台](../../packages/use-ema/src/services/companion-runtime.ts#L148)。后台从本代整理进度续读[已提交的记录](../../packages/ema/src/cognition/actor-memory.ts#L51)，按来源和频道分批，跳过 Room、工坊和旧 Studio 私聊。若读进度后、扫描前[重置了聊天](../../packages/ema/tests/actor-session.spec.ts#L74)，就丢弃这批记录。

**交谈整理成场景（[D0](../../packages/ema/src/dreaming/micro-dream.ts#L92)）。** 先按场景保存原文，再提取摘要和关键事实。摘要有效，才把线索和原文位置写入回忆索引，记下整理进度。摘要失败时，可能已有原文却没有索引。

**多个场景归入一个时期（[D1](../../packages/ema/src/dreaming/micro-dream.ts#L161)）。** 索引超出容量时，后台尝试合并较早的场景。只有压缩后仍能依据索引回答原文中的事实问题，才采用新索引。这一步不能补上从未整理的私聊。

整理、压缩和校验每次[返回用量](../../packages/ema/src/dreaming/micro-dream.ts#L79)，宿主就按阶段记入[角色的必要开销](../../packages/use-ema/src/services/companion-lifecycle.ts#L193)，即使摘要无效或候选索引未通过。D0 汇总中包含的 D1 用量不重复入账。

托管角色的[身份说明](../../packages/use-ema/src/services/actor-context.ts#L39)不夹带旧角色卡末尾的情景记忆索引。管理端仍能查看[旧索引的内容](../../packages/use-ema/src/routes/hub-memory-memo-routes.ts#L97)；知道场景编号，就能[直接核对原文](../../packages/use-ema/src/routes/hub-memory-memo-routes.ts#L85)，不依赖索引可读。

## 回忆的边界

**托管角色每轮的身份和记忆共用一份篇幅。** 默认 [32 KiB](../../packages/ema/src/cognition/actor-memory.ts#L104)，宿主[显式指定上限](../../packages/use-ema/src/services/actor-context.ts#L42)时以 `ceiling` 为准，[可以更小也可以更大](../../packages/use-ema/tests/actor-observation.spec.ts#L826)，不会自动放宽。先扣除身份占用的 UTF-8 字节，剩下的才供本轮记忆使用。

[相邻记录](../../packages/ema/src/cognition/actor-memory.ts#L112)的日期和来源相同时只写一次，听到的话与自己说过的话分开列。[场景摘要和事实](../../packages/ema/src/cognition/actor-memory.ts#L359)合计最多占 [4 KiB](../../packages/ema/src/cognition/actor-memory.ts#L310)。[上文放不下](../../packages/ema/src/cognition/actor-turn.ts#L123)时优先保留最近的交谈；单条太长也可能只带入节选。取舍不改写原档。

**能带齐原话时，按需扩大窗口。** 没有显式上限、近 30 天的缺口需要另发选取请求时，宿主在获准后、发出前先按新建会话试装。既要保留本轮已有的对话、场景和活动回执，又要[完整放下其余可用原话](../../packages/ema/src/cognition/actor-turn.ts#L182)。能做到这两点，才可以省去选取，不再等另一份联想。

对比本轮尚未补入旧事和带齐原话后的两份上文，增加的 UTF-8 字节数不能超过省下的[选取指令、目录、分隔符和线索](../../packages/use-ema/src/services/memory-reader.ts#L137)的总字节数。默认窗口最多[增加 8 KiB](../../packages/use-ema/src/services/session-memory.ts#L134)，连同身份不超过 40 KiB。原来的选取可能换掉长句，所以不能保证比选取后的正文更短，也不能据此推算 token。

**需要模型选取时，另发一次请求。** 除了固定指令，输入包括最多 16 KiB 的目录和最多 1,024 个字符的线索。[`prepareMicroDream`](../../packages/ema/src/cognition/memory-association.ts) 用当时的快照备好这些材料和可选位置，后台不必带着整个现场或聊天档排队。

多条来信合在一起超长时，[`memoryCue`](../../packages/ema/src/cognition/memory-association.ts) [优先保留最后一条来信](../../packages/ema/tests/actor-turn.spec.ts#L389)。这一条本身就过长时取首尾；她已确认的发言只用剩下的篇幅。线索里完整出现的消息，按入档位置从目录的近期背景中省去。[私聊来回两句都完整时](../../packages/ema/tests/actor-turn.spec.ts#L550)才省去这一对。

**先装基础候选和背景，再分配余量。** 两部分各自写明日期和来源，相邻记录同日同来源时只写时分，[原话保持完整](../../packages/ema/tests/actor-turn.spec.ts#L682)。省出的空间先补近 30 天的原话，再补更早的。每组先放原排序中最匹配的一条，再按混合检索补至多四条直接匹配，尽量带上首条的[前后各一条](../../packages/ema/tests/actor-turn.spec.ts#L433)。随后沿线索再找至多一条，最后从新到旧填空。原先靠余量带入的记录可能被换掉。

**混合检索合并两份排序。** 一份看[当时线索中的词](../../packages/ema/tests/actor-turn.spec.ts#L463)在原话里有没有出现；另一份比较整词和相邻汉字对，考虑它们有多少见、在这句话里有多集中。交谈时，预筛从收到的正文出发，不拿昵称或她刚发出的回信作线索。

**连续联想可以越过邻句。** 你问「谁最后收到了那幅[铜箔画](../../packages/ema/tests/actor-turn.spec.ts#L936)？」目录里有一句她听到的原话：「铜箔画暂存 Juniper 手上。」你没提 Juniper，原话却给了一个新线索。隔了许多句的「Juniper 次日转交阿岚」也可能因此进入候选。人名相同，不能证明转交的就是这幅画。宿主[不会拿这条新候选继续找](../../packages/ema/tests/actor-turn.spec.ts#L953)阿岚的其他消息。模型看完整线索，在同一次请求里取舍，也可以一条不选。

**角色读的是补入的原话，不是目录。** 每轮还有[现场事实、来信和行动选项](../../packages/use-ema/src/services/actor-runner.ts#L125)。沿用模型会话时，这些输入、角色回复和工具结果都可能逐轮累积。单次选取和本轮记忆的上限，不是整段会话的上下文上限。

[四天后](../../packages/use-ema/tests/actor-observation.spec.ts#L798)，你们在 Room 和工坊又聊了七轮，她也向别人问候过一次。只要篇幅容得下，重建上文时仍能找到「从第三章接着读」。下一轮沿用会话，不再重送。

即使挤出了上文，也可能[按原话片段找回](../../packages/ema/tests/actor-recall.spec.ts#L21)。找不到不等于你没说过；书签能说明读到哪一页，却不能告诉她你希望从哪一章接着读。

## 回忆的验证

[离线容量对照](../../scripts/memory-replay.mjs#L105)假定知道正确位置，分别核对重建和沿用会话时能带入多少原话。[月外回放](../CONTINUOUS-MEMORY.md#L121)估算后续回合的容量。[四天前的密集交谈](../CONTINUOUS-MEMORY.md#L138)则用合成来信实际调用选择器，区分目录里有、实际选中、及时带入。两者都不测答对率。

[阅读灯的离线对照](../CONTINUOUS-MEMORY.md#L103)核对注意到什么、何时多一次请求、原话何时进入上文。[旧版一次盲选与见题检索的对照](../CONTINUOUS-MEMORY.md#L51)没有随注意力更新。[会话准备与原话选取](../CONTINUOUS-MEMORY.md#L256)比较等待时间和额外带入的原话。[冷首轮的记忆窗口](../CONTINUOUS-MEMORY.md#L272)比较固定和按需扩大的代价。

[混合检索与连续联想的对照](../CONTINUOUS-MEMORY.md#L159)固定线索和篇幅，检查带齐和遗漏的原话。[连续记忆基线与消融实验](../CONTINUOUS-MEMORY.md)还要求核对三天内的缺失，在一个月内换种说法，看她能否自然关联。把「因雨取消」改成「一起看到了」，或换一个没参加的人，她应能随事实改变判断。日常谈话中无端翻出旧事也算问题。

即使[本轮输入含有原话](../../packages/use-ema/tests/actor-observation.spec.ts#L818)，也要看她怎样用。你问「上次我提议从哪儿读？」她能答出「第三章」，又没把提议当成约定或阅读进度，才算用对。若在外部频道提议，还要核对摘要有没有写成承诺。

**在线整理读的是角色的聊天档，不是模型的输出流。** 从[历史追踪](../../packages/ema/src/cognition/trace-parser.ts#L180)还原 QQ 发言时，只认同一轮主任务中[调用编号相符](../../packages/ema/tests/grounded-turns.spec.ts#L65)的 `mcp__ema__post` 调用和成功回执。世界、频道和发送条数必须吻合，消息编号与 `sentMessages` 中的正文逐条对应。不能从普通回复、命令参数或 Shell 输出推断她在 QQ 说过什么。

`included` [只列出本轮材料的类别](../../packages/ema/src/cognition/actor-turn.ts#L160)。按需读取的活动若[尚有未读记录](../../packages/ema/src/cognition/actor-turn.ts#L174)，不报告确切的遗漏条数。[索引的抽样校验](../../packages/ema/src/dreaming/micro-dream.ts#L211)只检查选中的事实。这些信息不能证明她用对了哪句话，或推算她平时会忘掉多少。

[档案统计](../../packages/use-ema/src/services/companion-lifecycle.ts#L109)能从既有索引和冷档读取。Ema 可另查[本次运行的整理结果](../../packages/use-ema/src/services/teacher-setup.ts#L148)：最近一次整理是否写入索引，最近一次压缩前后索引有多大、新索引是否采用。两次记录未必来自同批交谈。没有运行中的整理器，不等于没有旧档。
