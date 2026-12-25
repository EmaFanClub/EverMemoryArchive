# Life 与时钟

Life 回答“何时考虑下一步”，Actor 回答“此刻选什么”，设备和 World 回答“实际做成了什么”。没有收到消息，仅凭这一点不能判定角色停止了运行。

## 谁拥有时钟

| 模式 | 如何进入 | 谁推进生活 |
| --- | --- | --- |
| Penguin 托管 | [`LifeHost.restore`](../../packages/use-ema/src/services/life-host.ts) 或 Teacher 创建、恢复 | [`startClock`](../../packages/ema/runtime/life/managed.mjs) 在插件进程中提供可打断的等待 |
| 独立居民 | [`runOwner`](../../packages/ema/runtime/life/standalone.mjs) | 独立进程持有本地端口和存档，使用独立的模型适配 |
| 未由 Life 持有的活动角色 | [`createCompanionActivityScheduler`](../../packages/use-ema/src/services/companion-lifecycle.ts) | 在配置或按需创建并启动时，由 ActivityScheduler 安排空闲唤醒 |

[`LifeHost.ownsClock`](../../packages/use-ema/src/services/life-host.ts) 看的是 `owner.json` 是否存在或是否有独立绑定，**不是在线探针**。创建调度器时，Life 已拥有时钟的角色不注入空闲唤醒回调。此时 [`EmaActivityScheduler.start`](../../packages/ema/src/activities/scheduler.ts) 不开计时器，仍可做投递策略和记录。暂停 Life 不应悄悄启动另一套主动逻辑。

注意判断时机：[`createCompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 按角色缓存调度器。已有对象再次取出时只按需调用 `start()`，不会重新选时钟。排查运行中才新增的托管绑定，还要看旧调度器何时创建和释放。

## 从恢复到下一次决定

1. [`Life.open`](../../packages/ema/runtime/life/service.mjs) 先获取 `writer.sqlite` 写者租约，再读 `resume.json`。租约针对一份状态目录，不是机器上全局只准一个角色。
2. [`driveLife`](../../packages/ema/src/life-cycle.ts) 对同一端口串行执行。`frame` 提供当前时间、下次时刻和占用情况；未到期或仍在忙时走 `idle`，再由端口等待。生活时间使用 Unix 秒，聊天和多处 HTTP 事件使用毫秒。
3. 到期且可执行时依次经过 `begin → choose → apply → finish`。预算、故障退避和动作时长都会影响下一次决定。决定泡茶不是泡好了，开始观看也不是看完。
4. 托管端的 [`planner`](../../packages/use-ema/src/services/life-model.ts) 和独立端的 [plan.mjs](../../packages/use-ema/life/plan.mjs) 都会进入 [`runLifeActor`](../../packages/use-ema/src/services/life-actor.ts)。[`decide`](../../packages/use-ema/life/turn.mjs) 区分私有观察和对外设备机会，不把私有画面塞进外部对话。

## 没有主动联系时查什么

| 要确认 | 看什么 | 不能据此推断 |
| --- | --- | --- |
| 谁在负责 | 托管角色可查 `penguin ema setup life <id>` 返回的状态、原因与 `nextAt` | `unmanaged` 不能判定独立服务离线 |
| 本轮有联络机会吗 | [`audienceFor`](../../packages/use-ema/life/private-route.mjs) 中的已绑定目标、授权和 `initiative`；[`attach`](../../packages/ema/runtime/life/course.mjs) 提供的实际机会 | 欢迎主动联系不是命令，也不会授予新渠道 |
| 角色是否选了发送 | `outsideLine` 是模型草稿；[`dispatch`](../../packages/ema/runtime/life/course.mjs) 分开处理取得设备、打开和提交 | 有草稿不表示送出 |
| 平台是否确认 | [`privateChannel`](../../packages/use-ema/life/private-route.mjs) 和设备结果 `sent`、`cancelled`、`uncertain` | 状态不明不等于可以再发一遍 |
| 是否进入后续记忆 | [Actor 日志与 D0](memory.md) | 发出、落盘、整理和下次可见不是同一个时刻 |

## 暂停与退出

[`LifeHost.setEnabled`](../../packages/use-ema/src/services/life-host.ts) 更新托管开关，再把启停操作放进该角色的转换链。关闭房间不等于暂停 Life。独立端的安装身份、状态目录与授权和托管端不同，不因复用同一个调度函数就可以互换存档。参见 [生活宿主说明](../../packages/ema/runtime/README.md)。
