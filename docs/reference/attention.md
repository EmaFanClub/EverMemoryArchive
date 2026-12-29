# 注意力：观察时机与前台优先级

**注意力决定眼前的变化能不能等到下一次观察。** 观察和来信都由同一个 [Actor Session](actor.md) 处理。怜想过以后可以什么都不做。若她决定动手，结果看 [World 的回执](world.md#行动与回执)。

## 从感知到行动

你在怜身边倒了一杯茶，又喝了两口。[感知](perception.md#现场与见证)确认她见证了[同一只杯子的三次变化](../../packages/ema/runtime/tests/presence-fixture.mjs#L59)，但不必为此想三次。

怜会按手头的活动安排常规观察。如果到时整批变化[仍然有效](perception.md#交给注意力的事实)，就[随这一轮一起看](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L265)。如果还要等半小时，这些变化就太旧了，怜可以[提前做一次短判断](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L31)。

短判断不改原定时间，也不中断手头的事。怜在做饭时能留意到茶杯。如果她已经睡着，即使[房间画面照常更新](../../packages/ema/runtime/tests/lifecycle.check.mjs#L154)，也[不会为此唤醒她](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L281)。

Room 的[实时感知](../../scripts/expression/room/client/room-watch.mjs#L7)区分暂存的变化和正在处理的短判断。[正在做决定](../../packages/ema/runtime/actor/service.mjs#L249)也可能还在排队，不代表已经动手。

## 常规观察与短判断

普通变化要来自[至少两次独立操作](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L191)才可能引发短判断。按[世界确认的动作](../../packages/ema/src/cognition/world-attention.ts#L141)计数，一次动作无论改变几个物件、多少个属性，都只算一次。

**有直接关联时，只喝一口也可能引发短判断。** 比如你喝的是[怜刚给你续的那杯茶](../../packages/ema/runtime/tests/presence-association.check.mjs#L73)，换成同一套茶具里的另一杯就没有这层关联。变化还可能正好对应她仍在[挂念的事](../../packages/ema/runtime/tests/presence-association.check.mjs#L115)或[近期记下的经历](../../packages/ema/runtime/tests/presence-association.check.mjs#L145)。

为把紧挨着的操作合在一起，短判断最早在[最后一次变化的 2 秒后](../../packages/ema/src/cognition/world-attention.ts#L165)开始。比如第 1 秒倒茶，第 2、3 秒各喝一口，最早[第 5 秒想一次](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L42)。常规观察不必等这 2 秒。

**任意连续一小时内最多接下 4 次短判断。** [Penguin 接受这轮观察任务](../../packages/ema/src/cognition/llm-client.ts#L665)就算接单。为控制额外的思考次数，按[接单时间滚动计算](../../packages/ema/src/cognition/attention.ts#L23)，两次之间不另设等待，并入常规观察不占次数。

到了预计的时间，先[重看现场](../../packages/ema/runtime/actor/service.mjs#L550)。比如，最早一次短判断刚满一小时，倒茶那一步也恰好过期，后面两口还有效，就[只按这两口重新判断](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L68)。

## 前台优先级

**[短判断](../../packages/ema/runtime/actor/attention.mjs#L38)只在你[仍在近旁且方便交谈](perception.md#时效与断线)时开始。** 你忙着打字，变化可以等到[常规观察](../../packages/ema/runtime/tests/presence-contact.check.mjs#L299)。等你空闲，只考虑那时仍有效的事实。

[给她的来信](world.md#事件与来信)排队后，[新观察让路，正在进行的短判断中断](../../packages/ema/runtime/actor/service.mjs#L529)。如果常规观察还没选主动联系，撤下联系选项后仍可继续。尚未交给平台的联系草稿失效，已经发生的动作不撤销。

QQ 通知只随观察带上条数，[最多保留 45 秒](../../packages/ema/runtime/actor/attention.mjs#L24)，不单独触发思考。

## 提交与消费

**接单时，[这次提交的变化和通知](../../packages/ema/runtime/actor/attention.mjs#L74)才算用过。** 即使怜随后沉默或被来信打断，也不重复提交。

比如，等候接单时你把剩下的 50 毫升茶喝完了。这一轮只算到「还剩 50 毫升」，[最后一口和刚到的新通知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L89)留给下一轮。

[提交前](../../packages/use-ema/src/services/actor-runner.ts#L328)要[复核现场、时效和通知授权](../../packages/ema/runtime/actor/attention.mjs#L69)，并预留预算。没接单就不占次数，也[不反复提交同一批变化](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L171)，无关的动作不能触发重试。等怜见证新变化或轮到常规观察，只看那时仍有效的事实。

接单后，变化还可以成为[联想线索](../../packages/ema/runtime/actor/association.mjs#L26)。灯和窗帘都变了，怜只挂念那盏灯，[联想就只取灯光](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L394)。没有关联时，变化成组才一起取，即使并入常规观察也一样。[本地检索](memory.md#本地检索与持续联想)或[模型选取](memory.md#微做梦)收到的线索不含通知和私语。[不启用额外记忆](memory.md#替换角色记忆)仍能观察。

## 观察范围与联系权限

短判断回应的是刚才的现场。要是你在怜思考时[换了位置或收回交谈邀请](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L313)，她不能再据此动手。已经交给住处的事，另看[动作结果](perception.md#回应与呈现)。

短判断只能在[手头空闲时回应直接相关的物件变化](../../packages/ema/runtime/hd0/dwelling.mjs#L12)。你喝完茶，怜可以用 `act` [请求续茶](../../packages/ema/runtime/actor/service.mjs#L426)。世界核准后，还要等[动作完成](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L208)，水量才增加。

她[决定读到页末](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L239)，你调暗灯又拉开窗帘。即使她原先没有挂念这两样东西，也可以边读边想。这次短判断不能替她翻页、放下书或调灯。

两种观察中，只有[常规观察](../../packages/ema/runtime/actor/service.mjs#L323)可以主动联系群友。手机可用只会[增加发言目标](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L113)，不会让她看到更多现场。`post` 提交的是[待核验的草稿](world.md#qq-来信与主动联系)。若她同时告诉你「我先回一条消息」，[房间只显示当面说的那句](../../packages/ema/runtime/tests/delivery.check.mjs#L234)。

## 调度与恢复

**关掉 Room 与[暂停角色](resources.md#运行中断与恢复)不同。** 没人看着时，仍会安排常规观察。`penguin ema setup actor <id>` 的 `nextAt` 显示常规观察时间，[空闲时默认间隔 120–240 分钟](../../packages/ema/src/cognition/attention.ts#L42)。

计时活动和阅读按[实际进度](../../packages/ema/src/cognition/attention.ts#L50)安排。[读到页末](../../packages/ema/runtime/actor/service.mjs#L152)可以把常规观察提前，但最早也要等到[这页翻开满 60 秒](../../packages/ema/runtime/tests/reader-resume.check.mjs#L169)。已经按[调灯的进度](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L31)排好时间，就不会因为答复超时再推迟。

**重启后不重放现场。** 仍按[已保存的接单时间](storage.md#世界与适配器)计算[短判断次数](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L376)。如果重启打断了[上一次常规观察](../../packages/ema/src/cognition/attention.ts#L32)，至少等 5 分钟再做常规观察，保留原先更晚的安排。

如果常规观察遇到临时故障，还没来得及安排下一次，就从 5 分钟起[逐次延长重试间隔](../../packages/ema/src/cognition/attention.ts#L63)，最长 6 小时，避免在故障持续时反复空耗。

等重试时，[自动到访不唤醒角色](../../packages/ema/runtime/tests/presence-contact.check.mjs#L330)。[连接中断等临时故障](../../packages/ema/src/worlds/hd0-view.ts#L21)时，访客仍可凭有效的现场[手动呼唤](../../scripts/expression/room/client/contact.mjs#L241)，只传呼唤，不传位置或动作，[不改变重试时间](../../packages/ema/runtime/tests/presence-contact.check.mjs#L346)。[额度不足](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L53)则必须等额度更新，呼唤也不能绕过。
