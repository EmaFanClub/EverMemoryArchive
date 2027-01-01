# 同一个读者：从查目录到再次翻开

[公共书架](./reference/world.md#公共书架)按获准来源的顺序提供目录，把推荐另列。她可以查找、略过，或者自己选一篇翻开。**翻阅记录来自 World 实际交回的摘录**，不是目录里出现过的标题。同一份摘录还在架时，可以沿用 `item` 再次翻开，但要用本轮的 `here` 重新通过检查。

## 离线验证

在仓库根目录用 Node 24 安装依赖并构建核心包后，运行 [`npm run lab:identity`](../package.json#L19)。

测试用临时角色、模拟内容源和预设的工具调用，沿用真实的授权、开页和记账逻辑。它不访问实际角色或调用在线模型，验证的是角色能做什么，不是模型会选哪一篇。

- **无人来信。** [常规观察](../plugins/use-ema/tests/world-reading.spec.ts#L22)能在没有聊天对象时访问书架。只查标题没有足迹；下一轮旧凭证失效，仍可用新凭证打开原摘录。再次翻开能对上前一次的时间。
- **书架变化。** [World 的阅读检查](../plugins/use-ema/tests/reading.spec.ts#L79)覆盖分页、重启、撤权和内容变更。原摘录不在时，不用同一地址的新内容顶替。
- **换个入口。** [频道来信](../plugins/use-ema/tests/shared-identity.spec.ts#L131)也要核对来源、角色和重读记录。只查询公开缓存不算翻阅。

设计沿革见 [RFC-0010](../rfcs/RFC-0010-shared-identity.zh.md)。旧版阅读协作接口的变更见 [SDK 迁移](./reference/migration.md#适配器与-sdk)。
