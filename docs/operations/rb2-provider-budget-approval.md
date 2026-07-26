# RB2 Provider Tuple、价格与预算批准工件

- **工件：** RB2-11（Ops 预算模板；QA/预算 Owner 联签）
- **当前状态：** `APPROVAL_PENDING / EFFECTIVE_PAID_CAP=0`
- **结论：** 当前未在已批准来源中确认 provider tuple 与价格 revision；本文不猜测 provider、模型或单价。完成全部审批字段前，text/Embedding/classifier/evaluator/tool-call 的 **paid attempts=0**。
- **非授权声明：** 本文不授权真实 provider、渠道、正式 authority write、迁移或用户展示。

## 1. 冻结 capability tuple

每种模型出口单独一行；不允许用“同 provider”隐式继承价格或权限。

| exit ID | kind | provider | model / revision | adapter rev | schema rev | prompt rev | policy rev | reducer rev | affordance rev | region/currency/billing unit | tuple SHA-256 | 状态 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PENDING-TEXT | text | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | `approval-pending` |
| PENDING-EMBED | embedding | PENDING | PENDING | PENDING | PENDING | N/A | PENDING | PENDING | PENDING | PENDING | PENDING | `approval-pending` |
| PENDING-OTHER | classifier/evaluator/tool-call | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | `approval-pending` |

Tuple canonicalization 必须采用冻结 JSON schema、UTF-8、键排序、无秘密字段后计算 SHA-256。provider/model/adapter/schema/prompt/policy/reducer/affordance 任一变化均生成新 tuple、新预算审批；旧余额不可迁移为新 tuple 的许可。

模型出口还须绑定 registry entry、权限（narrative/proposal only，authority forbidden）、环境（isolated/shadow/canary）、actor/world/task scopes、开始/失效时间和 kill switch。未登记出口 attempts 上限为 0。

## 2. 价格来源与审批（不得猜测）

| price ID | tuple SHA-256 | 获批准来源 URL/合同/账单 ID（非秘密） | 来源批准者 | 抓取/签署 UTC | 生效区间 | 币种 | 税/汇率口径 | source SHA-256 | 状态 |
|---|---|---|---|---|---|---|---|---|---|
| PRICE-PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING | `approval-pending` |

每个计费维度均填**保守上限**而非营销起价；provider 若按阶梯、缓存、reasoning、长上下文、工具或地区区分，使用本 run 可触达的最高适用价：

| 变量 | 含义 | 批准值 |
|---|---|---|
| `p_in` | 每 input token 最高价 | PENDING |
| `p_cached_in_effective` | 每 cached input token 最高适用价；只有缓存资格与价格均获批才用缓存价，否则等于 `p_in` | PENDING |
| `p_out` | 每 output token最高价，含可计费 reasoning | PENDING |
| `p_retrieval` | 每 retrieval unit 最高价 | PENDING |
| `p_embed_token` | 每 embedding token 最高价 | PENDING |
| `p_embed_item` | 每 embedding item 最高价 | PENDING |
| `p_attempt_text` | 每 text request 固定费 | PENDING |
| `p_attempt_embed` | 每 embedding request 固定费 | PENDING |
| `p_tool` | 每 provider tool call 固定/最高费 | PENDING |
| `p_other[k]` | 其他可计费维度（存储、搜索等） | PENDING |
| `rounding(x)` | provider 实际最小计费单位/进位规则 | PENDING |
| `tax_fx_factor_max` | 税与汇率不确定性的批准乘数上限 | PENDING |

任何可触达维度未知、币种不一致且无批准汇率上限、价格过期、tuple 不匹配或 source hash 不可复核时：

```text
priceKnown(tuple) = false
paidAdmissionCap(tuple) = 0
nextPaidAttemptAllowed = false
```

不得用 0 元、历史价格、控制台余额、平均价、p95 usage 或模型记忆代替未知价格。免费额度也必须有书面范围、到期和超额 fail-closed 证明；否则 paid attempts 仍为 0。

## 3. Run 预算批准表

```yaml
approval_id: PENDING
stage_and_case_scope: PENDING
run_id: PENDING
tuple_sha256: PENDING
price_id: PENDING
price_source_sha256: PENDING
currency: PENDING
valid_from_utc: PENDING
expires_at_utc: PENDING
stable_task_natural_keys_sha256: PENDING
limits:
  task:
    text_attempts: 0
    embedding_attempts: 0
    classifier_attempts: 0
    evaluator_attempts: 0
    tool_calls: 0
    input_tokens: 0
    cached_input_tokens: 0
    output_and_reasoning_tokens: 0
    embedding_tokens: 0
    retrieval_units: 0
    money: 0
  actor_day: {attempts: 0, tokens: 0, money: 0}
  world_day: {attempts: 0, tokens: 0, money: 0}
  recipient_day: {attention: 0, channel_attempts: 0, money: 0}
  run: {attempts: 0, tokens: 0, money: 0}
  global_period: {attempts: 0, tokens: 0, money: 0}
upstream_provider_hard_limit_evidence_sha256: PENDING
kill_switch_drill_evidence_sha256: PENDING
ledger_atomicity_evidence_sha256: PENDING
approved_by_budget_owner: PENDING
reviewed_by_ops: PENDING
approved_by_independent_qa: PENDING
execution_authorization_ref: PENDING
approval_manifest_sha256: PENDING
```

零值是当前 fail-closed 默认，不是建议运行预算。只有数值 cap、价格、上游硬限制、持久原子 ledger、kill switch 演练和三方签署全部完成后，才可生成非零 approval revision。更小的 task/actor/world/recipient/run/global/provider cap 永远优先。

## 4. Attempt、token 与 money 计数规则

- 每次真实网络 dispatch 即计 attempt；timeout、abort、schema-invalid response、provider retry、SDK retry、rewrite、evaluator、tool follow-up、recovery 都计入原稳定 task key。
- admission reservation 与 provider settle 都必须持久、跨进程原子；未知 usage/账单记为 `result_unknown` 并占用最保守 reservation，不得释放后重试。
- clone、defer、sleep/wake、reschedule、跨日、重启、worker 接管不得生成新预算或自然键。reconciliation/boot/midnight 本身 provider attempts=0。
- output cap 覆盖 provider 可计费的 visible output 与 hidden reasoning；若 API 不能提供拆分，按 provider 公布的最大计费 total reservation。
- 工具调用若同时触发模型和工具收费，两者都计；内部 deterministic tool 的 attempt 可单列但不能冲抵 provider cap。
- 账单取整在每个 provider 实际结算粒度应用，不得先聚合后向下取整。

## 5. Worst-remaining-cost 证明

令 `K` 为尚未终态的稳定 task keys，`E` 为获批出口。对每个 `(k,e)`，从所有层级 cap 取最小剩余额度：

```text
R_a[k,e]   = min(task_attempt_remaining,
                 actor_day_attempt_remaining,
                 world_day_attempt_remaining,
                 run_attempt_remaining,
                 global_period_attempt_remaining,
                 upstream_attempt_remaining)

R_x[k,e]   = min(task_x_remaining,
                 actor_day_x_remaining,
                 world_day_x_remaining,
                 run_x_remaining,
                 global_period_x_remaining,
                 upstream_x_remaining)
```

其中 `x ∈ {input, cached_input, output_and_reasoning, embedding_tokens, retrieval, tool, other[k]}`。为避免同一 token cap 被每次 attempt 重复计算，run 的最坏**剩余总成本**按“剩余累计维度”计算：

```text
WRC_e = tax_fx_factor_max × (
    rounding(R_input[e]          × p_in)
  + rounding(R_cached_input[e]   × p_cached_in_effective)
  + rounding(R_output[e]         × p_out)
  + rounding(R_retrieval[e]      × p_retrieval)
  + rounding(R_embed_token[e]    × p_embed_token)
  + rounding(R_embed_item[e]     × p_embed_item)
  + rounding(R_text_attempt[e]   × p_attempt_text)
  + rounding(R_embed_attempt[e]  × p_attempt_embed)
  + rounding(R_tool[e]           × p_tool)
  + Σ_j rounding(R_other[e,j]    × p_other[j])
)

WorstRemainingCost = Σ_e WRC_e
```

`R_*[e]` 必须由 ledger 对尚未 settle 的 reservation 加剩余可 admission cap 得出；不能仅用计划样本数。若 provider 的请求最低费/阶梯使上述线性式低估，则 `rounding` 必须逐 request/计费 bucket 计算并取更高值。共享 token/money cap 不得在多个出口重复“可花”；实现应以联合约束求最大值，无法证明时使用更保守的逐出口上界之和。

批准采用布尔、fail-closed 判定，不对 `UNKNOWN` 做数值比较：

```text
priceKnown: boolean
wrcComputable: boolean
capsKnownAndNonNegative: boolean
reservationFitsEveryCap: boolean

nextPaidAttemptAllowed =
  priceKnown
  AND wrcComputable
  AND capsKnownAndNonNegative
  AND (WorstRemainingCost <= min(run_money_remaining,
                                 actor/world/global money remaining,
                                 upstream hard spend remaining,
                                 owner approved remaining))
  AND reservationFitsEveryCap

(priceKnown = false) OR (wrcComputable = false) => DENY
```

`WorstRemainingCost` 只有在 `wrcComputable=true` 时才是可比较的数值；否则字段必须为 `null` 并 DENY，禁止表达或实现为 `UNKNOWN > 0`、`UNKNOWN <= cap`、NaN coercion 或 truthy fallback。任一 cap/价格/rounding/可触达计费维度未知时，相应 known/computable boolean 为 false。实测 p95、平均 token 或早期便宜样本只能用于容量观察，不能下调 WRC。

### 5.1 可审核计算表

| exit | remaining attempts (by kind) | remaining input/cached/output/embed/retrieval/tool/other | calculated WRC | applicable money minimum | admission |
|---|---|---|---:|---:|---|
| PENDING | PENDING | PENDING | `null` (`wrcComputable=false`) | 0 | DENY |
| **TOTAL** | — | — | **`null`** | **0** | **DENY** |

计算输入 JSON、计算命令、stdout 和结果均须哈希。当前模板未绑定批准价格，因此 `priceKnown=false`、`wrcComputable=false`、effective paid cap=0，布尔判定直接 DENY；不执行 UNKNOWN 的大小比较。

### 5.2 离线零 cap verifier

`node scripts/rb2-verify-acceptance-template.mjs --output <isolated-result.json>` 执行全部 16 组 `priceKnown × wrcComputable × cap(0/positive) × wrc(0/positive)` 真值表。额外强制断言：任一 known/computable 为 false 都 DENY；cap=0 时任何“下一次 paid attempt reservation”均 DENY（即使计算 WRC=0），因为 reservation 不能满足零 attempt/money cap。输出 `rb2.template-verifier-result/v1` 机器结果；这是无 provider 的 policy verifier，不是预算审批或 S2–S10 验收。

## 6. 强制 stop rules

以下任一条件在下一次 dispatch 前关闭对应出口；已在途请求 fence/settle，不自动重发：

1. tuple/price/approval hash 不匹配、过期、缺失或来源撤销；
2. 任一适用 attempts/tokens/retrieval/context/money/attention cap 余额不足；
3. `WorstRemainingCost` 未算出、超过任一 money 上限或上游 hard limit 无法确认；
4. ledger 不可用、非原子、reservation/settle 恒等式不成立，或 usage 字段未知且无最保守 reservation；
5. 出现未登记模型出口、SDK 隐式 retry、successor key mint、跨日/重启重置；
6. 任一 authority/隐私/consent P0、零副作用 cell 出现 attempt、result_unknown/delivery_unknown 盲重试；
7. 冻结 fixture、阈值、allowed set、schema/prompt/policy/reducer/affordance 或 run lineage 漂移；
8. kill switch、审计证据或独立 QA 复核不可用；
9. 用户/预算 Owner pause，或 acceptance 早停规则已触发。

耗尽后只允许 deterministic fallback、`expired` 或 `needs_attention`。禁止提高 cap、换 provider、换 key、补样本或创建后继任务继续调用；任何扩额必须是新 approval revision，并保持旧 run 结果与消耗不可变。

## 7. 审批与执行前核对

| Gate | 必需证据 | 当前 |
|---|---|---|
| tuple frozen | canonical tuple JSON + SHA-256 + registry entry | PENDING |
| price approved | 可复核来源、revision、生效区间、全部计费维度 | PENDING |
| caps frozen | task/actor/world/recipient/run/global/upstream | PENDING（有效值 0） |
| WRC reproduced | 输入、命令、输出、rounding proof、SHA-256 | PENDING |
| ledger/kill switch | 原子竞争、重启、unknown settle、关闭后 attempt=0 | PENDING |
| authority baseline | actor/world/config/authority epoch 与目标 collections before hash | PENDING |
| approvals | budget Owner + Ops + independent QA + execution authorization | PENDING |

只有所有 Gate PASS 且非零批准 manifest 生效，执行者才可按**单次 reservation**逐 attempt admission。批准不是必须消费额度；pause 始终可用。运行后报告 actual attempts/tokens/money、provider bill reconciliation、WRC 余额和 authority before/after；任何未核对字段记 `UNKNOWN/NO-GO`，不得记 0 或 PASS。
