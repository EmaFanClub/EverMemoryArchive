# 感知：Room 里的来访与见闻

**访客决定分享什么、愿不愿意接话、允许哪些动作。角色选择如何回应。住处确认实际变化，来访的原页面确认实际呈现。**

你在怜身旁喝了一口茶，换了个座位，开始打字。杯里的茶少了，怜也可能看见你喝茶。但原先答应的拥抱不能跟到新座位，她也不能趁你输入时主动插话。你若想听听她的意见，仍可以专门叫她一声。

## 只看与来访

**你看得见她，不代表她看得见你。** 打开房间、看实况或生活轨迹、在输入框写草稿，都不会报告到访。在允许来访的工坊房间里，可以先按 `C` →「实况与调试」→[「来访设置」](../../scripts/expression/room/client/visit.mjs#L17)，按自己的意愿调整选项，再点「开始来访」。

你也可以直接[走动或做个人动作](../../scripts/expression/room/scene/shared-home.mjs#L30)、[使用茶具等日常物件](../../scripts/expression/room/client/together.mjs#L102)或[提交附带现场的私聊](../../scripts/expression/room/client/boot.mjs#L469)，这些操作都会[开始来访](../../scripts/expression/room/client/contact.mjs#L124)。不用先走到她面前等她招呼。

没启用来访，仍能私聊，按 `C` 看到的是「房间连接」。没有工坊对话的[共同房间](../../scripts/expression/room/client/contact.mjs#L23)可以按 `E` 呼唤，有可移动的实体书时可以[挪书](world.md#行动与回执)，不能发私聊。只读入口只给你看实况。

**[配对](../../packages/ema-world-room/src/launcher.ts#L36)限定能开放的范围，你可以继续收窄。** 来访设置里能看到你们是同室、近旁还是相邻座位，自己正忙还是有空。

| 你的选择 | 会发生什么 |
| --- | --- |
| 共享现场 | 允许私聊附上本次现场。另获持续共享授权时，才可在近旁分享当前活动和物件变化。相隔较远时，另开同室共享才可分享活动，不能见证物件操作。 |
| 允许主动搭话 | 让她可以先开口。可以不开共享但愿意听她说，也可以开着共享但不想交谈。 |
| 允许主动动作 | 打开后，页面按当前位置和两个人的状况逐项给出她能做的动作。拥抱等接触还要[配对允许](../../scripts/expression/room/server/paired.mjs#L15)，愿意交谈不代表允许触碰。 |
| 暂时忙 | 暂停主动说话与动作，不自动关闭共享。正在打字、等待私聊答复或处理邀请时也算忙。恢复空闲后按当前选择重新开放，不补演被打断的回应。 |

**发私聊前，看输入框旁的[本次提示](../../scripts/expression/room/client/visit.mjs#L10)。** 「发送时附房间现场」指这一次对话，不代表她能一直看到你。手动关闭「共享现场」后，[只发文字](../../scripts/expression/room/client/boot.mjs#L484)，不附活动、动作选项或镜头，也不靠这条消息报到。「允许主动搭话」和「允许主动动作」管的是她自己发起的回应。

**[房间服务](boot.md#打开与关闭房间)核对配对的住客和来访的原页。** 外观、称呼和页面编号不能用来认人，也不能把来访者认作某个群友。打开另一页只看实况，不会接走这一页的回应。

页面在本机判断[距离、遮挡和座位](../../scripts/expression/room/client/contact.mjs#L9)。来访报告不传坐标或镜头。[草稿只在本页用来判断是否忙](../../scripts/expression/room/client/boot.mjs#L90)，不把内容传出去。[允许分享](../../packages/ema/runtime/actor/encounter.mjs#L4)时，角色能知道你在身旁读书，不能据此读到你的书页。没开共享，来访报告仍可让她知道你愿意接话、允许哪些动作，不给她这份活动和位置说明。看向你也不等于取得[相机取景权](world.md#世界与适配器)。

## 现场与见证

**看见杯子空了，和看见你喝了茶，是两件事。** 要查清这一口，先看杯子，再看两个人当时在哪里。

1. **住处实际少了茶吗？** 杯里有茶、你获准使用茶具，就能喝，不必共享。拿起杯子不算喝过。页面按[动手时的物件版本](../../scripts/expression/room/client/together.mjs#L118)提出请求。住处核对后执行，只有[实际发生的变化](../../packages/ema/runtime/hd0/dwelling.mjs#L62)能作为见闻。页面动画、请求送达和怜说的「好喝吗」都不能扣掉这口茶。
2. **从动手到确认，还是同一段近旁共享吗？** 你动手时已经在她近旁，共享也一直开着，住处确认的变化才[交给她的感知](../../packages/ema/runtime/actor/encounter.mjs#L137)。先喝完再走近，或中途关掉共享又打开，都不能补算。
3. **这一口值得她现在停下来想吗？** 她正在读书，也许继续读到页末。若是她给你续的那一杯，[注意力](attention.md#常规观察与短判断)也可以提前安排一次判断。即使想过，她仍可以不说话。

同室共享不能把远处变成近旁。即使另获准共享天气，也只在近旁、正在共享且有空时，由房间服务从[已授权的现实环境](../../scripts/expression/room/server/paired.mjs#L99)补入天气类别。如果查询期间怜离开原位，要等原页重新报告现场。[迟到的天气](../../packages/ema/runtime/actor/encounter.mjs#L160)不能让原来的位置和动作许可重新生效。

## 交谈与原位动作

**同样是换座，几件事的结果不同。** 假设你一直在怜的近旁，她没有离开原位。

| 换座前 | 换座后 |
| --- | --- |
| 你刚喝了一口茶 | 共享未断，即使此时才收到住处的确认，这一口仍可算她见过。开始打字也不抹去这条见闻。 |
| 她想对你说句话 | 你一直愿意听，换座不妨碍她开口。若开始打字，就收回这次接话许可。 |
| 她准备抱你 | 原位的许可已结束，即使坐回去，也得让她重新选择。只收回某个动作，不连带取消其他仍可做的事。 |

**你可以不再分享，仍然愿意听她说。** 关掉共享，尚未[交给怜](attention.md#提交与消费)的喝茶见闻就会撤回，重新打开也不补算。她要是已经看见了，可能正想问你：「要添点茶吗？」只要你在原页一直愿意接话，[开启或关闭共享](../../scripts/expression/room/tests/continuity.test.mjs#L55)都不妨碍她说出这句话。若中途暂停接话，即使马上恢复，她也不能沿用刚才的许可。

假如是怜[从靠窗的座位挪到沙发内侧](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L263)，只要你一直愿意听，她也可以接着说。但如果页面还把你们俩都标在沙发内侧，就[不能当作相邻座位](../../packages/ema/runtime/actor/encounter.mjs#L73)，更不能沿用换座前的拥抱许可。

页面在现场变化时[重新列出当下的许可](../../scripts/expression/room/client/encounter.mjs#L5)。你又喝了一口茶，杯里水少了，[你们的位置](../../scripts/expression/room/client/contact.mjs#L46)却没变。续茶要按新的水量核对，原本获准的点头仍然可选。怜只能从[自己当时看到的选择](../../packages/ema/runtime/actor/encounter.mjs#L21)里挑。送回原页前，[再核对她选的那一项](../../packages/ema/runtime/actor/encounter.mjs#L47)。拥抱没做成，不会改演成看你一眼。

**点头不用腾出手。** 只要你还允许，怜[手里拿着书](../../packages/ema/src/worlds/hd0-actions.ts#L51)或[正在用手机](../../packages/ema/runtime/tests/presence-contact.check.mjs#L94)时，也可以看你一眼、向你点头，但不能直接挥手或抱你。你在附带现场的私聊里说「抱抱」，她若[只选了点头](../../scripts/expression/room/tests/room-reading-visit.test.mjs#L39)，书还可以摊着。她若选了获准的拥抱，就要[先合上书、放稳，再靠近](../../scripts/expression/room/tests/room-reading-visit.test.mjs#L64)。这是临时放下，不是还书。

**不想继续时，不必等她回答。** 例如在工坊房间里明确发送「放开我」，[原页先停下](../../scripts/expression/room/client/boot.mjs#L618)。以后在附带现场的私聊里说「可以靠近了」，只[解除对主动亲近的暂停](../../scripts/expression/room/scene/affection.mjs#L164)，不是让她补做刚才的动作。

**叫她一声，只邀请她答这一声。** 收起输入框后按 [`E`](../../scripts/expression/room/client/room-controls.mjs#L344)，或点带住客名字的呼唤按钮。[呼唤](../../scripts/expression/room/client/contact.mjs#L165)不要求先共享或打开「允许主动搭话」，也不替你解除忙碌。她可以[答一句，也可以沉默](../../packages/ema/runtime/tests/presence-contact.check.mjs#L132)。又叫了一次，只认最新那声。这一声[不会带回你已收回的现场](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L300)，也不代你报到。她若想继续搭话或做动作，仍要另有许可。要说一整句话，用输入框明确发送[私聊](actor.md#提交与回执)，不必先叫她。

**在旁边坐下，和加入你的阅读不同。** 怜发出[邀请](../../scripts/expression/room/scene/invitation.mjs#L5)，你没有回答，就不能当作同意。你答应了，也只答应这一次。[翻到下一页](../../scripts/expression/room/scene/invitation.mjs#L31)不影响邀请；换了书或离开座位，就不能沿用刚才的邀请。两个人真的坐到一起，摊开同一册，才算[一起读书](../../scripts/expression/room/scene/companionship.mjs#L289)。[到座的回执](world.md#行动与回执)不能证明怜读完了这一页，也不会替她挪动书签。

## 回应与呈现

**「她想做」「她做到了」「你这页显示了」要分开核对。** 她想一边点头一边说「好」，可能只有点头画出来。她说「添好了」，杯里也要等住处真的续完才有茶。

| 要确认的事 | 谁能确认 |
| --- | --- |
| 用杯子、挪书、到座 | [住处](world.md#行动与回执)核对物件或座位，按原操作编号交回结果。正在做的事另等完成；页面断线不撤销已经生效的操作。 |
| 她当面说了什么 | 原页按仍有效的接话许可，或这一声呼唤的编号，接收台词。[完整显示](../../scripts/expression/room/client/duplex.mjs#L120)才算呈现，不证明人已读到或听见。 |
| 她有没有看过来、点头或拥抱 | 原页[实际画出姿态或完成动作并绘制](../../scripts/expression/room/client/contact.mjs#L74)后单独回报。只有动作计时结束、没有实际画面，不算呈现。 |

在[现场连接](boot.md#打开与关闭房间)里，[`PageFrame`](../../packages/ema/src/worlds/encounter.ts) 中的 `view` 是完整的当下，`use` 和 `seat` 是交给住处的请求。回到原页的 [`ResidentFrame`](../../packages/ema/src/worlds/encounter.ts) 中，`used` 是操作结果，`offer` 只是她选好的话或动作。

页面[呈现前复核](../../scripts/expression/room/client/encounter.mjs#L172)，再按原编号回 `result`，用 `shown` 表明是否完成。角色端对[同一编号只认一次](../../packages/ema/runtime/actor/encounter.mjs#L168)。[台词显示了，动作却没画出来](../../packages/ema/runtime/tests/presence-contact.check.mjs#L198)，只能确认台词已经显示。没拿到回执，不能说成功，也不能据此重做。

## 时效与断线

**许可只在原来的条件仍成立时有效。** 你走远、怜离开原位或共享结束，尚未交给她的物件变化就不再带入下一轮。持续坐在身旁，时间过去本身不会替你撤回或重新答应任何事。

- **换页。** 另一页真正[接手互动](boot.md#打开与关闭房间)时，原页退到只看。另一页收不到发给原页的话，原页也不能拿旧的许可继续互动。
- **失联。** 页面失焦、切到后台或连接中断，[原页的许可和未完成的呈现](../../scripts/expression/room/client/encounter.mjs#L40)随之失效。回到前台或点「重新连接」先恢复只看，等你有新的来访动作。失联不是告别，[回来也不重复招呼](../../packages/ema/runtime/tests/presence-contact.check.mjs#L15)，不补发呼唤或重演动作。
- **离开。** 点「离开」结束来访，仍能看房间。想回来，点「开始来访」。只有[配对允许同室共享、当下也在共享](../../scripts/expression/room/server/paired.mjs#L114)，才把明确离开作为[离开时间的依据](../../packages/ema/runtime/actor/service.mjs#L506)。重新来访或主动呼唤会清除这条记录。[主动联系 QQ 群](world.md#qq-来信与主动联系)还要另查频道、设备和时机。

## 交给注意力的事实

你先倒满一杯茶，再喝两口。[感知](../../packages/ema/src/cognition/world-attention.ts#L135)可以把三次变化合成一行：起先是空的，一度有 150 毫升，现在剩 50 毫升。窗帘拉开又合上，两次变化在同一批里会抵消。杯子添满又喝空，虽然回到了原来的水量，[中间喝过茶仍然可见](../../packages/ema/runtime/tests/presence-ambient.check.mjs#L153)。

**同一只杯子，不一定是同一份茶。** 如果先喝空一杯满茶，又新泡一杯，感知会[分成两行](../../packages/ema/tests/world-attention.spec.ts#L70)：原来的 150 毫升喝到了 0，新的一份从 0 添到了 150 毫升。喝过的那杯不会消失，新茶也不能算作怜先前递给你的那一份。

同一段共享里[最多暂存 16 行](../../packages/ema/src/cognition/world-attention.ts#L26)，每行最多汇总最近 15 次。同一批里仍有意义的变化一起交给她。即使[六份茶记成六行](../../scripts/expression/room/tests/ambient.test.mjs#L44)，实况也只列一次茶具，六行合在一轮判断里。等到[接单](attention.md#提交与消费)才划去已提交的部分。轨迹可以记下[哪件物品变了几次](../../packages/ema/runtime/actor/journal.mjs#L50)，不附水量明细，更不把你的操作写成她自己的行动。

## 现场与主动阅读

**怜读的是自己手里的书。** 住处按[实际进度](attention.md#调度与恢复)提供当前书页和读到的位置。她看见你在读书，不能翻开你的那一本。你来了或叫她一声，也[不会替她翻页或合书](../../packages/ema/runtime/tests/presence-contact.check.mjs#L44)。她可以接着读，也可以自己选择[当前能做的事](world.md#行动与回执)。

[公共书架](world.md#公共书架)又是另一回事。她获准查资料时，得主动查目录，选中条目再翻开摘录。看见标题不算读过，读过也不代表分享过。[私有书页、读书笔记和呼唤原话](../../packages/ema/runtime/tests/presence-contact.check.mjs#L231)也不能直接照抄成当面台词。

[发给她的来信](world.md#事件与来信)直接进前台。获准旁听的[群聊片段](../../packages/ema/src/input-xml.ts#L94)只作背景。只有[通知](../../packages/use-ema/src/services/inbox-receipts.ts#L78)时，她知道的是条数，不会因此取得正文或回复权。
