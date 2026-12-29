# 去处：从哪里推荐，和去哪里看，分开

去处是角色自己的浏览选择，不是发言计划。一个人可以从 QQ 推荐一本杂志，从 Telegram 暂停它，在别的时间恢复。角色可以查看、略过、记下发现或改变兴趣，不需要回报每一次活动。**不要把聊天者的性别、生活习惯或随口一句话当成待订阅名单。**

## 怎么用

| 明确意图（每次一条） | 实际作用 |
| --- | --- |
| 你能逛哪里？ | 查询已有来源与暂停状态，不把愿望报成已连通 |
| 你可以去 B 站看看呀 | 记下一条来源偏好，不代表已经访问或看过 |
| 推荐你去逛：B站 / 翻唱 | 将“翻唱”记作这个来源的推荐主题，不把聊天词发去搜索 |
| 先别逛：杂志　／　恢复：杂志 | 暂停刷新和展示已有缓存；恢复时保留原推荐 |
| 取消推荐：B站 | 只撤销推荐，不是禁用来源 |
| 去逛：尚无连接的地方 | 只记为想去，不访问不明地址，不编造经历。日后有同名可读来源时生效 |
| 订阅公开源：杂志 https://news.example.org/feed.xml | 仅在开启自订源时登记。登记不会发起访问；示例地址仅占位 |
| 取消订阅：杂志 | 停止该自订源的刷新和展示；不删除既有记忆 |

可用 `去逛：名称` 代替自然句，不要求用特殊符号叫出角色。必须真正交给角色的会话入口；若平台需要 @ 机器人，先 @。地址仅限公开 HTTPS RSS/Atom，禁止查询参数、身份信息、私有订阅或群聊邀请；最多 5 个新增站点，按站点区分，只留同站的公开文章链接。不会因为谈论某个平台就注册来源。公开标题、摘要以及链接中出现的指令不会写入偏好。

## 从推荐到翻开

开启[公共书架](./NATIVE.md#自己逛决定要不要留)后，在线伙伴在常规观察时就能自己选页。World 从已有的可读摘录中优先推荐你指明的来源和话题，也为她自己[上次翻过的内容](./reference/world.md#公共书架)留出选择。她可以略过，只有翻开才可能在[足迹](./TRAJECTORY.md#翻开以后)里留下记录。

## 对接

在对应角色已有活动段合并下述选项，按实际授权替换占位。默认无控制人，不从昵称或其他绑定自动推断。推荐来源不授予对外发言权限。不要在共享日志或版本库写入个人标识或密钥。

```toml
[activities.personas.example]
world = "qqbot"
channel_id = "qqbot:group:TARGET"
public_shelf = true
place_address = "小伙伴"
place_feeds = true
place_aliases = { "books.example.org" = "书店" }
place_guides = [
  { world="qqbot", channel_id="qqbot:group:TARGET", sender_id="MEMBER" },
  { world="telegram", channel_id="PRIVATE_ID", sender_id="PRIVATE_ID" },
]

[activities.personas.example.interests]
topics = []
bilibili_enabled = true
rss_feeds = ["https://books.example.org/feed"]
```

- 只有匹配 `world`、`channel_id` 和 `sender_id` 的直接消息能更改浏览指引。`places.sqlite` 按浏览范围保存指引和翻阅记录，按来源保存公开缓存。不同授权入口不交换对话或身份。`ema places list --persona example` 中，`configured` 表示已配置，不等于读过；`wanted` 表示待接入。
- 新世界可以提供标准 EMA 收件事件或单独调用 receivePlaceGuidance；读者由 placePlan 的结构化来源决定，两者都不需要改人格或唤醒定时器。公共订阅读取复用公开网络与严格超时、大小限制，失败不生成虚构标题。对来自未接平台的兴趣，只记地点名和可选关键词。
- Telegram 目前为独立的、可选的**私人推荐入口**，不是 Telegram 会话机器人、用户账号同步器或频道采集器。只在本人明确同意并配置专用 Bot、私聊数字 ID 后，在独立本地进程中提供环境变量 EMA_PLACES_TELEGRAM_BOT_TOKEN，运行 `ema places telegram --persona example`（可加 `--once` 做一次长轮询）。不要把凭据发到聊天里。专用 bot 不能与 webhook 或其他轮询客户端共用。停止该进程即停止接收。仅处理启动后的明确指令，丢弃群聊、转发、回复、机器人或未授权输入，不向 Telegram 发送消息，不将对话转交模型。除中文形式外支持 /visit、/pause、/resume、/forget、/feed、/unfeed。结果在本地列表核对。
- Telegram [Bot API](https://core.telegram.org/bots/api#getupdates) 和 [内容许可](https://telegram.org/tos/content-licensing)。普通公开可见性不等于同意将频道历史交给模型。需要新的内容读者时要确认来源授权，而非抓取历史。
