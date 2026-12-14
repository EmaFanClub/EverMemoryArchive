# 下一页：两个协作者，一个读者 / Next page

设计背景：[RFC-0010 · 多 Agent 协作协议：单一 Actor、推理预算与响应时延](../rfcs/RFC-0010-shared-identity.zh.md)。

这个试验只改变「空闲时可以挑什么」，不触发唤醒、不打开作品、不追加模型调用，也不增加任何 World 的发言权。在现有 Native / outgoing / public shelf 路径内使用。直接回复不调用阅读协作者，但若同一角色正在空闲回合中，来信仍可能排队。100 ms 是异步建议等待的默认值，不是消息响应时限。**线上代码路径用两个进程内的确定性策略**；下面的离线实验才把它们分到两个工作线程。工作线程不是运行不可信代码的安全边界。

## 先亲眼看一次

从仓库根目录运行（Node 24，已安装工作区依赖）：

```sh
pnpm build
pnpm lab:identity
pnpm --dir packages/ema exec vitest run tests/reading-council.spec.ts
pnpm --dir packages/use-ema exec vitest run tests/shared-identity.spec.ts tests/reading.spec.ts tests/origin-taste.spec.ts
```

实验用三个虚构槽位：0 是有兴趣的新发现，1 是另一条新发现，2 是之前翻过简介的同作者作品。两次交换工作线程答复的先后，交给 Actor 的都应是 `[0,2]`。夹带行动的答复被丢弃，只剩兴趣方的 `[0,1]`。双方弃权是 `[]`。这是**候选**，不是已经做的事。脚本不访问真实角色，也不调用前台模型。集成测试另外用模拟宿主检查实际分派、阅读回执与足迹。

## 代码路径

1. [生命周期](../packages/use-ema/src/services/companion-lifecycle.ts)沿用既有门槛；休息、预览、约定和正在追的事优先。没有阅读窗口就没有合议。
2. [阅读计划](../packages/use-ema/src/services/reading-plan.ts)在宿主保留角色、路线和设定版本。按偏好过滤新候选与回访池。[阅读记录](../packages/use-ema/src/services/reading.ts)只从同一路线真实翻开过的简介提取一跳线索。
3. [核心协作协议](../packages/ema/src/activities/reading-council.ts)只分发最小投影：兴趣方知道吸引力和是否留出探索空间；延续方知道关系类别。答复为 `{ round, slots }`。两方的随机标识不同，迟到、夹带额外字段、重复槽位或越界答复不生效。异步等待默认 100 ms、上限 250 ms，不能抢占同步死循环。
4. [常驻 Actor](../packages/use-ema/src/services/world-dispatch.ts)在宿主等待结束后，使用同一份作者设定复核并组装一次输入。提案只有一次交接机会。交接前换角色、换路线或修订设定，丢弃旧结果。交接后改版，旧页面凭据也不可再打开。确认展示后才记为展示，实际取得简介才计入阅读；不是全文、喜爱或共同经历。
5. [出场修订](../packages/use-ema/src/services/origin-store.ts)注明来源和类型，不给兴趣虚构起始日期，不回写过去。旧版本留在历史里，既不清空常驻会话，也不保证消除以前每一句话的影响。

## 边界

嵌入方可以通过 `createCompanionActivityScheduler({ ..., readingAgents })` 替换受信任的本地策略；不从角色文本、网络请求或 World 注册协作者。协作者只得到槽位和标签，没有聊天、具体标题、路由、用户身份、工具或写接口。调用方负责选择受信任的适配器，返回协议并不能约束任意本地代码。当前没有关系模型、远程执行、自动修订记忆、跨进程排他锁或多模型评测。足迹仍按实际结果呈现，不展示内部提案。若要引入模型，先与本地策略做盲测并明确预算；不能仅因有多个 Agent 就声称更像她。
