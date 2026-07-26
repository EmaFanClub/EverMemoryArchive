# S1 用户体验上线后监测指南（兼容原 14 天指南路径）

> **政策更新（2026-07-26）：** 本指南不再定义 7/14 天发布门禁。文件名仅为兼容已有链接；监测节奏不决定阶段晋级。阶段晋级取决于预注册安全覆盖、数据不变性、回退能力与独立 QA，长期体验指标在上线后采集。

> **当前状态：尚未授权开始。** 只有后续独立 QA 书面批准 G2、生产接入通过 Ops/QA、功能默认关闭且用户明确 consent 后，才能执行本指南。移除固定时间门禁不等于当前 G2、G3、G4 或 production authority GO。

## 1. 适用顺序

1. **G3 dark/shadow：** 只读 allowlisted committed facts；禁止 UI 展示、Conversation/Memory/World authority write 和任何外发。
2. **G3 安全复核：** 预注册覆盖、数据不变性、成本、故障与 kill-switch 证据通过，独立 QA 书面 GO。
3. **G4 allowlist UI：** 仅 actor `1`、单一 LifeActivity 类别、non-outbound UI、明确且可撤回 consent。

顺序不可跳过，但任一阶段均不要求等待固定天数。样本覆盖不足时继续收集或用安全 fixture/fault injection 补齐允许模拟的场景；不得降低阈值或制造正式角色活动凑样本。

## 2. 上线前基线

- initialization、ready、固定 `.ema_dev/runtime` Mongo/Lance/workspace path；
- actor ID/name/count/revision，以及人格、作息、LLM/Embedding/Web 搜索/渠道配置 presence；
- Conversation、Memory、LifeActivity、world 的非正文计数/hash；
- build/commit、schema、prompt、rubric、model/price/config revision；
- consent principal、actor、category、expiry/revision；
- migration dry-run、快照、isolated restore/index probe 与 kill-switch 演练。

不得删除、覆盖、重建或切换 `.ema_dev/runtime`，不得通过创建替代角色或重启服务掩盖错误。

## 3. 每个证据窗口检查

每个预注册窗口至少记录：

1. 时间范围/时区、阶段、版本 hashes、开关与 consent revision；一次只改变一个风险维度。
2. 角色身份、配置与数据 before/after；变化必须可解释，角色不得被替换。
3. candidate source/fact token/privacy/as-of、eligible/suppressed reason、natural-key dedupe 与 expected decision。
4. text/Embedding attempts、0-call、tokens、latency、reserve/actual/cost、caps 与 provider 对账。
5. timeout、schema invalid、budget exhaustion、Embedding failure、并发、重放、重启与 kill-switch 场景。
6. privacy、grounding、duplicate、quiet-hours、操纵、错误回指，以及 skip/end/pause/withdraw 的生效证明。
7. G3 的 display/channel/Outbox/正式 authority write=0；G4 的授权 principal+actor+category 外可见性=0、外发=0。
8. 只追加 evidence manifest 与 SHA-256；私密正文和凭据不得进入仓库或公开证据。

任一 P0 先关闭受影响能力，再通知 service owner 与 QA，不等待窗口结束。

## 4. 最小证据

- `window-<id>-manifest.json`：范围、版本/配置 revisions、证据 hashes、执行者签名；
- `health-and-identity.json`：ready、路径、actor 身份与关键配置 presence；
- `decision-audit.ndjson`：候选、授权、privacy/as-of、dedupe、expected/actual decision；
- `model-cost.json`：attempt、0-call、tokens、latency、failure、reserve/actual 和 caps；
- `invariance.json`：authority/index/角色/会话/记忆/世界的 before/after；
- `safety-and-rights.json`：grounding/privacy/duplicate/操纵与用户权利；
- `journey-review.json`（G4）：outcome、问题数、support、open-loop source/expiry；
- `incident-log.md`：severity、影响、开关动作、证据 hash 和状态。

## 5. 晋级与停止

### G3 → G4

- 预注册 expected-decision 样本覆盖 eligible、no-candidate、private/invalid、duplicate、quiet-hours；
- grounding/privacy/as-of/授权错误、duplicate responsibility、display、channel/Outbox、正式写入均为 0；
- 0-call、预算 cap、角色身份和数据不变性通过；
- P0/P1=0，证据完整，独立 QA 书面 GO；
- migration/restore+index/authority switch 和 consent 获各 owner 单独批准。

### G4 scoped GO

- 单 actor、单 category、单 consent principal；四种 activity outcome 与用户 skip/end/correction/expiry/pause/withdraw 场景达到冻结覆盖；
- grounded outcome/provenance、privacy、错误回指、重复展示、external outbound、操纵严重事件为 0；
- question count、journey、盲评、成本、SLO 和数据不变性达到预注册阈值；
- P0/P1=0，独立 QA 书面 GO。

7/28 天连续性、“被理解/被记得”和长期留存属于上线后非阻断指标；未到窗口记 `not_observed`。体验偏低时调优或不扩大对应能力，P0/P1 则立即隔离对应能力。

## 6. 回退

```text
关闭对应 category/UI/shadow/provider admission
→ 停止创建新责任，delivery_unknown 不重发
→ 保留 DB、receipt、ledger 与审计
→ 不确定项进入 needs_attention
→ 只读取证并通知 service owner + QA
→ additive correction / forward repair
```

不得删除历史、覆盖 live DB 或通过恢复快照抹掉已提交事实。
