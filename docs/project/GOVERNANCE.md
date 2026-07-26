# EMA 项目与文档治理规范

- **状态：** Active
- **Owner：** `ema_leader`
- **生效日期：** 2026-07-25
- **复核频率：** 每个开发阶段结束时强制复核；活跃开发期间至少每 7 天复核一次

## 1. 目的

项目主管不仅负责分派任务，还必须持续维护范围、依赖、阶段状态、证据、风险、文档和团队共享记忆。本规范把这些职责变成开发门禁，防止完成记录、未完成计划、历史草案和当前权威再次混放。

## 2. 唯一事实源

- 产品范围、阶段顺序和 GO/NO-GO：`/EMA_PRODUCT_DEVELOPMENT_PLAN.md`。
- 当前阶段、开放阻断和最近裁决：`docs/project/STATUS.md`。
- 文档状态和位置：`docs/project/document-registry.json`；`docs/project/INDEX.md` 是人类可读入口。
- 实现变更契约：对应 OpenSpec/ADR；它们不得覆盖最终计划的范围和门禁。
- 团队跨代理摘要：共享 `EMA_TEAM.md`；它只保存决策索引，不复制完整报告。

## 3. 文档状态

| 状态 | 含义 | 允许位置 |
|---|---|---|
| `canonical` | 唯一产品开发计划 | 仓库根目录的 `EMA_PRODUCT_DEVELOPMENT_PLAN.md` |
| `active` | 仍约束当前实现的契约、项目治理或 archive 说明文档 | `docs/project/`、`docs/contracts/`；仅 archive 目录自身的 `README.md` 可位于对应 archive 根 |
| `living` | 随系统持续维护的操作指南 | `docs/operations/` |
| `reference` | 仍有参考价值但不单独授权实施的设计材料 | `docs/design/` 等明确登记位置 |
| `completed` | 已完成阶段的冻结证据 | `docs/archive/completed/<stage-or-incident>/` |
| `superseded` | 已被新权威取代的原始历史材料 | `docs/archive/superseded/` |

文件名中的 `FINAL`、`LATEST`、`V2` 不决定权威性；注册表状态才决定。

## 4. 创建与流转规则

1. 新项目文档不得写入仓库根目录；根目录 Markdown 仅允许 `README.md`、`AGENTS.md`、`EMA_PRODUCT_DEVELOPMENT_PLAN.md`。
2. 新开发阶段先更新 `STATUS.md`，再建立 OpenSpec/ADR、Owner、依赖、预算、GO/NO-GO 和预期归档位置。
3. 活跃契约放入 `docs/contracts/`；持续操作指南放入 `docs/operations/`。
4. 阶段结束时将 baseline、verification、QA、migration manifest 和 release report 按阶段成组移动到 `docs/archive/completed/`。
5. 被新决策取代的草案原文移动到 `docs/archive/superseded/`；不得继续保留活动副本。
6. 归档采用移动，不复制；completed/superseded 文件内容冻结。确需修正时新增勘误文件，不覆写原始证据。
7. 状态或路径变化必须同步更新注册表、`INDEX.md`、`STATUS.md` 和所有有效链接。
8. 每个 authority 阶段必须准备文档清单：OpenSpec、ADR、baseline、Migration Manifest、capacity/budget sheet、rollout/rollback/forward-repair runbook、QA report；不适用项明确记录 N/A。

## 5. 阶段管理节奏

### 开始前

- 确认唯一阶段目标、Owner、文件边界和依赖；
- 记录当前代码、服务和数据基线；
- 预注册指标、样本覆盖、证据窗口、停止条件和回滚条件；固定真实体验天数仅作上线后观测，不作阶段门禁；
- 检查共享工作树，避免多人修改相同文件；
- 将任务分解记录到 `STATUS.md`，而不是只存在于聊天中。

### 开发中

- 依赖按“契约/后端 → UI/渠道 → QA/Ops”推进；
- 每个里程碑更新一次状态、风险、实际证据和剩余工作；
- 连续 7 天以上的阶段至少做一次文档和共享记忆卫生检查；
- 新结论写入权威文档或 OpenSpec，团队台账只写链接和摘要；
- 阻断问题立即标记 NO-GO，不以任务分派完成代替结果验收。

### 阶段结束

- 运行构建、测试、真实/隔离服务、数据对比和独立 QA；
- 更新最终状态和未关闭限制；
- 归档完成证据，冻结 hash；
- 清除安全可删的临时产物、过期 sandbox 与重复摘要；
- 压缩共享记忆并保留历史快照；
- 运行 `pnpm docs:governance`、`pnpm docs:build` 和 `git diff --check`；
- 未完成上述收尾，不得宣布阶段完成或进入下一阶段。

## 6. 数据与记忆卫生

“清理”必须安全、可审计、可恢复：

- 禁止删除或清理 `.ema_dev/runtime`、正式角色、消息、记忆、世界或渠道数据；
- sandbox 只按 manifest、受保护路径检查和默认 dry-run 机制清理；
- completed/superseded 文档不删除，以归档和 hash 冻结控制噪声；
- scratch、生成缓存、过期日志和临时构建产物仅在确认不属于他人活跃任务后清理；
- 团队共享记忆不得无限追加完整报告。每条只保留日期、裁决、权威路径、硬门禁和未决项；详细证据通过链接引用；
- 共享记忆压缩前先生成只读历史快照；被取代决策必须显式标记，不得无痕删除；
- 禁止在文档、索引和共享记忆中记录密钥、Token 或私密消息正文。

## 7. 定期审计

项目主管负责以下节奏：

- **每次交付后：** 文档分类、证据归档、状态更新、共享记忆压缩候选、临时资产检查。
- **每 7 天活跃开发：** 根目录、注册表、OpenSpec 状态、共享台账大小、scratch/sandbox manifest、未跟踪文件和失效链接审计。
- **每月或每个大阶段：** completed 证据 hash、living guide 时效、设计文档与最终计划冲突、未完成 OpenSpec、成本与容量趋势审计。

审计只识别可清理对象；任何涉及持久业务数据、他人进程或不明确所有权的对象均 fail closed，先报告再处理。

## 8. 自动门禁

- `pnpm docs:governance`：检查根目录 allowlist、必需目录、注册表、状态与路径一致性、归档 hash 和旧路径残留。
- `pnpm docs:build`：检查文档站构建和页面链接。
- `git diff --check`：检查变更完整性。

自动检查不能替代项目主管的阶段复盘和独立 QA，但任何检查失败都不得完成阶段。
