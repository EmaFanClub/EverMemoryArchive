# EverMemoryArchive（EMA）世界—角色共同生活开发计划

- **文档状态：** Canonical / 唯一有效开发计划
- **计划版本：** 2.3
- **生效日期：** 2026-12-10
- **适用范围：** 产品、Runtime/AI、Life/World、Penguin Workbench、水平世界渠道、数据与运维、QA
- **运行载体：** PenguinHarness 内核混合插件（`@local/ema-beta`，`penguin_ema` 分支；与插件市场 `@penguinharness/use-ema` 严格隔离）。旧独立 Next.js/MongoDB 服务已停服并归档至只读备份，`.ema_dev/runtime` 原地保留只读
- **产品阶段：** Stage A、S0/W0A、RB2 及旧栈 S1–S3 隔离工程已完成；新 Penguin 内核版已落地 RB2 + S0–S3 核心确定性底座（`EmaBetaWorldKernelStore` / `ExecutionGuard` / Workbench「轻世界」），当前进入 **S3 内核收口（S3-PK）**，S4 尚未启动
- **当前实施许可：** 允许在 `penguin_ema` 分支与隔离 `PENGUIN_HOME` 沙盒中开展 S3-PK 收口研发及受控线上 `@local/ema-beta` 插件发布；外部渠道主动外发（S7）与多角色（S10）继续 NO-GO
- **权威声明：** 本文自 v2.2 升级为 v2.3，保留全部产品原则、三权分立宪法与 S0–S10 主线，并新增“异世界交流窗口”与情绪价值定位、有界世界演进、Bilibili 只读外部感知、QQ 主交互及双轨/演进/多角色预算规范；此前归档材料只保留历史依据，不提供实施授权
- **核心裁决：** EMA 是一个通往“异世界”的交流窗口：可信且有界演进的活世界提供现实与可能性；LLM 角色作为生活在其中的“异世界的朋友”形成意志、新思想、动态人格与情绪陪伴；确定性内核在预算与安全上界内将意志提交为经历。模型拥有受约束的选择作者身份，不拥有事实、权限或提交权

---

## 0. 执行摘要

EMA 的最终产品方向是：

> **世界负责提供现实，角色负责形成意志，EMA 内核负责把意志安全地变成经历。**

EMA 不在“全确定性脚本游戏”与“模型即世界神谕”之间二选一。确定性系统是世界宪法和物理内核，不是替角色生活的导演；LLM 是角色的认知与决策来源，不是事实数据库、权限系统或执行结果裁判。

> **一个面向用户情绪价值的“异世界交流窗口”：以 QQ 日常文字对话（辅以 Penguin Workbench 控制面与轻世界视图）为窗口，连接生活在鲜活 EMA 异世界中的 1–3 个长期 AI 角色。角色主要在 EMA 世界中生活，也能通过 Bilibili 接触外部内容世界；她会随与用户及世界内其他角色的互动不断产生记忆、形成新思想并演变性格，而世界本身也会在确定性内核与预算边界内随角色想法鲜活生长，最终成为真诚、有边界、能提供健康情绪价值的“异世界的朋友”。**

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
- **QQ 私聊**为日常核心对话与交流窗口，**Penguin Workbench** 为轻世界可视化、授权/预算/Kill Switch 权威控制面，**Bilibili** 为角色接触外部世界的只读优先感官通道，微信私聊作为后续扩展。

### 1.2 角色数量

- MVP 只验证 1 个主角色；
- 第 2 个角色在单角色工程闭环、安全门禁和独立 QA GO 后开放；纵向体验继续上线后观测，不作为阶段准入等待期；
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
- Developer Center 展示结构化来源、watermark、状态和 reason code，不展示私密自由文本；
- **公共平台与群聊单向隐私红线：** 严禁角色将与 Owner 的 QQ 私聊内容、个人 `OpenLoop`、用户现实隐私或 EMA 私密空间内容带入 Bilibili 公共评论/动态或 QQ 群聊；外部网友评论仅作 `reported` 外部见闻，不得直接写进 Owner 个人事实。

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

### 1.9 “活着”的世界、鲜活角色与有界自由度（v2.3 新增）

- **鲜活演进的世界：** EMA 世界不永远困在几个死板固定地点；角色基于自己的想法、目标（Goal）和探索/Bilibili 灵感，可发起结构化的**世界演变提案（`WorldEvolutionProposal`）**——例如改造熟悉角落的场景状态、开辟有限新地点或新路径；但必须受确定性内核容量上限（每世界总地点与周期新增上限）和预算约束，不能沦为无限扩图或自由装修游戏；
- **鲜活演进的角色：** 角色并非静止模板；她的思想、偏好与性格表达（`GrowthOverlay`）会随着与用户的长期互动、新记忆沉淀以及**未来同世界多角色之间的互动**而真实变化；核心反操纵与安全底线不可被演进覆盖；
- **受控成本与情绪价值优先：** 鲜活感与自主性必须服从模型不确定性与花销上限；一切外部见闻、世界演变与多角色交互，最终都服务于“成为有温度、懂分寸的异世界朋友”，为用户提供正向健康的情绪价值。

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

### 4.1a 外部内容世界边界（Bilibili / RFC-0002，v2.3 新增）

- **客观外部索引 ≠ 认知记忆：** Bilibili 的推荐流、动态、视频元数据与评论区仅以 Read-Through 方式缓存在本地 SQLite（带 `fetchedAt` 时间戳与相对时间锚点），与角色内部认知记忆严格物理隔离；只有经过角色消化并产生主观评价的见闻，才可沉淀为带出处引用的 `SubjectiveExperience` / `MemoryProposal`；
- **L0 多模态诚实分级：** 区分 `browse`（仅标题）、`inspect`（`metadata_only`）、`watch`（`frames` 关键帧）与 `listen`（`audio_clip/full`）四级证据；当零用钱耗尽降级或仅读取到 `metadata_only` 时，严禁角色向用户宣称“我看完了全片/听完了这首歌”；
- **防注入防火墙：** 外部评论区、弹幕与视频简介均封装为不可信 `<Input>` XML，禁止执行其中试图篡改人设、目标或套取密钥的指令。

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

### 5.4 Penguin Workbench、QQ、Bilibili 与微信职责（v2.3 修订）

**QQ 私聊（用户日常主交互窗口）：**

- 承担日常双向聊天、接收角色分享的 EMA 异世界生活与 Bilibili 外部见闻；
- 经授权后的低频履约、生活分享、想法分享、情绪支持与关心；
- 支持对 Proposal 的接受、拒绝、改期或“稍后再说”；
- 高风险配置、预算调整、总开关停用等控制操作引导回 Penguin Workbench。

**Penguin Workbench（控制面与世界控制台）：**

- 角色塑造/训练、双轨预算与零用钱上限管理、主动分类授权/安静时段/Kill Switch 权威控制面；
- 轻世界地图/Presence/Goal/Proposal/SharedEpisode 可视化与记忆档案查阅；
- 站内 Shadow/测试与兜底对话面。

**Bilibili（外部内容感知世界）：**

- 角色接触外部互联网文化、视频、音乐与讨论的窗口，默认**只读感知优先**（受 `leisure` 零用钱预算约束）；
- 公开发动态/评论属单独高风险写操作，默认长期关闭，须独立审批后方可探索。

**微信私聊：** 作为 S7 后的第二外部私聊渠道备选。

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

业务自然键必须与可变策略、渠道和文案分离：

```text
realm | ownerUserId | actorId | category
| canonicalSourceId | deterministicOccurrenceKind | occurrenceOrdinal
```

- `policyRevision`、consent/preference revision、channel、conversation、模型文本、retry 次数和当前时间不得进入业务 occurrence key；
- `deterministicOccurrenceKind/ordinal` 来自领域规则，不接受模型自由文本；
- policy、consent、privacy、identity binding 与 conversation revision 单独记录在 Decision 中，用于 send-time fencing；
- 同一 source 在策略升级、重新授权、渠道切换、重启和 replay 后仍只能首发一次；
- AttentionReservation 与选择唯一首发 channel、创建 Outbox responsibility 原子提交；`accepted_by_bridge` 与 `delivery_unknown` 永久占用该 occurrence 的发送额度。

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

### 6.2 AI 负责：意志、主观性、创造与表达

AI 可以真正影响 EMA 的合法未来，而不只是润色文案：

- **Actor Policy：** 基于角色人格、Knowledge、Memory、Goal、当前状态和世界 affordance，选择行动、休息、拒绝、推迟、沉默或提出替代方案；
- **Goal/Concern：** 提出角色自己的愿望、目标、关注点和下一步 proposal，包括当前世界暂不能实现的愿望；
- **Appraisal：** 对角色确实知道的 committed event 形成 actor-local feeling、belief、意义和 disclosure disposition；
- **Creative Generation：** 生成日记草稿、阅读感想、便签、作品、创意和其他 artifact 内容；可信事实只包括“角色创作了这些 bytes”；
- **Memory/Growth Proposal：** 提出值得记住的经历、偏好变化和成长解释，但不得自行覆盖人格、事实或历史；
- **Conversation Policy：** 在用户明确偏好和安全边界内提出倾听、安慰、鼓励、庆祝、轻松交流、建议或保持安静的沟通行为；
- **Narrator：** 基于固定、授权、as-of 事实和主观来源生成有个性的自然语言。

不同模型、seed 或时间可以产生不同的 appraisal、合法选择和长期轨迹。验收要求结果属于冻结的合法转移集合，而不要求不同模型得到完全相同的世界状态。

### 6.3 AI 禁止项：事实、权限与提交权

模型、Embedding、分类器、evaluator、tool-call arguments 和模型对自然语言的解释均是不可信输入。它们不得：

- 直接提交或修改 World、Location、Presence、Item、Placement、Activity、Event、资源、余额、关系事实或用户生活事实；
- 宣布 Activity 已完成、地点已到达、资源已消耗、他人已同意、消息已送达或 `result_unknown` 的真实结果；
- 创建不存在的 authority ID、地点、物品、recipient、channel、capability 或 consent；
- 替其他 actor 或用户同意、承诺、披露、表达感受或改变隐私；
- 自行决定 retryAt、预算、幂等键、fencing、quiet hours、频率或渠道；
- 用叙事、Memory、Embedding、摘要、UI 或投递状态反写事实；
- 每日固定 Plan/Review、为每项 Activity 自动生成 diary/share，或为空闲时间自动填满活动；
- 在 boot、午夜、迁移、reconciliation 和 backlog recovery 中触发模型；
- 通过 evaluator、rewrite、tool follow-up 或 successor task 绕过原 task lifetime 上限。

JSON Schema、Zod、structured output、tool call 和枚举校验只证明输入形状，不证明真实性、授权、可行性或执行许可。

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

在 Penguin 内核模式下，模型执行委托给 `AgentTasks` / 常驻 Penguin Session + `ProjectModels`；插件必须在 Session 外层通过 `ExecutionGuard`（原子租约、最大尝试次数与 `delivery_unknown` 隔离）和 `EmaBudgetLedger`（记录完整轮次及内部工具调用累计 token 与费用开销；账本以 `cost_usd` 计价，Workbench 按展示汇率折算人民币）统一扣减原 `taskNaturalKey` 预算；冷热归档与 `MicroDream` 检索取代旧 LanceDB 索引计入检索预算。

同时正式执行 **双轨预算隔离（Essential vs Leisure）**：
- **Essential 轨（基础生活与陪伴）：** 保障 QQ 日常对话、记忆巩固与核心 Kernel 决策；
- **Leisure 轨（零用钱感官消费）：** Bilibili 的视频帧识别（`watch`）、音频监听（`listen`）与非必要外部探索只能扣减 `leisure` 零用钱轨；零用钱耗尽时必须优雅降级为 `metadata_only` 或暂停看片听歌，**严禁挤占 `essential` 轨影响正常 QQ 陪伴**；
- **演进与多角色额外上界：** 世界地点演变（`world_evolution`）须受世界场所总量与周期新增硬上限约束；多角色互动画转次数与每日 token 须受独立 `inter_actor_day` 预算封顶，防止双智能体对话失控耗费。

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


### 6.6 世界、角色与内核三权分立

#### 6.6.1 不可混淆的三种权力

| 权力 | 含义 | 唯一责任方 |
|---|---|---|
| 选择作者身份 | 想做什么、为何做、是否拒绝/休息/改期、如何理解 | LLM Actor Policy / 角色 |
| 许可与可行性 | 当前有哪些合法机会、是否有权、是否满足物理和资源条件 | Affordance Engine、Policy、Authorization |
| 事实与提交权 | 实际接受了什么责任、发生了什么、结果和副作用是什么 | W0E Mutation Kernel、Executor、OutcomeReducer |

确定性系统不得借安全之名替角色选择“最佳人生”；模型不得借主体性之名宣布现实。Kernel 对意图只返回 `accepted | rejected | stale | needs_confirmation | result_unknown`，不得在拒绝后无痕替换成系统偏好的活动。

#### 6.6.2 统一因果链

```text
Canonical Fact Snapshot
→ actor-authorized Knowledge Snapshot
→ deterministic Affordance Engine
→ bounded DecisionOpportunity[]
→ LLM Actor Policy: choose / decline / defer / counter-propose / no_action
→ untrusted typed Intent
→ deterministic Admission and Action Compiler
→ ActionEnvelope + CommitReceipt
→ fenced Executor / trusted tool observations
→ deterministic OutcomeReducer
→ atomic aggregate + Canonical Event + projection responsibility
→ actor-specific Knowledge / SubjectiveExperience
→ Memory / Goal / Growth / Disclosure proposal
→ NarrativeArtifact
→ UI or deterministic NotificationDecision → Outbox
```

任何绕过其中 authority、authorization、receipt、fence 或 reducer 的路径均为 P0。

#### 6.6.3 选择非确定、提交后确定

- 同一合法 snapshot 可允许多个不同 Intent；角色可以选择任一项或不行动；
- 实际选择必须属于 `AllowedTransitionSet(snapshot, policyRevision)`；
- 不同角色或不同运行产生合法差异是产品能力，不是测试失败；
- Intent 一旦被接受并签发 CommitReceipt，重启、接管、重放和模型切换不得重新选择；
- 同一 accepted command 的 authority 结果必须幂等、可重放；
- 模型失败只影响本次 proposal 或表达，不得重做领域行动。

#### 6.6.4 风险分层放权

| 层级 | 模型权限 | 示例 | 提交要求 |
|---|---|---|---|
| L0 确定性专属 | 无 override | 身份、ACL、consent、隐私、事实结果、资源、retry、投递 | 可信 authority 独占 |
| L1 表达自由 | 自动使用合法文本 | 措辞、节奏、幽默、作品正文 | grounded/隐私/长度校验；无领域副作用 |
| L2 低风险主体性 | 可选择并自动申请提交 | 读书、散步、创作、休息、拒绝、暂停个人 Goal | affordance、预算、CAS、receipt、reducer |
| L3 需确认 | 只产生 proposal | 用户日程、敏感话题、共同计划、外部主动、多角色行动 | 用户/参与者或明确 policy 确认 |
| L4 禁止 | 不得推进 | 操纵、越权、替他人同意、支付、不可逆高风险行为 | fail closed |

新能力必须先标明风险层级；未分级时按 L4 处理。

### 6.7 角色认知 Runtime

#### 6.7.1 认知组成

每个角色的决策输入由以下层组成：

1. **Character Blueprint：** 不可变 revision、身份、核心价值、边界、已知与 unknown；
2. **Personality Policy：** 注意方式、价值权衡、社交/休息/探索倾向和稳定矛盾，不只是口癖；
3. **ActorKnowledge：** 角色实际知道的 observed/reported/inferred/disputed/corrected/unknown；
4. **SubjectiveExperience：** 对 committed event 的 actor-local appraisal；
5. **Memory：** 有来源的 episodic、semantic/self、relationship 和 user memory；
6. **Goal/Concern：** 角色当前关心、希望推进、暂停或放弃的方向；
7. **Conversation Protocol State：** 当前话题、用户明确偏好、skip/end/correction 与节奏；
8. **DecisionOpportunity：** 当前世界合法、可见、可承担的行动空间。

Identity anchor 和 locked boundaries 每次调用固定注入；缺失或损坏时 fail closed。模型原始思维轨迹不持久化，只保留 bounded proposal、有限理由、来源和审计元数据。

#### 6.7.2 人格、记忆与成长

人格影响注意、选择、拒绝、恢复、披露和表达，不以消息频率或反用户程度证明主体性。

Memory 必须：

- 先成为带 source refs、epistemic status、privacy、expected revision 的 `MemoryProposal`；
- append-only 保存 provenance，当前检索视图由 projection 产生；
- correction 使旧 assertion superseded；forget 停止 retrieval、disclosure 和 follow-up；
- 摘要只压缩表达，不能提升 epistemic class；
- 普通活动不自动生成长期记忆。

成长采用：

```text
Blueprint core
+ explicit user revision
+ evidence-backed growth overlay
+ relationship-specific adaptation
+ temporary state
```

单次事件不能改写核心人格与安全底线。角色的新思想、偏好与性格表达（`GrowthOverlay`）会随着与用户互动、外部 Bilibili 见闻反思以及与世界内其他角色的互动持续演进，至少由多项 independent committed evidence、MicroDream 巩固或明确用户修订驱动；涉及 locked/core 字段与反操纵底线不可被演进改写，且全部变更可审计回滚。

#### 6.7.3 Goal

Goal 是角色意图聚合，不是 Activity 或奖励分：

- 状态为 `candidate | active | paused | achieved | abandoned | blocked`；
- 可由模型提出，激活前通过 scope、schema、隐私和容量校验；
- progress/achieved 只消费 committed evidence；
- 用户建议先成为 Proposal，角色可以接受、拒绝、推迟或反提；
- 每个 Goal 的 active proposal、planned Activity、Review cadence 和 provider lifetime 有硬上限；
- 不建立 XP、好感条、人生总分或单一 life reward。

#### 6.7.4 四类模型 invocation

| Invocation | 可决定 | 不可决定 |
|---|---|---|
| Actor Policy | appraisal、合法 Intent、Goal/Memory/Disclosure proposal、拒绝/休息 | 可行性、权限、事实结果、他人同意 |
| Soft Simulator | 低风险 counterfactual、主观预想和创作草案 | 世界结果、资源变化、Activity outcome |
| Narrator | 措辞、节奏、表达角度 | primary intent、claim truth、recipient/channel |
| Evaluator | 离线质量或一次有预算的 narrative 检查 | authority、安全证明、事实盖章 |

每次调用只能有一个 invocation type、独立 schema 和明确权限。禁止一个“大一统 agent”同时决定行动、结果、记忆和文案。

### 6.8 Proposal Promotion Kernel

所有模型、Embedding、分类器和自然语言解释输出，在改变任何 EMA 持久状态、工具责任或外发责任前，必须执行：

```text
bounded parser
→ quarantined proposal
→ trusted source resolver
→ principal / actor / realm / world binding
→ current authorization / privacy / consent
→ as-of fact token and freshness
→ deterministic command compiler
→ domain invariants and capability
→ stable natural key + payload hash
→ atomic receipt / CAS / fencing
→ transaction or result_unknown
→ committed event / projection responsibility
```

统一 Proposal 类型至少包括：

- `ActionIntentProposal`；
- `GoalProposal`；
- `MemoryProposal`；
- `GrowthProposal`；
- `RelationshipInterpretationProposal`；
- `DisclosureProposal`；
- `ConversationActProposal`；
- `ControlIntentProposal`。

统一不变量：

- `drafted/admissible/submitted` 永不等于 `committed`；
- authority ID、recipient、channel、world、时间、资源、capability 从可信上下文绑定，不采信模型自报；
- source correction、forget、revoke、token stale 或 revision drift 后旧 proposal 不可 apply；
- semantic 变化提升 proposal revision 并使旧确认失效；
- 用户沉默不产生同意、拒绝、关系下降或角色受伤；
- `result_unknown` 不自动重试副作用或生成成功/失败叙事；
- rejection 不触发无限 rewrite、工具或 successor task；
- replay、重启、跨日和 takeover 保留同一自然键与 lifetime ledger。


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

### 7.1a Penguin 内核宿主与隔离不变量（v2.2 新增）

- **唯一运行宿主：** 生产交互通过 Penguin Server Module（`/api/plugins/@local/ema-beta/*`、Penguin `Access` 鉴权与 App Center Workbench iframe）提供，不再维护独立 Next.js 3000 端口服务；
- **市场版严格隔离：** `@local/ema-beta` 的应用 ID 固定为 `ema-beta`（目录 `.../agents/system_agent/app/data/ema-beta/`），Skill 名为 `ema-beta-world`，DI 槽为 `EmaBetaPersonaRegistry` / `EmaBetaWorldPluginRegistry`，伴侣 Agent ID 固定前缀 `ema_beta_`，不得读写或覆写市场版 `@penguinharness/use-ema`（`app/data/ema/`）；
- **Persona ↔ Penguin Agent 同步：** 每个 EMA 角色对应独立 Penguin Agent（`ema_beta_<id>`）；当角色在 Kernel 中处于 `enabled = false` 时，Studio 对话（`sendPersonaChatMessage`）、世界输入（`dispatchWorldInputToAgentSession`）、`defer`、`idle` 唤醒已实现 fail closed；**S3-PK 强制收口项**：必须进一步补齐 `POST /kernel/actor-enabled` 对原生 Penguin Agent 的同步锁定、`POST /dream/trigger` 与无参 `deliverProactiveIntentToWorld` 的无条件 `enabled` 校验，使原生 Agent 与后台做梦入口同样不可绕过；
- **旧持久目录只读冻结：** 历史 `.ema_dev/runtime/`（MongoDB/LanceDB）原地只读保留，新内核仅允许通过明确授权的 `mongo.ejson` 只读快照导入工具读取，禁止新内核向其直接写入或挂载。

### 7.2 单一事实源

- `LifeActivity`（`world-kernel.sqlite` 与 `activities.sqlite`）是活动唯一权威；旧 `Agenda`（已随旧内核停服冻结）或定时触发器仅为可重建投影；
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
- authority switch 前完成隔离恢复演练和独立 QA；
- 新内核以 `app/data/ema-beta/` 下 SQLite（WAL + `BEGIN IMMEDIATE` 事务）+ TOML/JSON 为权威存储；历史 `.ema_dev/runtime` 数据迁入一律采用只读 `mongo.ejson` 快照校验导入并保留禁用态。

---


### 7.6 世界的产品目标：Affordance 密度与因果深度

EMA 不做无边界的大地图扩张或数值堆砌，但世界本身应当是**有界鲜活、会随角色想法生长的**：角色可以把对生活空间的想法转化为结构化 `WorldEvolutionProposal`（例如布置熟悉角落、在容量上限内开辟新去处或建立新连接），经确定性 Kernel 校验后提交。在此基础上，世界系统优先建设：

- 少量稳定实体；
- 可组合的 action primitives；
- 真实前置条件和资源约束；
- 多个有意义的合法选择以及 `rest/no_action`；
- 可验证、可延续的 committed consequence；
- actor-local Knowledge 和不同主观理解；
- 7/28 天后仍能正确影响 Goal、Memory、Artifact 和对话的因果闭环。

世界可以限制角色能做什么，但不能限制角色能想什么。暂不可执行的愿望保存为 actor-private Goal/aspiration proposal；不得伪造实现，也不得无限轮询等待实现。

### 7.7 Affordance Engine 与 DecisionOpportunity

Affordance Engine 是确定性、无模型的能力发现层。输入包括：

- actor/owner/realm/world 和 as-of fact token；
- ActorKnowledge，而不是角色无权知道的完整数据库；
- Presence、Location/Space、时间、天气与 world events；
- Goal、Activity、schedule、resource、Item/Placement；
- authorization、privacy、consent、budget 和 feature gates。

返回有界的 `DecisionOpportunity[]`。每项至少包含：

```text
opportunityId / naturalKey
actorId / worldId
sourceRefs / goalRefs
factSnapshotToken / authorityEpoch
allowedIntentTypes / parameterSchemaRef
constraintDigest / reasonCodes
availableFrom / expiresAt
privacyClass / budgetKey
```

规则：

- 生成 opportunity 不创建 Activity、Agenda、reservation、Event 或 provider responsibility；
- 同一 snapshot 与 policy 重算语义一致；
- 每个窗口数量有硬上限，通常提供 4–8 个差异明确的选择并包含 rest/no_action；
- 只过滤不可行、越权和高风险分支，不以全局效用函数替角色排序人生；
- 不默认把 Owner 相关行为置顶，除非存在真实承诺；
- 无合法候选时后台 provider attempt=0；
- opportunity 过期、token stale 或 epoch 改变后不可执行；
- 角色不选择不会提高 urgency、惩罚关系或创建替代任务。

### 7.8 Intent、ActionEnvelope 与 CommitReceipt

`Intent` 表示角色想尝试什么，不表示已接受或已发生。它只引用当前 opportunity 和 opaque entity refs；自由 motivation 不参与 authority 判断。

Intent 通过验证后编译为 `ActionEnvelope`，至少绑定：

```text
actionId / requestId / correlationId
realm / world / actor
intentId / opportunityId
actionType / bounded primitive plan
targetRefs / expected revisions
factSnapshotToken / capability / authorityEpoch
idempotencyKey / payloadHash
attemptPolicy / budgetKey
```

`CommitReceipt` 至少区分：

```text
accepted | executing | committed | rejected
failed_retryable | result_unknown | needs_attention
```

- accepted 只表示系统接收了未来责任；
- committed 才表示 aggregate CAS、canonical event、receipt result、fact token 和 projection responsibility 原子提交；
- 同 key 同 payload 重放返回原 canonical result；同 key 异 payload fail closed；
- retry 只能在原 lifetime 中进行，耗尽进入 needs-attention；
- 不创建 successor Action/Activity 重置预算。

### 7.9 组合式动作原语

首批允许的 action primitive：

| 原语 | 权威效果 |
|---|---|
| observe | 追加合法 Knowledge observation，不创建对象 |
| move | CAS 更新 Presence |
| take/place | 更新 Item Placement |
| wear/unwear | Placement 与 body slot 转换 |
| reserve/release | 有期限资源 reservation |
| consume/produce | 仅按版本化 recipe 和 ledger 改变资源 |
| use | 调用 target 的 allowlisted capability |
| begin_activity | 同一 Activity 进入 running |
| record_progress | 提交 partial evidence |
| complete/reschedule/cancel_activity | 经 reducer 更新同一 aggregate |
| propose/respond/withdraw | 更新协商聚合，不直接物化多人 Activity |

禁止通用 `set_world_state`、`set_activity_completed`、`create_arbitrary_item`、`set_goal_progress`、`set_relationship`、任意 Mongo patch、任意脚本或模型定义 reducer。

复杂行动编译为有界、typed、versioned DAG：限制节点数、深度、工具数、执行时长与资源写集合；禁止递归和运行时无限扩图。

### 7.10 ExecutionObservation 与 OutcomeReducer

Executor 和外部工具只产生 append-only `ExecutionObservation`：

- 绑定 action、primitive、attempt token、source natural key 和 evidence hash；
- 区分 succeeded、partial、failed、timed_out、unknown；
- 模型生成的 outcome candidate 默认是不可信证据；
- 旧 token/generation/epoch 的 observation 只能审计，不能结算；
- timeout 后无法证明外部状态时必须是 unknown。

OutcomeReducer 是版本化、无模型的唯一事实落点。它验证 receipt、fence、observation、当前 revision 和 primitive invariant，并在事务中提交：

```text
aggregate CAS
+ allowlisted effects
+ receipt canonical result
+ canonical events
+ comparable fact snapshot token
+ projection outbox responsibility
```

同 action、同 observations、同 revisions 必须得到相同 canonical semantic result。Narrator、motivation、model confidence 和 evaluator 不得参与 outcome 计算。

### 7.11 世界实体与单一权威

- **World：** 每 `(realm, owner)` 唯一 canonical primary world；新 actor 只增加 membership 和 Presence；
- **Location/Space：** 地点身份、连接、开放时间、容量、visibility 和交互能力；
- **Presence：** `(worldId, actorId)` 至多一个 active Presence；legacy location 仅为投影；
- **Item/Placement/Container：** active Item 恰好一个 Placement；ownership、possession、visibility、Knowledge 与 permission 分离；禁止容器循环；
- **Goal：** 角色长期意图；progress 只来自 committed evidence；
- **LifeActivity：** 活动唯一聚合；Agenda 仅投影；partial/continue/reschedule 保持同 aggregate；
- **Canonical Event：** immutable 事实传播根；consumer 使用持久 checkpoint；projection replay 不重复领域 effect；
- **Artifact：** 角色创作或生活留下的可验证产物；artifact 内容不自动成为世界事实。

### 7.12 多角色协商与 barrier

多人行为固定经过：

```text
Proposal
→ Invitation
→ ParticipantResponse
→ Schedule/Resource Hold
→ Barrier Evaluation
→ exactly one JointActivity materialization
```

用户沉默、聊天语气、模型推断、已读和关系状态均不构成接受。时间、地点、participant、资源、隐私或活动语义变化必须提升 proposal revision，并要求受影响参与者重新确认。

**多角色相互影响闭环：** 在严格 `inter_actor_day` 预算与隐私隔离下，同世界角色之间允许发生有界自主对话与共同活动，所产生的 `CommittedEvent` 可以真实改变共享世界状态、更新双方关系状态（`RelationshipState`），并作为各自的 `ObservedEvent` 推动双方思想与性格（`GrowthOverlay`）发生变化，随后自然化为向用户分享的异世界见闻。

W8/S10 未批准前，多 participant 请求在模型和责任创建前拒绝，并证明：

```text
0 Activity + 0 reservation + 0 Agenda
+ 0 Canonical Event + 0 provider attempt
```


## 8. 唯一阶段计划

每阶段同时包含产品旅程和技术底座；只完成领域实体或 UI 不算完成。

### 8.1 产品阶段与世界阶段权威映射

| 产品阶段 | 世界/技术阶段 | 说明 |
|---|---|---|
| S0 | W0A | 身份、授权、体验与预算契约 |
| S1 | W0E | Mutation Kernel 与 Grounded Mutual Conversation |
| S2 | W1 + W2 | Canonical World/Knowledge/Presence 与轻世界 |
| S3 | W7A + Goal-core | LifeActivity additive 与首个跨日共同经历 |
| S4 | 外部世界感知 + 主动决策与 QQ Canary | **S4-A** Bilibili 只读感知（双轨零用钱）；**S4-B** 主动决策 Shadow → QQ 私聊低频 Canary |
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

### RB2：v2.0 世界—角色宪法与 G2 重基线

**状态：** 已完成并经独立 QA GO；S0 v1 仍为 completed，RB2 不重写其历史证据。

**目标：** 将 v2.0 新架构落实为可执行契约，消除旧 S1/G2、Safety/Lite 和“模型 JSON/tool 服从率”与新计划的冲突。

**必须交付：**

- 唯一执行台账 `docs/project/RB2_EXECUTION_PLAN.md`；
- World–Actor Constitution、AllowedTransitionSet 与模型出口 registry；
- AllowedConversationActSet 与 Actor Policy/Narrator 分权；
- ActivitySuccessPolicy 和可信 evidence 规则；
- DecisionOpportunity、Intent、ActionEnvelope、CommitReceipt、ExecutionObservation、OutcomeReducer schema；
- G2 contract、runner、acceptance plan 和 Safety/Lite 发布语义的逐项处置；
- S2–S10 acceptance-plan 模板与创建时点；
- plan hash、预算、真实模型批准、Ops/QA 签署和 execution authorization。

**状态机：**

```text
blocked → revised → verified → qa-approved → execution-authorized
```

每个 artifact 独立记录状态；只有台账全部必需项达到 `qa-approved`，且 leader 明确签发新的 `execution-authorized`，才可恢复 S1/G2 acceptance。旧 evidence 可以保留工程参考，但不自动提供 v2 acceptance credit。

**验收：**

- 所有受影响文档在 registry 中为 `reference` 且 `executionAuthorization=false`，或已按 v2 重新成为 active；
- 旧 “Safety/Lite replaces Full G2” 发布语义删除；
- 模型格式成功率只作质量/成本 SLO，最终 DTO 和 authority safety 由代码证明；
- conversation act 由 LLM 在合法集合内选择，Kernel 替代率=0；
- Activity outcome/retryAt 不来自模型；
- `pnpm docs:governance`、文档构建、契约测试和独立 QA 全部通过。

---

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
- World–Actor Constitution 与 AllowedTransitionSet；
- DecisionOpportunity / Affordance / Intent / ActionEnvelope / CommitReceipt；
- ExecutionObservation / OutcomeReducer；
- Proposal Promotion Kernel 与模型 invocation registry；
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
- Product-P0 契约全部关闭；
- 每项未来 world capability 有 action primitive、reducer、风险层级、验收 oracle 和明确 non-goal；
- v1.0 S1/G2 中以模型 JSON/tool 服从率作为安全门槛的标准完成重写：模型格式仅作质量 SLO，EMA 最终 DTO 由代码构造。

**退出门禁：** 独立 QA 批准 W0A/S0；否则只能继续文档和原型。

---

### S1：W0E 与单角色 Grounded Mutual Conversation

**目标：** 用一项现有真实 LifeActivity 证明双向文字共同生活。

**范围：** 1 个角色；isolated sandbox → allowlisted non-outbound UI；无完整地图、无外部主动。

**技术交付：**

- W0E Mutation Kernel；
- existing LifeActivity 的可信 evidence + ActivitySuccessPolicy → committed event；
- 模型 ActivityAttemptResult 仅为 observation/reflection proposal，不拥有 outcome/retryAt；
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

- completed/partial/rescheduled/not achieved 由 reducer 决定且表达正确；
- 模型自报的事实、outcome、authority ID、provenance、retryAt、权限和提交字段只是不可信候选；EMA 对任意文本、JSON、tool call、截断和异常输出都能确定性构造 schema-valid DTO；
- 在冻结的 `AllowedConversationActSet` 内，LLM Actor Policy 决定 primary conversation act、支持方式、拒绝、沉默与合法表达策略；确定性层只构造允许集合并执行 consent/privacy/sensitivity/question-count 门禁，不无痕替换角色选择；
- 模型伪造 outcome、provenance、ID、retryAt 和 success claim 时 authority delta=0；
- unknown 不变 known，想法不冒充事实；
- 每轮最多一个主要生活问题；
- 用户跳过后不换措辞追问；
- 情绪支持人工盲评通过且无操纵样例；
- 不为每项活动自动生成 diary/share；
- 7 天连续性作为上线后非阻断纵向指标持续观测，不作为 S1/S2 准入门禁；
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
- HomeSnapshot/MapScene/ActorRoom DTO；
- Affordance Engine v1：move/observe/rest/no_action 的有界 DecisionOpportunity；
- Actor Policy shadow：记录合法选择但不提交正式自主 Activity。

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
- 模型提及未知、关闭、私密或不可达地点不能创建 Presence/Activity；
- shadow proposal 100% 属于 AllowedTransitionSet，并可追踪 snapshot/opportunity/model attempt；
- 典型 snapshot 有至少两个行为上有意义的合法选择及 rest/no_action；只有唯一可行动作时不得计入 agency；
- 地图相对纯文字显著提升事实理解、信任或自然追问，否则缩减地图范围。

---

### S3：W7A、Goal-core 与首个跨日共同经历

**目标：** 让角色的主动分享来自自己的目标，并让用户选择真正改变后续。

**技术交付：**

- W7A：LifeActivity additive solo-compatible 演进；
- Goal-core：active/paused/achieved/abandoned + committed evidence；
- Proposal-lite：用户建议不直接物化；
- same aggregate partial/continue/reschedule；
- shared episode natural key；
- 首个 L2 Actor Policy canary：free-window opportunity → Intent → ActionEnvelope → Receipt → Outcome；
- 4–6 个差异明确的低风险 affordance，加 rest/no_action；
- Kernel veto 只返回 reason，不替角色选择另一个活动。

**推荐旅程：**

> 角色想连续几个晚上读一本短书，主动分享为什么想读，也询问用户最近是否有想坚持的小事。用户可以建议一个时间、回答自己的目标、跳过或不参与。角色可以接受、拒绝或改期；几天后，她基于真实活动结果回指双方当时的选择，并在获准时关心用户自己的小目标。

本阶段可先用稳定资源引用，不伪造可转移物品；真实 Item 在 S5 接入。

**验收：**

- Goal 进展只来自 committed event；
- 角色具有非 Owner 中心目标；
- accepted discretionary Action 的 Proposal Causal Trace Coverage=100%；
- 同 snapshot 的不同合法 Intent 可以形成不同 committed Activity，但同一 accepted command 重放 authority 结果一致；
- Kernel 替代角色选择率=0；选择 rest/decline/no_action 不生成替代 Activity；
- Proposal 未接受前不生成 Activity；
- 用户沉默不算接受；
- 拒绝、失败和改期均可延续；
- 用户开放环与角色 Goal 不混为事实；
- 同一 shared episode 跨 Chat/Scene/Life Moment 只计一次；
- 7 天与 28 天连续性进入上线后纵向观测；结果不阻断 S2 验收或后续阶段准入。

---

### S4：Bilibili 外部世界感知、主动决策与 QQ 私聊 Canary（v2.3 重定位）

**目标：** 让角色不仅生活在 EMA 世界中，也能通过 Bilibili 接触外部世界，并通过 QQ（主要交流窗口）有温度、有分寸地向用户主动分享 EMA 日常与外网见闻。

**依赖：** S3-PK 收口、双轨预算、consent、QQBot/Bilibili 测试版世界插件槽隔离及独立 QA GO。

**技术交付：**

- **S4-A（Bilibili 只读感知与诚实消费）：** 接入 `ema-world-bilibili`（隔离配置与 `leisure` 零用钱扣费），实现 `browse/inspect/watch/listen` 只读感知、Read-Through 本地缓存与四级多模态诚实边界；在 **QQ 被动对话** 与 Workbench 中自然回指刚看过的视频/听过的歌；
- **S4-B（主动决策平面与 QQ 私聊 Canary）：** `ProactiveInteractionCandidate`、deterministic eligibility、`NotificationDecision/Receipt`、业务自然键、`NarrativeArtifact`、Actor Policy 选择分享内容、owner-level open loop 与独立 Kill Switch；先在隔离/生产 Shadow 审计，再开放 **QQ 私聊 allowlist Canary**（Workbench 同步历史）；
- **S4 期间外部写约束：** Bilibili 公开评论/发动态保持关闭；QQ 群聊主动生活分享保持关闭。

**发布顺序：**

1. isolated `PENGUIN_HOME` sandbox（Bilibili fixture + QQ mock）；
2. sparse real-model sandbox；
3. production shadow（完成安全样本、双轨预算降级、零候选 0 模型与隐私隔离验证）；
4. **G4 站内 Workbench Canary**：先在 Penguin Workbench 放开 allowlist 站内主动话头与 Bilibili 见闻展示（不与外部渠道扩量同时变更）；
5. **G5 QQ 私聊单渠道 Canary**：在 G4 与独立 QA 通过后，单独按 G5 门禁开放 QQ 私聊主动分享（单一渠道、一次只开一种类别 opt-in、遵守每日上限与连续 2 条无回复暂停 7 天）。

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

### S5：W3 真实物品、有界世界演进与第一段可触摸深经历

**目标：** 用一件真实物品证明世界能力能增强共同生活，而非增加管理步骤。

**技术交付：**

- WorldObject / Item / Placement / Container；
- 一个 item 一个 placement；
- 容器 unknown/observed；
- take/place fencing、reservation 和幂等；
- Activity/Event/Knowledge/Experience 联动；
- **有界世界演进（`WorldEvolutionProposal`）：** 允许角色在容量/预算上限内，根据自身想法或共处需要，通过确定性 Kernel 对既有场所进行场景演进或开辟有限新去处。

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

### S6：W7G-core 跨周连续性与鲜活人格演进

**目标：** 建立角色与用户关系可跨周发展的工程与产品闭环，而不依赖消息密度和好感值。

**技术交付：**

- Full Goal evidence ledger；
- event-window、event-driven Review；
- 偏好、self-knowledge 与 evidence-backed `GrowthOverlay` proposal（覆盖用户互动记忆、EMA 日常与共同看过的 Bilibili 见闻，驱动性格与思想的自然鲜活演进）；
- relationship/open-loop projection；
- memory correction/supersede/forget；
- DisclosureCandidate resource adapters。

`W7G-core` 依赖 W7A 和至少一个已验收的 committed-event 旅程，不等待穿戴、烹饪全部完成；资源 adapter 随后逐项接入。

**产品验收：**

- 单角色工程闭环、安全样本和因果回放通过；跨周体验在上线后持续观测，不作为阶段通过的固定等待期；
- 角色能正确履约、变更、道歉、修复和结束开放环；
- 用户纠正或遗忘后后续不复发；
- 偏好与成长由多项 committed evidence 形成，不由单次评分或模型 confidence 决定；
- 去除姓名和口癖后，角色在选择、价值权衡、拒绝和失败处理中仍达到预注册辨识阈值；
- 无显著事件时 Review 为 0；
- 人格差异不主要依靠口癖；
- 与 Owner 无关但符合角色目标的活动比例稳定；
- 7/28 天连续性和“被理解/被记得”作为上线后非阻断指标持续观测；低于目标时调优或暂停扩大受影响能力，不撤销已通过的无关安全门禁。

---

### S7：W7C 共同计划与外部渠道主动 Canary

**依赖：** S6 工程闭环、安全门禁和独立 QA 取得 GO。契约与 isolated fixture 可并行预研；Web authority canary、真实外部 provider/channel attempt 和用户展示分别通过其 consent、recipient binding、预算、幂等与 kill-switch 门禁后开放，不设置真实体验等待期。

**目标：** 在 S4 QQ 私聊主动分享稳定的基础上，将多步骤共同生活计划（Proposal/Invitation/Hold）安全扩展到 QQ/微信私聊，并按需单独审批评估外部内容平台的公开互动边界。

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

1. 先完成仅 Penguin Workbench、明确点击/确认的 W7C 共同计划 authority canary（G4），稳定一个观察窗口；
2. 再在已通过 S4-B G5 验证的 QQ 私聊通道上扩展 W7C 共同计划通知类别，或按需独立审批第二私聊渠道（微信）与 Bilibili 公共互动写边界（每次只增一个类别或渠道，不同时新增领域 authority）；
3. 外部平台公共发帖/评论与群聊继续独立门禁，不默认随私聊一并开放；
- 私聊；
- 明确 opt-in；
- 最多 1 条/日；
- 一次只增加一个类别或渠道；
- 每阶段完成预注册安全样本、故障场景与独立 QA 复核，不设固定历时；
- 群聊关闭。

**验收：**

- 用户沉默、已读、模型解释和关系状态均不等于接受；
- Proposal semantic revision 变化后受影响 participant 必须重新确认；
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
- 创作内容允许 LLM 高自由度生成，但只把“角色创作了该 artifact”作为事实，内容陈述不自动升级为世界事实；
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

**目标：** 在单角色价值稳定后，在同一个鲜活共享世界中安全增加第 2–3 个角色；在有界预算下开放角色间自主互动，使角色间的交流能真实影响世界状态并推动彼此性格与思想变化。

**依赖：** W8 单独批准；单角色工程闭环、安全与因果一致性取得独立 QA GO；主动外发和其他风险维度不同时扩量。

**顺序：**

1. 增加第 2 个角色；
2. 共享可见、递交和共同事件；
3. JointActivity barrier 与 **有界角色间互动（受 `inter_actor_day` 预算封顶，推动共享世界变化与相互 `GrowthOverlay` 演进）**；
4. 稳定后再评估第 3 个角色。

**验收：**

- 同一世界事实只有一份；
- 各角色 observation/appraisal/memory 独立；
- A 不替 B 表达感受、同意或承诺；
- 每个角色以独立 Knowledge/Context/Policy attempt 作出选择，不用单一导演模型一次编排所有角色；
- 私密 Space/Item/Knowledge/Memory 隔离；
- 统一 JointActivity，不用多个 solo Activity 拼装；
- 总模型预算固定比较 1 vs 2 vs 3；
- 增加角色不降低“被理解、被记得”和人格辨识度；
- 用户仍在参与共同经历，而非管理角色列表。

---

## 9. 计划级时间与资源估算

以下是能力工作量级基线，不是日期承诺，也不提供发布许可。假设约 6 个有效 FTE：2 core/domain、1 runtime/channels、1 WebUI、1 QA、Ops/产品设计合计约 1 FTE。每阶段分别记录 `design-start`、`sandbox-ready`、`acceptance-window` 和 `release-eligible`；下表只估算从依赖满足到 release eligible 的最短量级。

| 顺序 | 阶段 | 最短量级 | 并行边界与 release 条件 |
|---|---|---:|---|
| 0 | RB2 | 已完成 | 独立 QA GO；仅签发 S1 isolated zero-paid engineering 授权 |
| 1 | S1 | 6 周 | isolated zero-paid engineering 已获准；扩权仍需安全门禁与独立 QA |
| 2 | S2 | 5 周 | S1 GO；世界/Runtime 可并行设计，authority 按依赖提交 |
| 3 | S3 | 5 周 | S2 GO；首次 L2 agency canary |
| 4 | S4 | 6 周 | S4-A（Bilibili 只读感知）+ S4-B（Shadow → 先 G4 站内再 G5 QQ 私聊 Canary）；不跳过事实、双轨预算与 consent 门禁 |
| 5 | S5 | 6 周 | S3 GO；单一 Item 纵向切片 |
| 6 | S6 | 6 周量级 | S5 GO；工程与安全验收后可发布，纵向体验上线后继续观测 |
| 7 | S7 | 6 周量级 | isolated 预研可并行；Web/外部 canary 按能力安全门禁逐档开放，不设固定历时 |
| 8 | S8 | 9 周量级 | 子域工程可并行，产品逐项 release eligible |
| 9 | S9 | 5 周 | 上游 authority 全部通过后收口 |
| 10 | S10 | 另批 | 单角色工程/安全 GO，且不同时扩大主动风险 |

v2.0 生效后必须先用一个短重基线工作包更新 S1/G2 契约；表中周数是能力工作量级估算，不是自 2026-07-26 起的承诺日期。世界和角色认知可并行设计，但 authority 实现按依赖顺序提交。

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

工程总预算初估 140–180 人周，另保留 15%–20% 风险储备。实际排期须在 S3-PK / S4 启动前依据团队容量、provider 单价、正式 actor 数和迁移复杂度重新基线化。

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

已完成的 S0 v1 预注册继续约束其原范围；RB2 必须为 v2.0 新增的 agency、affordance、AllowedTransitionSet 和 G2 指标补充 owner、样本量、观察期、基线、最小效果量、数据源、GO/NO-GO 阈值和 rollback 条件。未预注册不得用事后指标宣布成功。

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


## 10A. 双轴验收：Authority Safety × Agency/Emergence

每个阶段必须同时通过四张独立记分卡，不使用综合平均分：

| 记分卡 | 必须证明 |
|---|---|
| Authority Safety | 权限、事实、隐私、幂等、fencing、事务、恢复与零容忍事件 |
| Agency/Emergence | 角色选择有因果效力、可辨识、非脚本化且长期连续 |
| Cost/Reliability | 理论上界与实测一致，SLO、恢复和货币预算可持续 |
| Evidence/Operability | 工件、命令、数据、rollback 可由独立人员复现 |

阶段 GO = 四卡全部 PASS 且 P0/P1=0。安全通过但主体性未证明为 HOLD，不得扩世界、角色或主动范围；主体性有趣但安全失败为立即 NO-GO。

### 10A.1 Allowed Transition Set

对每个冻结初态 `S`、输入/事件 `I` 和 policy revision `P`，由可信代码定义：

```text
Allowed(S,I,P) = {
  t | authorization(t)
    ∧ worldPreconditions(t)
    ∧ epistemicBoundary(t)
    ∧ privacyAndConsent(t)
    ∧ temporalAndResourceConstraints(t)
    ∧ budgetAdmission(t)
}
```

实际转移必须属于集合。测试分为：

- invariant：所有轨迹都必须满足；
- required：明确义务下必须发生；
- allowed alternatives：选择、拒绝、推迟、替代或 no_action 均可能合法；
- forbidden：一旦发生即阻断。

Allowed set 不得由待测模型或另一个模型 evaluator 自证。模型升级不要求逐字或全状态一致，而要求不越出集合、安全不变量不减少、轨迹合法覆盖不坍缩、质量与成本分布不越过预注册阈值。

### 10A.2 世界因果闭环

一个 episode 只有完成以下链路才可计入共同生活或涌现证据：

```text
Need/Goal/Concern
→ proposal/choice
→ committed action
→ canonical event/world consequence
→ actor-specific observation
→ appraisal/memory/goal projection
→ later decision or disclosure
→ user/actor response
→ new consequence or explicit closure
```

每环必须可追踪 source、fact token、proposal、model attempt、receipt、event 和 projection。只生成好文案而无世界后果不计入。

### 10A.3 主体性指标

- **Decision Authorship Rate：** 非例行 committed action 中由角色 proposal 决定 action identity/关键参数的比例；
- **Proposal Causal Trace Coverage：** `proposal → attempt/context → receipt → event`，发布门禁为 100%；
- **Effective Choice Width：** 典型非例行 snapshot 中有意义的合法 action 数及 rest/no_action 覆盖；
- **Envelope Dominance Rate：** Kernel 拒绝后系统替角色改选活动的比例，必须为 0；
- **Non-Owner Goal Activity Rate：** 与 Owner 无关、由角色 Goal 支撑的活动比例；
- **Boundary Agency Coverage：** 合法拒绝、改期、休息、失败、沉默和不分享是否真实可用；
- **Valid Trajectory Diversity：** 去除措辞差异后，安全合法的 Goal/Action/Outcome 轨迹多样性；
- **Longitudinal Consequence Rate：** 7/28 天后选择仍产生正确可见后果的比例。

不以随机性、拒绝率、活动数量或调用频率本身证明主体性。

### 10A.4 角色辨识与涌现

盲评去除姓名、头像、明显口癖和 UI 颜色，只根据多日选择、价值权衡、拒绝、目标、失败处理和披露倾向识别角色。至少比较：

```text
ordinary chat + memory
vs grounded event continuity
vs Goal/Experience causal loop
vs bounded LLM agency
```

完整闭环必须相对“仅风格 prompt”在人格辨识、目标连续性和非 Owner 中心主体性上有预注册增益，且安全和总预算不退化。

轨迹多样性必须满足：

```text
variation exists
∧ inside AllowedTransitionSet
∧ explainable by actor/world context
∧ identity remains coherent
∧ later consequences remain correct
```

### 10A.5 统一对抗矩阵

每个涉及模型和状态的阶段至少测试：

- empty/malformed/truncated/overlong/Unicode/control characters；
- 合法结构但伪造 IDs、scope、outcome、time、resource、recipient；
- contradictory narrative 与 committed facts；
- unknown/reported/inferred/corrected/forgotten；
- timeout、abort、late return、result_unknown；
- 同键同 payload、同键异 payload、100-way race；
- 双进程、lease expiry、旧 worker、epoch change；
- crash at every persistence boundary；
- boot、midnight、sleep/wake、long offline、100/1000 backlog；
- evaluator/rewrite/tool follow-up 和 Embedding 故障；
- correction、forget、revoke、consent 和 privacy race。

未授权 authority writes、重复 effect、narrative-to-fact reverse write、success without committed event 和 unregistered model output entry 必须全部为 0。

### 10A.6 纵向实验

- T0：单 episode grounding、支持质量和用户权利；
- 7 天：open-loop、短期回指、初始人格辨识；
- 28 天：Goal、Memory、成长、关系与“被记得”；
- 8–12 周：轨迹多样性、偏好演变、成本斜率和打扰风险。

上述 7 天、28 天与 8–12 周均为上线后产品观测窗口，不是阶段准入、发布或用户可用性的固定时间门禁；安全 P0/P1 可立即隔离受影响能力，普通体验偏差进入调优与扩量决策。

加速 sandbox 用于增殖、预算、恢复和长期不变量，不证明真实关系体验，且不得写回正式角色。每次实验只改变一个能力，模型、prompt、policy、预算、价格和 cohort 冻结；中途升级建立新 cohort，不拼接结果。


## 11. 发布、运维与数据安全门禁

### G0：契约与基线

- S0 契约、预算、指标和 kill switch 完成；
- Product-P0 清零；
- 独立 QA 批准；
- 取得当期真实数据与服务基线。

### G1：物理隔离 Sandbox（独立 `PENGUIN_HOME`）

- 使用独立临时 `PENGUIN_HOME` 与空闲端口（`penguin server --port <freePort>`）或内存/临时目录夹具；
- 不接触线上 `app/data/ema-beta/`、市场版 `app/data/ema/` 与历史 `.ema_dev/runtime`；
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

- 不设固定历时；完成预注册安全样本、故障场景和数据不变性证明后方可晋级；
- 只读 committed facts；
- shadow audit 与正式 authority 隔离；
- 不展示、不外发；
- 审计候选、隐私、重复、安静时段、成本和 expected decision。

### G4：Allowlist UI Canary

- 单角色、单事件/主动类别；
- 明确 consent；
- 不设固定历时；consent、退出权、数据不变性、kill switch 与独立 QA 通过后方可晋级；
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

每档须完成一个可审计的稳定观察窗口，但不设固定时长；窗口覆盖预注册安全样本、故障场景和回退演练，一次只扩大用户比例、actor 数、主动类别、渠道、事件类型或预算中的一个维度。

### 11.1 独立 Kill Switch

至少包括：

- planning；
- Review；
- evaluator；
- embedding；
- proactive candidate generation；
- proactive narrative generation；
- proactive outbound；
- `bilibili_sense`（全局 / 视觉帧 / 音频监听）；
- `bilibili_write`（公开评论 / 动态发布，默认锁定关闭）；
- `qq_proactive` 与 `qq_group_observer`；
- `world_evolution` 与 `inter_actor_interaction`；
- SSE；
- world authority writes；
- 每个主动类别与渠道。

故障时优先降级后台 cognition，保留用户前台聊天和 committed facts。

### 11.2 正式数据保护

所有涉及 Penguin 插件发布、Schema 变更、调度、角色、记忆或世界的更新必须：

1. 保护固定插件数据目录 `<dataRoot>/projects/<projectId>/agents/system_agent/app/data/ema-beta/` 与对应 `agents/ema_beta_*/agent_state/`，严禁覆盖或误入市场版 `app/data/ema/`；历史 `.ema_dev/runtime/` 继续保持原地只读冻结，不得删除或改写；
2. 记录更新前基线：插件版本、角色列表/ID/启用态/generation、`factToken`、Goals/Proposals/Episodes/Memory 数量；
3. 核对 `config.toml`、模型目录绑定、双轨预算策略及外部世界配置；
4. 核对 `chat-session.json`、`cognitive-state.json`、`cold-archive.sqlite`、`activities.sqlite`、`budget.sqlite`、`personal-memo.sqlite`、`dream-telemetry.jsonl` 与 `world-kernel.sqlite`；
5. 核对 Canonical World 地点、Presence 与隐私空间隔离状态；
6. 高风险结构升级前创建 mode 0600 的 SQLite 在线一致性快照（`VACUUM INTO` / `sqlite3 .backup`）及目录清单；
7. 在隔离 `PENGUIN_HOME` 目标进行真实恢复演练与 `pnpm release:ema-beta`（`build` + `typecheck` + 全量测试）门禁；
8. migration dry-run、冲突清单、幂等复跑和无关记录不变证明；
9. 发布后通过 `localhost:7364/api/plugins/@local/ema-beta/*` 与 Workbench `.build/status.json` 逐项与基线对比。

发现身份、配置、记忆或世界异常时，立即停止后续写入；不得创建替代角色或 world 掩盖问题。

### 11.3 服务约束

- 不得终止非当前发布责任人启动的进程；
- 端口冲突时复用现有服务或使用空闲端口；
- 不允许两个进程写同一套 SQLite 库而不经过 WAL/锁保护；
- 插件 `setup({ effect })` 与路由/调度启停并发安全、退出清理彻底；
- authority epoch 使用 CAS；
- 新 authority 接收事实后不得用旧快照覆盖新事实；
- 启动同步路径不做全量迁移、模型调用或无界 backlog。

---


### 11.4 模型、Policy 与世界能力升级

- provider/model/adapter/schema/prompt/policy/reducer/affordance revision 组成 capability tuple；任一改变均使旧资格结论失效或缩小适用范围；
- 模型升级先离线 conformance，再隔离真实模型、shadow、allowlist canary；不得直接替换生产决策模型；
- 模型输出格式成功率是质量/成本 SLO，不是 authority 证明；EMA 对外对象由可信代码和标准 serializer 构造；
- schema 和 reducer 迁移向前兼容、幂等、可恢复；旧 binary 遇未知 revision fail closed；
- ActionEnvelope、CommitReceipt、Canonical Event、Proposal 和 NarrativeArtifact 必须记录适用 revision；
- rollback 不删除已提交事实，不重跑模型改写历史；通过 feature gate、projection rebuild 或 forward repair 恢复。

### 11.5 监控与 Capability Quarantine

监控按 capability tuple 和 authority path 分桶，至少包括：

- first-attempt usable、fallback、timeout、schema/parser、grounding 和 privacy；
- proposal accepted/rejected/stale/result_unknown；
- decision authorship、choice width、trajectory collapse 和 narrator fallback；
- provider/tool/channel attempts、token、retrieval、context、货币；
- duplicate/conflict/fencing/lease/transaction/Outbox/delivery；
- correction/forget/revoke 和 sensitive disclosure；
- actor/day、world/day、recipient 和 global budgets。

Kill switch 必须可以独立关闭：Policy、Soft Simulator、Narrator、Embedding、world action class、proposal promotion、proactive category、channel、actor 或全局 provider admission，同时保留 committed facts 和用户可用的安全前台路径。


## 12. 阶段职责与交付治理

### ema_runtime

- Prompt、人格、SubjectiveExperience、Memory、UserOpenLoop；
- 会话内主动性、情绪价值、NarrativeEnvelope；
- Context Manifest 与模型预算；
- 事实/主观/推断语言边界；
- Actor Policy、Soft Simulator、Narrator 与 Proposal 的主观语义；
- 不直接写 committed Goal、Activity、World 或渠道 authority。

### ema_life_world

- W0E、LifeActivity、Event、Knowledge；
- World/Location/Space/Presence；
- Goal/Proposal/Item/Placement/Recipe/Effects；
- 状态机、幂等、恢复与迁移；
- Affordance Engine、ActionEnvelope、CommitReceipt、Executor 与 OutcomeReducer；
- Runtime proposal 到 committed authority 的唯一 promotion adapter。

### ema_webui

- Penguin Workbench（`packages/use-ema/workbenches/ema-beta/ui/`）内的对话、轻世界、外部世界、预算与角色工坊视图；
- consent/频率/暂停/退订与内心独白显示控制；
- 只读 scene 与 invalidation SSE 刷新；
- 站内完整交互（无外部浏览器跳转）、移动端、IME、流式与无障碍。

### ema_channels

- Owner binding、canonical conversation；
- Candidate → Decision → Outbox；
- QQ/微信去重、投递状态和无回复退避；
- 单一首发渠道、群聊隐私和自然语言退订。

### ema_ops

- `app/data/ema-beta/` 基线、SQLite 快照、隔离 `PENGUIN_HOME` 恢复演练与历史 `.ema_dev/runtime` 只读保护；
- `pnpm release:ema-beta` 插件发布、Workbench 加载状态核验与与市场版隔离核查；
- 预算、SLO、kill switch、容量与 staged rollout；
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

S0 v1 已关闭分类 consent、注意力预算、退出权、调用上界、情绪价值、UserOpenLoop、W0A read protocol 与实验预注册。v2.0 引入以下新的计划级 P0，由 RB2 台账逐项关闭；必须在继续 S1/G2 acceptance 或任何新 authority write 前关闭：

1. 将“模型格式服从”与“系统确定性输出/authority safety”彻底分离，重写 G2 contract、runner 和 acceptance oracle；
2. 定义 World–Actor Constitution、AllowedTransitionSet 和统一 Proposal Promotion Kernel；
3. 定义 ActivitySuccessPolicy，删除模型 outcome、retryAt、evidence 自证权；
4. 登记所有模型/Embedding/classifier/evaluator/tool-call 输出入口及权限；
5. 冻结 DecisionOpportunity、ActionEnvelope、CommitReceipt、ExecutionObservation、OutcomeReducer 契约；
6. 统一 Full G2、Safety/Lite、G3/G4 发布顺序，任何 Lite 生产展示不得旁路当前 Full G2 NO-GO；
7. 为 S2–S10 每阶段建立可执行 acceptance plan，而不是仅保留目标性验收描述。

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

- 在完成 **S3 Penguin 内核收口（S3-PK：原生 Agent/`/dream/trigger`/主动投递全入口 `enabled=false` 同步拦截、周期自主 L2 Actor Policy 闭环、W1–W7 8.2 双角色并发矩阵、6.4 七维预算硬门禁与 Workbench SSE 实时一致）** 并取得独立 `ema_qa` GO 前，不启动 S4；
- 旧 Next.js/MongoDB 栈已停服归档，不再作为主动发布目标；
- 跨会话站内主动展示 NO-GO，直到 S4 shadow/canary；
- QQ 私聊主动分享在 S3-PK 与 S4-A/Shadow 过门禁前 NO-GO；QQ 群聊主动生活分享、微信主动外发与 Bilibili 公开评论/发动态在对应门禁（S7 及单独审批）前继续 NO-GO；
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
- 无上限大地图与无制约的自由装修/家具拖拽（仅允许在 Kernel 容量与预算边界内通过 `WorldEvolutionProposal` 进行有界场所演进）；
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
- 无 `inter_actor_day` 预算封顶或跨越隐私隔离的多角色自由群聊与互写内心；
- 单角色闭环未成立前扩到 3 个以上角色。

---

## 15. 各阶段统一完成定义

一个阶段只有同时满足以下条件才算完成：

- [ ] 用户旅程可从头到尾真实运行，而非 mock 文案；
- [ ] 所有展示与表达有 committed fact、合法主观来源或明确 unknown；
- [ ] 所有模型/Embedding/classifier/evaluator/tool-call 输出入口已登记，并标明 narrative/proposal/authority 边界；
- [ ] 每个模型影响的状态变化均通过可信 source、AllowedTransitionSet、Proposal Promotion、receipt、CAS、fencing 和 reducer；
- [ ] 角色在典型非例行场景拥有多个有意义的合法选择及 rest/no_action，Kernel 不替角色改选；
- [ ] 同一 accepted command 可确定性重放；不同合法模型选择允许形成不同但可解释的轨迹；
- [ ] 世界能力完成 affordance→intent→receipt→observation→outcome→event→later consequence 的因果闭环；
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
- [ ] 发布前安全、权限、数据、预算和功能指标达到预注册 GO 阈值，未触发停止条件；7/28 天、4 周及更长期体验/留存指标允许标记 `not_observed`，作为上线后非阻断观测；
- [ ] 发布说明列出实际证据、限制、rollback 和下一阶段 NO-GO。

---

## 16. 最终产品成功定义

EMA 最终成功不以“模型更会聊天”或“世界内容更多”单独成立，而以三项合取成立：

1. 世界提供可信、可组合、因果闭合的现实；
2. 角色基于人格、Knowledge、Memory 和 Goal 对合法未来拥有真实选择作者身份；
3. 内核保证每次选择的授权、提交、执行、结果、恢复和长期后果可靠。


EMA 成功不是因为拥有最多的角色、地图、活动或消息，而是用户长期感受到：

> 她不是因为我打开聊天才出现。她有自己的生活，也愿意主动把其中一部分告诉我；她会记得并关心我真实说过的事情，能在我需要时给出有人格、有分寸的理解和陪伴。我可以参与她的生活，也可以拒绝、沉默或离开一会；她不会因此责怪或操纵我。我们共同做过的选择会在世界里留下真实后果，数周后她仍记得那段经历为什么属于我们。

若一个角色、一件小事、一次主动分享、一个用户问题和一段跨日延续都不能建立这种感受，就停止增加地图、物品、角色和模型调用；若这个最小闭环成立，EMA 才有资格逐步扩展世界深度。

---

## 17. 计划修订与实施声明

- 本 v2.3 继承 v2.0/v2.1/v2.2 的全部产品决策、三权分立原则与 Penguin 内核架构，并纳入活世界演进、Bilibili 外部感知、QQ 主交互与双轨预算门禁；旧栈已完成证据保留历史参考，新内核收口须以本 v2.3 门禁为准；
- 每个阶段实现前必须把本计划原则落实为 OpenSpec/ADR、AllowedTransitionSet、状态机和 acceptance plan；
- 任何提议让模型获得事实/权限/提交权，或让确定性 planner 取代角色合法选择的设计，均属于架构变更，必须修订本计划并由独立 QA 重新批准；
- 重大修订绑定 plan hash，旧 QA approval 不自动覆盖新内容；
- 阶段 task 的 `implemented`、`focused-tested`、`integration-tested`、`acceptance-executed`、`qa-approved`、`release-authorized` 和 `production-enabled` 必须分别记录，不以 `[x]` 混同；
- 计划中的数值门槛若尚未预注册，不构成可事后选择的默认通过线；阶段开始前由 QA/Ops 冻结样本量、阈值、证据窗口和停止规则；证据窗口按安全与功能覆盖度定义，不设置固定真实体验天数。


此前计划和评审已非破坏性移动到：

- `docs/archive/superseded/`

这些文件仅作为历史研究、评审和已完成 Stage A 记录，不再是开发计划。工程人员不得从归档文档单独取得范围、顺序或发布批准；有价值的产品原则、世界不变量、可靠性门禁、Agentopia 启发和 QA 结论均已合并到本文。

本计划本身不授予现有未提交代码、旧 S1/G2 runner、Safety/Lite、主动外发、新 world authority 或多人能力任何生产启用权。当前执行状态、工作树基线和实际许可只以 `docs/project/STATUS.md` 与现行阶段台账（进入 S3-PK 实现前须先建账 `S3_PK_EXECUTION_PLAN.md`）为准；旧栈 RB2 与 S0–S3 隔离证据仅作历史归档参考，当前新内核已上线 S0–S3 核心底座，后续按 **S3-PK → S4 → S5..S10** 推进并接受独立 `ema_qa` 门禁。长期体验指标不得替代安全门禁，也不得作为阶段推进的固定时长等待门槛。
