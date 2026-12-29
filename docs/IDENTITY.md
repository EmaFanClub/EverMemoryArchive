# 下一页：两个协作者，一个读者 / Next page

设计背景：[RFC-0010 · 多 Agent 协作协议：单一 Actor、推理预算与响应时延](../rfcs/RFC-0010-shared-identity.zh.md)。

这是一个**独立 SDK 实验**。两个协作者分别按兴趣和阅读延续性建议候选，选择权仍在角色。实验用工作线程交换答复，不唤醒角色、不翻开作品、不追加模型调用，也没有 World 发言权。工作线程不是运行不可信代码的安全边界。宿主的[公开书架](./NATIVE.md#自己逛决定要不要留)不调用这套合议。

## 先亲眼看一次

从仓库根目录运行（Node 24，已安装工作区依赖）：

```sh
pnpm build
pnpm lab:identity
pnpm --dir packages/ema exec vitest run tests/reading-council.spec.ts
pnpm --dir packages/use-ema exec vitest run tests/shared-identity.spec.ts tests/reading.spec.ts tests/origin-taste.spec.ts
```

实验用三个虚构槽位：0 是有兴趣的新发现，1 是另一条新发现，2 是之前翻过简介的同作者作品。两次交换工作线程答复的先后，合议返回的都应是 `[0,2]`。夹带行动的答复被丢弃，只剩兴趣方的 `[0,1]`。双方弃权是 `[]`。这是**候选**，不是已经做的事。脚本不访问真实角色，也不调用前台模型。集成测试另用模拟来信检查宿主的阅读选项、回执与足迹。

## 代码路径

1. [SDK 导出](../packages/ema/src/activities/index.ts)的 `conveneReading(frame, agents, timeoutMs)` 接受宿主准备的槽位和可选的协作者。缺省使用两个进程内的确定性策略。
2. [核心协作协议](../packages/ema/src/activities/reading-council.ts)只分发最小投影：兴趣方知道吸引力和是否留出探索空间；延续方知道关系类别。答复为 `{ round, slots }`。两方的随机标识不同，迟到、夹带额外字段、重复槽位或越界答复不生效。异步等待默认 100 ms、上限 250 ms，不能抢占同步死循环。
3. 实际对话走[来信分派](../packages/use-ema/src/services/world-dispatch.ts)和[本地选页](../packages/use-ema/src/services/reading-plan.ts)。绑定路线收到来信时，从可用缓存选出至多两项；[同一路线的阅读记录](../packages/use-ema/src/services/reading.ts)可以带入一条相关线索。真正取到摘录才算翻开，不代表读过全文、喜欢或共同经历。
4. [出场修订](../packages/use-ema/src/services/origin-store.ts)注明来源和类型，不给兴趣虚构起始日期，不回写过去。旧版本留在历史里，既不清空常驻会话，也不保证消除以前每一句话的影响。

## 边界

协作者由 SDK 调用方指定，不从角色文本、网络请求或 World 注册。它们只收到槽位和标签，不得到聊天、具体标题、路由、用户身份、工具或写接口。调用方仍须信任本地代码；返回协议不构成沙箱。
