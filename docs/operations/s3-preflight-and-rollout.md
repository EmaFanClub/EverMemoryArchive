# S3 启动预检与发布/回滚门禁

- **取证时间：** 2026-07-26 18:37–18:40 CST
- **阶段：** S3 / W7A / Goal-core
- **依据：** 根目录 `AGENTS.md`、`EMA_PRODUCT_DEVELOPMENT_PLAN.md` S3 与当前 NO-GO、`docs/project/S2_EXECUTION_PLAN.md`
- **isolated-S3 裁决：** **GO**，仅限 physical isolation、zero-paid、synthetic、无 provider、无 production data/authority/outbound 的工程实现与测试
- **production 裁决：** **NO-GO**；本报告不授权 production migration、authority write/switch、真实用户展示、provider/channel/outbound、deployment 或服务重启

## 1. 只读取证边界

本轮仅复用既有 Web/API 和 Mongo 执行只读 HTTP、进程/listener/文件 holder、Mongo metadata/projection/count 及日志检查。未启动、停止、重启或 kill 任何进程，未创建快照，未写 `.ema_dev/runtime`，未启动第二 writer，未调用 provider/channel/outbound；未读取或记录 secret value、配置正文、人格正文、对话/记忆正文或私密 world 内容。配置仅记录 presence。

Mongo 查询是运行中服务的非事务点时读；计数可能随合法运行自然增长。本报告证明观察时状态，不构成历史全量 I/O 审计，也不能替代 rollout 前静止一致快照。

## 2. 真实服务、端口、writer 与 WiredTiger

| 检查 | 实测 |
|---|---|
| Initialization | `GET http://127.0.0.1:3000/api/v1beta1/initialization` HTTP 200；`needsInitialization=false`、`status=complete`、`detectedConfig=true`、`configPath=database:global_config` |
| Web/API | 既有 Next PID `2246686` 监听 `127.0.0.1:3000`；其既有父进程链为 PID `773406→773422→773438→773450→773462→2246686` |
| Mongo singleton | 系统观察到 **1** 个真实 `mongod --dbpath`：PID `773626`，监听 `127.0.0.1:43237` |
| Mongo path/engine | 命令行固定 `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth` |
| WiredTiger holder | `lsof .ema_dev/runtime/mongodb/WiredTiger.wt` 仅 PID `773626`；未观察到第二个固定路径 writer |
| WiredTiger files | `WiredTiger`、`WiredTiger.wt`、`WiredTiger.lock` 均存在且 mode `0600`；Mongo 目录约 **253 MiB** |
| 其他保护根 | LanceDB 约 **428 KiB**；角色 workspace 约 **4 KiB**；均未读取私密内容 |
| Ready 日志 | 与当前服务启动对应的日志存在：UTC `2026-07-24T17:57:12–14Z` 依次记录 `Database service initialized`、`Global config loaded from database`、`Actors restored`、actor 1 boot completed、`Server ready`、`Long term memory vector index ready` |

进程启动时间：Web 父链始于 2026-07-23 22:59:43 CST，Mongo PID `773626` 始于 22:59:54 CST，当前 Next PID `2246686` 始于 2026-07-25 01:57:08 CST。本轮未改变上述 PID、端口或生命周期。

## 3. 角色身份与关键配置 presence

Mongo 物理 actor **3**，active actor **1**；与 S2 最终 Ops 基线一致：

| actor id | 名称 | enabled/deleted | active revision | revision record |
|---:|---|---|---|---|
| 1 | `atori` | true / 否 | `char-dfaaf90d87f8af0a` | 存在（schema v2） |
| 2 | 无 role 名称 | false / 是 | `char-02553795c2b330d7` | 存在（schema v1） |
| 3 | 无 role 名称 | false / 是 | `char-9a082ebcac7ed5f1` | 存在（schema v2） |

配置 presence（不含值）：

- global config、access-token 字段、default LLM、default Embedding 均存在；
- actor 1 personality、Web Search、channel、QQ、WeChat 结构存在；actor-specific LLM/Embedding 不存在，继续继承全局；
- actor 2 仅 Web Search 结构存在；actor-specific LLM/Embedding/channel/QQ/WeChat 不存在；
- actor 3 上述 actor-specific 配置均不存在；
- external identity bindings **2**；model execution admission singleton **1**。

Presence 不证明 provider/channel 可用性；按 zero-paid/no-outbound 边界未 probe。deleted/disabled actor 2/3 是必须保留的不变性对象，不得清除、重建或用新 actor 替代；actor 3 来源在任何 production 变更前仍须解释并冻结。

## 4. 受保护集合计数与 world-state presence

| 资源 | S3 preflight |
|---|---:|
| conversations / messages | 2 / 443 |
| STM / LTM | 67 / 16 |
| LifeActivity / Agenda | 2695 / 2722 |
| Activity status | cancelled 2679 / completed 3 / planned 13 / running 0 |
| inbox / outbox | 51 / 37 |
| scheduler candidates / epochs | 3 / 1 |
| world places / connections / discoveries | 1 / 0 / 1 |
| home objects / actor life states | 12 / 1 |
| relationship states / events | 1 / 1 |
| actor interests / web discoveries / share candidates | 3 / 14 / 3 |
| external identity bindings / model admission | 2 / 1 |
| users / user-own-actors | 1 / 1 |
| token usage records | 11662 |

actor 1 world-state presence：`worldId=ema-default`、timezone 存在、home=`home-bedroom`、current location=`home-living-room`、current activity 不存在、mood 存在。未读取 mood、关系、活动、Goal、对话或记忆正文。

上述全部可比 identity/config/count/world presence 与 `docs/operations/s2-post-verification.md` 的 17:59–18:00 CST 最终基线一致，差异为 **0**。因此在本次观察面上未发现 S2 关闭后漂移；由于服务持续运行且无历史审计，不能扩大声称“所有底层写入均为零”。

## 5. S3 isolated zero-paid synthetic 隔离门禁

isolated S3 只能在以下边界内启动：

1. **物理隔离：** synthetic data root、Mongo namespace/dbpath、LanceDB、workspace、logs/evidence 均须与仓库及 home 的 `.ema_dev/runtime` 双向 realpath 不相交；目标必须为空，runner 只管理自己创建的 child/writer 和空闲端口。
2. **费用与外联为零：** LLM/Embedding/Web Search/provider/channel/outbound 的配置 cap 和实际 attempt 必须为 0；boot、midnight、reconcile、backlog、恢复和测试维护路径 provider=0。禁止借用 production admission 或凭据。
3. **production authority 为零：** 不连接 `127.0.0.1:43237/ema` 执行写入；不迁移、不回填、不切 epoch/flag，不触碰真实 actor、Goal、LifeActivity、Agenda、conversation/memory/world/channel binding。
4. **W7A additive/solo-compatible：** 旧 LifeActivity 缺少新字段时安全读取；禁止启动/迁移时全表回填。Goal 状态仅为 `active/paused/achieved/abandoned`，进展仅来自 committed evidence。
5. **因果与幂等：** Proposal 未接受、用户沉默、decline/rest/no_action 均 effect=0；同 accepted command 重放 authority 结果一致；same aggregate partial/continue/reschedule 使用自然键、CAS/fencing；shared episode 跨 Chat/Scene/Life Moment 只计一次。
6. **L2 canary 仍为 synthetic：** free-window opportunity → Intent → ActionEnvelope → Receipt → Outcome 全链可追踪；4–6 个低风险 affordance 加 rest/no_action；Kernel veto 只给 reason，替代角色选择率=0；不同合法 Intent 可产生不同 committed Activity。
7. **目标隔离：** actor Goal 与 UserOpenLoop 不混为事实；必须有非 Owner 中心 synthetic Goal；W8 未开放，多 participant 请求 fail closed 且 effect=0。
8. **验收要求：** focused/full tests、build、S3 acceptance matrix、双实例竞争、replay、100+ backlog、连续重启和 fault injection 全部通过；provider total=0、production protected delta=0，并由独立 QA 明确 P0=0/P1=0 后才能关闭 isolated S3。

## 6. 恢复、rollout 与 rollback

### 6.1 Isolated 恢复演练

- 仅对 synthetic evidence 创建私密快照（`umask 0077`），记录不含正文/secret 的 hash、collection/index、Lance/workspace coverage manifest；不得写入或复制到 `.ema_dev/runtime`。
- 在另一条全新、空、realpath 不相交的 synthetic root 恢复 Mongo + indexes + LanceDB + workspace；逐集合 count、synthetic actor/revision、Goal/evidence、LifeActivity/Receipt/Outcome、natural keys 与文件 manifest 零 mismatch。
- 重放 restore/migration 两次必须零新增、hash 稳定；旧字段缺失、partial failure、crash/restart、stale fence 和重复 command 必须 fail closed/幂等。
- 演练结束只正常停止本 runner 自己启动的 children；如发现路径碰撞或非本 runner holder，不得 kill，立即停止演练并报告。

### 6.2 未来 production rollout 前置（当前未满足）

1. service owner 在批准的静止写窗口创建 production Mongo + LanceDB + workspace 一致快照，并在不相交的全新空目标完成全栈 restore/index drill；不得覆盖非空 DB。
2. 重新冻结 initialization、3 个 actor 的 ID/name/revision、配置 presence、本文全部保护计数、Goal/LifeActivity/world state、collection/index hashes、ready 链与唯一 WiredTiger holder；解释 actor 3 来源。
3. versioned additive migration 默认 dry-run；两次 dry-run hash 相同，apply + replay 零新增，无关文档/索引 hash 不变；禁止 boot/midnight/reconcile 自动迁移或无条件 `drop/deleteMany/rebuild`。
4. 独立 kill switches 和观测面覆盖 Goal write、Proposal accept、LifeActivity transition、Actor Policy L2、projection/UI/outbound；验证 admission off → 排空 fenced work → 保存 receipt/evidence → forward repair/rollback。
5. flags 默认 off → dual-read compare → isolated shadow namespace → 单 actor/单 Goal/单低风险 transition canary；逐档取得 capability owner 与独立 QA 审批。production/paid/provider/real-user/channel/outbound/deployment 在此之前全部 NO-GO。
6. rollout 后复核 initialization、同一 actor ID/name/revision/count、关键配置、对话/记忆、Goal/LifeActivity/shared episode/world state、ready 日志及固定路径唯一 WiredTiger holder，全部与 rollout 前基线对账。

### 6.3 Rollback 原则

先关闭对应 admission/write/L2 canary，再排空或 fence 掉在途工作并保存自然键、receipt、fence、hash 元数据；优先 additive forward repair。仅在已验证快照、空目标 restore/index drill、owner-controlled 正常切换均有证据时执行 rollback。不得停止 Mongo 代替 kill switch，不得覆盖当前 production DB，不得删除/重建角色、Goal、活动、对话、记忆或 world state，不得用新 actor 掩盖损失。

## 7. 停止条件

任一项发生立即停止 S3 isolated 后续写入/验收并判定 NO-GO：

- synthetic path 与 `.ema_dev/runtime`/repository/home runtime 相交，或出现第二个固定 production dbpath writer；
- 任意 paid/provider/Embedding/Web Search/channel/outbound attempt > 0，或触达 production authority/data；
- actor identity/revision/config presence 变化，任一受保护计数下降，或未经解释的 production count/world/Goal/LifeActivity 漂移；
- Proposal 未接受或用户沉默却生成 Activity；decline/rest/no_action 被 Kernel 替换；Goal 进展无 committed evidence；UserOpenLoop 被写成 actor Goal；
- accepted command 重放 effect>0、shared episode 重复计数、same aggregate 并发产生多 winner、旧 fence/epoch 可写、partial/continue/reschedule 非幂等；
- privacy/authorization 泄漏、W8 multi-participant 非零副作用、跨 actor Goal/Knowledge/Memory 泄漏；
- boot/reconcile/backlog 无界放大、自动重试无终态、模型调用理论上界不可证明，或 fault injection 后资源/worker/writer 泄漏；
- 任一 authority/privacy P0/P1、acceptance evidence tamper 不 fail closed、独立 QA 非 GO。

触发后：关闭本批次 isolated admission，正常停止仅由本批次启动的进程，保留证据并报告；不干预现有 production 服务或 Mongo。

## 8. 最终裁决

- **isolated S3：GO**，严格限于 physical-isolated、zero-paid、synthetic engineering；该 GO 不是 acceptance/上线许可。
- **production：继续 NO-GO。** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` 当前 W1+ authority write/正式迁移等 NO-GO 仍生效；S3 production migration、authority、真实用户展示、paid/provider/channel/outbound/deployment 均未获授权。
- 本轮没有修改/重启现有服务，没有写 `.ema_dev/runtime`，没有启动第二 writer；仅新增本文档。
