# 注意力：观察时机与前台优先级

**注意力决定何时思考。** 活动进度和空闲时间决定下一次常规观察。有些变化等不到那时，可以提前做一次短判断。两种观察和交谈都交给同一个 [Actor Session](actor.md)。

## 从感知到行动

[感知](perception.md#现场与见证)提供角色见证的变化。注意力按时效和当前活动挑选时机，记忆可以补充[仍有效的关联](../../packages/ema/runtime/actor/attention.mjs#L48)。一次观察从安排到提交沿用[同一组变化](../../packages/ema/runtime/actor/attention.mjs#L66)。

你在怜身旁[调暗阅读灯，又拉开窗帘](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L361)。两件事她都能看见。若她牵挂的只有这盏灯，注意力就只选中灯光的变化，作为联想的线索。

等她观察过，你又把灯调亮。上次的关联已经用过，这次调亮可随常规观察提交，单凭它不会再查旧事。随后你先调暗、再关灯，两次独立操作又构成一组新变化。

## 常规观察与短判断

| 感知保留的变化 | 注意力的安排 |
| --- | --- |
| 一次普通变化 | 不单独触发短判断。常规观察到来时仍有效，就随这一轮提交 |
| 至少两次相互独立的普通变化 | 可以合成一次短判断。一次操作改变多个属性仍只算一次；角色选择先读到页末时，这类变化让路 |
| 变化与仍有效的牵挂、经历或交付有关 | [一次也可以提前判断](../../packages/ema/runtime/tests/presence-association.check.mjs#L9)，包括阅读期间。关联必须指向同一物件；交付还要对应实际交给访客的那一份 |

注意力优先[合并观察](../../packages/ema/src/cognition/attention.ts#L14)。灯光变化最多保留 45 秒。见证和关联仍有效时，常规观察在第 44 秒到来就合并处理；第 46 秒才到，就考虑提前判断。等待中若有依据过期，按剩下的事实重新判断。

短判断最早在最后一次变化的 2 秒后开始，且距上次常规观察开始、到访或呼唤至少 15 秒。两次短判断至少相隔 180 秒，滚动一小时最多 4 次。几条依据同时成立也只安排一轮。

怜想先读到页末时，灯暗了，窗帘也拉开了。[注意力的离线对照](../../scripts/attention-bench.mjs#L21)分别改变打断阅读和唤起旧事的条件。[结果](../CONTINUOUS-MEMORY.md#L115)同时记录追问时原话是否已进入上文、有没有打断她、有没有带入无关的话。

## 前台优先级

- **来信优先。** [明确交给角色的消息](world.md#事件与来信)排队后，新观察让路，正在进行的短判断中断。[同一频道的新来信](../../packages/use-ema/tests/inbox-receipts.spec.ts#L226)会打断 `defer` 的等待，重复投递不会。提醒到期后轮到她时，若还有[排队或已成批的来信](../../packages/use-ema/src/services/companion-runtime.ts#L212)，仍让来信先行。QQ 提醒还要[复核原收件人](../../packages/use-ema/src/services/companion-runtime.ts#L213)，改绑后不再唤起这一轮。常规观察若尚未选择主动联系，[只撤下本轮的联系选项](../../packages/ema/runtime/actor/service.mjs#L497)，角色仍能做别的事。已提交但尚未交给平台的联系草稿失效，已执行的动作不撤销。
- **在场与忙碌分开判断。** 访客正在输入时，仍在共享范围内的变化可以保留，但不引发短判断。[明确的忙碌状态](../../packages/ema/runtime/tests/presence-contact.check.mjs#L291)持续到访客更新状态或在场记录过期。空闲后只考虑仍有效的变化。到访和当面呼唤另按在场和间隔条件处理。
- **通知不抢占前台。** 获准感知的 QQ 通知只以条数随观察提交，[最多保留 45 秒](../../packages/ema/runtime/actor/attention.mjs#L18)。通知本身不触发判断。

## 提交与消费

[提交前](../../packages/ema/runtime/actor/attention.mjs#L90)复核在场记录、见证、时效和通知授权。**执行端接收任务时，只把本次提交的变化和通知标为已用。** 即使[没有额外记忆](memory.md#替换角色记忆)或角色没有行动，也不重复提交。

**是否联想，不影响这次观察。** 接单时，[已选中的变化](../../packages/ema/runtime/actor/service.mjs#L333)可作为[本地检索](memory.md#本地检索与持续联想)或[模型选取](memory.md#微做梦)的后台线索，不附角色私语。[有关联时只取匹配的变化](../../packages/ema/runtime/actor/association.mjs#L28)，如「阅读灯：亮度 2→1」。普通变化成组时取这一组，即使并入常规观察也一样。通知、重复上报或一次无关联的普通变化都不触发联想。

预算不足或提交前中断，仍有效的事实可以留给常规观察。短判断不会[对同一批变化立即重试](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L158)，有新变化时再评估。

## 观察范围与联系权限

短判断只能操作[与眼前变化直接相关的物件](../../packages/ema/runtime/hd0/dwelling.mjs#L12)。例如，客人的茶杯空了。即使她说了「我去续茶」，也要用 `act` [请求续茶](../../packages/ema/runtime/actor/service.mjs#L366)，由 World 核准。[常规观察](../../packages/ema/runtime/tests/presence-association.check.mjs#L44)中，她还可以继续读书、回应访客，或联系已授权的群。

手机可用只会[增加一个发言目标](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L100)，不改变她看到的现场。只有[常规观察](../../packages/ema/runtime/actor/service.mjs#L295)可以主动联系，[退避到期后的第一次观察](../../packages/ema/runtime/tests/delivery.check.mjs#L286)也按当时的授权和设备状态判断。她用 `post` 指定群和消息，就有了一份[待核验的草稿](world.md#qq-来信与主动联系)。

她也可以同时告诉访客「我先回一条消息」。[房间只显示当面说的那句](../../packages/ema/runtime/tests/delivery.check.mjs#L221)。设备接手后，[房间字幕过期](../../packages/ema/runtime/tests/delivery.check.mjs#L266)不影响 QQ 回执，也不触发重发。

## 调度与恢复

**只有正在运行的角色会安排自主观察。** [空闲时默认间隔 120–240 分钟](../../packages/ema/src/cognition/attention.ts#L40)，活动或阅读进度可以[改变下次观察时间](../../packages/ema/src/cognition/attention.ts#L48)。关掉房间页面不影响她；[暂停角色](resources.md#运行中断与恢复)才停表。`penguin ema setup actor <id>` 中的 `nextAt` 是常规观察的时间；[免打扰和发信权限](world.md#qq-来信与主动联系)另在联系时核对。短判断可以提前，排队的来信或未完的活动可以让常规观察推迟。

**行动生效或开始后，就按当前活动安排下次观察。** 在[走到桌旁和查书](world.md#行动与回执)这一轮里，查书失败或答复超时都不打乱移动后的安排，[交换这两步的顺序](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L127)也一样。

若尚未排好时间，常规观察遇到模型超时、传输失败等临时故障，宿主从 5 分钟起[逐次延长重试间隔](../../packages/ema/src/cognition/attention.ts#L60)，最长 6 小时。[额度不足](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L53)时，即使已排好时间也要等额度更新。重启时若上次常规任务仍标为进行中，至少等 5 分钟，保留原先更晚的安排，不重放旧任务。

**自动观察等重试，手动呼唤另行判断。** 模型超时或连接暂时中断时，[自动到访不唤醒角色](../../packages/ema/runtime/tests/presence-contact.check.mjs#L306)。现场仍有效时，[Room 的手动呼唤](../../scripts/expression/room/client/contact.mjs#L375)可以单独发起一次判断，只带呼唤、不附画面，[不改变原重试时间](../../packages/ema/runtime/tests/presence-contact.check.mjs#L322)。正在决策、[只有参考画面或额度不足](../../scripts/expression/room/tests/room-watch.test.mjs#L108)时不能借此唤醒。确认[已经同意的落座](world.md#行动与回执)不需要再问模型。

[HD0 的在线书架没能打开](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L91)时，只有书架进入冷却，不推迟其他观察。她仍可对在场的访客说「书架没打开，先聊聊吧。」

[调灯已经开始](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L31)后，即使答复超时，也不因上轮传输失败再延长重试间隔。
