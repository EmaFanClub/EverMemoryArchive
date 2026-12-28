# CLI 命令

管理员用 `penguin ema setup` 查询状态或管理接入。独立的 `ema` 命令供人操作世界、查询记忆和训练。角色使用 MCP 工具[发言](http.md#角色的对外发言)、[行动和回忆](http.md#现场行动与回忆)。

## Penguin 与 Teacher

[PluginCliCommandsProvider.commands](slots/PluginCliCommandsProvider.commands.md) · [`teacherCommand`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L280)

| 命令 | 作用 | 绑定 |
| --- | --- | --- |
| `penguin ema setup` | 查看 EMA 接入状态、创建伴侣、管理自主活动和零花钱、选择 Studio 音色或绑定世界 | [@Bind · teacher](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/index.ts#L263) |

工坊老师 Ema 只用管理命令查询和排障。用户要修改设置时，Ema 在回复里[预填编辑卡](boot.md#入口对照)，由用户核对并保存。

`penguin ema setup memory <id>` 只查宿主本次运行中已有的整理状态，不会启动整理或返回对话原文。 [回忆的验证](memory.md#回忆的验证)

可用操作：`inspect` · `create` · `actor` · `memory` · `budget` · `voice` · `bind`。

## Teacher 选项

`inspect` 和 `memory` 只查询状态。管理员通过命令提交变更需要 `--confirm`。命令行新建角色默认开启自主活动，添加 `--pause` 可让它保持暂停。开启或恢复自主活动后，即使无人交谈也可能产生模型费用。

| 选项 | 命令帮助原文 | 源码 |
| --- | --- | --- |
| `--persona <id>` | Default companion for an unbound World | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L293) |
| `--name <name>` | Companion name | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L294) |
| `--owner <name>` | How to address the user | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L295) |
| `--summary <summary>` | Character brief | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L296) |
| `--tone <tone>` | Speaking style | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L297) |
| `--select <voice-id>` | Studio MiniMax voice ID, not a credential; no synthesis | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L298) |
| `--inherit` | Restore the default Studio voice | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L299) |
| `--daily-cny <amount>` | Daily leisure cap (estimated CNY, up to two decimals) | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L300) |
| `--monthly-cny <amount>` | Monthly leisure cap (estimated CNY, up to two decimals) | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L301) |
| `--pause` | Pause autonomous turns or create without starting them | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L302) |
| `--resume` | Resume autonomous turns using the paid project model | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L303) |
| `--confirm` | Apply an authorized change; create starts paid autonomous turns unless --pause | [teacher-setup.ts](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/use-ema/src/services/teacher-setup.ts#L304) |

## 核心 ema

`ema` 按首个参数选择处理函数。`ema world` 访问正在运行的宿主或 `--url` 指定的服务。QQ 和 B 站专用命令调用相应插件导出的函数。 [`runEmaCli`](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L204) · [宿主与启动](boot.md)

| 命令或别名 | 用途 | 分派函数 | 插件导出 |
| --- | --- | --- | --- |
| `ema sandbox` | 查看沙箱状态、核对可执行文件或生成平台配置。 | [runSandboxCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L214) | — |
| `ema world` | 列出路由、读取资源、提交动作或安排延后处理。`ema world post` 供人手动提交请求，不能代替角色的发言工具。 | [runWorldCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L216) | — |
| `ema schedule` | 设置、列出或取消角色为自己安排的提醒。 | [runScheduleCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L218) | — |
| `ema memory` | 列出场景和时期，按场景编号读原文，或按时期编号查所属场景。 | [runMemoryCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L220) | — |
| `ema memo` | 记录、查询和更新待办、备忘或书签。 | [runMemoCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L222) | — |
| `ema places` | 列出已配置的内容来源或接收 Telegram 推荐。 | [runPlacesCli](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L224) | — |
| `ema sticker` | 保存、查找或移除角色的表情素材。 | [runStickerCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L226) | — |
| `ema qqbot` / `ema qq` | 配置 QQ 连接、查看状态或发送消息。 | [runPluginWorldCli](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L229) | `runQQBotCli` |
| `ema bilibili` | 扫码登录 B 站或发布动态。 | [runPluginWorldCli](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L238) | `runBilibiliCli` |
| `ema wash` / `ema dataset` | 将角色脚本整理成按场景和回合排列的训练数据。 | [runWashCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L248) | — |
| `ema persona` | 查看、初始化或同步角色配置与 AGENTS.md。 | [runPersonaCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L250) | — |
| `ema train` | 用场景数据训练角色，保存训练检查点。 | [runTrainCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L252) | — |
| `ema eval` | 对比基线和候选版本，输出多轮对话评估结果。 | [runEvalCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L254) | — |
| `ema compact` | 按指定会话压缩记忆并更新索引。 | [runCompactCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L256) | — |
| `ema dream` | 整理新增回合和记忆索引，可持续监测变化。 | [runDreamCliCommand](https://github.com/EmaFanClub/EverMemoryArchive/blob/fc263119cca24bf5a99d298966d6c9d710898c18/packages/ema/src/cli.ts#L258) | — |
