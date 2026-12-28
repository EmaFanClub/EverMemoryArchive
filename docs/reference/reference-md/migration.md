# 迁移边界

切换宿主前，先核对角色实例、实际存档路径和授权，再停掉旧写入者。新版能读旧档，不代表旧版能识别新版写下的进度。

## 升级工坊

**从 0.1.2 升级时，更新插件库后还要把新版应用到默认 Agent。** 升级前先看[旧会话与回执](migration.md#旧会话与回执)，停止共用存档的旧进程。`use-ema` 与已安装的 World 适配器要一起更新。

管理员在 Penguin 桌面端打开「插件市场 → 导入插件 → 链接」，粘贴[安装说明](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/README.md)里的 HTTPS 地址并安装。这一路径需要宿主能联网并找到 npm，不是把下载的 `.tgz` 作为 ZIP 上传。进入插件详情，在默认项目的默认 Agent 上点「更新」；尚未安装则选「安装到 Agent」。如提示重启，重启后从原来的 **EMA Studio** 入口进入。

默认 Agent 应同时列出[工作台和两项技能](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/ifaces.json#L396)：`ema`、`ema-world` 和新增的 `ema-teacher`。只更新插件库，Agent 仍可能使用旧界面。工坊会在给 Ema 发消息时[检查技能和管理命令](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/studio/teacher-session.ts#L75)。

## 从独立运行时迁移

Penguin 宿主内的 [`ActorHost`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-host.ts#L40) 接管角色启停，不再加载 Life。用 `penguin ema setup actor <id>` 检查、暂停或恢复。新角色使用 `actors/`，已绑定的旧角色可能[沿用原目录](storage.md#旧档和开发输出)。授权绑定了绝对路径，升级不会搬动存档。

- **本地存档。** [`ActorRuntime.restore`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/service.mjs#L105) 可从旧检查点接续未过期的牵挂。中断的设备操作按[提交阶段](storage.md#世界与适配器)恢复，不补发旧草稿。
- **远端配对。** [旧版配对](boot.md#打开与关闭房间)仍可读取远端实况，插件不会接管远端进程。迁移时将实况和交互一起切到同一宿主，不按角色名回退到本机。

## 从回复标签迁移

旧对话和训练样本中的动作标签只作文本保留。新回合通过[三种工具](actor.md#任务与回复)表达意图：用 `post` 发言、`act` 行动、`recall` 回忆。输入中标记来源与受众的 XML 不受影响。

[`refreshDialoguePrefix`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/persona-sync.ts#L249) 将能完整识别的旧版工具说明更新为[当前系统提示](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/prompts/ema-agent.ts#L8)，不需要先生成认知快照，也不改源人设。手改过的提示和 `ema-world` 技能说明需在 Penguin 核对：发言只填本轮的对象和正文，行动只选现场提供的具体选项。升级后[重新连接模型会话](actor.md#游标与传输)不等于重置聊天。

## 旧会话与回执

**先停掉共用角色目录的旧写入者，再升级。** 旧版不认识 `actor.sqlite`，两版不能靠[回合锁](storage.md#会话与锁)保持存档同步。混跑或直接降级可能丢失新进度，或再次执行同一个请求。

[`ActorStore`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L323) 按角色切换存档，不批量搬迁。[导入角色卡](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/persona-store.ts#L198)不会复制或覆盖这些会话和回执。

1. **只读时**，没有新库的角色仍读 `chat-session.json`，查[私聊回执](storage.md#私聊回执与重试)时兼容 `.turns/receipts.sqlite` 和更早的单条文件 `.turns/<摘要>`。看历史、查状态不会触发迁移。
2. **首次写入时**，先在同目录的临时库 `.actor-<UUID>.sqlite` 中用一个事务[导入会话、消息和回执](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/actor-store.ts#L296)。旧回执同号同指纹时以单条文件为准，指纹冲突则中止。提交并关闭后用硬链接发布为 `actor.sqlite`，不覆盖已有库。新请求另行提交。
3. **切换后**，只认 `actor.sqlite`。[独立运行时](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/runtime/actor/review-store.mjs#L177)与[配对的 Room](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/scripts/expression/room/server/studio.mjs#L303) 也遵循这一规则。旧档保留，但不会随新消息、回执或重置而更新。不要删库让旧档重新生效。

**切换中断时先核对发布状态。** 发布前中断，下次写入可从旧档重试，不接续临时库。若已发布却未移除临时文件名，同一文件可能仍有两个硬链接，程序会拒绝打开。遇到这种情况、新库损坏或实例不符，须停写核对，不能回退到旧档。[事务日志的恢复](storage.md#会话与锁)另由 SQLite 处理。

**存档切换不等于重置模型会话。** 旧版将世界、频道和记忆范围计入模型会话的绑定。绑定不匹配时，[`runActorSession`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cognition/actor-session.ts#L58) 可从已提交的记录接续。[`runForeground`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/actor-runner.ts#L90) 在确有变更的提交中移除旧的顶层 `sessionId`、`worldRouteSessionId`、`worldRouteStyleHash`、`hostSessionId` 和 `privateActor`。传输和日志中的同名字段仍有效。

需要安全隔离时，须先为各方单独创建 Actor，分别核对存档和授权。

## 适配器与 SDK

宿主与适配器需一起更新。模块导出 `WORLD_ID`、`createWorld`，通过 [`WorldSource`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/world-contract.ts#L117) 绑定，取代父端工厂和 `ctx.registry.register` 自注册。跨世界访问改用 `ctx.access`。

WorldHub 不再自建输入队列。托管角色使用宿主的 [`CompanionRuntime`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-runtime.ts#L64)；独立使用 SDK 时，如需本地收集事件，须显式传入 `ctx.inputBatcher`。未指定存储时不再读写旧原型目录。

[`openQueue`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/input-batcher.ts#L154) 在打开旧队列时用一个事务把 `input_queue` 的单一消息号主键改成 `(id, world)`，保留原顺序、时间和已有的来信凭据。重启仍会将未完成批次放回[待处理队列](storage.md#世界与适配器)。旧版已忽略的同号来信无法靠迁移找回。

## 兼容路径的删除条件

只有最后一个调用者已经切换、未完成请求已有归属、需要恢复的旧档都能由新路径读取，才可删除旧入口。

- [旧活动调度器](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/companion-lifecycle.ts#L1)仍唤醒未托管角色。即使所有角色都已托管，替代实现也要接手投递策略与记录。
- [场景整理](memory.md#后台整理与回忆索引)时，[`EmaMicroDreamEngine.runMicroDreamD0`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/dreaming/micro-dream.ts#L163) 仅在显式回放或未接入角色日志时读取模型轨迹。在线角色日志为空时，不能改读轨迹代替已提交的对话。
