# 感知：Room 来访与现场变化

**在 Room 里，访客决定共享什么、是否愿意接话、允许哪些动作。[World](world.md#行动与回执) 确认发生了什么，角色决定如何回应。**

怜看到一只空杯子，不一定见过你喝茶。她的住处（HD0）知道杯里还剩多少茶。怜能不能见证这一口，取决于你动手时共享了什么。

## 现场与见证

你在[本机配对时](../../packages/ema-world-room/tools/pair.mjs#L58)限定共享范围。[当前页面](../../scripts/expression/room/client/contact.mjs#L55)报告你和怜的相对位置、活动和允许的动作。房间会[拒绝超出授权范围的共享报告](../../scripts/expression/room/start.mjs#L353)。角色端[一次只认一个来访页面](../../packages/ema/runtime/actor/contact.mjs#L44)，另一页不能代你答应。

开启同室共享后，即使你们相隔较远，怜也可以知道你在读书，但不知道你读到哪一行。走到她[近旁或坐到她身边](../../scripts/expression/room/client/contact.mjs#L319)，才能共享物件变化。页面报告并坐时，角色端还要核对[怜实际坐在哪里](../../packages/ema/runtime/actor/contact.mjs#L56)。这些报告都不授予[取景权](world.md#世界与适配器)。

**共享要在动手之前建立。** 房间获准[报告到访、使用物件、共享物件变化](../../scripts/expression/room/start.mjs#L77)后，角色端会为[每一段近旁共享发回凭据](../../packages/ema/runtime/actor/contact.mjs#L168)。你喝茶时，页面[重看位置和忙闲](../../scripts/expression/room/client/contact.mjs#L101)，随操作带回凭据。角色端[先核对页面和凭据](../../packages/ema/runtime/actor/contact.mjs#L79)，再把[住处确认的水量变化](../../packages/ema/runtime/hd0/dwelling.mjs#L66)记入[动手时的那段共享](../../packages/ema/runtime/actor/service.mjs#L215)。

[没有凭据或带的是上次的凭据](../../packages/ema/runtime/tests/presence-contact.check.mjs#L382)，你仍能按原权限使用茶具，事后走近却不能补算见证。操作请求若[夹带未获准的现场或手势](../../scripts/expression/room/tests/shared-world.test.mjs#L44)，房间服务会拒绝整个请求。

## 交谈与原位动作

你从沙发旁挪到怜身边坐下，又开始打字。[同一次来访](../../packages/ema/src/worlds/visit.ts#L45)中，换座和报忙影响的是不同的事。

| 换座前 | 换座后 |
| --- | --- |
| 你刚喝了一口茶 | 只要还在近旁，怜没离开原处，共享也没中断，即使[这时才收到水量变化](../../packages/ema/runtime/tests/presence-contact.check.mjs#L407)，这一口仍算她见过。 |
| 怜想对你说句话 | 只要你仍愿意接话，换座不妨碍她开口。开始打字，页面就[报告你在忙](../../scripts/expression/room/client/boot.mjs#L89)。清空草稿可以重新邀请，但[不补发中断的那句](../../packages/ema/runtime/tests/presence-contact.check.mjs#L487)。 |
| 怜准备抱你 | 这个拥抱只在原位有效。即使坐回去，或[原地撤销又恢复许可](../../scripts/expression/room/tests/room-affection.test.mjs#L199)，也得重新选择。只撤销拥抱，不影响[仍然允许的动作](../../packages/ema/src/worlds/visit.ts#L61)和交谈。 |

**[在场本身不是邀请](../../packages/ema/src/worlds/hd0-actions.ts#L436)。** [页面上报](../../packages/ema/src/worlds/hd0-actions.ts#L402)和[角色端读取](../../packages/ema/src/worlds/hd0-actions.ts#L415)时，都把共享和接话分开。你可以共享茶杯的变化，却不想聊天；也可以不开物件感知，在近旁[单独邀请她说话](../../packages/ema/runtime/tests/presence-contact.check.mjs#L503)。愿意接话和[允许触碰](../../packages/ema/runtime/tests/presence-contact.check.mjs#L188)可以只选其一。两者都不能替代物件见证，也不能单独触发[私人联想](attention.md#提交与消费)。

**到访和呼唤只邀请怜[回应这一次](../../packages/ema/runtime/actor/contact.mjs#L186)，不代替在场报告。** 开启到访通知后，[实况连续可见满 6 秒且你有空](../../scripts/expression/room/client/contact.mjs#L293)，页面可以告诉怜你到了。每位伙伴[单独记下受理时间](storage.md#世界与适配器)。15 分钟内[刷新或重开房间](../../scripts/expression/room/tests/room-visit.test.mjs#L246)，怜不会再因到访开始一轮判断。你仍可在场，去看另一位伙伴也不受影响。

按 `E` 叫怜，不需要开启物件感知。即使你刚才报了忙，她也可以答一句「我在」。[两次呼唤至少相隔 45 秒](../../packages/ema/runtime/actor/contact.mjs#L177)，和到访分开计算。单凭声音或到访通知不能动手；[在近旁呼唤](../../scripts/expression/room/client/contact.mjs#L242)时，页面可以单独给出[这次允许的动作](../../packages/ema/src/worlds/hd0-actions.ts#L390)。

## 回应与呈现

**怜可以[不转头就起身](../../scripts/expression/room/tests/room-affection.test.mjs#L210)。** [「未要求转头」](../../packages/ema/runtime/actor/contact.mjs#L91)没有要演出的姿态，不妨碍她说话或动手。她正侧耳听时，你在近旁换座，她可以[转向你的新位置](../../scripts/expression/room/client/contact.mjs#L90)。只选了拥抱却没抱成，[不会改演成看你一眼](../../scripts/expression/room/tests/room-affection.test.mjs#L225)。

**怜决定做什么，住处确认做到了哪一步。** [续茶已经开始](../../packages/ema/runtime/tests/presence-contact.check.mjs#L456)，你离开也不撤销这次行动。即使她说了「添好了」，也要等[住处确认完成](world.md#行动与回执)，杯里才有茶。

你在怜思考时[先调了灯](../../packages/ema/runtime/tests/presence-contact.check.mjs#L531)，她就不能再按旧现场动手。若只想说句话，交谈邀请仍在，这句话还能送达。

**原页面分别确认动作、视线和台词。** 呼唤和到访的答复随原请求返回。观察中准备好的回应，最多等 9 秒，在原页面[下次报告在场时交付一次](../../packages/ema/runtime/actor/contact.mjs#L166)。交付时[只保留仍获准的部分](../../packages/ema/runtime/actor/contact.mjs#L279)，不会换成别的动作。[查到上次的选择](../../scripts/expression/room/tests/call-receipt.test.mjs#L65)也不会重演。

| 回应 | 确认的依据 |
| --- | --- |
| 起身、拥抱等原位动作 | 从本轮开始到执行，一直在原位且许可有效。页面[扣除往返时间](../../scripts/expression/room/client/contact.mjs#L191)，在[答复备好后 9 秒内](../../packages/ema/runtime/actor/contact.mjs#L95)复核并启动。结果看[原动作的回执](../../scripts/expression/room/server/outcomes.mjs#L25)。 |
| 看一眼、侧耳听 | 页面[实际画出姿态](../../scripts/expression/room/client/contact.mjs#L109)，且[现场版本未变](../../packages/ema/runtime/actor/contact.mjs#L114)，才能确认。从答复备好算起，[看一眼限 3 秒，侧耳听限 6 秒](../../packages/ema/runtime/actor/contact.mjs#L13)，与动作分别计时。 |
| 当面说的话 | 页面[完整显示台词](../../scripts/expression/room/tests/room-visit.test.mjs#L284)，再用交付时的编号和版本确认。[自交付起未满 22 秒](../../packages/ema/runtime/actor/contact.mjs#L103)，同一次来访中即使你已报忙或[下一轮已开始](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L263)，仍能为原来那句确认一次。 |

## 时效与断线

**你仍在场，怜未必还能主动开口。** 页面报空闲后，[最初 9 秒](../../packages/ema/runtime/actor/contact.mjs#L52)可以考虑主动交谈，之后要等续报。明确报忙则[收回交谈和原位动作的许可](../../packages/ema/src/worlds/hd0-actions.ts#L426)，不打断近旁共享。[喝茶时也能报忙](../../scripts/expression/room/tests/ambient.test.mjs#L33)，但喝茶[不能解除忙碌或延长在场](../../packages/ema/runtime/tests/presence-contact.check.mjs#L299)。

角色端收到呼唤或到访邀请后，[回应机会](../../packages/ema/runtime/actor/contact.mjs#L206)最多保留 25 秒。邀请不改变平时的忙闲，也不延长在场。比如，上次在场报告后[第 24 秒你叫了她](../../packages/ema/runtime/tests/presence-contact.check.mjs#L319)，她可以回答，但报告[满 25 秒未更新](../../packages/ema/runtime/actor/contact.mjs#L35)，旧现场仍会失效。

离开近旁、撤销共享或[断开最后一个实况订阅](../../packages/ema/runtime/actor/service.mjs#L256)，都会清掉待处理的物件变化。换页、[怜离开原处再回来](../../packages/ema/runtime/tests/presence-contact.check.mjs#L434)或重启角色，都不能找回旧现场。

**掉线或切到后台，不代表你已离开。** 开启同室共享后，原页面[明确报告离开](../../scripts/expression/room/client/together.mjs#L152)，且距它上次报告共享在场[不足 35 秒](../../packages/ema/runtime/actor/contact.mjs#L36)，才[记下离开时间](../../packages/ema/runtime/actor/contact.mjs#L133)。[重新报告共享在场](../../packages/ema/runtime/actor/contact.mjs#L161)后，离开记录清除。能否[主动联系 QQ 群](world.md#qq-来信与主动联系)另看频道和设备许可。

## 交给注意力的事实

你倒满一杯茶，接着喝了两口。[感知](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L31)把水量变化合在一行：原先是空的，一度有 150 毫升，现在剩 50 毫升，水量变了三次。[注意力](attention.md#从感知到行动)据此判断要不要提前想一想。

窗帘拉开又合上，两次变化在同一批里会抵消。若只提交了拉开的那一步，[合上仍留给下一轮](../../packages/ema/tests/world-attention.spec.ts#L55)。茶杯添满又喝空，水量虽然回到了原点，仍能看出[中间喝过茶](../../packages/ema/src/cognition/world-attention.ts#L78)。

每次变化从发生起[最多保留 45 秒](../../packages/ema/src/cognition/world-attention.ts#L26)，续报不延长。现场最多暂存 16 个属性，每轮取[最近 4 个仍有变化的属性](../../packages/ema/src/cognition/world-attention.ts#L123)，每个最多显示最近 15 次变化。判断窗帘是否回到原样，仍看[这段变化最初的值](../../packages/ema/tests/world-attention.spec.ts#L114)。

[回合轨迹](../../packages/ema/runtime/actor/journal.mjs#L50)可以记下茶具变化三次，不保存水量明细。记录时还没[接单](attention.md#提交与消费)，不能断言怜已经想过。你的操作也不算[她自己的行动](../../packages/ema/runtime/actor/continuity.mjs#L125)。

[来信](world.md#事件与来信)直接交给她处理。获准旁听的[群聊片段](../../packages/ema/src/input-xml.ts#L94)只是背景，QQ [以当前时间和同群末句中较早的时刻为界](../../packages/ema-world-qqbot/src/observer-bridge.ts#L279)，最多取最近十五条有效内容，按原序呈现。只收到[通知](../../packages/use-ema/src/services/inbox-receipts.ts#L78)时，她知道的是条数，不会因此获得回复权。
