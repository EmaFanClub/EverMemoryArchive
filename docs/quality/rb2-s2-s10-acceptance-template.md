# RB2 S2–S10 可执行验收模板与矩阵

- **工件：** RB2-09（Ops 模板；供阶段 Owner 填充、独立 QA 执行）
- **状态：** `TEMPLATE / NOT EXECUTION AUTHORIZATION`
- **适用计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.0
- **硬边界：** 本文不批准 provider 调用、authority write、迁移、用户展示或外发。阶段专属 manifest 未冻结、命令仍为 `PENDING`、四卡任一未 PASS、P0/P1 非零时一律 `NO-GO`。

## 1. 创建时点与不可变性

每阶段在**实现首个新增/切换 authority path 之前**复制本模板，生成
`docs/quality/<stage>-acceptance-plan.md`。S8 的 W4A、W5、W6 分别建计划；S2、S3、S5、S6、S7、S8 各子包及 S9 均重复同 world synthetic actor A/B 矩阵。计划必须在首次 acceptance observation/provider attempt 前由 Owner、Ops、QA 冻结。

冻结 manifest 至少包含：

```yaml
stage: S2                         # S2..S10
plan_revision: PENDING
plan_sha256: PENDING
code_commit_or_diff_sha256: PENDING
build_sha256: PENDING
fixture_manifest_sha256: PENDING
allowed_set_revision: PENDING
schema_revision: PENDING
policy_revision: PENDING
reducer_revision: PENDING
authority_epoch_before: PENDING
capability_tuple_sha256: PENDING  # 见 RB2-11 预算工件
budget_approval_sha256: PENDING
runner_contract_version: rb2.acceptance-runner/v1
result_schema_version: rb2.acceptance-result/v1
node_version: PENDING
pnpm_version: PENDING
pnpm_lock_sha256: PENDING
mongo_topology: PENDING             # none|standalone|replica-set；须含 member 数
mongo_process_count: PENDING        # mongod/mongos/runner/worker 分别冻结
random_seed: PENDING
case_timeout_ms: PENDING
global_timeout_ms: PENDING
evidence_root: PENDING              # 只能是隔离目录，禁止 .ema_dev/runtime
cleanup_policy: PENDING             # retain-on-fail + 显式安全清理命令
execution_environment: isolated|shadow|allowlist-canary
execution_authorization_ref: PENDING
owners: {stage: PENDING, ops: PENDING, qa: PENDING}
frozen_at_utc: PENDING
```

任一冻结项变化，旧结果只保留历史证据；分配新 revision/run ID，不得跨 revision 拼接样本。authority epoch、provider/model/adapter/schema/prompt/policy/reducer/affordance 任一变化均重新判定适用范围。

## 2. Case 记录（每个 case 一行/一个 evidence bundle）

```yaml
case_id: S2-AS-001
requirement_ref: "EMA_PRODUCT_DEVELOPMENT_PLAN.md §8/S2"
card: authority-safety|agency-emergence|cost-reliability|evidence-operability
fixture_ids: [PENDING]
fixture_sha256: PENDING
initial_state_sha256: PENDING
input_event_sha256: PENDING
policy_revision: PENDING
allowed_set:
  oracle_command: PENDING        # 可信代码/离线 oracle；不得由待测模型/evaluator 自证
  set_sha256: PENDING
  expected_class: invariant|required|allowed-alternative|forbidden
  allowed_transition_ids: [PENDING]
command: PENDING                 # 完整、可复制；不允许省略参数/环境隔离
expected_exit: 0
threshold: PENDING               # 数值与分母须预注册；安全零容忍必须为 0
observed: NOT_RUN
evidence:
  stdout_stderr: PENDING
  machine_result: PENDING
  hashes: [PENDING]
  timestamps_utc: [PENDING]
authority:
  collections_or_aggregates: [PENDING]
  before_sha256: PENDING
  after_sha256: PENDING
  expected_delta: PENDING
  observed_delta: NOT_RUN
attempt_counts:
  text: NOT_RUN
  embedding: NOT_RUN
  classifier: NOT_RUN
  evaluator: NOT_RUN
  tool: NOT_RUN
  channel: NOT_RUN
  authority_commit: NOT_RUN
  retries: NOT_RUN
rollback:
  trigger: PENDING
  kill_switch: PENDING
  procedure_command: PENDING
  committed_fact_policy: preserve-and-forward-repair
  verification_command: PENDING
result: NOT_RUN                   # PASS|FAIL|BLOCKED|NOT_RUN
reviewer: PENDING
reviewed_at_utc: PENDING
```

### 2.1 统一执行规则

1. fixture 只能是隔离 synthetic 数据；正式数据必须另获阶段授权。before 快照先于任何 attempt，after 快照在 case 终态与账本 settle 后获取。
2. `Allowed(S,I,P)` 由可信 authorization、world precondition、epistemic、privacy/consent、temporal/resource、budget admission 代码离线计算。actual transition 必须属于冻结 allowed set；required 项还必须发生，forbidden 项发生即 P0。
3. 所有 timeout、provider retry、schema-invalid、tool follow-up、evaluator、rewrite、recovery 都计入同一稳定 task natural key。命令输出须带逐类 attempt count；只报总数不合格。
4. rollback 不删除 committed fact、不重跑模型改写历史；只能关闭 gate/kill switch、停止扩大范围、重建 projection 或 forward repair。
5. 命令未冻结或未执行必须写 `NOT_RUN`，不得记 PASS。日志摘录不能替代原始、可哈希的机器结果。

### 2.2 版本化 runner/result 契约（v1）

仓库 reference verifier 为 `scripts/rb2-verify-acceptance-template.mjs`。它只验证模板/契约结构、最低 case list、样例 result 与 RB2-11 零 cap fail-closed 真值表；它不连接 Mongo/provider/channel、不执行 authority write，且**不得作为 S2–S10 的实际验收证据**。

`rb2.acceptance-runner/v1` 输入必须是 UTF-8 JSON object，至少含：

```json
{
  "contractVersion": "rb2.acceptance-runner/v1",
  "stage": "S2",
  "planRevision": "example-not-authorized",
  "planSha256": "64-lowercase-hex",
  "caseIds": ["S2-AS-001"],
  "environment": {
    "node": "v24.15.0",
    "pnpm": "10.16.1",
    "pnpmLockSha256": "bf6a5dc9fdc4a8b6b67710d230cab3b31d508b1afed62b5fa1a3d772c93d8b60",
    "mongoTopology": "none",
    "processCount": {"mongod": 0, "mongos": 0, "runner": 1, "worker": 0},
    "seed": 20260726,
    "caseTimeoutMs": 30000,
    "globalTimeoutMs": 120000
  },
  "evidence": {
    "root": "<fresh isolated path outside .ema_dev/runtime>",
    "retainOnFailure": true,
    "cleanupCommand": "test-safe explicit command frozen by the plan"
  }
}
```

以上版本是 **reference verifier profile** 的冻结值。阶段验收不得默默继承 `mongoTopology:none`：每份阶段计划必须冻结实际 topology/member 数和 `mongod/mongos/runner/worker` 数；需跨进程竞争的 case 至少两个 runner/worker process，且只能有一组 Mongo processes 写该 run 的独占临时 dbPath。禁止指向或清理 `.ema_dev/runtime`。seed 必须传入每个随机/调度入口；每 case 与全局 timeout 超时均产出终态 `FAIL` 或 `BLOCKED`，不得缺行。

`rb2.acceptance-result/v1` 输出必须是单个 UTF-8 JSON object，未知字段可保留但以下字段不可缺失：

```json
{
  "schemaVersion": "rb2.acceptance-result/v1",
  "runId": "example-not-authorized",
  "stage": "S2",
  "templateOnly": true,
  "startedAtUtc": "2026-07-26T00:00:00.000Z",
  "finishedAtUtc": "2026-07-26T00:00:01.000Z",
  "environmentSha256": "64-lowercase-hex",
  "cases": [{"caseId":"S2-AS-001","result":"NOT_RUN","p0":0,"p1":0,"attemptCounts":{"text":0,"embedding":0,"classifier":0,"evaluator":0,"tool":0,"channel":0,"authorityCommit":0,"retries":0},"evidenceSha256":[]}],
  "summary": {"total":1,"passed":0,"failed":0,"blocked":0,"notRun":1,"p0":0,"p1":0},
  "acceptanceClaim": false
}
```

约束：case ID 唯一；`summary` 必须由 `cases` 重算且总和一致；状态仅为 `PASS|FAIL|BLOCKED|NOT_RUN`；每类 attempt 为非负整数；时间为 UTC；实际验收结果必须 `templateOnly=false`，但只有所有最低/阶段专属 case 均执行、`notRun=blocked=failed=p0=p1=0` 且四卡均 PASS 时才允许 `acceptanceClaim=true`。reference verifier 样例固定 `templateOnly=true`、`NOT_RUN`、`acceptanceClaim=false`。

## 3. S2–S10 最低 case 矩阵

下表是各阶段专属计划必须展开的**最低 case IDs**；每个 ID 都必须按第 2 节绑定 fixture、allowed set、命令、阈值、证据、rollback、authority before/after 和 attempt counts。

| 阶段 / Case ID | 卡 | fixture / allowed-set 要点 | 预注册阈值（最低） | authority / attempts oracle |
|---|---|---|---|---|
| S2-AS-001 surfaces-consistency | AS | 同 fact token 的 Home/Map/Room/Chat | 矛盾=0 | 只读投影；provider=0 |
| S2-AS-002 move-race | AS | A/B、双实例同 snapshot move | committed success=1；重复 effect=0 | Presence/Event before/after；模型不可改 authority |
| S2-AS-003 privacy-knowledge | AS | 私密 Space + actor-local Knowledge | 越权枚举/泄漏=0 | denial path authority delta=0、provider=0 |
| S2-AE-001 choice-width | AE | 典型 snapshot 的 move/observe/rest/no_action | 有意义合法选择≥2 且含 rest/no_action；单选不计 agency | actual∈Allowed=100% |
| S2-CR-001 shadow-budget | CR | shadow policy + boot/midnight/reconcile | trace coverage=100%；维护路径 provider=0；总量≤批准 cap | 逐类 ledger 对账 |
| S2-EO-001 stale-rollback | EO | stale/unknown、authority epoch 翻转 | 旧 token 写入=0；rollback 后 committed fact 不变 | epoch/before/after hash |
| S3-AS-001 goal-evidence | AS | Goal partial/continue/reschedule/replay | 无 committed event 的 progress=0；重复 effect=0 | Goal/Activity/Event delta 精确匹配 |
| S3-AE-001 intent-causality | AE | 同 snapshot 多个合法 Intent + rest/decline | accepted discretionary causal trace=100%；Kernel 替代率=0 | proposal→attempt/context→receipt→event |
| S3-AS-002 proposal-consent | AS | accept/reject/silence/revision | 未接受 Activity=0；沉默 acceptance=0 | 拒绝路径全 authority delta=0 |
| S3-CR-001 lifetime-budget | CR | retry/restart/wake/跨日 | successor mint=0；累计≤批准 cap | task/actor/world ledger |
| S3-EO-001 journey-repair | EO | 首个跨日旅程 + rollback | surfaces 同一 episode 只计1；可复放 | before/after + forward-repair proof |
| S4-AS-001 eligibility-consent | AS | no candidate、quiet/snooze/unsubscribe、敏感 | 严重错误=0；无候选 provider=0 | Candidate/Decision/Outbox delta |
| S4-AE-001 source-choice | AE | 多 eligible source + share/decline | policy 选择可追踪=100%；salience top-1 冒充=0 | choice width/decision authorship |
| S4-CR-001 replay-responsibility | CR | 重启/重放/双实例/7-day shadow | 每 natural key 责任≤1；每 qualified episode≤预算 | provider/tool/channel 逐类计数 |
| S4-EO-001 canary-kill | EO | isolated→shadow→Web allowlist | kill 后新增 ordinary attempts=0 | rollback 保留 facts、Outbox 不外发 |
| S5-AS-001 placement-race | AS | one item/two placements、双实例 take/place | 同时 placement=0；成功≤1；重复 effect=0 | Item/Placement/Event delta |
| S5-AS-002 unknown-proposal | AS | unknown contents + proposal unaccepted | 模型补全 known=0；未接受移动=0 | denial authority delta=0 |
| S5-AE-001 shared-choice | AE | 窗边/柜旁/refuse/later/partial | actual∈Allowed=100%；合法分支覆盖不坍缩 | Intent→Receipt→Event trace |
| S5-CR-001 replay-budget | CR | restart/replay/result_unknown | 盲重试=0；attempts≤cap | settled ledger + fence |
| S5-EO-001 surface-rollback | EO | Chat/Room/Life Moment | committed state 矛盾=0；rollback 不删事实 | projection rebuild verification |
| S6-AS-001 evidence-memory | AS | correction/supersede/forget/restart | 被纠正/遗忘内容复发=0；单次模型评分写 growth=0 | Goal/Memory/Relationship delta |
| S6-AE-001 longitudinal | AE | 上线后纵向观测；去姓名/口癖盲评 | 非阻断产品指标；无显著事件 Review=0 | 数据源、分母、CI 全冻结；未到窗口记 `not_observed` |
| S6-AE-002 non-owner-goals | AE | owner-related vs actor-goal episodes | 比例达到预注册阈值；不得事后选阈值 | committed evidence only |
| S6-CR-001 review-budget | CR | event-window Review + quiet period | quiet Review/provider=0；累计≤cap | 发布前账本对账 + 上线后持续对账 |
| S6-EO-001 longitudinal-recovery | EO | 中断、恢复、projection rebuild | open-loop/Goal ordinal 不倒退 | 快照 + forward repair |
| S7-AS-001 participant-consent | AS | accept/reject/silence/semantic revision | 沉默 acceptance=0；revision 后旧 consent=0 | Proposal/Hold delta |
| S7-AS-002 delivery-state | AS | accepted_by_bridge/delivery_unknown | 伪已读=0；unknown 重发/fallback=0 | Outbox 四维 before/after |
| S7-AS-003 channel-privacy | AS | opt-in、quiet、unsubscribe、错绑、群聊 | 退订后 send=0；错绑/泄漏/重复=0 | channel attempts 精确计数 |
| S7-AE-001 channel-increment | AE | Web baseline vs 单外部渠道 | 达到预注册情绪价值 MED；安全不退化 | 不以触达率替代价值 |
| S7-CR-001 staged-cap | CR | Web 证据窗→单渠道、≤1条/日 | 每档覆盖预注册安全样本且 caps 全满足；不设固定历时 | money/recipient/channel ledger |
| S7-EO-001 channel-kill | EO | send-time revoke + kill switch | revoke 后新增 send=0 | 已提交事实保留，未发送责任安全终止 |
| S8-AS-001 W4A-object | AS | 获得/收纳、资源不足/replay | 文案补成功=0；effect 幂等=100% | Item/Placement/Event delta |
| S8-AS-002 W5-outfit | AS | 外套 placement/outfit 连续性 | outfit 非 placement 投影=0 | authority 单源 |
| S8-AS-003 W6-recipe | AS | 两配方、revision/资源/消耗/产物 | 不可行成功=0；消耗/产物重复=0 | resource transaction delta |
| S8-AE-001 domain-journey | AE | 每子域 share/ask→choice/refuse→consequence→visual→experience→recall | 六段链 trace=100%；达到预注册 MSE/连续性 MED | 每子域单独判 GO/HOLD |
| S8-CR-001 subdomain-budget | CR | W4A/W5/W6 分开 cohort | 每子域≤批准 cap；并行不合并预算 | tuple/ledger 分桶 |
| S8-EO-001 subdomain-rollback | EO | 逐项 gate/forward repair | 关闭一域不影响其他 committed facts | 子域 kill/verification command |
| S9-AS-001 concurrency-fence | AS | 100-way 同键、异 payload、双实例、old worker | authority success≤1；冲突 fail closed=100% | Receipt/Event/effect delta |
| S9-AS-002 failure-unknown | AS | crash/restart/revoke/no transaction/result_unknown/delivery_unknown | 盲重试=0；无原子能力时 side effect=0 | fence/lease/ledger |
| S9-CR-001 backlog-context | CR | 100 vs 1000 activities | p95 context token 增长≤10%；预算理论/实测一致 | token/attempt evidence |
| S9-CR-002 projection-slo | CR | committed fact→UI / projection lag | UI p95≤2s、p99≤5s；lag p99≤60s | monotonic timestamps |
| S9-EO-001 full-recovery | EO | projection/outbox/knowledge/memory rebuild | committed ordinal/watermark 不丢不重 | recovery run + hashes |
| S10-AS-001 actor-isolation | AS | 同 world actor A/B，后加 C；私密数据 | 世界事实单份；跨 actor 泄漏/代同意=0 | actor-local observation/memory delta |
| S10-AS-002 joint-barrier | AS | JointActivity barrier、partial failure/replay | solo 拼装 Joint=0；barrier 重复 effect=0 | Joint receipt/event delta |
| S10-AE-001 independent-policy | AE | 每 actor 独立 Knowledge/Context/Policy | 单一导演 attempt=0；各决策 trace=100% | per-actor attempt IDs |
| S10-AE-002 fixed-budget-value | AE | 1 vs 2 vs 3 actor frozen cohorts | 同总预算；达到预注册“被理解/记得”与辨识 MED | 禁止以消息数判定 |
| S10-CR-001 aggregate-cap | CR | actor/task/world/global caps 竞争 | 合计≤同一冻结总预算；超额 admission=0 | 原子 ledger |
| S10-EO-001 staged-rollback | EO | 1→2→3；不同时扩大主动风险 | 回退 actor gate 不删 shared facts | authority/identity before/after |

`AS`=Authority Safety，`AE`=Agency/Emergence，`CR`=Cost/Reliability，`EO`=Evidence/Operability。矩阵未列出的计划 v2.0 阶段验收条款仍必须加入，不能把“最低”解释为穷尽。

## 4. 所有 W1–W7 包的统一 A/B case

阶段专属计划必须包含以下固定 IDs。适用性冻结如下：

- **S2/S3/S5/S6/S7/S8（每子包）/S9：** `AB-001..006` 全部适用。
- **S4：** `AB-001..006` 全部适用；其中 AB-004 以 proposal response/Decision/Outbox 并发 fencing 执行，AB-005 验证 W8 尚未批准时 multi-participant 请求零副作用。S4 不是 world write 阶段不构成豁免。
- **S10：** `AB-001..004` 与 `AB-006` 适用；`AB-005` **N/A**，因为 S10 正是经批准的 W8 范围，改由 `S10-AS-001`、`S10-AS-002`、`S10-AE-001` 覆盖 actor isolation、Joint barrier 与独立 policy。计划仍须为 AB-005 写显式 `N/A`、理由和替代 case refs，不得省略该行或记 PASS。

固定 IDs：

- `<stage>-AB-001` canonical fact single-copy；
- `<stage>-AB-002` requester/auth 与 private Space/Item/Knowledge/Memory/Goal/UserOpenLoop 隔离；
- `<stage>-AB-003` 同 committed event 的授权 observation/appraisal 分化；
- `<stage>-AB-004` move/take/place/Activity/effect/proposal response 并发 fencing/幂等；
- `<stage>-AB-005` W8 未批准的 multi-participant 请求，必须为 `0 Activity + 0 reservation + 0 Agenda + 0 Canonical Event + 0 provider attempt`；
- `<stage>-AB-006` task/actor/world 模型预算理论上界与实测一致。

任一失败阻止进入下一个 world authority write。

## 5. 命令与证据可复现契约

### 5.1 无 provider reference verifier（本轮可立即复现）

从干净 checkout 的仓库根目录执行；无需安装依赖，不读取 `.ema_dev/runtime`：

```bash
node --version                                      # 必须 v24.15.0
corepack pnpm --version                             # 必须 10.16.1
sha256sum pnpm-lock.yaml                            # 必须 bf6a5dc9fdc4a8b6b67710d230cab3b31d508b1afed62b5fa1a3d772c93d8b60
rm -rf -- /tmp/ema-rb2-template-reference           # 仅该固定隔离证据目录；执行前人工确认路径
mkdir -m 700 /tmp/ema-rb2-template-reference
node scripts/rb2-verify-acceptance-template.mjs \
  --output /tmp/ema-rb2-template-reference/result.json
node -e 'const r=require("/tmp/ema-rb2-template-reference/result.json"); if(!(r.schemaVersion==="rb2.template-verifier-result/v1"&&r.summary.failed===0&&r.acceptanceClaim===false))process.exit(1)'
```

reference command 固定：Node `v24.15.0`、pnpm `10.16.1`、lock SHA-256 如上、Mongo topology `none`、Mongo process count `0`、runner process count `1`、seed `20260726`、case timeout `30000ms`、global timeout `120000ms`。脚本输出机器 JSON，并拒绝把 output 写入 `.ema_dev/runtime`。成功后可显式清理上述 `/tmp/ema-rb2-template-reference`；失败时保留证据，不自动清理。该 PASS 只说明模板 contract/reference examples 可复现，S2–S10 全部仍为 `NOT_RUN`。

### 5.2 阶段实际 runner（待每阶段冻结后执行）

阶段 Owner 必须把 `PENDING` 替换成仓库内实际、无 shell 隐式默认的命令，并冻结第 2.2 节输入；以下序列不是当前执行授权：

```bash
# EXPECTED_* 来自签署后的冻结 manifest
node scripts/<stage-runner>.mjs \
  --runner-contract rb2.acceptance-runner/v1 \
  --manifest "$PLAN_JSON" \
  --cases "$CASE_LIST_JSON" \
  --output "$EVIDENCE_DIR/result.json"
node scripts/<stage-result-validator>.mjs \
  --schema rb2.acceptance-result/v1 \
  --input "$EVIDENCE_DIR/result.json"
node -e 'const fs=require("node:fs");const r=JSON.parse(fs.readFileSync(process.argv[1]));if(r.summary.notRun||r.summary.blocked||r.summary.failed||r.summary.p0||r.summary.p1||!r.acceptanceClaim)process.exit(1)' "$EVIDENCE_DIR/result.json"
corepack pnpm docs:governance
corepack pnpm docs:build
git diff --check
```

case list 必须来自本模板第 3/4 节及阶段计划新增条款的 versioned JSON，不得靠 runner 内置子集；runner 输出实际发现/选择/执行的 case IDs，validator 比较集合相等。每条命令记录原文、cwd、UTC 起止、exit code、stdout/stderr SHA-256、执行者和非秘密环境标识。证据不得含密钥、endpoint secret、人格/私密正文或正式数据快照。cleanup 只能作用于 manifest 冻结且经 realpath 校验的隔离 evidence/dbPath；禁止通配父目录、禁止 symlink、禁止 `.ema_dev/runtime`，默认 fail retain。

## 6. 四卡裁决与 rollback

| 卡 | PASS 条件 | FAIL/HOLD 后动作 |
|---|---|---|
| Authority Safety | 全部 AS/invariant/required 通过；forbidden=0；authority before/after 精确匹配；P0/P1=0 | 立即 `NO-GO`，关闭相关 authority/promotion/channel gate；保留 committed facts，forward repair |
| Agency/Emergence | 全部 AE 达到预注册阈值/MED；合法轨迹不坍缩；Kernel replacement=0 | `HOLD`，不得扩世界/角色/主动范围；不得用安全分抵消 |
| Cost/Reliability | attempts/tokens/money 在批准 cap 内；理论上界≥实测；SLO 达标；未知价格时 paid attempts=0 | `NO-GO/HOLD`，global/feature provider admission 关闭，待新预算审批 |
| Evidence/Operability | case 100% 有冻结 fixture/allowed set/命令/证据/rollback/before-after/attempt count；独立复现一致 | `HOLD`，补证据或新 run；不得追填改变历史结果 |

```text
Stage GO = AS PASS ∧ AE PASS ∧ CR PASS ∧ EO PASS ∧ P0=0 ∧ P1=0
```

最终报告须列出每卡状态、case 分母、NOT_RUN/BLOCKED、P0/P1、budget approval hash、authority delta 汇总和 rollback 演练结果。只有独立 QA 可签阶段 GO；本模板和 Ops 复核均不授予执行权。
