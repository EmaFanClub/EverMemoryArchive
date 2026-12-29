# 感知

**感知让角色知道眼前是什么样，自己在场时又见证了哪些变化。** 重连后，怜能看见一只空杯子。要说她见过你喝完最后一口，还得有当时的在场记录和水量变化。至于你还想不想喝，现场没有给出答案。

## 现场与见证

[决定是否观察前](../../packages/ema/runtime/actor/service.mjs#L515)，怜向[居住世界](world.md)取得现场快照。即使 Room 页面没开，世界也会[送回阅读进度和动作结果](../../packages/ema/runtime/hd0/world.mjs#L80)。

你在怜身边倒了杯茶。要让这一刻成为她见证的变化，须把两件事对上：

- 房间已获准[共享物件变化](../../packages/ema-world-room/src/launcher.ts#L37)，发起操作的页面在过去 [11 秒](../../packages/ema/runtime/actor/attention.mjs#L28)内[报告过位置](../../scripts/expression/room/client/contact.mjs#L315)。你就在近旁或邻座，怜还在原处，也醒着。[只知道你在房间里](../../packages/ema/src/worlds/hd0-actions.ts#L379)，不能推定你坐在哪里或允许怎样的接触。
- [世界确认这次操作](../../packages/ema/runtime/hd0/dwelling.mjs#L64)，杯里的水量确实变了。点击按钮、请求被拒或画面刷新都不算。

怜正读到哪一页是她眼下的状态，手机能不能用则影响[可以怎样联系群友](attention.md#观察范围与联系权限)。她回复 QQ 来信时也能参考[当前活动](world.md#qq-来信与主动联系)。对方并不因此获得查看房间的权限。

## 交给注意力的事实

你倒满一杯茶，接着喝了两口。[感知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L31)把水量变化合在一行：原先是空的，一度有 150 毫升，现在剩 50 毫升，水量变了三次。[注意力](attention.md#从感知到行动)据此判断要不要提前想一想。

窗帘拉开又合上，两次变化在同一批里会抵消。若任务只接收了拉开的那一步，[合上仍留给下一轮](../../packages/ema/tests/world-attention.spec.ts#L55)。茶杯添满又喝空，水量虽然回到了原点，仍能看出[中间喝过茶](../../packages/ema/src/cognition/world-attention.ts#L78)。

[来信](world.md#事件与来信)直接交给她处理。获准旁听的[群聊片段](../../packages/ema/src/input-xml.ts#L94)只是背景，QQ [以当前时间和同群末句中较早的时刻为界](../../packages/ema-world-qqbot/src/observer-bridge.ts#L279)，最多取最近十五条有效内容，按原序呈现。只收到[通知](../../packages/use-ema/src/services/inbox-receipts.ts#L78)时，她知道的是条数，不会因此获得回复权。

一轮观察[只用准备时取到的事实](attention.md#提交与消费)。比如，怜开始思考后 Room 才确认[两人已经开始共读](../../packages/ema/runtime/tests/memory-reflection.check.mjs#L72)，这轮没有这条结果，下一次回顾才可能读到。

## 时效与断线

为免把旧事当作眼前的新动静，每次变化从发生起[最多保留 45 秒](../../packages/ema/src/cognition/world-attention.ts#L26)。再喝一口茶，不会让前一口重新计时。每轮取[最近 4 个仍有变化的属性](../../packages/ema/src/cognition/world-attention.ts#L124)。没取到的可以留到下一轮，直到过期或被挤出。

现场最多暂存 [16 个属性](../../packages/ema/src/cognition/world-attention.ts#L25)，每个属性最多显示最近 15 次变化。判断窗帘是否回到原样，仍看[这段变化最初的值](../../packages/ema/tests/world-attention.spec.ts#L114)。

你[从近旁挪到邻座](../../packages/ema/runtime/tests/presence-contact.check.mjs#L360)，或者从空闲转为忙碌，[刚才见证的变化](../../packages/ema/runtime/actor/contact.mjs#L215)仍然有效，但她得按你当下的许可互动。你离开近旁、关闭共享或[最后一个房间断开实况订阅](../../packages/ema/runtime/actor/service.mjs#L242)，都会清掉待处理的变化。[怜离开原处再回来](../../packages/ema/runtime/tests/presence-contact.check.mjs#L375)也不会恢复旧现场。

旧页面可能来不及报告离开。在场记录连续 [25 秒](../../packages/ema/runtime/actor/contact.mjs#L9)没更新也会失效。这些变化只存在内存里，不随角色重启而恢复。

[回合轨迹](../../packages/ema/runtime/actor/journal.mjs#L50)可以记下茶具变化三次，不保存三次的水量明细。[记录时](../../packages/ema/runtime/actor/service.mjs#L295) Penguin 还没接下这轮观察任务，不能据此断言怜已经想过。没有[她自己的动作回执](../../packages/ema/runtime/actor/continuity.mjs#L125)，也不能把你的操作记成她的行动。
