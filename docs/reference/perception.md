# 感知

**感知区分眼前的状态和亲历的变化。** 重连后看见窗帘开着，不代表她见过谁拉开窗帘。即使亲眼看见来访者拉开了窗帘，也不能把「他想让屋里亮些」记作事实。

## 现场与见证

角色在[定时观察前](../../packages/ema/runtime/actor/service.mjs#L514)向[居住世界](world.md)取得现场快照，不必持续订阅每个世界的变化。即使没有打开房间页面，[居住世界也会主动送回](../../packages/ema/runtime/hd0/world.mjs#L80)阅读进度和动作结果。

**现场快照交给角色本人。** 她读到了哪一页是现场事实，手机能否使用则影响[可以怎样联系群友](attention.md#观察范围与联系权限)。收到 QQ 来信时，她也能参考自己的[当前活动摘要](world.md#qq-来信与主动联系)。来信的人不会因此获得查看房间的权限。

要认定角色见证了来访者的操作，需要两条信息对得上：

- **在场线索。** 房间获准[共享物件变化](../../packages/ema-world-room/src/launcher.ts#L37)后，页面[定期采样](../../scripts/expression/room/client/contact.mjs#L306)双方的相对位置。[只知道来访者在房间里](../../packages/ema/src/worlds/hd0-actions.ts#L379)，不能推定座位或接触权限。角色要醒着，仍在原处。发起操作的页面须在过去 [11 秒](../../packages/ema/runtime/actor/attention.mjs#L41)内报告过来访者在近旁或邻座。
- **操作结果。** [世界确认操作](../../packages/ema/runtime/hd0/dwelling.mjs#L64)后，随回执送回物件变化前后的值。点击本身、被拒绝的请求和画面刷新都不算物件变化。

## 交给注意力的事实

感知按物件和属性[汇总变化](../../packages/ema/src/cognition/world-attention.ts#L116)，把前后值、次数和有效期限交给[注意力](attention.md)。一次操作改变多个属性仍只算一次。窗帘拉开又合上，两次变化在同一批里会抵消。若观察只取到了拉开的那一步，合上就留给下一轮。茶杯添满又喝空，[喝过茶](../../packages/ema/src/cognition/world-attention.ts#L69)的变化仍在。

明确交给角色的[来信](world.md#事件与来信)直接进入对话。获准旁听的[群聊片段](../../packages/ema/src/input-xml.ts#L94)只是背景，QQ [以当前时间和同群末句中较早的时刻为界](../../packages/ema-world-qqbot/src/observer-bridge.ts#L279)，最多取最近十五条有效内容，按原序呈现。若 QQ 只送来[通知](../../packages/use-ema/src/services/inbox-receipts.ts#L78)，她只能知道条数，不会因此获得回复权。

[任务被接收时](../../packages/ema/runtime/actor/attention.mjs#L98)只移除本次提交的事实。等候期间，[同一物件的新变化、同一来源的新通知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L79)留给下一次观察。哪些变化会引发联想，见[提交与消费](attention.md#提交与消费)。

例如，角色思考时 Room 才确认[两人已经开始共读](../../packages/ema/runtime/tests/memory-reflection.check.mjs#L72)。她在这轮观察里还没见到结果，下一次回顾时才能读到。

## 时效与断线

现场最多暂存 [16 个属性](../../packages/ema/src/cognition/world-attention.ts#L26)的变化，每个属性只显示最近 15 次变化，但仍按[最初的值](../../packages/ema/tests/world-attention.spec.ts#L101)判断是否抵消。每轮选[最近 4 个仍有变化的属性](../../packages/ema/src/cognition/world-attention.ts#L121)，未选中的变化各自保留到过期或被挤出。每次物件变化[最多保留 45 秒](../../packages/ema/src/cognition/world-attention.ts#L92)，各自计时。

同一位来访者从近旁移到邻座，刚才见证的变化仍然有效。离开近旁、关闭共享或[最后一个房间断开实况订阅](../../packages/ema/runtime/actor/service.mjs#L240)会清除这段现场的待处理变化。

即使退出通知丢失，在场记录连续 [25 秒](../../packages/ema/runtime/actor/contact.mjs#L9)没有更新也会失效。待处理的变化只留在内存里，重启后不会重放。

**留下观察轨迹，不等于角色已经读到。** 例如，访客倒茶又喝了两口。[回合轨迹](../../packages/ema/runtime/actor/journal.mjs#L50)可记下茶具变化三次，不保存这三次的水量明细。[记录早于接单](../../packages/ema/runtime/actor/service.mjs#L293)，即便任务过期也可能留下。没有角色自己的[动作回执](../../packages/ema/runtime/actor/continuity.mjs#L125)，这些变化不会变成她的行动经历。
