# 注意力：观察时机与前台优先级

**怜看见你喝茶，可以继续读书。** Room [送来或撤回见闻](../../plugins/ema-world-room-hd0/resident/service.mjs#L78)。[Actor](../../packages/ema-actor/src/observation.ts#L158)把感知留下的变化和当下状态交给[注意力](../../packages/ema-cognition/src/attention.ts#L16)判断时机。只有[到点复查](../../packages/ema-actor/src/observation.ts#L199)仍需观察，才与来信一样进入[角色会话](actor.md)。答话、读书还是添茶，由怜自己选。

## 从感知到行动

你在怜身旁倒茶，喝了一口。输入框里还留着草稿，这两次变化不会单独引起提前判断。你收起输入框，在她留意茶杯前又喝了一口。只要近旁共享没断，[感知](perception.md#现场与见证)留下的[三次水量变化可以一起看](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L8)。

**常规观察先到，就一起看。** 如果还要读很久才到页末，值得留意的变化可以提前引起一次短判断。两者同时到，只做常规观察。短判断本身不改原来的阅读进度。若她真做了别的事，才按[新活动的进度](../../plugins/ema-world-room-hd0/resident/service.mjs#L364)重新安排。

Room 的[实时感知](../../plugins/ema-world-room/runtime/client/room-watch.mjs#L7)显示暂存的物件和变化次数。短判断开始时，[只显示这一轮的变化](../../plugins/ema-world-room-hd0/resident/service.mjs#L217)。判断还可能在前台排队，是否回应要看[原页的确认](perception.md#回应与呈现)。

## 常规观察与短判断

- **一次普通变化可以等。** 按[独立操作](../../packages/ema-cognition/src/world-attention.ts#L142)计数。一次做饭让两只盘子都有了菜，仍只算一次。普通变化至少要由[两次操作](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L79)留下，才可能引起短判断。
- **有直接关联，一口也可能值得想。** 怜给你续了茶，[这一杯的第一口](../../plugins/ema-world-room-hd0/tests/presence-association.check.mjs#L56)才与她那次续茶直接相连，[隔了很久再喝](../../plugins/ema-world-room-hd0/tests/presence-association.check.mjs#L89)也一样。你[私下喝过第一口](../../plugins/ema-world-room-hd0/tests/presence-association.check.mjs#L158)，下次共享时再喝，只能算新的变化。物件也可能正好对应她[还在挂念的事](../../plugins/ema-world-room-hd0/tests/presence-association.check.mjs#L180)或[近期的经历](../../plugins/ema-world-room-hd0/tests/presence-association.check.mjs#L211)。
- **有空就可以想。** 你收起输入框时，倒茶和喝茶已经算两次操作。近旁共享还在、前台空闲、额度也够，[这一刻就能开始](../../packages/ema-cognition/src/attention.ts#L30)，不必等你喝下一口。你又喝一口，也不会把判断往后推。

**任意连续一小时内最多接下 4 次物件短判断。** [Penguin 接受观察任务](../../packages/ema-penguin/src/llm-client.ts#L637)才算接单。按[接单时间](../../packages/ema-cognition/src/attention.ts#L29)滚动计算，合入常规观察不占次数。次数用完，等到有空位时再看[此刻仍能用的变化](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L394)。这项上限管额外思考，不决定[共享持续多久](perception.md#时效与断线)。

## 前台优先级

[新的来信](world.md#事件与来信)排入前台，[未开始的观察让路](../../packages/ema-actor/src/observation.ts#L141)。正在处理的来访、呼唤或短判断会被打断。常规观察还没选主动联系时，撤下联系选项后仍可继续。已交给住处的动作和已发出的消息不因此撤销。

一轮观察可以同时带上来访、呼唤和物件变化。[调度时](../../packages/ema-cognition/src/attention.ts#L22)，已经到点的常规观察可以收下这些事；否则先看明确的呼唤，再看到访和物件变化。重复报告位置不是新到访。怜睡着时，画面更新也不会叫醒她。

**物件短判断要你仍在近旁共享，而且不忙。** 不要求你同时愿意听她说话。你在打字时，变化仍可随常规观察交给她。你若[走远、结束共享或断线](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L134)，待处理的这批变化就清掉。

[QQ 通知](../../plugins/use-ema/src/services/inbox-receipts.ts#L46)只随观察带上仍获准的条数，不单独引起思考，也不等于给她的来信。

## 提交与消费

**[接单](actor.md#前台回合的状态机)时，角色才划去[这轮提交的到访和变化](../../plugins/ema-world-room-hd0/resident/service.mjs#L332)及[通知](../../packages/ema-actor/src/observation.ts#L233)。** 即使随后沉默或被打断，也不重复提交。等候接单时你又喝完了剩下的茶，这一轮只算到「还剩 50 毫升」，[最后一口和刚到的新通知](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L161)留给下一轮。

[提交前](../../plugins/use-ema/src/services/actor-host.ts#L152)要[复核现场和通知授权](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L189)，并预留预算。没接单不占次数。一次短判断没交出去，[不能反复用同一批变化重试](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L277)。有新变化或轮到常规观察时，按当时的事实重新判断。

**一次到访只提醒一次。** 假如这次因预算不足没能接单，你仍在场，下一次常规观察还能带上[这次到访](../../plugins/ema-world-room-hd0/src/room-actor.ts#L109)。你离开后再回来就是新的一次。旧回合即使迟到，也不能替这次到访签收。

接单后，变化还可以成为[联想线索](../../plugins/ema-world-room-hd0/resident/association.mjs#L21)。灯和窗帘都变了，怜只挂念那盏灯，就只取灯光作为线索。没有直接关联时，普通变化成组才一起取，即使并入常规观察也一样。[本地检索](memory.md#本地检索与持续联想)或[模型选取](memory.md#微做梦)拿到的变化线索不含通知和私语。[不启用额外记忆](memory.md#替换角色记忆)仍能观察。

## 观察范围与联系权限

**当面说话和做动作，各看[原页给的许可](perception.md#交谈与原位动作)。** 注意到你喝茶，不代表可以叫住你。你叫她一声，也不会让她多出碰你的权限。

**来访、呼唤和物件变化使她有机会想一想，不替她选行动。** 无论为什么开始观察，她都能[查看住处和选择动作](../../plugins/ema-world-room-hd0/resident/service.mjs#L275)。她正读书，你调暗了灯，她可以继续读，也可以另做打算。你喝了一口，[这杯茶还没续满](../../plugins/ema-world-room-hd0/tests/resident.spec.ts#L63)，过一阵她仍有机会给你续上。她若决定续茶，也得等[住处确认完成](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L110)，杯里的水量才会增加。

只有[常规观察](../../plugins/ema-world-room-hd0/resident/service.mjs#L266)可以主动联系群友。手机可用只会[增加发言目标](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L296)，不会让她看到更多现场。`post` 提交的是[待核验的草稿](world.md#qq-来信与主动联系)。当面的话只发回原页，不是给群友的消息。

## 调度与恢复

**关掉 Room 与[暂停角色](resources.md#运行中断与恢复)不同。** 没有住处时，[驻端时钟](../../packages/ema-penguin/src/observation.ts#L215)仍按时发起观察，能得知当前时间和其他世界的通知。`penguin ema setup actor <id>` 的 `nextAt` 显示常规观察时间，[空闲时默认间隔 120–240 分钟](../../packages/ema-cognition/src/attention.ts#L59)。

HD0 住户端按[计时活动和阅读进度](../../plugins/ema-world-room-hd0/resident/service.mjs#L437)给出预计结束时间，[注意力据此安排常规观察](../../packages/ema-cognition/src/attention.ts#L67)。[读到页末](../../plugins/ema-world-room-hd0/resident/service.mjs#L124)只会让[原有时钟](../../packages/ema-penguin/src/observation.ts#L237)保持或提前到期，到时还要重新判断是否观察。最早也要等到[这页翻开满 60 秒](../../plugins/ema-world-room-hd0/tests/reader-resume.check.mjs#L172)。已经按[调灯的进度](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L31)排好时间，就不会因为答复超时再推迟。

**重启后不重放现场。** 仍按[已保存的接单时间](storage.md#世界与适配器)计算短判断次数。如果重启打断了[上一次常规观察](../../packages/ema-cognition/src/attention.ts#L43)，至少等 5 分钟再做常规观察，保留原先更晚的安排。

常规观察遇到临时故障，还没来得及安排下一次，就从 5 分钟起[逐次延长重试间隔](../../packages/ema-cognition/src/attention.ts#L78)，最长 6 小时。等重试时，到访不会让她提前判断。指定的[临时故障](../../packages/ema-world/src/trajectory.ts#L5)下，仍可单独考虑主动呼唤；[额度不足](../../plugins/ema-world-room-hd0/tests/presence-ambient.check.mjs#L324)时，呼唤不能绕过预算。
