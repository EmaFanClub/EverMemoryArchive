# S0 渠道与主动 Consent 边界契约

- **状态：** S0 冻结候选
- **范围：** schema、fixture、contract test；不接入运行路径
- **发布边界：** S0 禁止主动外发；S4 前禁止跨会话站内主动；S7 前禁止 QQ/微信等外部主动

## 1. 不变量

1. Consent 以 `owner × category × channel` 分类明确选择；缺失、旧 revision、身份或渠道不匹配一律 fail closed。onboarding 必须逐类预览并记录 `explicit_opt_in/explicit_opt_out`，不得使用总开关暗含授权，纯社交默认关闭。
2. `InteractionPreference` 是当前偏好投影，`ConsentReceipt` 是 grant/revoke 审计事实。决策固定引用 consent、preference 与 policy revision；模型不得决定授权、recipient、channel、quiet hours、预算、snooze 或 unsubscribe。
3. 用户在任意主动消息及设置中至多两步完成 snooze、关闭类别或关闭全部非必要主动；`reply/ignore/reject/correct/end` 均为合法权利。沉默不代表 consent、拒绝、关系下降、角色受伤或继续追问许可。
4. 没有候选时必须严格得到 `0 NotificationDecision / 0 Outbox / 0 provider attempt`。reconciliation、恢复和过期处理也不得调用 provider。
5. recipient 注意力预算跨 actor、跨 category、跨 channel 汇总；同一事项只选一个首发渠道，不自动 fallback。初始硬边界：普通主动 1/日、3/周、间隔 12h；生活+想法 2/周；用户回访+共同计划 2/周；社交 1/周；连续 2 条未回复暂停至少 7 日。安静时段默认本地 22:00–08:00，候选 defer/digest 但醒来不得批量补发。

## 2. 状态机

```text
Consent: absent --explicit grant--> granted --revoke/unsubscribe--> revoked
                         ^                    |                         |
                         +--new explicit grant+                         +-- terminal for old revision

Candidate: pending -> eligible -> selected -> decision(send|digest|defer|suppress)
               |          |          |                 |
               +------> expired/suppressed/dismissed <-+

UserOpenLoop: open -> followed_up -> resolved
                  |-> snoozed -> open (only before expiry and with permission)
                  |-> withdrawn        (no resurrection)
                  +-> expired          (no resurrection)

Outbox: pending -> attempting -> accepted_by_bridge -> delivered
            |          |             |                   ^
            |          +-> delivery_unknown (terminal)   | platform receipt only
            +-> cancelled/needs_attention                |
```

`accepted_by_bridge` 与平台 `delivered` 独立；超时且可能已接收时进入 `delivery_unknown`，计预算、保去重、不重发。Outbox 仅承担“已授权 decision 的持久发送责任”，不得创建候选、重新叙事、调用模型或改变业务自然键。

## 3. 决策顺序与撤销竞态

确定性 decision plane 按顺序校验：阶段开关 → group/sensitive channel barrier → open-loop 权限/状态/时效 → candidate expiry → owner/category/channel 与 revision → grant/enabled → snooze → quiet hours → recipient/category budget → 12h interval → unanswered backoff。

Outbox dispatch 在任何 connector/provider attempt **之前**重新读取当前 receipt/preference，并以 decision 引用 revision 比较。撤销、关闭或 revision 改变使未发送责任原子取消；取消路径 provider attempt 为 0。已 `accepted_by_bridge` 的责任不伪装为撤回成功，只阻止后续 retry/fallback，并如实显示 delivery 状态。

## 4. UserOpenLoop 渠道安全

开放环只能来自用户真实消息并保留 source conversation/message；支持 correction、forget、withdraw、expiry。`answer_only`、`do_not_follow_up`、withdrawn、expired、已主动 follow-up 一次均禁止再次主动。普通/个人开放环仍须分类 consent；健康、创伤、财务、家庭、亲密关系等 `sensitive` 开放环禁止外部渠道主动触达，默认只允许用户主动询问后的会话内回答。Owner 私聊开放环禁止带入群聊；所有群聊主动披露在 W8 barrier 前禁止。

用户可 reply、ignore、reject、correct 或 end；`reject/end/不想聊/stop` 立即阻止该环后续，correct 不得保留旧断言作为追问依据，forget 请求不得在用户界面或后续叙事中复活内容。

## 5. Schema、自然键与 reason code

可执行 schema/fixture 位于：

- `packages/ema/src/s0-contracts/channel-consent.ts`
- `packages/ema/src/s0-contracts/channel-fixtures.ts`

业务自然键：

```text
actorId | ownerUserId | category |
sourceEventId/openLoopId | semanticOccurrence | policyRevision
```

Candidate、Decision、NarrativeArtifact、Outbox 分层且各自最多一次。Outbox retry 沿用相同自然键和叙事 artifact。稳定 reason codes 包括 consent missing/revoked/stale、disabled、quiet/snooze、recipient/category budget、minimum interval、unanswered backoff、expired/open-loop ineligible、sensitive/group forbidden，以及 S0/S4/S7 阶段 fail-closed 原因；详见 schema enum。

## 6. S0 负能力与后续门禁

S0 所有主动候选即使其他条件满足也只能得到 `s0_outbound_forbidden`，不得形成 Outbox。S1–S3 站内跨会话主动为 `web_pre_s4_fail_closed`；S1–S6 外部主动为 `external_pre_s7_fail_closed`。这些是 release barrier，不得用实验开关、connector 在线、旧 consent 或模型输出绕过。

S0 产物不修改现有 Gateway、渠道 adapter、Outbox repository/worker、索引或台账，也不对 `.ema_dev/runtime` 执行读写。
