# World：观察、行动与回执

**World 说明眼下有什么、哪些事做得到，并为实际结果出具回执。** 居住世界在两次推理之间推进阅读和动作，外部频道由各自的平台更新。有书可读、有人来信，都是角色决定下一步时可以考虑的事实。

## 事件与来信

**发在共享频道里的消息，不一定是给角色的来信。** 消息可以已经发布、甚至被她看见，却没有交给她处理。

[`EmaInput`](../../packages/ema/src/interfaces.ts) 标明世界、频道、事件编号、发信人、时间和内容。工坊与 Room 私聊[直接排进角色的前台](../../packages/use-ema/src/studio-chat.ts#L108)。QQ 等外部来信先由[宿主](../../packages/use-ema/src/services/companion-runtime.ts#L274)核对收件角色，再进入[收件箱](storage.md#世界与适配器)。同一世界、同一频道里写给同一角色的消息可以合成一批。[取件时](../../packages/use-ema/src/services/companion-runtime.ts#L228)再核实收件角色，原绑定失效不把来信转给别人。

「把阅读灯调暗些」是明确的来信，不必等到下一次观察。灯光变暗则是她可能[看见的变化](perception.md)，由[注意力](attention.md)安排何时处理。

**群聊按发言者署名。** 缺昵称时，[`worldSpeaker`](../../packages/ema/src/channel.ts) 用世界、频道和发信人编号生成「访客·短码」；连编号也没有就称「对方」。署名不绑定跨世界账号，也不转移权限。

## 行动与回执

**你在工坊里请她调暗阅读灯。她回了一句「好」，灯可能还亮着。** 配对的 Room 里，你看到的是她住处（HD0）的那盏灯。[Room 插件](../../packages/ema-world-room/src/index.ts#L36)负责打开房间，[HD0](boot.md#现场变化与动作回执)负责调灯并确认结果。

她可以向 `room` 询问此时有哪些[无需指定物件的动作](../../packages/ema/runtime/hd0/home.mjs#L80)。用 `inspect` 可以查看眼前的物件，指定 `lamp` 则只查阅读灯和她此刻能对灯做的事。看得见灯，不一定动得了它。

**工坊文字私聊。** 她可以直接[请求调暗阅读灯](#http:现场行动与回忆)，不用先查。宿主把请求交给[当前绑定的住处](../../packages/use-ema/src/services/text-world.ts#L15)，HD0 [复核现场版本和操作条件](../../packages/ema/runtime/hd0/home.mjs#L108)。这一轮[只接受一次改变现场的请求](../../packages/use-ema/src/services/text-world.ts#L47)，前后都能查询，没拿到确认也不重发。

`started` 表示已经动手，灯还亮着。HD0 继续计时，[完成时才调低亮度](../../packages/ema/src/worlds/resident.ts#L294)，中途取消则不调。即使对话结束、Room 关闭，只要住处还在运行，角色仍能收到[这次动作的结果](../../packages/ema/runtime/actor/service.mjs#L161)。

**角色观察。** 没有人发来消息时，她也可以在一次[观察](../../packages/ema/runtime/actor/service.mjs#L325)里接连做几件事。例如走到桌旁，[接着泡茶](../../packages/use-ema/tests/actor-observation.spec.ts#L413)。这些是她在自己住处的行动，[不需要你一直在场](../../packages/ema/runtime/actor/service.mjs#L347)。查看进展拿到的是[原动作的回执](../../packages/ema/runtime/actor/service.mjs#L375)，不用再泡一壶。

[翻到下一页](../../packages/ema/runtime/hd0/activity.mjs#L154)时，阅读才开始；[视线移至页末](../../packages/ema/runtime/hd0/activity.mjs#L196)时，World 才报告这一页读完了。

**你自己挪一本书。** 在配对的共同房间里，选中书架上可移动的书，点[「挪这本书」](../../scripts/expression/room/scene/rain-orbit.mjs#L175)→「放床头柜」。怜正考虑拿这本书，你先放好了，她再伸手就[不能从原处拿到](../../packages/ema/runtime/tests/reading-attention.check.mjs#L280)。移书不要求共享，也不代你报到。你若正在分享活动，她可能看到你在拿书。但如果她只发现[原处少了一本书](../../packages/ema/runtime/tests/reading-attention.check.mjs#L206)，就不能据此判断是谁把书挪到了哪里。

移书和喝茶一样，原页发 `use`，住处回 `used`。移书请求带上[书、原位、去处和两个版本号](../../scripts/expression/room/client/together.mjs#L138)。若要接手互动，房间服务先对照[最新的书架](../../packages/ema/src/worlds/hd0-view.ts#L121)检查这次移书。实际放书时，住处[重新核对](../../packages/ema/runtime/hd0/reading-habitat.mjs#L300)布局和现场版本、书是否在手、上面有没有别的东西、床头柜能否再放一本。成功时，布局编号 `layout` 增加 1。

**Room 私聊。** 这次私聊带着现场时，[房间工具](../../packages/use-ema/src/services/room-turn.ts#L35)的 `inspect` 只列出这次对话可见的对象，不读私有存档。她选了点头，[房间受理](../../packages/use-ema/src/services/room-turn.ts#L116)后返回 `queued`。还要等[原页面核准并执行](../../scripts/expression/room/scene/companionship.mjs#L189)，你才看得到她点头。

在配对房间里，她若要调灯，原页通过同一条[现场连接](boot.md#打开与关闭房间)发 `use`，附上这次私聊的 `turn`，不重填物件和操作。房间服务从[已交付的选择](../../scripts/expression/room/server/studio-grants.mjs#L14)取回动作和原来的物件版本，只允许使用一次。页面不能临时换成别的目标。在[独立前台房间](../../packages/ema-world-room/workbenches/room/ui/hd0-entry.mjs#L23)，点头等动作留在页面，不会改变后台住处。

**私聊和观察共用[同一套动作](../../scripts/expression/room/scene/companionship.mjs#L137)。** 表情和身体动作可以并行，各自只做一件事。原页只为[当前动作画出的效果](../../scripts/expression/room/scene/capabilities.mjs#L269)作证。她只是走近你，不能说已经抱到了你。实物发生的变化则另看[住处的回执](perception.md#回应与呈现)。

她决定[停下游戏去沙发](../../scripts/expression/room/tests/goal-progress.test.mjs#L182)。结束游戏的回执和现场变化，哪一个都可能先到。只有两者相符，[`followThrough`](../../scripts/expression/room/scene/intent.mjs) 才重新核对她能否去沙发。结束游戏不代表已经到达。

她[邀请你一起读书](perception.md#交谈与原位动作)，等你答应并且两个人都走到位后，原页用 `seat` 交回[同一次邀请和座位](../../scripts/expression/room/server/studio-grants.mjs#L35)，由 HD0 核实。配对房间另获记录许可时，房间服务只认原页用 `result` 报告的[本轮动作结果](../../scripts/expression/room/server/studio-grants.mjs#L48)。住客端按[收到回执时的本地时间](../../packages/ema/runtime/actor/service.mjs#L485)入账，同一编号只记一次。不自动补报，也不按旧编号重演。

**台词和动作分别确认。** 她用 [`post`](#http:角色的对外发言) 发言。工坊和 Room 私聊把多段正文合成一句台词，[提交](actor.md#提交与回执)后由客户端决定是否朗读。支持[分步交付](../../scripts/expression/room/server/studio.mjs#L218)时，你可以[先看见她歪头，稍后收到「可以了」](../../scripts/expression/room/tests/room-handshake.test.mjs#L341)。

同一次答复里，点头这类动作选定后不能再换，[视线](../../packages/use-ema/src/services/room-turn.ts#L101)可以随答复更新。断线后按[原编号查回文字](storage.md#私聊回执与重试)，不重播动作或语音。

**对访客做动作和操作住处，用同一个 `room`，核对的条件不同。** 观察时，`inspect` 可以查房间，指定 [`object: "visitor"`](../../packages/ema/runtime/actor/service.mjs#L355) 则查她此刻还能对访客做哪些动作。灯光变了，不能再拿旧版本去调灯，却[不影响她向你点头](../../packages/ema/runtime/tests/presence-parallel.check.mjs#L57)。她想侧过头听你说话，要有[这项许可](perception.md#交谈与原位动作)，还要看[原页实际呈现](perception.md#回应与呈现)。主动叫她本身不开放任何动作。

[配对房间的实况](../../packages/ema/runtime/actor/service.mjs#L247)只供显示，不用唤醒角色。未连接时，先前看到的画面不能作为操作依据；画面仍在更新也不能证明你[正在来访](perception.md#只看与来访)。

她走到桌旁，没能打开 HD0 的在线书架，随后回答超时。[Room 的轨迹](../../scripts/expression/room/tests/trajectory.test.mjs#L129)分别展示动作、回合和台词：[移动成功，查书失败](../../packages/ema/runtime/tests/memory-receipts.check.mjs#L133)，超时是整轮的结局，台词另看客户端有没有显示。回执可成为[近期经历](memory.md#当前覆盖)，[下一次观察](attention.md#调度与恢复)另按活动进度安排。

## 世界与适配器

**一个 [`here`](actor.md#任务与回复) 对应角色本轮可访问的世界。** 只传 `here` 得到世界名，加上 `world` 才能问该处的用法。[安装适配器](boot.md#挂载与运行状态)或[注册 HTTP 路由](../../packages/ema/src/world-hub.ts#L105)本身不授予角色操作权。

**私聊与共享频道分开。** 工坊里给老师 [Ema](boot.md#工坊里的对话)的消息留在管理会话；伙伴私聊的来源是 `webui:chat`，Room 交谈的来源是 `hd0:room`。私聊没附有效现场时，[只送文字](../../packages/use-ema/src/studio-chat.ts#L129)，不改走工坊的私有操作通道。主动提交给私聊的现场和[来访时持续分享的见闻](perception.md#只看与来访)分别核对。

可选的 Web 聊天室把[收到输入](../../packages/ema-world-web/src/web-routes.ts#L396)和[发布消息](../../packages/ema-world-web/src/world.ts#L314)分开。`/world/web/input` 成功只表示收件；[会话历史和订阅](../../packages/ema-world-web/src/web-routes.ts#L468)展示已发布的事件。工坊里填写的 [Web 频道](../../packages/use-ema/src/routes/world-budget.ts#L445)只给 [`ema world post`](../../packages/ema/src/cli/world-commands.ts#L475) 提供默认值，不影响伙伴私聊，也不授予发言权。默认宿主不会把聊天室或 [Penguin Channel](../../packages/ema/src/worlds/penguin-channel-world.ts#L76) 的帖子自动交给伙伴。

有些接入只提供观察，例如居住世界经[授权](../../packages/ema/src/world-access.ts)读取[当地天气](../../packages/ema-real-world/src/index.ts)。只有独立配对的 Room 对话另获[取景](../../scripts/expression/room/start.mjs#L327)许可时，才可使用 `sight`。托管角色即使暂停或离线，也[不能借此取得画面](../../packages/use-ema/src/studio-chat.ts#L147)。查询 `sight` 只得到方向、目标和可看的细节。她可以看向前方，也可以对准指定目标。每轮只有[一次实际取景机会](../../packages/ema/src/cognition/conversation-sight.ts#L74)。成功后可用 [`keepPhoto`](../../packages/ema/src/cognition/conversation-sight.ts#L67) 请求在本机留一张脱敏照片，`requested` 不等于已经保存。

来信附上 B 站视频时，`bilibili` 可以[列出本批可用的链接](../../packages/use-ema/src/services/media-worlds.ts#L52)。`inspect` 查看简介和评论，`watch` 看抽样画面，`listen` 听音频片段。`args.url` 只接受本批的标准 BV 链接或它列出的规范地址，不跟随短链，不切换分 P。

[没有标题也可以读到简介或评论](../../packages/use-ema/tests/media-inspection.spec.ts#L32)。只取得元数据时，不能算[看过画面](../../packages/ema-world-bilibili/src/world-auth-media.ts#L728)或[听过音频](../../packages/ema-world-bilibili/src/world-auth-media.ts#L896)。感知只描述[实际取得的视频帧](../../packages/ema-world-bilibili/src/media-sense.ts#L657)或[实际取样的音频片段](../../packages/ema-world-bilibili/src/media-sense.ts#L970)，注明帧数或起止秒数。如何评价、是否分享由她决定。

## 公共书架

**内容来自公开来源，伙伴之间不共用目录和翻阅记录。** 为伙伴[开通 `public_shelf` 并配置来源](../../packages/use-ema/src/services/reading.ts#L48)后，她能在[没有现场交谈和访客见闻的常规观察](../../packages/use-ema/src/services/actor-runner.ts#L325)或[收到绑定频道的普通来信](../../packages/use-ema/src/services/world-dispatch.ts#L251)时翻阅，不需要主动发信权。[订阅或推荐](../../packages/use-ema/tests/shared-identity.spec.ts#L265)不会立即抓取内容，首次查询可能还是空的。

读到页末，她想知道候鸟怎样在夜间辨认方向。`act({here, world: "shelf", action: "list", args: {q: "候鸟"}})` 在[来源、标题、作者和分类](../../packages/use-ema/src/services/reading.ts#L78)里查找，按在架顺序列出匹配项，不附正文。你的[建议另列](../../packages/use-ema/tests/reading.spec.ts#L79)，不替她挑选。

她选中《候鸟夜航》，用这一条的 `item` 调用 `act({here, world: "shelf", action: "open", args: {item}})`。**下次可以沿用 `item`**，但即使会话没变，也要换成[本轮的 `here`](../../packages/use-ema/tests/world-reading.spec.ts#L156)。 World 复核角色实例和[浏览范围](../../packages/ema/src/activities/places.ts#L122)，只交回[仍在架的原摘录](../../packages/use-ema/src/services/reading.ts#L69)，不会用同一网址的新内容顶替。

查询目录不算翻阅。翻开摘录时，World 尝试记下时间。[再次翻开同一份摘录](../../packages/use-ema/tests/reading.spec.ts#L294)时，要有更早的[翻阅记录](storage.md#角色正本与整理)可核对，才算重读。即使记录暂时写不进去，书架仍可[交回摘录](../../packages/use-ema/tests/reading.spec.ts#L313)。翻开不代表读完全文、喜欢或分享过。

**暂停自主活动和撤销阅读授权不同。** 暂停后，她收到同频道来信仍可查有效缓存。即使[来源暂时离线](../../packages/use-ema/tests/world-reading.spec.ts#L166)，未过期的摘录也能打开。若暂停该来源、撤销授权或[摘录过期](../../packages/use-ema/tests/reading.spec.ts#L195)，她就不能再用原标识打开它。

伙伴在线时，World 借观察或来信[在后台刷新](../../packages/use-ema/src/services/media-worlds.ts#L98)，前台不等，刷新也不唤醒她。每次[只查一个到期来源，同一来源至少间隔两小时](../../packages/ema/src/activities/discovery.ts#L79)。抓取失败保留有效缓存，写入前复核[原绑定](../../packages/use-ema/src/services/reading.ts#L57)和[来源授权](../../packages/ema/src/activities/discovery.ts#L103)。只有[这类常规观察](../../packages/use-ema/src/services/actor-runner.ts#L104)收到[及时回报](../../packages/use-ema/tests/actor-observation.spec.ts#L465)，才提示「公共书架有可读摘录」。有提示不代表刚有更新，没提示不代表书架为空。

## QQ 来信与主动联系

QQ 群消息和私聊优先按[频道绑定](../../packages/ema-world-qqbot/src/world-helpers.ts#L142)交给角色。有效回复窗口内，[观察桥](../../packages/ema-world-qqbot/src/observer-bridge.ts#L484)也能转交[没有再次 @ 她的群内发言](../../packages/ema/src/prompts/world-turn.ts#L91)，是否接话由她决定。[暂存结束](../../packages/ema-world-qqbot/src/observer-bridge.ts#L626)和[排到前台、补齐附件后](../../packages/use-ema/src/services/companion-runtime.ts#L245)都要复核收件人。改绑后的新角色不会收到原来那批消息。[官方接口与观察桥能对应到同一群、同一联系人](../../packages/ema/src/channel.ts#L43)时，[共享授权](../../packages/use-ema/src/services/inbox-receipts.ts#L52)可提供消息条数，不交出正文，也不另开回复窗口。

[收到 QQ 来信时](../../packages/use-ema/src/services/actor-runner.ts#L72)，[在线且绑定有效](../../packages/use-ema/src/services/actor-context.ts#L154)的角色可从[本机端口](../../packages/ema/runtime/actor/managed.mjs#L82)现取[当前活动](../../packages/ema/src/cognition/actor-turn.ts#L79)，例如正在读的书和页码。这类快照如果已经超过两分钟，不再作为当下活动带入；这不是[房间实况](boot.md#打开与关闭房间)的断线条件。是否提起由她决定，发来消息的人并不因此能查看房间。

**回复原频道。** `to` 是本轮回复对象的临时引用，不是群号。已绑定共享访问时，World [优先沿用手边仍获准的设备](../../packages/use-ema/src/services/inbox-receipts.ts#L197)，否则按现场顺序取第一台可用设备。清醒时没有可用设备就[不提供该回复对象](../../packages/use-ema/src/services/world-dispatch.ts#L253)。取消投递时，[只释放这次尚未发出的设备占用](../../packages/ema/runtime/hd0/device.mjs#L66)。睡眠中只能[临时拿起床边手机](../../packages/use-ema/src/services/inbox-receipts.ts#L223)回复来信。[上次拿过手机](storage.md#世界与适配器)不代表此刻可以用。访客在场时可以回复群友，却未必可以主动闲聊。

**主动联系。** [常规观察](attention.md#观察范围与联系权限)时，来访者和获准联系的 QQ 群有[不同的发言目标](../../packages/use-ema/tests/actor-mcp-session.spec.ts#L158)。她可以当面说「等我一下」，再用手机联系群友。改用电脑可能要走到桌前，所以 [World 将这两种行动分别列出](../../packages/use-ema/src/services/qq-delivery.mjs#L129)，各自[绑定到对应的 `to`](../../packages/ema/runtime/actor/service.mjs#L387)。草稿只写[「嗯」](../../packages/ema/runtime/tests/delivery.check.mjs#L12)也可以，但不能为空，投递前仍须核对[隐私内容](../../packages/use-ema/src/services/qq-delivery.mjs#L9)和下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](../../packages/use-ema/src/services/actor-host.ts#L269)绑定角色实例，[接收方](../../packages/use-ema/src/services/qq-delivery.mjs#L26)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含），且[确认访客离开](perception.md#时效与断线)满 5 分钟、未满 24 小时。`anytime: true` 只免去[这两项要求](../../packages/use-ema/src/services/qq-delivery.mjs#L106)，访客在旁或在场情况不明时也可考虑联系 |
| 忙碌与间隔 | 你已表明忙碌时，即使开了 `anytime` 或[临时呼唤过她](../../packages/ema/runtime/tests/delivery.check.mjs#L102)，她仍不能主动联系群友。上次设备投递已发送或结果不明，须间隔至少 24 小时 |
| 发送 | 仅可用当下空闲的[手机或电脑](../../packages/ema/runtime/hd0/device.mjs#L44)，启用和接续设备时[重看当前现场](../../packages/use-ema/src/services/qq-delivery.mjs#L148)，交出前[复核授权、设备凭据、网关和时机](../../packages/use-ema/src/services/qq-delivery.mjs#L76)。从开始使用到交出消息须少于 30 秒。仍受[待答来信](../../packages/use-ema/src/services/companion-runtime.ts#L333)、[静默时段、冷却与日限额](../../packages/ema/src/activities/store.ts#L37)约束 |

[QQ 发送接口](../../packages/ema-world-qqbot/src/outbound.ts#L178)优先使用[被动回复窗口](../../packages/ema-world-qqbot/src/world.ts#L66)，每条群内 @ 消息或私聊来信可在一小时内回复至多五次。旁听到的群内发言不延长窗口。窗口外[不能发送语音](../../packages/ema-world-qqbot/src/outbound.ts#L181)，主动发言还须有相应的额度和权限。平台拒绝主动发言时，管理员可在[连接状态](../../packages/ema-world-qqbot/src/world.ts#L360)查看原因。

**平台确认发送，不代表对方已读。** [`postWorldMessages`](../../packages/ema/src/world-post.ts) 请求发送，[`sendWorldMessages`](../../packages/ema/src/world-post.ts) 按原频道的消息编号[逐条确认](../../packages/ema/src/cognition/world-posts.ts#L13)。每条[确认的发言](../../packages/use-ema/src/services/world-dispatch.ts#L89)立即入档。连发时若[同频道已有新来信](../../packages/ema/src/world-post.ts#L84)，就不再发余下的消息。`ok` 表示至少发出一条，`sentCount` 等于 `totalCount` 才是全部发出。

[启用邀请记忆](../../packages/use-ema/src/services/actor-context.ts#L164)后，她可以在群里问「今晚一起读书吗？」。`invitation` [按授权列出可约的活动、时段和可见的邀请](../../packages/ema/src/cognition/shared-moments.ts#L120)。`offer` 记下她提出的活动和时段，`withdraw` 撤回邀请，两者都要等[原频道的发言确认](../../packages/use-ema/src/services/world-dispatch.ts#L119)才生效。有了新来信，才可用 [`answer`](../../packages/ema/src/cognition/shared-moments.ts#L142) 记下对方的回应。记录不会替对方答应，也不会到点自动发消息。

设备接下草稿只表示排队（[`queued`](../../packages/ema/runtime/actor/service.mjs#L345)）。[本地日限额已满](../../packages/ema-world-qqbot/src/outbound.ts#L198)等明确拦截算取消（`cancelled`），不占联系间隔；拿到[原频道的有效消息编号](../../packages/use-ema/src/services/qq-delivery.mjs#L56)才算发出（`sent`）；交出后回执丢失或对不上则结果不明（`uncertain`），按一次尝试计。取消和结果不明都不自动补发。

角色[打开或使用设备](../../packages/ema/src/worlds/hd0-actions.ts#L33)时，暂时不能调灯。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](../../scripts/expression/room/client/together.mjs#L83)。来访者能否自己调灯，取决于[访客权限和物件状态](../../scripts/expression/room/scene/visit-actions.mjs#L61)。
