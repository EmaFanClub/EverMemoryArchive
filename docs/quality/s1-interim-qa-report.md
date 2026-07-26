# S1 第一轮独立 QA 中期报告

> **后续政策说明（2026-07-26）：** 本报告记录的执行事实、缺陷与当时 NO-GO 裁决保持不变；其中要求未来等待固定 7/14 天的处方已由 `docs/project/EXPERIENCE_OBSERVATION_POLICY.md` 取代。其余安全、质量、数据、成本和证据门禁继续有效，且本说明不把当时 NO-GO 改为 GO。

- **审查时间：** 2026-07-25
- **审查人：** `ema_qa`
- **阶段：** S1 / W0E / G1–G4
- **裁决：** **NO-GO；不得批准 S1 完成门禁，也不得批准 G1 退出、G2、G3、G4 或 production authority activation。**
- **审查边界：** 只读审查实现；本报告是唯一新增文件。未修改 `packages/ema-webui/src/middleware.ts`，未访问或写入 `.ema_dev/runtime`，未调用 provider/channel，未启动、停止或重启服务。

## 1. 结论摘要

当前交付证明了两个有价值但有限的结果：

1. `packages/ema/src/w0e/**` 和 `packages/ema/src/s1-grounded-conversation/**` 是可构建、可执行的**单进程纯内存/纯函数 fixture**，focused core tests 为 33/33 PASS；
2. WebUI 是可构建、可执行的**页面内 deterministic reducer demo**，focused UI tests 为 20/20 PASS，源码中未发现 API/provider/channel/storage 调用。

这不足以满足最终计划的 S1 完成定义。最终计划明确要求按顺序完成 G1→G2→G3→G4；G3 与 G4 各自至少 7 天，且 S1 要用“一项现有真实 LifeActivity”证明完整旅程。`isolated executable + allowlisted non-outbound UI` 只是范围端点，不是对中间门禁的豁免。当前所谓 allowlist 只是任意访问者可通过 query 参数或页面 checkbox 开启的 fixture 展示，并非持久 consent/allowlist authority。

**必须保留的门槛：**

- 必须完成 G1 的 process-level/transaction/backlog/restart/fault matrix并由独立 QA 给出 GO；
- 必须执行 G2 稀疏真实模型 sandbox，包括真实 timeout、schema-invalid、budget、Embedding failure、成本/SLO 与人工安全盲评；
- 必须执行 G3 至少 7 天 production dark/shadow 真实观察，样本不足则延长；
- G4 前必须完成经外部/服务 owner 批准的 additive atomic repository、migration/restore/index drill 与 authority activation；G4 本身仍须明确 consent 且至少观察 7 天。

所以答案明确为：**必须 G2 稀疏真实模型、G3/G4 各自满足计划规定的真实时间观察，以及 production-grade atomic repository/activation；当前 isolated executable 与 non-outbound UI 不足以替代这些门禁。**

## 2. 严重度发现

### P0 — 当前门禁阻断（2）

#### P0-1：W0E 仍无生产持久、跨进程原子 repository/transaction/activation，核心 S1 authority 交付未完成

- **证据：**
  - `openspec/changes/s1-w0e-mutation-kernel/tasks.md:6-46`：Ops approval、kernel、persistence、projection、LifeActivity adapter、migration 和验证主任务仍全部未勾选；仅纯内存 G1 fixture 被标为完成。
  - `packages/ema/src/w0e/repository.ts:76-96`：唯一 repository 是 `InMemoryMutationRepository`；`recreate()` 只在同一进程共享 JS state。
  - `packages/ema/src/w0e/repository.ts:97-107`：互斥仅是每个 repository 实例自己的 Promise queue；两个 `recreate()` 实例甚至不共享 queue，更不是跨进程/数据库原子门禁。
  - `packages/ema/src/w0e/repository.ts:322-417`：所谓 commit 是内存 Map 顺序写，不是 Mongo multi-document transaction，也没有 unknown-commit driver label 恢复。
  - `docs/operations/s1-preflight-and-rollout.md:188-197`：Ops 仍明确裁决 authority implementation NO-GO，transaction topology、完整恢复、price sheet、G1–G4 均未关闭。
- **触发路径：** 任意尝试把当前 kernel 接入正式 LifeActivity 或把它作为 W0E authority；跨进程竞争、进程崩溃、Mongo commit acknowledgement unknown、恢复或 authority epoch 切换。
- **影响：** 无法证明单 winner、事实/receipt/event/outbox 原子一致、恢复幂等和旧 worker fencing；若绕过门禁接生产，有重复事实、丢失传播责任、错误成功叙事及生产数据不可恢复风险。
- **可执行修复：** 由 life/world 与 DB owner 按冻结 contract 实现 additive Mongo repository、真实 topology probe、事务 commit/unknown-commit resolution、持久 receipts/actions/outbox/checkpoints/knowledge/budget ledgers；先在隔离 replica-set fixture 完成 migration default-dry-run、100-way two-process、fault injection、restore/index drill，再申请独立 QA。不得接 production 或修改旧 authority 作为捷径。

#### P0-2：计划要求的 G1→G4 证据链和真实 S1 旅程均未执行，不能以 fixture/UI 提前批准

- **证据：**
  - `EMA_PRODUCT_DEVELOPMENT_PLAN.md:823-856`：S1 要消费现有真实 LifeActivity，完成双向旅程、人工盲评、7 天连续性、race/restart/timeout/bounds。
  - `EMA_PRODUCT_DEVELOPMENT_PLAN.md:1330-1359`：G1 要 1/3/10/100 actors、100/1000 backlog、双实例/重启/故障；G2 要真实模型故障降级；G3、G4 均至少 7 天。
  - `docs/operations/s1-preflight-and-rollout.md:156-161`：进入/退出顺序与 G2/G3/G4 前置条件明确，且每 gate 需独立 QA GO。
  - `packages/ema/src/s1-grounded-conversation/continuity-fixture.ts:10-64,98-106`：当前“7 天”是立即计算的 synthetic fixture，baseline 被定义为所有 reference 都为 null，不是 Chat+Memory 实际对照或 7 天观察。
  - `packages/ema-webui/src/app/s1-sandbox/page.tsx:15-18` 与 `S1GroundedConversation.tsx:93-113`：`?allowlisted=1` 或 checkbox 即可开启，未绑定 consent principal、actor、event category、revision 或服务端 allowlist。
- **触发路径：** 将 focused tests、synthetic metric 或可切换 reducer 页面解释为 S1/G4 完成并进入 S2/production。
- **影响：** 未观察真实模型质量/成本/超时，未证明 production privacy/as-of isolation 与数据不变性，也未证明产品体验相对真实 Chat+Memory baseline 有增量；违反“不降低计划门槛”。
- **可执行修复：** 严格按 G1→G2→G3→G4 顺序执行；G2 补 versioned money sheet 和真实故障矩阵/盲评；G3 只读 shadow 至少 7 天；经 migration/authority 外部批准后，G4 使用持久、服务端、principal+actor+category scoped consent/allowlist，再至少观察 7 天。时间观察不能由单元测试修复或压缩。

### P1 — 必须在 G1 GO 前修复或补证（6）

#### P1-1：100-way/“two-instance”测试不等于 two-process race，且没有 100/1000 backlog 矩阵

- **证据：** `packages/ema/src/w0e/tests/kernel.test.ts:128-165` 在一个 Vitest 进程内让两个 service 共享同一 `State`；`packages/ema/src/w0e/repository.ts:93-107` 显示实例 queue 不共享。测试中没有子进程、Mongo unique index、replica set 或网络/commit fault。`projectKnowledge` 只测试 1 item（`kernel.test.ts:317-330`），未见 100/1000 backlog、1/3/10/100 actors 或 bounded context-growth 测试。
- **触发路径：** 两个 OS process/worker 同 key 并发；100/1000 queued projections；projector crash/restart。
- **影响：** 计划要求的跨实例单 winner、checkpoint CAS、吞吐上界和 backlog 不触发 provider 均未被证明。
- **修复：** 增加隔离 replica-set + 两个 OS process 测试，验证唯一索引 winner、同/异 payload、unknown commit；加入全 actor/backlog 矩阵、逐批上限与 0-provider instrumentation。

#### P1-2：long-request 测试只手工 heartbeat，service 本身不会续租

- **证据：** `kernel.test.ts:216-229` 直接调用 repository `heartbeat()`；`MutationApplicationService.submit()` 仅向 execute 提供 `fence()`（`service.ts:82-85,198-204`），没有 heartbeat scheduler。执行时间超过 lease 后，commit 前 fence（`service.ts:233-242`）会得到 `LEASE_EXPIRED`。
- **触发路径：** 合法 domain/tool 操作耗时超过 `leaseMs`。
- **影响：** 长请求无法完成；若上层自行重试，可能制造 takeover/result_unknown 风险。当前不能声称“长请求通过”。
- **修复：** 定义并实现受生命周期管理的 heartbeat/abort 协议，覆盖 heartbeat 丢失、旧 worker 回返、服务停止与 lifetime 到期；以真实长请求 fault test 验证。

#### P1-3：retryAt 未被 claim/submit 执行，立即重放会提前消耗 lifetime attempts

- **证据：** `repository.ts:299-319` 写入 `retryAt`，但 `claim()` 的 admission 条件 `repository.ts:202-240` 不检查 `retryAt`；`service.ts:166-175` 对 `failed_retryable` 直接进入 claim。
- **触发路径：** 第一次 pre-dispatch failure 后，在计划 retryAt 前立即重复提交同 natural key。
- **影响：** 可瞬间耗尽 attempts 并进入 needs_attention，破坏持久调度语义；虽然总 attempt 数仍有限，但 timeout/restart 行为不符合计划。
- **修复：** 持久 CAS claim 必须要求 `now >= retryAt`；过早 replay 返回稳定 deferred/status，不增加 attempt；覆盖午夜、wake、连续重启和 takeover。

#### P1-4：authority/Knowledge visibility 没有在 commit 边界约束为授权 actor，存在 actor-local isolation 缺口

- **证据：** capability 只绑定 command actor（`service.ts:108-127`），但 commit 原样信任 execute 返回的 `plan.events[i].visibility`（`repository.ts:355-377`）；projector 对其中每个 actor 写 Knowledge（`repository.ts:508-524`）。没有检查 visibility actor 属于 command/capability scope。
- **触发路径：** executor 错误或恶意返回 `visibility.actorIds:[2]`，command/capability 仍为 actor 1。
- **影响：** actor 1 的事实可被投影给 actor 2，违反 actor-local Knowledge 与 authority isolation。当前测试只验证 happy-path actor 1。
- **修复：** 在 trusted transaction boundary 根据服务端 capability/visibility policy计算最小 visibility，禁止信任 plan supplied actor IDs；增加 A/B private visibility、revocation race、authorization/privacy revision change 测试。

#### P1-5：task lifetime bounds 只有静态断言/接口声明，没有可执行持久多维账本和完整公式矩阵

- **证据：** W0E 的 `assertBudget()` 只比较一次传入 usage（`service.ts:245-266`），没有持久扣减；grounded conversation 仅信任调用者对象上的两个 literal boolean 后调用接口（`service.ts:211-258`；`schemas.ts:184-199`）。没有 embedding attempts、actor/day/world/day/global/monetary ledger，未覆盖 schema-invalid、rewrite/evaluator、跨日、wake、长期离线等累计维度。
- **触发路径：** clone/defer/restart/day rollover 或多个 process 对同 task key 并发 admission。
- **影响：** 无法建立计划要求的可计算 lifetime 上界；存在预算重置/超支和未来模型调用风暴风险。当前真实 monetary cap 按 Ops 仍为 0。
- **修复：** 实现统一持久跨进程原子 ledger，冻结所有 task/actor/world/global/monetary cap；对每个 stable key 输出并实测公式，所有 timeout/schema-invalid/rewrite/evaluator/Embedding 都在 provider attempt 前原子扣减。

#### P1-6：四维状态、timeout/recovery 与 0-provider 证据多为常量/对象拷贝，不是可恢复状态机观察

- **证据：** 四维测试仅构造 JS object 并断言 `domainFact` 未变化（`kernel.test.ts:352-370`）；boot/midnight/reconciliation 测试只在空 outbox 调 `projectKnowledge()` 并读取未递增的局部变量（`kernel.test.ts:372-381`）；`zeroProviderMaintenance()` 固定返回 0（`grounded-conversation/service.ts:428-431`）。
- **触发路径：** fact commit 后 narrative failure、delivery_unknown、projector crash、非空 backlog 的 boot/midnight reconciliation、连续 restart。
- **影响：** 没有证明 domain action 不被 narrative/delivery retry 重做，也没有证明真实入口全部走统一 provider gate。
- **修复：** 在隔离可持久 fixture 中实现四维独立状态转换和 crash points，使用共享 provider-attempt audit/gate 观测所有入口；覆盖非空 100/1000 backlog、午夜、休眠唤醒、连续重启与 failure injection。

### P2 — 可修复质量项（3）

#### P2-1：文档治理当前失败

- **证据：** `corepack pnpm docs:governance` exit 1：`docs/contracts/s1/grounded-mutual-conversation.md` 未登记到 registry。
- **修复：** 由文档 owner 将该 governed contract 加入 `docs/project/document-registry.json`/索引并复跑；不要借此改 middleware。

#### P2-2：root build scripts 依赖 PATH 中裸 `pnpm`，本 QA 环境需绕过

- **证据：** `corepack pnpm build:core` 和 `build:webui` 进入 root script 后调用裸 `pnpm`，均因 `pnpm: 未找到命令` exit 1；直接执行 `corepack pnpm --filter ema build` 与 `--filter ema-webui build` 均 PASS。
- **影响：** CI/代理环境可出现假失败，验收命令不可移植。
- **修复：** 统一项目 package-manager bootstrap/CI PATH；不影响本轮直接 package build 的真实 PASS。

#### P2-3：synthetic continuity baseline 过弱，只证明评分函数可产生正差

- **证据：** `continuity-fixture.ts:98-106` 把 Chat+Memory baseline 固定为永不引用；测试直接注入完美答案（`service.spec.ts:364-380`）。
- **影响：** 可作为 deterministic engineering fixture，但不能支持“7 天连续性优于 Chat+Memory”的产品结论。
- **修复：** 保留 synthetic 标签，同时预注册真实对照样本、评分 rubric、盲评与最小样本；在 G2/G3/G4 实际运行。该项的最终关闭需要时间观察，不能只改代码。

## 3. 专项审计矩阵

| 项目 | 当前观察 | 判定 |
|---|---|---|
| 100-way | 单进程共享内存 100 promises PASS | **不足；需 two-process + Mongo unique/transaction** |
| long request | 手工 repository heartbeat PASS；service 无 heartbeat | **FAIL / P1-2** |
| restart | 重建 service/repository wrapper，共享内存 state | **不足；非进程/持久存储恢复** |
| timeout | pre-dispatch generic error bounded 2 次；`RESULT_UNKNOWN` terminal | 局部 PASS；真实 provider timeout/unknown commit 未测 |
| lifetime bounds | 一次性 assert + ledger interface | **FAIL / P1-5** |
| 0-provider | 纯函数/空循环返回 0 | 局部 PASS；真实入口统一 gate 未证 |
| 四类结果 | adapter 与 disclosure focused tests 覆盖 completed/partial/rescheduled/not-achieved | isolated PASS；原子 LifeActivity integration 未证 |
| 最多一问/skip | schema + deterministic test PASS | isolated PASS；真实模型输出/语义改写未盲评 |
| 情绪支持 | deterministic mode 与少量 regex anti-manipulation | 局部 PASS；人工安全盲评未执行 |
| 7 天连续性 | synthetic fixture 立即计算 | **不满足真实 7 天/真实 baseline** |
| authority isolation | command scope有检查；plan visibility 可越权 | **FAIL / P1-4** |
| recovery | 内存 recreate、单 item projector | **不满足 transaction/backlog/process recovery** |
| 生产数据风险 | 未接生产是正确边界；Ops 已记录快照 helper/index/Lance 缺口 | **继续 fail closed；不得 migration/apply/activation** |
| non-outbound UI | reducer 无 API/provider/channel/storage，build PASS | sandbox PASS；不是 G4 consent/allowlist |

## 4. 可计算调用上界（仅当前 isolated 代码）

当前提交的两个 executable 包本身没有 provider client，因此对它们直接执行 observed upper bound 为：

```text
provider_attempts(packages/ema/src/w0e/**) = 0
provider_attempts(packages/ema/src/s1-grounded-conversation/**) = 0
provider_attempts(WebUI S1 reducer) = 0
```

这是“没有 provider 实现”的结构性 0，不等于未来接入后的预算安全证明。按最终计划冻结的 S1 单 actor 配置，真实接入后仍必须证明：

```text
per proactive_narrative stable task key:
  lifetime text attempts <= 2
  lifetime embedding attempts <= 0
  cumulative input <= 32k
  cumulative output <= 4k
  cumulative retrieval <= 8k
  cumulative context items <= 48

actor/day background text <= 6
world/day text <= min(6*A, 20) = 6, A=1
actor/day embedding <= 12
world/day embedding <= min(12*A, 40) = 12, A=1
boot/midnight/reconciliation/no-candidate provider attempts = 0
```

这些上界必须由同一个持久、跨进程原子 lifetime/日/global/monetary gate 扣减；timeout、schema-invalid、rewrite、evaluator、跨日、sleep/wake、restart 和 takeover 不得重置。目前尚无该实现或实测，所以不能宣称 bounds gate PASS。

## 5. 实际验证记录

| 命令 | exit | 真实观察 |
|---|---:|---|
| `corepack pnpm --filter ema test --run src/w0e/tests/kernel.test.ts src/s1-grounded-conversation/service.spec.ts` | 0 | 2 files，33 tests PASS |
| `../../node_modules/.bin/vitest --run src/features/s1-grounded-conversation/model.spec.ts src/features/s1-grounded-conversation/accessibility.spec.ts`（cwd `packages/ema-webui`） | 0 | 2 files，20 tests PASS |
| `corepack pnpm openspec:validate -- --strict` | 0 | 8 changes，0 specs，validation PASS |
| `corepack pnpm --filter ema build` | 0 | TypeScript core build PASS |
| `corepack pnpm --filter ema-webui build` | 0 | Next production build PASS；`/s1-sandbox` route 生成；仅 baseline-browser-mapping stale 与 middleware convention deprecation warning |
| `corepack pnpm docs:governance` | 1 | S1 grounded contract missing registry，见 P2-1 |
| `git diff --check` | 0 | 无 whitespace error |
| root `corepack pnpm build:core` / `build:webui` | 1 / 1 | 子脚本找不到裸 `pnpm`；随后以上述直接 package 命令验证通过 |

OpenSpec focused 内容验证通过不代表任务完成；W0E task checklist 明确保留 production-blocked 项。

## 6. 分项门禁裁决与后续责任

| 门禁 | 本轮裁决 | 关闭条件类型 |
|---|---|---|
| isolated source/tests/build | **PASS（范围受限）** | 已完成 |
| G1 exit | **NO-GO** | 可修复实现 + process/replica-set/backlog/fault QA |
| G2 entry/exit | **NO-GO** | 先 G1 GO；外部批准 price sheet；真实模型执行与盲评 |
| G3 entry/exit | **NO-GO** | 先 G2 GO；ready/privacy/as-of 证据；至少 7 天真实 shadow |
| production migration/authority activation | **NO-GO** | Ops/DB/service owner 外部批准；atomic repo、dry-run/apply/idempotency、完整 restore/index drill |
| G4 entry/exit | **NO-GO** | 先 G3/QA GO + activation 单独批准 + 服务端 consent allowlist；至少 7 天 |
| S1 overall | **NO-GO** | P0/P1=0，全部计划验收和真实服务数据不变性完成 |

### 可由工程修复/补测

P1-1 至 P1-6、P2-1/P2-2；Mongo repository、heartbeat、retryAt、visibility authority、persistent budgets、四维状态机与 process-level fixtures。

### 必须时间观察或外部批准，不能由本轮代码替代

- G2 真实模型价格/cap approval、真实 provider/Embedding 故障与人工安全盲评；
- G3 至少 7 天 production dark/shadow；
- production additive migration、完整 snapshot/restore/index（涉及 Lance/workspace 时需一致性覆盖）与 authority epoch activation 的 Ops/DB/service owner 批准；
- G4 明确 consent 的 allowlist canary 及至少 7 天数据不变性/无严重错误观察；
- 相对真实 Chat+Memory baseline 的产品连续性增量与样本充分性判断。

## 7. 最终声明

本轮**不批准** S1，也不提前批准任何后续 gate。当前成果可继续保留为 isolated G1 fixture 和 non-outbound UI 原型；在上述 P0/P1 关闭并逐门禁取得独立 QA 前，不得接 production authority、不得启用真实 provider、不得把 query/checkbox sandbox 称为 allowlisted canary、不得进入 S2。
