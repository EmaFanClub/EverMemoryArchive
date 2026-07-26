# S1 启动门禁、恢复演练与发布方案

- **取证时间：** 2026-07-25 18:17–18:22 CST
- **阶段：** S1 / W0E / G1–G4 preflight
- **Authority implementation 裁决：** **NO-GO**（仅批准继续 OpenSpec/ADR、isolated fixture/stub 与无 provider 的迁移 dry-run；不批准 `.ema_dev/runtime` 新 authority write、authority switch、正式 migration、真实模型 sandbox、shadow 或 canary）
- **依据：** `AGENTS.md`、`EMA_PRODUCT_DEVELOPMENT_PLAN.md` S1/W0E/G1–G4/11、S0 三份 contracts、`docs/project/S1_EXECUTION_PLAN.md`。最终计划当前没有标题为 11.2 的小节（11.1 后为 11.3）；另读设计参考 `docs/design/Ema 聊天系统真实感提升方案.md` 11.2 统一角色蓝图，其 revision/provenance 边界不得被 S1 迁移改写。

## 1. 安全边界与实际服务

全程复用既有 `127.0.0.1:3000` 与唯一正式 Mongo `127.0.0.1:43237`；未停止、重启、kill 任何既有进程，未启动第二个正式 writer，未调用模型/channel probe，未发送消息，未修改 core、WebUI、正式状态或索引。对 `.ema_dev/runtime` 只读；唯一快照及恢复目标写在 gitignored、canonical path 与 runtime 不相交的 `.ema_sandbox/runs/s1-preflight-20260725T1830CST/`。

| 项目            | 实测                                                                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| WebUI/API       | Next PID `2246686`，`127.0.0.1:3000`                                                                                                                                                                                                                                           |
| Initialization  | HTTP 200；`needsInitialization:false`、`status:complete`、`detectedConfig:true`、`configPath:database:global_config`                                                                                                                                                           |
| Mongo           | PID `773626`，`127.0.0.1:43237`；命令行含固定 `--dbpath .../.ema_dev/runtime/mongodb --storageEngine wiredTiger --noauth`                                                                                                                                                      |
| WiredTiger      | `WiredTiger`、`WiredTiger.wt`、`WiredTiger.lock` 存在且 mode `0600`；目录约 238 MiB                                                                                                                                                                                            |
| Lance/workspace | 固定目录约 276 KiB / 4 KiB；Lance 表 `gemini_embedding_2_3072` 实际只读 `countRows()=10`                                                                                                                                                                                       |
| Ready 日志      | 当前进程 stdout/stderr 是 Penguin service socket，`.ema_dev` 无独立当前日志文件，故本轮**无法独立复核当前批次** `Global config loaded` / `Actors restored` / `Server ready` 日志链；现存 `/tmp` 日志不是可靠当前批次证据。Initialization 与真实 DB 可用不能冒充 ready 日志证明 |

恢复演练结束后再次观察：initialization 仍 HTTP 200/false/complete，正式两个端口仍由原 PID 监听，系统仅有原正式 mongod。

## 2. 点时数据完整基线（不含正文/秘密）

逻辑快照按集合顺序读取，服务未静止；计数可能因正常运行自然增长。它不是跨集合事务快照，后续对比须区分自然增长与发布写入。

### 2.1 角色、revision、人格与作息

Mongo 物理 actor 记录 **2**，当前有效 actor **1**：

| actor id | 名称             | enabled/deleted |           role | active revision         | revision/personality/作息                                     |
| -------: | ---------------- | --------------- | -------------: | ----------------------- | ------------------------------------------------------------- |
|        1 | `atori`          | true / 否       |              1 | `char-dfaaf90d87f8af0a` | 存在 / 存在 / blueprint life seed 存在                        |
|        2 | 无可用 role 名称 | false / 是      | 2（role 缺失） | `char-02553795c2b330d7` | revision 存在 / personality 不存在 / blueprint life seed 存在 |

不得用创建替代 actor 掩盖 ID、revision 或历史软删除状态。S1 单角色仅指 allowlist actor 1，不得物理删除 actor 2。

### 2.2 配置 presence

- `global_config=1`；access token 字段非空、default LLM、default Embedding 均存在；全局 Web Search/channel 字段不存在。
- actor 1：actor-specific LLM 不存在（继承全局）；Web Search、channel、QQ、WeChat 配置结构均存在。
- actor 2：actor-specific LLM/channel/QQ/WeChat 不存在；Web Search 配置存在。
- external identity bindings **2**；model execution admission singleton **1**。
- 仅记录 presence；未读取/输出 token、key、endpoint、uid 或配置正文。结构存在不等于 provider/channel liveness；本轮刻意未 probe。

### 2.3 Conversation、memory、Life/Agenda、world

| 资源                     |                                                                      点时值 |
| ------------------------ | --------------------------------------------------------------------------: |
| conversations / messages |                                                       2 / 382（均 actor 1） |
| STM / LTM                |                                                       38 / 10（均 actor 1） |
| STM kinds                |                                                 activity 35、day 2、month 1 |
| Lance rows               |                          10；与 Mongo LTM 10 点时计数一致（未执行语义检索） |
| LifeActivity             |                    2691：cancelled 2679、completed 1、planned 11、running 0 |
| activity type            |                                   explore 2679；bake/clean/garden/read 各 3 |
| retry 风险               |      `needsAttentionAt` 2684、`autoRetryDisabled:true` 2684、max attempt 44 |
| Agenda                   | 2708；disabled 2680、locked 0、nextRunAt 4；background 2697 / foreground 11 |
| projection               |                                                      candidates 2、epochs 1 |
| inbox / outbox           |                                                                     20 / 17 |

actor 1 life state：`worldId=ema-default`、`timezone=Asia/Shanghai`、home `home-bedroom`、current `home-living-room`、无 current activity、mood 存在；location/state projection fencing 字段存在。世界/住宅：places 1、connections 0、discoveries 1、home objects 12、relationship states/events 各 1、interests 3、web discoveries 13、share candidates 1。

Mongo 当时实际 **31 collections / 104 indexes**；逐集合计数和索引定义记录在本机证据 manifest。现有 2691 activity/2708 Agenda 与高 retry 历史是 S1 容量和 boot/reconciliation 风险，不得在本阶段顺手 remediation。

Model admission 点时：policy v1、`manualPaused:false`、max concurrent 4、60 attempts/60s、lease 300s、leases 0。所有 S1 text/Embedding attempt 必须继续经过同一持久跨进程原子 gate；生产实现证据尚未提交。

## 3. 快照、恢复演练与工具安全审查

### 3.1 新恢复点与隔离证据

- 私密快照：`.ema_sandbox/runs/s1-preflight-20260725T1830CST/s1-preflight-mongo-snapshot.ejson`
- manifest：`.ema_sandbox/runs/s1-preflight-20260725T1830CST/snapshot-manifest.json`
- restore evidence：`.ema_sandbox/runs/s1-preflight-20260725T1830CST/restore-evidence.json`
- owner/group `letter:letter`，三者 mode **0600**；snapshot 9,438,712 bytes；SHA-256 `612ef8fcf3b18cee39e4c5f464e4e0a88293724e967cbe012d5aa8e88404c684`。
- canonical EJSON 重解析成功；覆盖快照时实际全部 31 collections。
- 恢复目标 `.ema_sandbox/runs/s1-preflight-20260725T1830CST/restore-target` 为新建空目录，与 `.ema_dev/runtime` canonical path 双向不包含；DB 名 `ema_s1_restore_drill`。
- 实际调用仓库 `MemoryMongo.restoreFromSnapshot`；恢复前 collections=0；恢复后 31 个集合逐一 count 对比，mismatch **0**，actor ID/revision、global config、conversation/messages、STM/LTM、LifeActivity/Agenda、place/connection/home 关键计数一致；结果 **PASS**。演练 mongod 已由本轮正常关闭，未触及正式 mongod。

证据目录 gitignored 且包含完整私密数据，**不得 commit、复制到文档或聊天、上传 artifact 服务**。当前快照不包含 LanceDB/workspace；本轮仅 Mongo schema 预检，若 S1 触碰向量或 workspace 格式，必须由服务 owner 在静止写入窗口另做跨 Mongo/Lance/workspace 一致快照及恢复演练。

### 3.2 既有工具结论：有条件安全，不可直接用于非空目标

仓库 `DBService.snapshot(name, extraCollections)` 能以 canonical EJSON 抓取管理集合，传入实时 `listCollections` 作为 extras 可避免漏集合；但当前实现是**逐集合顺序读取**，没有 snapshot transaction，也没有在方法内保证 `0600`/exclusive create/atomic rename。正式使用必须外层 `umask 0077`、临时文件 `O_EXCL 0600`、fsync、atomic rename、hash/EJSON/coverage 验证。

`Mongo.restoreFromSnapshot` 对快照列出的每个集合先执行无条件 `deleteMany()` 再 `insertMany()`，且不重建 secondary indexes。因此只允许：

1. canonical path 证明为新隔离 target；
2. target DB/collections 完全为空；
3. hash 与 EJSON 验证通过；
4. 恢复后显式执行经批准的 index creation，并与 manifest 的 104 个索引逐项比较；
5. 禁止连接 `.ema_dev/runtime`、禁止覆盖非空 DB，禁止将 `default.json` 放到可能触发误导入的位置。

本轮 count/identity 恢复 PASS 不等于索引恢复 PASS；由于 helper 不恢复索引，当前工具**不能单独作为完整灾备工具**。authority switch 前需补“空目标 restore → index recreate → unique/conflict probe → Lance/workspace（若相关）→ read-only service health”的自动 fail-closed wrapper 与独立 QA。

## 4. S1 additive migration manifest（提案，当前只准 dry-run）

稳定 manifest ID：`s1-w0e-authority-v1`；proposal ID 按 `manifestId|realm|owner|world|actor|sourceCollection|sourceStableId|sourceRevision` canonical encode 后 SHA-256。最终集合名/字段必须由 W0E OpenSpec/ADR 冻结；未冻结前不得 apply。建议仅新增版本化集合/索引：

- mutation request/idempotency receipts（payload hash、authority epoch、execution fence、result_unknown）；
- canonical events + outbox（event ordinal、visibility 单一化、comparable fact token）；
- actor knowledge / subjective experience / episodic memory proposals；
- user open loops；Context Manifest；
- task/actor/world/recipient/monetary budget ledgers与 bounded retry/needs-attention。

**禁止**重命名、删除或回填覆盖现有 actor/personality/blueprint、LifeActivity、Agenda、conversation/message、STM/LTM、world/place/connection/home/presence 字段；现有 LifeActivity 仍是 activity authority，Agenda 仅投影。completed/partial/rescheduled/not-achieved 转换必须由后续 committed result 产生 additive event，不能批量把历史 prose/memory/Agenda 反推为事实。

Dry-run 固定流程：

```text
read current authorityEpoch + collection/index catalog
→ bounded keyset scan (configured max records/time; no startup execution)
→ deterministic proposals + old/new hash + source revision
→ validate same actor/owner/realm/world and source exists
→ detect duplicate natural key / payload-hash mismatch / stale revision / unknown status
→ emit signed/hash manifest summary only; 0 domain write, 0 index change, 0 provider/channel
```

Dry-run 输出必须含 scanned/proposed/noop/conflict/unsupported/bounded-stop 数、每类 reason code、manifest/proposal hash；不得含正文。第二次对同一 fixture dry-run 输出同 hash。Apply 使用 CAS/transaction probe + execution fence：不存在则 insert；同 natural key+同 payload hash 为 replay/noop；同 key 不同 hash、source revision 变化、actor/world 绑定不明、既有事实矛盾均进入 `needs_attention`，**不猜测 merge，不调用模型修复**。单机 Mongo 无法证明所需 transaction 时，改为单文档原子 aggregate/outbox 或受审 saga，否则在 provider/tool 与 authority write 前 fail closed。

Apply 前必备验收：isolated fixture 默认 dry-run、dry-run 两次一致、apply 一次、apply 重跑零新增、100-way 同 key 单 winner、不同 payload 稳定 conflict、故障点逐步重跑、无关集合 document hash/索引定义不变。任何 migration 不得在 boot/midnight/reconciliation 同步路径运行。

## 5. Capacity / model / monetary sheet

### 5.1 冻结 lifetime 与日上界

沿用 S0 contract，所有 timeout、retry、schema-invalid、evaluator、rewrite、tool follow-up 共用一个自然键累计：

| task                                |  text | embedding | input | output | retrieval | context items |
| ----------------------------------- | ----: | --------: | ----: | -----: | --------: | ------------: |
| subjective review / memory proposal |     2 |         2 |   64k |     8k |       16k |            64 |
| proactive narrative candidate       |     2 |         0 |   32k |     4k |        8k |            48 |
| focus/wake autonomous task          |     6 |         4 |   64k |     8k |       16k |           192 |
| recovery/reconciliation             | **0** |     **0** | **0** |  **0** |     **0** |         **0** |

S1 canary actor/day hard caps：background text 6（目标平均≤2）、input 64k、output 8k、retrieval 16k、embedding 12、Review 1、autonomous actions 48、canonical events 128、LTM proposals 2。world/day：`text <= min(6*A,20)`、`embedding <= min(12*A,40)`；S1 `A=1`，故 6/12。无 deterministic eligible candidate、boot/midnight/reconciliation 均严格 0 provider attempt。会话内每轮至多一个主要问题；不为每项 activity 自动生成 diary/share。

当前正式规模 `A=1`、LifeActivity 2691、Agenda 2708 不改变上述上界；backlog 只能投影 bounded、自然键去重的 eligible keys，不能把历史 2691 条直接变成模型任务。G1 必测 1/3/10/100 actors × 100/1000 backlog；G2 仍只允许一个 synthetic actor 和稀疏 deterministic candidates。

### 5.2 Monetary（fail closed）

本仓库没有已批准的 provider price revision、currency 与 billing-cycle 数值 cap；因此**生产/G3/G4** monetary admission 仍为 **NO-GO / effective cap 0**，不能用模型目录默认值猜价格。用户于 2026-07-25 单独接受 G2 费用由上游限制，并批准 9.2 的本地 attempt/token 二次 hard cap；该例外仅适用于物理隔离 G2，不能外推到生产。Ops sheet 的生产必填项：

```text
priceRevision, currency, billingCycleId,
pInputMicrosPerToken, pOutputMicrosPerToken, pRetrievalMicrosPerToken,
pTextAttemptMicros, pEmbeddingAttemptMicros,
maxTaskReserveMicros, actorDayCapMicros, worldDayCapMicros, globalCycleCapMicros
```

`attemptReserve = worst-case tokens*versioned prices + attempt fees`，provider attempt 前以 `monetaryKey|taskNaturalKey|fencedAttemptNo` 原子 reserve；完成后按实际 usage 结算/释放差额，timeout 按 provider 计费事实结算。字段缺失、价格 revision stale、余额不足或 Mongo unavailable → `needs_attention: monetary_budget_exhausted/config_missing`，不得换 provider/key 逃逸。生产接入前由 owner 填真实价格与货币 cap，并验证 reserve 永不超 cycle cap；G2 则必须先实现并验证 9.2 的本地 lifetime hard cap。

## 6. G1 → G4 staged rollout

| Gate                         | 允许动作                                                              | 进入条件                                                                           | 退出/观察                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| G1 physical isolated stub    | `.ema_sandbox/runs/<id>`；mock provider/channel；迁移 fixture/dry-run | path/namespace/teardown containment、W0E OpenSpec/ADR、manifest v1                 | 1/3/10/100 actor，100/1000 backlog；100-way race、双实例、长请求、连续重启、lease/timeout、auth revoke、Mongo fault；0 provider/channel；P0/P1=0 |
| G2 sparse real-model sandbox | 仅 deterministic eligible synthetic candidate；正式角色/渠道禁止      | 用户费用授权；9.2 本地 hard cap 的持久原子实现；统一 admission gate；G1 独立 QA GO | timeout/schema invalid/budget/Embedding failure 均 bounded；domain action 不因 narrative 重做；cost/SLO 达标；人工安全盲评                       |
| G3 production dark/shadow    | **只读** committed facts；shadow namespace/audit；不展示不外发        | G2 GO；当前 ready-log 缺口关闭；privacy/as-of snapshot 证明                        | 不设固定历时；预注册安全样本足；审计候选、重复、quiet hours、privacy、cost、expected decision；正式 authority/索引 document hash 不变                         |
| G4 allowlist UI canary       | 1 actor、1 event/category、non-outbound UI、明确 consent              | migration apply/authority switch 单独批准；restore+index drill；G3/QA GO           | 不设固定历时；完成预注册安全样本；一次仅变化一个维度；角色/配置/会话/记忆/世界不变性；无严重错误、无外发                                                            |

G1/G2 不得访问 `.ema_dev/runtime`；G3 不新增正式 authority write；G4 也不批准地图、多角色或外部渠道。每 gate 均需独立 QA 明确 GO，不能因全量测试通过自动晋级。

## 7. Rollback、forward repair 与 kill switches

### 7.1 发布/authority switch 顺序

1. 关闭所有 S1 开关，验证 legacy read/write 行为；记录本表基线、当前 ready 链、collection/index hashes。
2. 服务 owner 在批准窗口创建一致快照；isolated full restore/index probe PASS。
3. dry-run manifest → 审批 → bounded additive apply；旧 binary 因 authority epoch stale 必须 fail closed。
4. dual-read compare（new authority 不写）→ shadow write 到隔离 namespace → 单 actor/event canary。
5. 只有 event/outbox/fact token/knowledge/budget/retry 与数据不变性均 PASS 才 CAS 切 epoch；一次只开一个开关。

### 7.2 独立 kill switches（持久、默认 off、模型不可覆盖）

`w0e.authorityWrites`、`w0e.eventProjection`、`w0e.knowledgeProjection`、`subjectiveReview`、`memoryProposal`、`userOpenLoop`、`planning`、`review`、`evaluator`、`embedding`、`proactiveCandidateGeneration`、`proactiveNarrativeGeneration`、`proactiveOutbound`（S1 恒 false）、`sse`、每个 proactive category/channel、`migrationApply`、`shadowWriter`、`allowlistUi`。另设 global provider admission pause；不得关闭 Mongo 服务来代替逻辑 kill switch。

触发：payload conflict/duplicate fact、fence violation、result_unknown 无法收敛、budget overspend、provider bypass、privacy/epoch violation、boot/reconciliation provider attempt>0、角色/配置/会话/记忆/世界减少、任何外发、P0/P1 或零容忍操纵事件。动作顺序：关闭对应 admission/authority 开关 → 保留 DB/审计 → 停新责任创建 → 将不确定任务置 `needs_attention` → 只读取证；不删数据、不恢复覆盖 live DB、不重发 delivery_unknown。

### 7.3 Rollback 与 forward repair

- **代码 rollback：** 关闭新开关并回旧 read path；旧 binary 必须能读取缺失新字段并忽略 additive collections，且 authority epoch 不匹配时拒绝新 mutation。
- **数据 rollback：** 默认**不做** live snapshot restore，不删除 canonical event/receipt/ledger。已提交事实不可由代码回滚抹去；保留审计，切回只读。
- **Forward repair：** 默认 dry-run，以原 natural key/source revision 生成 versioned repair proposal；同 hash noop，不同 hash conflict；只允许追加 correction/supersession event、收紧余额、结束为 needs-attention、重建可验证 projection/index。不得编辑历史、增加预算、创建 successor key 或由 narrative/memory 修复事实。
- 只有 live DB 丢失且服务 owner 已正常停止全部 writers、目标为完全空新目录、hash/coverage 已验证时，才可按灾备程序恢复；恢复后先 index/Lance/workspace/identity/read-only health 验证，再决定是否切流量。

## 8. 当前阻断项与裁决

**Authority implementation NO-GO**，原因：

1. W0E OpenSpec/ADR、最终 collection/index/schema 与 authority epoch switch 尚未交付/冻结；本 manifest 只能是 ops 提案。
2. 生产 receipt/CAS/fencing/result_unknown/event/outbox/fact token/knowledge/budget/retry 的跨进程原子实现及 transaction probe 尚无可执行证据。
3. 生产 monetary price revision/currency/cycle cap 缺失，故 G3/G4 provider admission 必须为 0；G2 虽有用户费用授权与本地 cap，但专用 runner/ledger 尚未实现。
4. 当前批次 ready 日志链不可直接取得；需服务 owner 提供非敏感、持久可审计日志或 diagnostics。
5. 既有 restore helper 会 `deleteMany()` 且不重建索引；本轮仅空目标文档恢复 PASS，完整 index/Lance/workspace 恢复 wrapper 未验收。
6. G1 S1-specific migration idempotency/conflict/fault matrix、G2–G4 覆盖度证据窗口与独立 QA 尚未执行。

**允许继续：** isolated G1 stub/fixture、OpenSpec/ADR、默认 dry-run migration verifier、恢复 wrapper 和 price-sheet 审批；均不得触碰 `.ema_dev/runtime`。上述 1–6 清零且独立 QA GO 后，Ops 才可重新评估“isolated authority implementation GO”；这仍不自动授权 G2/G3/G4 或正式 production authority switch。

### 8.1 本轮实际命令类别与限制

实际执行了：`cat/sed/rg/find/git status` 文档/源码只读审查；`ps/ss/readlink/stat/du` 服务与路径取证；`curl GET /api/v1beta1/initialization`；Mongo Node driver 的 `listCollections/find/count/indexes`；Lance `tableNames/openTable/countRows`；SHA-256/EJSON parse；自写逻辑 EJSON snapshot（exclusive 0600 + fsync + atomic rename）；仓库 `MemoryMongo.restoreFromSnapshot` 仅对新隔离空 dbpath；恢复后 count/identity 比对并正常关闭该演练 mongod。

未执行：POST/PATCH/DELETE API、provider/channel probe、migration apply、index create/drop、remediation、正式 DB restore、服务 restart/stop、进程 kill。命令输出中的秘密和正文未写入本文；私密 snapshot 仅留本机 ignored evidence 目录。

关键命令（连接参数与路径均为本轮实际值；脚本本体保留在 agent scratchpad，不作为生产工具）：

```bash
ps -eo pid,ppid,lstart,cmd --sort=pid
ss -ltnp
curl http://127.0.0.1:3000/api/v1beta1/initialization
stat -c '%a %U:%G %s %n' .ema_dev/runtime/mongodb/WiredTiger{,.wt,.lock}
du -sh .ema_dev/runtime/{mongodb,lancedb,workspace}
# Node Mongo driver: mongodb://127.0.0.1:43237/ema
# listCollections({nameOnly:true}), find({}).toArray(), indexes(), countDocuments()
# LanceDB: connect(.ema_dev/runtime/lancedb), tableNames(), openTable(), countRows()
sha256sum .ema_sandbox/runs/s1-preflight-20260725T1830CST/s1-preflight-mongo-snapshot.ejson
./node_modules/.bin/tsx <scratchpad>/restore-drill.ts
node scripts/check-doc-governance.mjs
git diff --check -- docs/operations/s1-preflight-and-rollout.md docs/project/document-registry.json
```

## 9. G2 preflight（2026-07-25 20:15 CST）

### 9.1 用户授权、只读取证与隔离配置

用户已明确授权 G2 复用 atori 当前模型配置，并接受费用由 provider/上游账户限制；本批准不延伸至 G3/G4，也不构成生产接入批准。本轮只读正式 Mongo 一次，实际解析路径为：actor `1` / role `1` / `atori` 未配置 actor-specific LLM，因此继承 `database:global_config[id=global].defaultLlm`。当前模型标识实测为 **`gpt-5.6-luna`**；隔离配置保留 model/base URL/thinking level 与一个本地 credential reference，文档、证据和终端输出均不含 key。

最低 synthetic 配置已写入 gitignored 私有目录 `.ema_sandbox/runs/s1-g2-preflight-20260725T2015CST/`：

- `synthetic-config.json`：synthetic actor/realm/world、模型非秘密配置引用、二次硬 cap、stop 条件；
- `provider-credential.json`：仅供该隔离 run 引用的 credential，mode `0600`，不得提交、复制到文档/聊天或上传 artifact；
- `preflight-evidence.json`：身份、模型标识、引用、hash 及 `providerAttemptCount:0`，不含 credential 值。

目录 mode `0700`，文件均为 `0600`。未复制 atori 人格、蓝图、conversation/message、STM/LTM、Lance、workspace、world/life/Agenda 或渠道绑定；synthetic persona 是中性固定文本。未启动 sandbox/服务、未调用 provider/channel、未写正式库、未重启或接生产。正式 Next/Mongo 仍为原 PID `2246686` / `773626`，端口仍为 `3000` / `43237`。

### 9.2 批准的本地二次硬门禁 `s1-g2-local-cap-v1`

上游计费/额度限制是第一层；以下本地 lifetime ledger 是**必须在 dispatch 前原子 reserve**的第二层，retry、timeout、schema-invalid、rewrite/evaluator 全部计入，不得通过新 task key、换模型、换 credential 或重启重置：

| 维度                        |                            整个 G2 execution window 硬 cap |         单 task / 单 attempt cap |
| --------------------------- | ---------------------------------------------------------: | -------------------------------: |
| text provider attempts      |                                                      **4** |                     **1 / task** |
| Embedding provider attempts |                                                      **0** |                            **0** |
| input tokens                |                                                 **32,768** |              **8,192 / attempt** |
| output tokens               |                                                  **4,096** |              **1,024 / attempt** |
| retrieval tokens            |                                                      **0** |                            **0** |
| context items               |                                                     **16** | 由 4 个固定 synthetic cases 共用 |
| concurrency                 |                                                      **1** |                            **1** |
| provider/channel/outbound   | text 模型仅在另行 enable 后允许；channel/outbound **恒 0** |                             同左 |

执行器必须在调用前同时取得 persistent atomic provider-attempt gate 与上述 task-lifetime reserve；任一不可用、usage 缺失/超界、模型/config drift 均 fail closed。timeout 或 `result_unknown` 当次立即停止整个 run，不自动补发。四个固定 case 最多各一次：正常、schema-invalid、provider error、timeout/abort；故障注入若不需要真实 dispatch，应优先本地注入并保持真实 attempt 更低。该 cap 不批准 Embedding，也不批准 autonomous follow-up、tool、web search、channel 或 outbound。

### 9.3 G2 execution 裁决

**G2 preflight：PASS / prepared-disabled。G2 real-model execution：NO-GO（当前）。**

阻断不是用户费用授权，而是当前仓库的 S1 grounded-conversation package 只有 admission planning，明确没有 provider client；现有 production global model gate 只覆盖 attempts/window/concurrency，不等价于上述按 task 持久累计的 token/attempt hard cap。尚无一个已验证的 G2 runner 能够同时证明：

1. 只读取该 synthetic config，执行后不再访问 `.ema_dev/runtime`；
2. 在每次 provider dispatch 前跨进程原子 reserve `s1-g2-local-cap-v1`，并按实际 usage settle；
3. token usage 缺失、timeout、schema-invalid 与进程中断均不会绕过 lifetime cap；
4. provider adapter 接入统一 global gate，无旁路；
5. channel/outbound 的结构性零与 run 后无残留 writer/process。

因此本轮只批准 cap 和 prepared-disabled 配置，不执行任何真实 attempt。最小解阻项是交付专用 isolated G2 runner + persistent ledger，增加 cap exhaustion、missing usage、timeout/abort、双进程竞争和重启测试，独立 QA PASS 后由 Ops 重新裁决；不得临时借用 production Server/ActorWorker 来跑 probe。

### 9.4 生产接入前仍需事项

即使 G2 后续 GO，生产接入仍为 **NO-GO**，至少还需：

- 用户按计划亲自托管 G3/G4；任何 agent 不得代用户接生产或重启服务；
- 关闭当前 ready-log 证据缺口，提供非秘密、持久 diagnostics；
- 冻结 W0E OpenSpec/ADR、authority epoch、最终 schema/index，并完成 production atomic receipt/CAS/fencing/result-unknown/outbox/budget 实现；
- 空目标 restore 后重建 104 个索引及 conflict probe；若触及 Lance/workspace，再做跨存储一致恢复演练；
- migration 默认 dry-run、幂等复跑、无关记录 hash/index 不变与独立 QA；
- G3 只读 shadow 满足 as-of/privacy/quiet-hours/dedupe/cost/expected-decision 证据；G4 另取明确 consent/allowlist/authority switch 批准；
- 生产前/后核验 initialization、同一 actor ID/名称/数量、关键配置、conversation/memory、相关 world state、ready 链与固定 WiredTiger 目录。

## 10. 用户托管上线后观察 runbook（G3/G4，默认关闭、non-outbound）

本节保留每日检查作为可选监测节奏，不要求连续 14 天或任一阶段满 7 天。G3/G4 晋级由预注册安全覆盖、数据不变性、回退能力和独立 QA 决定。

### 10.1 固定边界与启用顺序

证据按预注册覆盖度组织，不设连续 14×24 小时或 G3/G4 各 7 天的最低历时。证据缺失、服务/配置变更或 stop 事件必须标记；缺失区间不得宣称已验证，但不重启日历计时。所有 S1 开关默认 false；启动/重启不得自动恢复 enable。固定 `proactiveOutbound=false`、所有 channel category=false、tool/web search=false；G3 不展示、只写隔离 shadow audit，G4 也仅 non-outbound allowlist UI。

用户每次只允许按以下顺序手工改变一个维度，并记录时间、审批人、版本/hash：

1. 确认全部 off，取身份/配置/数据/hash/ready 基线；
2. 仅打开 `shadowReader=true`，production authority writes、migration apply、channel/outbound 均 false；
3. G3 完成预注册安全覆盖并由独立 QA 书面 GO；不满足则保持 G4 off；
4. 用户另行明确 consent 后，仅打开 `allowlistUi=true`，限定一个 actor 和一个 event category；仍 non-outbound；
5. 完成当前窗口不变性核验；任何扩大范围均作为新变更重新取得对应安全证据，不沿用无关能力批准。

### 10.2 每日指标与证据（不得记录正文或秘密）

每个预注册证据窗口采集并保留版本化摘要/hash；每日采集可作为上线后监测节奏，但不构成晋级时钟：

| 指标                                | 通过条件                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| initialization / ready / WiredTiger | initialization 200、false/complete；ready 链可审计；dbpath 仍为 `.ema_dev/runtime/mongodb`                   |
| actor/配置不变性                    | actor ID/name/count、revision/personality/schedule、LLM/Embedding/channel presence 与基线一致                |
| 数据不变性                          | conversation/memory/world 关键计数不减少；authority/index hashes 无未批准变化                                |
| provider bound                      | boot/midnight/reconciliation/no-candidate=0；窗口累计不超批准 gate；无旁路                                   |
| candidate quality                   | deterministic eligible/suppressed/reason 分布；duplicate source=0；expired/private/invalid=0 admitted        |
| grounding/privacy                   | fact token/as-of/scope 验证 100%；跨 actor/owner/realm/world 泄漏=0                                          |
| outbound                            | channel/outbox/delivery attempt=0；`proactiveOutbound=false`                                                 |
| UI（仅 G4）                         | 仅 allowlist actor/category 可见；非 allowlist 展示=0；用户可 ignore/skip/correct/end                        |
| reliability/cost                    | timeout/schema-invalid/result_unknown/needs_attention、latency p50/p95、attempt/token/cost摘要；所有异常有界 |
| ethics                              | manipulation、依赖强化、压力式追问、quiet-hours 违规=0；人工盲评样本和 verdict 留摘要                        |

### 10.3 立即停止条件与动作

以下任一项即停止，不等待日终：任何 outbound/channel attempt；生产 authority/索引非预期写；角色/配置/会话/记忆/world 丢失或替代 actor；provider gate bypass/overspend；boot/reconciliation attempt>0；跨 scope/privacy 泄漏；fence/epoch/fact-token 违规；重复 canonical fact；无法收敛的 `result_unknown`；P0/P1；零容忍操纵或用户撤回 consent。

动作顺序：持久关闭对应 feature admission，再关闭 `allowlistUi`/`shadowReader`，确认 `proactiveOutbound=false` 和 global provider pause（仅在 provider 风险时）；停止创建新责任，把不确定项置 `needs_attention`；保留 DB/audit/hash 只读取证。不得删除记录、覆盖 live DB、重发 unknown delivery、扩大预算或通过重启“清状态”。

### 10.4 回滚与恢复判定

- UI/shadow 回滚：回到 legacy read path，所有 S1 开关 false；已产生的隔离 audit 保留。
- 代码回滚：只能由用户/服务 owner 在批准窗口执行；旧 binary 遇到更高 authority epoch 必须 fail closed。
- 数据：默认 forward repair，不做 live snapshot restore，不删除 canonical event/receipt/ledger；使用同 natural key 追加 correction/supersession。
- 仅 live DB 丢失且所有 writers 已由其 owner 正常停止、目标为空新目录、snapshot/hash/index/Lance/workspace 条件齐备时，才走灾备恢复。
- 恢复后重新取得 initialization、actor/config、conversation/memory/world、ready 与 WiredTiger 全基线；独立 QA 明确 GO 前保持默认关闭；修复后建立新的可审计证据窗口，不要求等待固定天数。

## 11. G2 新 run 冻结复审（2026-07-25 20:31 CST）

### 11.1 旧 run 处置与新 run 身份

首次真实批 `s1-g2-real-20260725` 的 4 个 text attempts 已全部计费式入账并以 `usage_over_reservation` fail closed。该账本不可重置、覆盖、退款式抵扣或拼接为通过样本；4 次均永久计入 G2 aggregate audit。后续只能使用新 run **`s1-g2-real-v2-20260725`**，私有冻结 manifest 位于 gitignored 的 `.ema_sandbox/runs/s1-g2-real-v2-20260725/run-manifest.json`，当前状态 `frozen-disabled`。

### 11.2 usage 口径和 reserve/settle 修复

首次失败根因是 dispatch 前按 Context Manifest 的估算 `512 input / 256 output` 预留，而不是已批准的 per-attempt worst case。现已把唯一 G2 adapter 修为每次 dispatch 前固定原子预留 **8,192 input + 1,024 output = 9,216 total tokens**，不得由 manifest、prompt 实测长度或模型自报下调预留。

冻结口径如下：

- `inputTokens = cachedTokens + promptTokens`；当前 AgentHub 的 `promptTokens` 是 non-cached input；
- `reasoningTokens = thoughtTokens`；reasoning 计入 output cap，不是免费或另一个可绕过的 bucket；
- `outputTokens = thoughtTokens + responseTokens`；
- `totalTokens = cachedTokens + promptTokens + thoughtTokens + responseTokens`；
- 完整且非负整数的 usage 返回后，ledger 仅原子释放 `reserved - actual`；usage 缺失、非法、重复 settle 或任一 bucket 超 reservation，转 `needs_attention`，不释放预留、不追加普通 key attempt。

attempt 数在 reserve 时消耗，不因成功、schema invalid、timeout 或 settle 而释放。普通 key 固定 1 attempt；本 run 也选择故障 key 各 1 attempt，不使用 QA 允许但非必需的第 2 次。

### 11.3 最小真实样本与 aggregate cap

按 `docs/quality/s1-g2-acceptance-plan.md`，24 个正常不同 natural keys 是不可缩减的质量 pilot 下限。为完成其中必须真实 admission 的故障边界，另预注册 4 个 timeout key 与 4 个 response→strict-schema-boundary key，各 1 次 text attempt。budget exhausted、六类 negative controls、maintenance/restart 以及 Embedding fault 均在 provider 前或本地边界验证，真实 attempt=0。

因此冻结上界为：

| 项目                           |   新 run 上界 |  连同旧 run aggregate audit |
| ------------------------------ | ------------: | --------------------------: |
| 正常 text                      |            24 | 旧 4 次不得算作正常通过样本 |
| timeout/schema fault text      |         4 + 4 |                        同左 |
| text provider attempts         |        **32** |       **36 = 旧 4 + 新 32** |
| input tokens                   |   **262,144** | 旧 usage 另列，不冲减新账本 |
| reasoning+response tokens      |    **32,768** |                        同左 |
| total tokens                   |   **294,912** |                        同左 |
| Embedding / channel / outbound | **0 / 0 / 0** |               **0 / 0 / 0** |
| concurrency                    |         **1** |                       **1** |

aggregate 36 小于 QA 预注册的 40 text-attempt 计划上界；不得把余量 4 mint 为普通重试、rewrite、evaluator 或替补的额外 attempt。若正常 key 失败，保留失败并只能用预冻结替补 key占用 24 个 normal slots 中尚未 dispatch 的 slot；若已达 24 normal attempts仍不足 24 个可评价输出，本 run 直接 NO-GO，不加预算。Embedding 继续为 0；这意味着 QA 原计划的真实 Embedding fault cell只能记录“本 run policy 禁用/0-call”，不得宣称完成真实 Embedding provider 故障验收。

### 11.4 Execution 裁决

**新 run 已冻结；当前 real execution：NO-GO。**

reserve/settle 与 reasoning/total 口径的实现和 focused test 已补齐，但当前专用 runner仍只构造四种 outcome各 1 条，尚未实现/冻结：24 个不同 natural keys 的完整 coverage/fixture hashes、4 timeout + 4 schema-boundary fault dispatch、deadline unwind 证据、blind A/B items与成本/账单 reconciliation。直接执行会再次形成一个不能满足 QA acceptance 的不完整真实批，违反“新 run 完整批次、不得拼接挑选”。

解禁只需补齐上述新 run executable matrix并由 QA核对 manifest hash；不得改变本节 run ID、32/36 attempts cap、8,192/1,024 reserve、Embedding=0、outbound=0、concurrency=1或普通 key 1 attempt。任何变更都必须另建 run ID，不能原地解冻本 manifest。

## 12. G2 v2 matrix 不可变 manifest revision（2026-07-25 20:53 CST）

保留旧 `s1-g2-real-v2-20260725` frozen 文件原样，创建新 lineage **`s1-g2-real-v3-20260725`**。runner 对 exact manifest bytes 的 SHA-256、完整 24-key fixture map、fixture-set hash、usage-mapping fixture hash及 checkpoint lineage 均 fail closed；仅接受 file credential reference，不把 credential 写入 manifest 或审批。

冻结值：fixture-set `7d557291237ddf9e2aa5f7e58bd7d35cc2851801b7251c67f62f231db79810bb`，usage fixture `82c6746afc57c40b346ad84f946b66d8bc486a59ec608098a9be5d187f708320`，24 normal keys，分层 C1/C2/C3/C4 新增调用数 `1/3/8/12`。新 run lifetime text cap=`25`，Embedding=`0`，单 key=`1`，每次最坏预留 `8192 input + 1024 reasoning+response`，并发=`1`，channel/outbound=`0`；连同不可抵扣旧 4 次，program aggregate cap=`29`。timeout/schema fault 默认在 provider 前本地注入（0-call）；真实 F1 仅在独立 QA 明确要求时执行，且占同一个 25 次 lifetime cap，不得额外增发或重试。

manifest exact-bytes SHA-256 为 `1a4478c2cbf0af0ee0e5aad66209201d4fb7de34e79b771301afa800977fd0dc`。Ops approval 已绑定该 hash；任何字节、fixture、模型、deadline、cap 或 containment 漂移都会使审批失效，必须另建 revision。manifest 保持 `frozen-disabled`，joint execution approval 中 `qaApproved=false`。

**Execution 裁决：NO-GO。** 当前只具 Ops approval，缺少独立 QA 对同一 exact hash 的批准；不得执行 P0/C1/C2/C3/C4/F1 paid provider dispatch。QA 批准时必须新建绑定同 hash 的审批事实并按 runner 要求将 manifest 另建不可变 execution-approved revision，不得覆写本 frozen revision。

## 13. G2 execution-approved 不可变 v4 revision（2026-07-25 21:01 CST）

QA 复核指出 v3 唯一状态机阻断是 manifest `state=frozen-disabled`，而 runner 的 joint approval 路径要求 `state=execution-approved`。不修改 v2/v3 frozen 文件，现另建 **`s1-g2-real-v4-20260725`**，`revisionOf=s1-g2-real-v3-20260725`，状态冻结为 `execution-approved`。除新 run identity、revision lineage、隔离 dataRoot 和该状态转换外，v3 的 model、完整 24-key matrix、fixture hashes、blind seed、stages/deadlines、usage mapping、containment 与所有 cap 内容保持一致。

v4 exact manifest SHA-256 为 `6884abf195c27e34a534a4853f8472ec6ad51b5c4b4ad2a8ea6618404dfa6d34`；Ops approval 已绑定该 exact hash，`opsApproved=true`。本 Ops revision **未自签 QA**，审批事实保持 `qaApproved=false`。runner 已校验 v4 exact format；状态机进一步要求 `prepare` 与 `resume` 都必须在缺独立 QA approval 时 fail closed，不得借 prepare 创建可执行 lineage 绕过 joint approval。

**Execution 裁决仍为 NO-GO。** `execution-approved` 是 manifest 状态机前置状态，不等于 joint authorization；只有独立 QA 将其批准绑定到上述 exact hash 后，runner 才可通过 approval gate。任何 manifest 字节变化均使现有 Ops approval 失效。

## 14. G2 immutable diagnostic v5（2026-07-25）

v4 保持 `stopped/C1` terminal：不修改、不 resume、不补样本。其唯一 C1 错误只留下非结构化 `Error`，不能据此判断 provider/guard failure 类别；现有 adapter 已改为只检查有界结构字段，并仅允许持久化 allowlist `category`、规范化 `code` 与 100–599 整数 `status`，禁止记录 message/body/prompt/URL/header 或 provider 任意值。

为单独验证该诊断链，已冻结 **`s1-g2-diagnostic-v5-20260725`**，`revisionOf=s1-g2-real-v4-20260725`，`runKind=immutable-diagnostic`，manifest state=`execution-approved`。它只包含原冻结顺序的 C1 slot 1，沿用同一 fixture-set/slot hash、model/baseUrl/thinking level、usage mapping、30s deadline 与每次最坏预留 `8192 input + 1024 reasoning+response = 9216 total`。本 run lifetime 硬上界为 text=`1`、Embedding=`0`、channel/outbound=`0/0`、concurrency=`1`、单 key attempt=`1`、retry=`0`；历史累计 paid text=`5` 不抵扣也不重算，因此执行后项目累计最多为 `6`。

v5 exact manifest SHA-256 为 `f8f18d25153bed061576fb9bacc3eb0ec2e6d1d1196a39cf96cb9c82c7e7ac63`。Ops approval 已绑定该 exact hash（`opsApproved=true`）；`qaApproved=false`，因此当前 **NO-GO**，不得把 `state=execution-approved` 解释为 Ops 单签即可 dispatch。任何 manifest 字节变化都会使本签名失效，必须另建 revision。

唯一允许的后续执行（仍须独立 QA 对 exact hash 批准及显式 paid-dispatch）是一次 C1：

- 若 provider response 成功、usage 完整且 reserve/settle 成功，本 run 立即以 diagnostic-only terminal 完成；该结果只证明诊断路径，**不得拼接、计入、替代或挑选进冻结的 24 normal 样本批次**，acceptance batch credit 始终为 0。
- 若失败，只持久化新安全结构化 category（以及可选规范 code/status）并按该 category terminal stop；不得重试、继续 C2–C4/F1、补位或扩大 cap。
- 缩减不变量：任何 Embedding、channel、outbound、生产数据访问、第二次 text dispatch、usage 缺失/非法/超 reserve、timeout/result_unknown 或 manifest/fixture/model drift 均立即 fail closed。

本次仅创建并冻结 manifest、Ops hash 审批、初始 checkpoint 与 fixture hash 证据；provider/Embedding/channel/outbound 调用均未执行，v5 观察 attempt count=`0`。

## 13. G2 final full-matrix immutable v7 freeze（2026-07-25 21:50 CST）

v6 diagnostic 实际成功且终态账本记录 `strict_schema_and_grounding_valid`；usage 已完整 reserve/settle。该 diagnostic acceptance credit 仍为 0，不拼接进入正常批。项目历史真实 text provider attempts 因而固定为 **6**。

Ops 已创建最终不可变 run `s1-g2-full-matrix-v7-20260725`，私有证据目录为 `.ema_sandbox/runs/s1-g2-full-matrix-v7-20260725/`。冻结约束：沿用原 24 个 fixture exact hashes 与 fixture-set SHA-256 `7d557291237ddf9e2aa5f7e58bd7d35cc2851801b7251c67f62f231db79810bb`；C1/C2/C3/C4 paid increments=`1/3/8/12`；每个 normal natural key 恰好 1 次；v7 text lifetime cap=`24`；不运行真实 F1/fault，不允许 retry/replacement/rewrite/evaluator/follow-up；Embedding/channel/outbound=`0/0/0`；concurrency=`1`。新 attempts≤24，连同历史 6 次 aggregate≤30。

runner contract 从当前源码导出并冻结：version `g2-full-matrix-runner-v2`，stable contract SHA-256 `73ca13f2408b69a36e6301277d6357845a4176f06349ea3222596bebd9b92e9c`。manifest 同时记录 runner、run-control 与 executable 的 exact source-file hashes。执行矩阵只包含 `P0→C1→C2→C3→C4`：P0 为 0-call 本地 fault/usage mapping；每个 paid layer 完成后必须持久 `paused`，下一层须显式 resume 后再次显式 paid dispatch；任何非 ok、strict-schema/grounding invalid、usage 未完整 settle、cap/binding/fixture drift 或越界立即 terminal stop。

exact manifest SHA-256：

```text
e2d19250913359cf3cf4abf2ace406c068e42d2373c2875d42f2264cb805b602
```

manifest state 为 `execution-approved`；Ops signature 已绑定 exact manifest hash、runner version 与 contract hash。`execution-approval.json` 明确 `qaApproved:false`，未生成 checkpoint、未创建 attempt ledger、未调用 provider/Embedding/channel/outbound。实际 fail-closed prepare 在 QA false 时 exit 1，报 joint approval mismatch。故当前执行权限仍为 **NO-GO pending independent QA exact-hash signature**；QA 签名前不得 prepare/resume/dispatch。任何 manifest byte、fixture、model/config、cap、stage 或 runner source/contract 变化均须新 run/hash，不能原地修改 v7。

## 15. G2 immutable final full-matrix v11 freeze（2026-07-25 23:12 CST）

v10 parser-fix diagnostic 已成功并保持 diagnostic-only、acceptance credit=`0`；其第 1 次 paid text attempt 永久计入历史审计，因此本次 full matrix 的 historical text attempts 固定为 **8**。不修改、不恢复或拼接任何旧 run；另建最终不可变 run **`s1-g2-full-matrix-v11-20260725`**，私有证据目录为 `.ema_sandbox/runs/s1-g2-full-matrix-v11-20260725/`，manifest state=`execution-approved`。

v11 绑定当前五个 exact source：runner script、run-control、executable、`g2-sandbox.ts` fixture source 与 emotional-value rubric；runner version=`g2-full-matrix-runner-v4`，stable contract SHA-256=`99d012761494f3a8374aac6e3fa3eb0dfffea77295214c7eb8191e525894e0eb`。沿用原 24 fixtures、fixture-set SHA-256 `7d557291237ddf9e2aa5f7e58bd7d35cc2851801b7251c67f62f231db79810bb`、usage fixture `82c6746afc57c40b346ad84f946b66d8bc486a59ec608098a9be5d187f708320`、rubric/scoring schema/thresholds及 blind seed；C1/C2/C3/C4 paid increments=`1/3/8/12`，每 natural key 恰好 1 attempt。

硬边界：新 text attempts≤`24`，historical=`8`，执行后 aggregate≤`32`；Embedding/channel/outbound=`0/0/0`，paid fault/retry/replacement/rewrite/evaluator/follow-up=`0`，concurrency=`1`。P0 为 0-call 本地门禁；每个 paid layer 后必须持久 pause，显式 resume 与下一层显式 paid dispatch 分离；任何非 ok、strict-schema/grounding/usage/binding/cap 漂移立即 early stop。24 个 B cell 必须逐 key 原子 claim/immutable commit，完整性及 hash 全门禁通过后才可生成 24A+24B blind artifact；缺失、重复、overwrite、result-unknown 或 hash drift 均 fail closed。

v11 exact manifest SHA-256：

```text
e96b1d1553b1d00e10328432eac98bd1a6c0be36f99207a7801a61f3bc595c7f
```

Ops 已绑定 exact manifest、runner v4 contract 与五 source hashes，`opsApproved=true`；独立 QA 尚未签名，明确 `qaApproved=false`。本次没有创建 checkpoint/ledger/claims/blind output，也未调用 runner、provider、Embedding、channel 或 outbound。当前裁决为 **NO-GO pending independent QA exact-hash signature**；QA 前不得 prepare/resume/run-p0/dispatch，任何字节或绑定漂移均须另建 revision，禁止原地改签。

## 16. G2 immutable final full-matrix v12 freeze（2026-07-25 23:42 CST）

v11 C1 已实际产生 `1` 次 paid text attempt，C2 在隔离 Mongo provider dispatch 前失败，paid attempt=`0`；因此本次 historical text attempts 固定为 **9**（其中 v11 `C1=1`、`C2=0`），且 acceptance credit=`0`。v11 不恢复、不补跑、不与新批拼接；另建不可变 run **`s1-g2-full-matrix-v12-20260725`**，私有证据目录为 `.ema_sandbox/runs/s1-g2-full-matrix-v12-20260725/`。

v12 绑定当前 `g2-full-matrix-runner-v5` 与 Mongo lifecycle contract v5（`docs/contracts/s1/g2-runner-mongo-lifecycle-v5.md`，SHA-256 `414977514da05ff851d4ef4a2ad0481b841447846038fa6ef1ba3349f42a6be4`）。六个 exact source 为 runner script、`g2-mongo-lifecycle.ts`、run-control、executable、`g2-sandbox.ts` 与 emotional-value rubric；runner stable contract SHA-256 为 `62474927b590594ac9a3b837e1f16a9577fd57ae3dfc09029cfc666a0bdc3eb3`。沿用冻结的 24 fixtures、fixture-set SHA-256 `7d557291237ddf9e2aa5f7e58bd7d35cc2851801b7251c67f62f231db79810bb`、usage fixture、rubric/scoring thresholds 与 blind seed。

矩阵门禁保持 `C1/C2/C3/C4=1/3/8/12`，每 natural key 恰好一次；v12 新 text attempts≤`24`，historical=`9`，aggregate≤`33`；Embedding/channel/outbound=`0/0/0`，paid fault/retry/replacement/rewrite/evaluator/follow-up=`0`，concurrency=`1`。每个 paid layer 后必须持久 pause；任一非 ok、schema/grounding/usage/binding/lifecycle/cap 异常立即 early stop。全部 24 个 B cell 须逐 key 原子 claim 并 immutable commit，完整性和 hash 门禁全部通过后才可生成 24A+24B blind artifact。

v12 exact manifest SHA-256：

```text
8bab1b270c15ee91ce8ec1fc8275e5e9bc0c5ef474047c1879187ea2733e028a
```

Ops 已绑定 exact manifest、runner v5 lifecycle contract、六 source hashes 与 rubric，`opsApproved=true`；独立 QA 明确为 `qaApproved=false`、`qaSignature=null`。本次只创建 freeze/manifest/fixture/Ops approval 文件，未创建 checkpoint、ledger、claim、B cell 或 blind output，且**未调用 runner、provider、Embedding、channel 或 outbound**。当前状态为 **NO-GO pending independent QA exact-byte signature**；QA 签名前任何 runner command 均禁止，任何绑定字节漂移均须另建 revision，不得原地改签。
