# World：观察、行动与回执

**World 说明眼下有什么、哪些事做得到，并为实际结果出具回执。** 居住世界在两次推理之间推进阅读和动作，外部频道由各自的平台更新。有书可读、有人来信，都是角色决定下一步时可以考虑的事实。

## 事件与来信

**发在共享频道里的消息，不一定是给角色的来信。** 消息可以已经发布、甚至被她看见，却没有交给她处理。

[`EmaInput`](../../packages/ema/src/interfaces.ts) 标明世界、频道、事件编号、发信人、时间和内容。工坊与 Room 私聊[直接排进角色的前台](../../packages/use-ema/src/studio-chat.ts#L108)。QQ 等外部来信先由[宿主](../../packages/use-ema/src/services/companion-runtime.ts#L274)核对收件角色，再进入[收件箱](storage.md#世界与适配器)。同一世界、同一频道里写给同一角色的消息可以合成一批。[取件时](../../packages/use-ema/src/services/companion-runtime.ts#L228)再核实收件角色，原绑定失效不把来信转给别人。

「把阅读灯调暗些」是明确的来信，不必等到下一次观察。灯光变暗则是她可能[看见的变化](perception.md)，由[注意力](attention.md)安排何时处理。

**群聊按发言者署名。** 缺昵称时，[`worldSpeaker`](../../packages/ema/src/channel.ts) 用世界、频道和发信人编号生成「访客·短码」；连编号也没有就称「对方」。署名不绑定跨世界账号，也不转移权限。

## 行动与回执

**角色选择行动，World 确认每一步的[实际结果](../../packages/ema/src/worlds/hd0-actions.ts#L65)。** 同一[前台回合](actor.md#提交与回执)里，走到桌旁会当场改变位置；调灯则先开始，稍后完成或中止。

你在[网页私聊](../../packages/use-ema/src/services/text-world.ts)里请她调暗阅读灯。灯属于她住的家（HD0），Room 是访客进入这个家的客户端。私聊绑定同一份存档时，她调的就是你在 [Room 现场](../../packages/ema/runtime/hd0/scene.mjs)看见的那盏灯。

1. **请求。** 灯开在最亮的一档。她可以用 `room` 的 [`inspect`](../../packages/use-ema/src/services/text-world.ts#L33) 查看房间，也可以指定 `args.object` 为 `lamp`，[只看这盏灯和可做的事](../../packages/ema/runtime/hd0/home.mjs#L85)。知道调暗的用法时，直接调用 [`act({here, world: "room", action: "lamp_dim"})`](#http:现场行动与回忆)。
2. **执行。** [`WorldOwner.select`](../../packages/ema/src/world-state.ts#L175) 核验回合、现场版本和有效期。HD0 按[当下的物件和操作条件](../../packages/ema/runtime/hd0/activity.mjs#L69)执行。若来访者已经调过灯，原请求可能失效。工坊记录[实际回执和动作名称](../../packages/use-ema/src/services/text-world.ts#L55)。
3. **确认。** [动作完成](../../packages/ema/src/worlds/resident.ts#L283)时灯才变暗。即使对话已经结束、Room 已关闭，运行中的[居住世界](../../packages/ema/runtime/hd0/world.mjs#L70)仍会推进动作并送回结果。

Room 展示的快照通常每 [25 秒](../../packages/ema/runtime/tests/lifecycle.check.mjs#L154) 更新一次，连续 [32 秒未更新](../../scripts/expression/room/server/resident.mjs#L162)就过期。更新画面无需唤醒角色。

要说「灯调暗了」，她还须调用 [`mcp__ema__post`](#http:角色的对外发言)，用 `to` 指定对象、用 `messages` 写下正文。工坊和 Room 私聊把多段正文合成一句台词，[提交](actor.md#提交与回执)后交给客户端，由客户端决定是否朗读。

**在 Room 里，她可以[先歪头，稍后说「可以了」](../../scripts/expression/room/tests/room-handshake.test.mjs#L187)。** 她能查到[这次来访获准接触的物件和动作](../../packages/use-ema/src/services/room-turn.ts#L32)，不能由此读取整个家的状态。点头、回应邀请、取消目标等一经选定便不能改选。共享现场的[前台房间](../../packages/ema-world-room/workbenches/room/ui/bridge.mjs#L66)和支持[分步交付](../../scripts/expression/room/server/studio.mjs#L274)的配对房间，在同一次请求里先收到动作，核准现场与权限后执行；台词随后送达。旧端仍一起接收。见[动作与台词的时序对照](../CONTINUOUS-MEMORY.md#L252)。

她决定[停下游戏去沙发](../../scripts/expression/room/tests/goal-progress.test.mjs#L170)。Room 只保留她选定的目标。收到[这次结束游戏的确认，并且现场已经空闲](../../scripts/expression/room/scene/intent.mjs#L94)，才[重新核对能否去沙发](../../scripts/expression/room/scene/companionship.mjs#L367)。结束游戏不代表她已经到达沙发。

两人开始共读时，Room 只认原页面的回执，按[来源和原编号](../../scripts/expression/room/server/outcomes.mjs#L25)核对动作，保留票据直到交接结束。内部摘要只标识这次动作，不进入台词。Room 接收回执不等于角色已经入档。仅在明确返回「忙」且票与回执仍有效时，[原样再交一次](../../scripts/expression/room/tests/room-review.test.mjs#L93)，不重做动作。

HD0 另行确认[落座的位置](../../scripts/expression/room/tests/room-watch.test.mjs#L154)。只要仍是同一位访客、原邀请有效且现场允许，她在等待模型重试时也能落座。

**视线可以改选。** [看一眼、留心听或继续手头的事](../../packages/use-ema/src/services/room-turn.ts#L102)可随动作送出，收尾时只补最后的变化。单独选择视线则等到收尾。断线后，配对房间按原编号[查回 Room 答复](../../scripts/expression/room/server/studio.mjs#L401)，不重播动作或语音。

[访客在她开口前调了灯](../../packages/ema/runtime/tests/presence-contact.check.mjs#L436)，只要同一位访客还在、当下适合说话，选好的台词仍能送达。续茶要核对杯子和她能否动手。想和访客互动，还要看[本轮开始和执行时都有效的同意范围](../../packages/ema/runtime/actor/contact.mjs#L243)。

**能做的事随现场变化。** [网页文字私聊](../../packages/use-ema/src/services/text-world.ts#L47)每轮只接受一次改变现场的请求，前后都能查询。常规观察可以接连行动，例如[走到书桌旁](../../packages/use-ema/tests/actor-clock.spec.ts#L272)再[泡茶](../../packages/use-ema/tests/actor-observation.spec.ts#L406)。查看进展时，`room` 返回[原动作的最新回执](../../packages/ema/runtime/actor/service.mjs#L326)，不用重做。即使访客改变了现场，她仍能[知道上一步的结果](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L234)。

[翻页生效](../../packages/ema/runtime/hd0/activity.mjs#L147)后，角色还在读。[视线移至页末](../../packages/ema/runtime/hd0/activity.mjs#L189)时，World 才报告这一页已读完。她先调灯再读书，[调灯和阅读各自只完成一次](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L248)。

她走到桌旁，没能打开 HD0 的在线书架，随后回答超时。[Room 的轨迹](../../scripts/expression/room/tests/trajectory.test.mjs#L127)分别展示**动作、回合和台词**。[同一轮里的两条动作回执](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L127)是移动成功和查书失败，超时是回合的结局。台词另看客户端有没有显示。回执可成为[近期经历](memory.md#当前覆盖)，[下一次观察](attention.md#调度与恢复)另按活动进度安排。

## 世界与适配器

**角色能访问哪些世界，以本轮 [`here`](actor.md#任务与回复) 为准。** 房间、书架、邀请等能力可以共用现场凭证，各自说明用法、核实权限、交回结果。[安装适配器](boot.md#挂载与运行状态)或[注册 HTTP 路由](../../packages/ema/src/world-hub.ts#L105)本身不授予角色操作权。

**私聊与共享频道分开。** 工坊里给老师 [Ema](boot.md#工坊里的对话)的消息留在管理会话；伙伴私聊的来源是 `webui:chat`，Room 交谈的来源是 `hd0:room`。[独立房间](../../packages/ema-world-room/tests/packages.test.mjs#L160)未共享或没有有效现场时只送文字，仍用原来的[Room 身份和回执](storage.md#私聊回执与重试)。

[Web 聊天室](../../packages/ema-world-web/src/world.ts)供多人发帖和订阅。内建 [Penguin Channel](../../packages/ema/src/worlds/penguin-channel-world.ts#L304) 可查询收到的消息。默认宿主不把这两处的帖子自动交给角色。

有些接入只提供观察，例如居住世界经[授权](../../packages/ema/src/world-access.ts)读取[当地天气](../../packages/ema-real-world/src/index.ts)。获准[从 Room 取景](../../packages/use-ema/src/studio-chat.ts#L147)时，查询 `sight` 只得到方向、目标和可看的细节。她可以看向前方，也可以对准指定目标。每轮只有[一次实际取景机会](../../packages/ema/src/cognition/conversation-sight.ts#L74)。成功后可用 [`keepPhoto`](../../packages/ema/src/cognition/conversation-sight.ts#L67) 请求在本机留一张脱敏照片，`requested` 不等于已经保存。

来信附上 B 站视频时，`bilibili` 可以[列出本批可用的链接](../../packages/use-ema/src/services/media-worlds.ts#L51)。`inspect` 查看简介和评论，`watch` 看抽样画面，`listen` 听音频片段。`args.url` 只接受本批的标准 BV 链接或它列出的规范地址，不跟随短链，不切换分 P。

[没有标题也可以读到简介或评论](../../packages/use-ema/tests/media-inspection.spec.ts#L32)。只取得元数据时，不能算[看过画面](../../packages/ema-world-bilibili/src/world-auth-media.ts#L728)或[听过音频](../../packages/ema-world-bilibili/src/world-auth-media.ts#L896)。感知只描述[实际取得的视频帧](../../packages/ema-world-bilibili/src/media-sense.ts#L657)或[实际取样的音频片段](../../packages/ema-world-bilibili/src/media-sense.ts#L970)，注明帧数或起止秒数。如何评价、是否分享由她决定。

## 公共书架

**读到页末，她想知道候鸟怎样在夜间辨认方向。** [独处时的常规观察](../../packages/use-ema/src/services/actor-runner.ts#L104)不会等书架更新。若书架[及时回报](../../packages/use-ema/tests/actor-observation.spec.ts#L455)，她会看到一句「公共书架有可读摘录」。这不表示刚有更新，没看到提示也不表示书架为空。[标题和摘录](../../packages/use-ema/tests/actor-observation.spec.ts#L417)都要她自己去查。

1. **查标题。** 她直接调用 `act({here, world: "shelf", action: "list", args: {q: "候鸟"}})`。World 在[来源、标题、作者和分类](../../packages/use-ema/src/services/reading.ts#L67)中查找，按在架顺序返回匹配条目。你给过的[建议](../../packages/use-ema/src/services/media-worlds.ts#L110)另列，不代替她挑选。
2. **翻开。** 她看中了《候鸟夜航》，用这条记录的 `item` 调用 `act({here, world: "shelf", action: "open", args: {item}})`。World [复核当前权限和原摘录](../../packages/use-ema/src/services/reading.ts#L58)。来源暂停或内容已变，本次请求就会被拒绝。
3. **决定是否分享。** 拿到[摘录](../../packages/use-ema/src/services/media-worlds.ts#L122)才算翻开，不代表读完全文。想告诉朋友，还要有可用的收件对象并用 `post` 发言。[翻阅记录](storage.md#角色正本与整理)和发言回执各记各的。

开启 `public_shelf` 并配置[频道和来源](../../packages/ema/src/config-parsers.ts#L446)后，[同频道的普通来信](../../packages/use-ema/src/services/world-dispatch.ts#L251)和常规观察共用这条路径，不需要主动发信权。在线时，World 可[在后台刷新缓存](../../packages/use-ema/src/services/media-worlds.ts#L102)，[同一来源至少间隔两小时](../../packages/ema/src/activities/discovery.ts#L75)。首次查询可能还没有内容，缓存更新也不会唤醒她。暂停自主活动后，来信只能查有效缓存。处理去处设置不触发刷新。

## QQ 来信与主动联系

QQ 群消息和私聊优先按[频道绑定](../../packages/ema-world-qqbot/src/world-helpers.ts#L142)交给角色。有效回复窗口内，[观察桥](../../packages/ema-world-qqbot/src/observer-bridge.ts#L484)也能转交[没有再次 @ 她的群内发言](../../packages/ema/src/prompts/world-turn.ts#L91)，是否接话由她决定。[暂存结束](../../packages/ema-world-qqbot/src/observer-bridge.ts#L626)和[排到前台、补齐附件后](../../packages/use-ema/src/services/companion-runtime.ts#L245)都要复核收件人。改绑后的新角色不会收到原来那批消息。[官方接口与观察桥能对应到同一群、同一联系人](../../packages/ema/src/channel.ts#L43)时，[共享授权](../../packages/use-ema/src/services/inbox-receipts.ts#L52)可提供消息条数，不交出正文，也不另开回复窗口。

[收到 QQ 来信时](../../packages/use-ema/src/services/actor-runner.ts#L72)，[在线且绑定有效](../../packages/use-ema/src/services/actor-context.ts#L154)的角色可从[本机端口](../../packages/ema/runtime/actor/managed.mjs#L82)取得最近两分钟内的[当前活动](../../packages/ema/src/cognition/actor-turn.ts#L79)，例如正在读的书和页码。她自己决定是否提起。

**回复原频道。** `to` 是本轮回复对象的临时引用，不是群号。已绑定共享访问时，World [优先沿用手边仍获准的设备](../../packages/use-ema/src/services/inbox-receipts.ts#L197)，否则按现场顺序取第一台可用设备。清醒时没有可用设备就[不提供该回复对象](../../packages/use-ema/src/services/world-dispatch.ts#L253)。取消投递时，[只释放这次尚未发出的设备占用](../../packages/ema/runtime/hd0/device.mjs#L66)。睡眠中只能[临时拿起床边手机](../../packages/use-ema/src/services/inbox-receipts.ts#L223)回复来信。[上次拿过手机](storage.md#世界与适配器)不代表此刻可以用。访客在场时可以回复群友，却未必可以主动闲聊。

**主动联系。** [常规观察](attention.md#观察范围与联系权限)时，来访者和获准联系的 QQ 群有[不同的发言目标](../../packages/use-ema/tests/actor-mcp-session.spec.ts#L158)。她可以当面说「等我一下」，再用手机联系群友。改用电脑可能要走到桌前，所以 [World 将这两种行动分别列出](../../packages/use-ema/src/services/qq-delivery.mjs#L125)，各自[绑定到对应的 `to`](../../packages/ema/runtime/actor/service.mjs#L336)。草稿只写[「嗯」](../../packages/ema/runtime/tests/delivery.check.mjs#L12)也可以，但不能为空，投递前仍须核对[隐私内容](../../packages/use-ema/src/services/qq-delivery.mjs#L9)和下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](../../packages/use-ema/src/services/actor-host.ts#L269)绑定角色实例，[接收方](../../packages/use-ema/src/services/qq-delivery.mjs#L26)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含），且[确认访客离开](../../packages/ema/runtime/actor/contact.mjs#L168)满 5 分钟、未满 24 小时。掉线不算离开。`anytime: true` 只免去[这两项要求](../../packages/use-ema/src/services/qq-delivery.mjs#L106) |
| 忙碌与间隔 | 访客忙碌时仍不能联系。上次设备投递已发送或结果不明，须间隔至少 24 小时 |
| 发送 | 仅可用当下空闲的[手机或电脑](../../packages/ema/runtime/hd0/device.mjs#L44)，交出前[复核授权、设备凭据、网关和时机](../../packages/use-ema/src/services/qq-delivery.mjs#L76)。从开始使用到交出消息须少于 30 秒。仍受[待答来信](../../packages/use-ema/src/services/companion-runtime.ts#L333)、[静默时段、冷却与日限额](../../packages/ema/src/activities/store.ts#L37)约束 |

[QQ 发送接口](../../packages/ema-world-qqbot/src/outbound.ts#L178)优先使用[被动回复窗口](../../packages/ema-world-qqbot/src/world.ts#L66)，每条群内 @ 消息或私聊来信可在一小时内回复至多五次。旁听到的群内发言不延长窗口。窗口外[不能发送语音](../../packages/ema-world-qqbot/src/outbound.ts#L181)，主动发言还须有相应的额度和权限。平台拒绝主动发言时，管理员可在[连接状态](../../packages/ema-world-qqbot/src/world.ts#L360)查看原因。

**平台确认发送，不代表对方已读。** [`postWorldMessages`](../../packages/ema/src/world-post.ts) 请求发送，[`sendWorldMessages`](../../packages/ema/src/world-post.ts) 按原频道的消息编号[逐条确认](../../packages/ema/src/cognition/world-posts.ts#L13)。每条[确认的发言](../../packages/use-ema/src/services/world-dispatch.ts#L89)立即入档。连发时若[同频道已有新来信](../../packages/ema/src/world-post.ts#L84)，就不再发余下的消息。`ok` 表示至少发出一条，`sentCount` 等于 `totalCount` 才是全部发出。

[启用邀请记忆](../../packages/use-ema/src/services/actor-context.ts#L164)后，她可以在群里问「今晚一起读书吗？」。`invitation` [按授权列出可约的活动、时段和可见的邀请](../../packages/ema/src/cognition/shared-moments.ts#L120)。`offer` 记下她提出的活动和时段，`withdraw` 撤回邀请，两者都要等[原频道的发言确认](../../packages/use-ema/src/services/world-dispatch.ts#L119)才生效。有了新来信，才可用 [`answer`](../../packages/ema/src/cognition/shared-moments.ts#L142) 记下对方的回应。记录不会替对方答应，也不会到点自动发消息。

设备接下草稿只表示排队（[`queued`](../../packages/ema/runtime/actor/service.mjs#L312)）。[本地日限额已满](../../packages/ema-world-qqbot/src/outbound.ts#L198)等明确拦截算取消（`cancelled`），不占联系间隔；拿到[原频道的有效消息编号](../../packages/use-ema/src/services/qq-delivery.mjs#L56)才算发出（`sent`）；交出后回执丢失或对不上则结果不明（`uncertain`），按一次尝试计。取消和结果不明都不自动补发。

角色[打开或使用设备](../../packages/ema/src/worlds/hd0-actions.ts#L34)时，暂时不能调灯。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](../../scripts/expression/room/client/together.mjs#L96)。来访者能否自己调灯，取决于[访客权限和物件状态](../../scripts/expression/room/scene/visit-actions.mjs#L61)。
