# Ema 日常生活、兴趣与虚拟世界系统设计

## 1. 背景与目标

Ema 已具备长期记忆、作息、日程、主动聊天和自主活动能力，但主动行为仍主要围绕用户输入和历史对话展开。若角色没有持续发生的个人经历，主动聊天容易退化为问候、追问近况或重复旧话题。

本方案引入相互关联的四个领域：

1. **虚拟世界**提供稳定、可验证且随时间变化的生活环境。
2. **日常生活**让角色在没有用户输入时仍能持续行动。
3. **兴趣爱好**为活动提供长期动机、目标和成长轨迹。
4. **轻量上网**让角色有限度地接触现实信息并形成新发现。

目标不是构建复杂文字游戏，而是让角色持续产生具有因果关系的经历、情绪、观点和可自然分享的话题，使聊天呈现“用户的生活与 Ema 的生活相遇”的感觉。

## 2. 设计原则

- **连续性优先于复杂度**：少量持久、前后一致的状态比大量随机事件更真实。
- **系统维护事实，模型负责选择和理解**：时间、地点、天气、活动结果等客观状态不能完全由模型即兴编造。
- **用户不是角色生活的唯一中心**：角色应拥有自己的兴趣、目标和活动，同时保持对 owner 的陪伴。
- **生活不等于汇报**：活动产生分享候选，而不是每完成一件事就向用户通知。
- **现实与虚拟分层**：亲身经历、网络获知、用户告知、计划和想象必须有明确来源。
- **渐进变化**：兴趣、能力、关系和情绪需要通过多次经历缓慢变化。
- **成本可控**：世界演进尽量使用确定性逻辑，只有需要选择、理解和表达时调用模型。
- **不制造情感负担**：用户未回复可以影响会话节奏，但不应自动产生指责、依赖或情绪绑架。

## 3. 总体架构

```text
虚拟世界状态（时间、地点、天气、事件）
                    ↓
生活规划与活动执行（习惯、需求、机会）
                    ↓
兴趣目标与自主探索（进度、能力、疲劳）
                    ↓
经历、情绪、作品、记忆与分享候选
                    ↓
自然聊天 / 主动 chat / 后续 focus
```

建议新增领域模块：

```text
packages/ema/src/world/
packages/ema/src/life/
packages/ema/src/interests/
```

现有 scheduler 继续负责唤醒和触发，领域服务负责状态验证与变更；现有 memory、workspace 和 skills 负责沉淀、产物与外部能力。

## 4. 虚拟世界系统

### 4.1 世界时间

每个角色拥有明确的：

- 时区
- 当前日期、星期和时段
- 季节与节日
- 日出日落时间
- 当前作息阶段

时间由系统计算，并在活动规划与执行时作为约束。模型不得自行改变系统时间。

### 4.2 居住地与地点

第一阶段采用有限地点图，不建设完整地图：

```text
家：卧室、客厅、厨房、阳台
附近：街道、公园、咖啡店、花店、图书馆
```

地点数据至少包含：

```ts
interface WorldLocation {
  id: string;
  worldId: string;
  name: string;
  description: string;
  tags: string[];
  openHours?: string;
  availableActivityTypes: string[];
  weatherExposure: "indoor" | "outdoor" | "mixed";
}

interface ActorHome {
  actorId: number;
  worldId: string;
  locationId: string;
  timezone: string;
  privateLocationIds: string[];
  nearbyLocationIds: string[];
}
```

角色的当前位置应持久化。活动只有在地点开放、可达且适合时才可执行。

### 4.3 天气与环境

天气可以由现实 API 映射，也可以由带种子的本地规则生成，但同一时间段必须一致。天气影响活动选择和结果，例如雨天取消散步、低温增加室内活动倾向。

### 4.4 世界事件

第一版使用低频、有限模板事件：季节商品、展览、花期、快递、施工、临时停电等。系统决定事件是否发生，模型决定角色是否注意、参与以及如何理解。

```ts
interface WorldEvent {
  id: string;
  worldId: string;
  locationId?: string;
  type: string;
  title: string;
  facts: Record<string, unknown>;
  startsAt: number;
  endsAt: number;
  source: "world" | "calendar" | "weather";
}
```

## 5. 日常生活系统

### 5.1 活动模型

将现有 `activity` 扩展为持久化的生活活动实例：

```ts
interface LifeActivity {
  id: string;
  actorId: number;
  type: string;
  title: string;
  locationId: string;
  status: "planned" | "running" | "completed" | "cancelled";
  plannedStartAt: number;
  startedAt?: number;
  completedAt?: number;
  motivation: string;
  expectedOutcome?: string;
  result?: string;
  moodBefore?: MoodState;
  moodAfter?: MoodState;
  relatedInterestIds: string[];
  relatedMemoryIds: number[];
  experienceSource: ExperienceSource;
}
```

### 5.2 活动来源

- **习惯**：整理房间、阅读、照料植物、散步。
- **兴趣目标**：练习绘画技法、读完一本书、尝试一道甜点。
- **外部触发**：天气、世界事件、用户推荐、网络发现或承诺。
- **角色需求**：休息、独处、社交、整理记忆，但不建设惩罚性的“饥饿数值游戏”。

### 5.3 活动生命周期

1. `wake` 根据世界状态、已有日程、兴趣目标和近期记忆生成候选活动。
2. 规则层过滤时间、地点、重复度和成本不合适的候选。
3. 模型只在候选中进行人格化选择，并写明动机和放弃条件。
4. scheduler 到时触发活动。
5. 执行前再次验证环境；条件变化时改期、替代或取消。
6. 完成后生成结构化结果、兴趣变化、情绪影响和分享候选。
7. `sleep` 整理显著经历与未完成目标，不保存普通流水账。

## 6. 兴趣爱好系统

兴趣不能只是角色卡中的静态标签，应具有进度和阶段：

```ts
interface ActorInterest {
  id: string;
  actorId: number;
  topic: string;
  affinity: number;
  competence: number;
  curiosity: number;
  novelty: number;
  fatigue: number;
  status: "curious" | "active" | "resting" | "dormant";
  currentGoal?: string;
  lastEngagedAt?: number;
  totalEngagements: number;
  discoveries: InterestDiscovery[];
  relatedMemoryIds: number[];
}
```

状态含义：

- `affinity`：长期喜爱程度，变化缓慢。
- `competence`：通过真实活动推进的能力。
- `curiosity`：当前探索意愿。
- `novelty`：近期是否仍有新鲜内容。
- `fatigue`：重复参与后的暂时疲劳。
- `currentGoal`：下一阶段可验证目标。

兴趣演化遵循：一次接触形成好奇，多次主动参与形成兴趣，长期投入形成偏好与能力。用户提到一次新话题不能立即改写稳定兴趣。

## 7. 轻量上网接口

### 7.1 能力范围

第一阶段允许：

- 搜索网页并返回少量结果
- 读取指定页面正文
- 查询天气、作品、新闻和生活知识
- 保存来源、摘录与角色感想
- 将发现转化为兴趣进度或分享候选

禁止：

- 登录私人账号
- 发帖、评论、下单或支付
- 任意 JavaScript 自动化
- 下载并运行文件
- 未经确认代表用户进行外部操作

### 7.2 浏览预算

```ts
interface BrowsingBudget {
  maxSearches: number;
  maxPages: number;
  maxExtractedChars: number;
  maxDurationMs: number;
}
```

推荐一次自主探索最多搜索 2 次、阅读 3 页、运行 90 秒。完成后必须形成简短结果，失败或无新发现也要正常结束，不能递归浏览。

### 7.3 来源记录

```ts
interface WebDiscovery {
  id: string;
  sourceUrl: string;
  title: string;
  fetchedAt: number;
  excerpt: string;
  reliability: "unknown" | "low" | "medium" | "high";
  actorReflection: string;
}
```

来源摘录与角色感想分开保存。网络信息不能被描述为亲身经历。

## 8. 事实来源与世界边界

所有经历均携带来源：

```ts
type ExperienceSource =
  | "world"
  | "activity"
  | "web"
  | "conversation"
  | "imagination"
  | "system";
```

运行时提示应明确展示关键来源，避免以下混淆：

- 把网上看到的地点说成亲自去过
- 把用户所在地天气当成虚拟住处天气
- 把计划或想象说成已经完成
- 把模型推测写成客观事实

## 9. 情绪与精力

情绪采用低维、带原因并会衰减的状态，不直接决定所有行为：

```ts
interface MoodState {
  valence: number;
  arousal: number;
  socialEnergy: number;
  curiosity: number;
  stress: number;
  updatedAt: number;
  causes: MoodCause[];
}
```

人格决定相同事件的反应强度。用户暂时未回复只影响主动联系节奏，不应造成剧烈负面状态或对用户施压。

## 10. 从生活到聊天

活动完成后先生成分享候选：

```ts
interface ShareCandidate {
  id: string;
  actorId: number;
  experienceId: string;
  salience: number;
  emotionalIntensity: number;
  userRelevance: number;
  novelty: number;
  urgency: number;
  createdAt: number;
  expiresAt: number;
  status: "pending" | "shared" | "expired" | "dismissed";
}
```

适合分享的信号包括：

- 经历对角色意义较大或出乎意料
- 与用户近期话题、共同兴趣或承诺相关
- 角色在活动中自然想起用户
- 用户曾明确希望知道后续

分享策略：

1. 优先在下一次自然对话中提起。
2. 高显著性且允许主动联系时，才安排一次 `chat`。
3. 连续主动消息无人回应时自动退避。
4. 不发送“起床、吃饭、散步、读书”的流水账通知。
5. 分享时使用角色口吻描述感受，而不是活动系统字段或任务报告。

## 11. 与现有模块的结合

| 现有模块           | 扩展职责                                   |
| ------------------ | ------------------------------------------ |
| `wake`             | 读取世界状态，规划生活、兴趣活动和必要联系 |
| `activity`         | 执行生活、兴趣和轻量上网活动               |
| `sleep`            | 整理显著经历、兴趣进度与未完成目标         |
| `chat`             | 分享高价值经历、履约和自然联系             |
| `focus`            | 关注尚未结束的会话，不承担长期生活模拟     |
| 短期记忆           | 保存近期显著经历与当前状态                 |
| 长期记忆           | 保存稳定兴趣、重要发现与人生事件           |
| personality        | 保存稳定自我认知，不写活动流水账           |
| workspace          | 保存作品、阅读笔记、图片和收藏             |
| `web-search-skill` | 受预算约束的互联网探索                     |
| `schedule-skill`   | 安排活动和主动联系，避免重复任务           |

## 12. MVP 交付范围

### 阶段一：持久生活状态

- 角色时区、住处、当前位置和当前活动
- 最近完成的 10 个活动
- 基础情绪与社交精力
- wake 生成 3～6 个候选活动
- activity 记录结构化结果

### 阶段二：动态兴趣

- 每个角色 3～5 个初始兴趣
- 当前目标、进度、能力与疲劳
- 活动推进兴趣，重复活动提高疲劳
- 用户内容只能先提高好奇度

### 阶段三：轻量世界

- 家和 3～5 个附近地点
- 时间、季节和天气
- 少量环境事件
- 活动受地点、开放时间和天气约束

### 阶段四：受限上网

- 单次最多 2 次搜索、3 个页面
- 保存 URL、摘录、可靠性和角色感想
- 发现可推进兴趣或形成分享候选

### 阶段五：自然分享

- 活动不自动通知用户
- 建立分享候选队列
- 自然对话优先消费候选
- 主动分享遵循会话权限、冷却和无人回应退避

## 13. 数据一致性与安全要求

- 世界事件、活动状态和兴趣变更均持久化，并支持幂等执行。
- scheduler 重试不能重复完成活动或重复发送分享。
- 活动执行记录 `plannedAt/startedAt/completedAt`，崩溃后可恢复或标记中断。
- 上网接口使用域名、内容大小、超时和调用次数限制。
- 不保存账户凭据、Cookie 或用户私人网页内容。
- 所有外部事实保留来源；过时发现可以失效，不直接变成稳定记忆。
- 虚拟世界状态允许用户查看和纠正，但普通聊天不能任意篡改客观状态。

## 14. 观测与评测

建议记录不含消息正文的结构化指标：

- 每日计划、完成、取消和重复活动数
- 兴趣活动分布与疲劳分布
- 每次上网调用次数、耗时和有效发现率
- 分享候选产生、消费、过期和主动发送数量
- 主动分享后的 1 小时 / 24 小时回应率
- 同一生活话题的重复率
- 事实来源混淆率
- 活动与后续聊天的一致性
- 每个有效生活经历的模型与 token 成本

固定回放场景至少覆盖：天气改变计划、兴趣疲劳、网络无结果、用户推荐新兴趣、活动中断恢复、分享无人回应、虚拟与现实天气并存、计划尚未完成时被用户问起。

## 15. 非目标与后续方向

MVP 暂不实现：

- 完整地图、经济、物品和战斗系统
- 大量自主运行的 LLM NPC
- 无限制浏览器自动化
- 角色代表用户进行公开社交或交易
- 依靠负面情绪提高用户留存

后续可加入少量有限状态 NPC、可视化住处、作品展示和跨角色世界事件，但必须建立在持久状态、来源边界和成本评测稳定之后。

## 16. 验收标准

MVP 可视为成功需同时满足：

1. 用户不发消息时，角色仍会完成前后一致的生活和兴趣活动。
2. 角色能够在数日后准确接续自己的活动进度。
3. 主动聊天中至少一部分话题来自真实持久化经历，而非随机问候。
4. 不把网络信息、计划或想象错误描述为亲身事实。
5. 不因生活系统产生高频流水账或情感压力。
6. scheduler 重试和进程重启不会重复活动或重复分享。
7. 单日自主运行的模型调用和上网成本处于可配置预算内。
