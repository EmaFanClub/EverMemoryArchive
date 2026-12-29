# World：观察、行动与回执

**World 维护一部分随时间变化的事实，决定角色能观察什么、能做什么，并确认行动的结果。** 居住世界自行推进阅读和动作，外部频道由各自的平台更新。角色依据这些事实决定如何回应。

## 事件与来信

**发在共享频道里的消息，不一定是给角色的来信。** 消息可以已经发布、甚至被她看见，却没有交给她处理。

[`EmaInput`](../../packages/ema/src/interfaces.ts) 标明世界、频道、事件编号、发信人、时间和内容。工坊与 Room 私聊[直接排进角色的前台](../../packages/use-ema/src/studio-chat.ts#L108)。QQ 等外部来信先由[宿主](../../packages/use-ema/src/services/companion-runtime.ts#L255)核对收件角色，再进入[收件箱](storage.md#世界与适配器)。同一世界、同一频道里写给同一角色的消息可以合成一批。[取件时](../../packages/use-ema/src/services/companion-runtime.ts#L214)再核实收件角色，原绑定失效不把来信转给别人。

「把阅读灯调暗些」是明确的来信，不必等到下一次观察。灯光变暗则是她可能[看见的变化](perception.md)，由[注意力](attention.md)安排何时处理。

**群聊按发言者署名。** 缺昵称时，[`worldSpeaker`](../../packages/ema/src/channel.ts) 用世界、频道和发信人编号生成「访客·短码」；连编号也没有就称「对方」。署名不绑定跨世界账号，也不转移权限。

## 行动与回执

**角色选择行动，World 确认每一步的[实际结果](../../packages/ema/src/worlds/hd0-actions.ts#L65)。** 同一[前台回合](actor.md#提交与回执)里，走到桌旁会当场改变位置；调灯则先开始，稍后完成或中止。

你在[网页私聊](../../packages/use-ema/src/services/text-world.ts)里请她调暗阅读灯。灯属于她住的家（HD0），Room 是访客进入这个家的客户端。私聊绑定同一份存档时，她调的就是你在 [Room 现场](../../packages/ema/runtime/hd0/scene.mjs)看见的那盏灯。

1. **选择。** 灯开在最亮的一档，现场提供[调暗和关灯](../../packages/ema/src/worlds/resident.ts#L96)。她调用 [`mcp__ema__act`](#http:现场行动与回忆)，用 `choice` 指向本轮的「调暗」。工坊把回执 [`ActionReceipt`](../../packages/ema/src/world-actions.ts) 和[当时看到的名称](../../packages/use-ema/src/services/text-world.ts#L31)一起记录。
2. **执行。** HD0 的 [`WorldOwner.select`](../../packages/ema/src/world-state.ts) 复核版本和可用操作，按[当下的选项](../../packages/ema/runtime/hd0/home.mjs#L71)执行。若来访者已调过灯，旧选项就失效。
3. **确认。** [动作完成](../../packages/ema/src/worlds/resident.ts#L271)时灯才变暗。即使对话已经结束、Room 已关闭，运行中的[居住世界](../../packages/ema/runtime/hd0/world.mjs#L70)仍会推进动作并送回结果。

Room 展示的快照通常每 [25 秒](../../packages/ema/runtime/tests/lifecycle.check.mjs#L154) 更新一次，连续 [32 秒未更新](../../scripts/expression/room/server/resident.mjs#L162)就过期。更新画面无需唤醒角色。

要说「灯调暗了」，她还须调用 [`mcp__ema__post`](#http:角色的对外发言)，用 `to` 指定对象、用 `messages` 写下正文。工坊和 Room 私聊把多段正文合成一句台词，[提交](actor.md#提交与回执)后交给客户端，由客户端决定是否朗读。

**在 Room 里，她可以[先歪头，稍后说「可以了」](../../scripts/expression/room/tests/room-handshake.test.mjs#L187)。** 点头、回应邀请、取消目标等一经选定便不能改选。共享现场的[前台房间](../../packages/ema-world-room/workbenches/room/ui/bridge.mjs#L66)和支持[分步交付](../../scripts/expression/room/server/studio.mjs#L274)的配对房间，在同一次请求里先收到动作，核准现场与权限后执行；台词随后送达。旧端仍一起接收。见[动作与台词的时序对照](../CONTINUOUS-MEMORY.md#L252)。

两人开始共读时，Room 只认原页面的回执，按[来源和原编号](../../scripts/expression/room/server/outcomes.mjs#L25)核对动作，保留票据直到交接结束。内部摘要只标识这次动作，不进入台词。Room 接收回执不等于角色已经入档。仅在明确返回「忙」且票与回执仍有效时，[原样再交一次](../../scripts/expression/room/tests/room-review.test.mjs#L93)，不重做动作。

HD0 另行确认[落座的位置](../../scripts/expression/room/tests/room-watch.test.mjs#L154)。只要仍是同一位访客、原邀请有效且现场允许，她在等待模型重试时也能落座。

**视线可以改选。** [看一眼、留心听或继续手头的事](../../packages/use-ema/src/services/room-turn.ts#L65)可随动作送出，收尾时只补最后的变化。单独选择视线则等到收尾。断线后，配对房间按原编号[查回 Room 答复](../../scripts/expression/room/server/studio.mjs#L401)，不重播动作或语音。

[访客在她开口前调了灯](../../packages/ema/runtime/tests/presence-contact.check.mjs#L393)，只要同一位访客还在、当下适合说话，选好的台词仍能送达。若要动手续茶，还得核对杯子和操作选项。

**选项随现场更新。** [网页私聊](../../packages/use-ema/src/services/text-world.ts#L25)每个任务只接受一次现场选择。常规观察则可以接连行动：她[走到书桌旁](../../packages/use-ema/tests/actor-clock.spec.ts#L255)，再用[新位置的选项](../../packages/use-ema/tests/actor-observation.spec.ts#L395)泡茶。[查看进展](../../packages/ema/runtime/tests/lifecycle.check.mjs#L298)时读的是原动作的最新回执。访客改变现场后，旧选项可能失效，她仍能[知道上一步的结果](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L233)。

[翻页生效](../../packages/ema/runtime/hd0/activity.mjs#L125)后，角色还在读。[视线移至页末](../../packages/ema/runtime/hd0/activity.mjs#L169)时，World 才报告这一页已读完。她先调灯再读书，[调灯和阅读各自只完成一次](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L247)。

她走到桌旁，没能打开 HD0 的在线书架，随后回答超时。[Room 的轨迹](../../scripts/expression/room/tests/trajectory.test.mjs#L117)分别展示**动作、回合和台词**。[同一轮里的两条动作回执](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L126)是移动成功和查书失败，超时是回合的结局。台词另看客户端有没有显示。回执可成为[近期经历](memory.md#当前覆盖)，[下一次观察](attention.md#调度与恢复)另按活动进度安排。

## 世界与适配器

[适配器](boot.md#挂载与运行状态)提供观察和操作。宿主按当轮权限，把可执行的操作交给角色。工坊从[在线角色](../../packages/use-ema/src/services/text-world.ts#L20)取选项；Room 用[自己的动作表](../../scripts/expression/room/scene/capabilities.mjs#L20)核验。[向 World 注册一项操作](../../packages/ema/src/world-hub.ts#L105)，不会自动把它放进角色的菜单。

**私聊与共享频道分开。** 工坊里给老师 [Ema](boot.md#工坊里的对话)的消息留在管理会话；伙伴私聊的来源是 `webui:chat`，Room 交谈的来源是 `hd0:room`。[独立房间](../../packages/ema-world-room/tests/packages.test.mjs#L160)未共享或没有有效现场时只送文字，仍用原来的[Room 身份和回执](storage.md#私聊回执与重试)。

[Web 聊天室](../../packages/ema-world-web/src/world.ts)供多人发帖和订阅。内建 [Penguin Channel](../../packages/ema/src/worlds/penguin-channel-world.ts#L304) 可查询收到的消息。默认宿主不把这两处的帖子自动交给角色。

有些接入只提供观察，例如居住世界经[授权](../../packages/ema/src/world-access.ts)读取[当地天气](../../packages/ema-real-world/src/index.ts)。获准[取景](../../packages/ema/src/cognition/conversation-sight.ts#L76)时，「看向前方」和「放大看某处」各是一次完整的选择。每轮限一次，能看清什么取决于返回的画面描述。

来信含 B 站标准 BV 链接时，可选[查看介绍和评论、观看关键帧、收听音频片段](../../packages/use-ema/src/services/media-choices.ts#L40)；短链和第二分 P 以后的链接不在此列。[没有标题也可以读到简介或评论](../../packages/use-ema/tests/media-inspection.spec.ts#L31)。只取到文字，就只能确认她读过文字。

## 公共书架

**World 提供公开摘录，读哪一篇由角色决定。** 为伙伴配置[频道和浏览范围](../../packages/ema/src/config-parsers.ts#L446)，开启 `public_shelf` 并指定来源。她在[常规观察](../../packages/use-ema/src/services/actor-runner.ts#L359)时就能看书架，不需要先有人发消息，也不需要主动发信权。收到[同频道的普通来信](../../packages/use-ema/src/services/world-dispatch.ts#L266)时，`native` 对话也可用[同一套选项](../../packages/use-ema/src/services/media-choices.ts#L69)。

**刷新不打断她。** [World 先查缓存](../../packages/ema/src/activities/discovery.ts#L126)。在线角色查看时，后台可顺便[更新一个到期来源](../../packages/ema/src/activities/discovery.ts#L78)，同一来源至少间隔两小时。本轮不等网络，刷新结束也不唤醒角色。第一次可能没有标题，下一次才有。[暂停自主活动](../../packages/use-ema/src/services/reading.ts#L152)后，来信中只能查看仍有效的缓存。

**看到标题不等于翻开。** 例如，你推荐了某个来源的候鸟专题。World 排除没有摘录或她[明确略过](../../packages/use-ema/src/services/reading.ts#L30)的内容，在[最多两条标题](../../packages/use-ema/src/services/media-choices.ts#L111)中优先推荐[来源和话题都相符](../../packages/ema/src/activities/discovery.ts#L157)的《候鸟夜航》。另一条可以和她[上次翻过的文章](../../packages/use-ema/src/services/reading.ts#L45)出自同一作者或栏目。

她选中《候鸟夜航》，World 才通过[角色通道](../../packages/use-ema/src/routes/hub-sticker-surf-routes.ts#L323)复核[来源和原摘录](../../packages/use-ema/src/services/reading.ts#L125)。若内容已换，这次选择就失效。[成功翻开](../../packages/use-ema/src/services/reading.ts#L142)只表示提供了摘录，不代表她读完全文或分享给别人。近 48 小时翻过且仍可用的内容，能[重读](../../packages/use-ema/src/services/reading.ts#L127)至多三篇。

## QQ 来信与主动联系

[QQ 适配器](../../packages/ema-world-qqbot/src/world.ts)接收群消息和私聊。有效回复窗口内，[观察桥](../../packages/ema-world-qqbot/src/observer-bridge.ts#L493)也能转交符合条件的群聊跟进消息。[官方接口与观察桥能对应到同一群、同一联系人](../../packages/ema/src/channel.ts#L43)时，[共享授权](../../packages/use-ema/src/services/inbox-receipts.ts#L52)可提供消息条数，不交出正文，也不另开回复窗口。

[收到 QQ 来信时](../../packages/use-ema/src/services/actor-runner.ts#L111)，[在线且绑定有效](../../packages/use-ema/src/services/actor-context.ts#L154)的角色可从[本机端口](../../packages/ema/runtime/actor/managed.mjs#L82)取得最近两分钟内的[当前活动](../../packages/ema/src/cognition/actor-turn.ts#L79)，例如正在读的书和页码。她自己决定是否提起。

**回复原频道。** `to` 是本轮回复对象的临时引用，不是群号。已绑定共享访问时，World [优先沿用手边仍获准的设备](../../packages/use-ema/src/services/inbox-receipts.ts#L197)，否则按现场顺序取第一台可用设备。清醒时没有可用设备就[不提供该回复对象](../../packages/use-ema/src/services/world-dispatch.ts#L268)；睡眠中只能[临时拿起床边手机](../../packages/use-ema/src/services/inbox-receipts.ts#L218)回复来信。[上次拿过手机](storage.md#世界与适配器)不代表此刻可以用。访客在场时可以回复群友，却未必可以主动闲聊。

**主动联系。** [常规观察](attention.md#观察范围与联系权限)时，来访者和获准联系的 QQ 群有[不同的发言目标](../../packages/use-ema/tests/actor-mcp-session.spec.ts#L147)。她可以当面说「等我一下」，再用手机联系群友。改用电脑可能要走到桌前，所以 [World 将这两种行动分别列出](../../packages/use-ema/src/services/qq-delivery.mjs#L125)，各自[绑定到对应的 `to`](../../packages/ema/runtime/actor/service.mjs#L326)。草稿只写[「嗯」](../../packages/ema/runtime/tests/delivery.check.mjs#L12)也可以，但不能为空，投递前仍须核对[隐私内容](../../packages/use-ema/src/services/qq-delivery.mjs#L9)和下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](../../packages/use-ema/src/services/actor-host.ts#L269)绑定角色实例，[接收方](../../packages/use-ema/src/services/qq-delivery.mjs#L26)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含），且[确认访客离开](../../packages/ema/runtime/actor/contact.mjs#L171)满 5 分钟、未满 24 小时。掉线不算离开。`anytime: true` 只免去[这两项要求](../../packages/use-ema/src/services/qq-delivery.mjs#L106) |
| 忙碌与间隔 | 访客忙碌时仍不能联系。上次设备投递已发送或结果不明，须间隔至少 24 小时 |
| 发送 | 仅可用当下空闲的[手机或电脑](../../packages/ema/runtime/hd0/device.mjs#L44)，交出前[复核授权、设备凭据、网关和时机](../../packages/use-ema/src/services/qq-delivery.mjs#L76)。从开始使用到交出消息须少于 30 秒。仍受[待答来信](../../packages/use-ema/src/services/companion-runtime.ts#L314)、[静默时段、冷却与日限额](../../packages/ema/src/activities/store.ts#L37)约束 |

[QQ 发送接口](../../packages/ema-world-qqbot/src/outbound.ts#L178)优先使用有效的 60 分钟回复窗口，窗口外才要求显式主动发送及相应的额度和权限。

**平台确认发送，不代表对方已读。** [`postWorldMessages`](../../packages/ema/src/world-post.ts) 请求发送，[`sendWorldMessages`](../../packages/ema/src/world-post.ts) 按原频道的消息编号[逐条确认](../../packages/ema/src/cognition/world-posts.ts#L13)。交谈中，对方的[回复间隔](../../packages/ema/src/activities/flow-state.ts#L69)从[第一条确认](../../packages/use-ema/src/services/world-dispatch.ts#L89)开始算，沉默不更新发言时间。连发时只要[查到同频道有新来信](../../packages/ema/src/world-post.ts#L84)，就不再发余下的消息。`ok` 表示至少发出一条，`sentCount` 等于 `totalCount` 才是全部发出。

[接入邀请记忆](../../packages/use-ema/src/services/actor-context.ts#L164)后，她在群里问「今晚一起读书吗？」要有[原频道的发言确认](../../packages/use-ema/src/services/world-dispatch.ts#L125)，才能用[记录邀请的行动](../../packages/ema/src/cognition/shared-moments.ts#L124)记下这次邀请。「今晚共读」和「明晚共读」各有自己的 `choice`。收到回信后，她再记下「明确答应」「改天再说」或「回应未明」。[这份记录](storage.md#世界与适配器)供她回想，不会到点自动发消息。

设备接下草稿只表示排队（[`queued`](../../packages/ema/runtime/actor/service.mjs#L311)）。[本地日限额已满](../../packages/ema-world-qqbot/src/outbound.ts#L198)等明确拦截算取消（`cancelled`），不占联系间隔；拿到[原频道的有效消息编号](../../packages/use-ema/src/services/qq-delivery.mjs#L56)才算发出（`sent`）；交出后回执丢失或对不上则结果不明（`uncertain`），按一次尝试计。取消和结果不明都不自动补发。

角色[打开或使用设备](../../packages/ema/src/worlds/hd0-actions.ts#L34)时，现场暂时收起调灯等选项。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](../../scripts/expression/room/client/together.mjs#L96)。来访者能否自己调灯，取决于[访客权限和物件状态](../../scripts/expression/room/scene/visit-actions.mjs#L61)。
