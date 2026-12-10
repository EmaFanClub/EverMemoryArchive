# EMA 项目状态

- **更新时间：** 2026-12-10
- **项目主管：** `ema_leader`
- **当前分支：** `penguin_ema`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3（仓库根目录；2026-12-10 生效）
- **当前阶段：** **S3-PK 全面收口与 S4（S4-A Bilibili 只读感知 + S4-B 主动决策平面与 QQ 私聊 Canary）** 已完成工程实现、QA 验收与 `@local/ema-beta` `v0.5.0` 发布准备；下一步进入 **S5（W3 真实物品与有界世界演进）** 预研及线上实测观测
- **当前裁决：** 独立 `ema_qa` 复验 **GO**（P0=0、P1=0、P2=0）；`@prism-shadow/EverMemoryArchive` 34 文件 / 263 用例通过，`@penguinharness/ema-world-qqbot` 4 文件 / 22 用例通过，`@local/ema-beta` 6 文件 / 33 用例通过，`pnpm docs:governance`（87 篇）通过。

> 本页是执行摘要，不覆盖 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.3 中的范围、门禁和完成定义。执行台账：[`S4_EXECUTION_PLAN.md`](./S4_EXECUTION_PLAN.md)。

## 当前允许

- 在隔离 `PENGUIN_HOME` 与线上 `@local/ema-beta`（`v0.5.0`）运行 **S4-A（Bilibili 只读感知与双轨预算降级）** 及 **S4-B（Shadow 审计与低频 QQ 私聊 Canary）**；
- 启动 **S5（W3 真实物品 / Placement / 有界 `WorldEvolutionProposal`）** 的契约设计与独立台账立项；
- 通过 `pnpm release:ema-beta` 在全门禁通过后受控更新 Penguin 插件。

## 当前禁止

- 解除 `bilibili_write`（B站公开发动态/评论）与 `qq_group_observer`（QQ 群聊主动发言）默认锁定开关；
- 触碰、删改或向历史 `.ema_dev/runtime/` 写入数据，或将变更写入市场版 `app/data/ema/`；
- 擅自启用被保护禁用态的历史角色；
- W4B 真实购买与 W8 多角色产品能力（`W8_MULTI_ACTOR_NOT_APPROVED` 保持 0 副作用阻断）。
