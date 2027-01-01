# World：观察、行动与回执

**World 说明眼下有什么、哪些事做得到，并为实际结果出具回执。** 居住世界在两次推理之间推进阅读和动作，外部频道由各自的平台更新。有书可读、有人来信，都是角色决定下一步时可以考虑的事实。

## 事件与来信

**发在共享频道里的消息，不一定是给角色的来信。** 一条消息可以发布在[某个频道](../../packages/ema-world/src/channel.ts#L82)，甚至被她看见，却没有交给她处理。

World 用 [`EmaInput`](../../packages/ema-world/src/interfaces.ts) 说明来自哪个世界和频道、谁在何时发了什么、事件编号是多少。工坊与 Room 私聊[直接排进角色的前台](../../plugins/use-ema/src/studio-chat.ts#L59)。[QQ](../../plugins/ema-world-qqbot/src/index.ts#L113) [转交来信](../../plugins/use-ema/src/world-main.ts#L98)后，宿主[核对收件角色](../../plugins/use-ema/src/services/companion-runtime.ts#L263)，再[投进 Actor 收件箱](../../plugins/use-ema/src/services/companion-runtime.ts#L283)。同一世界、同一频道写给同一角色的消息可[合为一批](storage.md#世界与适配器)。[取件时](../../plugins/use-ema/src/services/companion-runtime.ts#L199)再核实绑定，失效不转给别人。

**记录世界事件不等于自动发起回合。** 宿主启动世界时[不注入收件箱](../../packages/ema-world/src/world-hub.ts#L99)。Web、B 站和 Penguin 频道的可选入队调用不会在这里触发推理。灯光变暗是她可能[看见的变化](perception.md)，由[注意力](attention.md)判断何时处理。

**群聊按发言者署名。** 昵称可以是「12345」。只有编号而没有昵称时，[`worldSpeaker`](../../packages/ema-cognition/src/speaker.ts) 用世界、频道和发信人编号生成「访客·短码」；连编号也没有就称「对方」。署名不绑定跨世界账号，也不转移权限。

**谁收到了这句话，由接入方说明。** QQ 把私聊和群内提及[标成不同的收信方式](../../plugins/ema-world-qqbot/src/world.ts#L789)。宿主根据[收信方式与交谈对象](../../packages/ema-cognition/src/input-batcher.ts#L10)安排收件顺序，不解析 QQ 的事件名。迟到的表情原图按世界、频道和消息编号[补给仍在等候组批的消息](../../plugins/use-ema/src/services/companion-runtime.ts#L292)。若已组批，宿主仍可在处理原批时取到新图。补图不另造来信、不取消提醒，也不再次唤醒角色。

## HD0 与 Room

**常驻的是角色，住处是可选的 World。** 没有住处时，宿主的 [`ObservationClock`](../../packages/ema-penguin/src/observation.ts) 仍会唤起[角色的观察](../../packages/ema-actor/src/observation.ts#L218)，让她得知时间和世界通知，她可以按授权行动。此时没有虚构的房间、身体动作或物件状态。

世界插件经 `UseEmaPlugin.worlds` 提供可选的 [`residence`](../../plugins/use-ema/src/world-contract.ts#L144)。宿主在[装配时](../../plugins/use-ema/src/index.ts#L161)只接入唯一合格的住处；没有或同时有多个时，都不选房。换住处不换角色的时钟、会话和记忆，各处的[物理进度分开保存](storage.md#世界与适配器)。

**以 HD0 为例。** [ema-world-room-hd0](../../plugins/ema-world-room-hd0/README.md) 提供住处，[ema-world-room](../../plugins/ema-world-room/src/index.ts#L30) 是来访端。宿主从[已核验的入口](../../plugins/use-ema/src/index.ts#L337)加载住处，用 [viewer 声明](../../plugins/ema-world-room-hd0/src/index.ts#L12)核对来访端的登记编号和模块名。未声明 viewer 的旧 HD0 只[沿用原配对](../../plugins/use-ema/src/index.ts#L377)。其他来访端能访问已配对的远端住处，但不能借用[本机角色或天气授权](../../plugins/use-ema/src/children.ts#L87)。旧配对只通往原住处。[预览素材或「换房间」](boot.md#打开与关闭房间)只改变本机看到的场景，不会替伙伴搬家。

- **World 子进程。** [`createWorld`](../../plugins/ema-world-room-hd0/src/index.ts) 创建 [`HD0World`](../../plugins/ema-world-room-hd0/runtime/world.mjs)，为每份打开的存档维护一个 [`Scene`](../../plugins/ema-world-room-hd0/runtime/scene.mjs)。关掉来访窗口，住处仍推进阅读和已开始的动作。
- **Penguin 宿主。** `use-ema` 的 [`startActor`](../../plugins/use-ema/src/services/actor-host.ts) 启动观察时钟。HD0 的 [`ResidentRuntime`](../../plugins/ema-world-room-hd0/resident/service.mjs) 扩展这个时钟，把现场交给[同一个前台](actor.md#前台回合的状态机)，用 [`residentRoom`](../../plugins/ema-world-room-hd0/src/room-visit.ts) 管理与原页的互动。

[World](../../packages/ema-world/src/index.ts) 提供通用的[物件占用与交付](../../packages/ema-world/src/worlds/object-lifecycle.ts)。[调灯和泡茶等动作](../../plugins/ema-world-room-hd0/src/hd0-actions.ts)由 HD0 定义。角色记忆仍[识别 Room 私聊来源](../../packages/ema-world/src/settings.ts#L6)。

工坊气泡按[消息编号请求语音](../../plugins/ema-world-room/runtime/server/voice.mjs#L26)。Room 的[现场旁白](../../plugins/ema-world-room/runtime/server/voice.mjs#L37)另需驻端在 `~/work/org/ema/EverMemoryArchive/packages/` 下备有 `ema-penguin/dist/project.js` 和 `ema-cognition/dist/senses/minimax-tts.js`，并在默认项目配置 MiniMax TTS；仅装插件不够。

物件牵挂只认本场景的 `targets`。未提供时用 [`concerns.targets`](../../packages/ema-world/src/cognition/lingering.ts#L19)，仍可显式填入这个 Set，默认留空。HD0 从[动作效果](../../plugins/ema-world-room-hd0/src/resident.ts#L26)取出灯、茶具等目标，[只交给自己的场景](../../plugins/ema-world-room-hd0/resident/reading-awareness.mjs#L10)。书与地点不需要物件表。

## 行动与回执

**你在工坊请怜调暗灯。** 她回了句「好」，灯可能还亮着。

**调灯。** 怜可以问 `room` 此刻有哪些[不必指定物件的动作](../../plugins/ema-world-room-hd0/runtime/home.mjs#L80)，用 `inspect` 查看现场，指定 `lamp` 只查这盏灯。也能直接[请求调暗](#http:现场行动与回忆)。工坊文字私聊每轮[只接受一次改变现场的请求](../../packages/ema-world/src/world-state.ts#L133)，前后都能查。[当前绑定的住处](../../plugins/use-ema/src/services/text-world.ts#L8)会[复核现场和操作条件](../../plugins/ema-world-room-hd0/runtime/home.mjs#L108)。没拿到确认也不重发。

`started` 表示已经动手。HD0 在[动作完成](../../plugins/ema-world-room-hd0/src/resident.ts#L295)时才调低亮度，中途取消就不调。对话结束、关掉 Room 都不妨碍仍在运行的住处[送回结果](boot.md#现场变化与动作回执)。

**来访。** [只看房间](perception.md#只看与来访)不会让怜知道你来了。你可以按 `E` 叫她一声，也可以开始来访。你喝了口茶，住处能确认杯里少了多少。怜可能知道你正在喝茶；只有你[在近旁持续共享](perception.md#现场与见证)，她才可能把这次水量变化和你联系起来。关掉共享会撤回尚未交给她的见闻。你愿意聊天，房间仍会[拦下未经你同意的拥抱](perception.md#交谈与原位动作)。你叫停，原页就立即中断接触。

在配对房间点[「挪这本书」](../../plugins/ema-world-room/runtime/scene/rain-orbit.mjs#L175)→「放床头柜」，不必先来访，也不必有使用茶具的权限。住处核对[书架能否操作、书能否搬动、目的地有没有空位](../../plugins/ema-world-room-hd0/src/hd0-view.ts#L119)，[实际放好](../../plugins/ema-world-room-hd0/runtime/reading-habitat.mjs#L300)才算成功。怜后来发现[原处少了本书](../../plugins/ema-world-room-hd0/tests/reading-attention.check.mjs#L207)，不能凭此判断谁把它拿去了哪里。

**Room 私聊。** 附带现场时，[房间工具](../../plugins/ema-world-room-hd0/src/room-turn.ts#L89)才列出本次能看的对象。怜若选择调灯，只有原页能按[本轮选定的操作](../../plugins/ema-world-room/runtime/server/access.ts#L47)请求一次。[独立前台房间](../../plugins/ema-world-room/workbenches/room/ui/hd0-entry.mjs#L33)里的操作不改变后台住处。

工坊和 Room 私聊将 [`post`](#http:角色的对外发言) 的多段正文[合成一句台词](../../packages/ema-actor/src/world.ts#L68)，[提交](actor.md#提交与回执)后由客户端决定是否朗读。同一次答复选定的身体动作不能再换，[视线](../../plugins/ema-world-room-hd0/src/room-turn.ts#L104)可以更新。[分步交付](../../plugins/ema-world-room/runtime/server/studio.mjs#L215)时，动作可能先于台词出现。断线后[按原编号查回文字](storage.md#私聊回执与重试)，不重播动作或语音。

私聊和观察用[同一套动作](../../plugins/ema-world-room/runtime/scene/companionship.mjs#L138)，表情和身体动作可以并行。点头[排上了](../../plugins/ema-world-room-hd0/src/room-turn.ts#L118)还不算做完，当面的台词和动作由[原页分别确认](perception.md#回应与呈现)。获准记录的[私聊动作结果](../../plugins/ema-world-room/runtime/server/access.ts#L84)按住客[收到时的本地时间](../../plugins/ema-world-room-hd0/resident/service.mjs#L412)入账，同一编号只记一次。

她要[停下游戏去沙发](../../plugins/ema-world-room/runtime/tests/goal-progress.test.mjs#L182)，得等结束游戏的回执和现场变化[互相印证](../../plugins/ema-world-room/runtime/scene/intent.mjs#L71)，再看能不能去。结束游戏不等于已经到座。

**关掉 Room 后，怜仍能自己行动。** 她可以在一次[观察](../../plugins/ema-world-room-hd0/resident/service.mjs#L244)里走到桌旁[接着泡茶](../../plugins/use-ema/tests/actor-observation.spec.ts#L421)。查进度看[原动作的回执](../../plugins/ema-world-room-hd0/resident/service.mjs#L302)，不用再泡一壶。她[翻到下一页](../../plugins/ema-world-room-hd0/runtime/reading-habitat.mjs#L244)只是开始读，[视线移到页末](../../plugins/ema-world-room-hd0/runtime/activity.mjs#L195)才算读完这一页。

她走到桌旁却没能打开在线书架，随后回答超时。[Room 轨迹](../../plugins/ema-world-room/runtime/tests/trajectory.test.mjs#L128)仍会分别显示[移动成功、查书失败](../../plugins/ema-world-room-hd0/tests/memory-receipts.check.mjs#L128)。超时是整轮的结局，不改写已经发生的事。回执可成为[近期经历](memory.md#当前覆盖)，[下次观察](attention.md#调度与恢复)另按活动进度安排。

## 世界与适配器

**打开 VRChat 和接入 World 是两件事。** 在本机启用 [ema-world-vrc](../../plugins/ema-world-vrc/src/index.ts) 后，点击工坊的[「一起去 VRChat」](../../plugins/ema-studio/studio/vrc-door.ts#L42)，再次确认才会请求启动桌面客户端，不会自动登录或进房。另设 `EMA_VRC_AGENT_ID` 才提供[只读状态查询](../../plugins/ema-world-vrc/src/vrc.ts#L68)。

**一个 [`here`](actor.md#任务与回复) 对应角色本轮可访问的世界。** 只传 `here` 得到世界名，加上 `world` 才能问该处的用法。[安装适配器](boot.md#挂载与运行状态)或[注册 HTTP 路由](../../packages/ema-world/src/world-hub.ts#L89)本身不授予角色操作权。[`WorldCaller`](../../packages/ema-world/src/interfaces.ts) 说明这一次操作由谁发起；请求里的 `actor`、`actorId` 是标识，不是角色会话或授权凭据。

**接入来信世界的动作。** 插件在 `start(ctx)` 中用 `ctx.actions` [登记动作](../../packages/ema-world/src/world-actions.ts#L130)并[绑定执行者](../../packages/ema-world/src/world-actions.ts#L103)。只有[原世界、原频道](../../plugins/use-ema/src/services/world-dispatch.ts#L169)与[收件角色绑定](../../plugins/use-ema/src/services/companion-runtime.ts#L238)都有效，来信回合才可用 `act` 查询[当前可选的动作编号](../../plugins/use-ema/src/world-main.ts#L155)。只列出动作不算交接。按编号执行，不传额外参数。[执行前复核绑定](../../plugins/use-ema/src/services/companion-runtime.ts#L250)，[同一调用不能重放](actor.md#提交与回执)。行动和回复可以在同一轮发生，发言权限另行核对。

**私聊与共享频道分开。** 工坊里给老师 [Ema](boot.md#工坊里的对话)的消息留在管理会话；伙伴私聊的来源是 `webui:chat`，Room 交谈的来源是 `hd0:room`。私聊没附有效现场时，[只送文字](../../plugins/use-ema/src/studio-chat.ts#L108)，不改走工坊的私有操作通道。主动提交给私聊的现场和[来访时持续分享的见闻](perception.md#只看与来访)分别核对。

可选的 Web 聊天室把[收到输入](../../plugins/ema-world-web/src/web-routes.ts#L390)和[发布消息](../../plugins/ema-world-web/src/world.ts#L675)分开。`/world/web/input` 成功只表示收件。[会话历史](../../plugins/ema-world-web/src/web-routes.ts#L462)只列已发布的事件。断线后带上 [`lastEventId`](../../plugins/ema-world-web/src/web-routes.ts#L491) 重连，订阅会[补发该序号之后仍有记录的事件](../../plugins/ema-world-web/src/world.ts#L762)，不补心跳。

工坊里填写的 [Web 频道](../../plugins/ema-world-web/src/config.ts#L18)只给 [`ema world post`](../../packages/ema/src/cli/world-commands.ts#L425) 提供默认值，不影响伙伴私聊，也不授予发言权。默认宿主不会把聊天室或 [Penguin Channel](../../packages/ema-penguin/src/channel-world.ts#L81) 的帖子自动交给伙伴。

有些接入只提供观察，例如居住世界经[授权](../../packages/ema-world/src/world-access.ts)读取[当地天气](../../plugins/ema-world-real/src/index.ts)。只有独立配对的 Room 对话另获[取景](../../plugins/ema-world-room-hd0/src/private-lens.ts#L72)许可时，才可使用 `sight`。托管角色即使暂停或离线，也[不能借此取得画面](../../plugins/use-ema/src/studio-chat.ts#L91)。任一方睡觉、洗漱或淋浴等[私密活动](../../plugins/ema-world-room-hd0/src/hd0-actions.ts#L256)期间暂停取景。查询 `sight` 只得到方向、目标和可看的细节。她可以看向前方，也可以对准指定目标。每轮只有[一次实际取景机会](../../packages/ema-world/src/cognition/conversation-sight.ts#L74)。成功后可用 [`keepPhoto`](../../packages/ema-world/src/cognition/conversation-sight.ts#L67) 请求在本机留一张脱敏照片，`requested` 不等于已经保存。

来信附上 B 站视频时，`bilibili` 可以[列出本批可用的链接](../../plugins/ema-world-bilibili/src/media.ts#L48)。`inspect` 查看简介和评论，`watch` 看抽样画面，`listen` 听音频片段。`args.url` 只接受本批的标准 BV 链接或它列出的规范地址，不跟随短链，不切换分 P。

[没有标题也可以读到简介或评论](../../plugins/use-ema/tests/media-inspection.spec.ts#L34)。只取得元数据时，不能算[看过画面](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L738)或[听过音频](../../plugins/ema-world-bilibili/src/world-auth-media.ts#L906)。感知只描述[实际取得的视频帧](../../plugins/ema-world-bilibili/src/media-sense.ts#L654)或[实际取样的音频片段](../../plugins/ema-world-bilibili/src/media-sense.ts#L967)，注明帧数或起止秒数。如何评价、是否分享由她决定。

## 公共书架

**内容来自公开来源，伙伴之间不共用目录和翻阅记录。** 为伙伴[开通 `public_shelf` 并配置来源](../../packages/ema-world/src/reading/discovery.ts#L177)后，她能在[没有现场交谈和访客见闻的常规观察](../../plugins/use-ema/src/services/actor-host.ts#L148)或[收到绑定频道的普通来信](../../plugins/use-ema/src/services/world-dispatch.ts#L173)时翻阅，不需要主动发信权。[订阅或推荐](../../plugins/use-ema/tests/shared-identity.spec.ts#L260)不会立即抓取内容，首次查询可能还是空的。

读到页末，她想知道候鸟怎样在夜间辨认方向。`act({here, world: "shelf", action: "list", args: {q: "候鸟"}})` 在[来源、标题、作者和分类](../../packages/ema-world/src/reading/discovery.ts#L222)里查找，按在架顺序列出匹配项，不附正文。你的[建议另列](../../plugins/use-ema/tests/reading.spec.ts#L81)，不替她挑选。

她选中《候鸟夜航》，用这一条的 `item` 调用 `act({here, world: "shelf", action: "open", args: {item}})`。**下次可以沿用 `item`**，但即使会话没变，也要换成[本轮的 `here`](../../plugins/use-ema/tests/world-reading.spec.ts#L158)。 World 复核角色实例和[浏览范围](../../packages/ema-world/src/reading/places.ts#L75)，只交回[仍在架的原摘录](../../packages/ema-world/src/reading/discovery.ts#L213)，不会用同一网址的新内容顶替。

查询目录不算翻阅。翻开摘录时，World 尝试记下时间。[再次翻开同一份摘录](../../plugins/use-ema/tests/reading.spec.ts#L296)时，要有更早的[翻阅记录](storage.md#角色正本与整理)可核对，才算重读。即使记录暂时写不进去，书架仍可[交回摘录](../../plugins/use-ema/tests/reading.spec.ts#L315)。翻开不代表读完全文、喜欢或分享过。

**暂停自主活动和撤销阅读授权不同。** 暂停后，她收到同频道来信仍可查有效缓存。即使[来源暂时离线](../../plugins/use-ema/tests/world-reading.spec.ts#L168)，未过期的摘录也能打开。若暂停该来源、撤销授权或[摘录过期](../../plugins/use-ema/tests/reading.spec.ts#L197)，她就不能再用原标识打开它。

伙伴在线时，World 借观察或来信[在后台刷新](../../packages/ema-world/src/reading/discovery.ts#L136)，前台不等，刷新也不唤醒她。每次[只查一个到期来源，同一来源至少间隔两小时](../../packages/ema-world/src/reading/discovery.ts#L81)。抓取失败保留有效缓存，写入前复核[原绑定](../../packages/ema-world/src/reading/discovery.ts#L203)和[来源授权](../../packages/ema-world/src/reading/discovery.ts#L105)。只有[这类常规观察](../../plugins/use-ema/src/services/actor-context.ts#L207)收到[及时回报](../../plugins/use-ema/tests/actor-observation.spec.ts#L496)，才提示「公共书架有可读摘录」。有提示不代表刚有更新，没提示不代表书架为空。

## QQ 来信与主动联系

QQ 群消息和私聊优先按[频道绑定](../../plugins/ema-world-qqbot/src/world-helpers.ts#L132)交给角色。有效回复窗口内，[观察桥](../../plugins/ema-world-qqbot/src/observer-bridge.ts#L477)也能转交[没有再次 @ 她的群内发言](../../packages/ema-cognition/src/world-turn.ts#L142)，是否接话由她决定。[暂存结束](../../plugins/ema-world-qqbot/src/observer-bridge.ts#L619)和[排到前台、补齐附件后](../../plugins/use-ema/src/services/companion-runtime.ts#L215)都要复核收件人。改绑后的新角色不会收到原来那批消息。[官方接口与观察桥能对应到同一群、同一联系人](../../plugins/ema-world-qqbot/src/config.ts#L182)时，[共享授权](../../plugins/use-ema/src/services/inbox-receipts.ts#L20)可提供消息条数，不交出正文，也不另开回复窗口。

[收到 QQ 来信时](../../plugins/use-ema/src/services/actor-context.ts#L190)，[在线且绑定有效](../../plugins/use-ema/src/services/actor-host.ts#L250)的角色可从[本机端口](../../plugins/ema-world-room-hd0/resident/managed.mjs#L60)现取[当前活动](../../packages/ema-cognition/src/context-perception.ts#L35)，例如正在读的书和页码。这类快照如果已经超过两分钟，不再作为当下活动带入；这不是[房间实况](boot.md#打开与关闭房间)的断线条件。是否提起由她决定，发来消息的人并不因此能查看房间。

**回复原频道。** `to` 是本轮回复对象的临时引用，不是群号。只有[回复 QQ 且住处提供设备操作](../../plugins/use-ema/src/services/qq-screen.ts#L22)时才检查身体状态，[暂时取不到现场](../../plugins/use-ema/src/services/qq-screen.ts#L25)不能绕过检查。没有住处、住处不提供设备操作或回复其他世界时，仍[按频道授权回复](../../plugins/use-ema/src/services/qq-screen.ts#L34)。

在 HD0 绑定共享访问时，World [优先沿用手边仍获准的设备](../../plugins/use-ema/src/services/qq-screen.ts#L81)，否则按现场顺序取第一台可用设备。清醒时没有可用设备就[不提供该回复对象](../../plugins/use-ema/src/services/world-dispatch.ts#L167)。取消投递时，[只释放这次尚未发出的设备占用](../../plugins/ema-world-room-hd0/runtime/device.mjs#L66)。睡眠中只能[临时拿起床边手机](../../plugins/use-ema/src/services/qq-screen.ts#L122)回复来信。宿主按[这次拿起手机的时间](../../plugins/ema-world-room-hd0/resident/continuity.mjs#L76)等待，发送前再确认[设备已经就绪](../../plugins/use-ema/src/services/qq-screen.ts#L142)。[上次拿过手机](storage.md#世界与适配器)不代表此刻可以用。

**主动联系。** [常规观察](attention.md#观察范围与联系权限)时，没有住处也可按授权[直接选择 QQ 群](../../plugins/ema-world-qqbot/src/delivery.ts#L87)。在 HD0，来访者和群友是[不同的发言目标](../../plugins/use-ema/tests/actor-mcp-session.spec.ts#L149)，[手机和电脑](../../plugins/ema-world-room-hd0/resident/contact.mjs#L28)各自[绑定到对应的 `to`](../../packages/ema-actor/src/observation.ts#L201)。草稿只写[「嗯」](../../plugins/ema-world-room-hd0/tests/delivery.check.mjs#L12)也可以，但不能为空，投递前仍须核对[隐私内容](../../plugins/ema-world-qqbot/src/delivery.ts#L9)和下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](../../plugins/use-ema/src/services/actor-host.ts#L402)绑定角色实例，[接收方](../../plugins/ema-world-qqbot/src/pin.ts#L31)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含）。在 HD0 还要[确认访客离开](perception.md#时效与断线)满 5 分钟、未满 24 小时。`anytime: true` 只免去[这两项要求](../../plugins/ema-world-qqbot/src/delivery.ts#L70) |
| 忙碌与间隔 | HD0 住户睡觉或访客[已表明忙碌](../../plugins/ema-world-room-hd0/resident/contact.mjs#L24)时，即使开了 `anytime` 也不能主动联系。无论有无住处，上次发送已确认或结果不明，须间隔至少 24 小时 |
| 发送 | HD0 只用当下空闲的[手机或电脑](../../plugins/ema-world-room-hd0/runtime/device.mjs#L44)，交出前[核对设备凭据](../../plugins/ema-world-room-hd0/resident/contact.mjs#L53)。所有发送都要[复核授权、网关和时机](../../plugins/ema-world-qqbot/src/delivery.ts#L120)，从开始投递到交出消息须少于 30 秒。仍受[待答来信](../../plugins/use-ema/src/services/companion-runtime.ts#L303)、[指定路线](../../packages/ema-action/src/delivery-store.ts#L149)和[静默时段、冷却与日限额](../../packages/ema-action/src/quiet-policy.ts#L88)约束 |

[QQ 发送接口](../../plugins/ema-world-qqbot/src/outbound.ts#L174)优先使用[被动回复窗口](../../plugins/ema-world-qqbot/src/world.ts#L58)，每条群内 @ 消息或私聊来信可在一小时内回复至多五次。旁听到的群内发言不延长窗口。窗口外[不能发送语音](../../plugins/ema-world-qqbot/src/outbound.ts#L177)，主动发言还须有相应的额度和权限。平台拒绝主动发言时，管理员可在[连接状态](../../plugins/ema-world-qqbot/src/world.ts#L359)查看原因。

**查看窗口不占用回复次数。** 宿主在查询前后[核对原配对和在线角色](../../plugins/use-ema/src/services/inbox-receipts.ts#L58)，由 [QQ 插件](../../plugins/ema-world-qqbot/src/contact.ts#L38)查询当前频道。只返回 `open`、`closed` 或 `unknown`。离线、授权失效或配对变化时不能判断，不等于窗口已关闭。

**平台确认发送，不代表对方已读。** [`postWorldMessages`](../../packages/ema-world/src/world-post.ts) 请求发送，[`sendWorldMessages`](../../packages/ema-action/src/receipts.ts) 按原频道的消息编号[逐条确认](../../packages/ema-action/src/receipts.ts#L13)。每条[确认的发言](../../packages/ema-actor/src/actions.ts#L131)立即入档。连发时若[同频道已有新来信](../../packages/ema-world/src/world-post.ts#L32)，就不再发余下的消息。`ok` 表示至少发出一条，`sentCount` 等于 `totalCount` 才是全部发出。

QQ 直接连发时，只让[同一频道实际收到的新消息](../../plugins/ema-world-qqbot/src/world-routes.ts#L232)打断这一批。另一个群的来信、已识别的重复副本和只作背景的片段都不算。[本地日志写入结果](../../plugins/ema-world-qqbot/src/outbound.ts#L318)单列记录，不推翻平台确认，也不触发重发。

**没有邀请授权也能正常交谈。** 只有[启用相应记忆](../../plugins/use-ema/src/services/actor-context.ts#L137)且[授权有效](../../plugins/use-ema/src/services/shared-turn.ts#L29)时，`invitation` 才能列出[可约的活动、时段和邀请](../../packages/ema-world/src/contact.ts#L115)。群里的 `offer` 与 `withdraw` 等回合提交成功且有[原频道的发言确认](../../plugins/use-ema/src/services/world-dispatch.ts#L46)后才生效。有了新来信，才可用 [`answer`](../../packages/ema-world/src/contact.ts#L137) 记下对方的回应。私聊只能更正[本轮可见的邀请](../../packages/ema-world/src/contact.ts#L104)，更正不传回原群。记录不会替人答应或到点自动发消息。

设备接下草稿只表示排队（[`queued`](../../packages/ema-actor/src/observation.ts#L210)）。[本地日限额已满](../../plugins/ema-world-qqbot/src/outbound.ts#L194)等明确拦截算取消（`cancelled`），不占联系间隔；拿到[原频道的有效消息编号](../../plugins/ema-world-qqbot/src/delivery.ts#L47)才算发出（`sent`）；交出后回执丢失或对不上则结果不明（`uncertain`），按一次尝试计。取消和结果不明都不自动补发。

角色[打开或使用设备](../../plugins/ema-world-room-hd0/src/hd0-actions.ts#L33)时，暂时不能调灯。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](../../plugins/ema-world-room/runtime/client/together.mjs#L77)。来访者能否自己调灯，取决于[访客权限和物件状态](../../plugins/ema-world-room/runtime/scene/visit-actions.mjs#L61)。
