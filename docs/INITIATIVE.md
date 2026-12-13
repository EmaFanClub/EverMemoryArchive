# 主动破冰 / Outgoing initiative

> 新版将对话指导和记忆模型拆开，参见 [Native 组装与升级](./NATIVE.md)。

该策略按 persona 和已固定的 World 路线显式启用。它不是新的角色卡，不替换
人格锚点，不扩展发送目标。适合已经同意主动交流的个人空间。未配置时沿用原节奏。

```toml
# 在已有 activities.personas.<id> 段中加入，保留原 world/channel_id/scope。
[activities.personas.example]
world = "qqbot"
channel_id = "qqbot:group:EXAMPLE"
initiative = "outgoing"
min_wake_minutes = 45
max_wake_minutes = 90

[activities.personas.example.quiet_policy]
mode = "enforce"
time_zone = "Asia/Shanghai"
quiet_hours_start_minute = 1410
quiet_hours_end_minute = 450
recent_user_grace_minutes = 0
```

- **主动节奏由角色判断**。默认不按气泡数或交流轮数截断，也不根据一次没回复强制延迟。
  上面的配置只保留休息时段。已有部署若要取消旧数值，需要从本角色的 quiet_policy
  中移除 `daily_proactive_cap`、`min_cooldown_minutes`、`max_consecutive_unanswered`。
  三项分别控制当地每日主动轮数、冷却、未回复退让，单独显式配置即可启用相应策略。
  正数日限保留旧的两轮约定余量；零为关闭。不要把它当成 QQ 的消息条数。
  `[world.qqbot].proactive_daily_limit` 是可选的本地应用级主动消息上限（UTC 日，每个气泡一条）；
  不配置时不申请本地额度，零仍禁止主动推送。平台的实际权限、额度和拒绝始终有效。
- **长回合**。持久 Actor 默认以 180 秒无进展作为状态核对点，活跃的工具链不受整轮三分钟限制。
  没有有效进展且宿主报告的活动时间不再变化时，停止等待并报告结果未确认，不自动重发。
  显式 timeoutMs 仍是硬截止时间，临时评测会话保持原超时语义。
- **醒来不是发消息**。在途约定与下一次空闲机会分别计算，先到者唤醒。
  不提前兑现未来的约定。对方未回时不催促；没有新内容可安静结束。
  明确承诺可越过普通免打扰和冷却；只有显式配置每日轮数时才检查承诺额度。
  未确认送达的承诺五分钟后仅复核一次，不盲重发；仍未确认标记 failed。
  这不是端到端恰好一次发送保证。浏览、听歌等照旧受对应预算与许可约束。
- **只在同一条路线延续**。启动时读取最近三次主动话题，避免重复。
  安静活动产生的真实发现可用 `ema memo add --kind memo --tag keepsake`
  在当前 scope 留存，后续按相同 scope 读取至多三件，用过后归档。
  空唤醒仍不进入对话记忆；发现不等于双方的共同经历。
- **稳定角色、缓慢调整**。仅选择 memory = actor 时，D₀ 以前台模型 low 提取事实，
  D₁ 以 high 做压缩盲评。辅助版 D₀ 可就明确反馈提名一种开场偏好；自主版不读写这种分类。程序匹配对方原话，
  按本地日期去重，不把未回复当成负面反馈。只从同一 scope 的有效场景重算；
  28 天内最近五个反馈日中至少三天支持相同偏好才采纳，两次调整间隔至少七天。
  仅调整探索、玩笑、旧话续接、均衡之间的倾向，不训练基座权重或改写人格。
- **停用**：移除 initiative 和自己加入的时间/策略覆盖，重新载入插件。
  保留聊天、原始归档及原有日程。模型覆盖另在 model.personas.<id> 中管理。

验证：`pnpm --dir packages/ema exec vitest run tests/initiative.spec.ts tests/self-schedule.spec.ts`。
