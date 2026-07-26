# S1 执行计划 — W0E 与单角色 Grounded Mutual Conversation

- **阶段：** S1 / W0E
- **开始：** 2026-07-25
- **完成：** 2026-07-26（isolated zero-paid engineering）
- **最终裁决：** GO，仅限物理隔离 synthetic engineering；production authority/data、paid Full G2、真实用户展示与 outbound 继续 NO-GO
- **Owner：** `ema_leader`
- **依赖：** S0/W0A/G0 GO（commit `13445663`）
- **范围：** 单 synthetic actor isolated sandbox → allowlisted non-outbound UI
- **禁止：** 外部主动、多角色产品、完整地图、无门禁生产 authority switch
- **时间门禁政策：** 不以 7/14/28 天或 4 周真实体验阻断 S1/S2；安全与工程 GO 后即可推进，长期体验上线后持续观测

## 工作包

| 顺序 | 工作包 | Owner | 门禁 |
|---|---|---|---|
| 1 | 真实数据基线、快照/恢复、迁移/capacity/rollout/rollback | ops | PASS（隔离阶段；authority write 仍另批） |
| 2 | W0E Mutation Kernel 与领域投影 | life_world | PASS（isolated） |
| 3 | Grounded Conversation 与连续性 | runtime | PASS（zero-provider） |
| 4 | authenticated session-only synthetic UI | webui | PASS（非 production allowlist） |
| 5 | 独立可靠性与产品验收 | qa | GO；P0=0/P1=0/open P2=1 |

## 完成定义

- W0E receipt/hash/CAS/fencing/result_unknown/transaction probe/event/outbox/fact token/knowledge/budget/retry 全部可执行验证；
- existing LifeActivity 四类结果正确投影且不由 narrative 反写事实；
- 单次会话旅程含真实分享、最多一个问题、用户跳过/纠正/换题、语境支持、可过期开放环与正确回指；
- 不为每项活动自动生成 diary/share；无 candidate、boot/midnight/reconciliation 为 0 provider；
- 100-way race、长请求、重启、timeout 与 lifetime bounds 通过；
- 真实服务角色/配置/会话/记忆/世界与更新前基线一致；
- 独立 QA GO、治理通过并创建本地 Git commit。


## 完成证据（2026-07-26）

- W0E 与 Grounded Conversation focused：15 files / 151 tests PASS；独立 QA focused 65/65 PASS。
- 独立 QA 全量 core：119 files / 1035 tests PASS；WebUI：30 files / 154 tests PASS；workspace build PASS。
- G1：100-process admission 单 winner；1/3/10/100 actors × 100/1000 backlog 全通过；20 轮 projection race 全通过；provider attempts=0。
- WebUI 通过 owner-ready 与 authentication；candidate 默认隐藏；G2-Lite API 保持 404 tombstone。
- Ops 更新后只读核验：`needsInitialization=false`；active actor 仍为 `id=1 name=atori`；唯一 Mongo writer 仍使用 `.ema_dev/runtime/mongodb` WiredTiger；受保护数据计数无下降。
- 独立 QA：`docs/quality/s1-g1-qa-report.md`，GO；P0=0/P1=0/open P2=1。open P2 仅指 query/session toggle 不是未来 production G4 consent/allowlist authority。
- 未重启或部署正式服务，未执行 provider/channel、正式 migration 或 production authority write。
