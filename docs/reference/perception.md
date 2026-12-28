# 感知

**感知保留角色实际见证的变化，区分现场当前状态与她经历过的事。** 例如，重连后看到窗帘开着，不能据此断定是谁在断线时拉开了窗帘。

## 现场与见证

角色在[定时观察前](../../packages/ema/runtime/actor/service.mjs#L461)向[居住世界](world.md)取得一份现场快照。即使房间页面没有打开，[居住世界也会主动送回](../../packages/ema/runtime/hd0/world.mjs#L80)阅读进度和动作完成的结果。角色并不持续订阅所有世界的每次变化。

**现场快照交给角色本人。** 她读到了哪一页是现场事实，手机能否使用则影响[可以怎样联系群友](attention.md#观察范围与联系权限)。收到 QQ 来信时，她也能参考自己的[当前活动摘要](world.md#qq-来信与主动联系)。来信的人不会因此获得查看房间的权限。

要认定角色见证了来访者的操作，需要两条信息对得上：

- **在场线索。** 房间获准[共享物件变化](../../packages/ema-world-room/src/launcher.ts#L37)后，页面[定期采样](../../scripts/expression/room/client/contact.mjs#L304)双方的相对位置。角色要醒着，仍在原处。发起操作的页面须在过去 [11 秒](../../packages/ema/runtime/actor/attention.mjs#L48)内报告过来访者在近旁或邻座。
- **操作结果。** [世界确认操作](../../packages/ema/runtime/hd0/dwelling.mjs#L54)后，随回执送回物件变化前后的值。点击本身、被拒绝的请求和画面刷新都不算物件变化。

## 交给注意力的事实

感知按物件和属性[汇总变化](../../packages/ema/src/cognition/world-attention.ts#L110)，把前后值、次数和有效期限交给[注意力](attention.md)，由它决定何时值得思考。一次操作即使改变多个属性，也只算一次。窗帘刚拉开又合回原位，两次变化在同一批里会抵消。如果角色先看见窗帘拉开，观察提交前窗帘又合上，那么提交只消费她看见的那一步，下一轮仍能知道窗帘合上了。

明确发给角色的[来信](actor.md)直接进入对话。若 QQ 只送来[获准感知的通知](../../packages/use-ema/src/services/inbox-receipts.ts#L157)，角色只能知道条数。通知不含正文，也不授予回复权。

[任务被接收时](../../packages/ema/runtime/actor/attention.mjs#L102)，感知只移除本次提交的变化和通知，不等角色答复。提交前中断，仍有效的事实可以再用；等候期间[同一物件的新变化、同一来源的新通知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L79)留给下一次观察。

角色思考期间，Room 仍可确认[两人已经开始共读](../../packages/ema/runtime/tests/memory-reflection.check.mjs#L85)。这条结果留给下一次回顾；正在进行的观察没有收到它，也就不能提前把它标为已看。

## 时效与断线

现场最多暂存 [16 个属性](../../packages/ema/src/cognition/world-attention.ts#L36)的变化，每个属性保留最近 15 次写入。每轮选[最近 4 个仍有变化的属性](../../packages/ema/src/cognition/world-attention.ts#L116)，未选中的变化各自保留到过期或被挤出。每次物件变化[最多保留 45 秒](../../packages/ema/src/cognition/world-attention.ts#L91)，各自计时。

同一位来访者从近旁移到邻座，刚才见证的变化仍然有效。离开近旁、关闭共享或[断开配对房间](../../packages/ema/runtime/actor/managed.mjs#L81)会清除这段现场的待处理变化。

即使退出通知丢失，在场记录连续 [25 秒](../../packages/ema/runtime/actor/contact.mjs#L7)没有更新也会失效。这些待处理的变化不写入存档，角色重启后不会重放。
