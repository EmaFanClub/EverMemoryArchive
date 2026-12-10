# S3-PK 执行台账（Penguin 内核版 S3 收口）

- **阶段编号：** S3-PK
- **创建时间：** 2026-12-10
- **负责人：** `ema_leader`（编排）、`ema_runtime`、`ema_life_world`、`ema_webui`、`ema_channels`、`ema_ops`、`ema_qa`
- **权威依据：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3（`penguin_ema` 分支）
- **阶段目标：** 在 Penguin 内核插件 `@local/ema-beta` 上闭合 S3 安全门禁、活世界物品互动、L2 角色自主行动、以及基于今日真实世界经历的 QQ 私聊主动分享闭环；验收以 `atori` 在测试版世界中自主行动并影响世界、通过已绑定的 QQ 机器人主动向用户发出今日互动分享为里程碑。

---

## 工作包分解与门禁

| 编号 | 内容 | 负责范围 | 验收标准 |
|---|---|---|---|
| **S3-PK-0** | 禁用态全入口同步闭合 | `packages/use-ema`、`packages/ema` | `POST /kernel/actor-enabled` 同步锁定/解锁 Penguin Agent 提示/标记；`POST /world/dream/trigger` 与 `deliverProactiveIntentToWorld` 无条件校验 `presence.enabled`，禁用态 0 模型/0 外发 |
| **S3-PK-1** | 活世界可交互物体与状态演进 | `packages/ema/src/kernel/world-kernel.ts` | `world_objects` 持久化（14 个分布于 6 个地点的可交互物体）；`AllowedTransitionSet` 生成 `interact:<objectId>`；提交后事务性更新物体状态、计数、`LifeActivity`、`CommittedEvent` 与 `SharedEpisode` |
| **S3-PK-2** | L2 自主行动闭环 + QQBot 原生挂载 + QQ 主动分享 | `packages/use-ema/src/`、`packages/ema-world-qqbot/` | `@local/ema-beta` 原生挂载 `QQBotWorld`（连接 `app/data/ema-beta/config.toml` 配置）；`runAutonomousWorldCycle` 由 LLM 在 `AllowedTransitionSet` 内选择 1–2 个行动并经 Kernel 确定性提交；`triggerProactiveWorldShare` 仅基于今日 `CommittedEvent`/物体互动生成分享并经 `deliverProactiveIntentToWorld` 发送 QQ 私聊（0 事件时 0 模型调用） |
| **S3-PK-3** | Workbench「轻世界」增强、QA 验收与发布 | `packages/use-ema/workbenches/ema-beta/ui/`、`scripts/publish-ema-beta.mjs` | Workbench 展示当前地点物体状态并支持触发自主行动与 QQ 主动分享；独立 `ema_qa` P0=0/P1=0；`pnpm release:ema-beta` 发布至线上并在实服务核验 QQ 网关与主动送达 |

---

## 硬安全边界

1. 历史 `.ema_dev/runtime/` 保持只读冻结，严禁写入、修改或删除；
2. 市场版 `@penguinharness/use-ema`（`app/data/ema/`）保持完全隔离，不被测试版读写；
3. 模型输出仅作为不可信 `Intent` 候选与叙事文本，物体/地点/结果只由 Kernel 确定性提交；
4. 所有自主轮次与主动分享必须经过 `ExecutionGuard` 原子租约与 `EmaBudgetLedger` 记账，禁止无限重试与无候选调用模型。
