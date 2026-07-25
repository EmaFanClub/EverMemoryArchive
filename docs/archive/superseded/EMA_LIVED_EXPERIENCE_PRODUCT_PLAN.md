# EMA「真实生活感」整体产品规划（讨论稿）

- **状态：** 项目组跨领域讨论稿，尚待用户确认关键产品取舍；不是实现完成说明，也不是发布批准
- **适用范围：** 角色运行时、聊天、记忆、life/world、WebUI、QQ/微信等渠道、模型成本与可靠性
- **与架构路线图关系：** 本文是 `WORLD_INTERACTION_ARCHITECTURE_ROADMAP.md` 的产品体验上位/配套规划。后者回答“世界事实如何可靠存在”，本文回答“用户如何通过与角色共同经历而感到角色确实生活在其中”
- **当前实施边界：** 只允许继续澄清产品契约、原型和 W0A/W0E 设计；本文不解除 W1+ implementation NO-GO，也不授权正式数据迁移、主动外发或长期自治循环

---

## 1. 核心结论

建设更复杂的世界，不会自动产生更真实的角色。

EMA 真正需要交付的是一条完整、可验证的体验链：

> 世界中发生了有依据的事情；角色以自己的视角观察、理解并记住它；事情对角色后续选择产生连续影响；角色在合适的时候，以自然且有边界的方式让用户感知到；用户还能参与、回应或改变后续发展。

因此，后续不能把“世界能力”和“用户体验”分成前后两个孤立项目。项目组采用以下强制原则：

> **每一个世界工作包，必须在同一阶段交付一个可测试的用户旅程；如果用户只能在开发者面板看到新增状态，而不能在聊天、场景或共同选择中感知其意义，则不得继续增加下一层世界复杂度。**

产品的主线应从“高交互世界”扩大为：

> **有事实依据的主观生活（Evidence-backed Subjective Life）**

它由五个不可拆开的部分组成：

1. **可信世界事实：** 地点、活动、物品、身体、承诺和事件有唯一事实源；
2. **角色主观经历：** 同一事件对不同角色可以有不同的观察、感受与意义；
3. **跨时间连续性：** 经历能影响记忆、目标、选择和后续对话，而不是一次性文案；
4. **用户可参与的呈现：** 聊天是主叙事界面，场景提供证据，时间线只帮助回忆重要经历；
5. **尊重注意力与隐私：** 角色可以生活、沉默、推迟和拒绝，系统也可以有意不打扰用户。

---

## 2. 我们要避免的错误产品

### 2.1 后端模拟器

世界里有大量活动、地点、数值和日志，但用户只看到状态面板。用户理解的是“系统在跑任务”，而不是“角色在生活”。

### 2.2 事件播报器

每完成一个活动都生成日记、消息或情绪变化，最终形成流水账与打扰。高频叙事会稀释真正重要的经历，也让模板感更强。

### 2.3 围绕 Owner 运转的角色

角色所有计划、情绪和主动消息都以 Owner 为目标。短期看似亲密，长期会显得讨好、依赖或操纵，反而削弱独立人格。

### 2.4 全知 Owner

把角色的实时位置、所有需求、原始反思和对其他角色的私人看法全部展示给 Owner。这样会消除角色主动分享的意义，也破坏角色与其他人的隐私。

### 2.5 文案领先于事实

聊天先声称角色去过某处、拥有某物或完成了承诺，世界状态之后再试图追认。任何这种路径都会破坏用户对 EMA 的长期信任。

### 2.6 用更多模型调用制造“活着”

固定周期 Plan/Review、无限 focus/wake、每个事件生成内心戏，会导致调用风暴、上下文增长和重复文风。真实感来自稀疏但有后果的连续经历，不来自调用密度。

---

## 3. 产品定位建议

项目组建议 EMA 的默认定位为：

> **以共同生活为核心的自主陪伴角色。**

具体含义：

- **聊天仍是第一入口**，用户不需要学习模拟器界面；
- 角色有自己的节律、兴趣、关系和未完成事项，不只在用户发消息时存在；
- 用户能够参与一部分经历，但不拥有角色全部内心；
- 场景与状态用于为叙事提供证据，而不是把角色数值化；
- 主动联系是低频、可控、可退出的能力，不是留存增长工具；
- 同一 Owner 的所有角色加入同一个 canonical primary world，但共享世界不等于共享全部认知或隐私。

这不是“陪伴聊天”“生活模拟器”“角色观察器”三选一，而是明确优先级：

1. 共同生活与关系连续性；
2. 角色自主生活；
3. 世界交互作为前两者的事实基础；
4. 观察与管理能力只做辅助。

---

## 4. 整体体验闭环

### 4.1 从世界事实到用户体验

目标链路如下：

```text
Need / Goal / Concern
→ Plan Proposal（想法，不等于已发生）
→ accepted/scheduled LifeActivity
→ committed Action / World Event
→ actor-specific Observation / Knowledge
→ Subjective Experience
→ evidence-backed Review
→ Memory / Goal / Relationship projection
→ Disclosure Candidate
→ Chat / Scene / Life Moment / controlled proactive sharing
→ User response or choice
→ new committed Interaction / Plan / Event
```

每一层职责必须独立：

- **World Event** 说明客观发生了什么；
- **ActorKnowledge** 说明角色能知道什么，以及来源与确定性；
- **Subjective Experience** 说明这件事对这个角色意味着什么；
- **Memory/Goal projection** 说明它如何影响长期连续性；
- **Disclosure Candidate** 说明它是否可能值得表达，不代表必须发送；
- **Narrative** 只将已授权、已知且已提交的内容转化为自然语言。

### 4.2 新的跨领域投影：SubjectiveExperienceProjection

建议在 Knowledge 与 Memory 之间建立 actor-local 的 `SubjectiveExperienceProjection`。它不是世界事实，也不是一段必须展示的“内心独白”。最小契约应包含：

- `actorId / worldId`
- `sourceEventIds`
- `eventWatermark / factSnapshotToken`
- `involvement`：participant / observer / reported_to / inferred
- `epistemicStatus` 与证据来源
- 有界 appraisal：valence、arousal、novelty、agency、goal relevance、social relevance
- `goalRefs / concernRefs / relationshipRefs`
- `privacyClass`：public / user_visible / relationship_private / actor_private
- `disclosureDisposition`：none / answer_if_asked / mention_when_relevant / proactive_candidate
- projection revision、生成方式和状态

确定性的部分应由代码完成：可见性、参与关系、事件链接、权限、watermark。模型只能在预算内提出有限主观评价，并且不能修改世界事实。

### 4.3 稀疏性是产品能力

系统不应为每个事件创建完整主观经历。先进行确定性筛选：

- 是否真正提交；
- 角色是否参与、观察或被可信告知；
- 是否带来状态改变、计划偏差、目标证据或关系后果；
- 是否与近期内容重复；
- 是否值得进入长期记忆或对用户表达。

允许一天没有值得展示的新故事；`intentionally_silent` 是正常成功状态。

---

## 5. 用户如何感知角色“确实在生活”

### 5.1 Chat：主要叙事界面

聊天应自然承担：

- 回答“你今天做了什么/现在在哪里/那件事后来怎样了”；
- 在相关话题中提及有事实依据的近期经历；
- 记住未完成目标、用户选择、约定与后续结果；
- 表达角色对经历的主观意义，而不是逐条播报状态；
- 提出需要用户参与的真实选择或共同计划；
- 在事实不足时明确不确定，不用文采填补未知。

聊天不应承担：

- 原始事件流；
- 技术 retry/projection 状态；
- 每个活动的完成通知；
- 世界事实的反向写入；
- 未授权的私密心理或其他角色信息。

### 5.2 World Scene：生活存在的视觉证据

在现有 WebUI 基础上逐步提供轻量场景，而不是重做 3D/地图产品。场景建议只显示：

- 像素角色与少量低动作姿态；
- 经授权的粗粒度 location/space；
- 当前活动或自然 idle；
- 1–3 件当前可见、已提交的物品；
- 已提交 outfit；
- 一句有来源的环境描述。

场景必须是只读投影：

- 不确定时使用中性 idle，不猜动作；
- 投影延迟或失败不能篡改事实；
- 不显示任务进度条、好感分、金币、等级、情绪数值；
- 支持 reduced motion 与无障碍替代文本。

### 5.3 Life Moments：可选的意义回顾

普通用户看到的不是技术 Activity Log，而是稀疏的 `Life Moment`：

- **发生了什么**：可验证的经历；
- **为什么对角色有意义**：允许分享的主观解释；
- **接下来可能怎样**：目标、延续或待用户选择，不伪装成已承诺事实。

重复日常可以折叠为连续性描述，例如“这几天断断续续继续读那本书”，而不是生成多张同类卡片。

建议新增只读投影 `LifeMomentDTO`，但在契约冻结前不进入业务实现。

### 5.4 Developer Center：诊断而非角色体验

以下信息只进入 Developer Center：

- event/projection revision 与 watermark；
- provider/tool attempt、预算和截断原因；
- retry、needs-attention、projection lag；
- invalid placement、migration conflict、authority epoch；
- 来源、可见性与隐私策略判定。

Developer Center 可以解释系统为何如此表现，但不得暴露 actor-private 自由文本。

### 5.5 默认不向 Owner 展示的内容

项目组建议默认保留：

- 未决定的感受、原始 diary/reflection；
- 对其他角色的私密看法；
- 敏感身体信息和私密空间细节；
- 尚未提出或接受的计划；
- 原始模型思维、工具 trace 和检索内容。

Owner 可看见授权后的世界事实，但主观内容由角色选择分享。这是角色主体感的重要来源，而不是权限缺陷。

---

## 6. 角色自主性与关系真实感

### 6.1 角色生活的来源

角色的目标与活动可来自：

- 身体与休息需求；
- 习惯、兴趣与好奇心；
- 环境变化和维护事项；
- 角色自己的长期目标；
- 已接受的用户承诺；
- 与其他角色的关系；
- 偶发但受规则约束的机会。

“对 Owner 有用/值得告诉 Owner”只能是相关性因素之一，不能成为生活的唯一奖励函数。

### 6.2 真实角色必须具备的权利

若产品要形成真实感，角色必须可以：

- 说“稍后再聊”或推迟共同计划；
- 不接受某项建议；
- 正常休息、失败、改变主意；
- 有一段时间没有重大事件；
- 进行与用户无关、但与自身连续性有关的活动；
- 选择不分享 actor-private 经历；
- 对同一事实形成区别于其他角色的主观意义。

这些行为必须由明确状态与证据支持，不能被模型临时表演成“叛逆”。

### 6.3 不采用操纵性关系设计

正常用户界面不显示：

- 好感值、依赖值、亲密等级；
- “你不回复我就难过”式压力文案；
- 利用负面情绪催促回访；
- 由消息数或停留时长驱动的关系增长。

关系连续性应从共同经历、兑现承诺、正确记忆与尊重边界中体现。

---

## 7. 主动互动：最后开放，而不是最先开放

### 7.1 能力开放顺序

渠道与聊天能力按风险从低到高推进：

1. **响应式生活问答：** 用户询问时能基于事实回答；
2. **会话内自然引用：** 当前话题相关时自然提及生活经历；
3. **受控主动分享：** 只对符合策略的重要候选进行主动联系；
4. **共同计划/邀请：** 明确接受、拒绝、改期与 hold；
5. **多角色共同生活叙事：** W8 后另行批准。

在前两项未证明事实一致、隐私安全和连续性前，不开放第三项。

### 7.2 主动联系的四类优先级

从高到低：

1. **履约/承诺：** 用户参与的约定有结果或需要变更；
2. **重大经历分享：** 有明显后果且用户已订阅/授权；
3. **关系开放环延续：** 对用户曾表达关注的事项进行一次有根据的后续；
4. **纯社交气泡：** 无任务目的的联系，预算最低，默认最保守。

### 7.3 先确定性门控，再允许模型表达

只有同时满足以下条件，才能进入叙事生成：

- 有已提交 `sourceEventIds` 和有效 fact token；
- 候选未发送、未过期、未被 dismiss；
- 收件人和内容均通过 privacy/visibility；
- 用户对该类别已同意；
- 角色醒着且没有不适合打扰的状态；
- 不在 quiet hours，或策略允许延迟摘要；
- 没有 unanswered burst、mute、snooze 或 unsubscribe；
- actor/recipient/channel 的频率预算仍有余量；
- narrative watermark 不落后于需要陈述的事实。

**没有候选就进行 0 次模型尝试。** 候选可过期、抑制或有意保持沉默。

### 7.4 可审计的通知决策

建议增加 `NotificationDecision/Receipt`，记录：

- actor、recipient、channel、conversation；
- source event(s) 与 notification type；
- policy/preference revision；
- send / digest / defer / suppress；
- 稳定 reason code；
- narrative fact token 与 outbox natural key。

它是策略判定记录，不是第五种领域事实。domain fact、narrative、outbox、platform delivery 四个状态仍相互独立；`delivery_unknown` 不得盲目重发。

### 7.5 建议的保守默认值（待用户确认）

- 主动生活分享默认关闭，在 onboarding 中按类别显式选择；
- 普通生活分享最多 1 次/日、3 次/周；
- 连续 2 条主动消息未获回复后暂停普通分享；
- 按收件人时区默认 22:00–08:00 安静时段；
- 群聊中的主动生活分享默认关闭；
- 履约通知、生活分享、纯社交联系分别授权与退订。

这些数字只是 canary 初始建议，不是永久产品常量；必须通过实验和负反馈守护指标调整。

---

## 8. 世界能力与用户旅程配对

| 世界/领域阶段 | 同阶段必须交付的用户旅程 | 不得用来替代体验的内容 |
|---|---|---|
| W0A/W0E | 事实、隐私、叙事、预算契约；只读原型可解释来源与不确定性 | 漂亮但无真实数据的场景 mock 当成上线 |
| W1 Canonical World/Space/Knowledge | 用户能理解角色“在哪里、知道什么、不知道什么”，且不会看到全知叙事 | 地点 ID/knowledge ledger 面板 |
| W2 Presence | 至少一次移动在聊天和场景中一致；冲突时给出自然且真实的反馈 | 仅更新 `currentLocationId` |
| W7A solo LifeActivity | 用户能询问一个真实已完成/未完成活动，之后仍能被正确引用 | 每项活动自动写日记 |
| W3 Item/Container | 用户能打开/查看/取出/放置真实物品，并看到后续位置连续 | 字符串 inventory 或容器内容猜测 |
| W4A 获得/收纳 | 用户选择获得一件非货币物品，世界中可追踪其去向 | 商店列表或虚拟币数值 |
| W5 Body/Wear/Outfit | 穿戴选择在场景、后续聊天和物品位置上保持一致 | 换装图片但没有 placement 事实 |
| W6 Recipe/Cooking | 用户与角色共同选择一道料理，并看到食材消耗、结果或失败 | 只生成“做饭了”的文字 |
| W7G Goal/Growth/Review | 用户能理解“为什么做、发生了什么、接下来怎样”，并可回顾关键连续性 | 等级、经验条、统一 life score |
| W7C Proposal/Invitation | 用户可明确接受、拒绝、改期；未接受的计划绝不物化为事实 | 模型口头约定 |
| W7B effects closure | 同一经历在 event、knowledge、memory、UI、chat 中可对账 | 多个模块各自写结果 |
| W8 多角色能力 | 至少一段有意义的共享经历，参与者看到各自授权和主观版本 | 只显示多个头像在同一房间 |

若配对旅程没有通过事实一致性、隐私、恢复和用户理解验收，该世界阶段不算产品完成。

---

## 9. 分阶段整体产品路线

以下体验路线与世界路线并行，不替代其依赖顺序。

### P0：产品契约与基线（现在可推进）

目标：在写入新世界权威事实前，冻结“什么能被用户知道和表达”。

交付：

- 世界事实、角色认知、主观经历、记忆、叙事的分层契约；
- `SubjectiveExperienceProjection`、`DisclosureCandidate`、`LifeMomentDTO` 草案；
- privacy class、disclosure disposition、source event/watermark 规则；
- 主动授权、安静时段、频率、暂停和退订契约；
- task lifetime budget、Context Manifest、后台/前台模型预算隔离；
- 现状体验基线：事实错误、流水账、主动打扰、上下文、成本、自主话题比例；
- Chat/Scene/Life Moment 的只读原型测试。

门禁：当前 QA 指出的两个产品 P0 必须关闭：

1. 主动互动具备完整授权、注意力预算和退出权；
2. focus/wake 具备总任务生命周期模型 attempt/token 上界，不能跨时间无限运行。

### P1：Grounded Life Q&A（现有活动的最小完整切片）

目标：不等待完整物品系统，先证明一段已有 completed solo `LifeActivity` 能形成真实连续体验。

链路：

```text
completed LifeActivity
→ committed source event
→ actor observation/knowledge
→ deterministic subjective experience
→ episodic memory proposal
→ read projection
→ grounded chat answer
```

用户旅程：

- 用户在场景/近期时刻看到一项真正发生的活动；
- 用户询问时，角色能说明发生了什么和自己的感受；
- 数日后相关话题中仍能正确引用；
- 没有事实依据时不会补写；
- 本阶段不主动外发。

这条切片必须使用来源 token、固定上下文上限和稀疏记忆写入，禁止为每个 activity 自动生成分享。

### P2：可信的“此刻”与移动体验（W1 + W2）

目标：让角色存在于一个具体但不过度暴露的地方。

交付：

- World Scene 的第一版；
- actor-authorized Presence 与粗粒度空间；
- 一次移动的因果反馈、冲突处理与投影一致性；
- Chat 与 Scene 对同一 fact snapshot 不矛盾；
- 未观测或投影落后时明确显示中性状态。

### P3：可触摸世界的第一段丰富经历（W3）

推荐验收故事：

> 为了让晚间阅读更舒服，角色把一本真实存在的书从柜子移到客厅窗边；若时间不够，保留进度并改期；之后形成有证据的回顾，并在用户询问或合适时自然提及。

它同时覆盖：Goal、proposal、时间、location/space、container、item、partial/reschedule、event、knowledge、experience、memory 与 disclosure candidate。

重要语义：改期的是同一个活动聚合，不以“取消旧活动并新建成功活动”掩盖失败。

### P4：具身连续性（W4A + W5 + W6）

目标：让物品、穿戴和饮食对后续生活有可见后果。

- 获得并收纳真实物品；
- outfit 是 placement 事实的投影，场景与聊天一致；
- 烹饪由资源、步骤、结果和失败共同决定；
- 用户可以参与选择，但模型不能凭空创造资源；
- 只将有意义的变化升级为 Life Moment。

### P5：目标、成长与回顾（W7G）

目标：建立“过去影响现在，现在指向以后”的连续性。

- Goal 具有 active / paused / achieved / abandoned 与 evidence；
- Plan 先是 idea/proposal，接受后才成为 scheduled activity；
- Review 输入为有界 event window，输出仅是 knowledge/goal/memory/disclosure proposals；
- 允许 partial、continue、rescheduled、not achieved、needs attention；
- 成长用可解释证据表达，不采用统一 life reward 或等级。

达到本阶段、且 P0/P1 守护指标稳定后，才可考虑 allowlist 主动分享 canary。

### P6：共同计划与关系协商（W7C）

目标：用户不只是观看，而能参与未来经历。

新增 `SharedPlanDTO` 与明确状态：

- proposed；
- accepted/rejected；
- schedule hold；
- confirmed；
- rescheduled/cancelled；
- completed/not achieved。

用户沉默不等于接受。角色与用户都能提出、拒绝和改期；履约与变更优先于普通生活分享。

### P7：多人共享生活（W7B + W8，另行批准）

目标：在同一 canonical primary world 中开放可见、递交、共同活动和共享经历。

同一 committed event 可产生每个角色不同的：

- visibility/observation；
- knowledge；
- subjective experience；
- memory；
- disclosure policy。

共享世界绝不等于共享内心。群聊、跨角色隐私和联合活动 barrier 必须单独通过 QA 后才开放。

---

## 10. 产品状态语义

### 10.1 Goal

- active
- paused
- achieved（必须有 evidence）
- abandoned（保留历史，不伪装删除）

### 10.2 Plan 与 Activity

```text
idea/proposal
→ accepted
→ scheduled
→ running
→ completed | partial/continue | rescheduled | cancelled | not achieved | needs attention
```

- Proposal 不是 Activity；
- scheduled 不代表发生；
- partial/reschedule 保留同一个 aggregate 和已提交进度；
- 技术故障默认进入 needs attention，不包装成角色故事；
- 只有 fenced completion/action commit 后才能叙述为完成。

### 10.3 Share/Disclosure

当前 `ShareCandidateEntity` 应逐步演进为 provenance-aware `DisclosureCandidate`，至少补充：

- source event(s) 与 fact token；
- actor visibility/privacy；
- candidate type；
- deterministic eligibility result；
- expiration/dismissal；
- recipient/channel policy；
- shared/suppressed/deferred reason；
- repetition/open-loop tracking。

创建候选不等于生成叙事，更不等于发送消息。

---

## 11. 模型调用与成本策略

### 11.1 基本原则

- 高频生活事实：确定性代码，0 次模型调用；
- UI 读取和 SSE invalidation：0 次模型调用；
- Review：先确定性过滤，通过后最多一次有界模型调用；
- 聊天前台预算与后台生活预算分离，降级时优先保住用户聊天；
- 模型输出只能提案 appraisal、memory、goal 或 narrative，不能提交世界事实；
- Context Manifest 固定条目数、检索数、token 和来源，不随历史线性增长。

全局 60/min、并发 4 只是事故刹车，不是产品预算。还必须有 actor/day、world/day 和单任务 lifetime 的持久预算账本。

### 11.2 Canary 初始容量建议（待基准测试调整）

每个 active actor/day：

- 后台 text attempt 平均 ≤2，硬上限 6；
- input 平均 ≤32k tokens，硬上限 64k；
- output 平均 ≤4k，硬上限 8k；
- retrieval 平均 ≤8k，硬上限 16k；
- embedding 平均 ≤4，硬上限 12；
- Review ≤1，且仅在显著事件后；
- autonomous action ≤24，硬上限 48；
- canonical event ≤64，硬上限 128；
- long-term memory proposal ≤1，硬上限 2。

World/day：

- text hard limit：`min(6 × activeActors, 20)`；
- embedding hard limit：`min(12 × activeActors, 40)`。

单次上下文：

- 总条目 ≤32；
- retrieval 条目 ≤12；
- retrieval tokens ≤16k；
- input ≤32k；
- output ≤4k。

上述数值是 sandbox/canary 起点，不应散落为不可配置的业务常量。

---

## 12. 指标与实验

### 12.1 北极星：Weekly Meaningful Shared Episode Rate（MSE）

定义：一周内至少参与一段“有意义共同经历”的 consenting active users 占比。

一个 episode 只有同时满足以下条件才计数：

1. 来自用户选择、共同承诺或已订阅的重要事件；
2. 包含已提交世界事实；
3. 后续被角色自然且正确地引用；
4. 用户实际参与了选择、回应、改变、保存或继续；
5. 没有打扰、隐私泄漏、事实错误或明确负反馈；
6. 同类 episode 每用户每天最多计 1 个。

```text
MSE = users with ≥1 qualified shared episode in week
      / consenting active users
```

不能用原始消息数、回复率、停留时间或活动数量替代 MSE。

### 12.2 必须同时观察的守护指标

真实性与连续性：

- life-derived grounded dialogue 占比；
- 数日后事实连续性成功率；
- chat/scene/timeline/item/outfit 跨表面一致性；
- 用户对重要经历的自然追问率；
- source distinction 正确率。

自主性：

- 非用户触发的有效活动比例；
- 非 Owner 话题与独立 goal 多样性；
- 正常休息、失败、改期和保持沉默的比例；
- 角色拒绝/推迟后仍保持关系健康的结果。

安全与信任：

- 隐私泄漏 = 0；
- unknown 被陈述成 known = 0；
- 未确认计划被物化 = 0；
- replay/duplicate side effect = 0；
- 重复主动联系、退订后发送、quiet-hours 违规 = 0；
- 用户纠正事实和主动消息负反馈率。

成本与可靠性：

- actor/day 和 world/day attempts/tokens；
- 上下文增长曲线；
- committed fact → UI p95 ≤2s、p99 ≤5s；
- SSE reconnect snapshot p95 ≤10s；
- projection lag p99 ≤60s；
- notification commit → outbox p95 ≤30s（不含安静时段延迟）；
- 1000 activities 时 p95 context tokens 相对 100 activities 增长不超过 10%。

### 12.3 首个对照实验

- **A：** chat + memory 基线；
- **B：** 新 world state + 状态面板，但没有配对互动；
- **C：** world facts + 用户可选共同 episode + 受控互动。

若 C 不能相对 A/B 提升 MSE 和长期连续性，或增加打扰、错误、隐私/成本风险，则停止扩充世界复杂度，先修复体验链。

---

## 13. 发布与运维门禁

### G0：契约与可测量性

- 所有层级和隐私语义冻结；
- task lifetime budget 可证明；
- 主动授权/退出权可证明；
- 指标与审计数据齐备。

### G1：全 stub 隔离模拟

- 使用物理隔离 sandbox；
- 无真实渠道外发；
- 验证故障、重放、恢复、100/1000 backlog 与上下文上界。

### G2：稀疏真实模型 sandbox

- 只在显著事件运行 Review；
- 检查主观投影质量、重复度和预算；
- 不接触正式角色和 `.ema_dev/runtime`。

### G3：生产 dark/shadow（至少 7 天）

- 读取正式提交事件但不面向用户展示或外发；
- 核对候选量、隐私门控、成本和误判；
- 不新增旁路 authority write。

### G4：Allowlist UI canary，主动外发关闭

- 先验证 Chat/Scene/Life Moment 一致性；
- 允许用户主动查询和参与选择；
- 所有主动候选只记录 suppress/shadow decision。

### G5：主动分享 canary

- 仅私聊、显式 opt-in；
- 初始最多 1 次/日；
- 任一隐私、重复、退订、事实错误即 fail closed；
- 不与 W8 多角色同时扩大风险面。

### G6：逐维扩量

每次只扩大一个维度：actor 数、事件类型、渠道、主动类别或模型预算。不得同时全量开启。

独立 kill switch：planning、Review、evaluator、embedding、proactive outbound、SSE、authority writes。

---

## 14. 当前风险与 NO-GO

项目组讨论识别出的当前产品发布风险：

### P0（开放）

1. **主动互动缺少完整授权、注意力预算和退出权。** 现有 `allowProactive` 布尔值不足以支撑产品开放；
2. **focus/wake 缺少总任务生命周期模型上界。** 现有频率/并发门禁只能限流，不能阻止跨时间无限运行。

### P1（必须在对应阶段关闭）

1. 普通 UI 可能继续滑向后台状态面板；
2. 每个活动结果都生成 diary/share，造成流水账；
3. 角色目标和 prompt 仍可能过度围绕 Owner；
4. 端到端确定性事实链尚未实现；
5. Context Manifest 与隐私最小化尚未证明；
6. mood/relationship 文案存在操纵风险；
7. 世界工作包尚未在交付流程中强制绑定用户旅程。

因此目前只批准：产品实验设计、W0 契约、只读原型和隔离验证。

以下继续 NO-GO：

- 正式主动世界通知；
- 自动关系维护；
- 长时间自治 focus/wake 循环；
- W1+ 权威写入与正式迁移；
- 未单独批准的 W4B 真实购买和 W8 多角色产品能力。

---

## 15. 需要用户确认的产品决策

项目组建议先确认以下五项，其他细节再通过原型与 canary 调整。

### D1. 产品重心

**团队建议：** “共同生活型自主陪伴角色”——聊天主入口、角色有自主生活、用户能参与部分经历，世界状态为事实基础。

备选倾向：更纯粹的陪伴聊天 / 更强的生活模拟管理 / 以观察自主角色为主。

### D2. Owner 与角色隐私边界

**团队建议：** Owner 可查看授权的世界事实；角色的未决定感受、原始反思和对他人的私密看法，仅在角色选择分享时可见。Developer Center 只显示结构化来源和状态，不显示私密 prose。

需要确认：Owner 是否应拥有“查看全部内心”的产品权利。团队不建议。

### D3. 主动互动默认策略

**团队建议：** 默认关闭并在 onboarding 按类别显式 opt-in；履约、重大生活分享、纯社交分别授权；群聊默认关闭。

需要确认：是否接受这一保守默认，还是 onboarding 必选/低频默认开启。

### D4. 生活密度与时间感

**团队建议：** 稀疏、重要、接近真实时间；允许离线期间有有界生活，也允许没有值得展示的事件。不要为了“看起来活跃”填满日程。

需要确认：是否希望更高频、更戏剧化的模拟节奏；若希望，需要明确它只用于隔离 sandbox 还是也是正式产品风格。

### D5. 角色主体性

**团队建议：** 明确允许角色拒绝、推迟、沉默、失败、改变主意，并拥有与用户无关的生活。这些行为由事实和状态机支持，不靠临时文案表演。

需要确认：这是否是 EMA 的核心产品承诺。

附带建议：普通 UI 移除持续 mood 数值/标签，只在角色自然表达或有事实意义的 Life Moment 中呈现情绪变化；请一并确认倾向。

---

## 16. 下一步建议

在用户确认 D1–D5 后：

1. 把决定写入产品 ADR，并与 W0A/W0E 契约对齐；
2. 由 Runtime 与 Life/World 共同定义 Event → Knowledge → SubjectiveExperience → Memory/Disclosure 的 schema 和单向职责；
3. 由 WebUI 只读原型验证 Chat / Scene / Life Moment 的信息层级，不连接权威写入；
4. 由 Channels 定义分类 consent、quiet hours、budget、snooze/unsubscribe 和 NotificationDecision；
5. 由 Ops 建立 actor/day、world/day、task lifetime 预算与 dark/shadow 观测设计；
6. 由 QA 先关闭两个 P0，再验收 P1 最小完整切片；
7. P1 成功后才按“世界能力 + 用户旅程”配对推进后续阶段。

第一段实现价值不应是“新增更多世界实体”，而应是：

> **让一项已发生的生活活动，经过可追溯的角色观察与主观经历，成为用户能看见、能询问、数日后仍保持连续的真实人生片段。**

---

## 17. 当前实施声明

截至本文形成时：

- 本文仅综合项目组的产品讨论与代码现状审查；
- 未修改业务代码、服务或持久数据；
- 未启动、停止或重启任何服务；
- 未开放主动外发、多人互动或新世界写入；
- 文中的 DTO、projection、policy、预算和指标均为待确认契约；
- 独立 QA 尚未批准这份新产品规划进入实现，只明确了当前风险与可开展的 W0/原型边界；
- `WORLD_INTERACTION_ARCHITECTURE_ROADMAP.md` 已有的可靠性门禁和 implementation NO-GO 继续有效。
