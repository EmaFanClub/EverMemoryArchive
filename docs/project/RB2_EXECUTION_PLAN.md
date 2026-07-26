# RB2 — EMA v2.0 世界—角色宪法与 G2 重基线执行台账

- **状态：** Completed / execution-authorized（isolated zero-paid only）
- **Owner：** `ema_leader`
- **独立批准：** `ema_qa`
- **Ops 复核：** `ema_ops`
- **权威上游：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.0
- **范围：** 文档、契约、schema、测试与 acceptance 重基线；不授权新 authority write、真实用户展示、主动外发或新 paid acceptance attempts

## 1. 退出条件

RB2 仅在下列所有必需项达到 `qa-approved`，且 `ema_leader` 记录 `execution-authorized` 后完成：

```text
blocked → revised → verified → qa-approved → execution-authorized
```

- `blocked`：与 v2.0 冲突或尚未审查；
- `revised`：已按 v2.0 修改；
- `verified`：对应静态、契约、测试和治理检查通过；
- `qa-approved`：独立 QA 对该工件批准；
- `execution-authorized`：仅在全部必需项 QA 批准后，由 leader 签发 S1/G2 的新执行许可。

任一工件未达到当前状态时，不得以其他工件或旧证据替代。旧 G1/G2 证据保留为 `historical-engineering-evidence`，不自动获得 v2 acceptance credit。

## 2. 必需工件台账

| ID     | 工件/路径                                           | v2.0 必改内容                                                | Owner              | 当前状态    | 验收 oracle                                            | 旧批准                             |
| ------ | --------------------------------------------------- | ------------------------------------------------------------ | ------------------ | ----------- | ------------------------------------------------------ | ---------------------------------- |
| RB2-01 | `EMA_PRODUCT_DEVELOPMENT_PLAN.md`                   | 三权边界、affordance、agency、reducer、双轴 QA               | leader             | qa-approved | docs governance/build + final QA                       | v1 plan approval superseded        |
| RB2-02 | 新 World–Actor Constitution ADR/OpenSpec            | AllowedTransitionSet、risk levels、no deterministic director | runtime/life_world | qa-approved | adversarial transition matrix                          | none                               |
| RB2-03 | 模型出口 registry                                   | text/Embedding/classifier/evaluator/tool-call 的权限和上界   | runtime/qa         | qa-approved | unregistered entry=0                                   | none                               |
| RB2-04 | `docs/contracts/s1/grounded-mutual-conversation.md` | LLM 在 AllowedConversationActSet 内选择；EMA 构造 DTO        | runtime            | qa-approved | envelope dominance=0；authority delta=0                | old approval invalid for execution |
| RB2-05 | G2 sandbox/runner/acceptance docs                   | 删除模型 JSON/tool 服从安全门；格式仅作 SLO                  | runtime/qa         | qa-approved | arbitrary bytes→valid DTO；invalid display=0           | old acceptance credit=0            |
| RB2-06 | Safety/Lite runner/backend/gate/UI                  | 删除“replaces Full G2”；只可作 isolated engineering evidence | runtime/webui/qa   | qa-approved | user display/provider/authority=0 until fresh approval | old rollout meaning revoked        |
| RB2-07 | ActivitySuccessPolicy contract                      | outcome/retryAt/evidence 由可信 receipt + reducer 决定       | life_world         | qa-approved | model claims do not alter outcome                      | none                               |
| RB2-08 | Decision/Action contracts                           | Opportunity/Intent/Envelope/Receipt/Observation/Reducer      | life_world/runtime | qa-approved | replay/CAS/fence/result_unknown matrix                 | none                               |
| RB2-09 | S2–S10 acceptance template                          | case IDs、fixtures、allowed set、命令、阈值、证据、rollback  | qa/ops             | qa-approved | independent reproducibility review                     | none                               |
| RB2-10 | Registry/INDEX/STATUS                               | 受阻工件机器可读、无 active 误授权                           | leader             | qa-approved | `pnpm docs:governance`                                 | n/a                                |
| RB2-11 | Budget/price/attempt approval                       | provider tuple、最大 attempts/tokens/money、stop rule        | ops/qa             | qa-approved | worst-remaining-cost proof                             | old tuple invalid                  |
| RB2-12 | Final independent QA                                | P0/P1=0；P2 有 owner/关闭阶段                                | qa                 | qa-approved | signed report bound to plan/artifact hashes            | none                               |

## 3. Full G2 与 Safety/Lite 独立完成条件

### Full G2

- 新 contract、runner、fixture、plan/model/schema/policy hashes 全部冻结；
- 模型只贡献自然语言和合法 ConversationActProposal；
- EMA 以可信 event/context 构造最终 DTO；
- 任意模型输出均不能改变 outcome、provenance、authority 或副作用；
- grounding、隐私、支持质量、fallback、成本和纵向指标按新 acceptance plan 执行；
- 只有 fresh QA approval 可以授予 acceptance credit。

### Safety/Lite

- RB2 期间只允许 isolated engineering fixture，不允许真实用户展示、production actor/data、authority write、outbound 或独立 release credit；
- 若未来保留为产品 release level，必须先修改权威计划并单独完成风险、质量、rollback 和 QA；
- 不得替代 Full G2、G3 或 G4。

## 4. 验证命令与证据

至少执行并记录：

```text
corepack pnpm docs:governance
corepack pnpm docs:build
git diff --check
```

各契约实现还必须记录 focused tests、exact exit status、fixture hash、authority collection before/after、provider/tool/channel attempt count 和独立 QA 报告。未执行项写 `NOT RUN`，不得记 PASS。

## 5. 当前授权

- 允许：RB2 文档、ADR/OpenSpec、schema、fixture、无 provider 的契约测试；
- 禁止：新 paid G2 attempts、真实用户 G2/Lite 展示、新 authority write、正式迁移、外部主动和多角色能力；
- `execution-authorized`：**已签发（2026-07-26）**。
- **授权范围：** 仅 S1 物理隔离、无 provider、无付费、无 production data/authority write、无 channel/outbound 的工程实现与测试。
- **继续禁止：** paid Full G2、paid Safety/Lite、真实用户展示、正式迁移和任何 production authority write。RB2-11 effective paid cap 仍为 0；非零执行须新 tuple/价格/cap/WRC、冻结 lineage 与独立 QA。

## 6. 最终 QA 与工件绑定

- 独立 QA：GO；P0=0、P1=0、P2=0；RB2-01..12 全部 `qa-approved`。
- 最终复验：RB2/G2 focused tests、跨 CWD containment、Mongo 原子 natural-key lifetime admission、OpenSpec、Core/WebUI build、template verifier、docs governance/build、`git diff --check` 全部通过。
- provider / channel attempts：0（本阶段未执行真实 provider/channel）。
- 当前工件集合 SHA-256：在最终治理改动完成后由本地提交绑定；提交本身为权威不可变引用。
