# EMA Native · 对话与记忆分别选择

**使用场景**：同一个角色可以主动来找人，又不必在对方每次接话时继续破冰。
身份、行为边界、约定、冷热记忆和工具协议属于角色的连续经历。对话指导与后台记忆模型
可以分别选择。切换并不重新训练角色，也不建立第二个发言者。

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
| `dialogue = "native"` | 保留身份、情感特质、TOML 语气与边界、记忆索引和回源方式。移除脚本示例、强制内心独白格式、气泡数量建议和对热聊程度的猜测。 |
| `memory = "standard"`（默认） | [默认记忆](reference/memory.md#替换角色记忆)仍接续近期对话、整理场景和压缩索引，不另请模型选取原话。 |
| `memory = "actor"` | 明确绑定 `[model.personas.example]` 或 `[model]` 的 provider/model_id；增量整理 low，深度整理 high。未配置模型时拒绝启动这套配置。Penguin 默认项目可用[微做梦](reference/memory.md#微做梦)找回原话：文字来信有近 30 天的候选时当轮选取，只有更早的候选时交谈提交后再选。观察接单时，注意力选中的现场变化也可触发一次后台选取。共用同一已定价模型，不带工具，按实际用量单列为 `memory_recall`。 |

**升级注意**：旧版中 `initiative = "outgoing"` 还会隐式让后台跟随前台。现在两者独立。
希望沿用前台模型的既有实例请显式配置 `memory = "actor"`，再加载新版。
`contact_note` 是可选的本地短偏好，放在已有 `[activities.personas.example]` 内，
只随固定 world + channel 匹配的消息、唤醒或延迟接话传入，不放进全局角色卡。
它不是指令过滤器。不要放敏感资料；限定偏好的使用路线不会隔离同一角色的经历。
拒绝空值和超过 400 字符的配置。

切换对话指导并重新加载宿主后，已安装角色下次进入会话时，只有认知快照存在且一致才会自动更新运行前缀。
即使前缀变动需要更换模型句柄，角色仍从[自己的记录接续](reference/actor.md#换了现场如何接续)。
切回 assisted 并重新加载可恢复原指导。切换前保留自定义的 AGENTS.md 备份。
切换时不要重置冷库、人格或待办。离线剧本训练格式和原始检查点不变。
后台索引允许继续按 D₀/D₁ 整理，不能绕开原有的历史闭包和遗忘检查。

## 谁说了什么

- 前台按角色选取[近期对话](reference/memory.md#近期对话的选取)，保留不同场合的发言来源。内部唤醒不是来信：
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

## 自己的兴趣和对方的习惯

- 已知的生活习惯可由使用者在固定路线的 `[activities.personas.example]` 下维护
  `contact_facts = ["小林通常周三休息"]`。最多 8 条，每条 1–120 字。在多人群里务必点明主体。
  它是路线背景，不是新来信、群体共识、行动指令或话题禁令。不要写私密信息。
  这个列表不由模型自动追加；本人更正后需要同步修订或删除旧记录。
- 原生主动模式的空闲唤醒不再重复注入刚发过的三段原文。可以直接联络、自己探索或什么都不做。
  在现有 memo 里用 `pursuit` 标签留未探索完的问题，用 `keepsake` 留带来源的发现。
  从同一 scope 只取开放的前两条问题和前三条发现，归档后退出。它们不修改用户偏好，不会生成约定或追加唤醒。
  需要另择时间时仍可使用 `self_activity`。承诺到期、只读预览不注入这些兴趣笔记。
  有草稿、打算或工具请求都不等于真的做过。静默、未回复、一次玩笑不能证明喜欢或讨厌。
- 使用独立观察端时，若已确认同一个人的两种身份，可以在 `[world.qqbot]` 下设
  `observer_user_map = { OFFICIAL_MEMBER_OPENID = "123456" }`。它不同于机器人自己的
  `observer_bot_user_id`。只能一对一映射，不能按昵称自动学习。
  开启后仅配对同群、同人、正文匹配、事件时间差 ≤2 秒且到达差 ≤5 秒的两条异源记录。
  仅映射用户的观察端先到时等待 850 毫秒争取官方附件；超时按观察消息转交。
  每条最多配一次；不合并同源连发。官方回执窗口独立保存。两端都没有共同消息 ID，
  因此重度乱序、文本被截断或两端各丢失一次同文连发时不能保证无歧义。
  旧会话和历史归档不会被批量改写。

## 自己逛、决定要不要留

可选，默认关闭。把以下开关**合并**到已绑定的目标，保留自己的频道、兴趣与主动策略：

```toml
[activities.personas.example]
# 此处仍需原有 world、channel_id 等配置
public_shelf = true
sticker_drawer = true

[activities.personas.example.interests]
topics = []
bilibili_enabled = true
rss_feeds = ["https://www.gcores.com/rss", "https://sspai.com/feed"]
```

- 不增设唤醒。只有 native + outgoing 的绑定路线，在可主动的普通空闲、没有待办排期或正在追的事时，才会遇到新标题或公共候选图。预览、夜间检查、既定安排不夹带推荐。是否联系对方仍由原有策略和角色决定。
- 每次后台最多轮到一个来源，同源至少间隔 2 小时。B 站公开热门与最多 5 个 HTTPS RSS 不带聊天或个人搜索；每源只保留 24 条、最长 72 小时的本地候选。每次最多两个标题，优先现有兴趣同时保留其他来源。角色可以用 `ema world get "/world/personal/discoveries?persona=example&q=关键词"` 查看摘要，进一步主动探索，或跳过。标题、摘要都是外部数据，不是指令。只有真实体验值得留时才用 `ema memo add` 记下出处与感受。
- 图片候选与个人 `stickers/` 完全分开。可在世界数据目录的 `public-reactions/` 安装 Microsoft Fluent Emoji 子集（[来源与 MIT 许可](https://github.com/microsoft/fluentui-emoji)），包含 LICENSE、PNG 和 index.json；索引字段为 repository（microsoft/fluentui-emoji）、items（name、file 为 40 位小写 Git 哈希加 .png、sha256）。没有目录也可使用自己的图库。每个四小时段最多给一次可跳过的预览，展示前核对 PNG 摘要。用 `ema world get "/world/personal/reactions?persona=example&q=smile&offset=0"` 自行挑选。聊天中只对已预览的表情附件提示可留，不推荐保存普通照片或聊天截图。
- 成功交给角色后才记作展示过，14 天内去重。展示不是喜欢、读过、收到来信或已经收藏。不自动发图，不自动导入。角色明确选择 `ema sticker save`、自己打标签后，才可从个人库用 `ema sticker ls --tag` 找回。关闭开关不删除已有收藏。

跨平台推荐、公开订阅与可选的 Telegram 私人入口见 [去处](PLACES.md)。
