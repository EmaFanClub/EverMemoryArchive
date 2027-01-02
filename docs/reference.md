# 一个伙伴，一条会话

伙伴住在原机的 Penguin 项目里。Studio 是与她交谈的窗口。关掉窗口不会停止角色，换台电脑也不需要复制档案。

```text
Studio ── 本机或 Penguin 配对代理 ──► 原机 /api/ema
                                        │
World 直接输入 ──────────────────────► 项目 Runtime
选中的变化、自己约定的时间 ───────────►   │
                                        ▼
                          同一伙伴的 Actor 队列
                                        │
                             Penguin 持续会话
                              │       │       │
                            post     act    recall
                              │       │       │
                         Studio 台词  约定    经历
```

## 原机与生命周期

[入口](../src/main.ts)随 Penguin 插件启动。仅为已列出 `@penguinharness/ema`、且项目目录已有 `ema.sqlite` 的项目挂载 [Runtime](../src/runtime.ts)。没有登记的项目返回空名单，不建伙伴。启动时恢复暂停状态和未到期的约定；关闭时撤销计时，等已进入队列的回合收尾，再关闭数据库。

每个伙伴在 `residents` 登记自己的 ID、名字、人设、可选头像、专属 Penguin Agent、模型引用（`provider`、`modelId`）、工具通道 UUID 和会话 ID。原机的 Penguin 管理模型和权限。Agent 以 stdio 注册名为 `ema` 的 MCP 服务：Node 运行本插件的 `dist/ema-mcp.mjs`，参数为该伙伴的通道 UUID。

首次输入由 Penguin 按伙伴选定的模型创建会话，不更改项目默认模型。之后只续接匹配本项目、Agent 和工作台来源的会话。运行时不读取旧版目录、旧会话句柄或旧接口。

## 一次输入

[Studio 目录](../studio/directory.ts)用已有配对访问原机，伙伴由站点、项目、机器和伙伴 ID 确定。名单、读写对话、暂停分别走 `/api/ema/personas`、`/api/ema/persona/chat`、`/api/ema/persona/pause`。原机核验项目访问权。消息用伙伴 ID 和 `turnId` 去重；请求中断也不重演同一动作。

[Actor](../src/actor.ts)串行处理 Studio 来信、World 的直接输入和已选中的注意事件。后两者通过宿主组件方法 `world` 和 `notice` 传入来源、事件 ID 与内容，不是公开接口。暂停阻止新输入。当前没有挂载 QQ、三维房间或持续环境采样器，框架不会凭空生成这些事件。

[会话](../src/session.ts)的普通文字留在角色自己的上下文里。只有 Penguin 已批准且属于本轮的 [工具调用](../src/ema-mcp.ts)才生效：

- `post` 向 `studio` 发送一条或多条消息。对话只显示来信和已发出的台词。
- `recall` 在该角色的对话与经历中按原文片段查找。第一次建立会话时带入近期经历，之后靠会话续接。每次取回约 32 KiB，保留完整条目，不裁掉库里的原文。
- `act` 的 `return_at` 记下角色下次想回来思考的时间和原因，新约定替换上一次。到点产生一次注意事件，不轮询、不代写台词。

## 自主行动

`allowance` 保存已授权的时区、日额、月额和单次预留。自主事件进入队列后，先按当地日期计算余额。未授权、上笔未结算或剩余额度不足一次预留时，不发起模型请求。执行后把 Penguin 对本次会话时间段的计价记入 `expenses`，影响下一次准入，不丢弃已经发生的行动。预留不是对最终费用的保证。没有约定或外界事件时，不会为维持在线而定时调用模型。
