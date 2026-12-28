# World：观察、行动与回执

**World 维护一部分随时间变化的事实，决定角色能观察什么、能做什么，并确认行动的结果。** 居住世界自行推进阅读和动作，外部频道由各自的平台更新。角色依据这些事实决定如何回应。

## 事件与来信

**发布一条消息、观察到它、把它交给角色，是三件不同的事。** 共享频道里已经出现的消息，角色未必看过；即使看过，也未必是写给她的。

交谈是有明确来处和对象的事件。[`EmaInput`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/interfaces.ts#L77) 记录世界、频道、事件编号、发送者和内容。记录的时间可能是接收时间或[回合开始时间](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/world-dispatch.ts#L50)，未必是说话的时刻。宿主核对接收角色，把来信排进她的[前台会话](actor.md)。[队列保留记录期间](storage.md#世界与适配器)，同一世界的同号来信只接收一次，[不同世界的同号消息](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/tests/input-batcher.spec.ts#L10)也不会互相覆盖。

例如，「把阅读灯调暗些」是来信，不必等到下一次观察。灯光变暗是另一件事。角色能看见这次变化，[感知](perception.md)才有依据记录它，再由[注意力](attention.md)决定何时处理。

**群聊按发言者署名。** 群友没有可用昵称时，[`worldSpeaker`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/channel.ts#L20) 根据世界、频道和发送者编号生成「访客·短码」，不代填主人的名字。连编号也没有时只称「对方」。署名不会绑定不同世界的账号，也不会转移权限。

## 行动与回执

**来信的出处和行动的去处可以不同。** 角色居住的家叫 HD0，Room 是来访者观察和操作它的客户端。每个打开的存档只有一份[现场](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/scene.mjs#L1)。[网页私聊](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/text-world.ts#L1)绑定这处现场后，角色可以应私聊中的请求，调暗来访者在 Room 里看见的那盏灯。

1. **选择。** 阅读灯开在最亮的一档。现场给出[调暗和关灯](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/worlds/resident.ts#L108)两种操作。她调用 [`mcp__ema__act`](http.md#现场行动与回忆)，把本轮「调暗」对应的引用传给 `choice`。
2. **执行。** 角色选择调暗后，居住世界[核对现场版本和可用操作](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-state.ts#L193)，条件仍满足才开始调灯。若来访者已在 Room 里把灯调暗，原来的操作就过期了。
3. **确认。** 调灯开始时，灯仍在最亮的一档。[动作完成](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/worlds/resident.ts#L283)后，灯光才变为微亮。即使这轮对话已经结束、Room 已关闭，运行中的[居住世界](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/world.mjs#L65)仍会推进动作，送回结果。

她若想告诉你「灯调暗了」，还要用 [`mcp__ema__post`](http.md#角色的对外发言) 发言。`to` 指向本轮可达的对象，`messages` 放她决定说出的正文。工坊和 Room 私聊将多段正文合为一句台词，提交后才交给客户端。是否朗读、怎样播放由客户端决定。

**在 Room 里，动作不必等台词。** 例如，她可以[先歪头，稍后说「可以了」](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/tests/room-handshake.test.mjs#L187)。本轮提供的点头、回应邀请、取消目标等动作，一经选定就不能换成另一个。在共享现场的[前台房间](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-room/workbenches/room/ui/bridge.mjs#L62)或支持[分步交付](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/server/studio.mjs#L285)的配对房间里，动作和台词经同一请求先后送到页面。现场和许可仍有效才执行。不支持分步交付时，两者仍在最后一起返回。见[动作与台词的时序对照](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/docs/CONTINUOUS-MEMORY.md#L252)。

**视线和注意方向可以改选。** 她可以选[看一眼、留心听或继续手头的事](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/room-turn.ts#L63)。当时的选择可以随动作送出，之后若改选，收尾时只补最后的变化。单独的视线选择等到收尾，不另发动作。配对房间断线后用原编号[查回 Room 答复](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/server/studio.mjs#L368)，不会重播动作或语音。

一次观察可以接连做几件事。例如，[走到书桌旁](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-clock.spec.ts#L230)以后，回执列出桌边能做的事。她接着泡茶，选用的是[新位置的行动](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-observation.spec.ts#L346)，上一步的引用已经失效。泡茶需要时间。她若查看进展，得到的是[这次行动的最新回执](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/tests/lifecycle.check.mjs#L182)，不会重新泡一壶。

## 世界与适配器

[适配器](boot.md#挂载与运行状态)把各处的观察和操作接入 EMA。能读取、发布或订阅内容，不等于宿主会把内容作为来信交给角色。

**Web 交谈可以面向指定角色，也可以面向共享频道。** 工坊是 Penguin 中管理 EMA 角色的工作台。给老师 [Ema](boot.md#工坊里的对话) 的消息留在管理会话里。选中角色后，宿主把私聊[交给指定角色](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/studio-chat.ts#L1)，来源记为 `webui:chat`，与当面交谈的 `hd0:room` 分开。可选的 [Web 聊天室](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-web/src/world.ts#L1)供多位参与者在共享频道发帖和订阅。[默认宿主](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-main.ts#L1)不把帖子自动交给角色，也不把私聊抄送到共享频道。

有些接入只提供观察，例如居住世界经[授权](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-access.ts#L1)读取[当地天气](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-real-world/src/index.ts#L1)。另一些提供可选行动。角色可以[翻开获准的书架摘录](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/media-choices.ts#L67)。获准[取景](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/conversation-sight.ts#L87)时，「看向前方」和「放大看某处」各是一次完整的选择。她一轮只能看一次，能否看清要看实际返回的画面描述。

来信里出现 B 站标准 BV 视频链接时，宿主会针对原链接提供[查看介绍和评论、观看关键帧、收听音频片段](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/media-choices.ts#L39)等选择，不替角色观看。短链和指向第二分 P 及以后的链接不在此列。若实际只取到文字介绍，就不能说她看过画面或听过声音。

## QQ 来信与主动联系

[QQ 适配器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/world.ts#L1)接收群消息和私聊。[观察桥](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/observer-bridge.ts#L493)也能在有效回复窗口内转交符合条件的群聊跟进消息。[宿主](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L347)核对接收角色后按来源和频道排队。没有可用窗口时，[共享授权](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/inbox-receipts.ts#L126)可以让角色知道联系人发了几条消息。计数不含正文，不算来信，也不开启回复窗口。

**角色在交谈中能参考自己的近况。** [收到 QQ 来信时](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L99)，托管角色若[在线且绑定有效](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-context.ts#L178)，可以参考自己的[当前活动摘要](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-turn.ts#L86)，例如正在读的书和页码。摘要超过两分钟，或托管角色已离线，就不能当作当前状态。是否在回复里提到这本书，由她决定。

**回复原频道。** 访客还在房间里时，角色可以回复群里的提问，却不一定能主动发起闲聊。`to` 是本轮回复对象的临时引用，不是群号。已绑定共享访问时，World [优先沿用手边仍获准的设备](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/inbox-receipts.ts#L281)，否则按现场顺序取第一台可用设备。清醒时没有设备可用，就[不提供该回复对象](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/world-dispatch.ts#L354)。睡眠中只考虑符合条件的床边手机。

**当面说话与主动联系。** [常规观察](attention.md#观察范围与联系权限)时，若来访者和已授权的 QQ 群都可联系，两者有[不同的发言目标](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/tests/actor-mcp-session.spec.ts#L147)。她可以当面说「等我一下」，再用手机在 QQ 群里说话。若还可以到书桌前用电脑，走过去会改变她所在的位置，因此 [World 将这两种行动分别列出](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/qq-delivery.mjs#L124)。每种方式已经[绑定到对应的 `to`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L271)，选定后由 World 操作设备。主动联系的正文先成为草稿，投递前还要核验下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L179)绑定角色实例，[接收方](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/qq-delivery.mjs#L25)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含），且[确认访客离开](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/contact.mjs#L312)满 5 分钟、未满 24 小时。掉线不算离开。`anytime: true` 只免去[这两项要求](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/qq-delivery.mjs#L110) |
| 忙碌与间隔 | 访客忙碌时仍不能联系。上次设备投递已发送或结果不明，须间隔至少 24 小时 |
| 发送 | 仅可用当下空闲的[手机或电脑](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/hd0/device.mjs#L44)，交出前[复核授权、设备凭据、网关和时机](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/qq-delivery.mjs#L74)。从开始使用到交出消息须少于 30 秒。仍受[待答来信](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L412)、[静默时段、冷却与日限额](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/activities/scheduler.ts#L459)约束 |

[QQ 发送接口](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema-world-qqbot/src/outbound.ts#L178)优先使用有效的 60 分钟回复窗口，窗口外才要求显式主动发送及相应的额度和权限。

**发出请求、平台确认和对方回应是三件事。** 宿主通过 [`postWorldMessages`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-post.ts#L96) 请求发送。只有原频道返回有效消息编号，才把这一条记作已发出。回执丢失时[结果不明](actor.md#中断与恢复)。即使 QQ 已确认，也不表示对方已读或答应了邀请。

[`sendWorldMessages`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/world-post.ts#L14) 逐条核对回执。连发中途若发现同频道有新来信，余下的消息就停发。`ok` 只表示至少发出一条，全部发出还要看 `sentCount` 是否等于 `totalCount`。

**发出邀请和记下约定是两件事。** 她用 `post` 在群里问：「今晚一起读书吗？」若本轮提供[记录邀请的行动](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/shared-moments.ts#L146)，「今晚共读」和「明晚共读」各有自己的 `choice`。记录邀请须有[原频道的发言确认](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/shared-turn.ts#L48)。后来对方回信，她再根据来信选择记下「明确答应」「改天再说」或「回应未明」等结果。[这份记录](storage.md#世界与适配器)供她回想，不会到点自动发消息。

设备投递时，[`queued` 只表示已收到草稿](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L262)。打开设备、写完回答都不算发出。只有取得[频道匹配、消息编号有效的成功回执](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/qq-delivery.mjs#L48)才算发出（`sent`），不代表已读。明确取消（`cancelled`）或交出后结果不明（`uncertain`），均不自动补发。

角色[打开或使用设备](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/worlds/hd0-actions.ts#L33)时，现场暂时收起调灯等选项。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/client/together.mjs#L92)。来访者能否自己调灯，取决于[访客权限和物件状态](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/scene/visit-actions.mjs#L61)。
