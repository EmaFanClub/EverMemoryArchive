# World：观察、行动与回执

她说「我把阅读灯调暗了」，你再看时灯还是亮的。要知道发生了什么，先看她有没有请求调灯，再看灯的状态是否真的改变。同样，她在房间里说「我去群里告诉大家」，也不能据此在 QQ 聊天记录里添一句话。

**World 是角色能观察和影响的环境。** 角色决定想做什么，世界按当时的条件执行并回报结果。房间里的一盏灯和 QQ 群里的一条消息，分别由不同的世界确认。

## 世界与适配器

角色居住的家是 EMA 内建的一个世界，代码中称为 **HD0**，注册标识是 `hd0`。Room 是访客看见和操作这个居住场景的界面。访客关掉 Room，家里的时间仍在走。

适配器把每个世界的具体规则接入 EMA。居住场景的适配器 [`HD0World`](../../packages/ema/runtime/hd0/world.mjs) 自己维护物件和时间；[`QQBotWorld`](../../packages/ema-world-qqbot/src/world.ts) 接收平台事件，向 QQ 提交消息；视频适配器 [`BilibiliWorld`](../../packages/ema-world-bilibili/src/world.ts) 可以取回画面或声音。它们都由 [WorldHub](../../packages/ema/src/world-hub.ts) 统一登记。

[插件声明](../../packages/use-ema/src/world-contract.ts)列出可提供的能力，[`boot`](../../packages/use-ema/src/world-main.ts) 实际挂载的适配器才出现在工坊的 `server.activeWorlds`。内建的居住场景不必出现在插件清单里；`ema world ls` 中标为 `UseEma` 的是宿主处理的路由，不是另一个世界或进程。适配器已挂载也不等于外部平台已连通，QQ 连接另看 `live.qqbot.gatewayState`。

跨世界读取也有边界。例如，房间想让窗外的光照跟着现实变化，须经 [`WorldProcess.bindRoom`](../../packages/use-ema/src/world-client.ts) 申请相应字段，由 [`WorldAccess`](../../packages/ema/src/world-access.ts) 核对授权。发现了数据来源，不代表已经获准读取，更不能据此声称读到了什么。

## 三种交谈的实际入口

在工坊改设置、看预算，是管理操作。给她写一句话，才是通过网页和她交谈。和在 Room 里当面说话、在 QQ 群里发消息一样，这句话有自己的来处，答复也应该回到原处。

| 交谈发生在哪里 | 现在怎样交给角色 | 结果在哪里确认 |
| --- | --- | --- |
| 工坊网页私聊 | [网页](../../packages/use-ema/workbenches/ema/ui/src/chat.ts#L158)把文字发到 `/persona/chat`。宿主直接调用 [`sendPersonaChatMessage`](../../packages/use-ema/src/studio-chat.ts) | 宿主写入角色的对话记录，网页用[返回的记录](../../packages/use-ema/workbenches/ema/ui/src/chat.ts#L177)替换临时气泡 |
| Room 里说「把灯调暗些」 | [房间](../../packages/use-ema/src/index.ts#L291)把话、现场和回合编号交给 `/persona/chat/receipt`，[宿主](../../packages/use-ema/src/module.ts#L521)复用工坊的对话函数 | Room 可以按 `turnId` 找回已提交的答复。调灯是另外的[动作请求](../../scripts/expression/room/server/household.mjs#L27)，灯是否变暗以居住场景为准 |
| QQ 群里的正式来信 | [QQ 适配器](../../packages/ema-world-qqbot/src/world.ts#L816)先记录消息和回复窗口，再交给[宿主的来信队列](../../packages/use-ema/src/services/companion-runtime.ts#L347)按批次处理 | 原频道返回的有效消息 ID 才能确认回复已发出。写好一段话不算发送 |

三条路最终都按角色排队，由 [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 交给同一个 [Actor Session](actor.md)。访客若自己动手调灯，[操作](../../scripts/expression/room/server/household.mjs#L31)交给居住场景执行。她之后可能注意到灯变暗了，但没有人因此给她发了一句「调灯」。

**共用的是角色会话，尚未统一的是各个世界怎样接入。** QQ 来信保留了原来的世界和频道。工坊和 Room 的话由宿主直接接收，不经各自的消息适配器。工坊的 [`openTextWorld`](../../packages/use-ema/src/services/text-world.ts) 提供现场和可用动作，不负责收信。两边都[记作同一来源](../../packages/use-ema/src/studio-chat.ts#L106)：世界是 `studio`，频道是 `studio:chat`。仅看这两个字段，分不出访客是在房间里说的，还是在工坊里写的。

现有的 [`WebWorld`](../../packages/ema-world-web/src/world.ts) 是可选的共享网页聊天室，不是工坊私聊的接收端。它[收到消息](../../packages/ema-world-web/src/world.ts#L552)后可以交给本地队列，但托管环境[没有给它这份队列](../../packages/ema/src/world-hub.ts#L107)。反过来，[挂载它时](../../packages/use-ema/src/world-client.ts#L166)，工坊和 Room 的对话提交后，宿主会[尝试把双方非空正文](../../packages/use-ema/src/studio-chat.ts#L226)另记到[按角色命名的网页频道](../../packages/ema-world-web/src/world.ts#L900)。这份索引副本不能证明交谈来自该频道、已向那里投递，或已对公众可见。

## World 合流设计

**待审，未实施** 合流是让每句话带着真实出处进入同一个角色会话，不是给所有消息套用 QQ 的调度方式，也不增加消息总线或第二个 Actor。

**来源由各自的世界记录。** 工坊 WebUI 只把私聊当作来信，不含管理操作，也不借用 Web 共享聊天室。Room 是居住世界的视图，访客说话和动手调灯是两种事件。QQ 沿用现有适配器。各入口收到消息时，由适配器用 [`EmaInput`](../../packages/ema/src/interfaces.ts) 记下世界、频道、说话者、内容、时间和消息编号。来信可以合批，但不能像背景动静那样被筛掉。

**共用处理，分别确认。** 沿用现有的角色队列和前台会话。把来信处理内部的 [`receivedMessage`](../../packages/use-ema/src/services/world-dispatch.ts) 提取出来共用，提交时按原始输入入档，不先写成 `studio:chat` 再倒推来源。出处用来确定答复送往哪里，不用来切换角色或隔离记忆。

- 工坊同步取回答复。Room 也等当轮结果；断线后按 [`turnId`](../../packages/use-ema/src/services/turn-receipts.ts#L16) 回查，无声也能确认完成，不重播动作或语音。
- QQ 异步接收，[入队](../../packages/use-ema/src/services/companion-runtime.ts#L372)不等于已回复，发出仍以原频道的消息 ID 为凭。

默认不向 Web 频道再抄一份丢失来源的私聊。旧记录只读，不猜测或回填出处。

**迁移顺序。** 先让 Room 重试沿用[原有幂等键](../../packages/use-ema/src/module.ts#L510)（`studio:` 加项目标识，再配合 `turnId`），兼容回查旧消息对；再把来源记录、[近期召回](../../packages/ema/src/cognition/actor-memory.ts#L43)、[私聊配对](../../packages/ema/src/cognition/actor-memory.ts#L117)和[后台归档](../../packages/ema/src/cognition/actor-memory.ts#L73)的判断拆开，最后才切换新消息的来源。只改 `studio:chat` 这个字符串，Room 可能找不回已完成的答复，角色的经历也可能漏掉或归错。

**验收反例。** 同一句「调暗些」分别在工坊和 Room 说，记录要能分辨出处；访客自己调灯时，场景应当变化，聊天记录不应凭空多出第三句。

## 居住场景

每个打开的存档只有一份 [`Scene`](../../packages/ema/runtime/hd0/scene.mjs)。启动时宿主只把 [`worldCheckpoint`](../../packages/ema/runtime/hd0/checkpoint.mjs) 选出的现场状态交给它：书翻到哪一页、茶杯里有什么、动作进行到哪一步。角色对书的感想不在里面。Room 和[已绑定这个存档的 Studio 对话](../../packages/use-ema/src/services/text-world.ts)共用这处现场。

- **提出动作。** [`offers`](../../packages/ema/runtime/hd0/activity.mjs) 给出当前能做的事及对应物件。角色选一个标识，不能临时把目标换掉。Room 里的 [`roomAction`](../../packages/use-ema/src/services/room-turn.ts) 还区分直接动作、需要先停下手头活动的目标和等待同意的邀请。说「好」不能替对方确认。
- **按实况执行。** 你刚看到她可以泡茶，她却先拿起手机。即使位置和场景版本没变，旧菜单也可能过期。[`Scene.execute`](../../packages/ema/runtime/hd0/scene.mjs) 会复核设备占用，拒绝冲突的旧请求。她仍能说话，茶具空着时你也能给自己泡茶；访客的 `serve` 不要求她腾手。
- **等到完成。** 假如她放下手机后开始泡茶，刚开始时杯子仍是空的。世界自行推进耗时动作，完成后把结果送回宿主存档。关掉 Room、角色暂时不推理，都不妨碍这杯茶泡好。重新打开时看到的是[当前实况](../../packages/ema/runtime/hd0/frame.mjs)，不是把她说过的话演一遍。

## 观察与输入

世界发生了变化，适配器可以先记下来。哪些变化能成为这位角色的[感知](perception.md)，什么时候值得她停下来想一想，取决于实际接入的输入和[注意力](attention.md)。例如，[视频](../../packages/ema-world-bilibili/src/world-ingest.ts)和[内建频道](../../packages/ema/src/worlds/penguin-channel-world.ts)记录一件事，并不会自动唤醒托管角色。

假设群里有人分享了一段视频。QQ 收到的是链接。她另外选了 [看画面或听声音](../../packages/ema-world-bilibili/src/world-routes.ts#L79) 后，才有[视听结果](../../packages/ema-world-bilibili/src/media-sense.ts)可查：只取到标题不算看过画面，读到缓存也不说明此刻正在播放。现在还没有把这一次视听结果接成一段有起止时间的 Room 活动。房间里的「听唱片」是[场景内的动作](../../packages/ema/src/worlds/hd0-actions.ts)，不能拿来代替视频播放回执。

## QQ 来信经过哪里

群里有人说话，不一定会变成一条交给她处理的来信。没有有效回复窗口时，[观察桥](../../packages/ema-world-qqbot/src/observer-bridge.ts#L491)仍可能报告「已绑定的联系人在群里说话了」。宿主还要[核对联系人和共享授权](../../packages/use-ema/src/services/inbox-receipts.ts#L118)，这条线索本身不生成正式来信，也不打开回复窗口。

1. [`QQBotWorld.handleInboundEvent`](../../packages/ema-world-qqbot/src/world.ts) 识别来信和目的地，经[适配器的来信回调](../../packages/ema-world-qqbot/src/index.ts)交给宿主。宿主找到接收角色，把消息放入 [`SimpleEmaInputBatcher`](../../packages/ema/src/input-batcher.ts)。这时的 `handledByAgent` 只表示已接手。
2. [宿主](../../packages/use-ema/src/services/companion-runtime.ts)在批次就绪时复核接收者，按角色排队。[`worldTurn`](../../packages/use-ema/src/services/world-dispatch.ts) 把这批话交给同一角色的 [Actor Session](actor.md)，本次交谈的对象是原来的 QQ 频道。
3. 她可以不回。要回复，须实际调用 `ema world post`。对于已绑定共享访问、符合条件的来信，[`responseAccess`](../../packages/use-ema/src/services/inbox-receipts.ts) 还会核对这次来信和可用设备；睡眠中只有满足条件的床边手机可以用于这次回复。**回复 QQ 来信不要求访客先离开 Room。**

宿主持有唯一的托管输入队列，存放在 `world.dataDir/input-batcher.sqlite`。[`createWorldHubInstance`](../../packages/ema/src/world-hub.ts) 不另建队列。独立使用 SDK 时，只有调用方显式提供了队列，[`EmaCtx`](../../packages/ema/src/interfaces.ts) 才有 `inputBatcher`。

## 她什么时候能主动发 QQ

**她可以在家里主动发 QQ，但在房间里回应访客的这一轮，没有直接向群里发消息的设备选项。** 角色住在这个家里，访客通过 Room 来看她。主动联系的对象则是预先绑定的 QQ 群。访客的在场信号不能证明访客就是群里的某个人。

例如，访客说「也把这句话发到群里吧」。[房间对话](../../packages/use-ema/src/studio-chat.ts)可以产生台词和房间动作，却没有把这次请求转成 QQ 发送任务的操作，也不会替她排队稍后转发。来访、呼唤、身边有动静引起的短回合也不提供这个选项。**同一角色可以等到自己的时钟再次唤起她，在新的回合里决定是否联系。**

**发送授权决定她能往哪个群发消息，不决定她知道什么。** 她记得访客说过的话，不等于可以把原话转发给群里的人。换了说话对象，仍是[同一个角色](actor.md)接着思考。若出于安全要求必须隔离彼此的经历，应另建 Actor。

**当前实现还有一处限制。** [`ActorRuntime.observation`](../../packages/ema/runtime/actor/service.mjs) 只在常规定时回合检查主动联系的条件，正处理身边的变化时不提供 QQ 选项。有选项时，[`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 仍按目标群选取对话历史，不把房间的现场观察附给这次推理。这限制了她这一次能看到的材料，不是角色保持连续性的必要条件。

| 条件 | 对主动联系的作用 |
| --- | --- |
| 授权给谁 | [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts) 核对本机 `outside-grant.json` 绑定的角色实例；[`audienceFor`](../../packages/use-ema/src/services/qq-delivery.mjs) 核对角色、QQ 应用、频道与唯一的群。这项授权不能拿来选别的收件人 |
| 是否欢迎主动联系 | `initiative = "outgoing"` 在这条路径上告诉她「对方欢迎你主动来聊天」。这不是授权；没有这句提示也可能有设备选项 |
| 能用什么设备 | [`contactOptions`](../../packages/use-ema/src/services/qq-delivery.mjs) 只给当下可用的手机或电脑。例如她正在淋浴，即使已获授权、时间也合适，两项都没有 |

**把主动联系的时机与访客是否离开挂钩，是 EMA 的联系策略，不是房间的物理限制或 QQ 的协议要求。** 例如，上午十点，群已授权、手机也空着，只因访客还在 Room，默认策略就不给她这个选项。

- 默认要求 [Room 报告离开](../../scripts/expression/room/client/boot.mjs#L94)，且 [`Contact.signal`](../../packages/ema/runtime/actor/contact.mjs) 能核对同一访客最近的在场记录。切到后台、掉线或从未见过访客，都不算确认离开。
- [联系时段](../../packages/use-ema/src/services/qq-delivery.mjs#L110)限于离开后满 5 分钟、未满 24 小时，且是北京时间 09:00（含）至 22:00（不含）。授权里的 `anytime: true` 免去这两项要求，访客在线且空闲时也可能联系。
- 即使有 `anytime`，若 [Room 报忙](../../scripts/expression/room/client/contact.mjs#L82)，例如访客正在输入，仍不提供选项。上次通过设备主动联系已发送或结果不明时，下一次须至少隔 24 小时。

**有选项仍不等于能发出。** 推理受预算限制；提交时宿主还检查目标频道有无未答来信，并执行[安静时段、冷却和日限额](../../packages/ema/src/activities/scheduler.ts#L459)。网关还要在线，目标群若已明确拒绝主动发言，也不能发送。

QQ 适配器的[通用发送接口](../../packages/ema-world-qqbot/src/outbound.ts#L169)并不检查 Room 里有没有访客。它先尝试使用有效的 60 分钟回复窗口；没有窗口才要求显式主动发送，并受相应额度和平台权限约束。所以，即使是她自己想联系大家，适配器仍可能按窗口内的回复投递。

## 行动与回执

选了 `qq.phone` 或 `qq.computer`，`queued` 只说明收到草稿。[`outsideText`](../../packages/use-ema/src/services/qq-delivery.mjs) 检查格式、链接和敏感值，另有[私有原文检查](../../packages/ema/runtime/actor/reflection.mjs)。「我想在家看电影」不会因为「在家」被拒绝。

[本轮提交](../../packages/ema/runtime/actor/service.mjs#L330)后才开始用设备；本轮若已尝试过发帖，就不再通过设备发一次。居住场景负责[拿起、打开和使用凭据](../../packages/ema/runtime/hd0/device.mjs)，不决定收件人。[`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 等网关检查和会话快照返回后，再取最新设备凭据，复核授权、在场状态和时间。从开始使用到交出消息必须少于 30 秒。

- `cancelled`：使用设备期间收到新来信、授权或设备凭据失效，或投递端明确拦截。草稿不补发。
- `uncertain`：已交出，但没拿到可核验的确认。不能说一定没发出去，也不会自动重发。
- `sent`：发送成功的回执包含匹配频道和有效消息 ID。这不表示群成员已读。

对话发帖与设备主动发送各自确认。前者由 [`WorldPostLog`](../../packages/ema/src/cognition/world-posts.ts) 识别工具回执，再核对是否属于本次频道；后者等设备投递结果。两者都通过 [`appendConfirmedSpeech`](../../packages/use-ema/src/services/chat-session.ts) 去重写入[聊天记录](memory.md)。

**设备主动发送不因本地归档失败而补发。** 回复来信则还要看输入队列：同一频道的回执能让原批次在收尾时标记完成。若平台已确认，进程却在写入完成标记前崩溃，重启后[原批次仍可能重试](actor.md#一轮如何执行)。
