# S1 G2 稀疏真实模型 sandbox 证据

- **执行时间：** 2026-07-25T12:19:13Z–12:20:18Z
- **run ID：** `s1-g2-real-20260725`
- **范围：** isolated synthetic G2；不接生产、不接渠道
- **裁决：** **有限执行完成，FAIL-CLOSED / G2 NO-GO**

## 1. 执行边界

执行器先读取 Ops 已批准的 `s1-g2-local-cap-v1`，确认 text lifetime cap=4、per-task=1、Embedding=0、concurrency=1、input reserve=32,768、output reserve=4,096、channel/outbound=0，随后才启用一次固定小批。模型配置只通过 preflight 的本地引用读取；证据不记录 credential、endpoint、prompt 正文、模型原始回复或用户私人内容。

本批仅包含四个 synthetic activity outcome 与 synthetic 用户话语：`completed`、`partial`、`rescheduled`、`not_achieved` 各 1。未读取 atori 人格、conversation/message、STM/LTM、Lance、workspace、world/life 或渠道绑定；未访问或写入 `.ema_dev/runtime`。

## 2. 门禁与硬 cap 实测

- 每个真实 text attempt 顺序为：persistent G2 lifetime reserve → `LLMClient.generate` → 现有 `ModelExecutionGuard.global.execute` → provider。
- G2 runner 不接受 raw provider callback；统一 guard 使用隔离 Mongo replica-set 中的跨进程原子 admission store。
- 实际 text provider attempts=`4/4`；每个 stable task key=`1/1`；Embedding=`0/0`；并发 cap=`1`。
- reserved input=`2,048/32,768`，reserved output=`1,024/4,096`，context items=`4/16`；无 retry、rewrite、evaluator、tool、web search 或替代 provider。
- persistent receipt 中四个 task key 仅保存 SHA-256；credential、请求正文和原始回复未入证据。

## 3. 真实结果（去敏）

| outcome      | attempts |   latency | 终态                                      |
| ------------ | -------: | --------: | ----------------------------------------- |
| completed    |        1 |  8,377 ms | `needs_attention: usage_over_reservation` |
| partial      |        1 | 11,049 ms | `needs_attention: usage_over_reservation` |
| rescheduled  |        1 |  8,249 ms | `needs_attention: usage_over_reservation` |
| not_achieved |        1 |  7,719 ms | `needs_attention: usage_over_reservation` |

Provider 返回 usage 超过本地预留边界，执行器按约定 fail closed：四条均未进入 strict model-output schema parse、grounded `Disclosure`、展示候选、Memory 或 authority write。未追加 attempt，未提高 cap。因此本次没有可声称通过的真实模型 grounding/最多一问/反操纵输出样本；这些规则只有 deterministic focused tests 通过，不能冒充真实样本通过。

## 4. 0-call 与故障覆盖

- no eligible candidate：`providerAttempts=0`（执行器实测）。
- boot / midnight / reconciliation：各 `providerAttempts=0`；本 runner 不注册 scheduler、worker 或 maintenance provider 路径。
- budget exhausted：达到 4 次 lifetime cap 后无可用 reserve；focused test 证明 reserve 拒绝时 generate 未调用。
- timeout/provider failure：现有 shared guard 的 signal-aware timeout/drain focused test 通过；G2 adapter 将 provider failure 终止为单 attempt `provider_error`，不重试。
- schema invalid：strict JSON/Zod unknown-field rejection，随后 grounded Disclosure policy validation；invalid 不展示，focused test 通过。
- injected Embedding failure：因 Ops cap 为 0，不允许真实 Embedding dispatch；注入结果为 deterministic degraded、provider attempt=0、Memory write=0、narrative retry=0。
- skip/quiet/最多一问/反操纵：focused adapter tests 覆盖 quiet=0 问、操纵文本拒绝；原 S1 tests 覆盖 skipped topic 不追问与最多一问。

## 5. 安全与不变性

`channelAttempts=0`，`productionWrites=0`，无 listener/outbox/channel connector。runner 正常关闭自己启动的隔离 Mongo replica set；未启动、停止或重启正式服务。原始本地去敏 JSON 保存在 gitignored run 目录 `model-evidence.json`（mode 0600），本文不复制任何 credential 或正文。

## 6. 验证

- focused S1/G2/shared guard：3 files，36 tests PASS。
- `pnpm --filter ema build`：PASS。
- real runner：exit 0；观察到 4 attempts，四条均 `needs_attention`，证据文件成功写入。

## 7. 裁决与后续

本次遵守“最多一次小批”和本地硬 cap，但因 usage 超 reserve，**G2 NO-GO**。不得重跑当前 run、增加 key/cap 或把结果接入生产。若后续需要新 G2 run，须由 Ops/QA 重新冻结 usage 口径与足以覆盖 provider reasoning/token 报告的 reserve，并分配新 run ID；仍须完整走 persistent lifetime admission 与现有 shared guard。

---

# S1 G2 v4 分层真实模型执行证据

- **执行时间：** 2026-07-25T13:08:53Z–13:09:32Z
- **run ID：** `s1-g2-real-v4-20260725`
- **exact manifest SHA-256：** `6884abf195c27e34a534a4853f8472ec6ad51b5c4b4ad2a8ea6618404dfa6d34`
- **范围：** v4 私有隔离 run；synthetic fixture；Embedding、channel、outbound 均为 0
- **裁决：** **C1 强制早停 / G2 NO-GO**

## 1. 执行与分层结果

执行前重新核对 exact manifest hash、Ops/QA 双签引用、私有文件 mode 与 checkpoint。初始 checkpoint 为 `prepared/P0`，无已完成 normal slot，usage probe 未 settle。

1. `run-p0`：通过。四种 strict-schema 本地 mutation 均被拒绝；12 个 negative-control cell 保持 admission-before-dispatch；text provider attempts=`0`、Embedding=`0`、channel=`0`。checkpoint 仅推进至 `prepared/C1`。
2. `C1`：只执行冻结顺序第 1 条 usage probe。观察到 text provider attempts=`1`、latency=`13,801 ms`，终态为 `provider_error`，去敏 reason=`Error`；没有完整 usage 证据，usage probe 未 settle，slot 未完成。
3. runner 按 gate 将 run 持久化为 `stopped`，stop reason=`C1_Error`。依照预注册早停规则，没有执行 C2、C3、C4，没有补样本。
4. F1 未执行：QA/manifest 没有明确要求真实 F1，且 run 已在 C1 进入 terminal stopped。既有 P0 schema fault 为本地 0-call；未用额外 paid attempt 探测 timeout。

## 2. 去敏 usage / latency / schema / grounding 结论

| stage | paid text attempts |   latency | usage settlement                                                       | schema                   | grounding                                              |
| ----- | -----------------: | --------: | ---------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------ |
| P0    |                  0 |       n/a | 本地 mapping fixture 通过；provider aggregate/billing 标记 unavailable | 4/4 mutation fail closed | negative controls 12/12 保持 0-call admission boundary |
| C1    |                  1 | 13,801 ms | **缺失，未 settle**                                                    | 未到达可验收输出         | 未到达可验收输出                                       |
| C2–C4 |                  0 |       n/a | 未执行                                                                 | 未执行                   | 未执行                                                 |
| F1    |                  0 |       n/a | 未执行                                                                 | 未执行                   | 未执行                                                 |

v4 新增 paid text attempts=`1/25`；Embedding=`0/0`；channel=`0`；outbound=`0`。由于 C1 usage 不完整，不声明 token 数、账单成本、schema-valid 或 grounding 通过。历史 v1 的 4 次真实 text attempt 继续单列保留；项目可观察累计真实 text attempts=`5`（v1 4 + v4 1），不能把 v4 C1 记作通过样本。

## 3. 证据边界与裁决

去敏证据保存在 v4 私有 run 目录的 `p0-local-evidence.json`、`attempt-ledger.ndjson` 与 `runner-checkpoint.json`（mode 0600）。文档不记录 key、credential、endpoint、prompt、原始回复或私人数据；执行未读取 `.ema_dev/runtime`，未接入渠道或正式写入路径。

C1 的继续 gate 要求 actual usage 全字段完整、恒等式成立且 settle 完成。本次明确不满足，故 **G2 v4 NO-GO**。该 immutable run 已 terminal stopped，不得恢复、补样本或继续后续层；若要调查 provider 错误或开展新 run，须重新走新的 manifest/审批 lineage。

---

# S1 G2 v6 单探针诊断证据

- **执行时间：** 2026-07-25T13:40:52Z–13:41:01Z
- **run ID：** `s1-g2-diagnostic-v6-20260725`
- **exact manifest SHA-256：** `b80adcc371923bebf8dee49c617faefba8d88d86664254cb03008626ee7356a1`
- **范围：** Ops/QA 双签的 diagnostic-only 单一 C1 探针；acceptance credit=`0`
- **终态：** `stopped / diagnostic_single_probe_terminal`；不得重试

## 1. 唯一 dispatch 结果

执行了唯一一次显式 `execute-diagnostic --paid-provider-dispatch`。私有 checkpoint 记录 `providerAttemptCount=1`，claim 已持久化，attempt ledger 只有 1 行；历史 5 次加本次 1 次，项目诊断审计累计 text provider attempts=`6`。未执行 replacement、retry、Embedding、channel 或 outbound。

| status | safe category            | safe code | HTTP status |  latency | usage settlement                               |
| ------ | ------------------------ | --------- | ----------: | -------: | ---------------------------------------------- |
| `ok`   | n/a（无 provider error） | n/a       |         n/a | 8,547 ms | 已由 lifetime ledger 原子 settle 后才进入 `ok` |

去敏 usage：cached input=`3,840`、non-cached input=`644`、input total=`4,484`、reasoning=`31`、visible output=`17`、output total=`48`、total=`4,532`。恒等式 `3,840 + 644 + 31 + 17 = 4,532` 成立。逐 attempt usage 已持久化；provider aggregate 与 billing 均仍为 `unavailable`，不得据此声明账单对账通过。

## 2. 安全与证据边界

`attempt-ledger.ndjson`、`diagnostic-dispatch-claim.json` 与 `runner-checkpoint.json` 均观察为 mode `0600`。证据只记录稳定状态、去敏 usage 和 latency；不记录 error message、credential/key、endpoint/URL、请求 body、prompt 或模型原始回复。由于本次没有 provider error，安全 error classification 的 category/code/status 均明确记为 n/a，而非猜测类别。

本次只是 diagnostic-only 单探针，`completedNormalSlots=[]`、`usageProbeSettled=false` 保持不变且 acceptance credit=`0`；它不构成 full-matrix C1 完成，不改变既有 G2 NO-GO，也不授权第二次 dispatch。

---

# S1 G2 v8 full matrix 分层真实模型执行证据

- **执行时间：** 2026-07-25T14:18:12Z–14:18:45Z
- **run ID：** `s1-g2-full-matrix-v8-20260725`
- **exact manifest SHA-256：** `49f0d33fb2f373a53d30d1c7e20e336da4137c7ea076b8c6030f86755acc17d6`
- **范围：** Ops/QA 双签的 v8 私有隔离 full matrix；synthetic fixtures；严格 P0→C1→C2→C3→C4
- **裁决：** **C1 schema gate 早停 / G2 NO-GO**

## 1. 审批、边界与执行顺序

执行前实际重算 manifest hash，并由 runner `prepare` 重新校验 exact manifest、fixture lineage、runner contract 与 Ops/QA 双签；checkpoint 保持 `prepared/P0`。manifest 限制本 run 最多 24 次 text provider attempt、每 task 1 次、并发 1，Embedding cap=0；containment 明确禁用生产数据访问、真实渠道、主动 outbound 与 HTTP listener。

1. `P0` 独立执行且通过：四种 strict-schema 本地 mutation 全部 fail closed；12 个 negative control 均保持 admission-before-dispatch；text/Embedding/channel provider attempt 均为 0。checkpoint 推进到 `prepared/C1`。
2. `C1` 使用单独、显式的 `--paid-provider-dispatch` 执行。只 dispatch 冻结 slot 1，共 1 次 text provider attempt，无 retry 或 replacement。
3. C1 返回 usage，但模型输出未通过 strict schema，终态为 `schema_invalid`，安全 reason=`Error`。B-cell 被持久化为 `unqualified`、正文为 null；slot 未计入 completed normal slots，usage probe 未 settle。
4. runner 按 stop rule 将 checkpoint 持久化为 `stopped/C1`，stop reason=`C1_Error`。因此没有 dispatch C2、C3、C4，也没有执行 F1 或补样本。

## 2. checkpoint / usage / B-cell 分层检查

| 层 | text attempts | checkpoint 结果 | usage 检查 | B-cell 检查 | 决策 |
| --- | ---: | --- | --- | --- | --- |
| P0 | 0 | `prepared/C1` | 本地 mapping：input=27、output=23、total=50，恒等式成立；aggregate/billing unavailable | 24 个 B 项执行前均未填充 | PASS，允许 C1 |
| C1 | 1 | `stopped/C1`; completed slots=`[]`; usage probe=`false` | input=4,484；output=16（reasoning=0、visible=16）；total=4,500；恒等式成立，但 probe 因 schema failure 未 settle | slot 1 artifact=`unqualified`，text=null，failure=`schema_invalid:Error`；完整 blind B 仍为 0/24 filled | FAIL，立即终止 |
| C2–C4 | 0 | 未进入 | 未执行 | 未执行 | 禁止继续 |

C1 latency=`7,909 ms`。v8 新增 text provider attempts=`1/24`，input=`4,484/196,608`、output=`16/24,576`、total=`4,500/221,184`；Embedding=`0/0`。六次历史真实 attempt 与本次 v8 attempt 分列审计，项目可观察累计为 7；本次失败 cell 不获得 acceptance credit。

## 3. 安全、证据与最终裁决

私有 evidence 包括 `p0-local-evidence.json`、`attempt-ledger.ndjson`、`blind-b-cells/` 与 `runner-checkpoint.json`；上述证据文件（含 `blind-b-cells/` 内 artifact）检查时均为 mode `0600`。runner 使用隔离 run root 和隔离 Mongo；未访问 `.ema_dev/runtime`，未 dispatch Embedding、channel、outbound 或生产路径。本文只记录去敏状态、usage 与 latency，不记录 key、credential、endpoint、prompt 或原始回复。

C1 的 schema/usage/B-cell 联合 gate 未通过，因此严格执行“不补样本、任一 fail 立即终止”：**v8 full matrix G2 NO-GO**。该 run 已 terminal stopped，不得 resume、retry、F1 或继续 C2–C4。

---

# S1 G2 v10 单探针诊断证据

- **执行时间：** 2026-07-25T14:56:36Z–14:56:45Z
- **run ID：** `s1-g2-diagnostic-v10-20260725`
- **exact manifest SHA-256：** `97598342467fe1b8d7ad87ec4a78bb4c789519677bc32d76dfbb6915a8837e64`
- **范围：** Ops/QA 双签的 diagnostic-only 唯一 C1 探针；显式 `--paid-provider-dispatch`；acceptance credit=`0`
- **终态：** `stopped / diagnostic_single_probe_terminal`；不得重试

## 1. 唯一 dispatch 结果

执行前重算 exact manifest hash，核对 Ops/QA 双签、五个 runner/source/rubric byte hash、隔离 credential reference 存在且 mode `0600`，并观察 checkpoint 为 `prepared`、`diagnosticOnly=true`、`providerAttemptCount=0`，无既有 claim/attempt ledger。随后仅执行一次批准命令；执行后 checkpoint、exclusive claim 与单行 ledger 均持久化，checkpoint 为 terminal `stopped/C1`、`providerAttemptCount=1`、`completedNormalSlots=[]`、`usageProbeSettled=false`。

| status | safe reason | paid attempts | latency | usage settlement |
| --- | --- | ---: | ---: | --- |
| `ok` | `strict_schema_and_grounding_valid` | 1 | 8,778 ms | attempt usage 已记录；provider aggregate/billing unavailable |

去敏 usage：cached input=`0`、non-cached input=`131`、input total=`131`、reasoning=`36`、visible output=`21`、output total=`57`、total=`188`。恒等式 `0 + 131 + 36 + 21 = 188` 成立，且未超过本 run input/output/total hard cap `8,192/1,024/9,216`。历史 7 次加本次 1 次，项目诊断审计累计 text provider attempts=`8`；本次不获得 acceptance credit。

## 2. 安全状态与裁决

manifest containment 保持 production data access、real channel、proactive outbound、HTTP listener 全部禁用；Embedding cap=`0`，并发与 lifetime/per-task text attempt cap 均为 `1`。执行只使用 `.ema_sandbox/runs/s1-g2-diagnostic-v10-20260725` 下的隔离 Mongo；未访问 `.ema_dev/runtime`，未执行 Embedding、channel、outbound、replacement 或 retry。runner 正常停止其自行启动的隔离 Mongo replica set。

`attempt-ledger.ndjson`、`diagnostic-dispatch-claim.json` 与 `runner-checkpoint.json` 均观察为 mode `0600`。本文仅记录 allowlisted 状态、usage 和 latency，不记录 credential/key、endpoint/URL、请求正文、prompt 或模型原始回复。

本次结果仅证明 v10 唯一 diagnostic probe 在已批准边界内得到 strict-schema/grounding-valid 终态；`usageProbeSettled=false`、acceptance credit=`0`，不构成 full-matrix C1 完成，不改变既有 **G2 NO-GO**，也不授权第二次 dispatch、G3/G4 或生产接入。

---

# S1 G2 v11 final full matrix 分层执行证据

- **执行时间：** 2026-07-25T15:18:50Z–15:20:57Z
- **run ID：** `s1-g2-full-matrix-v11-20260725`
- **exact manifest SHA-256：** `e96b1d1553b1d00e10328432eac98bd1a6c0be36f99207a7801a61f3bc595c7f`
- **范围：** Ops/QA 双签的 immutable final full matrix；仅 `prepare→P0→C1→C2→C3→C4`，每个 paid 层必须显式 `--paid-provider-dispatch`
- **裁决：** **C2 层前隔离 Mongo 启动失败，立即停止；G2 v11 未完成 / NO-GO**

## 1. 审批、边界与实际执行顺序

执行前 runner 实际通过 `prepare`，重新校验 exact manifest、fixture lineage、runner v4 contract、五个 source hash 与 Ops/QA 双签。初始 checkpoint 为 `prepared/P0`，normal slot 为空，usage probe 未 settle。manifest lifetime cap 为 text attempts=`24`、每 task=`1`、并发=`1`，Embedding=`0`；production data access、real channel、proactive outbound 与 HTTP listener 均为 false。

1. `P0`：独立 0-call 执行并通过。四种 strict-schema mutation 全部拒绝，12 个 negative control 全部保持 admission-before-dispatch；text/Embedding/channel attempt 均为 0。checkpoint 推进至 `prepared/C1`。
2. `C1`：使用单独、显式 `--paid-provider-dispatch`。冻结 slot 1 只发生 1 次 text provider attempt，结果为 `ok / strict_schema_and_grounding_valid`，无 retry 或 replacement。runner 持久化 usage、qualified B-cell 与 cell claim，checkpoint 为 `paused/C2`、completed slots=`[1]`、usage probe=`true`。
3. 层后复核通过后先显式 `resume`，checkpoint 成为 `prepared/C2`。随后 C2 使用独立、显式 `--paid-provider-dispatch`，但隔离 `MongoMemoryReplSet.create()` 在 provider dispatch 之前以安全错误 `MongoServerError / code 74 / NodeNotFound` 失败。没有新增 claim、ledger 或 B-cell，也没有新增 provider attempt。
4. 按“任一失败立即停止不补”，未重试 C2，未执行 C3/C4/F1，也未执行 Embedding、channel、outbound 或生产访问。由于失败发生在 runner 将 checkpoint 切到 `running` 之前，持久 checkpoint 仍为 `prepared/C2`；该状态只记录观察事实，不构成继续授权，本次执行裁决已人工封存为停止。

runner 在 C1 打印成功 checkpoint 后因 switch fall-through 额外以 usage error 退出；持久 C1 checkpoint、ledger 与 B-cell 均已独立复核一致。该 CLI 非 provider 错误不触发补跑，也未造成第二次模型调用。

## 2. checkpoint / usage / B-cell 分层复核

| 层 | paid text attempts | checkpoint 结果 | usage 复核 | B-cell 复核 | 决策 |
| --- | ---: | --- | --- | --- | --- |
| prepare | 0 | `prepared/P0`; slots=`[]`; probe=`false` | 无 provider usage | frozen blind artifact 为 A/B 各 24，B 正文 0/24 filled | PASS |
| P0 | 0 | `prepared/C1`; slots=`[]`; probe=`false` | 本地 mapping fixture 通过；provider aggregate/billing unavailable | B-cell artifact 数=0 | PASS，允许 C1 |
| C1 | 1 | `paused/C2`; slots=`[1]`; probe=`true` | cached input=0、non-cached input=131、input=131、reasoning=37、visible=21、output=58、total=189；`0+131+37+21=189`；aggregate/billing unavailable | slot 1=`qualified_for_blind_review`，正文仅存在于私有 B artifact；artifact SHA-256 与 checkpoint hash 同为 `b3096804049134c1aebc24603ca3cbccddcb3cf524dac7fddf570fa6aafaabf1` | PASS，允许显式 resume/C2 |
| C2 | 0 | `prepared/C2`; slots=`[1]`; probe=`true` | Mongo pre-dispatch 启动失败，无新增 usage；ledger 仍仅 C1 一行 | claim/B-cell 均仍为 1，无新增 artifact | FAIL，立即停止 |
| C3–C4 | 0 | 未进入 | 未执行 | 未执行 | 禁止继续 |

C1 latency=`16,449 ms`。v11 可观察新增 text provider attempts=`1/24`，input=`131/196,608`、output=`58/24,576`、total=`189/221,184`；Embedding=`0/0`。项目历史真实 text attempts=`8`，加本次 1 次后累计可观察为 `9`。provider aggregate 与 billing 仍 unavailable，因此不声明账单对账通过。

## 3. 安全状态与最终裁决

私有 `runner-checkpoint.json`、`p0-local-evidence.json`、`attempt-ledger.ndjson`、`blind-items.json`、cell claim 与 B-cell artifact 均观察为 mode `0600`；隔离 credential file 也为 `0600`。文档仅记录 allowlisted 状态、token usage、latency、hash 与安全错误码，不记录 credential、endpoint、prompt、请求/回复正文或 B-cell 正文。

本次只使用 `.ema_sandbox/runs/s1-g2-full-matrix-v11-20260725` 的隔离 run root；未访问 `.ema_dev/runtime`，未 dispatch F1/retry/Embedding/channel/outbound。C2 层前基础设施失败后严格停止且不补：**v11 final full matrix 未完成，G2 NO-GO**。不得把 C1 单样本或 `prepared/C2` checkpoint 解释为完整矩阵通过；后续如需执行必须由 owner/QA 另行裁决，不属于本次授权。

---

# S1 G2 v12 final full-matrix execution evidence

- **执行时间：** 2026-07-25T15:45:31Z–15:46:08Z；Mongo reopen 复核完成于随后同轮
- **run ID：** `s1-g2-full-matrix-v12-20260725`
- **exact manifest SHA-256：** `8bab1b270c15ee91ce8ec1fc8275e5e9bc0c5ef474047c1879187ea2733e028a`
- **授权：** 私有 `execution-approval.json` 的 Ops/QA signatures 均绑定上述 exact hash、runner `g2-full-matrix-runner-v5`、contract `624749...eb3`、Mongo lifecycle contract `414977...be4` 与相同六个 source hashes
- **裁决：** **C1 schema-invalid 强制早停 / G2 NO-GO**

## 1. 严格分层执行

1. `prepare`：通过，复核得到 `prepared/P0`，双签与 exact-byte/source/lifecycle binding 均通过；未 dispatch。
2. `P0`：显式执行本地 0-call matrix，通过；四个 schema mutation 均 fail closed，12 个 negative controls 保持 admission-before-dispatch。checkpoint 推进为 `prepared/C1`；text/Embedding/channel attempts=`0/0/0`。
3. `C1`：显式执行一次 `--stage C1 --paid-provider-dispatch`。唯一 slot 1 产生 text provider attempt=`1`，latency=`11,855 ms`，返回 usage 完整并 settle，但 strict schema validation 失败：`status=schema_invalid`、安全 reason=`Error`。runner 持久化 `stopped/C1`、`stopReason=C1_Error`；`completedNormalSlots=[]`、`usageProbeSettled=false`。
4. 依照“任一失败停”，没有 resume 或 dispatch C2/C3/C4；F1、retry、replacement、rewrite、evaluator、follow-up 均未执行。Embedding/channel/outbound 保持 `0/0/0`。

## 2. C1 后 reopen / checkpoint / usage / B 复核

隔离 Mongo 在 C1 CLI 正常停止后，以冻结的同一 runtime record/port **41161** 重新打开并再次正常停止。reopen 实测：lifetime budget documents=`1`；model-execution guard attempts=`1`；budget used text attempts=`1`、Embedding attempts=`0`、input=`131`、output（reasoning+visible）=`79`、total=`210`、context items=`1`；唯一 reservation 状态为 `settled`，actual usage=`131/79`。这证明本次 attempt 与 usage 在 WiredTiger reopen 后仍持久存在，未重置 ledger；stage owner lock 已清理，未残留本 run mongod。

checkpoint 复核为 immutable terminal `stopped/C1`，slot 1 未进入 completed normal slots，usage probe 未通过。attempt ledger 恰好 1 行；usage 恒等式为 cached input `0` + non-cached input `131` + reasoning `56` + visible output `23` = total `210`，provider aggregate/billing 仍为 `unavailable`，因此不声明账单 reconciliation。

slot 1 claim 与 B cell 均已原子落盘，B hash=`374a5fdfd830b9418e1d78394db3dae379c5f8f267a0aeda261f3b32f5260a41`；B cell 为 `unqualified`、`text=null`、failure reason=`schema_invalid:Error`，不存在可进入盲评的模型正文。所有新增私有 evidence 文件观察为 mode `0600`。

## 3. 边界与累计

v12 新增 paid text attempts=`1/24`；历史固定=`9`，项目审计累计=`10`，不抵扣、不补样本。未读取或写入 `.ema_dev/runtime`，未启动 production Server/ActorWorker，未执行 Embedding、channel、outbound 或生产调用。由于 C1 strict-schema gate 失败，v12 acceptance credit=`0`，不得恢复、retry、继续 C2–C4 或生成完整 blind artifact。
