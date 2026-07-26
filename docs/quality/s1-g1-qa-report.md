# S1 Isolated Zero-Paid Engineering 最终独立 QA 报告

- **复验时间：** 2026-07-26
- **复验人：** `ema_qa`
- **工件边界：** W0E isolated mutation kernel、Grounded Mutual Conversation runtime、authenticated/session-only synthetic S1 WebUI，以及与 frozen G2 Safety/Lite middleware 的隔离
- **最终裁决：** **GO — 仅批准 S1 isolated、zero-paid、synthetic engineering evidence**
- **明确不批准：** production authority/data write、migration/apply/epoch switch、paid Full G2 或 Safety/Lite、真实用户展示、provider/Embedding/tool/channel attempt、diary/share fanout、outbound、deployment
- **缺陷计数：** **P0=0，P1=0，P2=1（open；不阻断本隔离门禁）**

## 1. 独立结论

本轮直接审阅根 `AGENTS.md`、`EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.1 的 S1/G1 与 authority/agency 规则、`docs/project/S1_EXECUTION_PLAN.md`、`docs/project/RB2_EXECUTION_PLAN.md`、RB2 authority contracts、S1 W0E/conversation contracts、WebUI design/rollout 以及实际 worktree diff；未采信团队测试摘要。

当前工件满足**隔离工程**门禁：

- W0E 的 deterministic reject/replay、payload hash、CAS、attempt fencing、`result_unknown`、event/outbox/fact token、transaction fail-closed、四维 operation state、finite retry/lifetime 与 actor-local Knowledge 均有可执行覆盖；100-way 和 actor/backlog matrix 复验通过。
- Grounded conversation 只接受 `act + naturalLanguage` 的 strict proposal；ID、outcome、provenance、fact token、permission 和所有 side-effect counters 由 trusted `AllowedConversationActSet` 重建。任意/截断/多字段 model bytes、越界 act、过期 context、操纵/事实冲突/多问题都确定性生成 schema-valid zero-authority fallback。
- primary act 在冻结 allowed set 内保留 Actor Policy 选择；deterministic layer 对 reject/skip/topic-change/end 不生成替代行为。四类 outcome、每轮最多一个问题、skip 后不换词追问、纠正/换题/结束、开放环过期与 provenance 回指均有测试。
- WebUI 仅为 React session reducer：默认 candidate 隐藏，经 owner-ready + authenticated middleware 后，只有 query/session toggle 才显示；reload 不持久化。源码无 `fetch`、WebSocket、storage、provider/channel/tool 或 authority write。IME、语义 label、pressed/live/status 均通过静态可执行检查。
- historical G2 Safety/Lite backend 仍在 middleware 最前置 404 tombstone；实服务隔离观察返回 `RB2_SAFETY_LITE_DISABLED` 且 `cache-control: no-store`，不先查询 owner/auth。
- 本轮独立完整 core suite 在与 build/docs 并行时仍为 **119 files / 1035 tests PASS**。仓库现有 Mongo memory tests 使用动态端口，代码中未找到 `34433`；因此 leader 所述单次 fixed-port occupied 失败属于并发 test-fixture 环境碰撞，未复现为产品回归。

该 GO 不能被解释为 S1 production completion 或 G2/G3/G4 release credit。尤其 session query/toggle 不是 production consent/actor/category authority；真实 G4 canary 仍须服务端持久 consent/allowlist、单独 migration/authority approval 和新 QA。

## 2. 发现（按严重度）

### P0 — 0

未发现能在本授权边界内导致 authority 越权、provider/outbound、production data mutation 或不可恢复数据损坏的已证实问题。

### P1 — 0

未发现阻断 isolated zero-paid engineering GO 的可靠性或安全缺陷。

### P2-1 — CLOSED：WebUI design contract version 已对齐 v2

- **复验证据：** `docs/design/s1-grounded-conversation-sandbox.md:5` 已由 `s1.grounded-mutual-conversation.v1` 精确更新为 `s1.grounded-mutual-conversation.v2`，与 runtime schema 和页面 footer 一致；该文件实际 diff 无其他改动。
- **裁决：** **CLOSED（2026-07-26）**。不再计入 open P2。

### P2-2 — 当前 session “allowlist” 不是 production allowlist authority

- **证据：** `packages/ema-webui/src/app/s1-sandbox/page.tsx:15-17` 仅检查 `?allowlisted=1`；`S1GroundedConversation.tsx:94-114` 允许已认证 owner 在本页 toggle。middleware 确实先执行 owner-ready/auth（`packages/ema-webui/src/middleware.ts:50-77`），但没有 actor/category/consent revision 的服务端 allowlist record。
- **触发路径：** 把本 synthetic UI 误称为真实 G4 canary 或真实用户 consent evidence。
- **影响：** 对 session-only synthetic engineering fixture 可接受；对 production/真实用户展示不充分。
- **建议：** 保持当前 UI 的“engineering evidence / no acceptance credit”声明；未来 G4 必须另实现并 QA 服务端 principal+actor+category+consent-revision scoped allowlist，默认 false、可撤销，不能复用 query 参数作为 authority。
- **关闭阶段：** G4 entry 前；当前 production/真实用户展示继续 NO-GO。

## 3. Authority Safety 与 Agency 验收

| Oracle | 独立证据 | 判定 |
|---|---|---|
| same key/same hash replay | 100-way two-instance in-memory race只执行1次并重放同 canonical result；persistent verifier 100 process attempts仅1 winner | PASS |
| same key/different hash | receipt前冲突，event/outbox/aggregate不变 | PASS |
| CAS/fencing/long request | stale revision拒绝；lease/heartbeat/takeover old token fenced；长请求自动 heartbeat | PASS |
| deterministic rejection replay | `rejected` 持久 canonical result；REVISION/visibility/empty-event reject后同 key replay不再执行 | PASS |
| `result_unknown` | terminal canonical unknown result；replay不执行 domain work；unknown-commit fixture按 natural keys reread | PASS |
| transaction fail-closed | unsupported/stale/non-majority probe在 receipt/model/tool 前拒绝；commit fixture使用 Mongo transaction | PASS（isolated fixture） |
| event/outbox/fact token | commit要求至少1 event；aggregate/event/outbox/receipt/fact cursor/token 在内存 atomic commit验证；projection natural key/CAS/gap处理通过 | PASS（isolated fixture） |
| actor-local Knowledge | visibility actor mismatch拒绝；persistent projector仅写 `actorIds`，gap不越过 | PASS |
| arbitrary model bytes authority=0 | strict proposal拒绝额外 authority/ID/outcome 字段；DTO trusted fields与四个 side-effect counters由代码构造 | PASS |
| Actor Policy agency | allowed set包含 share/listen/support/refuse/silence；越界拒绝为 silence fallback，不重选另一 primary act；skip/topic-change/end无替代追问 | PASS |
| four outcomes | completed/partial/rescheduled/not_achieved 的 event/type/表达与 contradiction gate覆盖 | PASS |
| one-question / manipulation | 中英文操纵、streak/急迫回复、outcome矛盾、`?`/`？`超限均 fallback；question max为0/1 | PASS |
| open-loop actions/expiry | reply/answer/skip/correct/topic-change/end/expire与 terminal/revision/provenance约束通过 | PASS |
| diary/share fanout | no-candidate等路径 provider=0；UI源码无 diary/storage write；仅选一个 fixture candidate | PASS（结构性0） |

## 4. Cost / Reliability 可计算上界

当前授权工件没有 provider/channel client，因此本阶段真实执行上界是结构性零：

```text
provider_attempts(boot) = 0
provider_attempts(midnight) = 0
provider_attempts(restart/reconciliation) = 0
provider_attempts(no_candidate) = 0
provider_attempts(WebUI session reducer) = 0
embedding/tool/channel/outbound attempts = 0
```

Persistent budget fixture仍验证未来入口的原子 fail-closed ledger：task lifetime 2、actor/day 6、world/day 20、global/day 20；money cap=0；input 4000、output 1000、retrieval 2000、context items 20。timeout/schema-invalid 均先计 attempt；第三次与任意正 money 均拒绝。该证明**不授权非零 paid cap**。

Backlog/restart观测：

- `1/3/10/100 actors × 100/1000 backlog`：8组 processed 均等于 backlog；
- 20轮双repo projector race：每轮20/20 dispatched，无 false gap；
- 单次 reconcile 上限20；boot/reconciliation provider audit delta=0；
- expired claim可由重建 repository 恢复，live competing predecessor只defer，真实gap进入 durable `needs_attention`。

## 5. WebUI、认证与 G2-Lite 隔离

- 未初始化请求 `/s1-sandbox?allowlisted=1` 实服务观察为 `307 /setup`，证明 query 不能绕过 owner-ready。
- middleware tests证明 owner ready 后未认证为 `307 /login`；认证成功才 `NextResponse.next()`。
- candidate默认隐藏；checkbox可键盘访问，outcome buttons有 `aria-pressed`，动态消息有 `aria-live=polite`，状态使用 `role=status`，reply button有明确 label。
- textarea Enter 仅在 `!isComposing && keyCode !== 229` 时发送，Shift+Enter保留换行。
- `/api/v1beta1/actors/a/g2-lite` 实服务观察：HTTP 404、`RB2_SAFETY_LITE_DISABLED`、`no-store`；route自身也保持静态 tombstone，未连接 EMA/provider/store/channel。

## 6. 实际命令、退出状态和观察

| 命令 | Exit | 实际观察 |
|---|---:|---|
| `corepack pnpm --filter ema exec vitest run src/w0e/tests/kernel.test.ts src/w0e/tests/persistent.test.ts src/s1-grounded-conversation/conversation-policy.spec.ts src/s1-grounded-conversation/service.spec.ts src/s1-grounded-conversation/rb2-acceptance.spec.ts` | 0 | 5 files，65/65 PASS；Mongo replset persistent tests通过 |
| `corepack pnpm --filter ema-webui exec vitest run src/features/s1-grounded-conversation/model.spec.ts src/app/s1-sandbox/page.spec.ts src/middleware.spec.ts` | 0 | 3 files，34/34 PASS |
| `corepack pnpm --filter ema-webui exec vitest run` | 0 | 30 files，154/154 PASS，含 accessibility/IME 与 tombstone route |
| `corepack pnpm --filter ema test -- --run` | 0 | 119 files，1035/1035 PASS；与 build/docs 并行仍无 Mongo port collision |
| `timeout ... env S1_G1_VERIFIER_TIMEOUT_MS=150000 corepack pnpm exec tsx scripts/s1-g1-verifier.ts` | 0 | process attempts=100、winner=1；8组actor/backlog matrix PASS；20轮projection race PASS；provider=0 |
| `corepack pnpm build` | 0 | core TypeScript与 Next production build PASS；`/s1-sandbox` dynamic route和g2-lite API route均生成 |
| `corepack pnpm docs:governance` | 0 | 59 registered documents PASS |
| `corepack pnpm docs:build` | 0 | TypeDoc 0 errors/31既有warnings；VitePress build complete |
| `git diff --check` | 0 | 无 whitespace error |
| isolated free-port `next start` + `curl`（port 33901） | 0（观察后仅停止本代理启动服务） | sandbox未初始化→307 `/setup`；g2-lite→404 tombstone；初始化API因隔离production启动未提供Mongo而500，未进行写入 |

测试使用 Mongo memory/replset fixture和 scratch runtime；未启动 provider/channel，未执行 migration/apply 或 deployment。没有读取、清理或写入 production authority 数据。

## 7. Gate 裁决

| Gate | 裁决 |
|---|---|
| S1 isolated zero-paid engineering / G1 evidence | **GO** |
| authenticated synthetic session-only UI engineering display | **GO（仅工程 fixture）** |
| paid Full G2 / paid Safety-Lite | **NO-GO；cap仍为0** |
| G2-Lite backend | **NO-GO；保持 tombstoned** |
| production data/authority/migration/epoch switch | **NO-GO** |
| real-user display / G3 / G4 production canary | **NO-GO** |
| provider/Embedding/tool/channel/outbound/deployment | **NO-GO** |

**最终声明：** P0=0、P1=0，因此批准当前 S1 isolated zero-paid engineering 工件。剩余 open P2 仅为未来 G4 production allowlist/consent authority 边界，不得被用于扩大当前授权。任何 production authority、非零付费、真实用户展示或 outbound 都必须重新取得明确批准并独立 QA。
