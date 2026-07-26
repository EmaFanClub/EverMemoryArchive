# S1 执行计划 — W0E 与单角色 Grounded Mutual Conversation

- **阶段：** S1 / W0E
- **开始：** 2026-07-25
- **Owner：** `ema_leader`
- **依赖：** S0/W0A/G0 GO（commit `13445663`）
- **范围：** 单 synthetic actor isolated sandbox → allowlisted non-outbound UI
- **禁止：** 外部主动、多角色产品、完整地图、无门禁生产 authority switch
- **时间门禁政策：** 不以 7/14/28 天或 4 周真实体验阻断 S1/S2；安全与工程 GO 后即可推进，长期体验上线后持续观测

## 工作包

| 顺序 | 工作包 | Owner | 门禁 |
|---|---|---|---|
| 1 | 真实数据基线、快照/恢复、迁移/capacity/rollout/rollback | ops | authority write 前批准 |
| 2 | W0E Mutation Kernel 与领域投影 | life_world | 原子、幂等、fencing、event authority |
| 3 | Grounded Conversation 与连续性 | runtime | 只消费 committed fact，bounded context/model |
| 4 | allowlisted non-outbound UI | webui | 不外发、不新增世界 authority |
| 5 | 独立可靠性与产品验收 | qa | P0/P1=0 才能 GO |

## 完成定义

- W0E receipt/hash/CAS/fencing/result_unknown/transaction probe/event/outbox/fact token/knowledge/budget/retry 全部可执行验证；
- existing LifeActivity 四类结果正确投影且不由 narrative 反写事实；
- 单次会话旅程含真实分享、最多一个问题、用户跳过/纠正/换题、语境支持、可过期开放环与正确回指；
- 不为每项活动自动生成 diary/share；无 candidate、boot/midnight/reconciliation 为 0 provider；
- 100-way race、长请求、重启、timeout 与 lifetime bounds 通过；
- 真实服务角色/配置/会话/记忆/世界与更新前基线一致；
- 独立 QA GO、治理通过并创建本地 Git commit。
