# 注意力：观察时机与前台优先级

**注意力安排的是下一次观察，不是下一次行动。** 没有来信时，先看她能否等到常规观察，再看眼前的变化值不值得提前判断。两种观察和交谈都交给同一个 [Actor Session](actor.md)。能不能动手，还要问 [World](world.md#行动与回执)。

## 从感知到行动

读[调度结果](../../packages/ema/src/cognition/attention.ts#L14)时，要把观察类型和时间放在一起看。`timer` 表示常规观察，`at: Infinity` 表示眼下还没有能开始的时间。即使到了预定时间，宿主也会先[查看最新现场，重新判断](../../packages/ema/runtime/actor/service.mjs#L506)。

比如，房间共享已开启，你在怜身旁调暗阅读灯，又拉开窗帘。没有来信，两种情况下她手头的活动都还没结束，常规观察都得等：

- **怜在睡觉。** [房间画面照常更新](../../packages/ema/runtime/tests/lifecycle.check.mjs#L154)，她却[没有见证这两次操作](../../packages/ema/runtime/actor/attention.mjs#L38)。它们不会唤醒她，醒来也不补做判断。
- **怜在做饭。** 她能见证这两次变化，[可以提前做一次短判断](../../packages/ema/runtime/actor/attention.mjs#L53)。即使她想把灯调亮，手头的活还没结束，[World 仍会拒绝调灯](../../packages/ema/src/worlds/resident.ts#L121)。饭照做，原定观察时间不变。

Room 的[实时感知](../../scripts/expression/room/client/room-watch.mjs#L7)区分暂存的变化和正在处理的短判断。[正在做决定](../../packages/ema/runtime/actor/service.mjs#L231)表示已有一轮在处理，可能还在排队。两种提示都不能证明她注意到了某件事，更不是行动回执。

## 常规观察与短判断

**等得及就合并。** [见证的变化](perception.md#交给注意力的事实)到常规观察时仍然有效，就随这一轮提交。等不到那时，才考虑提前判断：

- 一次普通变化不单独打断她。至少两次独立变化可以合成一次短判断；一次操作改变多个属性仍只算一次。她想先读到页末时，这类变化让路。
- 同一物件还有有效的牵挂、经历或交付，[一次变化也可以提前判断](../../packages/ema/runtime/tests/presence-association.check.mjs#L9)，包括阅读期间。交付要对应实际交给访客的那一份。

短判断最早在最后一次变化的 2 秒后开始，还要满足[间隔和次数限制](../../packages/ema/src/cognition/attention.ts#L22)。如果等到那时已有变化[过期](perception.md#时效与断线)，就按[剩下的事实重新判断](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L67)，不补排失去依据的那一轮。

## 前台优先级

- **来信优先。** [明确交给角色的消息](world.md#事件与来信)排队后，[新观察让路，正在进行的短判断中断](../../packages/ema/runtime/actor/service.mjs#L492)。常规观察若尚未选择主动联系，只撤下这一轮的联系选项，她仍能做别的事。尚未交给平台的联系草稿失效，已经执行的动作不撤销。
- **输入不等于来信。** 访客正在输入时，共享范围内的变化不会引发短判断。[恰好轮到常规观察](../../packages/ema/runtime/tests/presence-contact.check.mjs#L291)，她仍能看到灯光的变化，但这一轮不能当面打扰访客。访客空闲后，只考虑仍有效的变化。
- **通知不抢占前台。** 获准感知的 QQ 通知只以条数随观察提交，[最多保留 45 秒](../../packages/ema/runtime/actor/attention.mjs#L18)。通知本身不触发判断。

## 提交与消费

[提交前](../../packages/use-ema/src/services/actor-runner.ts#L328)还要[核对在场记录、见证、时效和通知授权](../../packages/ema/runtime/actor/attention.mjs#L90)。预算不足或提交前中断，仍有效的事实可以留给常规观察，但不会[为同一批变化立即重试短判断](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L158)。

**[执行端接单](../../packages/ema/runtime/actor/attention.mjs#L98)才算用过这批变化和通知。** 即使角色沉默、没有行动，也不重复提交。等待接单期间，[同一杯茶又少了一口、同一频道又来了通知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L79)，这些新事实仍留给下一轮。

同一轮观察可以带上灯和窗帘；如果她只牵挂那盏灯，[后台联想只取灯光的变化](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L361)。没有关联时，普通变化成组才取这一组，即使并入常规观察也一样。交给[本地检索](memory.md#本地检索与持续联想)或[模型选取](memory.md#微做梦)的[线索](../../packages/ema/runtime/actor/association.mjs#L28)不含通知或角色私语。[不启用额外记忆](memory.md#替换角色记忆)也不影响观察。

## 观察范围与联系权限

短判断只能操作[与眼前变化直接相关的物件](../../packages/ema/runtime/hd0/dwelling.mjs#L12)。比如客人的茶杯空了，她说「我去续茶」还不算续过，得用 `act` [请求续茶](../../packages/ema/runtime/actor/service.mjs#L366)，由 World 核准。

两种观察中，只有[常规观察](../../packages/ema/runtime/actor/service.mjs#L295)可以主动联系。手机可用只会[增加发言目标](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L100)，不会让她看见更多现场。`post` 提交的仍是[待核验的草稿](world.md#qq-来信与主动联系)。她同时告诉访客「我先回一条消息」，[房间只显示当面说的那句](../../packages/ema/runtime/tests/delivery.check.mjs#L221)。

## 调度与恢复

只有正在运行的角色会安排自主观察。关掉房间页面不影响她，[暂停角色](resources.md#运行中断与恢复)才停表。`penguin ema setup actor <id>` 的 `nextAt` 显示常规观察时间，[空闲时默认间隔 120–240 分钟](../../packages/ema/src/cognition/attention.ts#L40)。活动或阅读进度会改变安排；[调灯已经开始](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L31)后，即使答复超时，也不再因这次超时推迟观察。

尚未排好下次观察时，常规观察遇到临时故障，宿主从 5 分钟起[逐次延长重试间隔](../../packages/ema/src/cognition/attention.ts#L60)，最长 6 小时。[重启时仍标为进行中](../../packages/ema/src/cognition/attention.ts#L30)的常规任务不重放，至少等 5 分钟，保留原先更晚的安排。

等重试时，[自动到访不唤醒角色](../../packages/ema/runtime/tests/presence-contact.check.mjs#L306)。现场仍有效时，访客可以[手动呼唤](../../scripts/expression/room/client/contact.mjs#L375)，只带呼唤、不附画面，[不改变重试时间](../../packages/ema/runtime/tests/presence-contact.check.mjs#L322)。[额度不足](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L53)则必须等额度更新，呼唤也不能绕过。
