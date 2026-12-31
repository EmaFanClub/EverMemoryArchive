# 感知：Room 里的来访与见闻

**你可以让怜看见你在读书，却不想被打扰。也可以只叫她一声，不告诉她你在做什么。**

## 只看与来访

[打开配对房间](../../packages/ema-world-room/runtime/client/page.ts#L47)时，你看得见怜，她还不知道你来了。看轨迹、开菜单、写草稿都不算来访。只读房间没有互动入口。

[配对房间](boot.md#打开与关闭房间)开放来访时，按 `C` →「实况与调试」→[「来访设置」](../../packages/ema-world-room/runtime/client/visit.mjs#L17)，选好后点「开始来访」。走动、选座、用茶具或发送附带现场的私聊也能开始来访。[私聊附什么](../../packages/ema-world-room/runtime/client/visit.mjs#L10)看发送前的提示：关闭「共享现场」只发文字，附一次现场也不代表持续共享。

## 现场与见证

你开始互动的这一页（原页）在本机判断[距离和座位](../../packages/ema-world-room/runtime/client/page.ts#L90)，不传坐标或镜头。共享[当前活动](../../packages/ema-world-room/runtime/scene/visit-actions.mjs#L138)时，怜能知道你在近旁读书，看不到书页正文。另获许可的[天气类别](../../packages/ema-world-room/runtime/server/access.ts#L154)只在近旁共享时可见。

**知道你在喝茶，不等于看见你喝了这一口。** 开了[同室共享](../../packages/ema-world-room-hd0/src/hd0-actions.ts#L208)，怜隔着房间也可能知道你正在喝茶。喝掉多少由[住处](world.md#行动与回执)确认。只有你从动手到确认一直在近旁共享，怜才可能把[这次水量变化](../../packages/ema-world-room-hd0/src/room-actor.ts#L169)和你联系起来。

只要能用茶具、杯里有茶，不开共享也能喝。怜单看杯里[少了茶](../../packages/ema-world-room-hd0/runtime/dwelling.mjs#L62)，不知道是谁喝的。喝完关掉共享，会撤回还没交给她的见闻，重开也补不上。若她已经看见，你也一直愿意听，她仍可以开口。

## 交谈与原位动作

只开「允许主动搭话」，怜可以先开口，却[得不到你的位置和活动说明](../../packages/ema-world-room-hd0/src/room-actor.ts#L88)。开了「允许主动动作」，还要看她当下能做什么。她[手里拿着书](../../packages/ema-world-room-hd0/src/hd0-actions.ts#L51)，可以点头，不能直接挥手。

**愿意聊天，不等于愿意被碰。** 没有接触许可，[房间服务会拦下拥抱](../../packages/ema-world-room/runtime/server/access.ts#L97)。在私聊里提交「放开我」，[原页立即叫停](../../packages/ema-world-room/runtime/client/boot.mjs#L633)并阻止再次接触，不等消息送达。附带现场说[「可以靠近了」](../../packages/ema-world-room/runtime/scene/affection.mjs#L161)只解除暂停。

[原页分别核对](../../packages/ema-world-room-hd0/src/room.ts#L58)你是否一直愿意听、是否一直允许这项动作。你在近旁换了座，刚才的见闻和要说的话可以保留，原位的动作却不能跟过来。勾选「暂时忙」或在打开的输入框里留着[草稿](../../packages/ema-world-room/runtime/client/boot.mjs#L91)，主动搭话和动作都暂停，共享照常。重新允许后，先前被拦下的回应不会补演。

在输入框外按 `E` [叫她一声](../../packages/ema-world-room/runtime/client/page.ts#L194)，不必来访。怜对[最新这一声](../../packages/ema-world-room-hd0/src/room.ts#L70)至多答一句，也可以不答。呼唤不解除忙碌，也不代表你愿意让她继续搭话。

## 回应与呈现

怜想边点头边问「还要添点吗？」**[原页分别确认](../../packages/ema-world-room/runtime/client/page.ts#L244)台词和动作。** 台词要[完整显示](../../packages/ema-world-room/runtime/client/duplex.mjs#L97)，这不证明你读到或听见。点头要[实际画出来](../../packages/ema-world-room/runtime/scene/receipts.ts#L88)并完成。只显示了台词，就只能确认台词。

点头等动作另获[记录许可](../../packages/ema-world-room/runtime/start.mjs#L100)才入账。[当面台词、看你一眼和侧耳听](../../packages/ema-world-room-hd0/resident/service.mjs#L468)不需要这项额外许可。

## 时效与断线

原页在前台、连接正常，静坐再久也不会自动结束来访。你走远或怜离开原位，尚未交给她的[近旁见闻](../../packages/ema-world-room-hd0/src/room-actor.ts#L56)就会撤回，即使你们仍在同室共享。

**另一页不能替原页作证。** 只看实况不会接手。[新页开始互动](boot.md#打开与关闭房间)后，原页退回只看。失焦、切到后台或断线也结束互动。旧连接[未确认的回应](../../packages/ema-world-room-hd0/src/room-actor.ts#L61)不算成功或失败，不转交、不重放。回到前台或重连先恢复只看。

断线不是告别。点「离开」仍能看房间。只有获准同室共享且当时正在共享，才记为[明确离开](../../packages/ema-world-room-hd0/resident/service.mjs#L493)，再次来访或呼唤就清除这条记录。这会影响[主动联系群友](world.md#qq-来信与主动联系)的时机。

## 交给注意力的事实

倒茶、喝茶、再喝一口可以[一起看](../../packages/ema/src/cognition/world-attention.ts#L135)。喝空又泡满，前一杯喝过的事实还在，新茶却不是她刚递给你的那一杯。[注意力](attention.md#常规观察与短判断)安排何时想一想，添不添茶由怜决定。

[明确发给她的话](world.md#事件与来信)直接作为来信交到前台。获准旁听的群聊只是背景；只有[通知](../../packages/use-ema/src/services/inbox-receipts.ts#L78)时，她知道的是[消息条数](../../packages/ema-world-room-hd0/resident/service.mjs#L295)，不是正文。

## 现场与主动阅读

坐在身旁不算共读。对方须[答应这次邀请](../../packages/ema-world-room/runtime/scene/consent.ts#L41)，两人[按约到座](../../packages/ema-world-room/runtime/server/access.ts#L67)、摊开同一册才算。[翻页不影响邀请](../../packages/ema-world-room/runtime/scene/consent.ts#L10)，换书、换位或谢绝就不能沿用。

你的到访和呼唤不替怜翻页。她读到哪里看[住处的进度](attention.md#调度与恢复)，去[公共书架](world.md#公共书架)查目录、翻阅或分享也由她自己选。
