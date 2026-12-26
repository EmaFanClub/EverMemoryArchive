# 持续感知与注意力

**感知保存“发生了什么”，注意力决定“要不要现在想”，Actor 才决定“我想怎么做”。** 我们说的“意识流”，就是同一个 [Actor Session](actor.md) 里接续下去的第一人称经历。背景里看见的变化不必都进入这条意识流。没有另一套后台角色，也不需要模型填一份计划。

## 从感知到行动

这是同一个角色的认知路径。进程归属另见 [三个 main](boot.md#进程关系图)。持续的是接收事实和更新状态的能力，不是持续请求模型，也不是后台录屏。

1. **看到。** World 提交变化后，[`Perception`](../../packages/ema/src/cognition/world-attention.ts) 合并同一物件的连续变化。一次提交改了多个字段也只算一次；开关复原会抵消，消耗保留峰值。最近的变化只在可见期间短暂保留，离开或撤回共享不会带到下一次见面。
2. **在意。** [`sample`](../../packages/ema/runtime/actor/association.mjs) 提供角色自己的牵挂和回顾过的经历。[`evaluateWorldAttention`](../../packages/ema/src/cognition/world-attention.ts) 对照角色、世界、目标和交付实例，不根据台词猜测关系。已经用过的依据不会反复唤起她。
3. **选择时机。** [`Attention.next`](../../packages/ema/runtime/actor/attention.mjs) 把新变化、当前活动和下一次空闲机会交给 [`attentionDue`](../../packages/ema/src/cognition/attention.ts)。临近原定回合就合并；这次仍看见同一房间的变化，不会因为 QQ 可用就变成对外联系。有前台消息时先处理消息。到访或呼唤也能引起注意。
4. **我来决定。** [`focus`](../../packages/ema/runtime/actor/attention.mjs) 取得当前可见的事实和可选动作。[`runObservation`](../../packages/use-ema/src/services/actor-runner.ts) 经过对话也用的 [`runForeground`](../../packages/use-ema/src/services/actor-runner.ts)，进入同一个 [Actor Session](actor.md)。没有来信就不编造来信。
5. **看结果。** World 重新检查实际状态。[`ActorRuntime.receive`](../../packages/ema/runtime/actor/service.mjs) 接收动作回执，更新经历和下一次机会。选择、开始、中断、完成不能互相代替。私有想法、读书感想和聊天原文不随 HD0 物理存档交给子进程。

**台词不执行动作。** 比如她在看书，想起茶还没泡。她可以什么也不做，也可以用 `penguin ema act` 看此刻的现场。若能泡茶，调用 `penguin ema act brew` 后，世界返回 `started`，她仍在同一个任务中，可以看回执再继续。等 HD0 确认泡好，才有完成记录。她只说「去泡茶吧」，杯子不会变。

| 哪一步 | 由谁确认 |
| --- | --- |
| 注意到变化 | [`focus`](../../packages/ema/runtime/actor/attention.mjs) 给同一前台提供观察，不要求回复特定格式 |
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

[`createInbox`](../../packages/use-ema/src/services/inbox-receipts.ts) 和 [Studio](../../packages/use-ema/src/studio-chat.ts) 会通知角色有前台输入在等。消息仍由原来的对话入口处理一次，不通过感知再投递一份。尚未提交的主动联系草稿随之过期，即使新消息已经处理完，也不会再发旧草稿。已经提交的等待实际回执。

已授权、已绑定的 QQ 联系人有时能被听见，却暂时不能回复。[`contextSink`](../../packages/use-ema/src/services/inbox-receipts.ts) 只给本轮私有感知留短时计数，不带原文、姓名或路由。不为它单独调用模型，也不给发送权。原上下文被替换、已经纳入对话、授权失效或过期时，计数退出。其他 World 的本地事件不因已挂载就自动进入前台。

## 谁拥有时钟

[`ActorHost.restore`](../../packages/use-ema/src/services/actor-host.ts) 按已启用的绑定恢复角色。[`startActor`](../../packages/ema/runtime/actor/managed.mjs) 调用 [`ActorRuntime.open`](../../packages/ema/runtime/actor/service.mjs)，先取得本存档写锁，再打开对应的 HD0 场景。[`ActorRuntime.arm`](../../packages/ema/runtime/actor/service.mjs) 只设一个可重排的等待，处理下一次注意力机会、设备阶段或投影保鲜。[`attentionDeadline`](../../packages/ema/src/cognition/attention.ts) 根据动作结束时间、阅读进度或者既有空闲配置安排机会。保鲜不请求模型。动作和阅读进度由 World 推进，即使没有打开 Room。

[`ActorHost.ownsClock`](../../packages/use-ema/src/services/actor-host.ts) 表示归属，不代表在线。托管之后，[`createCompanionActivityScheduler`](../../packages/use-ema/src/services/companion-lifecycle.ts) 只承担投递策略与记录，已缓存的旧定时器会被释放。暂停托管不会恢复旧定时器。未托管且另行配置活动的角色仍可使用原活动日程。

## 没有主动联系时查什么

| 想知道什么 | 看哪里 |
| --- | --- |
| 工坊为什么显示这个状态 | 「日常作息」按当前角色读取 `/world/activity/status?persona=<id>`。托管角色显示 [`ActorHost.status`](../../packages/use-ema/src/services/actor-host.ts) 的实际状态和时刻，不用投递策略的空定时器推断离线；查询不会唤醒角色 |
| 她还在运行吗 | `penguin ema setup actor <id>` 返回的 `state`、`reason`、`attention` 与 `nextAt`。下次机会不是发送承诺 |
| 她当时能选主动联系吗 | [`audienceFor`](../../packages/use-ema/src/services/qq-delivery.mjs) 的既有授权和 `initiative`；[`contactOptions`](../../packages/use-ema/src/services/qq-delivery.mjs) 给出的实际机会。无人来访也能到期思考 |
| 她选了什么，执行到了哪一步 | 选了设备的台词仍是草稿。HD0 的 [`handle`](../../packages/ema/runtime/hd0/device.mjs) 验证拿起、打开与使用凭据；QQ 适配器在提交前再次核对授权 |
| 对方实际收到了吗 | [`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 的平台确认与 `sent`、`cancelled`、`uncertain`。平台确认也不等于人已读，状态不明不自动重发 |
| 之后还记得吗 | [记忆与归档](memory.md) 区分落盘、整理与下回合可见范围 |

## 暂停与退出

[`ActorHost.setEnabled`](../../packages/use-ema/src/services/actor-host.ts) 按角色串行启停。关 Room 只撤销那次观看和在场关系，不停止角色。暂停角色才收回等待和场景，等待在途操作结束后释放写锁。见 [资源与退出](resources.md) 和 [迁移边界](migration.md)。
