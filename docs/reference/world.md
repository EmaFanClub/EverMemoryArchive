# World：观察、行动与回执

**World 维护一部分随时间变化的事实，决定角色能观察什么、能做什么，并确认行动的结果。** 居住世界自行推进阅读和动作，外部频道由各自的平台更新。角色依据这些事实决定如何回应。

## 事件与来信

**发布一条消息、观察到它、把它交给角色，是三件不同的事。** 共享频道里已经出现的消息，角色未必看过；即使看过，也未必是写给她的。

交谈是有明确来处和对象的事件。[`EmaInput`](../../packages/ema/src/interfaces.ts) 记录世界、频道、事件编号、发送者和内容。记录的时间可能是接收时间或[回合开始时间](../../packages/use-ema/src/services/world-dispatch.ts#L50)，未必是说话的时刻。宿主核对接收角色，把来信排进她的[前台会话](actor.md)。[队列保留记录期间](storage.md#世界与适配器)，同一世界的同号来信只接收一次，[不同世界的同号消息](../../packages/ema/tests/input-batcher.spec.ts#L10)也不会互相覆盖。

例如，「把阅读灯调暗些」是来信，不必等到下一次观察。灯光变暗是另一件事。角色能看见这次变化，[感知](perception.md)才有依据记录它，再由[注意力](attention.md)决定何时处理。

**群聊按发言者署名。** 群友没有可用昵称时，[`worldSpeaker`](../../packages/ema/src/channel.ts) 根据世界、频道和发送者编号生成「访客·短码」，不代填主人的名字。连编号也没有时只称「对方」。署名不会绑定不同世界的账号，也不会转移权限。

## 行动与回执

**角色决定做什么，执行动作的世界确认发生了什么。** 一个[前台回合](actor.md#提交与回执)可以包含多次行动。走到桌旁，位置当场就变了；伸手调灯，先开始，稍后完成或中止。每一步由 World 给出[实际结果](../../packages/ema/src/worlds/hd0-actions.ts#L65)，回合的成败和耗时都不能代替它。

例如，你在[网页私聊](../../packages/use-ema/src/services/text-world.ts)里请她把阅读灯调暗。灯属于她住的家（HD0），Room 是来访者观察和操作这个家的客户端。私聊绑定到这份存档后，她调的就是你在 [Room 现场](../../packages/ema/runtime/hd0/scene.mjs)看见的那盏灯。

1. **选择。** 阅读灯开在最亮的一档。现场给出[调暗和关灯](../../packages/ema/src/worlds/resident.ts#L96)两种操作。她调用 [`mcp__ema__act`](#http:现场行动与回忆)，把本轮「调暗」对应的引用传给 `choice`。
2. **执行。** 角色选择调暗后，居住世界[核对现场版本和可用操作](../../packages/ema/src/world-state.ts#L195)，再按[这次核对得到的选项](../../packages/ema/runtime/hd0/home.mjs#L67)执行。若来访者已在 Room 里把灯调暗，原来的操作就过期了。
3. **确认。** 调灯开始时，灯仍在最亮的一档。[动作完成](../../packages/ema/src/worlds/resident.ts#L271)后，灯光才变为微亮。即使这轮对话已经结束、Room 已关闭，运行中的[居住世界](../../packages/ema/runtime/hd0/world.mjs#L70)仍会推进动作，送回结果。

Room 展示现场快照，宿主通常每 [25 秒](../../packages/ema/runtime/tests/lifecycle.check.mjs#L119)续一帧，连续 32 秒没有更新就过期。续帧不需要她重新思考。

她若想告诉你「灯调暗了」，还要用 [`mcp__ema__post`](#http:角色的对外发言) 发言。`to` 指向本轮可达的对象，`messages` 放她决定说出的正文。工坊和 Room 私聊将多段正文合为一句台词，提交后才交给客户端。是否朗读、怎样播放由客户端决定。

**在 Room 里，动作不必等台词。** 例如，她可以[先歪头，稍后说「可以了」](../../scripts/expression/room/tests/room-handshake.test.mjs#L187)。本轮提供的点头、回应邀请、取消目标等动作，一经选定就不能换成另一个。在共享现场的[前台房间](../../packages/ema-world-room/workbenches/room/ui/bridge.mjs#L62)或支持[分步交付](../../scripts/expression/room/server/studio.mjs#L285)的配对房间里，动作和台词经同一请求先后送到页面。现场和许可仍有效才执行。不支持分步交付时，两者仍在最后一起返回。见[动作与台词的时序对照](../CONTINUOUS-MEMORY.md#L252)。

一起读书时，Room 见证两人已经开始共读，居住世界另行确认[落座的位置](../../scripts/expression/room/tests/room-watch.test.mjs#L121)。前者可以先发生。即使模型正在等待重试，只要是同一位访客、同一份有效邀请，现场仍允许入座，就能落座，不用再请她答应一次。

**视线和注意方向可以改选。** 她可以选[看一眼、留心听或继续手头的事](../../packages/use-ema/src/services/room-turn.ts#L63)。当时的选择可以随动作送出，之后若改选，收尾时只补最后的变化。单独的视线选择等到收尾，不另发动作。配对房间断线后用原编号[查回 Room 答复](../../scripts/expression/room/server/studio.mjs#L368)，不会重播动作或语音。

[访客在她开口前调了灯](../../packages/ema/runtime/tests/presence-contact.check.mjs#L397)，当时选好的纯台词仍可以交给同一位在场访客。发言要核对听者和当下是否适合说话；要动手续茶，还得确认杯子和这份操作菜单仍然有效。

**行动选项随现场更新。** [网页私聊](../../packages/use-ema/src/services/text-world.ts#L85)每个任务接受一次现场选择。常规观察可以在同一轮接着行动：[走到书桌旁](../../packages/use-ema/tests/actor-clock.spec.ts#L232)以后，她用[新位置的选项](../../packages/use-ema/tests/actor-observation.spec.ts#L358)泡茶。她若[查看进展](../../packages/ema/runtime/tests/lifecycle.check.mjs#L283)，拿到的是同一个动作的最新回执。访客随后改变了现场，旧选项可能已失效，她仍能[知道上一步的结果](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L244)。

**翻开书页和读到页末是两个时刻。** [翻页生效](../../packages/ema/runtime/hd0/activity.mjs#L126)时，书已经打开在新的一页，角色还在读。World 在[视线移至页末](../../packages/ema/runtime/hd0/activity.mjs#L185)时报告阅读进度。她先调灯再读书，[调灯和阅读各自只完成一次](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L279)。

[Room 的轨迹](../../scripts/expression/room/tests/trajectory.test.mjs#L117)把**动作、回合和台词**分开显示。比如，她走到书桌旁，接着没能打开在线书架，最后回答超时。这是[同一轮里的两条动作回执](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L111)：她已在桌旁，查书失败。超时是回合的结局。[记忆](memory.md#当前覆盖)保留发生过的事，[注意力](attention.md#调度与恢复)负责下一次观察。

## 世界与适配器

[适配器](boot.md#挂载与运行状态)把各处的观察和操作接入 EMA。能读取、发布或订阅内容，不等于宿主会把内容作为来信交给角色。

**Web 交谈可以面向指定角色，也可以面向共享频道。** 工坊是 Penguin 中管理 EMA 角色的工作台。给老师 [Ema](boot.md#工坊里的对话) 的消息留在管理会话里。选中角色后，宿主把私聊[交给指定角色](../../packages/use-ema/src/studio-chat.ts)，来源记为 `webui:chat`，与当面交谈的 `hd0:room` 分开。可选的 [Web 聊天室](../../packages/ema-world-web/src/world.ts)供多位参与者在共享频道发帖和订阅。[默认宿主](../../packages/use-ema/src/world-main.ts)不把帖子自动交给角色，也不把私聊抄送到共享频道。

有些接入只提供观察，例如居住世界经[授权](../../packages/ema/src/world-access.ts)读取[当地天气](../../packages/ema-real-world/src/index.ts)。另一些提供可选行动。角色可以[翻开获准的书架摘录](../../packages/use-ema/src/services/media-choices.ts#L67)。获准[取景](../../packages/ema/src/cognition/conversation-sight.ts#L87)时，「看向前方」和「放大看某处」各是一次完整的选择。她一轮只能看一次，能否看清要看实际返回的画面描述。

来信里出现 B 站标准 BV 视频链接时，宿主会针对原链接提供[查看介绍和评论、观看关键帧、收听音频片段](../../packages/use-ema/src/services/media-choices.ts#L39)等选择，不替角色观看。短链和指向第二分 P 及以后的链接不在此列。[没有标题也可以读到简介或评论](../../packages/use-ema/tests/media-inspection.spec.ts#L31)。只取到文字时，回执只说明读到了什么，不能说她看过画面或听过声音。

## QQ 来信与主动联系

[QQ 适配器](../../packages/ema-world-qqbot/src/world.ts)接收群消息和私聊。[观察桥](../../packages/ema-world-qqbot/src/observer-bridge.ts#L493)也能在有效回复窗口内转交符合条件的群聊跟进消息。[宿主](../../packages/use-ema/src/services/companion-runtime.ts#L347)核对接收角色后按来源和频道排队。没有可用窗口时，[共享授权](../../packages/use-ema/src/services/inbox-receipts.ts#L126)可以让角色知道联系人发了几条消息。计数不含正文，不算来信，也不开启回复窗口。

**角色在交谈中能参考自己的近况。** [收到 QQ 来信时](../../packages/use-ema/src/services/actor-runner.ts#L102)，托管角色若[在线且绑定有效](../../packages/use-ema/src/services/actor-context.ts#L178)，可以参考自己的[当前活动摘要](../../packages/ema/src/cognition/actor-turn.ts#L86)，例如正在读的书和页码。摘要超过两分钟，或托管角色已离线，就不能当作当前状态。是否在回复里提到这本书，由她决定。

**回复原频道。** 访客还在房间里时，角色可以回复群里的提问，却不一定能主动发起闲聊。`to` 是本轮回复对象的临时引用，不是群号。已绑定共享访问时，World [优先沿用手边仍获准的设备](../../packages/use-ema/src/services/inbox-receipts.ts#L281)，否则按现场顺序取第一台可用设备。清醒时没有设备可用，就[不提供该回复对象](../../packages/use-ema/src/services/world-dispatch.ts#L358)。睡眠中只考虑符合条件的床边手机。

**当面说话与主动联系。** [常规观察](attention.md#观察范围与联系权限)时，若来访者和已授权的 QQ 群都可联系，两者有[不同的发言目标](../../packages/use-ema/tests/actor-mcp-session.spec.ts#L147)。她可以当面说「等我一下」，再用手机在 QQ 群里说话。若还可以到书桌前用电脑，走过去会改变她所在的位置，因此 [World 将这两种行动分别列出](../../packages/use-ema/src/services/qq-delivery.mjs#L124)。每种方式已经[绑定到对应的 `to`](../../packages/ema/runtime/actor/service.mjs#L303)，选定后由 World 操作设备。主动联系时，她写下一条非空草稿。只说[「嗯」](../../packages/ema/runtime/tests/delivery.check.mjs#L11)也可以；投递前仍检查[隐私内容](../../packages/use-ema/src/services/qq-delivery.mjs#L9)和下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](../../packages/use-ema/src/services/actor-host.ts#L213)绑定角色实例，[接收方](../../packages/use-ema/src/services/qq-delivery.mjs#L26)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含），且[确认访客离开](../../packages/ema/runtime/actor/contact.mjs#L317)满 5 分钟、未满 24 小时。掉线不算离开。`anytime: true` 只免去[这两项要求](../../packages/use-ema/src/services/qq-delivery.mjs#L110) |
| 忙碌与间隔 | 访客忙碌时仍不能联系。上次设备投递已发送或结果不明，须间隔至少 24 小时 |
| 发送 | 仅可用当下空闲的[手机或电脑](../../packages/ema/runtime/hd0/device.mjs#L44)，交出前[复核授权、设备凭据、网关和时机](../../packages/use-ema/src/services/qq-delivery.mjs#L82)。从开始使用到交出消息须少于 30 秒。仍受[待答来信](../../packages/use-ema/src/services/companion-runtime.ts#L412)、[静默时段、冷却与日限额](../../packages/ema/src/activities/scheduler.ts#L459)约束 |

[QQ 发送接口](../../packages/ema-world-qqbot/src/outbound.ts#L178)优先使用有效的 60 分钟回复窗口，窗口外才要求显式主动发送及相应的额度和权限。

**发出请求、平台确认和对方回应是三件事。** 宿主通过 [`postWorldMessages`](../../packages/ema/src/world-post.ts) 请求发送，按原频道返回的有效消息编号确认每条发言。交谈中，对方的[回复间隔](../../packages/ema/src/activities/flow-state.ts#L96)从[第一条确认](../../packages/use-ema/src/services/world-dispatch.ts#L99)开始算。她这次没有说话，就不更新发言时间。平台确认也不表示对方已读或答应了邀请。

[`sendWorldMessages`](../../packages/ema/src/world-post.ts) 逐条核对回执。连发中途若发现同频道有新来信，余下的消息就停发。`ok` 只表示至少发出一条，全部发出还要看 `sentCount` 是否等于 `totalCount`。

**发出邀请和记下约定是两件事。** 她用 `post` 在群里问：「今晚一起读书吗？」若本轮提供[记录邀请的行动](../../packages/ema/src/cognition/shared-moments.ts#L146)，「今晚共读」和「明晚共读」各有自己的 `choice`。记录邀请须有[原频道的发言确认](../../packages/use-ema/src/services/shared-turn.ts#L48)。后来对方回信，她再根据来信选择记下「明确答应」「改天再说」或「回应未明」等结果。[这份记录](storage.md#世界与适配器)供她回想，不会到点自动发消息。

设备接到草稿时返回 [`queued`](../../packages/ema/runtime/actor/service.mjs#L290)。[本地日限额已满](../../packages/ema-world-qqbot/src/outbound.ts#L198)时，请求没有交给 QQ，取消草稿（`cancelled`），不占这次联系间隔。交出后拿到[原频道的有效消息编号](../../packages/use-ema/src/services/qq-delivery.mjs#L57)才算发出（`sent`）；交出后失去回执则是结果不明（`uncertain`），按一次尝试计。取消和结果不明都不会自动补发。

角色[打开或使用设备](../../packages/ema/src/worlds/hd0-actions.ts#L34)时，现场暂时收起调灯等选项。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](../../scripts/expression/room/client/together.mjs#L92)。来访者能否自己调灯，取决于[访客权限和物件状态](../../scripts/expression/room/scene/visit-actions.mjs#L61)。
