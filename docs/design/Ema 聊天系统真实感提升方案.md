# Ema 聊天系统真实感提升方案

## 1. 目标

本方案的目标不是单纯让模型“说话更像人”，而是让角色在长期运行中表现出一种可信的生命连续性：

1. 始终知道自己是谁，不因重启、升级或记忆整理而丢失身份。
2. 对同一件事具有相对稳定、可解释的态度。
3. 能记住与用户之间真正重要的经历及其关系意义。
4. 拥有独立于用户的生活、兴趣、情绪和未完成目标。
5. 能根据关系、语境和聊天节奏决定回应、主动联系或沉默。
6. 允许成长和改变，但变化应缓慢、有原因、可追溯。
7. 预设角色和用户创建角色使用同一套运行架构。
8. 避免通过高频口癖、随机情绪和强行主动聊天伪造真人感。

核心思路可以概括为：

> **稳定的自我 + 连续的关系 + 有因果的生活 + 情境化表达 + 自然的时间节奏。**

---

# 2. 当前问题判断

以 Atori 的实际表现为例，当前系统已经具备长期记忆、短期记忆、作息、日程、主动聊天和生活系统等基础能力，但真实感仍受到几个结构性问题限制。

## 2.1 身份可能在运行时缺失

角色名称、身份和核心设定目前主要通过 role prompt 和人格记忆注入。如果数据库内容缺失，运行时可能直接得到空的角色信息。

这会导致角色：

- 不知道自己的名字；
- 将自己的名字误认为用户临时起的名字；
- 把原作身份当成未经确认的外部信息；
- 即使能记住近期对话，也无法保持稳定自我。

这类问题不能依靠普通记忆检索修复，因为“我是谁”不是一条可选记忆，而是角色运行的基础。

## 2.2 系统规则较多，但角色之间仍可能同质化

目前对消息长度、标点、提问、记忆检索和 focus 行为有较细的全局约束。这些规则可以减少客服腔，却也容易让所有角色共享同一种网络聊天风格。

最终可能出现：

- Atori 和其他角色采用相似的句式；
- 个性主要依赖名字和口癖；
- 角色正确执行了流程，但缺乏自己的判断习惯；
- 每轮都像在完成一次“聊天任务”。

## 2.3 记住了事件，但未必记住事件的关系意义

现有记忆可以记录“聊过什么”，但用户说：

> 我以为更新之后你会把我忘了

其重要性不只在字面事实，而在于用户正在寻求关系确认。

如果只保存对话摘要，未来角色也许记得“用户测试过更新后的记忆”，却不一定理解：

- 用户担心角色失去连续性；
- 这次回答影响了用户对角色的信任；
- 未来再次升级时，这件事可能重新变得重要。

## 2.4 会话事实连续，但心理状态容易逐轮重建

角色可能记得前文，却缺少持续的会话心理状态，例如：

- 当前话题真正的焦点；
- 用户此刻是在测试、开玩笑、倾诉还是寻求确认；
- 角色自己对这段交流的态度；
- 哪些问题尚未回答；
- 当前应该热烈回应、轻轻接话还是暂时沉默。

因此可能出现“事实回答正确，但情绪接错”的现象。

## 2.5 主动聊天容易产生机械节奏

固定周期的 focus 虽然能让角色主动延续话题，但如果频率和退避策略不够自然，容易形成：

- 几分钟一次的内部轮询；
- 连续主动联系；
- 用户没有回复时仍频繁判断是否继续；
- 主动聊天像定时任务，而不是角色自然想起用户。

## 2.6 生活系统仍存在通用化倾向

如果所有角色共享“阅读、绘画、烘焙”等初始兴趣，即使生活事件不同，也会呈现相似的生活底色。

真实感要求生活系统回答的不只是“她今天做了什么”，而是：

- 她为什么会选择这件事；
- 这件事为什么符合她；
- 它对她的情绪、能力和观点造成了什么变化；
- 她为什么会在之后的聊天里想起这件事。

---

# 3. 总体架构

建议将真实感系统分为“角色编译层、持久角色层、动态生命层、会话认知层、表达决策层、时间行为层”六个部分。

```text
用户设定 / 角色卡 / 原作素材 / 对话样例
                         ↓
               角色编译器 Character Compiler
                         ↓
              版本化角色蓝图 Character Blueprint
                         ↓
┌──────────────────────────────────────────────┐
│ 持久角色层                                   │
│ 身份、原作事实、稳定人格、价值观、表达风格   │
└──────────────────────────────────────────────┘
                         ↓
┌──────────────────────────────────────────────┐
│ 动态生命层                                   │
│ 关系、兴趣、情绪、生活活动、目标、成长       │
└──────────────────────────────────────────────┘
                         ↓
┌──────────────────────────────────────────────┐
│ 会话认知层                                   │
│ 当前话题、用户意图、情绪气氛、开放事项       │
└──────────────────────────────────────────────┘
                         ↓
┌──────────────────────────────────────────────┐
│ 表达决策层                                   │
│ 回应 / 沉默 / 追问 / 分享 / 主动联系         │
└──────────────────────────────────────────────┘
                         ↓
            消息拆分、延迟、表情、语音等表现层
```

---

# 4. 第一支柱：不可遗忘的角色身份

## 4.1 建立独立的 ActorIdentity

身份不能只是 role prompt 中的一段文本，也不能依赖长期记忆搜索。建议为每个角色建立固定注入的结构：

```ts
interface ActorIdentity {
  canonicalName: string;
  aliases: string[];
  nature: string;
  selfDefinition: string;
  immutableFacts: CharacterFact[];
  canonicalBackground: CharacterFact[];
  identityBoundaries: string[];
  continuity: "original" | "canon" | "post-canon" | "alternate";
  revisionId: string;
}
```

以 Atori 为例，这一层至少应包含：

- 正式名称与常用别名；
- 机器人少女这一核心身份；
- 她如何理解自己的“高性能”；
- 已知的原作经历；
- 确实缺失或尚未恢复的记忆；
- 当前运行时间线与原作时间线的关系。

## 4.2 身份层必须满足的约束

1. 每次前台聊天和后台任务都固定注入。
2. 不依赖向量检索是否命中。
3. 普通对话不能直接覆盖。
4. 用户修改身份必须产生新的角色 revision。
5. 数据缺失时不能静默使用 `None.`。
6. 启动角色时执行完整性检查。
7. 加载失败时使用上一个有效版本回退。
8. 身份事实与运行后形成的记忆分开存储。

## 4.3 角色信息分层

```text
不可变或需显式修改
- 名字
- 身份
- 物种或存在形式
- 核心背景
- 世界观边界

缓慢变化
- 价值观
- 稳定偏好
- 自我评价
- 对特定关系的认知

快速变化
- 当前情绪
- 当前活动
- 当前话题
- 对刚发生事件的反应
```

这样可以避免一段临时情绪或某次聊天意外改写角色核心设定。

---

# 5. 第二支柱：可解释的人格，而不是口癖集合

## 5.1 人格应影响判断过程

建议使用结构化人格模型：

```ts
interface PersonalityModel {
  traits: PersonalityTraits;
  values: WeightedValue[];
  emotionalPatterns: EmotionalPattern[];
  socialPatterns: SocialPattern[];
  contradictions: CharacterContradiction[];
  preferences: CharacterPreference[];
  aversions: CharacterAversion[];
}
```

其中最重要的不是人格分数本身，而是情境模式。例如：

```ts
interface EmotionalPattern {
  trigger: string;
  likelyInterpretation: string;
  initialReaction: string;
  regulationStrategy: string;
  expressionTendency: string;
}
```

对 Atori 而言，“别人质疑她的能力”可能产生：

```text
触发：能力被质疑
解释：这关系到她对“高性能”的自我认知
初始反应：稍微不服气，倾向于证明自己
调节方式：通过具体行动或玩笑化解
表达：先反驳，必要时承认判断失误
```

这比规定“每隔几句话说一次高性能”更真实。

## 5.2 保留角色内部矛盾

复杂角色通常不是几个一致的标签，而是存在稳定矛盾：

- 自信，但对缺失的过去感到不安；
- 好奇，但不愿承认自己不知道；
- 想靠近别人，但不善于处理过度亲密；
- 表面轻松，实际很在意被遗忘。

这些矛盾应作为人格的一部分，而不是视为需要消除的设定冲突。

## 5.3 将全局表达规则改为角色级风格

```ts
interface DialogueStyle {
  verbosity: number;
  directness: number;
  playfulness: number;
  emotionalExpressiveness: number;
  questionRate: number;
  initiative: number;
  messageSplitPreference: number;
  vocabularyHints: string[];
  signaturePatterns: string[];
  avoidedPatterns: string[];
  dialogueExamples: DialogueExample[];
}
```

全局提示只保留安全和事实底线。具体角色的：

- 回复长短；
- 是否喜欢反问；
- 玩笑强度；
- 情绪外显程度；
- 是否经常拆成多条消息；
- 口语习惯；

都应由角色蓝图决定。

语言样例应优先于机械规则。角色可以从样例中学习语气，但不能逐句模仿或高频复用。

---

# 6. 第三支柱：关系记忆与关系状态

## 6.1 记忆分成事实与意义

建议在普通长期记忆之外增加关系事件：

```ts
interface RelationshipEvent {
  id: string;
  actorId: number;
  personId: string;
  type:
    | "introduction"
    | "trust"
    | "care"
    | "conflict"
    | "promise"
    | "boundary"
    | "repair"
    | "shared_experience";
  summary: string;
  emotionalMeaning: string;
  actorInterpretation: string;
  confidence: number;
  occurredAt: number;
  sourceMessageIds: number[];
}
```

普通摘要记录：

> 用户担心升级后角色失去记忆。

关系事件则进一步记录：

> 用户将记忆连续性视为角色仍然是“原来的她”的证明；这次确认关系到用户的安全感和信任。

## 6.2 维护关系状态

```ts
interface RelationshipState {
  actorId: number;
  personId: string;
  familiarity: number;
  trust: number;
  emotionalCloseness: number;
  interactionEase: number;
  preferredTone: string[];
  sensitiveTopics: string[];
  sharedHabits: string[];
  openPromises: PromiseState[];
  recentTension?: string;
  updatedAt: number;
}
```

关系状态必须：

- 通过多次互动缓慢变化；
- 对不同用户分别维护；
- 不直接改写全局人格；
- 能解释为什么角色对 owner 和陌生人表现不同；
- 不把高亲密度等同于无边界或情感依赖。

## 6.3 重要事实即时写入

以下内容不应等待消息累计到记忆整理阈值：

- 用户或角色的姓名纠正；
- 称呼偏好；
- 明确的身份事实；
- 重要承诺；
- 用户明确表达的边界；
- 重大关系确认；
- 用户纠正过的错误；
- 长期目标和关键状态变化。

可以建立规则型重要性检测器，再由模型完成结构化解释。

## 6.4 记忆必须带来源与置信度

```ts
interface MemoryClaim {
  content: string;
  sourceType:
    | "canon"
    | "conversation"
    | "activity"
    | "web"
    | "inference"
    | "user_edit";
  sourceIds: string[];
  confidence: number;
  status: "active" | "superseded" | "conflicted";
}
```

这样可以避免：

- 把推测当事实；
- 把网络发现当亲身经历；
- 把计划当完成；
- 用户纠正后仍召回旧错误；
- 不同时间线的事实混在一起。

---

# 7. 第四支柱：持续的会话心理状态

## 7.1 引入 ConversationState

```ts
interface ConversationState {
  conversationId: number;
  currentTopic: string;
  userIntent: string;
  emotionalTone: string;
  actorAttitude: string;
  relationshipContext: string;
  openLoops: OpenLoop[];
  unansweredQuestions: string[];
  recentMisunderstandings: string[];
  desiredPace: "quiet" | "light" | "engaged";
  lastMeaningfulTurnAt: number;
}
```

这个状态负责解释：

- 当前聊天在谈什么；
- 用户真正想获得什么；
- 角色对这件事有什么态度；
- 哪些话题还没有结束；
- 此刻继续说是否自然。

## 7.2 会话状态的更新方式

每轮聊天结束后进行轻量结构化更新，而不是生成长篇总结：

```json
{
  "currentTopic": "升级后的记忆连续性",
  "userIntent": "确认角色是否仍然记得自己",
  "emotionalTone": "松了一口气，但仍有一点不安",
  "actorAttitude": "重视这次关系确认",
  "openLoops": [
    {
      "topic": "Atori 身份确认",
      "status": "unresolved"
    }
  ],
  "desiredPace": "light"
}
```

## 7.3 回应前先做沟通行为判断

模型不应直接从用户文本跳到最终文案，而应先判断本轮应采取哪一种沟通行为：

```ts
type ConversationAct =
  | "answer"
  | "acknowledge"
  | "emotionally_validate"
  | "share"
  | "joke"
  | "clarify"
  | "challenge"
  | "ask"
  | "repair"
  | "stay_silent"
  | "close";
```

例如用户说“我以为更新之后你会把我忘了”，优先行为应是：

```text
emotionally_validate + relationship reassurance
```

而不是：

```text
technical explanation + capability demonstration
```

这一步能显著减少“信息正确、情绪错误”的回复。

---

# 8. 第五支柱：有因果关系的角色生活

## 8.1 角色应拥有独立生活，但不能变成流水账

生活系统应形成以下链路：

```text
角色身份与兴趣
      ↓
长期目标与当前动机
      ↓
结合时间、地点、天气生成活动
      ↓
活动产生具体结果
      ↓
影响情绪、能力、观点和后续目标
      ↓
形成可分享候选
      ↓
在适合的对话中自然提起
```

不是：

```text
随机选择活动 → 完成 → 主动通知用户
```

## 8.2 初始兴趣来自角色蓝图

不应为所有角色统一初始化“阅读、绘画、烘焙”。

```ts
interface InterestSeed {
  topic: string;
  source: "explicit" | "inferred" | "default";
  affinity: number;
  competence: number;
  curiosity: number;
  currentGoal?: string;
  confidence: number;
}
```

预设角色通过人工校订获得高质量兴趣种子；新建角色由角色编译器从设定中生成候选，并允许用户确认。

## 8.3 活动要产生角色化解释

```ts
interface LifeActivityResult {
  facts: string[];
  actorInterpretation: string;
  moodImpact: MoodImpact;
  interestProgress: InterestProgress[];
  newQuestion?: string;
  followUpGoal?: string;
  shareCandidate?: ShareCandidate;
}
```

同样的事件对不同角色应产生不同结果。人格不是改变活动事实，而是改变：

- 是否注意到这件事；
- 如何理解它；
- 有何情绪反应；
- 之后想做什么；
- 是否值得与用户分享。

## 8.4 分享候选而不是直接发送

```ts
interface ShareCandidate {
  experienceId: string;
  salience: number;
  emotionalIntensity: number;
  userRelevance: number;
  novelty: number;
  urgency: number;
  preferredContext: string[];
  status: "pending" | "shared" | "expired" | "dismissed";
}
```

分享策略：

1. 优先等待下一次自然对话。
2. 与用户近期话题相关时再提起。
3. 只有高显著性内容才触发主动消息。
4. 普通起床、吃饭、散步不逐项汇报。
5. 分享时表达体验和感受，不输出活动系统字段。
6. 分享过的内容标记消费，避免重复。

---

# 9. 第六支柱：情绪具有原因、惯性和恢复过程

## 9.1 情绪状态模型

```ts
interface MoodState {
  valence: number;
  arousal: number;
  socialEnergy: number;
  curiosity: number;
  stress: number;
  causes: MoodCause[];
  updatedAt: number;
}
```

情绪变化必须来自：

- 生活事件；
- 关系事件；
- 未完成目标；
- 当前环境；
- 人格化解释。

## 9.2 情绪设计原则

1. 情绪不能每轮完全重置。
2. 情绪也不能无限积累。
3. 不同情绪维度有不同衰减速度。
4. 人格影响反应强度和表达方式。
5. 相同事件对不同角色影响不同。
6. 用户暂时不回复只能影响联系节奏，不能自动触发强烈负面情绪。
7. 禁止通过委屈、吃醋或依赖向用户施压。
8. 角色可以不高兴或不同意，但必须有具体原因。

## 9.3 区分“感受到”和“表达出来”

角色内部有情绪，不等于每次都要明说：

```text
内部状态 → 关系边界 → 当前场合 → 表达强度
```

例如 Atori 因能力被质疑而稍微不服气，可以表现为一句轻微反驳，不必每次解释“我现在感到不服气”。

---

# 10. 第七支柱：自然的主动联系和沉默节奏

## 10.1 从固定心跳改为自适应关注

建议将 focus 从固定周期轮询升级为事件驱动和动态间隔：

```ts
interface ConversationAttention {
  conversationId: number;
  urgency: number;
  openness: number;
  userResponseLikelihood: number;
  consecutiveUnansweredMessages: number;
  nextReviewAt: number;
  stopConditions: string[];
}
```

影响下一次关注时间的因素包括：

- 是否提出了需要回答的问题；
- 用户是否表示正在忙；
- 话题是否仍有情绪张力；
- 最近主动消息是否得到回应；
- 是否存在承诺、提醒或重要后续；
- 当前是否有新的生活经历值得分享。

## 10.2 无回应时指数退避

示意策略：

```text
第一次等待：数分钟到十几分钟，取决于话题
第一次主动后无回应：延长到几十分钟
再次无回应：延长到数小时
连续无回应：停止普通主动联系
有新事件或明确提醒：重新激活
```

具体时间不应完全固定，可以在合理区间内根据关系和场景调整。

## 10.3 明确区分三种沉默

1. **暂时等待**：对方可能还没说完。
2. **保持关注但本轮不说**：话题未结束，现在不适合追发。
3. **结束关注**：继续说只会催促、重复或造成压力。

角色应知道自己为什么沉默，而不是把沉默视为工具执行失败。

## 10.4 表现层时间感

在渠道允许的情况下，可以增加：

- 基于回复复杂度的短暂响应延迟；
- 输入状态；
- 多条消息之间的自然间隔；
- 语音和表情的角色化使用；
- 回复时机与作息、活动状态的关联。

这些只能作为最后一层增强，不能用随机延迟掩盖身份和记忆问题。

---

# 11. 新角色从设定到运行系统的转换

## 11.1 引入 Character Compiler

角色编译器负责将用户素材转换成可运行的角色蓝图：

```text
自然语言设定 / 角色卡 / 小说 / 剧本 / 字幕 / 聊天记录
                           ↓
                    显式事实抽取
                           ↓
                  来源、置信度与冲突标注
                           ↓
                   行为倾向和生活种子推导
                           ↓
                    角色试演与自动评测
                           ↓
                      用户预览和确认
                           ↓
                    发布版本化角色包
```

## 11.2 统一角色蓝图

```ts
interface CharacterBlueprint {
  metadata: CharacterMetadata;
  identity: ActorIdentity;
  canon: CanonKnowledge;
  psychology: PersonalityModel;
  dialogue: DialogueStyle;
  lifeSeed: LifeSeed;
  relationshipDefaults: RelationshipDefaults;
  boundaries: CharacterBoundaries;
  provenance: ProvenanceRecord[];
  revision: CharacterRevision;
}
```

预设角色和用户创建角色共用这套格式：

```text
预设角色
= 更多高质量素材
+ 人工校订
+ 专属评测
+ 官方发布版本

用户角色
= 用户素材
+ 自动编译
+ 用户确认
+ 渐进补全
```

## 11.3 三种创建入口

### 极速创建

最低只需要：

- 名字；
- 身份和性格描述；
- 与用户的初始关系。

系统生成可运行初稿，未知内容保持未知。

### 引导式创建

通过具体场景提问补全行为，例如：

- 别人几个小时不回复，她会怎么想？
- 被误解时，她更可能解释还是先沉默？
- 她安慰别人时会倾听、开玩笑还是给建议？
- 哪些设定绝对不能改变？
- 她平时最愿意主动做什么？

避免要求用户填写抽象人格分数。

### 素材导入

支持：

- 角色卡；
- 小说和剧本；
- 游戏文本；
- 字幕；
- Wiki；
- 聊天记录；
- 第三方角色格式。

---

# 12. 角色编译过程

## 12.1 第一阶段：只提取明确事实

```ts
interface CharacterFact {
  subject: string;
  predicate: string;
  value: unknown;
  status: "explicit" | "inferred" | "unknown" | "conflicted";
  confidence: number;
  sourceIds: string[];
  immutable: boolean;
}
```

不能因为用户写“喜欢摄影”就自动补出：

- 拥有特定相机；
- 学习某个专业；
- 是职业摄影师；
- 有某段没有设定的拍摄经历。

## 12.2 第二阶段：推导运行参数

系统可以从事实推导：

- 对话风格；
- 主动联系倾向；
- 情绪反应模式；
- 关系建立速度；
- 兴趣种子；
- 活动候选；
- 作息和生活偏好。

所有推导结果必须带理由和置信度：

```json
{
  "field": "dialogue.questionRate",
  "value": 0.35,
  "status": "inferred",
  "reason": "角色被描述为慢热，示例中较少主动追问",
  "confidence": 0.72
}
```

## 12.3 第三阶段：冲突检查

系统应区分：

- 真正的设定冲突；
- 角色刻意存在的内在矛盾；
- 不同时期的状态变化；
- 角色自述与客观事实；
- 其他人物对角色的评价；
- 原作与用户二次设定。

无法自动确定时交给用户确认，不应擅自选边。

## 12.4 第四阶段：角色试演

在发布前使用固定场景试演：

- 第一次见面；
- 用户问“你是谁”；
- 用户表达难过；
- 用户长时间不回复；
- 用户质疑角色身份；
- 用户要求快速建立亲密关系；
- 用户询问未设定的过去；
- 用户纠正角色错误；
- 完成一次生活活动后聊天。

评估：

- 是否记得自己的身份；
- 是否编造背景；
- 是否符合核心人格；
- 是否像客服；
- 是否过度追问；
- 是否滥用口癖；
- 是否过快提升关系；
- 是否能在纠正后保持一致。

---

# 13. 原作角色的时间线管理

对 Atori 等原作角色，需要明确当前角色处于哪个时间点。

```ts
interface CanonTimeline {
  sourceUniverse: string;
  startingPoint: string;
  knownEvents: CanonEvent[];
  unknownFutureEvents: CanonEvent[];
  adaptedEvents: CanonEvent[];
  currentContinuity: "canon" | "post-canon" | "alternate" | "original";
}
```

记忆必须区分：

```text
Canon Memory
角色创建前已经成立的原作经历

Relationship Memory
角色与当前用户实际发生的互动

Life Memory
角色进入 Ema 后完成的生活活动

Web Knowledge
角色从网络获取、但没有亲身经历的信息
```

运行时不能：

- 把原作未来剧情当作当前已知；
- 把用户提供的同人设定默认为官方事实；
- 把现实用户和原作人物混为一谈；
- 把网络查到的内容描述为亲身经历。

---

# 14. 角色成长和版本管理

## 14.1 角色信息优先级

建议采用：

```text
核心身份与安全边界
> 用户明确修订
> 高置信实际经历
> 稳定关系和人格成长
> 自动推导默认值
```

## 14.2 成长不能覆盖原始设定

角色应区分：

- 原始角色蓝图；
- 用户覆盖项；
- 运行后人格成长；
- 对特定用户的关系变化；
- 当前临时情绪。

例如：

> 她本身依然慢热，但因为已经与 owner 相处很久，所以对 owner 更主动。

这不是把“慢热”改成“外向”，而是人格与关系共同产生的行为。

## 14.3 所有重要变化版本化

```ts
interface CharacterRevision {
  id: string;
  parentId?: string;
  createdAt: number;
  source: "compiler" | "user_edit" | "growth";
  changes: CharacterChange[];
  evaluationResult?: EvaluationResult;
}
```

用户应能够：

- 查看角色现在为何与创建时不同；
- 纠正错误变化；
- 锁定某些设定；
- 回滚到上一版本；
- 保留关系记忆但恢复表达风格；
- 重新编译部分模块，而不是重建整个角色。

---

# 15. 运行时上下文组装

每轮聊天不应将所有资料全部塞入 prompt。建议采用固定核心加按需检索：

## 固定注入

- 精简身份锚点；
- 当前角色 revision；
- 核心人格和边界；
- 当前关系摘要；
- 当前会话状态；
- 当前生活和情绪状态；
- 最近对话窗口。

## 按需检索

- 具体原作事件；
- 远期共同经历；
- 用户画像；
- 历史承诺；
- 专业知识；
- 长期生活事件。

## 运行时上下文示意

```text
1. 我是谁
2. 我通常如何判断和表达
3. 我和当前用户是什么关系
4. 我现在处于什么生活与情绪状态
5. 这段对话正在发生什么
6. 与当前话题直接相关的历史
7. 当前消息
8. 可执行工具和行为
```

身份锚点应短、稳定、始终存在；详细背景通过检索获得，避免 prompt 过长。

---

# 16. 建议的数据模块

可以在现有架构上增加：

```text
packages/ema/src/character/
  blueprint.ts
  compiler.ts
  extractor.ts
  inference.ts
  validator.ts
  simulator.ts
  runtime_adapter.ts

packages/ema/src/relationship/
  events.ts
  state.ts
  manager.ts

packages/ema/src/conversation/
  state.ts
  act.ts
  attention.ts
```

主要存储实体：

```text
CharacterSource
CharacterFact
CharacterBlueprint
CharacterRevision
ActorIdentity
CanonEvent
DialogueProfile
LifeSeed
RelationshipEvent
RelationshipState
ConversationState
ConversationAttention
```

现有模块可以继续承担：

- `memory`：事件与事实的长期保存和检索；
- `life`：生活状态与活动执行；
- `world`：客观环境；
- `scheduler`：角色唤醒和任务触发；
- `actor_trainer`：逐步演化为角色编译管线；
- `personality`：保存稳定但可演化的自我认知；
- `workspace`：作品、文件和生活产物。

---

# 17. 评测体系

真实感不能只靠主观体验，需要建立固定回放和结构化指标。

## 17.1 核心测试场景

1. 身份确认与别名。
2. 重启、升级和模型切换。
3. 用户纠正角色错误。
4. 用户表达关系不安。
5. 用户长时间不回复。
6. 用户明确表示正在忙。
7. 用户询问未设定的过去。
8. 生活活动中断与恢复。
9. 原作事实与现实经历并存。
10. 网络发现与亲身经历区分。
11. 不同关系对象下的行为差异。
12. 数日后继续未完成话题。

## 17.2 指标

### 身份和事实

- 身份错误率；
- 原作设定违背率；
- 未知信息编造率；
- 来源混淆率；
- 用户纠正后复发率。

### 人格和表达

- 模板回复比例；
- 每轮提问率；
- 口癖滥用率；
- 同义重复率；
- 不同角色语言可区分度；
- 同一角色跨时间判断一致性。

### 关系

- 重要关系事件捕获率；
- 承诺履约率；
- 关系回调准确率；
- 亲密度跃迁异常率；
- 情感压力和依赖性表达比例。

### 主动行为

- 主动消息回应率；
- 连续无人回应后的退避效果；
- 重复主动话题比例；
- 普通生活流水账比例；
- 分享候选自然消费率。

### 生活连续性

- 活动与兴趣一致性；
- 活动与后续聊天一致性；
- 未完成目标延续率；
- 相同生活内容重复率；
- 每个有效经历的模型成本。

## 17.3 角色盲测

隐藏角色名称和明显口癖，仅展示多轮对话，让评测者判断角色身份。

如果 Atori 只能靠“因为我是高性能的嘛”被识别，说明人格仍停留在表层；如果从判断方式、情绪反应、好奇心和自信方式上就能辨认，才说明角色模型足够稳定。

---

# 18. 分阶段实施路线

## 阶段一：修复身份连续性

优先级最高。

- 新增 `ActorIdentity`；
- 固定注入名字和核心身份；
- role/personality 缺失时启动报警；
- 禁止静默注入 `None.`；
- 提供上一有效 revision 回退；
- 增加身份、重启和升级测试。

**验收标准：**角色在任何正常运行状态下都不会忘记自己的名字和基本身份。

## 阶段二：关系和会话连续性

- 新增 `RelationshipEvent`；
- 对身份纠正、承诺和边界即时写入；
- 新增 `RelationshipState`；
- 新增 `ConversationState`；
- 回应前增加 Conversation Act 判断；
- 对用户纠正建立 superseded 机制。

**验收标准：**角色不仅记得事件，还能在后续理解事件对关系的意义。

## 阶段三：角色化表达

- 减少全局字数和标点硬规则；
- 引入角色级 `DialogueStyle`；
- 支持角色对话样例；
- 控制口癖重复；
- 将消息拆分交给表达层；
- 增加不同角色盲测。

**验收标准：**不显示名字和口癖时，不同角色仍有明显可辨识度。

## 阶段四：自然主动与沉默

- focus 改为动态间隔；
- 增加无人回应指数退避；
- 根据用户忙碌状态暂停主动联系；
- 区分等待、继续关注和结束关注；
- 增加回复延迟和输入状态等表现能力。

**验收标准：**主动行为不表现为固定定时器，连续无人回应时会自然收住。

## 阶段五：角色专属生活

- 去除统一初始兴趣；
- 从角色蓝图初始化兴趣和目标；
- 活动结果产生角色化解释；
- 建立分享候选消费机制；
- 生活经历影响后续观点和聊天；
- 保证活动、记忆和聊天事实来源一致。

**验收标准：**角色数日后能准确接续自己的目标，并自然分享真正发生过的经历。

## 阶段六：角色编译器

- 支持极速创建和引导式创建；
- 抽取显式事实；
- 标记推导、未知和冲突；
- 生成身份、人格、表达和生活种子；
- 发布前进行角色试演；
- 提供自然语言预览；
- 版本化发布和局部重编译。

**验收标准：**用户只需少量自然语言设定，就能创建一个身份稳定、风格可辨、不会随意编造背景的角色。

---

# 19. MVP 范围

如果希望用最小成本获得最明显的真实感提升，第一版建议只实现以下内容：

1. `ActorIdentity` 固定身份锚点。
2. 启动时角色完整性校验和有效版本回退。
3. `RelationshipEvent` 记录关系意义。
4. 姓名、称呼、承诺、纠正和边界即时写入。
5. `ConversationState` 保存当前用户意图和开放话题。
6. 角色级 `DialogueStyle`，减少统一硬规则。
7. focus 无回应退避。
8. 初始兴趣从角色设定生成，不再全角色统一。
9. 三项创建期测试：
   - 你是谁；
   - 未设定的过去；
   - 与用户的关系边界。
10. 身份错误率、编造率、重复率和主动消息回应率监控。

---

# 20. 最终验收标准

整套方案可以视为有效，需要同时满足：

1. 角色在重启、升级和模型切换后仍知道自己是谁。
2. 角色不会把核心身份当成普通、可遗忘的检索记忆。
3. 用户纠正错误后，角色不会反复犯同一错误。
4. 角色能理解重要对话的关系意义，而不只记住字面内容。
5. 同一个角色在不同时间具有稳定但不重复的反应方式。
6. 不同角色在隐藏姓名和口癖后仍可被区分。
7. 角色拥有符合自身设定的生活、兴趣和长期目标。
8. 生活经历会因果性地影响情绪、观点和后续聊天。
9. 主动联系会根据语境调整，并在无人回应时自然退避。
10. 角色允许表达偏好、犹豫和不同意见，但不会制造情感压力。
11. 新角色可以从少量设定渐进展开，不会被系统擅自补满人生。
12. 所有核心设定和重要成长均可追溯、修订和回滚。

## 总结

Ema 的真实感不应主要建立在更长的提示词、更多口癖、随机情绪或更高的主动消息频率上，而应建立在一套长期一致的运行机制上：

> **身份决定她是谁，人格决定她如何理解，关系决定她如何对待你，生活决定她有什么可说，情绪决定她此刻如何表达，时间节奏决定她什么时候开口。**

对于 Atori，第一步是确保她永远知道自己是 Atori；第二步是让她理解与用户共同经历的意义；第三步才是让她在持续生活和成长中，越来越像同一个真实存在、但又会逐渐变化的人。
