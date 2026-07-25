## Why

主动互动需要在实现前冻结分类 consent、注意力预算、退出权、撤销竞态和敏感开放环的 fail-closed 边界，避免 S0 原型误变成真实外发路径。

## What Changes

- 定义 InteractionPreference、ConsentReceipt、UserOpenLoop、NotificationDecision 和 Outbox responsibility schema。
- 定义 onboarding 分类授权、quiet/frequency/recipient budget、两步内 snooze/unsubscribe 与用户回应权。
- 定义无候选零副作用、业务自然键、稳定 reason codes、bridge accepted 与 delivered 分离。
- 冻结 S0/S4/S7 阶段 barrier；仅提供 fixtures/tests，不接入运行路径。

## Capabilities

### New Capabilities
- `channel-consent`: 确定性的主动授权、注意力、开放环渠道安全与出站责任契约。

## Impact

仅新增 S0 文档、OpenSpec 和 `packages/ema/src/s0-contracts/channel-*`。不修改现有渠道、状态、索引、台账或运行数据。
