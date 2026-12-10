# S4 执行台账（S3-PK 收口 + Bilibili 外部感知 + 主动决策与 QQ Canary）

- **阶段编号：** S3-PK 终验收口 + S4（S4-A & S4-B）
- **创建时间：** 2026-12-10
- **负责人：** `ema_leader`（编排）、`ema_life_world`、`ema_runtime`、`ema_webui`、`ema_channels`、`ema_ops`、`ema_qa`
- **权威依据：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3（`penguin_ema` 分支）

---

## 工作包与验收标准

| 编号 | 内容 | 负责范围 | 验收标准 |
|---|---|---|---|
| **S3-PK-4** | 关闭历史 P2-2 并完善全入口禁用隔离 | `ema_life_world`、`ema_runtime` | `EmaMicroDreamCoordinator.flushOnIdle` 校验 `isActorEnabled`；`compileAndSyncPersona` 保留 `[ACTOR_DISABLED]` 横幅 |
| **S3-PK-5** | §6.4 7 维累计预算门禁 + §8.2 双角色矩阵 + §11.1 Kill Switch + SSE 无效化推送 | `ema_life_world` | `task_budget_ledger`、`kill_switches`（`bilibili_write` / `qq_group_observer` 默认关闭）、双角色隔离/并发/W8 拒绝 `0` 副作用、100/1000 backlog 测试全过 |
| **S3-PK-6** | 自动节律接入 + Workbench SSE 与 Kill Switch 面板 | `ema_runtime`、`ema_webui` | `EmaActivityScheduler` 自动唤醒可安全驱动有界自主周期；Workbench「轻世界」通过 invalidation-only SSE 自动刷新并可操控 Kill Switch |
| **S4-A** | Bilibili 外部世界只读感知与 L0 诚实边界 | `ema_runtime`、`ema_webui` | `runBilibiliSensingTurn` 走 `leisure` 零用钱轨，耗尽降级为 `metadata_only`；写回 `ActorKnowledge`（含 `evidenceTier`）、`CommittedEvent`、`SharedEpisode`；`bilibili_write` 默认锁死；Workbench 支持触发与展示 |
| **S4-B** | 主动决策平面（Shadow → G4 → G5 QQ 私聊 Canary） | `ema_life_world`、`ema_runtime`、`ema_webui` | `ProactiveInteractionCandidate` / `NotificationDecision` 持久化与自然键去重；零候选 0 模型；连续 2 条无回复自动暂停 7 天；自然语言退订；Shadow 模式 0 外发审计；QQ 私聊真实投递覆盖 EMA 世界互动 + Bilibili 见闻 |

---

## 硬安全边界

1. 历史 `.ema_dev/runtime/` 保持只读冻结；市场版 `app/data/ema/` 完全隔离。
2. `bilibili_write`（公开评论/发动态）与 `qq_group_observer` 保持默认关闭，本阶段严禁向 B 站公开发帖/评论或 QQ 群聊主动外发。
3. 严禁因 B 站视频帧/音频耗尽零用钱而挤占 `essential` 轨导致 QQ 正常对话中断。
4. 全量通过后须经独立 `ema_qa` 给出 `GO (P0=0, P1=0)` 方可执行 `pnpm release:ema-beta`。
