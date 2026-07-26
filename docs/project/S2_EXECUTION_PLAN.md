# S2 执行计划 — Canonical World、Knowledge、Presence 与轻世界

- **阶段：** S2 / W1 / W2
- **开始：** 2026-07-26
- **完成：** 2026-07-26（isolated zero-paid synthetic engineering）
- **最终裁决：** 独立 QA review #4 GO，P0=0/P1=0/P2=0；production/paid/provider/real-user/channel/outbound/deployment 继续 NO-GO
- **Owner：** `ema_leader`
- **依赖：** S1 isolated zero-paid engineering GO（commit `2c29367b`）
- **当前授权边界：** isolated、zero-paid、synthetic engineering；无 production data/authority、正式 migration、provider/channel/outbound 或真实用户展示
- **停止条件：** 任一 authority/privacy P0/P1、双实例 effect>1、actor-local Knowledge 泄漏、旧 epoch write、维护路径 provider>0，立即 NO-GO

## 工作包

| 顺序 | 工作包 | Owner | 门禁 |
|---|---|---|---|
| 1 | 当期真实数据只读基线、恢复/rollout/rollback 与隔离约束 | ops | PASS（isolated） |
| 2 | S2 契约、acceptance manifest、W1/W2/DTO/epoch/SSE | life_world | PASS |
| 3 | Affordance Engine v1 与 Actor Policy shadow | runtime | PASS（zero-paid/proposal-only） |
| 4 | authenticated synthetic Home/Map/Room/Chat 轻世界 | webui | PASS |
| 5 | 独立四卡验收与产品审查 | qa | GO；P0=0/P1=0/P2=0 |

## 完成定义

- canonical world/Location/Space/Presence/Event 单一 authority 与 actor-local Knowledge 可执行验证；
- legacy read projection 绑定 authority epoch，旧 epoch/token 写入为 0；SSE 只发 invalidation，不携带私密 DTO；
- 同 fact token 的 Home/Map/Room/Chat 无矛盾，stale/unknown 中性降级；
- 双实例同 snapshot move 仅一个 committed success，重复 effect=0；
- private Space 不可枚举；同 world synthetic actor A/B Knowledge/visibility 隔离；
- move/observe/rest/no_action 的 AllowedTransitionSet 可追踪，典型 snapshot 至少两个有意义选择并含 rest/no_action；
- Actor Policy shadow 仅记录合法 proposal，不提交正式 Activity/Presence；boot/midnight/reconcile provider=0；
- S2 最低矩阵与 AB-001..006 全执行，独立 QA P0/P1=0；
- build、全量相关测试、docs governance、Ops 更新后只读核验通过，并创建本地 commit。


## 完成证据（2026-07-26）

- S2 canonical world/actor policy focused：20/20 PASS；WebUI focused：34/34 PASS。
- 独立 QA 全量 core：1055/1055 PASS；WebUI：178/178 PASS；workspace build、lint、OpenSpec、docs build/governance PASS。
- 实际 acceptance runner：12/12 PASS，四卡全部 PASS，provider total=0，verifier `checksFailed=0`；artifact/environment/semantic tamper 均 fail closed。
- 私密 Space 猜测/跨 actor move、过期/回溯/等于 expiry grant、旧 epoch、W8 multi-participant 均零 authority effect；双实例/100-way move 仅一个 effect。
- Home/Map/Room/Chat 同 token；stale/unknown 清空 fact-derived topology/room/chat；WebUI authenticated、experimental default-deny、session-only。
- Ops 最终只读核验：`needsInitialization=false`，active actor 仍为 `id=1 name=atori`，唯一 Mongo writer/path/WiredTiger 与全部保护计数不变；无隔离测试 writer 遗留。
- 独立 QA：`docs/quality/s2-final-qa-report.md`，review #4 GO，P0=0/P1=0/P2=0。
