# 两条对话路径

[工作台界面](../studio/app.ts) 调用[伙伴目录](../studio/directory.ts)，按伙伴来源选择接口。

```text
本机 Penguin → EMA Studio
  ├─ 已配对原机 → Penguin 代理 → 原机服务 → 原机档案与会话
  └─ 本地伙伴   → /api/ema → 项目 Runtime → 伙伴 Actor → 宿主 Session
```

## 原机：查名单时选择服务，对话时固定地址

- 从 `GET /api/projects/{projectId}/machines` 读取现有连接，不发起配对或重连。
- 经 Penguin 的 `/server/{machineId}` 代理，先向原机请求同版接口 `GET /api/ema/personas?projectId={projectId}`。
- **只有这次名单请求返回 404**，才在同一原机改查已发布的 `GET /api/plugins/@penguinharness/use-ema/personas`。
  空名单、拒绝访问、超时或其他错误都不触发切换。本机名单返回 404 时视为空名单。
- 伙伴键固定工作台所在站点、项目、来源机器、伙伴 ID 和服务。读取与发送都使用该服务的 `/persona/chat`。
  对话请求即使返回 404 也不改投。若 POST 成功但未返回对话，只向原地址再发一次 GET 读取记录。

## 本地：宿主授权后才有伙伴

- [src/main.ts](../src/main.ts) 为 `/api/ema` 校验登录用户和项目访问权。未注册伙伴时名单为空。
  宿主模块通过 `Ema.locals` 注册项目、伙伴 ID 和名称，绑定 `{ open, tools? }`，其中 `open` 是 Session 工厂，`tools` 是可选的授权工具。
- 宿主组件可调用 `Ema.world` 或 `Ema.notice`，传入项目 ID、伙伴 ID 和事件 `{ id, origin, text }`。
  这两个入口不是 HTTP 接口，事件发送方不能指定会话或工具。
- [src/runtime.ts](../src/runtime.ts) 按项目使用 `ema.sqlite` 保存本地对话、暂停状态和请求标识。
  发送前按伙伴 ID 与 `turnId` 去重。即使执行中断，同一标识也不会触发第二次执行。
- [src/actor.ts](../src/actor.ts) 将同一伙伴的输入排队，依次交给宿主提供的持续会话。
  框架不内置模型；只有会话显式调用 `tools.post('studio', messages)` 才写入伙伴台词，私语留在会话中。
- 本地暂停会阻止自主通知（`notice`），不拦截直接输入（`studio`、`world`）。工作台另将暂停中的对话设为只读。
