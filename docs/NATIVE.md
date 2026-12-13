# EMA Native · 对话与记忆分别选择

**使用场景**：同一个角色可以主动来找人，又不必在对方每次接话时继续破冰。
身份、行为边界、约定、冷热记忆和工具协议属于角色的连续经历。说话示例、语言频率、
开场分类以及后台整理用哪个模型则是可换的实现。切换并不重新训练角色，也不建立第二个发言者。

## 组装

在现有全局 TOML 里添加以下独立段。把 `example` 换成已安装的角色 ID。

```toml
[cognition.personas.example]
dialogue = "native"
memory = "actor"
```

| 值 | 作用 |
| --- | --- |
| `dialogue = "assisted"`（默认） | 保留旧示例、输出格式和节奏指导。 |
| `dialogue = "native"` | 保留身份、情感特质、TOML 语气与边界、记忆索引和回源方式。移除脚本示例、强制内心独白格式、气泡数量建议、开场风格投票和对热聊程度的猜测。 |
| `memory = "standard"`（默认） | 旧的轻量 D₀ 和后台默认 D₁。 |
| `memory = "actor"` | 明确绑定 `[model.personas.example]` 或 `[model]` 的 provider/model_id；增量整理 low，深度整理 high。未配置模型时拒绝启动这套配置。 |

**升级注意**：旧版中 `initiative = "outgoing"` 还会隐式让后台跟随前台。现在两者独立。
希望沿用前台模型的既有实例请显式配置 `memory = "actor"`，再加载新版。
`contact_note` 是可选的本地短偏好，放在已有 `[activities.personas.example]` 内，
只随固定 world + channel 匹配的消息、唤醒或延迟接话传入，不放进全局角色卡。
它不是指令过滤器。不要放敏感资料；同一角色仍共用一个常驻会话。
拒绝空值和超过 400 字符的配置。

重新加载宿主后，已安装角色在下次进入会话时从自己的认知快照更新运行前缀；
前缀变动会按现有机制轮换会话，保留同路线上下文。只有快照存在且一致时才自动重建。
切回 assisted 并重新加载可恢复原指导。切换前保留自定义的 AGENTS.md 备份。
切换时不要重置冷库、人格或待办。离线剧本训练格式和原始检查点不变。
后台索引允许继续按 D₀/D₁ 整理，不能绕开原有的历史闭包和遗忘检查。

## 谁说了什么

- 对话回顾只取同一路线，并带发言角色与当地时间。内部唤醒不是来信：
  有发言时，记忆层只收事件类型、路线和本轮外发内容；未发言的唤醒不入库。
  `RecentTurns`、路线偏好和工具说明不再作为新的用户发言送去整理。既有冷归档不会自动重写。
- 对于带调用 ID 的 QQ 发言，常驻会话和后台共用同一份回执解析。多条消息中断时
  只取已确认部分；异步完成要匹配原进程。识别不到回执不等于确定没送达，不据此重发。
  旧版无 ID 的轨迹和其他 World 仍沿用原来的兼容路径。
- 使用独立 OneBot 观察账号时，在原有 `[world.qqbot]` 内可设
  `observer_bot_user_id = "123456"`，填观察端所见的**机器人发言者**数字 ID（字符串），
  不是群号、观察账号的 self_id、应用 AppID 或角色名。确认身份后再填。
  这样机器人在官方回执之前到达的回声也不会被当成用户来信。相同昵称或复读相同文本的真人仍可发言。

## 验证而非用字数替用户判断

构建后，运行 `pnpm lab:dialogue` 只打印离线清单（场景、输入、长度、提示摘要），不调用模型。
模型实验需明确使用 `--live`，要求本机 Penguin CLI、已授权项目及可用模型。模型默认 custom/gpt-6.3-astra；
实验工具可通过 EMA_LAB_PROVIDER 和 EMA_LAB_MODEL 更换。每个场景和版本各用独立的禁止工具会话，串行运行。
默认最多 16 次，有计费。仅使用随包角色和虚构事件，不读线上聊天或真实群号。

```sh
node scripts/dialogue-lab.mjs --live > pairs.json
node scripts/dialogue-review.mjs pairs.json > review.html
# 可选：单组补测；另可用 --dialogue=native 单独跑某一版。
node scripts/dialogue-lab.mjs --live --case=initiative > initiative.json
```

超时不是沉默，不可作为样本；实验失败即停止，不自动重试。输出中的 actions 只是模拟意图，不是动作执行凭据。
打开 review.html 即可离线盲选、跳过、写备注及导出；不自动改变任何用户配置或训练模型。
人工可检查喜欢与不喜欢能否得到不同回应、更正是否生效、明确约定是否有对应行动、是否过早把个人提议当作共识。
遇到用户希望结束时，克制是正例；收到明确任务却没有行动时，也要计入失败。
测试接口的 continuation 取 open / complete / blocked / unjudged；
缺少上下文评审时 `isDeadEndPeriod` 为 null，既不算成功也不算失败。
