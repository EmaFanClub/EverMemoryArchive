# 一位伙伴，一条会话

Studio 是窗口，伙伴在原机的 Penguin 项目里生活。原机为每个挂载的项目创建一个 [Runtime](../src/runtime.ts)。每位伙伴有自己的 [Actor](../src/actor.ts) 队列：发言、动作和引起她注意的事依次进入同一条 [Penguin 会话](../src/session.ts)。

```mermaid
flowchart TD
    S[Studio] -->|本机或配对代理| R[原机 Runtime]
    H[宿主组件] -->|world / observe| R
    T[日期变化和伙伴的约定] --> R
    R --> P[感知 Perception] --> A[注意选择 selectAttention]
    A -->|直接输入或选中的变化| Q[Actor 队列]
    A -->|新事件的线索| D[后台联想 Dreaming]
    D -->|旧原文只再判断一次| A
    D -->|查找相关经历| M[记忆 Memory]
    Q --> C[Penguin 会话]
    C -->|主动回忆| M
```

## 从一句话到稍后想起的事

**发言。** 你问：「今天想做什么？」原机先保存你的原话，再把它交给伙伴。她若用 `post` 向 `studio` 发出「我想看看薄荷」，你就会看见这句话。普通模型输出留在她自己的会话里。

**挥手。** 你点「挥手」，Studio 把动作交给 `world`。它和发言一样直接进入会话，但记在经历里，不冒充你的台词。「已挥手」只表示请求已受理，伙伴不必回答。

**分享近况。** 点「分享近况」，填入「刚到家」，点「分享」。稍后再分享「窗台上那只蓝花盆的土干了」。只有你主动提交的内容会传给 `observe`（`subject: "近况"`）。分享功能不读取窗口或聊天草稿，也不替你发言。

对伙伴而言，这是环境变化。[感知](../src/perception.ts)按来源和测量项保留现状：首次提交只记基准，再次提交「刚到家」会被忽略。换成花盆的近况时，[注意选择](../src/attention.ts)才对照她最后发出的那句话和已有约定。她刚才关心的是薄荷，没提过「近况」，于是先在后台找关联。

**延后联想。** [后台线程](../src/dreaming.ts)可能找出一周前的一句话：「窗台上那只蓝花盆里种的是薄荷。」即使启动时读过这句话，预热也不算把原文交给会话，更不会挤掉后来的现场线索。近况变了，她仍可能想起蓝花盆里的薄荷，不等你再来信就问：「要不要给薄荷浇点水？」

```mermaid
sequenceDiagram
    participant R as 原机 Runtime
    participant D as 后台联想
    participant A as 伙伴的同一条会话
    participant S as Studio
    R->>D: 窗台上那只蓝花盆的土干了
    D-->>R: 返回带来源、时间的旧原文
    opt 原文同时关联当前线索与关心的事，并带来新细节
        R->>R: 去重、排队，检查自主额度
        opt 额度允许
            R->>A: 交给她线索和回忆，不伪造来信
            opt 她选择发言，且 Penguin 批准 post
                A->>R: 保存台词
                R-->>S: 通知最新序号，Studio 补读对话
            end
        end
    end
```

暂时不值得打断她的原文可留到下一回合。同一条原文若在本次运行中已交给当前会话，后台就不再用它打断她。联想不会把旧事记成新经历，也不会递归查找。她也可以用 `act` 约定 `return_at`，给出未来时间和原因；新约定替换旧约定，到点只提醒一次。

## 什么时候不调用模型

读名单和历史、订阅消息、感知采样、后台查找本身都不调用模型。启动或恢复时只同步日期、预热已有线索并恢复约定；跨日可在后台联想，不会每天自动发言。暂停时拒收新输入，停下计时和后台联想，不补演暂停期间的日期变化。

发言和挥手是直接输入。被选中的被动事件、到期约定和主动浮现的回忆则走自主回合 `notice`。原机按 `allowance` 的当地日期核对日额和月额；未授权、当月有未结算费用，或余额不足一次预留，都不开启自主模型请求。结束后按 Penguin 计价写入 `expenses`，预留不是费用上限。

## 记忆的范围

[Memory](../src/memory.ts) 只读这位伙伴的消息和经历。新建会话用 `recent()` 选取近三天的原文，若没有则取最近一条。主动回忆 `recall(query)` 和后台联想 `associate(cue)` 都从近 30 天按线索挑选，前者还会查找更早的原文片段。三种读取每次各约 32 KiB，后台最多八条。保留整条原文，首条可超预算。时间窗不是保存期限，也不保证全部带入或找回。

构造 `new Runtime(file, open, cost, () => noMemory)` 可让三个读取方法都返回空列表。替换默认 `localMemory` 或使用内存库时，不启动本地联想线程。这样不会停止记录消息和经历，也不会清空 Penguin 会话、当前环境或已有约定。

## 原机装配与接口

[插件入口](../src/main.ts)只挂载已列出 `@penguinharness/ema` 且已存在 `ema.sqlite` 的项目。由原机在 `residents` 登记伙伴 ID、名字、人设、可选头像、专属 Agent、模型引用、通道 UUID 和会话 ID。首次创建会话使用伙伴的 `provider` 与 `modelId`，不改项目默认模型；续接时核对项目、Agent 和工作台来源。

[构建](../build.mjs)生成 `dist/main.js`、同目录的联想 worker `dreaming.js` 和 [MCP 服务](../src/ema-mcp.ts) `ema-mcp.mjs`。原机需一并部署。专属 Agent 以 stdio 注册服务 `ema`，命令为 `node dist/ema-mcp.mjs <通道 UUID>`。通道不授予权限；只接受 Penguin 在本轮批准、名称与参数匹配的工具调用，每次批准只能用一次。

[Studio 目录](../studio/directory.ts)按站点、项目、机器和伙伴 ID 固定目标，只用已有配对。原机对 `/api/ema` 下的请求核验登录和 `projectId` 访问权。除名单外均需伙伴 `id`，发言、挥手和近况按伙伴与 `turnId` 去重。

| 接口 | 用途 |
| --- | --- |
| `GET /personas` | 名单、暂停状态和感知概况 |
| `GET /persona/chat`、`POST /persona/chat` | 读对话；发送 `message` 和 `turnId` |
| `POST /persona/gesture` | `gesture: "wave"` 和 `turnId` |
| `POST /persona/status` | `value` 为非空近况，限 120 字符；另传 `turnId` |
| `GET /persona/events` | SSE 只推最新消息序号，[当前窗口](../studio/app.ts)按需补读 |
| `POST /persona/pause` | 用布尔值 `paused` 暂停或恢复 |

宿主还可调用 `world(projectId, id, input)` 传入直接事件，或用 `observe(projectId, id, input)` 提交被动事件或测量。输入含事件 `id`、`origin` 和 `text`；测量传 `subject` 与 `value`，可省略文字。这两个方法不是公开 HTTP 接口。当前来源为 Studio 发言、挥手、分享近况，以及本地日期和伙伴约定；尚未接入 Room、QQ 或常驻环境采样器。
