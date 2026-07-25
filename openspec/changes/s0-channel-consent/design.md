## Context

候选、决策、叙事和 Outbox 必须分离。Consent 撤销可能与已排队发送竞争，外部平台 accepted 也不等于 delivered；敏感 UserOpenLoop 还需要比普通主动更严格的渠道 barrier。

## Decisions

1. Consent 按 owner/category/channel 建模，以 append-only receipt 审计、preference revision 投影当前选择。
2. Decision plane 全确定性；先阶段与隐私 barrier，再校验 consent/偏好，最后扣注意力预算。
3. recipient budget 跨 actor/channel 汇总；无候选不创建 decision，且 candidate 选择之前不调用模型。
4. Outbox dispatch 前再次验证 consent/preference revision，撤销竞争使未发送行取消且 provider attempt 为零。
5. `accepted_by_bridge`、`delivered` 分开；delivery unknown 不重发、不 fallback。
6. 敏感开放环禁止外部主动；群聊主动在独立 barrier 前全关。
7. S0 禁止所有主动 Outbox；站内和外部分别直到 S4、S7 才可能开放。

## Non-Goals

不实现数据库、connector、发送 worker、UI 写路径、迁移或正式 authority。
