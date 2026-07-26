# S3 执行计划 — W7A、Goal-core 与首个跨日共同经历

- **阶段：** S3 / W7A / Goal-core
- **开始：** 2026-07-26
- **状态：** 已完成（isolated zero-paid synthetic engineering）
- **完成：** 2026-07-26
- **最终裁决：** 独立 QA review #6 GO，P0=0/P1=0/P2=0；production/paid/provider/real-user/channel/outbound/deployment 继续 NO-GO
- **Owner：** `ema_leader`
- **依赖：** S2 isolated zero-paid synthetic engineering GO（commit `3e98edc8`）
- **授权边界：** isolated、zero-paid、synthetic engineering；无 production data/authority、正式 migration、paid/provider、真实用户展示、channel/outbound 或 deployment
- **停止条件：** 任一 authority/privacy P0/P1、Goal 无 committed evidence 推进、未接受 Proposal 产生 Activity、同 accepted command 重放结果分叉、Kernel 替代角色选择、shared episode 重复计数或 provider/channel attempt > 0，立即 NO-GO

## 工作包

| 顺序 | 工作包 | Owner | 门禁 |
|---|---|---|---|
| 1 | 当期真实数据只读基线、隔离与 rollout/rollback 预检 | ops | PASS（production unchanged） |
| 2 | W7A/Goal-core/Proposal-lite/episode 契约与 authority kernel | life_world | PASS |
| 3 | L2 Actor Policy zero-paid canary 与 causal trace | runtime | PASS |
| 4 | authenticated synthetic 跨日 Chat/Scene/Life Moment 旅程 | webui | PASS |
| 5 | 四卡验收、故障注入与产品审查 | qa | GO（review #6） |

## 完成定义

- LifeActivity additive 且兼容 solo 旧记录；Goal 支持 active/paused/achieved/abandoned，进展只来自 committed event；
- Proposal-lite 未接受不物化，沉默不等于接受；接受/拒绝/失败/partial/continue/reschedule 均有可重放状态机和 committed evidence；
- shared episode 自然键使同一经历跨 Chat/Scene/Life Moment 只计一次；
- free-window opportunity → Intent → ActionEnvelope → Receipt → Outcome 的 L2 canary 完整可追踪，provider cap=0；
- 至少 4 个差异明确的低风险 affordance，并含 rest/no_action；同 snapshot 不同合法 Intent 可形成不同 committed Activity；
- Kernel 只准入/拒绝并返回 reason，不替角色选择；rest/decline/no_action 不生成替代 Activity；
- 同一 accepted command 重放 authority 结果一致，双实例/并发 effect≤1；
- 双 actor 同 canonical world 的隐私/Knowledge/Goal 隔离与 W8 multi-participant 零副作用拒绝通过；
- 用户开放环与角色 Goal 不混为事实；跨日旅程不伪造 Item；
- S3 acceptance、相关全量测试、build/lint/OpenSpec/docs governance、Ops 更新后核验和独立 QA P0/P1=0；
- 完成治理记录并创建本地 Git commit。

## 非目标与持续 NO-GO

- production authority/data/migration 与正式部署；
- paid/真实 provider、Full G2 或 Safety/Lite；
- 真实用户展示、跨会话站内主动、QQ/微信或其他 outbound；
- S5 Item authority、S4 production proactive plane、W8 多角色产品能力；
- 以 7/28 天墙钟体验作为阶段阻断门禁（仅保留上线后 `not_observed` 纵向指标）。

## 完成证据（2026-07-26）

- S3 acceptance 17/17 PASS；最终 verifier 自建 fresh 0700 root，直接观察 100 个 OS children 和独立 durable oracle，Activity/receipt effect=1，provider=0。
- Focused core 32/32、WebUI 34/34、verifier 2/2；full core 1087/1087、WebUI 200/200；build/lint/OpenSpec/docs/format 全部通过。
- 独立 QA 共 6 次 review：#1–#5 NO-GO 的 P1 均已关闭，#6 GO，P0/P1/P2=0；未发生第 6 次不通过。
- Ops 后核验 production initialization、同一 actor `id=1 name=atori`、配置/保护集合计数、唯一 Mongo writer/dbpath/WiredTiger holder均与更新前一致；未部署或重启 production。
- `/tmp` 保留 33 个无 holder 的 S3/QA evidence artifacts；它们不属于 production runtime，未观察到 runner/writer 进程。受非破坏性约束未删除，作为显式 operability limitation 保留；production 继续 NO-GO。
