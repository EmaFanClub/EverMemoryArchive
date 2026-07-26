# EMA 项目状态

- **更新时间：** 2026-07-26
- **项目主管：** `ema_leader`
- **唯一权威计划：** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.1（仓库根目录；2026-07-26 生效）
- **当前阶段：** S3 isolated zero-paid synthetic engineering 已完成；S4 尚未启动，Full G2 继续 NO-GO
- **当前裁决：** S3 独立 QA review #6 在 isolated zero-paid synthetic engineering 范围 **GO**（P0=0、P1=0、P2=0）；17/17 acceptance 与 verifier-owned 100-process durable race 全通过。S1/S2 既有 isolated GO 不变；Full G2、Safety/Lite paid execution、真实用户展示、production authority/migration、provider/channel/outbound 继续 NO-GO。详见 [`s3-final-qa-report.md`](../quality/s3-final-qa-report.md)。

> 当前执行台账：[`S3_EXECUTION_PLAN.md`](./S3_EXECUTION_PLAN.md)

> 历史 S0 台账：[`S0_EXECUTION_PLAN.md`](./S0_EXECUTION_PLAN.md)

> 本页是执行摘要，不覆盖最终计划中的范围、门禁和完成定义。

## 当前允许

- S4 的文档、契约与 isolated zero-paid synthetic 预研；任何实施须先建立独立阶段台账与授权；

- RB2 台账内的 ADR、OpenSpec、schema、fixture 和无 provider 契约测试；
- ADR、OpenSpec、schema 和测试设计；
- 首页/聊天/轻世界/主动设置的只读原型；
- 物理隔离 stub sandbox；
- Product-P0 契约关闭工作；
- 指标、样本覆盖、证据窗口和 rollback 预注册；证据窗口不设置固定真实体验天数。

## 当前禁止

- 新 paid G2 attempts 与任何 G2/Safety-Lite 真实用户展示；
- S1+ 新 authority write；
- 正式数据库迁移；
- 跨会话站内主动展示和 QQ/微信主动外发；
- 长时间自治 focus/wake；
- 自动关系维护；
- W4B 真实购买和 W8 多角色产品能力。


## S3 完成证据

- W7A additive LifeActivity、Goal-core、Proposal-lite、partial/continue/reschedule 与 shared episode natural key 已完成 isolated durable implementation。
- L2 Actor Policy 提供 5 个低风险 affordance 加 rest/no_action；Kernel substitution=0，accepted action causal trace 完整。
- Authenticated、experimental default-deny `/s3-journey` 展示跨日 Chat/Scene/Life Moment 同一经历且只计一次。
- Acceptance 17/17、verifier-owned 100 OS-process race effect=1、provider=0；独立 QA review #6 GO，P0/P1/P2=0。
- Ops 后核验 actor 仍为 `id=1 name=atori`，固定 Mongo writer/path 与保护数据计数不变；未部署/重启 production。
- `/tmp` 有 33 个无 holder 的保留 evidence artifacts；无运行中 S3 writer/process。production 继续 NO-GO。

## S2 完成证据

- W1/W2 canonical world、actor-local Knowledge、Presence、authority epoch、invalidation-only SSE 与四表面 DTO 已完成 isolated implementation。
- Affordance Engine v1 支持 move/observe/rest/no_action；Actor Policy shadow 只记录合法 proposal，provider 与 authority effect 为 0。
- S2 acceptance 12/12、四卡 PASS；独立 QA 全量 core 1055/1055、WebUI 178/178、最终 review #4 GO，P0=0/P1=0/P2=0。
- 私密 Space、跨 actor、过期/回溯/expiry equality、旧 epoch、W8 和 semantic evidence tamper 均 fail closed。
- Ops 最终核验 active actor 仍为 `id=1 name=atori`，固定 Mongo writer/path 与保护计数零变化；未部署或重启正式服务。
- Production authority/migration、paid/provider、真实用户展示、channel/outbound 和 deployment 继续 NO-GO。

## S1 完成证据

- W0E deterministic admission、replay/conflict、CAS/fencing、`result_unknown`、event/outbox/fact token 与 transaction fail-closed 已通过 isolated executable tests。
- Grounded Conversation v2 由 trusted `AllowedConversationActSet` 与代码构造 DTO；任意模型 bytes 无 authority；四类 outcome、最多一个问题、开放环动作/过期和固定 quiet fallback 已覆盖。
- authenticated synthetic `/s1-sandbox` 保持 session-only、candidate default-deny、zero provider/storage/outbound；G2-Lite backend 继续 tombstoned。
- 独立 QA：core 1035/1035、WebUI 154/154、G1 race/backlog provider=0、workspace build 与 docs gates PASS；最终 GO，P0=0/P1=0/open P2=1。
- Ops 更新后只读核验 active actor 仍为 `id=1 name=atori`，唯一 Mongo writer/path/WiredTiger 不变，受保护数据无下降；未部署或重启正式服务。
- open P2：synthetic query/session toggle 不构成未来 G4 production allowlist/consent authority，G4 前另行实现与验收。

## S0 完成证据

| 工作包                           | 状态   | 权威证据                                                                       |
| -------------------------------- | ------ | ------------------------------------------------------------------------------ |
| 分类 consent、注意力预算、退出权 | PASS   | `docs/contracts/s0/channel-consent-contract.md` + default-deny prototype tests |
| task lifetime 多维上界           | PASS   | `docs/operations/s0-capacity-and-baseline.md` + isolated verifier              |
| 健康情绪价值与反操纵             | PASS   | `docs/quality/s0-emotional-value-rubric.md` + 11 fixtures                      |
| UserOpenLoop 与 provenance       | PASS   | `docs/contracts/s0/runtime-experience-contract.md`                             |
| W0A read protocol                | PASS   | `docs/contracts/s0/w0a-read-contract.md` + 13 contract tests                   |
| 实验预注册                       | PASS   | `docs/quality/s0-experiment-registry.md`                                       |
| 最终独立 QA                      | **GO** | `docs/quality/s0-final-qa-report.md`（P0=0、P1=0、P2=1）                       |

## RB2 完成证据

- World–Actor Constitution、Decision/Action/Receipt/Observation/Reducer 与 ActivitySuccessPolicy 已冻结并通过 executable adversarial matrix。
- 模型出口 registry 已接入统一 Mongo 跨进程原子 natural-key lifetime attempts/tokens gate；AST source oracle 无未登记出口和旁路。
- Full G2 trusted-context DTO 与 arbitrary-bytes fallback 已重基线；Safety/Lite v2 frozen-disabled，默认 UI/API/Server composition 不可达。
- S2–S10 acceptance template reference verifier 105/105 PASS，明确 `acceptanceClaim=false`。
- 最终独立 QA：GO；RB2-01..12 全批准，P0/P1/P2=0。

## 最近裁决

- 2026-07-26：取消所有阶段以真实体验满 7/14/28 天、4 周或更久为通过条件的固定时间门禁；长期体验改为上线后非阻断观测。事实/权限、原子预算、consent/隐私、幂等/fencing、数据恢复、kill switch、bounded rollout 与独立 QA 等安全硬门禁全部保留。该政策不自动授权当前 Full G2、production authority、用户展示或外部主动。 独立 QA 已对 plan/policy 精确 hash 裁决 GO（P0/P1/P2=0）。

- 2026-07-26：产品开发计划升级为 v2.1。模型拥有受约束的选择作者身份，不拥有事实、权限或提交权；确定性系统守边界但不得替角色选择。后续优先建设高 affordance 密度、可组合且因果闭合的世界纵向切片，并同步建设人格/Knowledge/Memory/Goal/Growth 和 Actor Policy。
- 2026-07-26：v1 S0 已完成证据继续有效；v1 对未来阶段的授权解释被 v2.0 取代。S1/G2 进入契约与验收重基线，Full G2 与 Safety/Lite 均不自动取得发布许可。

- 2026-07-25：S0/W0A/G0 经独立 QA 最终批准，Product-P0 remaining=0；批准边界仅为契约、只读原型与 isolated stub。

- 2026-07-25：`EMA_PRODUCT_DEVELOPMENT_PLAN.md` 经独立 QA 最终批准，计划审查 P0/P1/P2 均为 0；批准仅针对计划，不授权 S1 实施。
- 2026-07-25：工作区文档治理落地；根目录计划、活动契约、living guide、completed evidence 和 superseded history 分层。

## 下一次强制复核

- S1 已有台账可在本次有界授权内推进 isolated zero-paid engineering；扩权必须重新审批；
- S1 任何 authority write 前先完成 W0E OpenSpec、迁移/容量/rollout/rollback 工件；
- 生产持久跨进程 ledger、真实 consent authority、正式 W0A route 与 SSE 均须按 S1 门禁重新验收；
- 既有 WebUI sticker test typecheck 5 个错误作为 P2 技术债单独处理。
