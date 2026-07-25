# Agentopia 论文对 EMA 交互世界路线的启发

- **论文：** *Agentopia: Long-Term Life Simulation and Learning in Agent Societies*，arXiv:2606.07513v1（2026-06-05）
- **评审日期：** 2026-07-25
- **参与：** EMA runtime、life/world、WebUI、channels、项目主管；结合路线图和阶段 A 可靠性约束交叉评审
- **边界：** 只读研究分析；未修改业务代码、服务或持久数据

## 1. 论文做了什么

Agentopia 在三个虚构世界中分别运行 100 个角色、10 个模拟年。每周采用四阶段循环：

```text
Plan → Contact & Scheduling → Activity → Review
```

角色维护 persona、动态状态和自主 memory files；一个 stateless Environment Model 负责活动结果、状态变化、多人互动编排、事件生成、角色响应过滤等。论文还定义 social / subjective / economy 三维 life reward，以 rejection-sampling 风格选择长期轨迹训练模型。

论文报告：

- 单个 100-agent、10-year 世界平均约 13.7B tokens、567K LLM calls、186.2 小时；
- 输入 token 远高于输出 token，且随着记忆增长，每周运行时间约从 80 分钟升至 140 分钟；
- 训练后 CoSER 平均分由 42.51 提升到 49.16（论文概括为 +15.6%）；
- 同时发生明显目标偏置：material fulfillment -14.8%、solo activities -19.8%、skill advances -29.6%。

作者在 Limitations 中明确承认：turn-based 仿真不同于实时生活；幻觉未消除；Environment Model 和数值系统难以贴合现实；life reward 不保证与人类福祉对齐；反馈全部来自 AI；计算成本高，模型家族和规模外推有限。

## 2. 对 EMA 最重要的启发

### 2.1 应建立长期经验闭环，但不是全局周状态机

EMA 可以吸收：

```text
Need / Goal
  → 有界 Plan proposal
  → Contact / invitation negotiation
  → committed Activity
  → committed result events
  → Review
  → Knowledge / Memory / Goal projection
```

但 Plan、Contact、Review 应是 actor-local、事件驱动、可跳过和有预算的认知阶段，不是所有角色同步推进的 world barrier。无显著新事件时 Review 应为零模型调用；漏过多个周期不能在启动时逐周期补模型调用。

需要新增 Temporal/Cadence 契约，区分：

- `eventTime`
- `committedAt`
- `scheduledFor`
- `observedAt`
- `reviewedThroughWatermark`

cadence 采用稳定自然键 `(actorId, cadenceType, localPeriodKey)`，missed cadence 只做有界合并补偿。

### 2.2 Contact 是 Activity 之前的独立协商层

论文的四类显式动作值得吸收：

- contact
- propose joint activity
- respond invitation
- cancel invitation

EMA 不应从聊天语气猜测“对方已经答应”。应增加 `Proposal / Invitation / ParticipantResponse / ScheduleHold` 契约：

```text
proposal: draft → proposed → negotiating
          → confirmed | rejected | expired | cancelled | needs_attention

participant: invited → accepted | declined
             accepted → ready → active
             active → completed | left | failed
```

只有 barrier 满足后，才以稳定自然键物化一个统一 Activity。修改时间、地点、参与者或敏感内容后提升 proposal revision，并要求受影响参与者重新确认。

这可以先在 W8 前做纯领域和 sandbox 协调实验，但多人 Activity execution 仍保持 feature-disabled。

### 2.3 “环境模型”只能是 Advisor，不能是世界权威

Agentopia 让模型决定活动可行性、结果、状态数值和发言顺序，适合研究原型但不适合 EMA 的持久世界。

EMA 应明确：

- **World Kernel：** 权威处理 Presence、Placement、权限、邀请 barrier、资源、余额、活动状态、needs/skills effect、幂等、fencing 和 event/outbox；
- **Environment Advisor：** 只生成地点描述、活动候选、结构化 outcome candidate 或 committed fact 的叙事。

模型 judge 可用于离线质量评测或有预算的一次叙事修复，但不能替代 authorization、schema、CAS、事务、fencing 或事实校验。

### 2.4 Prompt 应按调用阶段分层

借鉴论文的 roleplay prompt、stage prompt、invocation history，但采用更严格的 EMA 事实边界：

1. **稳定角色层：** 已批准蓝图、人格与表达边界；
2. **任务层：** 本次调用类型、授权 facts、fact snapshot token、allowed actions 和输出 schema；
3. **Invocation 层：** 仅本次工具循环，结束后丢弃原始 tool trace。

W0E 应新增 Context Manifest：每种调用冻结字段来源、visibility、watermark、最大 token、最大 retrieval 数和强制召回 target/participants。除 provider attempts 外，还要限制 input/output tokens、retrieved memory tokens 和 context item count。

### 2.5 Role-playing principles 值得转成可测试 rubric

论文 Table 7 的 scope of control、no hallucination、cognitive boundaries、state consistency、emotional continuity、selective disclosure、independent self 等原则值得采用，但应分三层：

- **确定性安全门禁：** 事实、权限、认知边界、状态一致性；
- **有预算模型评测：** 角色一致性、动机与情绪连续性；
- **离线风格指标：** 口语、直接、非复读、非 AI 客服化。

EMA 还应增加：

- 只能把 watermark 内 committed facts 说成已发生；
- `result_unknown` 不得说成功或失败；
- belief/inference 必须表达不确定性；
- 不得替其他 actor 接受邀请、授予权限或披露私密事实。

### 2.6 Memory 自主管理应变成 proposal，不是自由覆盖

论文的 read-before-write、按人物/主题组织、近期摘要与按需全文读取值得借鉴。但 EMA 应采用：

- append-only `KnowledgeAssertion/Observation` ledger；
- 当前 `ActorKnowledgeProjection`；
- memory mutation proposal 带 source event IDs、visibility、epistemic status 和 expected revision；
- CAS 冲突不能静默覆盖；
- “忘记”默认从 retrieval projection 隐藏，不删除客观 provenance。

关系必须拆分为客观互动事件、actor 主观关系认知、叙事摘要。主观关系允许不对称，但不能作为 consent、ACL、身份绑定或“对方也喜欢我”的证据。

### 2.7 长期成长应由证据缓慢累积

论文说明长期体验可以产生更连贯的目标、兴趣、关系和成长，但 EMA 不应把它做成 XP、好感条或人生总分。

建议增加 `Goal / Growth / Review Projection`：

- Goal 只是意图聚合，可生成 ActivityProposal；
- goal progress/achieved 必须引用 committed event；
- skills 使用 evidence ledger 和确定性成长 envelope；
- persona 核心变化只生成低频 proposal，不能由一次 Review 自动改写；
- Review 是叙事/记忆投影，不能反写 Activity 终态。

用户侧可以展示“最近在继续”“暂时搁置”“最近一次已提交经历”“下一步可能会”，但不展示好感度、PageRank、社交满足条或年度人生分数。

### 2.8 长期加速仿真是 QA 工具，不是正式角色快进

建议建立物理隔离的 accelerated simulation harness，主要使用确定性 stub，少量真实模型抽样，用于验证：

- activity/goal 是否增殖；
- retry、Agenda、event、memory、provider attempt 是否有理论上界；
- context 是否随时间无界增长；
- needs/skills/economy 是否漂移或被单一目标劫持；
- 100/1000 backlog、双实例、连续重启和故障恢复。

不得对 `.ema_dev/runtime` 中正式角色快进数年，也不得把 sandbox 模拟人格、关系或记忆写回正式角色。

## 3. 不应照搬的设计

1. 全世界同步 Plan/Contact/Activity/Review barrier。
2. 每角色每周期固定 Plan/Review 模型调用。
3. 空闲时自动补一个 solo activity。
4. Environment Model 直接决定资源、状态、权限和活动结果。
5. 关系只存自由文本 memory。
6. 模型生成的 `<private>` / `<visible_to>` 直接作为安全边界。
7. 每人每天恰好一个活动。
8. 固定 15% needs decay、群体分位惩罚、PageRank 社交评价。
9. 存款增长作为人生优化目标。
10. 用活动标题去重邀请，或简单采用“最后响应覆盖”。
11. 自动撮合真人“偶遇”、发现联系人、拉群或代表 owner 联系第三方。
12. 让用户看到好感、精力、社交满足、人生奖励等可操纵数值。
13. 用模型 judge 的通过结果证明事实无幻觉。
14. 因记忆数量增长而让模型自动删除正式物品或不可恢复数据。

## 4. 对当前路线图的调整建议

不改变已裁决的可靠性主线：

```text
W0A → W0E → W1 → W2 → W7A → W3/W4A/W5/W6 → W7B → W8
```

建议补充：

### W0A

增加 ADR：

- Temporal Cadence vs Business Time
- Plan Proposal vs Activity Fact
- Environment Advisor Non-Authority
- Need/Goal/Skill Epistemic Boundary
- Accelerated Simulation Isolation
- Role Narrative Principles

### W0E

增加：

- context manifest 与 token/context 预算；
- cadence idempotency；
- Review 事件窗口自然键；
- 无新事件 Review=0 provider attempt；
- model evaluator 预算与失败降级。

### W7A 后增加 W7G

`Goal / Growth / Review Projection`：只消费 committed events，以 watermark 和 source event 形成可重建投影，不建立第二套活动权威。

### W8 前增加 W7C

`Proposal / Invitation / Schedule Hold`：先验证邀请 revision、逐参与者响应、expiry、cancel、schedule conflict 和 required barrier；联合活动执行仍关闭。

### WebUI / Developer Center

用户侧增加：

- 计划的 `打算 / 已安排 / 执行中 / 已完成 / 改期 / 取消 / 需要处理`；
- 活动详情的“为什么做—发生了什么—接下来可能会”；
- 有证据的“最近在继续”；
- 仅显著事件触发、可关闭的生活小结。

Developer Center 墂加只读 diagnostics：

- cadence/cycle 状态与预算；
- goal progress 的 event 证据；
- Review 输入 watermark 与 memory projections；
- knowledge/relationship 的来源、stale/disputed 和 visibility；
- context/token 增长斜率与无事件 Review 比例。

## 5. 建议的可证伪实验

1. **Role principle benchmark：** 越权替他人行动、未观察容器、planned→completed、result unknown、隐私披露、性格突变；比较 prompt-only、deterministic gate、bounded evaluator。
2. **Context A/B：** 基线 prompt 与三层 context manifest，在 10/100/1000 activities 后比较 token 增长、事实正确率和角色一致性。
3. **Memory proposal + CAS：** 并发 reflection、旧 watermark、错误 source event、权限撤销；验证 assertion 不丢失、inference 不升级为 observed。
4. **Plan/Review 闭环：** 重放、连续重启、无新事件；验证一个 proposal 不增殖 Activity，Review 不重跑事实。
5. **Invitation resolver：** 接受/取消竞争、过期、改期、旧 revision、required barrier；feature-disabled 时零 Activity/Agenda/reservation/model attempt。
6. **10 年隔离仿真：** 10/100 actor，确定性 stub 为主；验证任务、事件、记忆和 provider attempts 均有固定公式上界。
7. **反 reward-gaming：** 调高单一内部指标，观察是否挤压休息、独处、技能或物质满足；不建立单一线上 life score。

## 6. World 归属决策的更新

用户已明确产品不变量：每个用户/Owner 只有一个可加入的主世界，新角色只加入这个世界，不创建新 world，也不存在产品级 world merge。

据此，项目组撤回此前对“每个角色默认独立 world”的推荐。Agentopia 对长期共享社会价值的论证，与该产品方向相符，但 EMA 仍不照搬其全员默认互相可见：

> **one canonical world per Owner，shared-world facts from day one，actor-specific permission/knowledge/privacy，multi-actor product features enabled by verified gates。**

共享 world 与默认共享一切不是同一件事。角色加入 canonical world 后，仍可拥有私有房间、私人物品和私密认知；这些由同一 world 内的 policy、ownership、visibility 和 knowledge 表达，而不是另建 world。

这也意味着：

- W1 起所有自然键和 seed 均按 canonical world，而非 actor；
- W1–W7 每阶段必须用同 world 两个 synthetic actors 验证隔离与竞争；
- 新角色创建依赖已存在的 primary world，只新增 membership、Presence 和 actor-private projections；
- W8 只开放邀请、共同活动、递交和共同生活体验，不再承担“把独立 world 合并成共享 world”的迁移；
- 论文的 consent 启发仍适用于具体私密资源和联合活动，但 actor 加入 Owner 的唯一 world 本身是产品既定行为。

## 7. 最终结论

Agentopia 使 EMA 路线从“可靠的交互世界”进一步明确为两层：

1. **可靠事实层：** World Kernel、Presence、Placement、Activity、authorization、canonical event、fencing、幂等和预算；
2. **长期生活层：** Plan proposal、Contact/Invitation、Review、Goal/Growth、主观关系认知和角色化叙事。

第一层必须先完成，第二层只能消费第一层的 committed events。论文最值得吸收的是长期闭环和显式社交协商；最需要警惕的是模型权威、同步调用风暴、上下文无界增长和单一 reward 对角色行为的劫持。
