# EMA Native · 对话与记忆分别选择

**使用场景**：同一个角色可以在[常规观察](reference/attention.md#观察范围与联系权限)时主动联系已授权的群，也可以在对方接话时沿着原话题聊下去。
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
只随匹配世界和频道的来信或延迟接话传入，不放进全局角色卡。
它不是指令过滤器。不要放敏感资料；限定偏好的使用路线不会隔离同一角色的经历。
拒绝空值和超过 400 字符的配置。

切换对话指导并重新加载宿主后，已安装角色下次进入会话时，只有认知快照存在且一致才会自动更新运行前缀。
即使前缀变动需要更换模型句柄，角色仍从[自己的记录接续](reference/actor.md#换了现场如何接续)。
切回 assisted 并重新加载可恢复原指导。切换前保留自定义的 AGENTS.md 备份。
切换时不要重置冷库、人格或待办。离线剧本训练格式和原始检查点不变。
后台索引允许继续按 D₀/D₁ 整理，不能绕开原有的历史闭包和遗忘检查。

## 谁说了什么

- [外部来信](reference/actor.md#提交与回执)按角色排队。平台确认一条就记一条，首条确认和来信一起入档，不等整轮任务结束。
  角色正常听完但没说话，只记来信。延迟接话不是来信，偏好和工具说明也不算用户原话。
- [发言确认](reference/world.md#qq-来信与主动联系)要有原频道返回的有效消息编号。没有确认不等于没发出去，不能按断流自动补发。
  [会话进度](reference/actor.md#游标与传输)另在回合提交时更新。设备独立发出的消息，下次接续时再补。
- 使用独立 OneBot 观察账号时，在原有 `[world.qqbot]` 内可设
  `observer_bot_user_id = "123456"`，填观察端所见的**机器人发言者**数字 ID（字符串），
  不是群号、观察账号的 self_id、应用 AppID 或角色名。确认身份后再填。
  这样机器人在官方回执之前到达的回声也不会被当成用户来信。相同昵称或复读相同文本的真人仍可发言。

## 验证而非用字数替用户判断

构建后，运行 `pnpm lab:dialogue` 只打印离线清单（场景、输入、长度、提示摘要），不调用模型。
模型实验需明确使用 `--live`，要求本机 Penguin CLI、已授权项目及可用模型。模型默认 custom/gpt-6.3-astra；
实验工具可通过 EMA_LAB_PROVIDER 和 EMA_LAB_MODEL 更换。每个场景和版本各用独立的禁止工具会话，串行运行。
两版各 7 个场景，全部实跑共 14 次模型请求，有计费。仅使用随包角色和虚构事件，不读线上聊天或真实群号。

```sh
node scripts/dialogue-lab.mjs --live > pairs.json
node scripts/dialogue-review.mjs pairs.json > review.html
# 可选：单组补测；另可用 --dialogue=native 单独跑某一版。
node scripts/dialogue-lab.mjs --live --case=invite > invite.json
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
- 在个人手账里，可用 `pursuit` 标签留未探索完的问题，用 `keepsake` 留带来源的发现。
  笔记不会成为定时唤醒。`ema schedule ls` 和 `ema schedule cancel <id>` 只用于[查看或取消旧排期](reference/migration.md#兼容路径的删除条件)。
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

- `public_shelf` 允许查阅已有缓存。`ema world get "/world/personal/discoveries?persona=example&q=关键词"` 可查标题和摘要。每源最多保存 24 条，只取 72 小时内的有效候选。开关本身不启动抓取，也不唤醒角色。没有缓存就没有候选。
- 使用 `native` 对话，固定路线设为 `initiative = "outgoing"` 且有 `scope` 时，收到匹配世界和频道的来信才可能看到[翻开摘录的选项](reference/world.md#世界与适配器)。每次最多列两个来源和标题，选择并通过复核后才读摘录。标题和摘录都是外部资料，不是指令。
- `sticker_drawer` 允许查询公共表情，不自动推荐或导入。可在世界数据目录的 `public-reactions/` 安装 Microsoft Fluent Emoji 子集（[来源与 MIT 许可](https://github.com/microsoft/fluentui-emoji)），包含 LICENSE、PNG 和 index.json；索引字段为 repository（microsoft/fluentui-emoji）、items（name、file 为 40 位小写 Git 哈希加 .png、sha256）。用 `ema world get "/world/personal/reactions?persona=example&q=smile&offset=0"` 查找。
  个人图库 `stickers/` 独立保存。用 `ema sticker save` 收藏、标注后，可用 `ema sticker ls --tag` 查找。关闭公共表情不会删除已有收藏。

跨平台推荐、公开订阅与可选的 Telegram 私人入口见 [去处](PLACES.md)。
