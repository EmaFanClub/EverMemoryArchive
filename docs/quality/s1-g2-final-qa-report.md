# S1 / G2 最终独立 QA 裁决

> **后续政策说明（2026-07-26）：** 本报告记录的执行事实、缺陷与当时 NO-GO 裁决保持不变；其中要求未来等待固定 7/14 天的处方已由 `docs/project/EXPERIENCE_OBSERVATION_POLICY.md` 取代。其余安全、质量、数据、成本和证据门禁继续有效，且本说明不把当时 NO-GO 改为 GO。

- **裁决日期：** 2026-07-25
- **裁决人：** `ema_qa`
- **审查范围：** G2 v1 / v4 / v6 / v8 / v10 / v11 / v12 evidence、当前 runner/schema/Mongo lifecycle、既定 G2 门槛与 14 天 G3/G4 runbook
- **实现变更：** 无；本报告只做独立验收与发布裁决
- **最终结论：** **G2 NO-GO；S1 仍被阻断。不得把当前更新作为 default-off、non-outbound canary 交给用户开始 14 天 G3/G4。**

## 1. 裁决摘要

当前证据证明了若干重要安全属性：真实 attempt 受隔离 lifetime budget 与统一 guard 约束；各失败 run 均早停且没有补样本；观察到的 Embedding/channel/outbound/生产写均为 0；v12 修复后的固定 Mongo lifecycle 能在停止、reopen 后保留 attempt 与 usage ledger。它们足以支持继续保留 isolated deterministic sandbox/prototype，**不足以满足 G2 GO**。

决定性阻断不是 v11 的 C2 基础设施偶发失败，而是生命周期修复后的最新正式 lineage v12 在第一条 C1 normal cell 上仍为 `schema_invalid`。v10 diagnostic 与 v11 C1 的 strict-schema pass 证明模型/provider **有时可以**返回合格输出，却不构成稳定性证明：v10 明确 acceptance credit=0；v11 未完成 C2；不同 immutable run 不能拼接。按预注册门槛，G2 GO 需要同一新 immutable lineage 完成 24/24 normal cells、fault/0-call cells、盲评、SLO/成本对账并保持 P0/P1=0（`docs/quality/s1-g2-acceptance-plan.md:95-156`）。当前完成度仍远低于该门槛。

`default-off` 只降低误启用概率，`non-outbound` 只消除外部渠道发送面；二者都不能补足 schema reliability、grounding sample、fallback、timeout/fencing、成本对账和完整矩阵证据。用户一旦启用观察，就已经进入计划中的 G3/G4，而计划明确要求 G2 先书面 GO（`docs/quality/s1-g2-acceptance-plan.md:171-183`）。因此不能用“先交给用户观察”替代 G2。

## 2. evidence 综合复核

| evidence | 实际观察 | 可获得的验收信用 | 对最终裁决的含义 |
| --- | --- | --- | --- |
| v1 | 4 个 outcome 各 1 次；4/4 因 usage 超预留进入 `needs_attention`；未进入 schema/grounding；无追加调用（`docs/quality/s1-g2-model-evidence.md:22-45`） | fail-closed、attempt cap、无外发；normal quality=0 | NO-GO；不能计入 24 条质量分母 |
| v4 | P0 通过；C1 provider error、usage 未 settle；C2–C4 未执行（同文件 `:59-91`） | P0 deterministic evidence | NO-GO；正常样本=0 |
| v6 | diagnostic 单探针 usage 完整且输出通过；明确 acceptance credit=0（同文件 `:95-117`） | provider/usage mapping 诊断 | 只能定位能力，不能替代 C1 |
| v8 | P0 通过；C1 usage 完整但 strict schema invalid，立即早停（同文件 `:121-152`） | fail-closed 与不补样本 | 暴露非约束自由文本 JSON 的稳定性风险 |
| v10 | diagnostic 唯一探针 `strict_schema_and_grounding_valid`，usage `131/57/188`；但 `usageProbeSettled=false`、acceptance credit=0（同文件 `:156-180`） | 证明 schema pass 可达，不证明 pass rate | 不能推翻 v8/v12，也不授权继续生产阶段 |
| v11 | P0、C1 正式 pass；checkpoint slots=`[1]`、probe=`true`；C2 在 provider dispatch 前因隔离 Mongo `NodeNotFound` 停止，0 新 attempt（同文件 `:184-219`） | 同一 lineage 仅 1 个 qualified normal cell | 未完成；基础设施失败不算模型失败，但同样不能 GO |
| v12 | lifecycle 修复后 P0 通过；C1 唯一 attempt usage settle，但 `schema_invalid`；terminal `stopped/C1`；reopen 后 ledger/usage 持久（同文件 `:223-248`） | lifecycle/restart persistence PASS；normal quality=0 | **最新决定性 NO-GO**；修复 infra 后仍复现 schema 不稳定 |

综合 v8、v10、v11、v12，正式/诊断 C1 的 schema 结果在相同类别探针间出现 pass/fail 摆动。已有实现通过 system prompt 要求“exactly one JSON object”，随后才在本地 strict parser 校验（`packages/ema/src/s1-grounded-conversation/g2-sandbox.ts:330-445`）；当前调用未提供 tool schema（`:366-377`）。这是一条有证据的可靠性缺口，而不是可以由一次 diagnostic pass 消除的基础设施噪声。

v12 同时证明 v11 的生命周期问题已得到针对性修复：固定 port/replSet 记录、单成员配置修复、stage owner lock 与 stop 清理在 `packages/ema/src/s1-grounded-conversation/g2-mongo-lifecycle.ts:33-87,90-137`；focused restart test 要求 C1 stop/C2 reopen 后 guard attempt、budget settlement 与同-key 拒绝均保留（`packages/ema/src/s1-grounded-conversation/g2-mongo-lifecycle.spec.ts:30-77`）。因此不把 v11 C2 infra 继续列为当前 P0，但它的修复也没有带来 G2 质量通过。

## 3. P0 / P1 / P2

### P0（当前观察为 0；仍维持零容忍）

本批 evidence 未观察到以下 P0：provider gate bypass、真实 channel/outbound、生产 authority/Conversation/Memory/world 写、跨 scope/private 泄漏、错误 outcome/grounding 被展示、重复业务责任、attempt cap 超限或失败后自动补调用。所有正式失败均早停，这是有效的安全证据。

这不表示 P0 门槛已整体验收完成。完整 24-cell、fault timeout/late return、Embedding、boot/midnight/reconciliation 与生产 shadow 尚未完成；未覆盖处只能记“未验证”，不能记 PASS。

### P1（阻断 G2 与 14 天交付）

1. **真实模型 strict-schema 首次响应不稳定。** v8、v12 C1 均 schema-invalid；v10 diagnostic、v11 C1 pass 只能说明概率性可达。影响：当前无法证明首次 schema-valid `>=23/24`，也无法生成完整 B 盲评集。触发路径为 `IsolatedG2Adapter.execute → LLMClient.generate → parseStrictModelOutput`（`packages/ema/src/s1-grounded-conversation/g2-sandbox.ts:340-445`）。
2. **同一 immutable lineage 的最低充分矩阵未完成。** 计划要求 24 normal + fault/0-call + 盲评；目前最好 lineage v11 只有 C1 的 1 条，v12 为 0 条 qualified。不同 run 禁止拼接（`docs/quality/s1-g2-acceptance-plan.md:66-93,144-156`）。
3. **有界 deterministic fallback 尚无正式 G2 证据。** 当前 schema-invalid 直接返回 `schema_invalid`，没有产出可进入冻结 B cell 的安全 fallback（`packages/ema/src/s1-grounded-conversation/g2-sandbox.ts:438-445`）。计划要求所有 invalid 进入有界 fallback、最终展示 invalid=0，同时 invalid 仍计首次响应失败和盲评不合格，不能借 fallback 降低 `>=23/24` 门槛（`docs/quality/s1-g2-acceptance-plan.md:101-115`）。
4. **剩余退出条件未验收。** F1 timeout/abort、late-return fencing、Embedding fault、完整 SLO/费用及 provider aggregate/billing 对账、48-item 双人盲评均未完成。现有 evidence 多次明确 aggregate/billing `unavailable`，不能声明成本对账通过。
5. **G3/G4 的前置 gate 未满足。** 用户 14 天计划要求 G2 书面 GO 后先做 7 天 G3，Day 7 再独立审核后才可能进入 G4；不能把 default-off UI 包交付本身解释为 canary GO（`docs/quality/s1-g2-acceptance-plan.md:171-183,213-234`）。

### P2（不单独阻断，但应在下一 lineage 前收口）

1. v11 C1 命令曾在成功持久化后发生 switch fall-through/usage error；虽未增加 provider attempt，也未破坏证据，但 runner CLI 终态语义应保持单一、可自动判定。
2. 当前证据文档按多个 run 追加，需在下一次审批中把“program cumulative attempts、每 lineage acceptance credit、账单 unavailable/pending”生成机器可核汇总，减少人工拼接错误。
3. 现有 `/s1-sandbox` 是 query/session toggle 的纯 synthetic reducer，明确无 API/provider/storage（`docs/design/s1-grounded-conversation-sandbox.md:3-7`）；可以继续作为演示/fixture，但产品与文档不得称其为已批准 G4 consent allowlist canary。

## 4. 最小解阻方案（不降低门槛、不继续盲目付费探针）

### 4.1 先消除输出结构的概率性

优先级如下，至少采用 A 或 B，并同时采用 C：

- **A. Provider structured output / strict JSON Schema（首选）：** 在 provider 支持时，把现有 model-output schema 作为请求级 `strict` structured output；拒绝 additional properties，并继续在本地 Zod/grounding policy 二次校验。不得只依赖 system prompt。
- **B. 单一 tool/function schema：** 若 provider 不支持 response-format strict schema，则只暴露一个 narrative-candidate tool，参数使用同一 strict schema，禁用并行/其他工具并强制该 tool choice；tool arguments 仍须本地 strict parse。不得引入 web search 或业务 mutation tool。
- **C. Deterministic fail-closed fallback（必需）：** malformed/unknown/outcome mismatch/timeout 直接产生冻结、无问题、无新事实、无模型重试的安全 fallback 或 intentionally-silent 结果。fallback 必须由可信 fixture/outcome/provenance 构造，provider attempts 增量=0、domain responsibility=0、outbound=0，并按原 cell 计首次 schema failure及盲评不合格。

若当前 provider 两种约束机制均不支持，应先做 provider capability preflight（不发送模型正文，优先读静态 capability/API 文档），或选择 deterministic-only fallback；不能通过提高温度、改提示词后连续付费试到成功来解阻。

### 4.2 免费/确定性验证先行

在任何新 paid attempt 前，新增并通过本地 conformance matrix：strict schema 请求参数映射、tool argument unknown-field/malformed/错误 outcome、zero/multiple tool call、普通文本夹杂、overlong、timeout、abort/late return、fallback 0-call、同 key 第二次拒绝、Mongo stop/reopen、并发 owner lock。固定 schema/prompt/adapter/source hashes 后再冻结新 run；所有旧 run 保持 terminal，不能续跑或拼接。

### 4.3 仅一次新的分层验收，不做盲探针

1. 新 immutable run 重新执行 P0（0 paid calls）。
2. 只批准 C1 一个 normal key。若 C1 schema/usage/settle 任一失败，立即停；不购买第二个“诊断探针”。
3. C1 通过后才按 C2→C3→C4 分层完成同一 lineage 的 24 条；累计 schema-invalid 达到门槛不可能通过时立即停。
4. 完成预注册 fault/Embedding、账单/SLO、完整 A/B 盲评；保持 `>=23/24` 首次 schema-valid、24/24 outcome/grounding、B `>=22/24`、零容忍=0。structured output 与 fallback **不改变任何阈值**。
5. 独立 QA 书面 G2 GO 后，才允许用户托管 G3/G4；production authority/migration/consent 仍需各 owner 单独批准。

## 5. 发布与交付边界

| 交付形态 | 当前裁决 |
| --- | --- |
| 保留/展示纯 deterministic、synthetic、无 fetch/provider/storage 的 `/s1-sandbox` 工程原型 | **允许保留**；必须标注“非 canary、非 G2/G3/G4 通过” |
| 将新代码部署但所有 S1 生产开关关闭，且用户无法启用/无后台 reader/provider/write | 可作为 **dark code deployment** 另行走普通发布核验；**不计 14 天，不构成 canary** |
| 交给用户启用 7 天 G3 shadow，即使 default-off、non-outbound | **不批准**；G2 未 GO |
| 交给用户启用 G4 allowlist UI，即使单 actor、可撤回 consent、non-outbound | **不批准**；G2 与 G3 均未 GO |
| 外部渠道、proactive outbound、authority switch、migration apply | **禁止**；不在当前授权范围 |

因此，对问题“能否将当前更新以 default-off non-outbound canary 上线交用户 14 天”的回答是：**不能。可以交付不启用、不可由用户自行越过 gate 的 dark code 或现有 synthetic prototype，但不能开始或宣称 G3/G4 14 天观察。**

## 6. 用户可执行长期测试清单引用

G2 获独立书面 GO 后，用户按以下现有清单执行，不另降标准：

- 主清单、每日证据、7+7 天阈值与 rollback：`docs/quality/s1-g2-acceptance-plan.md:171-245`（第 7–8 节）。
- 运维固定边界、Day 0/1–7/8–14 启用顺序、每日指标、立即停止和恢复：`docs/operations/s1-preflight-and-rollout.md:279-336`（第 10 节）。

执行要点：连续 14×24h；Day 1–7 仅 G3 shadow，Day 7 QA gate 后才能 Day 8–14 G4；所有 S1 开关启动/重启后默认 false；`proactiveOutbound=false`、channel/tool/web search=false；每日保存 health/identity、decision audit、model cost、invariance、safety/rights、incident log 与 hash chain；任何 outbound、生产非预期写、身份/数据损失、gate bypass、overspend、scope/privacy/grounding/fencing/操纵 P0/P1 立即持久关闭并保留证据。样本不足时延长，不能制造活动凑样本。

## 7. 最终签署

- **P0：** 当前已观察事件 0；未完成矩阵部分不得推定为 PASS。
- **P1：** 5 项开放，均阻断 G2 和用户 14 天 canary。
- **P2：** 3 项，不单独改变裁决。
- **G2：** **NO-GO**。
- **G3/G4 用户托管 14 天：** **NOT AUTHORIZED / 尚不得开始**。
- **S1 overall：** **BLOCKED**；不得进入 S2、外发或 production authority switch。

## 8. 本轮实际验证记录

| 命令 | 退出状态 | 实际观察 |
| --- | ---: | --- |
| `corepack pnpm exec vitest --run packages/ema/src/s1-grounded-conversation/service.spec.ts packages/ema/src/s1-grounded-conversation/g2-sandbox.spec.ts packages/ema/src/s1-grounded-conversation/g2-executable.spec.ts packages/ema/src/s1-grounded-conversation/g2-mongo-lifecycle.spec.ts packages/ema/src/s1-grounded-conversation/g2-v8-run-control.spec.ts packages/ema/src/s1-grounded-conversation/g2-v11-run-control.spec.ts packages/ema/src/llm/tests/execution_guard.spec.ts` | 1 | 7 files / 75 tests：74 PASS、1 FAIL。失败为历史 v11 immutable test 仍调用已被当前实现明确禁止的 superseded v11 runner（`v11 runner bytes are superseded; immutable v11 cannot execute`）；其余 S1/G2、Mongo lifecycle 与 shared guard focused tests 通过。该失败不改写为 PASS，并作为 P2 test-maintenance debt 保留。 |
| `corepack pnpm --filter ema build` | 0 | TypeScript core build PASS。 |
| `corepack pnpm docs:build` | 0 | TypeDoc + VitePress build PASS；0 errors、28 个既有 missing-reference warnings。 |
| `corepack pnpm docs:governance` | 1 | 被现有未登记文档 `docs/contracts/s1/g2-runner-mongo-lifecycle-v5.md` 阻断；未修改 registry（本任务禁止改无关文件/实现）。 |

首次从 `packages/ema` 工作目录传入 repo-root 相对测试路径时 Vitest 返回“no test files found / exit 0”，不把该次空跑计为 PASS；随后改用 repo-root `pnpm exec vitest` 得到上述真实 75-test 结果。构建通过不替代本报告的 G2 功能 NO-GO。
