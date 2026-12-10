# EMA 项目文档索引

机器可读状态与归档 hash 位于 [`document-registry.json`](./document-registry.json)。当前产品范围和开发顺序仅以 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3（仓库根目录；2026-12-10 生效，已同步 Penguin 内核宿主与隔离规范）为准。该计划确立“可信世界提供现实、LLM 角色形成意志、确定性内核提交经历”的唯一架构。

## 当前治理

- [项目状态](./STATUS.md) — `penguin_ema` 分支已上线 `@local/ema-beta` `v0.3.0`；进入 **S3-PK** 编码前需先建立 `S3_PK_EXECUTION_PLAN.md`
- [RB2 v2.0 重基线执行台账](./RB2_EXECUTION_PLAN.md) — 已完成并取得独立 QA GO；S1 isolated zero-paid engineering 已获准
- [RB2 世界—角色宪法 ADR](../design/rb2-world-actor-constitution-adr.md)
- [RB2 Decision/Action 契约](../contracts/rb2/decision-action-contracts.md)
- [RB2 ActivitySuccessPolicy](../contracts/rb2/activity-success-policy.md)
- [RB2 模型出口 Registry](../contracts/rb2/model-exit-registry.md)
- [RB2 S2–S10 验收模板](../quality/rb2-s2-s10-acceptance-template.md)
- [RB2 Provider 预算审批](../operations/rb2-provider-budget-approval.md)
- [Full G2 RB2 验收重基线](../quality/s1-g2-rb2-acceptance-rebaseline.md)
- [S0 执行计划](./S0_EXECUTION_PLAN.md)
- [S1 执行计划](./S1_EXECUTION_PLAN.md)
- [S2 执行计划](./S2_EXECUTION_PLAN.md) — isolated zero-paid synthetic engineering 已完成
- [S3 执行计划](./S3_EXECUTION_PLAN.md) — W7A/Goal-core isolated zero-paid synthetic engineering 已完成
- [S3 冻结契约](../contracts/s3/README.md)
- [S3 可执行验收计划](../quality/s3-acceptance-plan.md)
- [S3 最终独立 QA 报告](../quality/s3-final-qa-report.md) — review #6 GO（P0/P1/P2=0）
- [S3 后核验](../operations/s3-post-verification.md)
- [S2 W1/W2 冻结契约集](../contracts/s2/README.md) — World/Knowledge/Presence/DTO/SSE/Affordance shadow；不授权 production
- [S2 可执行验收计划](../quality/s2-acceptance-plan.md) — 12 个 mandatory cases，provider cap 0；review #3 isolated evidence 通过独立 QA
- [S2 最终独立 QA 报告](../quality/s2-final-qa-report.md) — review #3 isolated GO（P0=0、P1=0、open P2=1）；production 等范围仍 NO-GO
- [S2 启动预检与发布/回滚门禁](../operations/s2-preflight-and-rollout.md) — Ops 预检结论；isolated QA GO 不授权 production authority，后者仍 NO-GO
- [S2 变更后只读 Ops 核验](../operations/s2-post-verification.md) — Ops 只读核验；isolated QA GO，production 继续 NO-GO
- [体验观测与发布门禁政策](./EXPERIENCE_OBSERVATION_POLICY.md)
- [v2.1 体验门禁政策独立 QA GO](../quality/v2.1-experience-gate-policy-qa-report.md)
- [S1 用户体验上线后监测指南](../operations/S1_USER_14_DAY_TEST_GUIDE.md)
- [S1 G2 Runner Lifecycle v6](../contracts/s1/g2-runner-mongo-lifecycle-v6.md)
- [S1 G2-Safety/Lite Runner v1](../contracts/s1/g2-safety-lite-runner-v1.md)
- [RB2 G2-Safety/Lite Runner v2（frozen-disabled）](../contracts/s1/g2-safety-lite-runner-v2.md)
- [S1 G2-Safety/Lite 七单元门禁](../quality/s1-g2-safety-lite-gate.md)
- [项目与文档治理规范](./GOVERNANCE.md)
- 唯一产品开发计划：`EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.1（仓库根目录，2026-07-26 生效）
- v2.0 重基线要求：现有 S1/G2 contract、runner、Safety/Lite 和 acceptance 文档必须逐项复核；冲突条款不提供实施或发布授权

## S0 已完成交付

- [S0 Runtime Experience 契约](../contracts/s0/runtime-experience-contract.md)
- [S0 Channel Consent 契约](../contracts/s0/channel-consent-contract.md)
- [S0/W0A Read Protocol 契约](../contracts/s0/w0a-read-contract.md)
- [S0 只读原型说明](../design/s0-readonly-prototype.md)
- [S0 Capacity 与真实基线](../operations/s0-capacity-and-baseline.md)
- [S0 实验预注册](../quality/s0-experiment-registry.md)
- [S0 情绪价值 Rubric](../quality/s0-emotional-value-rubric.md)
- [S0 最终独立 QA 报告](../quality/s0-final-qa-report.md)

S0/W0A/G0 已 GO；该裁决不授权 S1 authority write 或正式迁移。

## 活动契约

- [Stage A A2 — Durable Inbox](../contracts/stage-a/STAGE_A_A2_INBOX_CONTRACT.md)
- [Stage A A3 — Channel/Outbox](../contracts/stage-a/STAGE_A_A3_CHANNEL_CONTRACT.md)
- [Stage A A4 — LifeActivity Authority](../contracts/stage-a/STAGE_A_A4_ACTIVITY_CONTRACT.md)

这些契约虽然形成于已完成的 Stage A，仍约束当前实现，不属于历史草案。

## 持续运维指南

- [Sandbox Runtime](../operations/SANDBOX_RUNTIME.md)

## 已完成交付证据

- `docs/archive/completed/stage-a/`
- `docs/archive/completed/2026-07-24-atori-incident/`
- `docs/archive/completed/2026-07-24-realism/`
- `docs/archive/completed/2026-07-24-runtime-recovery/`

Completed 文档是冻结证据，不提供新的开发许可。

## 已被取代的历史材料

- `docs/archive/superseded/`

该目录内所有计划、评审和研究均为 non-authoritative，已由最终计划取代。

## 设计与 OpenSpec

- `docs/design/`：现有设计参考；在 S0 中逐份与最终计划重验，不得单独授权实现。
- `openspec/changes/improve-chat-realism/`：任务已完成的历史变更记录，但不代表当前 Product-P0 已关闭。
- `openspec/changes/improve-schedule-and-memory-views/`：未完成，冻结等待 S0 重新评审；直接覆盖记忆正文与最终 provenance/correction 原则存在冲突。
- `openspec/changes/split-activity-memory-by-source/`：未完成，冻结等待 S0 重新评审；新实现必须接入 source event、fact token 和 epistemic/visibility 语义。
