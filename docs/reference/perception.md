# 感知：刚才发生了什么

在 Room 里喝了一口茶，和在 QQ 收到一条暂时不能回复的通知，是两种不同的事实。都不等于对方正在和角色说话。

| 来源 | 进入感知的事实 | 不代表 |
| --- | --- | --- |
| [HD0 物件](../../packages/ema/runtime/hd0/dwelling.mjs) | 亲眼见证的物件变化；交付标记描述同一件物品 | 收到物品的是某个特定账号 |
| [Room 来访](../../packages/ema/runtime/actor/contact.mjs) | 当前访客、位置、动作许可和短时在场 | 对方同意某个新动作或允许把台词给下一位 |
| [被动通知](../../packages/use-ema/src/services/inbox-receipts.ts) | 可见且仍有效的数量 | 消息正文、发信权或额外模型调用 |

[`Perception`](../../packages/ema/src/cognition/world-attention.ts) 保存短时的物件变化。是否值得打断当前活动由[注意力](attention.md)决定；要不要说话、做什么由 [Actor Session](actor.md) 决定。物理动作的回执来自 [World](world.md)。

一次性相机取景和物件变化是两条不同路径。本地托管的 Room 可以提供现场线索，不因此获得独立相机或语音通道。

## 同一杯茶，哪一口还算刚刚发生

每次亲眼看到的变化各自保留 45 秒。比如第 0 秒调暗灯，第 44 秒喝茶，第 46 秒再看，灯光的变化已经过期，喝茶的事实还在。连续两口可以合并；如果第一口已随观察提交，第二口仍留给下次观察。一次写入改变多个字段，仍只算一次。开关拨回原位会抵消；茶喝光了仍保留刚才的最高水位。

同一个客户端还在原地，从附近走到身边，刚才那口茶仍然算数，之前的动作许可却不能沿用。忙碌时可以继续共同感知，不必打断对方。离开、在场超时或停止共享后，旧变化不能带给下次来访。

## 续杯开始了，那句话说出去了吗

假设她想给甲添茶。[World 接受续杯](../../packages/ema/runtime/hd0/scene.mjs)后，甲刚好离开，乙进来了。[`Contact.accept`](../../packages/ema/runtime/actor/contact.mjs) 收到回执时会重新看时间、原来的在场关系、许可和中断状态。续杯仍记作已开始，不会重做；给甲的话不会交给乙。如果甲一直在场，续杯本身造成的场景版本变化也不会吞掉这句话。

到访、呼唤、附近变化和日常定时都可以只看一眼、只说一句或保持沉默。`stay` 只告诉 Room 没有要求转头，不代表她选择继续专注。没有开口也没有调用动作时，轨迹里的 `plan` 为空。只有原客户端确认展示后，[Journal](../../packages/ema/runtime/actor/journal.mjs) 才记录展示，不能从动作开始、表情或一句待显示的台词推断对方听见了。可对照[变化合并测试](../../packages/ema/tests/world-attention.spec.ts)和[来访回执测试](../../packages/ema/runtime/tests/presence-contact.check.mjs)。
