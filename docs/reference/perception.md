# 感知

**感知把眼前的状态和亲历的变化交给角色。** 重新打开房间，怜看得见一只空杯子。她「看见你喝茶」，靠的是获准共享的现场和住处确认的水量变化，不是从相机画面推断；报告你在近旁也不授予取景权。至于你还想不想喝，留给她自己判断。

## 现场与见证

[居住世界](world.md)维护怜的住处，Room 是你来访的窗口。怜在[决定是否观察前](../../packages/ema/runtime/actor/service.mjs#L528)取得住处的现状。即使页面没开，住处也会[送回阅读进度和动作结果](../../packages/ema/runtime/hd0/world.mjs#L80)。

在配对房间里，你在怜身边倒了一杯茶。怜可以看到你喝茶，同时知道现在不宜打扰你。

| 房间里的事 | 谁提供事实，谁据此决定 |
| --- | --- |
| 打开房间 | 本机配对时，你用[启动配置](../../packages/ema-world-room/tools/pair.mjs#L58)（`launcher.features`）限定共享范围。Room 服务核对到访、物件操作和物件感知，[三项都获准](../../scripts/expression/room/start.mjs#L77)才接收随操作传来的现场。当前页面在此范围内[表明这次愿意共享什么](../../scripts/expression/room/client/contact.mjs#L102)，角色只认这一次连续的共享。 |
| 坐到怜身边 | 页面[报告相对位置、活动和忙闲](../../scripts/expression/room/client/contact.mjs#L86)，[角色端的现场记录（Contact）](../../packages/ema/runtime/actor/contact.mjs#L31)认准来访页面和怜所在的地点。你在近旁且开启了物件感知，角色端才发回[确认这次共享](../../packages/ema/runtime/actor/contact.mjs#L219)的凭据。 |
| 喝一口茶 | [实际动手时](../../scripts/expression/room/client/boot.mjs#L177)，[页面重看你的位置和忙闲](../../scripts/expression/room/client/contact.mjs#L120)，把当时的情况和凭据一起发出。角色端先[核对来访和座位](../../packages/ema/runtime/actor/contact.mjs#L229)。怜当时醒着，且[住处确认水量变化](../../packages/ema/runtime/hd0/dwelling.mjs#L64)，这一口才算她亲眼所见。 |
| 忙着打字 | 不必[等喝茶的回执](boot.md#现场变化与动作回执)，页面就能报忙。角色端从[同一份现场](../../packages/ema/runtime/actor/contact.mjs#L75)判断怜能看见什么、能否打扰你。她[能看见你喝茶，却不会为此打断你](../../scripts/expression/room/tests/ambient.test.mjs#L33)。 |
| 挪到邻座 | 你还用原页面，怜仍在原处，近旁共享没有中断，就算[同一次在场](../../packages/ema/runtime/actor/contact.mjs#L249)。即使[喝茶的结果这时才传回来](../../packages/ema/runtime/tests/presence-contact.check.mjs#L407)，怜仍算见过这一口。页面再[确认新位置](../../scripts/expression/room/client/contact.mjs#L254)，但[旧座位的拥抱许可不跟过去](world.md#行动与回执)。 |

**当面交谈有独立的邀请。** 即使不开物件感知，你在近旁且空闲时，页面仍可[邀请怜当面交谈](../../scripts/expression/room/client/contact.mjs#L103)（`receive: true`）。[仅凭在场](../../packages/ema/runtime/tests/presence-contact.check.mjs#L495)不能推定你愿意接话。这份邀请不作物件见证，不触发[私人联想](../../packages/ema/runtime/actor/association.mjs#L39)，也不授权触碰或联系 QQ。按 `E` 呼唤或到访的邀请[只供她回应这一次](../../packages/ema/runtime/actor/contact.mjs#L209)，不改变平时的忙闲。

旧页面只发喝茶动作，或操作带的是上次来访的凭据，你仍能[按原权限使用茶具](../../packages/ema/runtime/tests/presence-contact.check.mjs#L382)，但先前的位置报告或事后补报都不能替这一口作证。若请求[夹带未经许可的现场或手势](../../scripts/expression/room/tests/shared-world.test.mjs#L44)，房间服务会拒绝整个请求。

## 交给注意力的事实

你倒满一杯茶，接着喝了两口。[感知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L31)把水量变化合在一行：原先是空的，一度有 150 毫升，现在剩 50 毫升，水量变了三次。[注意力](attention.md#从感知到行动)据此判断要不要提前想一想。

窗帘拉开又合上，两次变化在同一批里会抵消。若任务只接收了拉开的那一步，[合上仍留给下一轮](../../packages/ema/tests/world-attention.spec.ts#L55)。茶杯添满又喝空，水量虽然回到了原点，仍能看出[中间喝过茶](../../packages/ema/src/cognition/world-attention.ts#L78)。

[来信](world.md#事件与来信)直接交给她处理。获准旁听的[群聊片段](../../packages/ema/src/input-xml.ts#L94)只是背景，QQ [以当前时间和同群末句中较早的时刻为界](../../packages/ema-world-qqbot/src/observer-bridge.ts#L279)，最多取最近十五条有效内容，按原序呈现。只收到[通知](../../packages/use-ema/src/services/inbox-receipts.ts#L78)时，她知道的是条数，不会因此获得回复权。

一轮观察[只用准备时取到的事实](attention.md#提交与消费)。比如，怜开始思考后 Room 才确认[两人已经开始共读](../../packages/ema/runtime/tests/memory-reflection.check.mjs#L72)，这轮没有这条结果，下一次回顾才可能读到。

## 时效与断线

**在场和方便交谈的时限不同。** 页面报告你有空，怜可以在[接下来的 9 秒内](../../packages/ema/runtime/actor/contact.mjs#L60)考虑主动找你说话。报忙则持续到下一次更新或在场记录失效。喝茶时也能一并报忙，但喝茶本身[不能解除忙碌或延长在场时间](../../packages/ema/runtime/tests/presence-contact.check.mjs#L299)。

怜正在思考，你开始打字又清空。即使上次报告还没收到回音，页面仍会[依次报忙、报闲](../../scripts/expression/room/client/contact.mjs#L394)。她可以重新考虑开口，[已经中断的答复不会补播](../../scripts/expression/room/tests/room-watch.test.mjs#L151)。

页面连续 [25 秒](../../packages/ema/runtime/actor/contact.mjs#L9)没有续报，角色便不再认定你还在场。即使你在[第 24 秒呼唤怜，她答了「我在。」](../../packages/ema/runtime/tests/presence-contact.check.mjs#L319)，这次呼唤也[不能延长原先的在场记录](../../packages/ema/runtime/actor/contact.mjs#L57)。你离开近旁、撤销共享或[断开最后一个实况订阅](../../packages/ema/runtime/actor/service.mjs#L251)，都会清掉待处理的变化。[怜离开原处再回来](../../packages/ema/runtime/tests/presence-contact.check.mjs#L434)或角色重启也不会恢复旧现场。

**掉线或切到后台，不代表你已离开。** 开启同室共享后，[原页面明确报告离开](../../scripts/expression/room/client/contact.mjs#L183)，且距它上次报告在场[不足 35 秒](../../packages/ema/runtime/actor/contact.mjs#L183)，角色端才记录离开时间。[主动联系 QQ 群](world.md#qq-来信与主动联系)另需频道和设备许可。

**续报只说明你还在，不能让旧事变新。** 每口茶的变化从发生起[最多保留 45 秒](../../packages/ema/src/cognition/world-attention.ts#L26)。每轮取[最近 4 个仍有变化的属性](../../packages/ema/src/cognition/world-attention.ts#L124)，没取到的留到下一轮，直到过期或被挤出。

现场最多暂存 [16 个属性](../../packages/ema/src/cognition/world-attention.ts#L25)，每个属性最多显示最近 15 次变化。判断窗帘是否回到原样，仍看[这段变化最初的值](../../packages/ema/tests/world-attention.spec.ts#L114)。

[回合轨迹](../../packages/ema/runtime/actor/journal.mjs#L50)可以记下茶具变化三次，不保存三次的水量明细。[记录时](../../packages/ema/runtime/actor/service.mjs#L310) Penguin 还没接下这轮观察任务，不能据此断言怜已经想过。没有[她自己的动作回执](../../packages/ema/runtime/actor/continuity.mjs#L125)，也不能把你的操作记成她的行动。
