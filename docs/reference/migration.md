# 迁移边界

判断旧代码能否删除，先找到最后一个仍需要它的调用者和它持有的状态。保留旧数据的读取能力，并不要求保留旧的调度、写入和发言路径。

## 当前仍在运行

| 实现 | 还负责什么 | 替换前需要解决什么 |
| --- | --- | --- |
| [`createCompanionActivityScheduler`](../../packages/use-ema/src/services/companion-lifecycle.ts) | 未托管角色的空闲时钟；Life 持有时钟时仍提供投递政策和记录 | 分清谁安排下一次唤醒，谁处理路由、静默策略与送达统计 |
| [`privateChannel`](../../packages/use-ema/life/private-route.mjs) | 设备机会、平台确认与发言落盘的交接 | 保留真实回执语义和不盲目重发的边界；确认记忆如何消费 |
| [`EmaMicroDreamEngine.runMicroDreamD0`](../../packages/ema/src/dreaming/micro-dream.ts) 中的轨迹读者 | 显式回放或没有注入 Actor 读者时读取模型轨迹 | 区分在线整理和离线轨迹，不把模型草稿重新当作在线发言 |

## 已退出在线选择

`worldRouteSessionId`、`worldRouteStyleHash`、`hostSessionId`、`privateActor` 和旧的顶层 `sessionId` 不再为托管前台选择句柄。[`runForeground`](../../packages/use-ema/src/services/actor-runner.ts) 在成功且确有变更的提交中去除这些字段，不需要批量改写用户存档。

这不意味着所有名为 `sessionId` 的变量都该删除。模型服务仍返回传输 ID，Actor 日志有逻辑 ID；[`EmaActor`](../../packages/ema/src/interfaces.ts) 的 `session` 又是 SDK 的 Penguin 会话字段。判断它们要看使用者，不是字符串。

## 不能仅靠同名判断的地方

- 适配器导出 `WORLD_ID`、`createWorld`，通过 [`WorldSource`](../../packages/use-ema/src/world-contract.ts) 绑定已安装模块。旧的父端工厂和 `ctx.registry.register` 自注册已移除。Hub 持有实例，跨世界访问使用 `ctx.access`。宿主与适配器需一起更新。
- [输入队列](world.md) 归 UseEma。WorldHub 不再构造假队列，SDK 调用者如需本地收集事件须自己传入 `ctx.inputBatcher`。未指定存储时不再读写旧原型目录。
- 旧独立 Life 的启动器、模型子进程和设备命令包装已移除。已有远程服务和存档不由插件接管；[旧版配对读者](boot.md#打开与关闭房间)不启动写者。迁移需先确认远端角色、存档与授权，再将实况和交互一起切到同一宿主，不能按角色名自动回退到本地。
- 一个角色的一份日志和不同受众的记忆投影：[会话](actor.md) 维护连续性，[记忆](memory.md) 决定本次可见范围。不能为了合并实现就公开私聊内容。

## 何时才算替换完成

同一份变更里标出旧入口、新入口、仍需保留的读取路径、写入者和释放责任。移走最后一个调用者时一并清理失效的分支和说明。若必须共存，就在这里留下具体原因与删除条件。用 [维护与校验](maintain.md) 重新核对引用，不能用净减少行数代替这个判断。
