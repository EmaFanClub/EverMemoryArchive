# S1 G1 最终独立 QA 复验报告

> **后续政策说明（2026-07-26）：** 本报告的 G1 GO，以及 G2、production authority 与 S1 overall NO-GO 均保持不变；其中要求未来等待固定 7/14 天的处方已由 `docs/project/EXPERIENCE_OBSERVATION_POLICY.md` 取代。其余安全、质量、数据、成本和证据门禁继续有效，且本说明不改变任何当时裁决。

- **复验时间：** 2026-07-25
- **复验人：** `ema_qa`
- **复验范围：** `packages/ema/src/w0e/**`、`scripts/s1-g1-verifier.ts`、W0E OpenSpec
- **变更约束：** 本轮仅更新本报告；未修改被审实现，未访问 `.ema_dev/runtime`，未调用 provider/channel，未启动或停止真实 EMA 服务。
- **G1 isolated 门禁最新裁决：** **GO**
- **G2 / production authority / S1 裁决：** **不批准，仍为 NO-GO / 未开始。** G1 GO 只批准退出物理隔离 fixture 门禁，不等于批准真实模型、生产迁移/authority activation，更不等于 S1 完成。

## 1. 最终结论

P1-6 双实例 projector false-gap 已修复并通过独立复验。修复后的投影路径把候选选择、expected cursor判断、精确下一项claim、Knowledge写入、checkpoint CAS及outbox settle放入同一Mongo transaction；若前序cursor仍存在（包括另一实例持有live claim），后继只defer，不再误判为永久gap。

本轮实际观察：

- focused双repo race：两个独立Mongo clients/repositories，连续backlog竞争20轮，全部0 false-gap、20/20 dispatched、20条唯一Knowledge、checkpoint=19；
- focused W0E tests：29/29 PASS；
- 有界verifier：48秒exit 0；100次跨进程自然键竞争仅1 winner；8组actor/backlog matrix全部完整；20轮双repo projection race每轮20/20 dispatched；provider attempts=0；
- core build、strict OpenSpec validation、diff check全部通过；
- race和verifier结束后均未发现本轮isolated worker/mongod或新增`mongo-mem-*`目录残留。

因此，在**仅限Ops-approved isolated G1 fixture**的边界内，原中期P1-1..P1-6均已关闭，当前无剩余G1 P0/P1，裁决 **G1 isolated GO**。

## 2. P1-6 修复复验

### 2.1 代码证据

- `packages/ema/src/w0e/mongo-persistent-repository.ts:198-217`：每次最多20项；candidate读取在transaction内完成。
- `mongo-persistent-repository.ts:218-247`：从持久checkpoint计算expected cursor；旧cursor作为duplicate幂等settle；未来cursor若其predecessor仍存在则defer，只有predecessor确实不存在才进入`cursor_gap` attention。
- `mongo-persistent-repository.ts:249-280`：只claim精确`cursor === expected`；Knowledge upsert、checkpoint CAS和带token outbox settle在同一transaction内完成。
- `mongo-persistent-repository.ts:283-291`：分别统计processed/attention/duplicate/deferred，单次处理仍有界。

### 2.2 独立双repo race观察

Focused race使用两个独立`MongoClient`及两个repository wrapper，对20个不同projector各插入连续cursor 0..19，并并发执行两个`reconcile(20)`。实际结果：

```text
20 trials passed
false needs_attention = 0
per trial dispatched = 20
per trial Knowledge rows = 20
per trial final checkpoint = 19
exit = 0
```

该测试直接覆盖上一轮`bad=10/20`的触发形态。另有focused测试证明：live competing claim后的连续successor保持queued/deferred，而真实缺失predecessor的cursor仍稳定进入needs-attention，不是通过禁用gap detection规避缺陷。

### 2.3 Verifier中的并发回归

`scripts/s1-g1-verifier.ts:93-115`建立第二个独立Mongo client/repository，执行20轮双repo并发projection并逐轮断言：

- `needsAttention === 0`；
- dispatched=20；
- Knowledge=20；
- checkpoint=19。

本轮实际输出20轮全部`dispatched: 20`，未出现false gap。

**P1-6裁决：CLOSED for isolated G1。**

## 3. 中期报告 P1-1..P1-6 最终状态

| 原项 | 最终证据 | G1裁决 |
|---|---|---|
| **P1-1 two-process / actor-backlog** | verifier：100跨进程attempt→1 winner；`1/3/10/100 × 100/1000`八组全部processed=backlog且checkpoint末值正确 | **CLOSED** |
| **P1-2 long request heartbeat** | service lease/3自动heartbeat、AbortSignal及finally清理；90ms执行跨30ms lease后committed | **CLOSED** |
| **P1-3 retryAt** | 内存与Mongo claim均在due前不mint token/不增加attempt | **CLOSED** |
| **P1-4 actor-local visibility** | trusted commit拒绝跨actor visibility；persistent Knowledge仅写授权actor，未授权actor保持0；真实gap仍可检测 | **CLOSED** |
| **P1-5 persistent lifetime bounds** | transaction内累计task/actor-day/world-day/global-day/money及input/output/retrieval/context；timeout/schema-invalid计入attempt，超限与money>0 fail closed | **CLOSED** |
| **P1-6 four dimensions/recovery/projection race** | 持久四维CAS、过期claim恢复、100 backlog、真实gap、20轮双client race及verifier并发race均PASS；provider=0 | **CLOSED** |

## 4. G1 isolated 验收矩阵

| 项目 | 实际观察 | 判定 |
|---|---|---|
| focused P1-6 race | 1 test PASS，9 skipped；20轮双client/repo竞争无false-gap | PASS |
| focused W0E全组 | 2 files，29/29 PASS（kernel 19、persistent 10） | PASS |
| two-process admission | 100 attempts，1 receipt/winner | PASS |
| actors/backlog | 1/3/10/100 actors × 100/1000 backlog全部完整处理 | PASS |
| concurrent projection | verifier 20轮，每轮20/20 dispatched、Knowledge/checkpoint断言通过 | PASS |
| restart/recovery | 每批recreate repository；expired claim、unknown commit及natural-key recovery focused tests通过 | PASS |
| long request/retryAt/fencing | focused tests通过 | PASS |
| privacy/gap | actor-local Knowledge、live predecessor defer、真实gap attention均通过 | PASS |
| lifetime ledger | attempts/tokens/retrieval/context/money持久事务账本通过 | PASS |
| provider/channel upper bound | verifier providerAttempts=0；代码无provider/channel client | PASS |
| core build | TypeScript exit 0 | PASS |
| strict OpenSpec | 8 changes、0 specs，exit 0 | PASS |
| cleanup containment | 无本轮live worker/mongod，无新增mongo temp目录 | PASS |
| G1 scoped P0/P1 | 0 | **PASS** |

## 5. 实际命令和退出状态

| 命令 | exit | 真实观察 |
|---|---:|---|
| `timeout --signal=TERM --kill-after=10s 150s corepack pnpm --filter ema test --run src/w0e/tests/persistent.test.ts -t 'serializes two independent repositories'` | 0 | 6秒；1 PASS、9 skipped；20轮双repo连续backlog race通过 |
| `corepack pnpm --filter ema test --run src/w0e/tests/kernel.test.ts src/w0e/tests/persistent.test.ts` | 0 | 2 files，29/29 PASS |
| `timeout --signal=TERM --kill-after=10s 180s env S1_G1_VERIFIER_TIMEOUT_MS=150000 corepack pnpm exec tsx scripts/s1-g1-verifier.ts` | 0 | 48秒；100跨进程attempt/1 winner；8组matrix通过；20轮projection race通过；provider=0 |
| `corepack pnpm --filter ema build` | 0 | TypeScript core build PASS |
| `corepack pnpm openspec:validate -- --strict` | 0 | strict validation PASS |
| `git diff --check` | 0 | 无whitespace error |

## 6. 调用上界与清理

### 6.1 Isolated G1 provider上界

```text
provider attempts per boot/midnight/reconciliation/no-candidate = 0
provider attempts across verifier 8 backlog matrices = 0
provider attempts across verifier 20 dual-repo races = 0
channel attempts = 0
```

这是没有provider/channel实现的G1结构性0。它不证明G2真实模型的timeout、schema-invalid、Embedding failure、cost或SLO；G2仍需统一持久gate和真实故障执行。

### 6.2 清理观察

- focused race前后：无新增`mongo-mem-*`目录，无live test mongod。
- verifier前后：无新增`mongo-mem-*`目录；无live verifier worker或命令行含`mongo-mem-`的mongod。
- 本轮开始前已有10个历史`mongo-mem-*`目录；未删除、修改这些非本轮资产。
- 未创建workspace临时脚本；workspace仅更新本报告。

## 7. 剩余P0/P1/P2与门禁边界

### G1 isolated

- **P0：0**
- **P1：0**
- **P2：** focused admission测试名称仍称“cross-client”，其100 promises本身使用同一repo；但真实跨进程admission已由verifier证明，不阻断G1。建议后续改名以避免证据描述歧义。

### 仍然存在但不属于G1 isolated退出范围的production/S1阻断

1. OpenSpec tasks 0.4、1–6、7.4仍未完成：production repository、真实LifeActivity transaction、migration/restore/index、Ops approval及authority epoch activation未获批准。
2. G2真实模型sandbox尚未执行；versioned money sheet、真实timeout/schema-invalid/Embedding failure、cost/SLO及人工安全盲评仍是前置。
3. G3 production dark/shadow未开始，必须至少7天且样本不足延长。
4. G4明确consent allowlist canary未开始，须先取得G3/QA GO及migration/authority单独批准，并至少观察7天。
5. 未执行真实服务或正式数据更新前后身份、配置、会话、记忆、世界状态不变性验证，因此不批准production rollout或S1完成。

## 8. 最终Gate裁决

| Gate | 裁决 | 说明 |
|---|---|---|
| **G1 isolated exit** | **GO** | focused、双repo race、process verifier、build、OpenSpec及清理全部通过；G1 scoped P0/P1=0 |
| **G2 entry/exit** | **不批准 / NO-GO** | G1 GO不自动授权真实模型；仍需G2独立进入条件、真实执行及QA |
| **production authority activation** | **NO-GO** | Ops/DB/service owner批准、production atomic repository、migration/restore/index drill均未完成 |
| **G3/G4** | **未开始 / NO-GO** | 必须顺序执行，各自满足真实观察门槛 |
| **S1 overall** | **NO-GO** | G1 GO只关闭isolated工程门禁，不是S1完成 |

## 9. 最终声明

**批准S1的G1 isolated门禁退出：GO。** 本批准严格限定于物理隔离、无provider/channel、非production authority的工程fixture。**不批准G2，不批准production migration/authority activation，不批准G3/G4，也不批准S1完成。** 后续必须继续按既定计划逐门禁申请和独立验收。
