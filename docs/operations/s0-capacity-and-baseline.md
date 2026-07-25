# S0 当期服务/数据基线、容量预算与恢复策略

- **取证时间：** 2026-07-25 06:58–07:15 UTC
- **阶段/门禁：** S0 / G0 / G1
- **范围：** 真实运行时只读取证；deterministic stub verifier 仅写入独立 `.ema_sandbox/runs/<runId>`
- **裁决边界：** 本文不是 S0 GO。S1 仍须 Product-P0 清零及独立 QA 批准。

## 1. 方法与数据安全边界

全程复用既有 `127.0.0.1:3000` WebUI/API 和 `127.0.0.1:43237` MongoDB；未停止或重启任何服务，未启动第二 writer，未执行 migration/snapshot restore/remediation，也未向真实 provider 或渠道发起请求。Mongo 取证只执行 `listDatabases`、`listCollections`、`find`、`countDocuments` 等读取。

敏感配置只记录“记录/字段是否存在”，不记录 token、API key 或凭据值。受保护目录为 `.ema_dev/runtime`；本次修复验证仅写入 `.ema_sandbox/runs/s0-bounds-20260725094643-2924078/` 下的隔离 SQLite ledger 与 `result.json`。这些是临时证据，本文为交付摘要。

## 2. 当期真实服务与数据只读基线

### 2.1 服务、初始化与 WiredTiger

| 项目 | 实际观察 |
|---|---|
| WebUI/API | `127.0.0.1:3000` 已监听；GET `/api/v1beta1/initialization` 返回 HTTP 200 |
| Initialization | `needsInitialization: false`；`setupState.status: complete`；`detectedConfig: true`；配置来源标识为 `database:global_config` |
| MongoDB | PID 773626 已监听 `127.0.0.1:43237`；命令行为 `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth` |
| WiredTiger 文件 | data path 内实际存在 `WiredTiger`、`WiredTiger.wt`、`WiredTigerHS.wt`、`WiredTiger.lock`、`WiredTiger.turtle`、`mongod.lock`、`storage.bson` |
| DB | `ema`；`global_config` 1 条 |
| Ready 日志 | 未找到 `.ema_dev` 下可读的 `*.log`/`*.out`，因此**不能**用 ready 日志证明全局配置/角色恢复；HTTP 200 仅证明当前 initialization endpoint 可用 |

### 2.2 角色身份基线

Mongo `actors` 中有 2 条历史记录，但只有 1 条当前启用且未删除：

| actorId | 名称来源 | 名称 | 当前记录状态 |
|---:|---|---|---|
| 1 | active character revision / role | `atori` | `enabled: true`，未见 `deletedAt`，role 记录存在，personality 记录存在 |
| 2 | active character revision | `苍星怜` | `enabled: false`，存在 `deletedAt`；role 记录已不存在，属软删除历史记录 |

因此“物理记录数=2、当前有效角色数=1”。不得把 actor 2 计为可运行角色，也不得通过新建角色修复其历史状态。

### 2.3 配置、对话、记忆与世界可访问性

只记录存在性/数量：

- 全局配置：`global_config` 记录存在；`defaultLlm` 与 `defaultEmbedding` 均存在。
- actor 1：Web search 配置存在；QQ 与 WeChat 配置结构存在（存在不代表连接健康，也不披露启用端点/凭据）。
- 对话：`conversations=2`、`conversation_messages=378`，均归 actor 1；Mongo 读取成功。
- 记忆：`short_term_memories=36`、`long_term_memories=10`，均归 actor 1；Mongo 读取成功。`.ema_dev/runtime/lancedb` 未通过查询 API 验证检索正确性，因此只能证明 Mongo memory records 可读，不能声称向量检索端到端可用。
- 世界：actor 1 的 `actor_life_states` 可读，`worldId`、当前位置、情绪字段存在；当前活动为空。自定义地点 `world_places=1`，连接 `world_place_connections=0`。actor 2 无 life state。
- 其他当期规模信号：`life_activities=2691`、`agenda=2708`、`token_usage_records=11258`。这些是容量风险信号，不等同于全部均为待处理 backlog。

### 2.4 真实性限制

受保护 API 需要 Web session cookie。使用注入的访问令牌作 Bearer 请求 `/api/v1beta1/actors` 得到 HTTP 401 `Access token is required`；遵守认证失败重试上限，未再尝试。因而角色/配置/对话/记忆/world 的证据来自同一已运行 Mongo 的只读查询，而不是受保护 HTTP 用户旅程。未观察到 ready 日志、LanceDB 实际检索、QQ/WeChat liveness，不能声称这些项端到端健康；也没有更新前后动作，不能声称“更新前后完全一致”。

## 3. S0 冻结 task lifetime caps

这些是单一稳定 `taskNaturalKey` 从创建到终态的**累计硬上限**，不是每次执行或每日额度：

| taskType | text attempts | embedding attempts | input tokens | output tokens | retrieval tokens | Context items |
|---|---:|---:|---:|---:|---:|---:|
| `subjective-review` / memory proposal | 2 | 2 | 64,000 | 8,000 | 16,000 | 64 |
| `proactive-narrative-candidate` | 2 | 0 | 32,000 | 4,000 | 8,000 | 48 |
| `focus-wake-autonomous-life` | 6 | 4 | 64,000 | 8,000 | 16,000 | 192 |
| `recovery-reconciliation` | 0 | 0 | 0 | 0 | 0 | 0 |

每个 timeout、provider retry、schema-invalid、tool follow-up、evaluator、rewrite 与 recovery attempt 都扣原 ledger。`clone`、`defer`、sleep/wake、reschedule、跨日、进程重启、worker 接管与 projection replay 必须解析到同一 key，不得创建额度。任一维度耗尽后仅可进入 `deterministic_fallback`、`expired` 或 `needs_attention`；终态吸收后续执行，不得创建可继续调用 provider 的 successor task。

### 3.1 Stable natural keys 与持久性

所有 key 字段须 canonical encode，缺字段 fail closed：

```text
taskNaturalKey = realm|ownerId|worldId|actorId|taskType|sourceType|sourceStableId|generation
actorDayKey    = realm|ownerId|actorId|utcBudgetDate
worldDayKey    = realm|ownerId|worldId|utcBudgetDate
recipientKey   = realm|ownerId|recipientPrincipalId|category|utcBudgetDate
monetaryKey    = realm|ownerId|billingCycleId|currency
```

`generation` 只能表示同一 authority source 明确批准的新一代事实，不得由 retry/restart/clone/defer 增加。ledger 必须落入正式持久 DB，由统一跨进程原子 admission gate 以 CAS/transaction 扣减；不能证明原子能力时，在模型与外部工具前 fail closed。进程内 map、启动时归零、按 worker/attempt 另建 key 均不合格。

## 4. Capacity / model / monetary budget sheet

令 `E_s(a,d)`、`E_p(a,d)` 分别为 actor/day 内 eligible significant/proactive candidate 数；`C_t(x)` 为 task type `x` 的各维 cap；`A=activeActors`；`R(r,d)` 为 recipient/day 注意力硬上限；`G_x(d)` 为 global admission 剩余额度。所有 eligible 数本身也必须是有限、去重后的 authority projection。

### 4.1 单 task 上界

对每个维度 `x ∈ {text, embedding, input, output, retrieval, context}`：

```text
lifetime_x(task) <= C_taskType(x)
```

### 4.2 Actor/day 上界

Canary actor/day：后台 text 平均≤2、硬上限 6；input 平均≤32k/硬 64k；output 平均≤4k/硬 8k；retrieval 平均≤8k/硬 16k；embedding 平均≤4/硬 12；Review≤1；autonomous actions 平均≤24/硬 48；canonical events 平均≤64/硬 128；long-term memory proposals 平均≤1/硬 2。

```text
ActorText(a,d) <= min(
  E_s(a,d)*C_review(text) + E_p(a,d)*C_proactive(text)
    + sum(C_focusWake(text) for eligible bounded life tasks),
  6,
  WorldText(world(a),d),
  G_text(d)
)
```

其他 token/embedding 维度采用同型 `min(sum eligible task lifetime caps, actor/day cap, world/day cap, global admission, monetary remainder)`。backlog 只增加有限 eligible key 数，不改变单 key cap。

### 4.3 World/day 上界

```text
WorldText(w,d)      <= min(6*A_w(d), 20)
WorldEmbedding(w,d) <= min(12*A_w(d), 40)
WorldX(w,d)         <= min(sum ActorX(a,d) for a in activeActors(w,d), configuredWorldX, G_x(d))
```

即 1/3/10/100 active actors 的 world text cap 分别为 6/18/20/20，embedding cap 为 12/36/40/40，不随 actor 数无界增长。

### 4.4 Recipient/day 上界

每个 candidate 必须先落稳定 recipient/category key，`delivery_unknown` 计入一次且禁止重发或跨渠道 fallback：

```text
RecipientDeliveries(r,category,d) <= min(
  count(distinct eligible candidateNaturalKey bound to r/category/d),
  R(r,category,d),
  globalRecipientCap(d)
)
```

耗尽终态为 `suppressed_budget_exhausted`；unsubscribe/consent revoke 的终态为 `suppressed_consent_revoked`，两者均不可 defer 后复活。S0 不授权真实外发，因此本阶段实际允许发送上界为 0。

### 4.5 Monetary 上界

对 billing cycle `b`，价格必须来自已批准、带版本的 price sheet；`p_in,p_out,p_ret` 为每 token 单价，`p_textAttempt,p_embedAttempt` 为每 attempt 单价（无该收费项则为 0）：

```text
Cost(task) <= C(input)*p_in + C(output)*p_out + C(retrieval)*p_ret
              + C(text)*p_textAttempt + C(embedding)*p_embedAttempt
Cost(b) <= min(sum Cost(distinct admitted taskNaturalKey in b), configuredMoneyCap(b))
```

扣减 key 为 `monetaryKey + taskNaturalKey + fencedAttemptNo`，provider attempt **开始前**按最坏成本 reserve，结束后只可结算/释放差额；timeout 与 delivery unknown 仍按真实计费事实结算。预算不足终态 `needs_attention: monetary_budget_exhausted`，不得换 provider/key 逃逸。S0 stub 的 provider attempts 和成本均为 0。

## 5. Deterministic verifier 与 G1 隔离证据

运行：

```bash
node scripts/s0-verify-bounds.mjs
```

脚本只使用 Node 内建模块与 run root 内的隔离 SQLite ledger，不启动 EMA/Mongo/HTTP server，不导入 provider/channel client。它先 `realpath` 解析受保护目录与新 run root，并断言双方都不是对方子目录；SQLite、WAL 与 `result.json` 只会写入该 run root。当前实际执行证据：

- `runId=s0-bounds-20260725094643-2924078`；顶层 result `PASS`；
- actors `1/3/10/100` × backlog `100/1000` 共 8 行全部 PASS，每行实际重放 11 种 lifecycle 场景；
- timeout、provider retry、schema-invalid、tool follow-up、evaluator、rewrite 六个 fenced attempt 在同一 `focusWake` natural key 上累计至精确 lifetime cap，最终进入 `needs_attention`；终态后的 retry 没有重置或超扣 ledger；
- 午夜 rollover、sleep/wake、长期离线、连续 restart、worker takeover、projection replay、activity 自增、clone、defer、reschedule 均重新由 authority identity 解析 natural key；重复 attempt receipt 被吸收，key 与 lifetime ledger 保持不变；
- 两个独立 Node 进程对共享 SQLite ledger 和同一 `(taskNaturalKey, attemptId)` 同时竞争；只有 1 个 admission winner、1 条 receipt。winner 的请求跨过 50ms lease 后以 fence 写入 timeout，另一实例仍不能接管、重复扣减或创建 successor budget；
- reconciliation 六维 debit 为 0，reconciliation provider/channel attempts 均为 0；stub 总真实 provider/channel attempts 也均为 0；
- sandbox 与 `.ema_dev/runtime` canonical 目录树不相交。

这里的“隔离”指独立 canonical data root/namespace 且 fail-closed path containment，不表示不同磁盘或 mount。双进程结果是 isolated executable evidence，只证明该 stub 的共享原子 admission、lease fencing 与 lifetime 上界；不声称生产 ledger 已实现，也不替代后续真实 authority 的授权撤销、数据库故障注入和发布 QA。

## 6. Migration Manifest、发布与恢复

### 6.1 Migration Manifest：N/A

S0 仅文档、契约、只读原型和隔离 stub；没有 schema/data migration，没有新增 production authority write，没有 authority switch，也不修改 `.ema_dev/runtime`。因此 Migration Manifest 对 S0 为 **N/A**。一旦后续变更触及正式 schema、ledger authority、provider gate 或 authority switch，此 N/A 自动失效，必须在 apply 前提供可重复、幂等、向前兼容的 manifest 与快照。

### 6.2 Rollback（S0）

1. 保持 S1+ NO-GO；关闭/不合并 S0 原型入口和预算配置提案。
2. 文档/脚本回退只撤销对应版本控制变更；不得触碰 `.ema_dev/runtime`。
3. sandbox 工件 cleanup 仅可对 manifest 指向且通过 containment 校验的 `.ema_sandbox/runs/<runId>` 执行，默认 dry-run；禁止通配到父目录。
4. 因无 production authority write、无 migration，数据 rollback 和 snapshot restore 均不适用；禁止为“回滚”而恢复快照覆盖真实数据。

### 6.3 Forward repair

若发现公式/key/cap/verifier 缺陷，保持所有新增 authority/provider/channel 路径关闭，只通过新增版本的契约与 isolated fixture 修正，重新运行全部矩阵并交独立 QA。若未来持久 ledger 已写入后出现缺陷：停止新 admission（不停止数据库）、保留旧 ledger 审计记录，先以默认 dry-run 的幂等 reconciliation 生成差异清单；修复只能收紧剩余额度或进入 needs-attention，不得归零/扩额/复制 key；得到 Migration Manifest、快照和审批后再 staged apply。

### 6.4 Kill switches（默认 fail closed，彼此独立）

- `model_admission_enabled=false`：阻断所有 text/embedding provider attempt；
- `background_autonomy_enabled=false`：阻断 focus/wake/review/candidate worker admission；
- `proactive_outbound_enabled=false`：阻断主动外发；
- `external_channels_enabled=false`，并提供 QQ/WeChat 独立开关；
- `reconciliation_enabled=false`：停止投影/修复扫描（其 provider cap 始终为 0）；
- `sandbox_mutations_enabled=false`：隔离证明缺失时禁止 sandbox mutation；
- actor/world/recipient/monetary 任一 ledger 不可读、原子扣减不可证或 cap 缺失：统一 admission fail closed。

Kill switch 不得删除 pending 数据、重置 ledger 或把已耗尽任务复活；恢复时继续原自然键与剩余额度。

## 7. 当前风险与门禁结论

1. 受保护 HTTP 基线因 session 认证限制未完成；当前仅 initialization HTTP + Mongo 只读证据。
2. 无 ready 日志证据，LanceDB 检索、渠道 liveness 未验证。
3. 当前真实库 `life_activities=2691`、`agenda=2708`，需由领域/QA 判断其中 pending、重复和终态分布；本次禁止 remediation，未作推断。
4. verifier 已补齐 isolated 双进程竞争、长请求跨 lease/timeout 及 lifecycle/failure replay，但不证明生产 ledger 已实现持久、跨进程原子门禁；生产实现仍是 S1 前 NO-GO 项。
5. 真实 authority 的授权撤销与数据库级完整故障注入尚未由本工作包覆盖。

**结论：** 当期 G0 真实只读基线已形成；S0 caps、公式、稳定 key、耗尽终态、rollback/forward-repair 和 kill-switch 契约已冻结；G1 stub 的 8 组容量矩阵、11 类 lifecycle replay、六类失败累计、双进程单 winner、长请求 lease/timeout fencing、目录树隔离及零 reconciliation provider/channel attempt 已验证。该结果不构成 S0/S1 GO，须由独立 QA 结合其余 Product-P0 与 G1 项裁决。
