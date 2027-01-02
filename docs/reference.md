# 一位伙伴，一条会话

你在 Studio 说过「蓝花盆里种的是薄荷」，后来在 QQ 问「蓝花盆里种了什么来着？」，伙伴可以接着聊。原机为每个挂载的 Penguin 项目创建一个 [Runtime](../src/runtime.ts)。每位伙伴有自己的 [Actor](../src/actor.ts) 队列，来自不同地方的事依次进入同一条 [Penguin 会话](../src/session.ts)。

```mermaid
flowchart TD
    S[Studio] -->|本机或配对代理| R[原机 Runtime]
    H[已挂载的 World] -->|direct / observe / notice| R
    T[日期变化和伙伴的约定] --> R
    R --> P[感知 Perception] --> A[注意选择 selectAttention]
    A -->|直接输入或自主回合| Q[Actor 队列]
    A -->|新事件的线索| D[后台联想 Dreaming]
    D -->|旧原文只再判断一次| A
    D -->|查找相关经历| M[记忆 Memory]
    Q --> C[Penguin 会话]
    C -->|主动回忆| M
    C -->|获准的 post| S
    C -->|获准的 post| H
```

## 从一句话到稍后想起的事

你在 Studio 问：「今天想做什么？」原机先保存原话，再交给伙伴。她若用 `post` 向 `studio` 发出「我想看看薄荷」，你就会看到这句话。普通模型输出留在她自己的会话里。点「挥手」也能直接引起她的注意，动作记在经历里，不会替你写一句台词。「已挥手」只表示受理。

你点「分享近况」，提交「刚到家」。[感知](../src/perception.ts)只记下基准；再分享相同内容会被忽略。换成「窗台上那只蓝花盆的土干了」时，[注意选择](../src/attention.ts)才对照她最后的发言和已有约定。她关心的是薄荷，没提过「近况」，于是先在后台找关联。分享功能不读取其他窗口或聊天草稿。

[后台线程](../src/dreaming.ts)可能找出一周前你说起蓝花盆的那句话。它把眼前的变化和她关心的事连了起来，还带来了新细节。若自主额度允许，她有机会再想一想。启动时预热读过的原文仍能被唤起；暂时不值得打断她的，可留到下一回合。已在本次运行中交给会话的原文不会再打断她，联想也不会把旧事记成新经历或递归查找。

## 没人来信时，她怎么开口

有自主额度时，她可以用 `act` 给自己留个约定（`return_at`，未来时间和原因）：「傍晚再想想薄荷的事。」新约定替换旧约定。即使 Studio 已关、QQ 也没有新消息，原机到时仍会提醒她一次。若 QQ 在线并允许主动联系，她可以用 `post` 选择 `to: "qq"`，问「要不要给薄荷浇点水？」她也可以改在 Studio 留言，或觉得不必打扰你，什么都不发。

[QQ](../plugins/qq/index.ts) 首次接通本身也能引起她的注意。原机只记下「QQ 私聊已连接」或「QQ 群聊已连接」，不冒充你的来信。同一伙伴、同一绑定在原项目库中只记一次，重连不会反复提醒。只许回复时，这条通知不能用来向 QQ 发言。

提醒、选中的环境变化和浮现的回忆都走自主回合 `notice`。原机按 `allowance` 的当地日期核对日额和月额。未授权、当月有未结算费用或余额不够一次预留，就不开启自主模型请求。即使没发言，已运行的自主回合也按 Penguin 计价写入 `expenses`，预留不是费用上限。读名单和历史、订阅消息、采样和后台查找本身不调用模型；跨日可在后台联想，不会每天自动发言。

## 在 QQ 上，什么时候算回复

伙伴只收指定私聊的文字，或指定群里 @ 机器人的文字，不旁听普通群聊。和 Studio 发言、挥手一样，来信是直接输入，不要求自主额度。只有在这次来信的回合向原处发言才算回复，原机替她带上原消息 ID 和回复序号。回复失败不会自动改作主动发送。

每轮的 `origin` 说明事情来自哪里，`places` 列出 `studio` 和在线的地点。QQ 会注明「限回复当次来信」或「可回复或主动联系」。伙伴用 `post` 选地点，不能另填收件人。稍后想起来再发，或在 Studio 对话中选择发往 QQ，都算主动联系。除了 Penguin 批准本次工具调用，还要有该绑定的主动许可和可用的联系次数。

[QQ 传输](../plugins/qq/transport.ts)逐条发送，`posted` 是从第一条起连续获确认的条数。`confirmed` 表示平台确认，不代表对方已读。比如第一条获确认、第二条超时，回执是 `posted: 1, status: "unknown"`；明确拒绝则为 `rejected`。遇到异常就停，不自动补发，结果不明时先核实。

## 哪些事会被记住

Studio 对话记在 `messages`。QQ 来信和她已获确认的发言分别以 `qq` 和 `qq:partner` 记入 `experiences`，可供回忆，不会同步到 Studio。上例中只有第一条算她说过的话。原机另在 `qq_receipts` 登记发送状态。平台已确认但本地保存失败时，回执会提示，不要重发。

[Memory](../src/memory.ts) 只读这位伙伴的消息和经历。新建会话用 `recent()` 选取近三天的原文，若没有则取最近一条。主动回忆 `recall(query)` 和后台联想 `associate(cue)` 都从近 30 天按线索挑选，前者还会查找更早的原文片段。三种读取每次各约 32 KiB，后台最多八条。保留整条原文，首条可超预算。时间窗不是保存期限，也不保证全部带入或找回。

构造 `new Runtime(file, open, cost, () => noMemory)` 可让三个读取方法都返回空列表。替换默认 `localMemory` 或使用内存库时，不启动本地联想线程。这样不会停止记录消息和经历，也不会清空 Penguin 会话、当前环境或已有约定。

## 原机装配与接口

[插件入口](../src/main.ts)只挂载已列出 `@penguinharness/ema` 且已存在 `ema.sqlite` 的项目。由原机在 `residents` 登记伙伴 ID、名字、人设、可选头像、专属 Agent、模型引用、通道 UUID 和会话 ID。首次创建会话使用伙伴的 `provider` 与 `modelId`，不改项目默认模型；续接时核对项目、Agent 和工作台来源。

[构建](../build.mjs)生成 `dist/main.js`、同目录的联想 worker `dreaming.js` 和 [MCP 服务](../src/ema-mcp.ts) `ema-mcp.mjs`。原机需一并部署。专属 Agent 以 stdio 注册服务 `ema`，命令为 `node dist/ema-mcp.mjs <通道 UUID>`。通道不授予权限；只接受 Penguin 在本轮批准、名称与参数匹配的工具调用，每次批准只能用一次。

原机以 `Runtime.attach(partner, place, world)` 为伙伴挂载一个 [World](../src/world.ts)，地址 `studio` 保留。World 启动时获得专属端口：`direct` 交付直接输入，`observe` 交给注意选择，`notice` 让重要变化直接排入自主队列。事件按伙伴、地点、来源事件 ID 去重；`accepted` 只表示受理。暂停会断开连接、拒收新输入、停下计时和后台联想；恢复时重连、恢复约定，不补演暂停期间的日期变化。

[Studio 目录](../studio/directory.ts)按站点、项目、机器和伙伴 ID 固定目标，只用已有配对。原机对 `/api/ema` 下的请求核验登录和 `projectId` 访问权。除名单外均需伙伴 `id`，发言、挥手和近况按伙伴与 `turnId` 去重。

| 接口 | 用途 |
| --- | --- |
| `GET /personas` | 名单、暂停状态和感知概况；`awareness.places` 为各已挂载地点的连接状态 |
| `GET /persona/chat`、`POST /persona/chat` | 读对话；发送 `message` 和 `turnId` |
| `POST /persona/gesture` | `gesture: "wave"` 和 `turnId` |
| `POST /persona/status` | `value` 为非空近况，限 120 字符；另传 `turnId` |
| `GET /persona/events` | SSE 只推最新消息序号，[当前窗口](../studio/app.ts)按需补读 |
| `POST /persona/pause` | 用布尔值 `paused` 暂停或恢复 |

## 在原机接入 QQ

当前可选的外部地点是 QQ。原机管理员在 Penguin 插件设置「EMA · 官方 QQ 机器人」（`ema-qq`）保存 `projectId`、`appId` 和密钥 `appSecret`。[挂载入口](../plugins/qq/host.ts)只连接这个已启用的项目，不从旧配置推断收件人。修改设置会停止旧连接，保存后需重载插件。

项目 `ema.sqlite` 还需由原机预置 `qq_binding` 表，且只能有一行。`partner`、`ipcId` 对应 `residents` 中的伙伴实例，`appId` 对应机器人，`kind` 和 `targetId` 指定一个私聊（`c2c`）或群（`group`）。每次收发都复核绑定。只安装 Studio 不会建立绑定。

`proactive` 为 1 才允许主动联系，改为 0 仍可回复。群主关闭主动推送后，原机会记住这个限制，重启也有效。重新开启只解除平台侧的限制，不会替原机授权或唤醒伙伴。

`dailyProactiveCap` 为 `NULL` 时不另限次数，0 禁止主动联系，正整数按伙伴的 `allowance.timeZone` 限制每天的次数，时区无效则只许回复。一次主动 `post` 即使分几条发，也只算一次。首条明确被拒或未提交不占次数；结果不明或部分已发仍占一次。回复不占次数。

查看 `GET /api/ema/personas` 中这位伙伴的 `awareness.places.qq`：`true` 表示已连通，`false` 表示已挂载但不可用（包括暂停），缺少此键表示未挂载。这里不返回目标地址或凭据，也不表示已获主动许可。
