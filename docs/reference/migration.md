# 迁移边界

判断旧代码能否删除，先找到最后一个仍需要它的调用者和它持有的状态。保留旧数据的读取能力，并不要求保留旧的调度、写入和发言路径。

## 当前仍在运行

| 职责 | 何时仍需保留 | 替换前需要解决什么 |
| --- | --- | --- |
| 空闲唤醒 | 旧活动日程只唤醒未托管角色。角色托管后，[`createCompanionActivityScheduler`](../../packages/use-ema/src/services/companion-lifecycle.ts) 创建的调度器只保留投递策略与记录 | 分清谁安排下一次唤醒，谁处理路由、静默策略与送达统计 |
| QQ 主动联系 | 角色使用设备发消息时，[`privateChannel`](../../packages/use-ema/src/services/qq-delivery.mjs) 核对授权和设备凭据，收到平台确认后才尝试记录发言 | 请求已交出但结果不明，或已确认但本地记录失败，都不能自动重发。还要确认记忆如何读取发言 |
| 模型轨迹回放 | 只有显式回放或未接入角色日志时，[`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 才读取模型轨迹 | 在线整理不能因角色日志为空就改读模型轨迹，把草稿当成已发出的消息 |

## 从回复标签迁移

当前前台用自然文字和 [Penguin 工具](actor.md#一次-task-里能做什么)，没有第二套标签动作入口。旧对话与离线训练样本可读，但其中的动作、语气、拍照和邀请标记均不具备执行权。带有来源与受众的输入仍可使用 XML；输入和回复不是同一种协议。

已有角色进入前台时，[`refreshDialoguePrefix`](../../packages/use-ema/src/services/persona-sync.ts) 检查旧模板。只迁移对应的默认提示和原版 `ema-world` 说明，不修改源人设和认知快照；手改过的技能说明不会按版本号强行覆盖。更新插件不会把已有 Session 改成允许所有操作。已有权限若不符合预期，应在 Penguin 核对，不从一次观察结果推断用户授权。

## 从独立运行时迁移

不再构建或动态加载 Life，也没有另一套决策返回值或旧模式开关。Penguin 宿主内的 [`ActorHost`](../../packages/use-ema/src/services/actor-host.ts) 管理角色的启停。[World](world.md) 维护场景、动作进度和设备。[注意力](attention.md) 选择何时思考，角色自己决定是否行动。观察和对话共用角色的[前台队列](actor.md)。对外发信仍由渠道核对授权和回执。

- 用 `penguin ema setup actor <id>` 检查、暂停或恢复。新角色的存档一律在 `actors/`。只有已经绑定的旧角色沿用原绝对路径，避免固定在原路径的授权失效。不会把存档或旧程序复制到新目录。
- 旧存档中尚未过期的牵挂可由 [`ActorRuntime.restore`](../../packages/ema/runtime/actor/service.mjs) 恢复。重启时，[`ActorRuntime.open`](../../packages/ema/runtime/actor/service.mjs) 取消尚未进入提交阶段的设备操作，已进入提交阶段却没有结果的记为「不确定」。两者都不恢复草稿或补发。旧轨迹和预算仍可读，不再启动旧写入者。

## 已退出在线选择

`worldRouteSessionId`、`worldRouteStyleHash`、`hostSessionId`、`privateActor` 和旧的顶层 `sessionId` 不再为托管前台选择句柄。[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 在成功且确有变更的提交中去除这些字段，不需要批量改写用户存档。

这不意味着所有名为 `sessionId` 的变量都该删除。模型服务仍返回传输 ID，Actor 日志有逻辑 ID；[`EmaActor`](../../packages/ema/src/interfaces.ts) 的 `session` 又是 SDK 的 Penguin 会话字段。判断它们要看使用者，不是字符串。

## 不能仅靠同名判断的地方

- 适配器导出 `WORLD_ID`、`createWorld`，通过 [`WorldSource`](../../packages/use-ema/src/world-contract.ts) 绑定已安装模块。旧的父端工厂和 `ctx.registry.register` 自注册已移除。Hub 持有实例，跨世界访问使用 `ctx.access`。宿主与适配器需一起更新。
- 托管角色的[输入队列](world.md#qq-来信经过哪里)由 Penguin 宿主内的 [`CompanionRuntime`](../../packages/use-ema/src/services/companion-runtime.ts) 持有。WorldHub 不再另建队列，SDK 调用者如需本地收集事件须自己传入 `ctx.inputBatcher`。未指定存储时不再读写旧原型目录。
- 旧部署的启动器、模型子进程和设备命令包装已移除。已有远程服务和存档不由插件接管；[旧版配对读者](boot.md#打开与关闭房间)不启动写者。迁移需先确认远端角色、存档与授权，再将实况和交互一起切到同一宿主，不能按角色名自动回退到本地。

## 换交谈对象，还是换 Actor

**换交谈对象不应切断同一个 Actor 的经历。** 她刚在房间里约好八点一起读书，转头在 QQ 群里收到同一时段的邀请，仍应能顾及先前的约定。记得这件事，不等于有权公开私聊。

**旧版把世界、频道和记忆范围算进了模型会话的绑定。** 从房间切到 QQ 群，哪怕还是同一个角色，也会换掉模型会话。现在 [`runActorSession`](../../packages/ema/src/cognition/actor-session.ts) 不再仅因换频道就换会话。升级时若旧绑定不匹配，宿主可以从已提交的记录接续，不必重置聊天。能否取回某条约定仍取决于[当轮实际带入的经历](actor.md#换了现场如何接续)。

**迁移时先确认是否需要安全隔离。** 若仍由同一个 Actor 接手，用上面的两次邀约检查她能否顾及时间冲突，又不透露私聊。若双方必须隔离，应单独创建 Actor，分别核对实例、存档和授权。换一个模型会话或删减本轮输入都不能代替这一步。当前没有让多个分身保持同一意识的机制。

## 何时才算替换完成

同一份变更里标出旧入口、新入口、仍需保留的读取路径、写入者和释放责任。移走最后一个调用者时一并清理失效的分支和说明。若必须共存，就在这里留下具体原因与删除条件。用 [维护与校验](maintain.md) 重新核对引用，不能用净减少行数代替这个判断。
