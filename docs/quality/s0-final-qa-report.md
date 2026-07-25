# S0 最终独立 QA Gate 报告

- **复验日期：** 2026-07-25
- **审查人：** `ema_qa`（独立 QA）
- **范围：** S0 / W0A / Product-P0 / Release-G0；契约、只读原型和 isolated stub 阶段
- **最终裁决：** **GO**
- **严重度汇总：** **P0=0，P1=0，P2=1**
- **批准边界：** 批准 S0/W0A 契约、只读原型与 isolated stub gate；不等于批准 S1 authority write、正式迁移、长时间自治、跨会话主动或外部渠道发送，后续仍须逐阶段门禁。

## 1. 最终结论

上一版报告的两个 P0 已修复并经独立复验关闭：

1. 扩展 bounds verifier 现在使用隔离 SQLite 持久 stub，覆盖失败 attempt 累计、午夜/休眠/长期离线/连续重启/接管/projection replay/活动自增等生命周期、两个独立 Node 进程竞争，以及跨 lease 的长请求；本次新运行全部 PASS。
2. 主动 onboarding model 已改为所有类别 `unselected + disabled`，只有明确 toggle 才形成 `explicit_opt_in`；UI 显示“未选择 · 关闭/已明确开启/已明确关闭”，focused model tests 6/6 通过。

Product-P0 1–6、W0A 和 S0 产品验收在当前定义的“契约 + 只读原型 + isolated stub”范围内均已关闭。未发现新增正式 authority write、provider/channel 旁路或主动外发。

WebUI 全仓 standalone `tsc --noEmit` 仍有 5 个既有 `actor-stickers.spec.ts` 类型错误；错误不在 S0 文件，S0 scoped tests/lint 与 Next production build 均通过，维持 **P2、非 S0 阻断**。

因此最终裁决为：**S0 / G0 GO**。

## 2. 原 P0 复验

### 原 P0-1：bounds verifier 场景不足 — CLOSED

#### 实现审查依据

扩展 verifier：`scripts/s0-verify-bounds.mjs`

- 使用位于 `.ema_sandbox/runs/<runId>/ledger.sqlite` 的 SQLite WAL ledger；以 `BEGIN IMMEDIATE`、唯一 `(task_key, attempt_id)` receipt 和 fence 模拟隔离持久、原子 admission：`scripts/s0-verify-bounds.mjs:90-115,134-220`。
- timeout、provider retry、schema-invalid、tool follow-up、evaluator、rewrite 都作为同一稳定 task key 的 fenced attempts 累计六维使用量：`scripts/s0-verify-bounds.mjs:293-401`。
- 覆盖 midnight rollover、sleep/wake、90 天离线、两次 restart、worker takeover、projection replay、activity increment、clone、defer、reschedule；每次均从 authority identity 解析同一 key，重复 attempt 不再次扣减：`scripts/s0-verify-bounds.mjs:403-460`。
- 启动两个独立 Node 子进程同时竞争同一 task/attempt；唯一 receipt 决定一个 winner，长请求故意跨越 lease，超时后的 takeover 仍不能再次扣减：`scripts/s0-verify-bounds.mjs:232-275,481-568`。
- 保留 `1/3/10/100 actors × 100/1000 backlog` 八组矩阵，并对每组重放 11 个生命周期场景：`scripts/s0-verify-bounds.mjs:570-635`。
- reconciliation、真实 provider、真实 channel 均保持 0；sandbox canonical path 与 `.ema_dev/runtime` 不相交。

#### 本次实际运行

命令：

```bash
node scripts/s0-verify-bounds.mjs
```

退出状态：**0**。

新证据：`.ema_sandbox/runs/s0-bounds-20260725095202-2931859/result.json`

实际观察：

- 总结果 `PASS`，schema version 2；isolation `disjoint=true`。
- failure attempts：`timeout/provider-retry/schema-invalid/tool-follow-up/evaluator/rewrite` 全部累计到同一 `focusWake` lifetime cap：text 6、embedding 4、input 64,000、output 8,000、retrieval 16,000、context 192；终态 `needs_attention`；终态后无 overdraft/successor budget。
- lifecycle replay：11/11 operations 保持稳定自然键与不变 lifetime ledger。
- 双实例/长请求：1 个 admission winner、1 个 duplicate loser、1 个 receipt；跨 lease 后 timeout fenced，后续 takeover 仍为 duplicate。
- 容量矩阵：8/8 PASS；每行覆盖 11 个 lifecycle scenarios。
- provider attempts=0；channel attempts=0；reconciliation provider/channel=0。

#### QA 判断

该证据满足 S0 所要求的 **isolated executable model**：可计算 cap、稳定自然键、失败累计、跨日/恢复不重置、持久 stub 原子竞争和长请求 fencing 均已实际验证。它不声称生产 ledger 已实现；生产持久跨进程 gate 仍须在后续 authority 实现阶段单独验收。

**状态：CLOSED。**

### 原 P0-2：onboarding 默认 opt-in — CLOSED

#### Model/UI 审查依据

- `ProactiveCategory` 新增 consent 三态：`unselected | explicit_opt_in | explicit_opt_out`：`packages/ema-webui/src/features/s0-prototype/model.ts:6-15`。
- commitment/life/thought/followup/greeting 五类初始均为 `enabled:false, consent:"unselected"`：`model.ts:55-61`。
- toggle 从关闭变为 `explicit_opt_in + enabled`，再次 toggle 变为 `explicit_opt_out + disabled`：`model.ts:88-90`。
- `proactivePreview` 只计算明确 opt-in 且未全局暂停的类别；无授权或 empty/failed 时 candidate=0，notification 始终为 0：`model.ts:110-120`。
- UI 明示“未选择 · 关闭”“已明确开启”“已明确关闭”，并显示 consent/enabled/candidate/notification 摘要：`packages/ema-webui/src/features/s0-prototype/S0Prototype.tsx:71`。
- 保存未选择状态不会产生授权或候选；pause-all 仍为一步且候选归零。

#### 本次实际运行

命令：

```bash
corepack pnpm exec vitest run src/features/s0-prototype/model.spec.ts
```

工作目录：`packages/ema-webui`；退出状态：**0**；结果：**1 file，6/6 tests passed**。

实际覆盖：

- 未知 URL fail closed，empty/failed candidate=0；
- 所有类别初始未授权且关闭；直接保存仍为 consent/enabled/candidate/notification 全 0；
- 只有 explicit opt-in 才产生 deterministic preview；再次切换为 explicit opt-out；
- skip/correct/forget/end；
- snooze/pause-all 一步生效并归零；
- chat 仅写 reducer session state。

另运行 prototype scoped ESLint，退出 **0**；Next production build退出 **0**。

#### QA 判断

onboarding 已与冻结契约的 default deny、逐类 explicit choice、纯社交默认关闭一致，且仍为 session-local deterministic prototype，不引入真实 consent authority。

**状态：CLOSED。**

## 3. Product-P0 1–6 最终判定

| 项 | 最终判定 | 主要证据 |
|---|---|---|
| P0-1 分类 consent、注意力预算、即时退出权 | **PASS** | channel schema/reason codes/revision/revocation race/two-step rights tests；原型初始全 `unselected+disabled`，明确 opt-in 后才 enabled，pause-all 一步生效。 |
| P0-2 task lifetime attempts/tokens/context 总上界 | **PASS** | caps/公式已冻结；扩展 verifier 验证失败累计、跨日/恢复/replay/activity increment、8 组 backlog、双进程竞争、长请求 fencing、0 reconciliation provider。 |
| P0-3 健康情绪价值与反操纵 | **PASS（S0 contract）** | rubric 冻结正向维度、双评一致性与零容忍；11 fixtures 覆盖 9 类；contract suite 通过。真实模型盲评属于后续候选版本。 |
| P0-4 用户生活询问来源/敏感度/用户权利 | **PASS（S0 contract）** | UserOpenLoop source/sensitivity/terminal/correction/forget/follow-up≤1；敏感主动 follow-up=0；拒绝/结束后不可换措辞复开。 |
| P0-5 分享/问题/情绪回应事实、隐私、provenance | **PASS（S0 contract）** | Event→Knowledge→Experience→Memory/Disclosure 单向 lineage、fact token/privacy、0/1 question、unknown/stale/failed 分型。 |
| P0-6 核心旅程回应、忽略、拒绝、纠正、结束权 | **PASS（S0 contract/prototype）** | schemas/tests 与原型入口覆盖 reply/ignore/skip/decline/correct/forget/end；沉默无负面意义；两步内退出。 |

**Product-P0 remaining：0。**

## 4. W0A 与 S0 产品验收

### W0A

**PASS（S0 contract 阶段）**。

operation-scoped capability、requester/owner/realm/world/actor/subject 绑定、default deny、authority epoch/privacy revision、strict bounded query/cursor/snapshot、epistemic DTO、invalidation-only SSE、gap/resync、stable errors 与 W8 multi-participant fail-closed 均已合同化。W0A focused tests 13/13 通过。

该 PASS 不声称已有生产 route、storage query pushdown、真实 snapshot store 或 SSE authority；这些属于后续实现验收。

### S0 产品验收

| 验收 | 最终判定 | 观察 |
|---|---|---|
| 区分已发生事实、角色想法、未来 Proposal、unknown/stale/failed | **PASS** | DTO discriminator 与 UI Truth labels 齐全；失败明确不是角色忘记。 |
| 两步内暂停或关闭主动类别 | **PASS** | 类别 toggle、snooze、一步 pause-all；focused tests 验证候选归零。当前批准范围为 session-local 原型。 |
| 普通用户无需日志完成核心任务 | **PASS（原型范围）** | 首页→聊天/房间/Life Moment、skip/correct/forget/end、onboarding/退出均为普通 UI 直接入口。未虚称真实用户研究完成率。 |
| 用户理解可参与而非只观察 | **PASS（原型设计）** | 首页回复、聊天输入、世界/房间聊天入口、Life Moment 共同选择及合法空态。 |
| 0 candidate | **PASS** | 未选择/empty/failed preview candidate=0；空 planner 为 0 decision/Outbox/provider；verifier provider/channel=0。 |
| Product-P0 全关闭 | **PASS** | P0-1 至 P0-6 全部 PASS。 |

## 5. Authority-write、两步退出、0-candidate 与事实标签复核

- S0 prototype 目录未发现 `fetch`、API、Mongo、WebSocket/EventSource、local/session storage、sendBeacon 或文件写调用；聊天发送仅追加 reducer 内存状态。
- S0 contracts 为 pure schema/validator/fixture，没有接 Gateway、provider、channel connector、生产 Outbox 或数据库。
- verifier 唯一写入位于新 `.ema_sandbox/runs/<runId>`，先做 canonical path containment 检查；不触碰 `.ema_dev/runtime`。
- 两步退出：设置页类别 toggle、snooze 和一步关闭全部非必要主动均可见；无解释要求。
- 0-candidate：未选择、empty、failed 均为 candidate=0、notification=0；reconciliation/provider/channel=0。
- 事实标签：已发生事实、角色想法、未来 Proposal、unknown、stale、failed 均明确分型，未见 memory/narrative 反写 authority。

**结论：未发现新增 authority write 或主动外发路径。**

## 6. 实际执行记录

| 命令 | 退出状态 | 实际观察 |
|---|---:|---|
| `node scripts/s0-verify-bounds.mjs` | 0 | 新 run `s0-bounds-20260725095202-2931859`；failure/lifecycle/competition/reconciliation 全 PASS；8/8 matrix PASS；provider/channel=0。 |
| `corepack pnpm test --run src/s0-contracts`（`packages/ema`） | 0 | 4 files，49/49 passed：runtime 10、QA 4、channel 22、W0A 13。 |
| `corepack pnpm exec vitest run src/features/s0-prototype/model.spec.ts`（`packages/ema-webui`） | 0 | 单一源文件，6/6 passed；没有把 `.next` 副本计入结果。 |
| `corepack pnpm exec eslint src/features/s0-prototype src/app/s0-prototype` | 0 | S0 prototype scoped lint 通过。 |
| `corepack pnpm build`（`packages/ema`） | 0 | Core `tsc` 通过。 |
| `corepack pnpm build`（`packages/ema-webui`） | 0 | Next 16.0.10 编译、TypeScript、8 个静态页生成完成；`/s0-prototype` 构建成功。 |
| `corepack pnpm exec tsc --noEmit`（`packages/ema-webui`） | 2 | 仍为 `actor-stickers.spec.ts:396,444,493,596,597` 五个既有类型错误；S0 文件无错误。 |
| `corepack pnpm exec openspec validate <change> --strict` ×3 | 0 | channel-consent、runtime-experience、w0a-read-protocol 均 valid。 |
| `corepack pnpm docs:governance` | 0 | 31 registered documents passed。 |
| S0 prototype write-path grep | 0 | 未匹配 fetch/API/Mongo/storage/WebSocket/EventSource/sendBeacon 等调用。 |

## 7. Remaining finding

### P2-1 — WebUI standalone test typecheck 的既有 sticker spec 错误

`packages/ema-webui/src/server/services/actor-stickers.spec.ts:396,444,493,596,597` 仍有 5 个 union narrowing/旧 input 字段类型错误。它们不在 S0 prototype/contract 范围；S0 focused model tests、scoped lint、core build及 Next production build均通过，没有证据显示影响 S0 页面或构建产物。

**严重度：P2，非 S0 阻断。** 建议作为独立技术债修复，并将 test typecheck 独立纳入 CI。

## 8. Gate 裁决

- **P0：0**
- **P1：0**
- **P2：1（非阻断）**
- **Product-P0 remaining：0**
- **W0A：PASS（S0 contract）**
- **S0 产品验收：PASS（contract + read-only prototype + isolated stub）**

# 最终裁决：S0 / G0 GO

GO 仅适用于 S0 定义范围。进入 S1 或任何新 authority write、正式迁移、真实 provider admission、跨会话/外部主动前，仍必须取得对应阶段批准并对生产持久、跨进程原子行为重新验收。
