# 主动破冰 / Outgoing initiative

> 新版将对话指导和记忆模型拆开，参见 [Native 组装与升级](./NATIVE.md)。

该策略按角色和已绑定的 World 路线显式启用，只表达欢迎主动交流的意愿。
它不启动角色，也不授予发送权。主动联系前仍须核对[授权、设备、时机和对方是否忙碌](reference/world.md#qq-来信与主动联系)。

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
  角色的每日主动轮数不是 QQ 的消息条数。
  `[world.qqbot].proactive_daily_limit` 是可选的本地应用级主动消息上限（UTC 日，每个气泡一条）；
  不配置时不申请本地额度，零仍禁止主动推送。平台的实际权限、额度和拒绝始终有效。
- **长回合**。持久 Actor 默认以 180 秒无进展作为状态核对点，活跃的工具链不受整轮三分钟限制。
  没有有效进展且宿主报告的活动时间不再变化时，停止等待并报告结果未确认，不自动重发。
  显式 timeoutMs 仍是硬截止时间，临时评测会话保持原超时语义。
- **观察不是发消息**。`min_wake_minutes` 和 `max_wake_minutes` 调整[空闲观察间隔](reference/attention.md)，默认 120–240 分钟。正在活动或阅读时，观察时间会随之变化。
  [旧排期](reference/migration.md#兼容路径的删除条件)只可查看或取消，不再到点唤醒，也不凭约定绕过免打扰。
- **主动交流与记忆整理分开配置**。`initiative = "outgoing"` 不选择后台模型。
  D₀ 归档新增回合并更新记忆索引，D₁ 压缩索引并盲评遗忘情况。
  `memory = "actor"` 让两者使用角色模型，推理强度分别为 `low` 和 `high`。
  两种对话模式都不按历史开场标签推断用户偏好，也不把未回复当成负面反馈。
- **停用**：移除 initiative 和自己加入的时间/策略覆盖，重新载入插件。
  保留聊天、原始归档及原有日程。模型覆盖另在 model.personas.<id> 中管理。

验证：`pnpm --dir packages/ema-penguin exec vitest run tests/initiative.spec.ts`、`pnpm --dir packages/ema-action exec vitest run tests/quiet-policy.spec.ts`、`pnpm --dir plugins/use-ema exec vitest run tests/self-schedule.spec.ts`。
