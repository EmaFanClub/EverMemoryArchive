# EMA 项目状态

- **更新时间：** 2026-12-10
- **项目主管：** `ema_leader`
- **当前分支：** `penguin_ema`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3（仓库根目录；2026-12-10 生效）
- **当前阶段：** Penguin 内核迁移已完成并上线 `@local/ema-beta` `v0.3.0`；下一步进入 **S3 内核收口（S3-PK）**，S4 及外部渠道主动外发继续 NO-GO
- **当前裁决：** `@local/ema-beta` `v0.3.0` 经独立 `ema_qa` 复验 **GO**（P0=0、P1=0、P2=0）；`@prism-shadow/EverMemoryArchive` 33 文件 / 254 用例通过，`@local/ema-beta` 5 文件 / 28 用例通过，`ema-world-qqbot` 4 文件 / 21 用例通过，`pnpm docs:governance`（85 篇）通过；Penguin 线上 `http://localhost:7364/api/plugins/@local/ema-beta/health` 与 `ema_beta_agent` 工作台 `.build/status.json`（`ok: true`）均正常。

> 本页是执行摘要，不覆盖 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3 中的范围、门禁和完成定义。

## 当前允许

- 启动 **S3-PK（Penguin 内核版 S3 收口）** 编码前先建独立执行台账（`docs/project/S3_PK_EXECUTION_PLAN.md`）并在其中逐项收口：
  0. 原生 Penguin Agent 同步锁定、`POST /dream/trigger` 与 `deliverProactiveIntentToWorld` 无条件 `enabled=false` fail-closed 校验；
  1. 周期性 L2 Actor Policy 自主选择闭环（Agent 在 `DecisionOpportunity` 合法集合内选择，经 Kernel 提交）；
  2. 8.2 节同世界双 synthetic actors 并发/可见性隔离矩阵与 100/1000 backlog 压测；
  3. 6.4 节 7 维累计预算门禁与 Penguin Session 轮次 token 严格对齐；
  4. Workbench「轻世界」invalidation-only SSE 实时同步、独立 Kill Switch 矩阵与浏览器 E2E 验收；
  5. 收口并验证已接入的 `ema-world-qqbot` 与 `ema-world-bilibili` 测试版隔离配置、WS 路径（`/world/ema-beta/qqbot/observer/ws`）、双轨预算门禁及外发/公开写锁闭；
- S4 主动决策平面的契约设计、OpenSpec 与隔离 `PENGUIN_HOME` 预研；
- 通过 `pnpm release:ema-beta` 在全门禁通过后受控更新 Penguin 插件。

## 当前禁止

- 跳过 S3-PK 直接启动 S4-A Bilibili 外部感知 / S4-B QQ 私聊 Canary，或未经独立审批开放 Bilibili 公开写操作、QQ 群聊主动披露与微信主动外发；
- 触碰、删改或向历史 `.ema_dev/runtime/` 写入数据，或将变更写入市场版 `app/data/ema/`；
- 擅自启用被保护禁用态的历史角色（如 `atori` 导入副本须保持 `enabled=false`）；
- 绕过 `ExecutionGuard` 与 `AllowedTransitionSet` 直接由 LLM 写入世界/活动/目标事实；
- W4B 真实购买与 W8 多角色产品能力。

## 历史记录索引

- 旧栈 Stage A、RB2、S0–S3 隔离工程及 G5/Web 恢复记录已归档于 `docs/quality/`、`docs/operations/` 与 `docs/archive/completed/`；旧内核工程代码备份于 `/home/letter/workspace/EverMemoryArchive-legacy-backup-2026-12-10`。
