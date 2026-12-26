# World：观察、行动与回执

**World 维护一部分随时间变化的事实，决定角色能观察什么、能做什么，并确认行动的结果。** 居住世界自行推进阅读和动作，外部频道由各自的平台更新。角色依据这些事实决定如何回应。

## 事件与来信

**发布一条消息、观察到它、把它交给角色，是三件不同的事。** 共享频道里已经出现的消息，角色未必看过；即使看过，也未必是写给她的。

交谈是有明确来处和对象的事件。[`EmaInput`](../../packages/ema/src/interfaces.ts) 记录世界、频道、事件编号，以及谁在何时说了什么。宿主核对接收角色，把来信排进她的[前台会话](actor.md)。频道来信的编号只在各自的世界内唯一。[队列保留记录期间](storage.md#世界与适配器)，同一世界的同号来信只接收一次，[不同世界的同号消息](../../packages/ema/tests/input-batcher.spec.ts#L10)也不会互相覆盖。

例如，「把阅读灯调暗些」是来信，不必等到下一次观察。灯光变暗是另一件事。角色能看见这次变化，[感知](perception.md)才有依据记录它，再由[注意力](attention.md)决定何时处理。

## 行动与回执

**来信的出处和行动的去处可以不同。** 角色居住的家叫 HD0，Room 是来访者观察和操作它的客户端。每个打开的存档只有一份[现场](../../packages/ema/runtime/hd0/scene.mjs)。[网页私聊](../../packages/use-ema/src/services/text-world.ts)绑定这处现场后，角色可以应私聊中的请求，调暗来访者在 Room 里看见的那盏灯。

1. **选择。** 阅读灯现在开在最亮的一档。现场给出[调暗和关灯](../../packages/ema/src/worlds/resident.ts#L108)两种操作，角色决定是否动手。
2. **执行。** 角色选择调暗后，居住世界[核对现场版本和可用操作](../../packages/ema/src/world-state.ts#L195)，条件仍满足才开始调灯。若来访者已在 Room 里把灯调暗，原来的操作就过期了。
3. **确认。** 调灯开始时，灯仍在最亮的一档。[动作完成](../../packages/ema/src/worlds/resident.ts#L283)后，灯光才变为微亮。即使这轮对话已经结束、Room 已关闭，运行中的[居住世界](../../packages/ema/runtime/hd0/world.mjs#L65)仍会推进动作，送回结果。

每项结果由实际发生的地方确认。场景确认动作完成，客户端确认台词展示，目标频道确认消息发出。断线后用原回合编号[查回 Room 答复](../../scripts/expression/room/server/studio.mjs#L300)，只能确认这轮留下了什么答复，包括空回复。回查不会重播动作或语音。

## 世界与适配器

[适配器](boot.md#挂载与运行状态)把各处的观察和操作接入 EMA。能读取、发布或订阅内容，不等于宿主会把内容作为来信交给角色。

**Web 交谈可以面向指定角色，也可以面向共享频道。** 工坊是 Penguin 中管理 EMA 角色的工作台。从私聊面板发出的话由宿主[交给指定角色](../../packages/use-ema/src/studio-chat.ts)，来源记为 `webui:chat`，与当面交谈的 `hd0:room` 分开。可选的 [Web 聊天室](../../packages/ema-world-web/src/world.ts)供多位参与者在共享频道发帖和订阅。[默认宿主](../../packages/use-ema/src/world-main.ts)不把帖子自动交给角色，也不把私聊抄送到共享频道。

有些接入只提供观察，例如居住世界经[授权](../../packages/ema/src/world-access.ts)读取[当地天气](../../packages/ema-real-world/src/index.ts)。观察也有明确范围：收到一条视频链接，只能确认有人分享了链接；另行[取得画面或声音](../../packages/ema-world-bilibili/src/media-sense.ts)后，角色才有相应的视听材料。

## QQ 来信与主动联系

[QQ 适配器](../../packages/ema-world-qqbot/src/world.ts)接收群消息和私聊。[观察桥](../../packages/ema-world-qqbot/src/observer-bridge.ts#L488)也能在有效回复窗口内转交符合条件的群聊跟进消息。[宿主](../../packages/use-ema/src/services/companion-runtime.ts#L347)核对接收角色后按来源和频道排队。没有可用窗口时，[共享授权](../../packages/use-ema/src/services/inbox-receipts.ts#L118)可以让角色知道联系人发了几条消息。计数不含正文，不算来信，也不开启回复窗口。

**角色在交谈中能参考自己的近况。** [收到 QQ 来信时](../../packages/use-ema/src/services/actor-runner.ts#L58)，托管角色若[在线且绑定有效](../../packages/use-ema/src/services/actor-context.ts#L125)，可以参考自己的[当前活动摘要](../../packages/ema/src/cognition/actor-turn.ts#L85)，例如正在读的书和页码。摘要超过两分钟，或托管角色已离线，就不能当作当前状态。是否在回复里提到这本书，由她决定。

**角色通过 EMA 插件的 [`mcp__ema__post`](../../packages/use-ema/src/services/actor-mcp.ts#L9) 发送 QQ 文字。** 宿主在本轮提供临时收件对象 `to`，任务结束就失效。没有 `to` 就不能发送，角色也不能自行指定会话、身份或频道。`messages` 是非空字符串数组，每项一条气泡。只有本轮提供设备时，才用 `via` 选手机（`phone`）或电脑（`computer`）。

**回复原频道和主动联系已授权的群，时机不同。** 访客还在房间里时，角色可以回复群里的提问，却不一定能主动发起闲聊。已绑定共享访问的来信还要[核对回复设备](../../packages/use-ema/src/services/inbox-receipts.ts#L269)。清醒时若只有一台设备可用，回复可省略 `via`；两台都可用时须选一台。睡眠中仅限符合条件的床边手机。

[常规观察](attention.md#观察范围与联系权限)也可能提供主动联系的机会。通过设备主动联系时，角色必须[选定 `via` 并写一条消息](../../packages/use-ema/src/services/actor-runner.ts#L228)。宿主先把草稿交给设备，投递时再核验下列条件。

| 主动联系的条件 | 约束 |
| --- | --- |
| 对象 | [本机授权](../../packages/use-ema/src/services/actor-host.ts#L176)绑定角色实例，[接收方](../../packages/use-ema/src/services/qq-delivery.mjs#L25)限定 QQ 应用、频道和唯一的群。`initiative = "outgoing"` 只表示对方欢迎联系，不授予发送权 |
| 时机 | 默认限北京时间 09:00（含）至 22:00（不含），且[确认访客离开](../../packages/ema/runtime/actor/contact.mjs#L312)满 5 分钟、未满 24 小时。掉线不算离开。`anytime: true` 只免去[这两项要求](../../packages/use-ema/src/services/qq-delivery.mjs#L110) |
| 忙碌与间隔 | 访客忙碌时仍不能联系。上次设备投递已发送或结果不明，须间隔至少 24 小时 |
| 发送 | 仅可用当下空闲的[手机或电脑](../../packages/ema/runtime/hd0/device.mjs#L44)，交出前[复核授权、设备凭据、网关和时机](../../packages/use-ema/src/services/qq-delivery.mjs#L74)。从开始使用到交出消息须少于 30 秒。仍受[待答来信](../../packages/use-ema/src/services/companion-runtime.ts#L412)、[静默时段、冷却与日限额](../../packages/ema/src/activities/scheduler.ts#L459)约束 |

[QQ 发送接口](../../packages/ema-world-qqbot/src/outbound.ts#L175)优先使用有效的 60 分钟回复窗口，窗口外才要求显式主动发送及相应的额度和权限。

**回复多条消息时，每条都要单独确认。** 宿主通过 [`postWorldMessages`](../../packages/ema/src/world-post.ts) 依次发送，只有 QQ 返回有效编号的那一条才算发出。连发中途若发现同频道有新来信，余下的消息就停发。`ok` 只表示至少发出一条，全部发出还要看 `sentCount` 是否等于 `totalCount`。

设备投递时，[`queued` 只表示已收到草稿](../../packages/ema/runtime/actor/service.mjs#L284)。打开设备、写完回答都不算发出。只有取得[频道匹配、消息编号有效的成功回执](../../packages/use-ema/src/services/qq-delivery.mjs#L48)才算发出（`sent`），不代表已读。明确取消（`cancelled`）或交出后结果不明（`uncertain`），均不自动补发。

角色[打开或使用设备](../../packages/ema/src/worlds/hd0-actions.ts#L33)时，现场暂时收起调灯等选项。消息发出后，只要灯仍可调，她就能动手，即使 Room 还在[显示「已发送」](../../scripts/expression/room/client/together.mjs#L92)。来访者能否自己调灯，取决于[访客权限和物件状态](../../scripts/expression/room/scene/visit-actions.mjs#L61)。
