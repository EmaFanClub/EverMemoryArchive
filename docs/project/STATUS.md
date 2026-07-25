# EMA 项目状态

- **更新时间：** 2026-07-25
- **项目主管：** `ema_leader`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md`（仓库根目录）
- **当前阶段：** S0 — 已完成
- **当前裁决：** S0 / W0A / G0 独立 QA GO；S1 尚未启动，S1 authority write 继续 NO-GO

> 执行台账：[`S0_EXECUTION_PLAN.md`](./S0_EXECUTION_PLAN.md)

> 本页是执行摘要，不覆盖最终计划中的范围、门禁和完成定义。

## 当前允许

- ADR、OpenSpec、schema 和测试设计；
- 首页/聊天/轻世界/主动设置的只读原型；
- 物理隔离 stub sandbox；
- Product-P0 契约关闭工作；
- 指标、样本量、观察期和 rollback 预注册。

## 当前禁止

- S1+ 新 authority write；
- 正式数据库迁移；
- 跨会话站内主动展示和 QQ/微信主动外发；
- 长时间自治 focus/wake；
- 自动关系维护；
- W4B 真实购买和 W8 多角色产品能力。

## S0 完成证据

| 工作包 | 状态 | 权威证据 |
|---|---|---|
| 分类 consent、注意力预算、退出权 | PASS | `docs/contracts/s0/channel-consent-contract.md` + default-deny prototype tests |
| task lifetime 多维上界 | PASS | `docs/operations/s0-capacity-and-baseline.md` + isolated verifier |
| 健康情绪价值与反操纵 | PASS | `docs/quality/s0-emotional-value-rubric.md` + 11 fixtures |
| UserOpenLoop 与 provenance | PASS | `docs/contracts/s0/runtime-experience-contract.md` |
| W0A read protocol | PASS | `docs/contracts/s0/w0a-read-contract.md` + 13 contract tests |
| 实验预注册 | PASS | `docs/quality/s0-experiment-registry.md` |
| 最终独立 QA | **GO** | `docs/quality/s0-final-qa-report.md`（P0=0、P1=0、P2=1） |

## 最近裁决

- 2026-07-25：S0/W0A/G0 经独立 QA 最终批准，Product-P0 remaining=0；批准边界仅为契约、只读原型与 isolated stub。

- 2026-07-25：`EMA_PRODUCT_DEVELOPMENT_PLAN.md` 经独立 QA 最终批准，计划审查 P0/P1/P2 均为 0；批准仅针对计划，不授权 S1 实施。
- 2026-07-25：工作区文档治理落地；根目录计划、活动契约、living guide、completed evidence 和 superseded history 分层。

## 下一次强制复核

- S1 启动前必须另建阶段执行台账并取得实施许可；
- S1 任何 authority write 前先完成 W0E OpenSpec、迁移/容量/rollout/rollback 工件；
- 生产持久跨进程 ledger、真实 consent authority、正式 W0A route 与 SSE 均须按 S1 门禁重新验收；
- 既有 WebUI sticker test typecheck 5 个错误作为 P2 技术债单独处理。
