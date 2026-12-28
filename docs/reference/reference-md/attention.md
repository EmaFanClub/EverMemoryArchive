# 注意力：观察时机与前台优先级

**注意力从角色能感知的变化中选出值得留心的事，安排何时观察。** 即使没有来信，角色也会按活动进度和空闲安排获得常规观察的机会。刚发生的变化如果等不到下一次常规观察，注意力可以提前安排一次短判断。两种观察和交谈都进入同一个 [Actor Session](actor.md)，由角色决定是否回应或行动。

## 从感知到行动

[感知](perception.md#现场与见证)提供角色见证的变化。注意力结合变化的有效期、角色的经历和当前活动，决定把哪些变化合在一轮里、是否需要提前观察。

你在怜身旁[调暗阅读灯，又拉开窗帘](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/presence-ambient.check.mjs#L359)。两件事她都能看见。若她原本牵挂的只有这盏灯，注意力就只选中灯光变暗这件事，作为联想的线索。

等她观察过，你又把灯调亮。上一次的关联已经用过，常规观察仍能带上这次调亮，却不会单凭它再去查旧事。随后你先调暗、再关灯，两次独立操作又构成了一组值得留心的新变化。

## 常规观察与短判断

| 感知保留的变化 | 注意力的安排 |
| --- | --- |
| 一次普通变化 | 不单独触发短判断。常规观察到来时仍有效，就随这一轮提交 |
| 至少两次相互独立的普通变化 | 可以合成一次短判断。一次操作改变多个属性仍只算一次；角色选择先读到页末时，这类变化让路 |
| 变化与仍有效的牵挂、经历或交付有关 | [一次也可以提前判断](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/presence-association.check.mjs#L9)，包括阅读期间。关联必须指向同一物件；交付还要对应实际交给访客的那一份 |

注意力优先[合并观察](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/attention.ts#L16)。每次物件变化最多保留 45 秒。以上面的阅读灯为例，假设见证和关联持续有效，常规观察在第 44 秒到来，就合并处理；若在第 46 秒才到，就考虑提前安排短判断。等待期间有事实或关联过期，就用剩下的证据重新判断。

短判断最早在最后一次变化的 2 秒后开始，且距上次常规观察开始、到访或呼唤至少 15 秒。两次短判断至少相隔 180 秒，滚动一小时最多 4 次。几条依据同时成立也只安排一轮。

**提前观察也可能打断她。** 怜选择先读到页末，这时灯暗了，窗帘也拉开了。[注意力的离线对照](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/attention-bench.mjs#L20)回放同一段经历，比较是否尊重她的阅读选择，再单独改变哪些变化可以唤起旧事。[结果](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L115)既记录追问时原话有没有进入上文，也记录有没有打断阅读、带入不相干的话。

## 前台优先级

- **来信优先。** [明确交给角色的消息](world.md#事件与来信)直接排入前台。来信排队后，新的观察让路，正在进行的短判断中断。常规观察若尚未选择主动联系，[只撤下本轮的联系选项](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L421)，角色仍能做别的事。若已提交主动联系的草稿，只要还没交给平台，草稿就此失效。已经执行的动作不会撤销。
- **在场与忙碌分开判断。** 访客正在输入时，仍在共享范围内的变化可以保留，但不会引发短判断。访客空闲后只考虑仍有效的变化。到访和当面呼唤另按在场和间隔条件处理。
- **通知不抢占前台。** 获准感知的 QQ 通知只以条数随观察提交，[最多保留 45 秒](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/attention.mjs#L24)。通知本身不触发判断。

## 提交与消费

[提交前](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/attention.mjs#L90)，注意力复核本次观察所需的在场记录、见证、时效和通知授权。**执行端接收任务时，才把本次实际提交的变化与通知标为已用。** 即使角色没有说话、没有选择动作，已见过的事实也不会因此再次提交。

**观察接单时，选中的变化才用于联想。** [微做梦](memory.md#微做梦)拿到的是变化本身，不附带角色的私语。[有关联时只取匹配的变化](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/association.mjs#L44)，如「阅读灯：亮度 2→1」。普通变化成组时取这一组，哪怕它们并入了常规观察。只有通知条数、同一现场的重复上报或一次无关联的普通变化时，不会为此发起联想。

如果预算不足或提交前中断，仍有效的事实不会被清空。未提交的短判断不会[对同一批变化立即重试](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/presence-ambient.check.mjs#L155)；有新变化时可以重新评估，常规观察也可以带上尚未过期的事实。

## 观察范围与联系权限

**同一次观察包含眼前的事实和可选的动作。** 例如，访客刚调亮了阅读灯，角色也恰好可以用手机。她能在[同一轮常规观察](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/presence-association.check.mjs#L44)中注意到灯光变化，并决定继续读书、回应来访者，或联系已授权的群。手机可用只会[增加一个发言目标](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/presence-ambient.check.mjs#L100)，不改变她能看到的现场和通知。

只有[常规观察](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L241)会列出主动联系选项。角色若选择「用手机在 QQ 群里说话」并写下消息，就会产生一份[待核验的草稿](world.md#qq-来信与主动联系)。她也可以在同一轮向来访者说「我先发一条消息」。[房间只显示当面说的那句](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/delivery.check.mjs#L183)，群聊的正文留给群友。

## 调度与恢复

[宿主](boot.md#进程关系图)为每个托管角色安排[下一次观察](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L393)。世界推进动作并送回完成或阅读进度，宿主据此调整常规定时。关闭房间页面不会暂停角色，也无需页面刷新来推动观察。

`penguin ema setup actor <id>` 显示的 `nextAt` 是常规定时。短判断可以提前发生，排队中的来信或尚未完成的活动可以推迟常规观察。这个时间不预告发信。

常规观察遇到临时故障，宿主从 5 分钟起[逐次延长重试间隔](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/attention.ts#L52)，最长 6 小时。额度不足则等待额度更新。若重启时上一次常规任务仍标为进行中，宿主至少等 5 分钟，并保留原先更晚的安排，不重放旧任务。
