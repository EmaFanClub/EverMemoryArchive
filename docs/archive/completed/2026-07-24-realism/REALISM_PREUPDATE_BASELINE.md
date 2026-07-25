# 具身真实感 / 分层世界细节 / atori 数据纠偏：更新前基线

- **基线时点：** 2026-07-24 20:25:25 CST（Mongo 直接读取）；HTTP initialization 首次核验为约 20:17 CST。
- **范围：** 固定开发运行目录 `.ema_dev/runtime`；MongoDB 数据库 `ema`。
- **安全状态：** 本次未重启或停止任何既有进程，未启动第二个 EMA/Mongo writer，未改业务记录；只进行了读取，并新建恢复快照与本报告。
- **保密：** 本报告不含密钥、Token、聊天原文、记忆正文或角色提示词。快照本身含完整私密数据，仅允许受控本机恢复使用。

## 1. Initialization 与运行证据

- `GET http://127.0.0.1:3000/api/v1beta1/initialization` 在首次实测时返回 **HTTP 200**：
  - `needsInitialization: false`
  - `setupState.status: complete`
  - `setupState.detectedConfig: true`
- 既有监听：Next `127.0.0.1:3000`；MongoDB `127.0.0.1:43237`。
- Mongo PID `773626` 的实测命令行包含：
  - `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb`
  - `--storageEngine wiredTiger`
  - `--port 43237 --bind_ip 127.0.0.1 --noauth`
- `.ema_dev/runtime/mongodb/WiredTiger` 与 `WiredTiger.wt` 均存在；Mongo 数据目录实测约 224 MiB。
- 现有 server 日志实测存在以下 ready 链路（2026-07-24 18:12 CST 启动批次）：`Database service initialized`、`Global config loaded from database`、`Actors restored`、`Server ready`；日志中的 `dataRoot` 与 LanceDB 路径均指向固定 `.ema_dev/runtime`。

> **后续健康状态提示：** 完成快照后的二次 HTTP 请求遭遇工作树中并发出现的 `packages/ema/src/life/service.ts` 重复定义 `homeObjects` 编译错误，返回 HTTP 500。该错误不是本次基线/快照操作造成；本次未改该业务文件，也未重启既有服务。Mongo 直读和快照校验仍成功。

## 2. 角色、角色定义与活动修订

Mongo 点时读取到 **2 条 actor 记录**，其中 **1 条启用且未删除**：

| actor id | canonical name | enabled | deleted | role id / name | active revision | 修订记录存在 |
|---:|---|---:|---:|---|---|---:|
| 1 | atori | true | false | 1 / atori | `char-6032eeac6b6e605b` | true |
| 2 | 苍星怜 | false | true | 2 / （对应 role 记录不存在） | `char-02553795c2b330d7` | true |

补充：`roles` 集合共 1 条（id 1，name `atori`）；`character_blueprint_revisions` 共 2 条。canonical name 来自各 actor 的 active immutable character blueprint identity，未读取到报告中的提示词正文。

## 3. 关键配置存在性（仅 presence）

### 全局

| 项目 | 是否存在 |
|---|---:|
| singleton global config | 是 |
| access token 配置 | 是 |
| default LLM 配置 | 是 |
| default Embedding 配置 | 是 |
| 全局 Web Search 配置 | 否 |
| 全局 channel config | 否 |
| external identity bindings | 是（2 条） |

### actor 1 / atori

| 项目 | 是否存在 |
|---|---:|
| personality record | 是 |
| actor-specific LLM | 否（使用全局默认） |
| actor-specific Web Search | 是 |
| channel config | 是 |
| QQ 子配置 | 是 |
| WeChat 子配置 | 是 |
| actor 顶层 `sleepSchedule` 字段 | 否 |

actor 2 为已删除、禁用记录：active revision 存在；personality/channel config 不存在，actor-specific Web Search 存在。

## 4. 对话与记忆计数

点时集合计数（未读取或输出正文）：

- conversations：**2**
- conversation messages：**297**
- long-term memories（Mongo metadata/records）：**8**
- short-term memories：**18**
- LanceDB 固定目录：`.ema_dev/runtime/lancedb`（存在，约 228 KiB）
- 角色 workspace 固定目录：`.ema_dev/runtime/workspace`（存在）

计数是 20:25:25 CST 的活动系统点时视图；运行中的既有服务可能在基线后继续追加消息或运行记录。

## 5. 地点、住宅、world place 与活动摘要

actor 1 / atori：

- world id：`ema-default`
- timezone：`Asia/Shanghai`
- home location：`home-bedroom`
- current location：`home-bedroom`
- current activity id：无；当前活动：无
- mood 字段：存在
- recent completed activity ids：0 条
- 活动状态计数：planned **8**，cancelled **2679**，running **0**，completed **0**
- world places：1 条
  - id 1，`不打烊的灯塔广场`，kind `广场`
  - anchor `nearby-street`，status `located`，非私有，visit count 0
- world place connections：**0**
- place discoveries：全库 **1**

actor 2 无 life state、活动或 world place。

> 异常证据仅记录、不纠偏：atori 当前没有 current/running/completed activity，且 cancelled 计数显著高（2679）；后续纠偏必须使用默认 dry-run、自然键幂等、隔离 fixture，并证明无关记录不变。

## 6. 安全快照

该任务涉及真实角色数据库纠偏，按 `AGENTS.md` 视为高风险，因此已创建框架兼容的 BSON Extended JSON 全集合快照：

- **恢复基准快照：** `.ema_dev/runtime/mongo-snapshots/pre-realism-atori-correction-2026-07-24T20-25-00.json`
- 大小：9,159,884 bytes
- mode：`0600`
- SHA-256：`ee3f3f0da822a0559b08e62dc224c2fe510849b19480768f373ab45ad90c1c47`
- 覆盖：实测 28 个集合；EJSON 重新解析成功；关键校验计数为 actors 2、roles 1、conversations 2、messages 297、long memories 8、short memories 18、world places 1。

同一读取流程较早生成了一个同样受保护的前置检查点，因禁止破坏性清理而保留：

- `.ema_dev/runtime/mongo-snapshots/pre-realism-atori-correction-2026-07-24T20-20-00.json`
- SHA-256：`957ac1b9c3424049b42552b709b4d058dd96575ae78d470a8c2e4b9c3ef03d7d`
- mode：`0600`

### 恢复说明（只说明流程，不执行）

1. **不得导入当前非空数据库，不得覆盖运行中的 `.ema_dev/runtime/mongodb`。** 仓库恢复实现会对快照所列集合执行清空后插入，只能用于完全为空的新持久数据库。
2. 由服务所有者正常停止写入者后，先验证快照 SHA-256，并在隔离、空的新 Mongo 数据目录上通过 EMA `DatabaseService.restoreFromSnapshot(<snapshot-name>)` 恢复；不得让两个 mongod 指向同一 dbpath。
3. 在隔离恢复环境核对 initialization、actor id/name/count/enabled/role/active revision、配置 presence、对话/记忆计数及 life/world 状态。
4. 只有经批准的事故恢复窗口才可切换；不得删除或覆盖原 `.ema_dev/runtime`。当前任务未执行恢复。

## 7. 变更边界与后续对比键

本次未修改业务数据。更新后至少逐项对比：

- initialization 为 false/complete；
- actor 1 仍为启用的 `atori`，role 1 / `atori`，active revision 按预期前向迁移；actor 2 的删除/禁用状态不被无关改变；
- 全局配置、atori personality/Web Search/channel、身份绑定 presence 不丢失；
- 对话与记忆至少可访问且不存在非预期减少；
- home/current location、world place、连接和活动状态符合纠偏计划；
- server ready 日志与 `.ema_dev/runtime/mongodb` WiredTiger 路径保持不变。
