# S0 执行计划 — 最终契约、基线与只读原型

- **阶段：** S0 / W0A — 完成
- **开始日期：** 2026-07-25
- **完成日期：** 2026-07-25
- **最终裁决：** 独立 QA GO（P0=0、P1=0、P2=1）
- **负责人：** `ema_leader`
- **实施许可：** 仅契约、schema、测试、只读原型与物理隔离 stub sandbox
- **明确禁止：** 新正式 authority write、正式迁移、跨会话/外部主动外发、长时间自治和多角色产品能力

## 工作包与文件边界

| 工作包 | Owner | 交付边界 |
|---|---|---|
| Runtime experience contract | `ema_runtime` | `docs/contracts/s0/runtime-*`、独立 OpenSpec change/fixtures |
| W0A read protocol | `ema_life_world` | `docs/contracts/s0/w0a-*`、独立 OpenSpec change/contract tests |
| Consent/channel boundaries | `ema_channels` | `docs/contracts/s0/channel-*`、独立 OpenSpec change/fixtures |
| Read-only product prototype | `ema_webui` | `packages/ema-webui` 内 S0 prototype 与 tests，不新增 authority write |
| Capacity/baseline/rollback | `ema_ops` | `docs/operations/s0-*`、隔离 sandbox evidence；`.ema_dev/runtime` 只读 |
| Metrics/red-team/gate | `ema_qa` | `docs/quality/s0-*`、fixtures；最终独立 NO-GO/GO 报告 |
| Integration/governance | `ema_leader` | `docs/project/*`、索引、台账、最终验收 |

## 顺序与门禁

1. 上游契约与只读基线并行形成，不共享修改文件。
2. WebUI 只能消费只读/stub 数据，不得把原型变成正式 authority。
3. Ops 验证 provider/channel attempts 为零、sandbox 不接触 `.ema_dev/runtime`。
4. QA 在全部工作包完成后独立审查 Product-P0、W0A、实验预注册和 S0 用户旅程。
5. P0/P1 或任一 Product-P0 未关闭即 S0 NO-GO；不得进入 S1。

## 验收矩阵

- 已发生事实、角色想法、未来 Proposal、unknown/stale/error 在 DTO 与 UI 中可区分；
- 用户能回应、忽略、跳过、纠正、遗忘、结束开放环，并在两步内暂停/关闭主动类别；
- 无候选时 stub candidate/notification 计数为 0；
- task/actor/world/recipient/monetary 预算均具有限、稳定自然键和耗尽终态；
- 健康情绪价值采用盲评 rubric，反操纵红线为零容忍；
- W0A 明确 requester/owner/actor/realm 权限、query/as-of/pagination/SSE/resume/error/DTO；
- 所有实验在结果产生前登记 owner、样本量、观察期、基线、最小效果量、阈值和 rollback；
- OpenSpec、测试、构建、lint、文档治理和独立 QA 全部通过。

## 完成裁决

全部工作包及修复复验完成。最终权威验收见 [`../quality/s0-final-qa-report.md`](../quality/s0-final-qa-report.md)。本台账关闭；S1 必须另行建账和批准。
