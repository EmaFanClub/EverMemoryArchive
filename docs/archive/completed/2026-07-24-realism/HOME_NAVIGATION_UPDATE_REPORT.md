# 住宅房间导航与家具检查专项报告

## 实现范围

- 增加结构化住宅房间与家具目录；家具以 `(actorId, worldId, objectKey)` 为持久化自然键，默认种子只插入、不覆盖角色已有交互状态。
- 增加一次列出整套住宅的 `list_home`，以及持久化的 `move`、当前房间限定的 `inspect`；没有模型调用、日程创建或递归 follow-up。
- 移动原子更新角色 `currentLocationId`，并以 `homeNavigationAt` 防止旧/同时间并发动作乱序覆盖；检查原子更新家具 `interaction.observedAt`，打开容器时持久化 `position=open`。
- DB 写入同时约束 actor/world/location/object；工具 schema 不接收 actor/world 等可伪造作用域字段。
- 容器内容默认及检查后保持 `contentsKnowledge=unknown` 且没有 `observedContents`。打开或看到家具不推断“空”或任何物品。
- 增加简洁 `home-navigation-skill` playbook：对“逛房间看看多了哪些家具”明确优先单次 `list_home`，限制工具和模型调用。
- 新字段均可选，旧角色状态与旧家具记录保持向前兼容；索引建立幂等。

## 专项验证

执行：

```text
npx vitest run packages/ema/src/skills/home-navigation-skill/tests/index.spec.ts packages/ema/src/world/tests/world.spec.ts packages/ema/src/db/drivers/tests/mongo.life_world.spec.ts
```

结果：3 个测试文件、39 个测试全部通过。覆盖：

- 单次全家列举与活动执行期间 mutation 门控；
- actor 字段伪造拒绝；
- actor/world/location/object 隔离和跨 actor 不变；
- 自然键重复播种、并发重复移动；
- 检查衣柜后 unknown 内容不被虚构为空或物品；
- 默认家具交互持久化且重播种不覆盖已有 observed/user state。

执行 `npx tsc -p packages/ema/tsconfig.json --noEmit`：通过。
执行 `git diff --check`：通过。

## 数据安全

未读取秘密文件，未连接、修改或迁移 `.ema_dev/runtime` 真实数据库；Mongo 专项测试只使用测试内存实例。因此本次没有进行真实服务热更新，也不声明真实角色运行态已更新。
