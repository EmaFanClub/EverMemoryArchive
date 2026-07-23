## Context

当前 role prompt、personality、conversation buffer、LifeService 和固定五分钟 focus 分别维护角色的局部状态，但没有统一、版本化的运行时角色契约。旧数据必须无停机迁移，开发环境已有热更新服务不得由本变更主动重启。

## Goals / Non-Goals

**Goals:**

- 用可校验、不可变 revision 提供固定身份锚点、角色级表达配置和生活种子。
- 对旧 role 做惰性幂等编译，当前 revision 无效时读取上一有效发布版本。
- 持久化按人物隔离的关系事件/状态和会话心理/attention 状态，并注入 prompt。
- 对高置信重要语句即时记录；focus 随连续无回应指数退避。
- 保留旧 API、role/personality 和已有生活数据。

**Non-Goals:**

- 本次不实现自动抓取小说/Wiki、外部角色卡格式或完整 LLM 试演 UI。
- 不自动编造未提供的 canon、家庭、年龄或共同经历。
- 不实现随机情绪、强依赖式留存策略或停机数据重写。

## Decisions

1. 使用 `character_blueprint_revisions` 保存不可变 revision，`ActorEntity.activeCharacterRevisionId` 只保存当前指针。相比把蓝图覆盖写入 actor，此方案可审计、回退且兼容旧 actor。
2. CharacterCompiler 首版采用确定性编译：名称来自 role.name，自我定义优先来自非空 role.prompt；空白角色仅生成“其余设定未知”的最小身份；可选配置由显式输入解析，未知保持空。旧 actor 首次加载时以 role 内容哈希生成稳定 migration revision。
3. 身份加载按“有效指针 → 最近有效 published revision → 由具有非空名称的 legacy role 幂等迁移”顺序执行。角色或 role 不完整时抛出完整性错误，不注入 `None.`。
4. 关系状态和 append-only 关系事件放在独立集合；会话心理和 attention 快照嵌入 conversation，因为它们与会话同生命周期且总是按 conversation id 读取。
5. 首版重要事实捕获只处理高置信中文/英文显式模式（称呼、纠正、承诺、边界、关系确认）；保存原消息 id、置信度和幂等 key，避免模型猜测立即成为事实。
6. ConversationState 从当前用户文本和 actor 的 think 做保守更新，只保存短摘要、开放意图和节奏；prompt 要求先选 Conversation Act 再表达。
7. focus 保持 Agenda recurring job 兼容，但每次触发按 attention 中连续未回应次数重排间隔；普通用户消息原子重置计数并将已有 focus 恢复到基础间隔。
8. LifeService 优先读取 blueprint.lifeSeed；蓝图没有兴趣时不凭角色名推测，只使用明确标为 default 的安全种子。已有兴趣不被覆盖。
9. 新集合加入 DBService 索引和 snapshot。全部字段/集合为增量式，不执行 drop、全量 rewrite 或进程重启。

## Risks / Trade-offs

- [Risk] 规则式重要事实检测漏掉隐含表达 → 保留现有 conversation rollup 作为低频补充，规则仅负责高置信即时路径。
- [Risk] role prompt 过长使身份锚点过大 → identity 仅展示名称、自我定义摘要和 immutable facts，完整 role 仍位于 `You`。
- [Risk] focus 任务与用户消息并发 → attention 更新使用单文档原子 `$set/$inc`，调度重排保持幂等。
- [Risk] 热更新过程中旧 Server 实例没有新服务 → 新逻辑通过可选服务和 legacy fallback 兼容；不主动停止或重启服务。
- [Risk] 自动编译误把推导当事实 → 首版只编译显式 role 内容，推导项标注 `inferred/default` 并保留来源。

## Migration Plan

1. 部署增量类型、driver、索引和服务；旧集合无需迁移。
2. 旧 actor 首次构建 prompt 或创建后，幂等生成 migration revision 并更新 active pointer。
3. 新 actor 创建时立即编译发布；训练更新 role 后发布新 revision，旧 revision 保留用于回退。
4. 如需回滚代码，旧 role/personality 和生活数据仍完整可读；新增集合可留存，不影响旧版本。
5. 实现和验证期间不调用 server stop/restart，不占用现有服务端口。

## Open Questions

- 后续 UI 如何展示 blueprint diff、手工锁定字段和执行角色盲测。
- 何时以 LLM schema extraction 替代首版规则式 compiler/detector。
