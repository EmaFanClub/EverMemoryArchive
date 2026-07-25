# EMA 阶段 A（可靠生存）更新前安全基线

- **基线时点：** 2026-07-25 00:40–00:48 CST；Mongo 数据视图取自快照创建时的点时读取。
- **范围：** 真实开发服务、MongoDB 数据库 `ema`、固定持久目录 `.ema_dev/runtime`。
- **安全边界：** 未停止、重启或杀死任何既有进程；未启动第二个 EMA/Mongo writer；未发送测试消息、唤醒角色或运行模型 probe；未修改正式业务记录；未删除、清空、重建、覆盖或切换 runtime。唯一新增 runtime 产物是恢复快照。
- **保密：** 本文不含聊天/记忆/角色提示词/住宅描述正文，不含密钥、Token、endpoint 或渠道标识值。快照包含完整私密数据，仅可作为本机受控恢复材料。
- **并发说明：** 既有服务保持运行，消息、usage、调度元数据可自然追加；后续对比必须以自然增长与发布写入分别归因，不能把点时计数机械视为冻结值。

## 1. Initialization、进程、ready 与固定持久路径

- 实测 `GET http://127.0.0.1:3000/api/v1beta1/initialization` 为 **HTTP 200**：
  - `needsInitialization: false`
  - `setupState.status: complete`
  - `setupState.detectedConfig: true`
- 既有 Next dev PID `870079` 监听 `127.0.0.1:3000`；既有 Mongo PID `773626` 监听 `127.0.0.1:43237`。本轮前后均只观察到一个指向正式 dbpath 的 mongod。
- Mongo 命令行明确包含 `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --port 43237 --noauth`。
- `.ema_dev/runtime/mongodb/WiredTiger` 与 `WiredTiger.wt` 存在且 mode `0600`；Mongo 目录约 **227 MiB**。
- 当前服务批次日志 `2026-07-24_18-12-10-251.jsonl` 实测按序包含：`Database service initialized`、`Global config loaded from database`、`Actors restored`、`Actor boot reconciliation completed`、`Scheduler started`、`Server ready`。日志中的 data root 和 Lance path 均为固定 `.ema_dev/runtime`，且 `resetOnStart: false`。
- 最近日志仍含运行限制信号：actor sleep/background task 失败、一次模型 retry/工具失败、QQ conversation-not-found 拒绝。本文不展开错误正文；这些告警不否定 initialization/ready，但发布前必须单独归因并确认不会形成无界重试或消息丢失。

## 2. Actor 身份、数量与 active revision

Mongo 共 **2** 条 actor、**1** 条 role、**3** 条 character blueprint revision：

| actor id | canonical/role name | enabled | deleted | role | active revision | revision 存在 | personality |
|---:|---|---:|---:|---|---|---:|---:|
| 1 | `atori` | true | 否 | `1 / atori` | `char-dfaaf90d87f8af0a` | 是 | 是 |
| 2 | 无可用 canonical/role name | false | 是 | `2 / role 缺失` | `char-02553795c2b330d7` | 是 | 否 |

删除状态仅按 `deletedAt` presence 判断；未读取或记录 blueprint/prompt 正文。后续不得用新建替代 actor 掩盖身份或 revision 丢失。

## 3. 配置 presence（只记录存在性）

### 全局

| 项目 | presence |
|---|---:|
| singleton global config | 是（1） |
| access token 字段（非空） | 是 |
| default LLM | 是 |
| default Embedding | 是 |
| 全局 Web Search | 否 |
| 全局 channel config | 否 |
| external identity bindings | 是（2） |
| model execution admission | 是（1） |

### Actor

- actor 1 / `atori`：personality、actor-specific Web Search、channel、QQ、WeChat 均存在；actor-specific LLM 不存在（使用全局默认）。
- actor 2（禁用且已删除）：actor-specific Web Search 存在；personality、channel、QQ、WeChat、actor-specific LLM 均不存在。

## 4. Conversations、messages 与 memories

| 数据 | 总数 | actor 1 | actor 2 |
|---|---:|---:|---:|
| conversations | 2 | 2 | 0 |
| conversation messages | 337 | 337 | 0 |
| short-term memories | 24 | 24 | 0 |
| long-term memories | 10 | 10 | 0 |

- short-term kind：activity **21**、day **2**、month **1**。
- 消息与记忆仅计数，未读取或输出正文。
- LanceDB 固定目录 `.ema_dev/runtime/lancedb` 存在，约 **276 KiB**；表目录 `gemini_embedding_2_3072.lance` 存在。
- ready 日志记录向量索引 `state: ready`、fingerprint `gemini_embedding_2_3072`、维度 **3072**；该启动时点为 **8/8** indexed。Mongo 当前 long-term memory 为 10，因此发布前需通过只读诊断重新确认当前 10 条的索引一致性，不能仅凭旧 ready 日志宣称当前 10/10。
- `.ema_dev/runtime/workspace` 存在（约 4 KiB）；未读取角色资源正文。

## 5. Life、world 与 home

actor 1 life state：

- world id `ema-default`；timezone `Asia/Shanghai`
- home location `home-bedroom`；current location `home-bedroom`
- current activity id 字段缺失；running activity **0**
- mood 字段存在；recent completed activity ids **0**

World/home 计数：

- home objects **12**（均为 actor 1）
- world places **1**（actor 1）
- world place connections **0**
- place discoveries **1**
- actor interests **3**；web discoveries **11**；share candidates **0**
- relationship states/events 各 **1**

未读取或输出地点、对象、发现、关系的描述/摘要正文。

## 6. LifeActivity、Agenda 与 projection

### LifeActivity（唯一业务事实基线）

- 总数 **2687**，均属 actor 1。
- status：cancelled **2679**、planned **8**、running **0**、completed **0**。
- type：explore **2679**；bake/clean/garden/read 各 **2**。
- `needsAttentionAt` presence **2681**；`autoRetryDisabled: true` **2681**；最大 `attemptCount` **44**。

### Agenda（执行投影基线）

- jobs **2699**；disabled **2678**；locked **0**；`nextRunAt` presence **2**。
- name：`actor_background` **2691**、`actor_foreground` **8**；type 均为 `normal`。
- scheduler projection candidates **2**；projection epochs **1**。

该显著历史增殖/needs-attention 状态仅记录，不在 A0 清理、重排或 remediation。后续实现必须保持 `LifeActivity.status` 权威，Agenda 只能单向投影，且不得在 boot 按 backlog 调模型。

## 7. Model execution admission

singleton `global` 存在：

- policy version **1**；`manualPaused: false`
- `maxConcurrent: 4`；`maxAttemptsPerWindow: 60`；window **60000 ms**；lease **300000 ms**
- consecutive failure threshold **8**
- failure rate threshold **0.5** / minimum attempts **20**
- circuit cooldown **300000 ms**
- 点时 state：leases **0**、window attempts **8**、consecutive failures **0**、无 circuit-open-until

后续所有文本模型与 Embedding 真实 provider attempt 必须证明经过该统一持久、跨进程原子门禁；Mongo admission 不可用时 fail closed。

## 8. 可恢复快照与校验

阶段 A 将修改持久 Inbox/Outbox、LifeActivity/Agenda、运行中心与数据库边界，属于高风险持久结构更新；在唯一现有 mongod 保持运行时，通过同一 Mongo 连接取得 29 个实际集合的点时 EJSON 快照是符合规则的最小安全恢复点，因此已创建：

- **路径：** `.ema_dev/runtime/mongo-snapshots/stage-a-preupdate-2026-07-25T00-45-00.json`
- **绝对路径：** `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongo-snapshots/stage-a-preupdate-2026-07-25T00-45-00.json`
- **大小：** 9,232,178 bytes
- **owner/group：** `letter:letter`
- **mode：** `0600`
- **SHA-256：** `86b67b4cbd5852283ca5945da21e3586b889167b430f6d192f3634ecd61e7829`
- **格式验证：** MongoDB BSON `EJSON.parse` 重新解析成功（canonical/non-relaxed Extended JSON）。
- **覆盖：** 当时实际存在的全部 **29** 个集合；关键快照计数与本文第 2–7 节一致。
- **写入安全：** `umask 0077`，同目录 exclusive 临时文件写入后原子 rename，并复核 mode/hash；未触碰既有快照。

### 恢复限制（本轮未执行恢复演练）

仓库恢复实现会清空快照列出的目标集合后再插入，**绝不能导入当前非空 `.ema_dev/runtime/mongodb`**。仅允许由服务所有者在批准窗口中，对完全为空的新隔离持久 Mongo dbpath 做恢复演练；不得同时让两个 mongod 指向同一 dbpath，不得删除/覆盖原 runtime。恢复前复核 SHA-256，恢复后按本文 actor/config/conversation-memory/life-world-home/Agenda/admission 键逐项对比。该 JSON 快照覆盖 Mongo，但不包含 LanceDB 与 workspace 文件；涉及两者破坏性迁移前还需在 owner 批准的静止写入窗口制作一致的文件级副本。

## 9. Sandbox 端口与物理隔离基线

检查时 `127.0.0.1:3100`、`:3101`、`:43238`、`:43239` 未监听，仅是点时观察，不构成永久预留。A1 启动前必须重新探测；端口占用时改选空闲端口，禁止杀监听者。

Sandbox 发布必须同时满足：

1. Mongo dbpath/DB/Agenda namespace、Lance、workspace、HTTP 端口均与 `.ema_dev/runtime` 物理隔离；不得复用正式 Mongo `43237` 或正式 dbpath。
2. 默认 mock model、禁用 QQ/微信及主动外发；真实 provider probe 仍走统一 admission。
3. 服务端不能证明 realm 隔离时 fail closed，只允许只读诊断。
4. 测试 teardown 不得引用 `.ema_dev/runtime`；自动化测试角色不得写入正式集合或正式 Lance/workspace。

## 10. 下一阶段发布门禁

A1–A7 在触碰真实服务前必须全部满足：

1. **身份与配置不变：** actor 总数 2；actor 1 仍为 enabled `atori`、role 1、active revision `char-dfaaf90d87f8af0a`；actor 2 仍禁用/删除；关键配置、渠道与 identity binding presence 不丢失。
2. **持久路径不变：** initialization false/complete；ready 恢复链完整；唯一正式 mongod 仍使用 `.ema_dev/runtime/mongodb` WiredTiger；Lance/workspace 路径不切换。
3. **数据不减与零污染：** conversations/messages、short/long memories、home/world/relationship 可访问且无非预期减少；任何计数增长必须可归因。Sandbox testRunId、角色、消息、日程、向量、workspace 与 channel 写入在正式域必须为零。
4. **活动/消息可靠性：** Inbox/Outbox、claim/attempt/fencing/retry 均持久、有界、自然键幂等；`completed` 不回退；Agenda 不反写业务状态；boot/reconcile 不按 actor/backlog 直接调模型。
5. **模型门禁：** LLM/Embedding 无旁路；跨实例原子上限、长请求、Mongo unavailable fail-closed 与 circuit 状态经独立 QA。
6. **启动原子性：** `Server.create()` 故障注入证明 Mongo/Lance/Agenda/scheduler/actor/channel 全部回滚；`stop()` 并发安全且等待创建中 worker。不得通过启动第二个正式 writer 验证。
7. **恢复能力：** 发布前复核本快照 hash；迁移必须前向兼容、幂等、旧字段缺失安全。任何 remediation 先隔离 fixture、默认 dry-run、幂等复跑和无关记录不变证明。
8. **验证裁决：** 相关构建、全量测试、契约测试、100/1000 backlog、连续重启、跨实例竞争和故障注入由独立 QA 通过；P0/P1 未清零不得发布。必须重启时仅原进程所有者在批准窗口正常操作并复用原参数/runtime。

## 11. 已知限制

- 服务未静止，故 Mongo 快照是单次读取流程生成的逻辑点时视图；未执行跨 Mongo/Lance/workspace 的事务一致快照。
- 未执行恢复演练，不能声称快照已完成端到端恢复验证；仅验证了文件权限、hash、EJSON 可解析性与集合覆盖。
- Lance 当前可访问且旧 ready 日志存在，但日志为启动时 8/8，Mongo 当前 long-term memories 为 10；当前向量完整性仍是发布门禁。
- A0 不运行会写正式数据的功能测试、模型 probe、wake、channel probe 或第二 runtime，因此消息端到端与 provider/channel 实时可用性未在正式角色上验证。
