# Party · 听见群聊，不替角色说话

[World 的群聊旁听模块](../ema-world/src/worlds/party.ts)不是另一个人格，也不需要单独启动进程。它只回答一件事：这条**旁听**到的消息，有没有可靠证据说明不该作为新的来信？

- A 引用了 B 的消息，B 是其他成员：保留为有限的群聊背景，不打断角色手上的事。
- A 引用的是角色自己：交给原有对话流程判断，**不保证回复**，更不推断 A 在赞同。
- 只有一句没引用的话、引用找不到、已过期或存在歧义：没有证据就不拦。两分钟前的旧事件不当新来信。
- 明确 @ 角色仍走官方通道。Party 不开回复窗口、不发消息、不创建定时任务。

## 作为组件使用

工作区内从私有包 `@prism-shadow/ema-world` 导入。每个世界实例创建一个监听器，时间用毫秒。适配器验证来源、限定房间并将平台标识转换为不透明的键；不要传消息正文、账户或昵称。先判定，再登记本条消息。可以实现同一 `PartyListener` 接口替换默认实现。

```ts
import { createPartyListener } from "@prism-shadow/ema-world";

const party = createPartyListener();
const now = Date.now();
party.observe({ room: "r", key: "m1", author: "member", at: now, now });
const decision = party.decide({ room: "r", reply: "m1", at: now, now });
// { action: "context", reason: "addressed_elsewhere" }
party.dispose();
```

监听器只维护进程内的引用索引，最多 64 个房间、每间 128 条、有效期最多 1 小时。它不向外发起请求。不同房间的同号消息不相互匹配；重启后缺证据就恢复原判断。

## QQ 适配器

QQ 世界内置该模块。需要已认证并映射的观察者、角色账号和双通道用户映射；只认结构化的引用，不从聊天文字猜对象。可在创建世界时传入 `party: false` 关闭或传入自定义监听器。工作台「世界 → QQ」显示本次运行的汇总数，只统计进入旁听接话判断的事件，不是发言数或回复率。

同一轮有多人说话时，EMA 为每句话保留本轮的发言编号，回顾也区分同名成员。编号不跨轮识别用户。该功能不依赖 Party，也不导入任何历史资料。
