# 持续感知与注意力

**感知保存“发生了什么”，注意力决定“要不要现在想”，Actor 才决定“我想怎么做”。** 我们说的“意识流”，就是同一个 [Actor Session](actor.md) 里接续下去的第一人称经历。背景里看见的变化不必都进入这条意识流。没有另一套后台角色，也不需要模型填一份计划。

## 从感知到行动

这是同一个角色的认知路径。进程归属另见 [三个 main](boot.md#进程关系图)。持续的是接收事实和更新状态的能力，不是持续请求模型，也不是后台录屏。

1. **看到。** [感知](perception.md)只保存共同见证的变化。[`Perception`](../../packages/ema/src/cognition/world-attention.ts) 分别计算每次写入的有效期。忙着不想被打扰，不等于什么都没看见。
2. **在意。** [`sample`](../../packages/ema/runtime/actor/association.mjs) 取出相关的牵挂和经历。[`evaluateWorldAttention`](../../packages/ema/src/cognition/world-attention.ts) 对照角色、世界、目标和交付实例，不从台词猜测关系。
3. **选择时机。** [`Attention.next`](../../packages/ema/runtime/actor/attention.mjs) 把变化、当前活动和常规定时交给 [`attentionDue`](../../packages/ema/src/cognition/attention.ts)。来信优先；能等就合并。一次房间动静不会因为 QQ 可用就变成对外联系。
4. **自己决定。** [`focus`](../../packages/ema/runtime/actor/attention.mjs) 只开启一次前台任务。[`ActorRuntime.observation`](../../packages/ema/runtime/actor/service.mjs) 按受众提供现场和可用工具，不替角色选动作。[`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 和对话共用 [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts)，进入同一个 [Actor Session](actor.md)。可以用工具、说话，也可以什么都不做。
5. **看结果。** [`ActorRuntime.act`](../../packages/ema/runtime/actor/service.mjs) 只接收当前可选的操作。World 执行后，[`ActorRuntime.receive`](../../packages/ema/runtime/actor/service.mjs) 接收实际回执。[`ActorRuntime.finishTurn`](../../packages/ema/runtime/actor/service.mjs) 收尾时不重新执行，房间表达由 [`Contact.accept`](../../packages/ema/runtime/actor/contact.mjs) 核对当时的来访者。

**回答结束和动作完成是两件事。** 例如，她调用 `penguin ema act` 查看现场，选了调暗灯。若灯先暗下来，再查现场就能看到 `completed`，她可以在同一任务里继续休息。若回答先结束，[记忆](memory.md)等 World 的实际回执。她只说「把灯调暗吧」，灯不会变；静默结束也不必选一个叫 `attention` 的动作。

| 哪一步 | 由谁确认 |
| --- | --- |
| 注意到变化 | 任务实际提交时才消费这次观察，等候时新来的变化不随它消失 |
| 请求实体操作 | [`ActorActions`](../../packages/use-ema/src/services/actor-actions.ts) 只在当次任务有效。HD0 在执行时检查场景版本和具体目标；新状态可供下一次工具调用使用 |
| 房间动作或主动联系 | `queued` 只表示收到请求。房间还要核对在场与同意，设备还要取得使用凭据和发送回执。新来信会让在途的主动联系草稿过期 |
| 浏览未成功 | 旧位置保留，工具收到 `failed`。该次请求失败不等于会话断线，仍可根据新现场继续 |
| 任务中断 | 已经执行的物理动作不因失去最后一句话而撤销或重做。尚未提交的设备草稿不补发 |

## 同样是喝一口茶

| 当时的情况 | 接下来会怎样 |
| --- | --- |
| 只看见普通的一口 | 留在短时感知中，单凭这一口不另买一次推理 |
| 是她亲手递给对方的那一杯 | World 对得上这次交付时，第一口就可以进入注意力判断。相邻变化先合并，通常等最后一次变化后 2 秒，不需要下一次房间心跳 |
| 她正专注地读这一页 | 无关的成组动静让位；与牵挂、经历或具体交付有关的事实仍可争取一次短判断 |
| 你正忙，仍开启共同感知 | 可见变化暂存，但不会因此发起短判断。转为空闲后，只考虑仍然有效的变化 |
| 判断期间你开口、离开或物件又变了 | 旧的短判断不能再替她执行过期动作。已经发生的模型消耗仍要结算 |

茶只是例子。World 只证明物件、变化和交付关系，不能替角色决定她是否在意。短判断沿用原有的预算与间隔；选择继续读书也不用另报下次时间。

## 来信和背景动静

**有来信，先处理来信。** [`createInbox`](../../packages/use-ema/src/services/inbox-receipts.ts) 和 [Studio](../../packages/use-ema/src/studio-chat.ts) 通知角色有输入在等，正文仍只走原来的对话入口。尚未提交的主动联系草稿随之失效，处理完来信也不再补发。已经交给平台的消息等实际回执。

**听见动静，不等于收到来信。** 对已授权、已绑定却暂时不能回复的 QQ 联系人，[`contextSink`](../../packages/use-ema/src/services/inbox-receipts.ts) 只在私有观察里留下短时计数，不带正文、姓名或路由，不单独唤醒角色，也不给发送权。上下文被替换、纳入对话、撤权或过期，旧计数就失效。其他 World 的本地事件不会因挂载而自动进入前台。

[`Attention.valid`](../../packages/ema/runtime/actor/attention.mjs) 在提交前核对原来的来访和通知。旧通知撤回后又来一条，即使数字没变，也不能拿新通知替旧的。任务被接受时，[`Attention.attended`](../../packages/ema/runtime/actor/attention.mjs) 只消耗这次实际提交的观察。排队期间又喝的一口茶，或同一渠道后来的一条动静，仍留给下次。预算被拒、提交前中断，或对外联系时根本没展示的私有观察，都不会因此被清空。

## 谁拥有时钟

[`ActorHost.restore`](../../packages/use-ema/src/services/actor-host.ts) 恢复已启用的角色。[`startActor`](../../packages/ema/runtime/actor/managed.mjs) 调用 [`ActorRuntime.open`](../../packages/ema/runtime/actor/service.mjs)，先取得本存档写锁，再打开对应的 HD0 场景。每个角色只有一个 [`ActorRuntime.arm`](../../packages/ema/runtime/actor/service.mjs) 等待点。设备进度和画面刷新也用它，刷新不请求模型。关掉 Room，World 仍推进动作和阅读。

[`attentionDeadline`](../../packages/ema/src/cognition/attention.ts) 根据动作结束、阅读进度或空闲配置安排常规回合。**合不合并，看常规回合到来时事实还在不在。** 例如，第 2 秒就能判断、到第 45 秒失效的变化，可以等第 44 秒的常规回合，不能等第 46 秒。同一角色两次短判断至少相隔 180 秒，滚动一小时最多 4 次；等候期间若有事实先过期，就重新看余下的变化。常规回合遇到故障，[`retryAttention`](../../packages/ema/src/cognition/attention.ts) 从失败时起延后；额度不足时，等 [`leisureMeter`](../../packages/use-ema/src/services/budget-ledger.ts) 给出的下一次额度更新时间。不从角色的回答推断用量或重试时间。

[`ActorHost.ownsClock`](../../packages/use-ema/src/services/actor-host.ts) 表示归属，不代表在线。托管之后，[`createCompanionActivityScheduler`](../../packages/use-ema/src/services/companion-lifecycle.ts) 只承担投递策略与记录，已缓存的旧定时器会被释放。暂停托管不会恢复旧定时器。未托管且另行配置活动的角色仍可使用原活动日程。

## 没有主动联系时查什么

| 想知道什么 | 看哪里 |
| --- | --- |
| 工坊为什么显示这个状态 | 「日常作息」按当前角色读取 `/world/activity/status?persona=<id>`。托管角色显示 [`ActorHost.status`](../../packages/use-ema/src/services/actor-host.ts) 的实际状态和时刻，不用投递策略的空定时器推断离线；查询不会唤醒角色 |
| 她还在运行吗 | `penguin ema setup actor <id>` 返回的 `state`、`reason`、`attention` 与 `nextAt`。思考中显示 `deciding`。`nextAt` 是常规定时，动静可以让判断提前，前台消息或在做的事也可以让它推迟。它不是发送时间 |
| 她当时能选主动联系吗 | [`audienceFor`](../../packages/use-ema/src/services/qq-delivery.mjs) 检查已有授权，`initiative` 只表达欢迎她先开口。当时设备是否可选看 [`contactOptions`](../../packages/use-ema/src/services/qq-delivery.mjs)，详见 [QQ 主动联系](world.md#她什么时候能主动发-qq) |
| 她选了什么，执行到了哪一步 | 选了设备的台词仍是草稿。HD0 的 [`handle`](../../packages/ema/runtime/hd0/device.mjs) 验证拿起、打开与使用凭据；QQ 适配器在提交前再次核对授权 |
| 对方实际收到了吗 | [`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 的平台确认与 `sent`、`cancelled`、`uncertain`。平台确认也不等于人已读，状态不明不自动重发 |
| 之后还记得吗 | [记忆与归档](memory.md) 区分落盘、整理与下回合可见范围 |

## 暂停与退出

[`ActorHost.setEnabled`](../../packages/use-ema/src/services/actor-host.ts) 按角色串行启停。关 Room 只撤销那次观看和在场关系，不停止角色。暂停角色才收回等待和场景，等在途操作结束后再释放写锁。中断当时的常规判断不会因等待结束变成已回答；重启时 [`resumeAttention`](../../packages/ema/src/cognition/attention.ts) 至少等 5 分钟，保留更晚的约定，不重放原任务。见 [资源与退出](resources.md) 和 [迁移边界](migration.md)。
