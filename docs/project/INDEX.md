# EMA 项目文档索引

机器可读状态与归档 hash 位于 [`document-registry.json`](./document-registry.json)。当前产品范围和开发顺序仅以 `EMA_PRODUCT_DEVELOPMENT_PLAN.md`（仓库根目录） 为准。

## 当前治理

- [项目状态](./STATUS.md)
- [S0 执行计划](./S0_EXECUTION_PLAN.md)
- [项目与文档治理规范](./GOVERNANCE.md)
- 最终产品开发计划：`EMA_PRODUCT_DEVELOPMENT_PLAN.md`（仓库根目录）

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
