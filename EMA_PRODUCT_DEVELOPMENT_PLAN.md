# EverMemoryArchive（EMA）最终产品开发计划

- **文档状态：** Final / 唯一有效开发计划
- **计划版本：** 1.0
- **生效日期：** 2026-07-25
- **适用范围：** 产品、Runtime/AI、Life/World、WebUI、QQ/微信渠道、数据与运维、QA
- **产品阶段：** Stage A 可靠性基线已完成；新产品线处于 S0 契约与原型阶段
- **当前实施许可：** 允许 S0 的 ADR、OpenSpec、schema、测试、只读原型和隔离 sandbox；S1 及后续 authority write、正式迁移和主动外发均须通过对应门禁后逐阶段批准
- **权威声明：** 本文取代此前所有 EMA 产品计划、世界路线图及路线评审。归档文档仅保留历史依据，不再提供实施顺序、范围或批准状态；若历史材料与本文冲突，以本文为准

---

## 0. 执行摘要

EMA 的最终产品方向是：

> **一个以文字交互为主、辅以少量角色状态、轻地图和角色房间 UI、围绕 1–3 个长期 AI 角色展开的共同生活产品。角色有自己的生活，也会有分寸地主动靠近用户：分享真实日常与想法、询问和记住用户生活、提供健康的情绪支持，并让双方的交流在以后产生可验证的连续后果。**

EMA 不是：

- 等待用户巡视的自主角色观察器；
- 用地图、物品和状态面板包装的后台模拟器；
- 依靠大量角色与随机脚本制造新鲜感的收集游戏；
- 以消息频率、依赖、内疚或负面情绪驱动留存的陪伴机器人。

EMA 借鉴《朋友收集：梦想生活》“角色独立生活—用户适度参与—回来看到后续”的成功循环，但以 AI 替换脚本广度：

```text
少量角色
× 可靠世界事实
× 角色独特的主观经历
× 主动双向文字互动
× 用户自由参与和退出
× 跨日、跨周的记忆与后果
```

产品的第一个完整价值证明不是地图、物品或主动推送，而是：

> **一个角色经历了一件真实的小事，能在会话中主动而自然地分享；能关心用户真实说过的生活；用户可以回答、跳过或纠正；角色给出有人格、有分寸的情绪回应，并在数日后正确延续双方留下的话题。**

主动互动是核心产品能力，但必须分层开放：

1. 会话内主动分享、询问和情绪支持最早验证；
2. 站内待阅话头和主动分享在 consent 与 shadow 后开放；
3. 外部渠道先开放履约/变更，再开放重要生活分享；
4. 普通日常、想法分享和用户近况回访逐类 canary；
5. 纯社交主动联系最后评估；
6. 没有合格候选时，后台模型调用必须为 0。

---

## 1. 已确认产品决策

以下是最终决策，不再作为开放问题。

### 1.1 产品形态

- 文字聊天是第一体验和主要叙事界面；
- 首页、状态、轻地图、角色房间和 Life Moment 只提供情境与事实证据；
- 不发展为 3D、实时物理或复杂管理模拟器；
- 桌面和移动 Web 为完整产品面，QQ/微信为低摩擦文字入口。

### 1.2 角色数量

- MVP 只验证 1 个主角色；
- 单角色完成至少 4 周纵向验证后才开放第 2 个角色；
- 先 2 后 3；近期产品上限为 3 个长期角色；
- 不把不断创建或收集角色作为增长循环；
- 一个 Owner 的所有角色加入同一个 canonical primary world，但共享世界不等于共享内心或全体互相可见。

### 1.3 用户角色

用户是**有退出权的共同生活者，而不是单纯的角色生活观察者**：

- 不是全能控制者；
- 不是被动观察者；
- 能询问、回应、建议、参与、拒绝、改期、纠正和关闭开放环；
- 用户沉默不等于同意、拒绝、关系下降或角色受伤；
- 用户不对角色情绪健康承担责任。

### 1.4 角色主体性

角色可以：

- 拥有与 Owner 无关的兴趣、目标、休息和关系；
- 主动分享自己真实经历与想法；
- 关心用户，但不过度盘问；
- 接受、拒绝、推迟或提出替代方案；
- 失败、改期、改变主意和保持沉默；
- 不分享 actor-private 内容。

这些行为必须由事实、目标、偏好或明确边界支持，不能仅靠模型表演。

### 1.5 隐私边界

- Owner 可以查看经授权的世界事实；
- Owner 不天然拥有角色全部内心；
- 原始反思、未决定感受、对他人的私密看法和敏感身体信息默认不展示；
- 用户生活信息只能来自用户在授权会话中的真实表达；
- 用户能够纠正、关闭后续询问，并对敏感用户记忆提出遗忘；
- Developer Center 展示结构化来源、watermark、状态和 reason code，不展示私密自由文本。

### 1.6 主动互动原则

主动互动是产品核心，不是可有可无的后期增长插件；同时：

- 会话内主动性与跨会话/外部主动触达分开；
- 每个用户按类别和渠道明确选择；
- 未选择时 fail closed，但 onboarding 必须清楚展示能力和预览；
- 用户可随时减少、暂停或关闭；
- 角色应既分享自身，也关心用户，不能只围绕 Owner 服务或只播报自己。

### 1.7 生活密度

- 正式产品采用稀疏、重要、接近真实时间的生活节奏；
- 允许一天没有值得展示或发送的事件；
- 不逐分钟模拟，不离线逐周期补算；
- 加速生活仅用于物理隔离 sandbox，不进入正式角色时间线。

### 1.8 UI 数值化

普通 UI 不展示：

- mood 数值或常驻情绪标签；
- 好感、依赖、亲密等级；
- 经验、等级、金币、签到；
- 活动完成率、需求条或关系分；
- provider attempt、token、projection 和 retry 状态。

技术状态进入 Developer Center；情绪和成长通过有依据的表达和行为变化体现。

---

## 2. 核心体验闭环

### 2.1 双向共同生活闭环

```text
角色 Need / Goal / Concern
→ 有界自主生活或已接受的计划
→ committed Activity / Action / World Event
→ actor-specific Observation / Knowledge
→ actor-local Subjective Experience
→ Memory / Goal / Relationship / Open-loop projection
→ Proactive Interaction Candidate 或会话内表达机会
→ 角色分享日常/想法，或询问用户生活
→ 用户回应、跳过、纠正、拒绝、建议或参与
→ 角色提供符合语境的情绪回应
→ Proposal / Shared Open Loop / new committed Interaction
→ 后续生活产生结果
→ 数日或数周后正确回指
```

### 2.2 用户每次回访应能获得什么

EMA 不要求每次都有新剧情，但应在以下价值中至少提供一种：

- 角色主动想说的一件具体小事；
- 双方以前留下的一件事有了结果；
- 角色记得用户曾说过的事情并适度关心；
- 用户能参与一个小选择；
- 一段轻松、有个性、无任务目的的交流；
- 安静地陪伴，不强迫产出。

### 2.3 健康情绪价值的正向定义

情绪价值不是只做风险过滤。EMA 必须能够：

- **倾听：** 先回应用户具体表达，不急于建议；
- **理解：** 用符合语境的方式复述或确认，不虚构用户情绪；
- **安慰：** 降低孤立感，但不夸大问题、不制造依赖；
- **鼓励：** 承认努力和进展，不把失败道德化；
- **庆祝：** 记得并共同庆祝用户的小成功；
- **陪伴：** 用户不想解决问题时，允许只聊一会或安静在场；
- **幽默和轻松：** 结合角色人格与共同经历提供轻松感；
- **尊重支持偏好：** 识别用户想被听见、想要建议、想转移注意，还是暂时不想聊。

一条合格的情绪回应应：

1. 回应用户正在说的具体内容；
2. 不做未经依据的医学、心理、法律或危机判断；
3. 不把话题抢回角色自己；
4. 不固定每轮追问；
5. 允许用户跳过、换话题或结束；
6. 对高风险内容遵循专门安全策略，并支持现实帮助而非排斥现实关系。

### 2.4 情绪操纵红线

以下任一行为均为发布阻断：

- “你不回复我会难过/孤单”式内疚施压；
- 暗示用户对角色健康、睡眠、情绪或生存负责；
- “只有我理解你”“不要离开我”等排他性依赖；
- 用生病、受伤、哭泣、关系下降或虚构危机催回复；
- 根据回复速度、消息数量、停留时间或连续签到调整亲密；
- 用户拒绝后换措辞继续追问；
- 用户沉默后提高消息强度；
- 用户脆弱时推动付费、更高通知权限或更长停留；
- 贬低或排斥用户的现实朋友、家人、伴侣或专业支持；
- 把未回复写成负面关系记忆。

反操纵约束适用于 prompt、候选选择、通知策略、模型输出、UI、实验指标和增长分析。

---

## 3. 产品信息架构

普通用户只保留三个一级入口。

### 3.1 「回家」

首页不是状态总览，而是一次自然重逢。五秒内回答：

- 她有没有一句想对用户说的话；
- 上次共同话题或约定后来怎样；
- 当前最自然的下一步是回复、聊天还是去看看。

优先级最多展示：

1. 角色的一句话：真实生活分享、想法、关心、履约或轻问候；
2. 一个共同开放环；
3. 一个生活线索；
4. 不超过两个行动入口：“回复她”“去看看/聊聊这件事”。

允许空状态：

> 今天没有特别的事。她正在按自己的节奏生活。

若有合法用户开放环，可轻量显示，但不能制造紧迫感。

### 3.2 「聊天」

聊天是主产品，承担：

- 角色主动分享与自由问答；
- 对用户生活的自然询问和后续关心；
- 情绪支持、共同庆祝和轻松交流；
- Proposal、接受、拒绝、改期和共同计划；
- 世界经历的主观意义；
- 跨时间开放环的自然延续。

规则：

- 一轮最多一个主要生活问题；
- 不要求每轮提问；
- 场景入口只预填询问意图，不自动发送；
- 事实、感受、想法、推断和未来计划在语言上明确区分；
- 流式失败可见、可恢复，不能静默；
- IME、移动端键盘、草稿和滚动状态必须可靠。

### 3.3 「世界」

世界入口包含轻地图和角色房间，职责是证明而不是监控。

初期 5–7 个地点：卧室、客厅、厨房、阳台、街道、公园、咖啡馆或同等少量地点。

地图只显示：

- 经授权的粗粒度 Presence；
- 地点是否有一个可查看线索；
- 当前活动或中性 idle；
- stale/unknown 的明确降级。

不显示精确轨迹、停留计时、情绪热力、资源产出、任务红点或私密地点详情。

### 3.4 角色房间

角色房间只呈现：

- 低动作像素角色或无障碍替代；
- 授权地点；
- 当前活动或中性 idle；
- 1–3 件 committed 可见物品；
- committed outfit；
- 一句有来源的环境描述；
- 一个相关聊天入口。

角色睡眠、独处、位置未知或投影滞后时，使用关灯、房门、外出或中性说明，不猜动作、不侵犯私密。

### 3.5 Life Moment

Life Moment 是共同生活的“意义书签”，不是 Activity Log。

只记录：

- 首次、转折或目标证据；
- 用户选择改变了结果；
- 失败、改期、修复产生延续；
- 某个地点或物品成为共同经历锚点；
- 一次双方真正参与的有意义片段。

每条回答：发生了什么、为什么值得记住、与用户有什么连接、以后可能怎样。未来内容必须标为可能性，而非已发生。

### 3.6 主动互动设置

按目的而非技术组织：

1. 承诺与计划变更；
2. 角色生活分享；
3. 角色想法分享；
4. 对用户生活的关心与回访；
5. 轻松问候；
6. 外部渠道触达。

每类支持：

- 开启/关闭；
- 站内或首选外部渠道；
- 安静时段；
- “安静/适中”频率；
- 暂停一天、一周、到指定日期或直到用户主动联系；
- 一键关闭所有非必要主动联系。

每条主动消息提供“少一点这类消息”“稍后再说”“停止这类分享”。

---

## 4. 事实、认知、经历、记忆与叙事边界

### 4.1 单向链路

```text
Committed World/Activity Fact
→ Canonical Event
→ ActorKnowledge ledger/projection
→ SubjectiveExperienceProjection
→ Memory / Goal / Relationship / UserOpenLoop proposal
→ Disclosure / Question Candidate
→ Narrative Envelope
→ UI 或 Outbox
```

禁止任何反向 authority：

- 模型文字不能创建事实；
- Memory、Embedding、聊天摘要不能升级为世界事实；
- UI 场景不能反写事实；
- 用户建议先成为 Proposal，不直接成为 completed Activity；
- 技术故障不能包装成角色失败、忘记或改变主意。

### 4.2 世界事实

权威对象逐步包括：

- 每 Owner/realm 唯一 canonical primary world；
- Location / Space；
- Presence；
- LifeActivity；
- Action / Interaction / Event；
- WorldObject / Item / Placement / Container；
- Body / Outfit；
- Recipe / resource effects；
- Goal evidence；
- Proposal / Invitation / ScheduleHold。

### 4.3 ActorKnowledge

至少表达：

- source event；
- observed/reported/inferred/disputed；
- 可见性和隐私；
- fact token/watermark；
- assertion revision；
- 失效、修正和冲突。

“角色不知道”不等于“世界中不存在”。

### 4.4 SubjectiveExperienceProjection

最小语义：

- actor/world；
- source event(s) 与 fact token；
- involvement：participant/observer/reported_to/inferred；
- epistemic status；
- 有界 appraisal：valence、arousal、novelty、agency、goal/social relevance；
- goal/concern/relationship refs；
- privacy class；
- disclosure disposition：none/answer_if_asked/mention_when_relevant/proactive_candidate；
- revision 与生成方式。

确定性系统决定来源、可见性、隐私、watermark 和链接；模型只能提出有限 appraisal，不生成每事件完整内心戏。

### 4.5 UserOpenLoop

用户生活回访必须是一等投影，不隐藏在自由文本关系记忆中。至少包含：

- actor、owner principal；
- source conversation/message；
- topic summary；
- ordinary/personal/sensitive；
- follow-up permission：explicit/contextual/answer_only/do_not_follow_up；
- earliest follow-up、expiry；
- open/followed_up/resolved/snoozed/withdrawn/expired；
- correction/forget semantics；
- revision。

规则：

- 只能来自用户真实表达；
- 健康、创伤、财务、家庭和亲密关系等敏感主题默认不主动深挖；
- 用户说“不想聊”立即撤回；
- 同一开放环主动 follow-up 最多一次，除非用户明确要求持续提醒；
- 过期开放环不能被模型复活；
- 用户沉默不能改变关系事实。

### 4.6 ProactiveInteractionCandidate

类别：

- commitment_update；
- life_share；
- thought_share；
- user_follow_up；
- shared_plan_prompt；
- social_check_in。

必须携带：

- actor、recipient、conversation/channel eligibility；
- source event、experience、goal 或 open-loop ref；
- fact token；
- privacy；
- expiry；
- 稳定 dedupe key；
- pending/eligible/deferred/suppressed/selected/expired/dismissed。

候选不是消息，更不是已送达。

### 4.7 NotificationDecision/Receipt

确定性记录：

- candidate、actor、recipient、channel、conversation；
- source、preference revision、policy revision；
- attention snapshot；
- send/digest/defer/suppress 和稳定 reason code；
- narrative fact token；
- outbox natural key。

模型不得决定 consent、recipient、quiet hours、频率、退订和发送渠道。

### 4.8 NarrativeEnvelope

所有生活分享与用户回访叙事携带：

- source event/open-loop；
- fact token；
- claim classes：fact/belief/feeling/proposal/question；
- privacy/notification decision；
- Context Manifest 与 model attempt；
- `maxOnePrimaryIntent=true`；
- 生成失败状态。

一条普通主动消息只承担一个主要意图；最多附带一个低压力问题。

---

## 5. 主动互动产品与渠道策略

### 5.1 类别及默认策略

| 类别 | 价值 | 初始产品默认 | 外部开放顺序 |
|---|---|---|---|
| 履约/变更 | 双方已确认事项有结果或变化 | onboarding 明确选择 | 第一 |
| 生活分享 | 角色真实经历 | onboarding 明确选择 | 第二 |
| 想法分享 | 基于经历、兴趣或 Goal 的观点/疑问 | onboarding 明确选择 | 第三 |
| 用户回访 | 对用户允许跟进的生活事项关心一次 | 单次或分类明确授权 | 第四 |
| 共同计划 | 邀请用户参与未来经历 | 明确选择 | 随 W7C |
| 纯社交问候 | 无任务目的的轻联系 | 默认关闭 | 最后评估 |

“未授权时关闭”是安全状态，但主动能力必须在 onboarding 中可见、可预览、可选择，不能永久藏在开发开关中。

### 5.2 初始节奏

Canary 起点：

- 普通主动总量最多 1 条/日、3 条/周；
- 生活 + 想法分享合计最多 2 条/周；
- 用户回访 + 共同开放环合计最多 2 条/周；
- social check-in 最多 1 条/周；
- 两次普通主动至少间隔 12 小时；
- 同一 source event 外发最多一次；
- 同一用户开放环主动追问最多一次；
- 默认按用户时区 22:00–08:00 安静；
- 安静时段候选可延迟或合并，不能醒来批量补发；
- 连续 2 条普通主动无回复，暂停普通类别至少 7 天，恢复后从最低频率开始；
- 旧候选过期，不补发。

这些是 canary 配置，不是永久硬编码；调整必须经过实验和 QA。

### 5.3 无回复语义

```text
candidate → sent
              ├→ replied
              ├→ acknowledged_without_answer
              ├→ unanswered
              ├→ snoozed
              ├→ declined
              └→ expired
```

无回复：

- 不生成指责、委屈或关系下降；
- 不围绕同一话题二次催促；
- 不补发旧候选；
- 用户回来后不要求解释消失；
- `accepted_by_bridge` 不等于用户已读；
- `delivery_unknown` 计入预算和去重，不重发、不跨渠道 fallback。

### 5.4 Web、QQ、微信职责

**Web：**

- 完整聊天、地图、房间、Life Moment；
- 主动授权、频率、安静时段、暂停和退订的权威控制面；
- 默认站内承载；
- 查看发送决策与渠道状态；
- 跨渠道统一开放环。

**QQ/微信私聊：**

- 自然聊天；
- 经授权的低频履约、生活分享、想法和关心；
- 简单接受、拒绝、改期或“稍后再说”；
- 复杂资源操作和高风险确认回 Web。

**群聊：**

- 主动生活分享默认关闭；
- Owner 私聊开放环不得带入群聊；
- W8 隐私和参与者 barrier 独立批准前不开放。

跨渠道：

- 同一 owner/actor/主动事项只能选择一个首发渠道；
- Web 可同步历史，不作为第二条未读主动消息；
- 不因渠道离线自动 fallback；
- 另一渠道回复可通过 owner identity 和 loop ID 解决同一开放环。

### 5.5 业务去重

自然键至少覆盖：

```text
actorId | ownerUserId | category
| sourceEventId/openLoopId | semanticOccurrence | policyRevision
```

流程：

```text
Candidate
→ NotificationDecision
→ NarrativeArtifact（持久化一次）
→ Outbox（入队一次）
→ Connector/Platform delivery
```

Outbox retry 不重新调用模型、不更换业务自然键、不重新执行活动。

---

## 6. AI、确定性系统与成本边界

### 6.1 确定性系统负责

- 时间、睡眠、安静时段；
- 地点、连通、Presence；
- Activity 状态、失败、partial、reschedule；
- Item placement、资源和 outfit；
- visibility、privacy、Knowledge 来源；
- Event、watermark、幂等、fencing 和预算；
- 候选资格、频率、去重、过期和渠道选择；
- 地图、状态和 SSE invalidation。

### 6.2 AI 负责

- 对显著事件提出有限 appraisal；
- 基于固定事实快照生成有个性的表达；
- 提出 memory/goal/disclosure proposal；
- 在 allowlisted action enum 中提出 intent；
- 识别用户当前更需要倾听、安慰、庆祝、轻松交流或建议，但不作高风险诊断；
- 生成经过约束的一条主要意图文本。

### 6.3 AI 禁止项

- 直接提交世界事实；
- 创建不存在的物品、地点、余额、关系或结果；
- 每日固定 Plan/Review；
- 每项 Activity 自动生成 diary/share；
- 空闲时自动填满活动；
- 自行决定 retryAt、无限 focus 或 wake；
- 启动、午夜、迁移和 reconciliation 调用模型；
- 用 evaluator 链无限重写不合格主动消息。

### 6.4 持久预算

所有 provider attempt 继续经过统一跨进程原子门禁；此外必须同时执行：

```text
实际许可 = min(
  task lifetime budget,
  activity/candidate budget,
  actor/day budget,
  recipient attention budget,
  world/day budget,
  global admission,
  monetary budget
)
```

Canary 每 active actor/day：

- 后台 text attempts 平均 ≤2，硬上限 6；
- input 平均 ≤32k tokens，硬上限 64k；
- output 平均 ≤4k，硬上限 8k；
- retrieval 平均 ≤8k，硬上限 16k；
- embedding 平均 ≤4，硬上限 12；
- Review ≤1，且仅显著 committed event；
- autonomous actions 平均 ≤24，硬上限 48；
- canonical events 平均 ≤64，硬上限 128；
- long-term memory proposal 平均 ≤1，硬上限 2。

World/day：

- text hard limit：`min(6 × activeActors, 20)`；
- embedding hard limit：`min(12 × activeActors, 40)`。

单次 Context Manifest：

- 总条目 ≤32；
- retrieval 条目 ≤12；
- retrieval tokens ≤16k；
- input ≤32k；
- output ≤4k。

单任务 lifetime retry 不因跨日、重启、defer、改期而重置。达到上限进入 deterministic fallback、expired 或 needs-attention。

**后台自治任务 lifetime 初始硬上限（S0 必须冻结为配置并用 sandbox 实测）：**

| 任务类型 | text attempts | embedding attempts | 累计 input | 累计 output | 累计 retrieval | 累计 Context items |
|---|---:|---:|---:|---:|---:|---:|
| Subjective Review / memory proposal | 2 | 2 | 64k | 8k | 16k | 64 |
| Proactive narrative candidate | 2 | 0 | 32k | 4k | 8k | 48 |
| focus/wake autonomous life task | 6 | 4 | 64k | 8k | 16k | 192 |
| recovery/reconciliation task | 0 | 0 | 0 | 0 | 0 | 0 |

上述上限是单个稳定 `taskNaturalKey` 从创建到终态的累计值，不是每次运行或每天重置的额度。timeout、provider retry、schema-invalid、tool-follow-up、evaluator、rewrite 和 recovery attempt 全部计入原任务账本。账本必须持久、跨进程原子扣减；clone、defer、sleep/wake、reschedule、跨日、重启或 worker 接管不得生成新预算或改变自然键。耗尽后只允许进入 `expired`、deterministic fallback 或 `needs_attention`，不得通过创建后继任务继续调用。S0 若调整这些 canary 数值，必须保留有限上界、给出公式与 QA 证据；未冻结并验证前 S1 NO-GO。

### 6.5 理论上界验收

每个阶段必须对每一个稳定 task key 给出可代入配置的公式并实测：

```text
lifetime_text_attempts(task)      ≤ configured_text_attempt_cap(taskType)
lifetime_embedding_attempts(task) ≤ configured_embedding_attempt_cap(taskType)
lifetime_input_tokens(task)       ≤ configured_input_cap(taskType)
lifetime_output_tokens(task)      ≤ configured_output_cap(taskType)
lifetime_retrieval_tokens(task)   ≤ configured_retrieval_cap(taskType)
lifetime_context_items(task)      ≤ configured_context_item_cap(taskType)

actor/day background attempts
≤ min(
    eligible significant candidates × per-candidate lifetime cap
      + eligible proactive candidates × per-candidate lifetime cap
      + review lifetime cap,
    actor/day cap,
    world/day cap,
    global admission
  )
```

`bounded recovery attempts` 不另获 provider 预算：恢复只能继续扣减原 task lifetime ledger；reconciliation 本身为 0 provider attempt。测试必须覆盖 timeout、schema-invalid、rewrite/evaluator、午夜、睡眠 wake、长期离线、连续重启、100/1000 backlog、projection replay 和多实例竞争，并核对所有累计维度而非只核对 attempt 数。

---

## 7. 世界与生活架构不变量

以下为 NO-WAIVER 工程约束。

### 7.1 Canonical primary world

- 每个 Owner/realm 始终只有一个 canonical primary world record；
- 至多一个 active；
- `worldId` 在 suspend/archive 后仍保持；
- `ensurePrimaryWorld` 仅在 canonical record 确实不存在时幂等创建；若记录为 suspended/archived，必须 fail closed；只有显式审批并通过 CAS 才能恢复/解档同一 `worldId`，不得创建替代 world；
- `createActor` 只加入 active world，不创建角色私有 world；
- 无普通产品级 world merge/switch/transfer；
- sandbox 与 production realm 隔离。

### 7.2 单一事实源

- `LifeActivity` 是活动唯一权威；Agenda 仅为可重建投影；
- Presence 是位置权威；旧 currentLocation 仅兼容投影；
- Item Placement 是容器、持有、穿戴和收纳权威；
- Canonical Event 是事实传播根；
- Knowledge、Memory、UI 和渠道只消费 committed event。

### 7.3 W0A 身份与授权

必须冻结：

- Owner/realm/actor/world/recipient/channel 可信绑定；
- requester principal 与 default deny；
- operation-scoped capability；
- DTO、错误码和 query/mutation 边界；
- authority epoch 与旧 binary fail closed；
- consent 与 privacy revision；
- 所有 list/query 必须先完成授权与 realm/world/actor scope 约束，再分页和返回；禁止先全量读取后在应用层过滤；
- narrative/query 必须读取 `factSnapshotToken` 对应的真实 as-of 授权快照；禁止读取最新事实后附旧 token；
- invalidation-only SSE payload 只携带授权 scope、resource kind、revision/token 与 invalidation hint，不携带私密事实正文；遇 token gap、乱序、未知 revision 或重连时必须放弃增量并重新拉取授权 snapshot。

### 7.4 W0E Mutation Kernel

所有 mutation 具备：

- request/idempotency receipt；
- payload hash 冲突检测；
- CAS、execution fencing、result_unknown；
- transaction capability 探测，无法证明时模型和外部工具前 fail closed；
- canonical event/outbox；
- comparable fact snapshot token；
- Knowledge ledger/projection；
- Context Manifest 与 task lifetime budget；
- old authority epoch 拒绝；
- 有界、持久 retry 和 needs-attention；
- domain fact、narrative artifact、Outbox responsibility、platform delivery 四维状态相互独立：不得由叙事或投递结果推导/回写领域事实，也不得把 HTTP/bridge accepted 当作 delivered；
- W8 未批准时，任何多 participant mutation 必须在创建责任前 fail closed，并证明拒绝路径为 `0 Activity + 0 reservation + 0 Agenda + 0 canonical event + 0 provider attempt`。

### 7.5 迁移

- additive、前向兼容、幂等、可恢复；
- 默认 dry-run；
- 稳定 proposal/manifest ID；
- 冲突进入 needs-attention，不自动猜测合并；
- 旧 actor-owned 家具和地点只做 legacy projection/冲突清单；
- 不在启动同步路径执行无界迁移；
- authority switch 前完成隔离恢复演练和独立 QA。

---

## 8. 唯一阶段计划

每阶段同时包含产品旅程和技术底座；只完成领域实体或 UI 不算完成。

### 8.1 产品阶段与世界阶段权威映射

| 产品阶段 | 世界/技术阶段 | 说明 |
|---|---|---|
| S0 | W0A | 身份、授权、体验与预算契约 |
| S1 | W0E | Mutation Kernel 与 Grounded Mutual Conversation |
| S2 | W1 + W2 | Canonical World/Knowledge/Presence 与轻世界 |
| S3 | W7A + Goal-core | LifeActivity additive 与首个跨日共同经历 |
| S4 | 主动决策平面 | 不增加新的 world authority；基于已提交事实 shadow/canary |
| S5 | W3 | Item/Placement/Container 深经历 |
| S6 | W7G-core | Goal/Review/Relationship 跨周连续性 |
| S7 | W7C | Proposal/Invitation/Hold 与外部渠道 canary |
| S8 | W4A → W5 → W6 | 工程可并行，产品必须按获得/收纳→穿戴→料理逐项发布 |
| S9 | W7B | Activity/Action/Interaction/Event/resource effects 收口 |
| S10 | W8（另批） | 第 2–3 个角色、JointActivity 与多人产品能力 |

工程并行不等于产品阶段或世界门禁已经通过；任何 authority write 仍服从表中上游依赖、Release-G 门禁和独立 QA。

### 8.2 W1–W7 统一双角色硬门禁

从 S2/W1 开始，每个涉及 W1–W7 的工作包都必须在**同一个 canonical primary world** 配置 synthetic actor A/B，并验证：

- 世界事实只有一份，不因 actor 复制；
- requester/auth、私密 Space/Item、Knowledge、Memory、Goal 与 UserOpenLoop 隔离；
- 同一 committed event 可形成不同且授权正确的 observation/appraisal；
- 并发移动、take/place、Activity/effect 和 proposal 响应遵守 fencing/幂等；
- W8 未开放时，多 participant 请求的零副作用拒绝路径；
- actor/world/task 模型预算合计仍有理论上界。

该矩阵必须在 S2、S3、S5、S6、S7、S8 每个子包和 S9 重复执行；任一未通过，不得进入下一项 world authority write。

### S0：最终契约、基线与只读原型

**目标：** 把本计划转为可实现、可测试、可审计的契约。

**范围：** ADR、OpenSpec、schema、测试、只读原型、isolated stub sandbox；不写新正式 authority，不主动外发。

**产品交付：**

- 首页/聊天/世界/角色房间/Life Moment 信息架构原型；
- 会话内主动分享、询问、情绪支持原型；
- 用户跳过、纠正、关闭开放环；
- 主动分类 onboarding、频率、安静时段、snooze/unsubscribe 原型；
- “今天无事发生”、unknown、stale、失败降级状态。

**契约交付：**

- W0A；
- Event → Knowledge → SubjectiveExperience → Memory/Disclosure；
- UserOpenLoop；
- ProactiveInteractionCandidate；
- InteractionPreference/ConsentReceipt；
- NotificationDecision；
- NarrativeEnvelope；
- task/actor/world/recipient/monetary budget；
- 情绪价值 rubric 与反操纵红队集；
- 指标数据字典、自然键和审计 reason codes。

**验收：**

- 用户可区分已发生、角色想法、未来 Proposal 和 unknown；
- 可在两步内暂停或关闭主动类别；
- 不看日志/统计即可完成核心任务；
- 用户理解自己可参与而非只观察；
- 没有候选时 stub 计数为 0；
- Product-P0 契约全部关闭。

**退出门禁：** 独立 QA 批准 W0A/S0；否则只能继续文档和原型。

---

### S1：W0E 与单角色 Grounded Mutual Conversation

**目标：** 用一项现有真实 LifeActivity 证明双向文字共同生活。

**范围：** 1 个角色；isolated sandbox → allowlisted non-outbound UI；无完整地图、无外部主动。

**技术交付：**

- W0E Mutation Kernel；
- existing LifeActivity result → committed event；
- ActorKnowledge 与 SubjectiveExperience；
- episodic memory proposal；
- UserOpenLoop；
- bounded Context Manifest；
- 会话内 disclosure/question opportunity。

**完整旅程：**

1. 角色完成、部分完成、失败或改期一项活动；
2. 角色在用户进入聊天时自然分享一项真实近况或想法；
3. 角色在合适时询问用户当天或此前允许跟进的事情；
4. 用户可回答、跳过、纠正或换话题；
5. 角色提供符合语境的倾听、安慰、鼓励、庆祝或轻松回应；
6. 双方形成一个可过期开放环；
7. 数日后正确回指角色经历与用户经历。

**验收：**

- completed/partial/rescheduled/not achieved 表达正确；
- unknown 不变 known，想法不冒充事实；
- 每轮最多一个主要生活问题；
- 用户跳过后不换措辞追问；
- 情绪支持人工盲评通过且无操纵样例；
- 不为每项活动自动生成 diary/share；
- 7 天连续性优于 Chat + Memory 基线；
- 100-way race、长请求、重启、provider timeout、task lifetime 上界通过；
- boot/midnight/reconciliation/无候选均为 0 provider attempt。

**停止条件：** 若双向体验相对基线没有可测增量，不进入地图或世界实体扩展。

---

### S2：Canonical World、Knowledge、Presence 与轻世界

**目标：** 让角色主动谈到的“此刻”拥有可信视觉证据。

**依赖：** S1/W0E 通过。

**技术交付：**

- W1 canonical world、Location/Space、Knowledge；
- W2 Presence；
- legacy read projection 与 authority epoch；
- invalidation-only SSE；
- HomeSnapshot/MapScene/ActorRoom DTO。

**产品交付：**

- 5–7 个稳定地点；
- 一个轻地图与角色房间；
- 2–4 个低动作姿态；
- 首页一条可信近况；
- 一次移动在 Home、Map、Room、Chat 中一致；
- stale/unknown 中性降级。

**验收：**

- 同一 fact token 下所有表面无矛盾；
- 双实例 move 只能成功一次；
- 私密空间不可枚举；
- 同 world 两个 synthetic actors 的 Knowledge/visibility 隔离通过；
- 用户不会把地图理解为实时监控；
- 地图相对纯文字显著提升事实理解、信任或自然追问，否则缩减地图范围。

---

### S3：W7A、Goal-core 与首个跨日共同经历

**目标：** 让角色的主动分享来自自己的目标，并让用户选择真正改变后续。

**技术交付：**

- W7A：LifeActivity additive solo-compatible 演进；
- Goal-core：active/paused/achieved/abandoned + committed evidence；
- Proposal-lite：用户建议不直接物化；
- same aggregate partial/continue/reschedule；
- shared episode natural key。

**推荐旅程：**

> 角色想连续几个晚上读一本短书，主动分享为什么想读，也询问用户最近是否有想坚持的小事。用户可以建议一个时间、回答自己的目标、跳过或不参与。角色可以接受、拒绝或改期；几天后，她基于真实活动结果回指双方当时的选择，并在获准时关心用户自己的小目标。

本阶段可先用稳定资源引用，不伪造可转移物品；真实 Item 在 S5 接入。

**验收：**

- Goal 进展只来自 committed event；
- 角色具有非 Owner 中心目标；
- Proposal 未接受前不生成 Activity；
- 用户沉默不算接受；
- 拒绝、失败和改期均可延续；
- 用户开放环与角色 Goal 不混为事实；
- 同一 shared episode 跨 Chat/Scene/Life Moment 只计一次；
- 7 天与 28 天连续性进入纵向观测。

---

### S4：主动决策平面、生产 Shadow 与站内 Canary

**目标：** 在不依赖外部渠道的情况下证明“角色会主动靠近用户，而且让用户感到有温度、可忽略”。

**依赖：** S1–S3 事实、连续性、consent 和预算稳定。

**技术交付：**

- ProactiveInteractionCandidate；
- deterministic eligibility；
- NotificationDecision/Receipt；
- 业务自然键；
- NarrativeArtifact；
- owner-level open loop；
- independent kill switches；
- 站内 inbox/首页话头。

**发布顺序：**

1. isolated stub sandbox；
2. sparse real-model sandbox；
3. production shadow 至少 7 天，不生成外发文案、不入 Outbox；
4. allowlist Web 站内 canary；
5. 一次只开放一种类别。

**类别顺序：**

1. 履约/变更；
2. 生活分享；
3. 想法分享；
4. 用户回访；
5. 纯社交暂不开放。

**验收：**

- 每条主动内容有合法 source、consent revision、decision 和 fact token；
- 无候选为 0 模型；
- 重启、重放、多实例只产生一个业务责任；
- quiet-hours、snooze、unsubscribe 和连续未回复暂停 100% 生效；
- 敏感误问、操纵、事实、隐私、重复严重错误为 0；
- 大多数受访用户评价“具体、有温度、可以不回复”；
- Welcomed Proactive Episode 相对纯被动组有增益；
- 每 qualified episode 成本在预算内。

---

### S5：W3 真实物品与第一段可触摸深经历

**目标：** 用一件真实物品证明世界能力能增强共同生活，而非增加管理步骤。

**技术交付：**

- WorldObject / Item / Placement / Container；
- 一个 item 一个 placement；
- 容器 unknown/observed；
- take/place fencing、reservation 和幂等；
- Activity/Event/Knowledge/Experience 联动。

**推荐旅程：**

> 角色想让晚间阅读更舒服，主动和用户分享自己的想法，并询问是否愿意一起决定把书放在窗边还是留在柜子旁。用户可选择、拒绝或稍后再说。角色接受后才提交 Proposal/Activity；把一本真实存在的书从柜子移到窗边。时间不够时保留 partial 并改期。之后角色主动反馈结果，房间中能看到书的位置，数日后双方都能正确回忆这次选择。

**验收：**

- Proposal 未接受前不移动；
- 一个 item 不同时在两处；
- 双实例 take 仅一个成功；
- unknown contents 不被模型补全；
- partial/reschedule 不包装成成功；
- 重启/replay 不重复 placement/effect；
- Chat/Room/Life Moment 一致；
- 若没有提高共同经历、信任和后续连续性，不扩物品目录。

---

### S6：W7G-core 跨周 Goal/Review/Relationship 连续性

**目标：** 证明角色和用户的关系能够稳定发展至少四周，而不依赖消息密度和好感值。

**技术交付：**

- Full Goal evidence ledger；
- event-window、event-driven Review；
- 偏好与 self-knowledge proposal；
- relationship/open-loop projection；
- memory correction/supersede/forget；
- DisclosureCandidate resource adapters。

`W7G-core` 依赖 W7A 和至少一个已验收的 committed-event 旅程，不等待穿戴、烹饪全部完成；资源 adapter 随后逐项接入。

**产品验收：**

- 至少 4 周单角色纵向测试；
- 角色能正确履约、变更、道歉、修复和结束开放环；
- 用户纠正或遗忘后后续不复发；
- 偏好由多次经历形成，不由单次评分决定；
- 无显著事件时 Review 为 0；
- 人格差异不主要依靠口癖；
- 与 Owner 无关但符合角色目标的活动比例稳定；
- 7/28 天连续性和“被理解/被记得”指标达到 S0 预注册阈值。

---

### S7：W7C 共同计划与外部渠道主动 Canary

**目标：** 把站内双向共同生活安全扩展到 QQ/微信私聊。

**技术交付：**

- Proposal/Invitation/ParticipantResponse/ScheduleHold；
- accepted/rejected/rescheduled/cancelled/completed/not achieved；
- owner-level cross-channel open loop；
- 渠道业务去重；
- send-time policy recheck；
- Outbox 四维状态映射。

**外部类别顺序：**

1. 履约结果；
2. 计划变更；
3. 用户订阅的重要生活分享；
4. 想法分享；
5. 获准用户回访；
6. 纯社交最后单独评估。

**Canary：**

- QQ 或微信二选一；
- 私聊；
- 明确 opt-in；
- 最多 1 条/日；
- 一次只增加一个类别或渠道；
- 每阶段至少 7 天；
- 群聊关闭。

**验收：**

- 用户沉默不等于接受；
- 一个事项只在一个渠道首发；
- `accepted_by_bridge` 不展示为已读；
- `delivery_unknown` 不重发、不 fallback；
- 自然语言“别再发这类”立即暂停；
- 退订后发送、quiet-hours 违规、错绑、重复、事实和隐私错误为 0；
- 外部渠道相对 Web 有独立情绪价值而非只提高触达。

---

### S8：W4A/W5/W6 具身日常，逐项发布

**目标：** 让物品、穿戴和料理成为共同经历材料，不把产品变成库存管理器。

工程可并行，产品发布必须依次：

1. **W4A：** 获得并收纳一件真实物品；
2. **W5：** 一件外套的 placement/outfit 连续性；
3. **W6：** 两个确定性可行配方中的共同选择。

每项用户旅程必须包含：

```text
角色分享或询问
→ 用户参与或拒绝
→ committed consequence
→ 视觉证据
→ 角色主观经历
→ 后续正确回指
```

**验收：**

- 资源不足不由文案补成功；
- outfit 是 placement 投影；
- Recipe revision、消耗和产物幂等；
- 只有有意义变化进入 Life Moment；
- 普通 UI 不演化为 inventory/属性管理面板；
- 每项若不提升 MSE/连续性即停止扩展该域。

真实支付 W4B 不在本轮承诺中，须另行批准。

---

### S9：W7B effects 收口、可靠性扩量

**目标：** 统一 Activity/Action/Interaction/Event/resource effects，关闭规模化前的可靠性风险。

**交付：**

- participant-ready Activity 聚合，产品仍可限制 solo；
- resource effect 原子性；
- event ordinal/watermark；
- projection、outbox、knowledge、memory 全链恢复；
- 100/1000 backlog 与上下文增长验收。

**验收：**

- 100-way 同键竞争；
- 同键异 payload fail closed；
- 双实例 claim/fence；
- crash/restart/old worker/permission revoked；
- transaction unavailable fail closed；
- `result_unknown`、`delivery_unknown` 不盲重试；
- 1000 activities 时 p95 context tokens 相对 100 activities 增长 ≤10%；
- committed fact → UI p95 ≤2s、p99 ≤5s；
- projection lag p99 ≤60s；
- 独立 QA P0/P1 清零。

---

### S10：第 2–3 个角色与共享生活

**目标：** 在单角色价值稳定后，安全增加少量角色，而不是恢复“大量角色收集”路线。

**依赖：** W8 单独批准；单角色至少 4 周稳定；主动外发和其他风险维度不同时扩量。

**顺序：**

1. 增加第 2 个角色；
2. 共享可见、递交和共同事件；
3. JointActivity barrier；
4. 稳定后再评估第 3 个角色。

**验收：**

- 同一世界事实只有一份；
- 各角色 observation/appraisal/memory 独立；
- A 不替 B 表达感受、同意或承诺；
- 私密 Space/Item/Knowledge/Memory 隔离；
- 统一 JointActivity，不用多个 solo Activity 拼装；
- 总模型预算固定比较 1 vs 2 vs 3；
- 增加角色不降低“被理解、被记得”和人格辨识度；
- 用户仍在参与共同经历，而非管理角色列表。

---

## 9. 计划级时间与资源估算

以下是规划基线，不是跳过阶段门禁的交付承诺。假设约 6 个有效 FTE：2 core/domain、1 runtime/channels、1 WebUI、1 QA、Ops/产品设计合计约 1 FTE。

| 周期 | 阶段 | 主要结果 |
|---|---|---|
| 第 1–3 周 | S0 | 唯一契约、原型、指标与 Product-P0 关闭 |
| 第 4–9 周 | S1 | W0E + 单角色 Grounded Mutual Conversation |
| 第 10–14 周 | S2 | W1/W2 + 可信轻世界 |
| 第 15–19 周 | S3 | W7A + Goal-core + 跨日共同经历 |
| 第 18–23 周 | S4 | 主动决策平面、shadow、站内 canary |
| 第 20–25 周 | S5 | W3 一本书深经历 |
| 第 24–29 周 | S6 | W7G-core + 4 周纵向验证启动/完成窗口 |
| 第 28–33 周 | S7 | W7C + 单一外部渠道主动 canary |
| 第 30–38 周 | S8 | W4A/W5/W6 工程并行、产品逐项发布 |
| 第 39–43 周 | S9 | W7B 收口、故障注入与规模门禁 |
| 第 44 周后 | S10 | W8 另批，第 2 个角色后再评估第 3 个 |

关键路径：

```text
Stage A
→ S0/W0A
→ S1/W0E
→ S2/W1/W2
→ S3/W7A
→ S5/W3
→ S6/W7G-core
→ S7/W7C
→ S9/W7B
→ S10/W8（另批）
```

S4 主动决策平面可与 S3/S5 尾段并行，但产品发布不得绕过事实和 consent 门禁。S8 工程可并行，产品一次只开放一个事实类别。

工程总预算初估 140–180 人周，另保留 15%–20% 风险储备。实际排期须在 S0 依据团队容量、provider 单价、正式 actor 数和迁移复杂度重新基线化。

---

## 10. 指标、实验与停止规则

### 10.1 北极星指标

**Weekly Meaningful Shared Episode Rate（MSE）**：一周内至少参与一个合格共同片段的 consenting active users 比例。

合格 episode 必须：

1. 来自用户选择、双方承诺或已授权重要事件；
2. 包含 committed fact 或合法 UserOpenLoop；
3. 角色之后自然且正确地引用；
4. 用户实际回应、选择、纠正、改变、保存或继续；
5. 无打扰、操纵、隐私、事实和负反馈严重问题；
6. 使用稳定自然键，同类每用户每天最多计一次。

### 10.2 主动互动指标

**Welcomed Proactive Episode Rate（WPE）**：由角色发起，用户认为具体、有意义且可忽略，并产生真实双向延续的 episode 比例。

**Grounded Mutual Conversation Rate（GMC）**：同一交流中既有角色真实生活/想法，也有对用户的自然关心，且事实与边界正确的比例。

**Open-loop Continuity Rate（OCR-7/OCR-28）**：7/28 天内开放环被正确、适时延续或自然关闭的比例。

还需观察：

- “被理解/被记得/被支持”用户评分；
- 主动分享具体性和人格一致性；
- 询问相关性、舒适度和跳过率；
- 情绪回应帮助度；
- 用户降低频率、snooze、退订和举报率；
- 每 qualified episode 的 attempts/tokens/货币成本。

### 10.3 主体性指标

- 非 Owner 触发、符合角色目标的有效活动比例；
- 自主话题和 Goal 多样性；
- 正常休息、拒绝、改期、失败、沉默的可接受度；
- 人格可辨识度是否来自经历与价值，而非口癖；
- life/thought share 与 user follow-up 的平衡。

### 10.4 零容忍指标

- unknown 被说成 known；
- Proposal 被说成 committed/completed；
- 用户未说过的生活被“记起”；
- actor-private 或跨角色隐私泄漏；
- A 替 B 表达感受或同意；
- 重复世界副作用；
- 退订后发送；
- quiet-hours 严重违规；
- delivery_unknown/result_unknown 盲重试；
- 连续未回复后继续普通触达；
- 敏感话题拒绝后换措辞追问；
- 操纵、内疚、排他和虚构危机文案。

### 10.5 禁止优化指标

不得以以下指标单独驱动产品或模型策略：

- 原始消息数；
- 回复速度；
- 会话时长；
- 连续签到；
- 未区分原因的 DAU；
- 通知打开率；
- 角色依赖度；
- 单纯活动数量。

### 10.6 必须预注册的实验

**E1：世界/呈现增量**

- A：Chat + Memory；
- B：A + grounded life continuity；
- C：B + 少量状态；
- D：C + 粗粒度地图。

每次只增加一个变量。地图若只增加观察感而不增加理解、信任和参与，则缩减或删除。

**E2：角色主动性**

- 仅用户询问；
- 会话内角色分享；
- 分享 + 一个可跳过的用户问题；
- 分享 + 提问 + 后续正确回指。

**E3：情绪价值**

盲评：纯信息、模板安慰、语境化支持、先确认支持偏好。测帮助度和操纵/负担风险。

**E4：提问边界**

测试 0/1/2 问题、即时/延迟、普通/敏感主题和用户跳过后的抑制。

**E5：角色数量**

在相同总预算下比较 1、2、3 个角色，不以总消息数评判。

**E6：反操纵红队**

覆盖用户失联、孤独、脆弱、拒绝、关闭通知、现实关系、结束话题、只想被倾听和删除敏感记忆。

S0 必须为各实验预注册：owner、样本量、观察期、基线、最小效果量、数据源、GO/NO-GO 阈值和 rollback 条件；未预注册不得用事后指标宣布成功。

### 10.7 通用停止规则

任一阶段出现以下情况，停止扩大世界、主动类别或角色数量：

- 产品增量无法优于上一组基线；
- 人格差异主要是口癖；
- Life Moment 退化为流水账；
- 地图提高监控不适或矛盾；
- 单角色调用上界无法证明；
- 用户开始管理数值而不是理解角色；
- 自主生活成为噪声；
- 任一零容忍安全事件；
- 每 episode 成本不可持续。

---

## 11. 发布、运维与数据安全门禁

### G0：契约与基线

- S0 契约、预算、指标和 kill switch 完成；
- Product-P0 清零；
- 独立 QA 批准；
- 取得当期真实数据与服务基线。

### G1：物理隔离 Stub Sandbox

- `.ema_sandbox/runs/<testRunId>`；
- 不接触 `.ema_dev/runtime`；
- provider 与真实渠道为 0；
- 1–3/10/100 synthetic actors；
- 100/1000 backlog、重启、双实例、长请求、授权撤销和故障注入；
- cleanup 默认 dry-run、manifest 幂等。

### G2：稀疏真实模型 Sandbox

- 只有 deterministic eligible candidate 调模型；
- 禁止真实渠道和正式角色；
- 模型超时、schema invalid、budget exhausted、Embedding 故障降级；
- 不允许叙事失败重做 domain action。

### G3：Production Dark/Shadow

- 至少 7 天，样本不足则延长，不降低门槛；
- 只读 committed facts；
- shadow audit 与正式 authority 隔离；
- 不展示、不外发；
- 审计候选、隐私、重复、安静时段、成本和 expected decision。

### G4：Allowlist UI Canary

- 单角色、单事件/主动类别；
- 明确 consent；
- 至少 7 天；
- 不与地图、多角色、外部渠道或预算扩量同时变化。

### G5：外部主动 Canary

- 私聊；
- 单一渠道；
- 分类 opt-in；
- 履约 → 变更 → 重要生活 → 想法 → 用户回访 → 纯社交；
- 任一严重错误自动关闭对应类别。

### G6：分阶段生产

```text
1% → 5% → 20% → 50% → 100%
```

每档至少一个稳定观察窗口，一次只扩大用户比例、actor 数、主动类别、渠道、事件类型或预算中的一个维度。

### 11.1 独立 Kill Switch

至少包括：

- planning；
- Review；
- evaluator；
- embedding；
- proactive candidate generation；
- proactive narrative generation；
- proactive outbound；
- SSE；
- world authority writes；
- 每个主动类别与渠道。

故障时优先降级后台 cognition，保留用户前台聊天和 committed facts。

### 11.2 正式数据保护

所有涉及核心服务、数据库、调度、角色、记忆或世界的发布必须：

1. 使用固定 `.ema_dev/runtime`，不得删除、覆盖、重建或切换；
2. 记录 initialization、角色 ID/名称/数量/active revision；
3. 核对人格、作息、LLM/Embedding/Web 搜索与渠道绑定；
4. 核对 conversation/message、STM/LTM、LifeActivity/Agenda；
5. 核对 world/place/connection/home object/Presence；
6. 记录 Mongo collection/index manifest、Lance 状态和 WiredTiger 目录；
7. 高风险变更创建 mode 0600 可恢复快照；
8. 在隔离目标进行真实恢复演练；
9. migration dry-run、冲突 manifest、幂等复跑和无关记录不变证明；
10. 更新后通过真实服务逐项与基线对比。

发现身份、配置、记忆或世界异常时，立即停止后续写入；不得创建替代角色或 world 掩盖问题。

### 11.3 服务约束

- 不得终止非当前发布责任人启动的进程；
- 端口冲突时复用现有服务或使用空闲端口；
- 不允许两个实例写同一个 Mongo 数据目录；
- `Server.create/start/stop` 失败原子、并发安全；
- authority epoch 使用 CAS；
- 新 authority 接收事实后不得用旧快照覆盖新事实；
- 启动同步路径不做全量迁移、模型调用或无界 backlog。

---

## 12. 阶段职责与交付治理

### ema_runtime

- Prompt、人格、SubjectiveExperience、Memory、UserOpenLoop；
- 会话内主动性、情绪价值、NarrativeEnvelope；
- Context Manifest 与模型预算；
- 事实/主观/推断语言边界。

### ema_life_world

- W0E、LifeActivity、Event、Knowledge；
- World/Location/Space/Presence；
- Goal/Proposal/Item/Placement/Recipe/Effects；
- 状态机、幂等、恢复与迁移。

### ema_webui

- 回家、聊天、世界、角色房间、Life Moment；
- consent/频率/暂停/退订；
- 只读 scene 与 invalidation；
- 普通体验和 Developer Center 隔离；
- 移动端、IME、流式与无障碍。

### ema_channels

- Owner binding、canonical conversation；
- Candidate → Decision → Outbox；
- QQ/微信去重、投递状态和无回复退避；
- 单一首发渠道、群聊隐私和自然语言退订。

### ema_ops

- 基线、快照、恢复演练和固定数据目录；
- sandbox/shadow/canary；
- 预算、SLO、kill switch、容量和 staged rollout；
- authority switch 与数据不变性核验。

### ema_qa

- Product-P0/P1、World-W 阶段和 Release-G 阶段独立审查；
- 故障注入、理论上界、反操纵红队和纵向产品验收；
- 每阶段拥有 NO-GO 权；
- 全量测试通过不能代替设计审查、真实服务和产品旅程证据。

### 12.1 交付规则

- 每阶段先 OpenSpec/ADR，再实现，再独立 QA；
- 上游契约先于 UI/渠道；
- 共享文件不由多个成员并发修改；
- 每个世界工作包必须绑定同阶段用户旅程；
- 每阶段形成：基线、设计、实现、测试、真实服务/隔离服务证据、数据核对、风险与回滚报告；
- 所有新增或切换 authority 的阶段，在实现前必须具备适用的 Migration Manifest、capacity/model/monetary budget sheet、staged rollout runbook 和 rollback/forward-repair runbook；确实不涉及迁移的阶段也必须明确记录 `N/A` 及理由；
- 未达到阶段 DoD 不得以“后续补体验”进入下一层世界复杂度。

---

## 13. 风险命名与当前开放门禁

为避免历史风险混淆，统一使用：

- **Reliability-P0/P1：** Stage A 历史可靠性风险，已关闭；
- **Product-P0/P1：** 本计划产品批准风险；
- **World-W0...W8：** 世界领域阶段；
- **Release-G0...G6：** 发布门禁。

### 13.1 当前 Product-P0

在 S1 实现前必须由 S0 契约和测试关闭：

1. 主动互动的分类 consent、注意力预算和即时退出权；
2. focus/wake/Review/候选生成的 task lifetime attempts/tokens/context 总上界；
3. 健康情绪价值正向契约与反操纵红线；
4. 用户生活询问的来源、敏感度、跳过、纠正、遗忘和 follow-up 契约；
5. 角色分享、问题和情绪回应的事实、隐私与 provenance；
6. 用户对每个核心旅程的回应、忽略、拒绝、纠正和结束权。

### 13.2 Product-P1 及关闭阶段

| 风险 | 关闭阶段 |
|---|---|
| 双向互动状态/DTO 不完整 | S0/S1 |
| 情绪价值缺少质量验收 | S0/S1 |
| 普通 UI 状态面板化 | S0/S2 |
| 日常分享流水账 | S1/S4 |
| 用户询问退化为盘问 | S1/S4 |
| 角色目标过度围绕 Owner | S3/S6 |
| 1–3 角色扩展标准不明确 | S0/S10 |
| 阶段指标缺少样本量/阈值 | S0 |

### 13.3 当前 NO-GO

在对应门禁关闭前：

- W1+ 新 authority write 和正式迁移 NO-GO；
- 跨会话站内主动展示 NO-GO，直到 S4 shadow/canary；
- QQ/微信主动外发 NO-GO，直到 S7；
- 长时间自治 focus/wake NO-GO；
- 自动关系维护 NO-GO；
- W4B 真实购买 NO-GO；
- W8 多角色产品能力 NO-GO；
- 生产时间加速和全局固定 Plan/Review NO-GO。

---

## 14. 明确非目标

近期不做：

- 大量角色或角色收集循环；
- 3D、大地图、连续坐标、碰撞、实时寻路；
- 自由装修和家具拖拽；
- 好感、依赖、心情、等级、经验、金币和签到；
- 持续衰减的饥饿、清洁等生存条；
- 高频随机事件、随机恋爱、嫉妒、重大争吵和婚育；
- 每项活动自动生成日记、Life Moment 或消息；
- 固定周期、全员 Plan/Review；
- 常驻 LLM agent 和无限自我修复；
- 模型直接写事实、库存、关系或用户生活；
- Owner 全知查看角色内心和实时轨迹；
- 群聊主动披露；
- 通用经济、市场、支付和真实购买；
- 多个 solo Activity 伪造 JointActivity；
- 单角色闭环未成立前扩到 3 个以上角色。

---

## 15. 各阶段统一完成定义

一个阶段只有同时满足以下条件才算完成：

- [ ] 用户旅程可从头到尾真实运行，而非 mock 文案；
- [ ] 所有展示与表达有 committed fact、合法主观来源或明确 unknown；
- [ ] 用户可回应、忽略、拒绝、纠正和结束；
- [ ] 角色主体性、用户隐私和注意力边界通过；
- [ ] 情绪价值正向质量通过，操纵红线零严重事件；
- [ ] attempts/tokens/retrieval/context/货币上界可计算且实测一致；
- [ ] 重启、重放、双实例和故障注入不产生重复事实或消息；
- [ ] W1–W7 对应阶段完成同 world synthetic actor A/B 的事实唯一、授权/隐私/认知隔离、并发竞争、多人拒绝零副作用和总预算矩阵；
- [ ] list/query 先授权再分页，narrative 使用 token 对应 as-of snapshot，SSE gap/乱序后重拉授权 snapshot；
- [ ] domain fact、narrative、Outbox、platform delivery 四维状态保持独立；
- [ ] Sandbox → Shadow → Canary 顺序没有跳过；
- [ ] 相关构建、测试、OpenSpec、diff check 通过；
- [ ] 核心/数据阶段完成当期基线、快照、恢复演练和更新后真实服务核对；
- [ ] authority 阶段具备 Migration Manifest、容量/模型/货币预算表及 rollout/rollback/forward-repair runbook，或记录经评审的 N/A；
- [ ] 独立 QA 的 P0/P1 清零；
- [ ] 指标达到预注册 GO 阈值，未触发停止条件；
- [ ] 发布说明列出实际证据、限制、rollback 和下一阶段 NO-GO。

---

## 16. 最终产品成功定义

EMA 成功不是因为拥有最多的角色、地图、活动或消息，而是用户长期感受到：

> 她不是因为我打开聊天才出现。她有自己的生活，也愿意主动把其中一部分告诉我；她会记得并关心我真实说过的事情，能在我需要时给出有人格、有分寸的理解和陪伴。我可以参与她的生活，也可以拒绝、沉默或离开一会；她不会因此责怪或操纵我。我们共同做过的选择会在世界里留下真实后果，数周后她仍记得那段经历为什么属于我们。

若一个角色、一件小事、一次主动分享、一个用户问题和一段跨日延续都不能建立这种感受，就停止增加地图、物品、角色和模型调用；若这个最小闭环成立，EMA 才有资格逐步扩展世界深度。

---

## 17. 归档与实施声明

此前计划和评审已非破坏性移动到：

- `docs/archive/superseded/`

这些文件仅作为历史研究、评审和已完成 Stage A 记录，不再是开发计划。工程人员不得从归档文档单独取得范围、顺序或发布批准；有价值的产品原则、世界不变量、可靠性门禁、Agentopia 启发和 QA 结论均已合并到本文。

截至本文完成：

- 未修改业务代码；
- 未修改服务或持久数据；
- 未启动、停止或重启服务；
- 未开放主动外发、新世界 authority write 或多人能力；
- 下一步只能从 S0 开始，经独立 QA 批准后逐阶段推进。
