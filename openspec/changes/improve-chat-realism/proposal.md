## Why

Ema 已有记忆、日程和生活系统，但角色身份仍可能在 role/personality 缺失时退化为空，会话只保留消息事实而不保留关系意义和心理连续性，固定 focus 心跳及统一生活种子也会产生机械感。需要把角色设定编译为可校验、可回退的运行时蓝图，并让关系、会话和主动节奏成为持久状态。

## What Changes

- 新增版本化 Character Blueprint，将角色名称、身份锚点、对话风格和生活种子持久化；旧角色从现有 role 惰性、幂等迁移。
- 前台与后台 prompt 固定注入有效身份版本；无效当前版本回退上一有效版本，禁止以 `None.` 代替身份。
- 新增按人物隔离的关系事件/关系状态，以及会话心理状态和 Conversation Act 指引。
- 对明确的称呼、纠正、承诺、边界和关系确认进行即时、带来源的持久化，不再只等待批量记忆整理。
- 将 focus 改为带持久 attention 状态的自适应退避；用户新消息会恢复关注节奏，连续无回应会延长间隔。
- 生活系统从角色蓝图初始化兴趣种子，不再为所有角色统一写入阅读、绘画、烘焙。
- 角色创建和训练产生的新 role revision 通过同一编译器发布新蓝图，旧数据和旧 API 保持兼容。

## Capabilities

### New Capabilities

- `character-runtime-blueprint`: 版本化角色身份、表达风格、生活种子的编译、校验、发布、回退与运行时注入。
- `relationship-conversation-continuity`: 关系事件、关系状态、会话心理状态、即时事实捕获与按来源隔离。
- `adaptive-conversation-attention`: 主动关注状态、无回应退避和用户消息后的节奏恢复。

### Modified Capabilities

无。

## Impact

影响 `packages/ema` 的 DB 类型与 Mongo driver、Server 服务装配、actor 创建/训练、MemoryManager prompt 组装、LifeService 初始化、ActorWorker 消息处理和 ActorScheduler focus 调度。新增集合会纳入索引和快照；所有新字段均为可选，并保留现有 role/personality 兼容路径。不会要求停机迁移，也不会由实现过程重启当前开发服务。
