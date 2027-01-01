# 两条对话路径

[工作台界面](../studio/app.ts) 调用[伙伴目录](../studio/directory.ts)，按伙伴来源选择接口。

```text
本机 Penguin → EMA Studio
  ├─ 已配对原机 → Penguin 代理 → 原机已发布的 use-ema → 原机档案与会话
  └─ 本地伙伴   → /api/ema → 项目 Runtime → 伙伴 Actor → 宿主 Session
```

## 原机：沿用已发布的接口

- 从 `GET /api/projects/{projectId}/machines` 读取现有连接，不发起配对或重连。
- 经 `/server/{machineId}` 代理访问原机的 `/api/plugins/@penguinharness/use-ema`。
  这是原机已发布的对外契约，本版没有替换原机运行时。
- 工作台用 `GET /personas` 列出伙伴，用 `GET /persona/chat` 读取记录，用 `POST /persona/chat` 发送消息。
  发送成功但未返回对话时，只再读取一次记录。
- 伙伴键包含工作台所在站点、项目、来源机器和伙伴 ID。断连时不会把消息交给同名或同 ID 的本地伙伴。

## 本地：宿主授权后才有伙伴

- [src/main.ts](../src/main.ts) 在 `/api/ema` 下提供同名的名单和对话接口，校验登录用户和项目访问权。
  宿主模块通过 `Ema.locals` 注册项目、伙伴 ID、名称和 Session 工厂；客户端不能指定工厂。未注册时名单为空。
- [src/runtime.ts](../src/runtime.ts) 按项目使用 `ema.sqlite` 保存本地对话、暂停状态和请求标识。
  发送前按伙伴 ID 与 `turnId` 去重。即使执行中断，同一标识也不会触发第二次执行。
- [src/actor.ts](../src/actor.ts) 将同一伙伴的输入排队，依次交给宿主提供的持续会话。
  框架不内置模型；只有会话显式调用 `tools.post('studio', messages)` 才写入伙伴台词，私语留在会话中。
- 本地暂停会阻止自主通知（`notice`），不拦截直接输入（`studio`、`world`）。工作台另将暂停中的对话设为只读。
