# EMA 世界与角色交互架构路线图

- **状态：** 路线方向已批准；实现尚未因本文启动；当前只允许推进 W0A/W0E 契约与评审，W0 阻断门禁关闭前 W1 及以后均为 implementation NO-GO
- **文档性质：** 本文是约束后续设计与实施的架构路线图，不是已实现功能说明；文中目标模型、接口和工作包当前均不代表功能已经实现
- **适用范围：** world、life、scheduler、活动执行、物品与库存、身体与穿戴、家具与收纳、烹饪、空间、角色认知及相关持久化
- **近期实施边界：** 每个 Owner 的角色从 W1 起加入同一个 canonical primary world，shared facts 从 W1 起成立；W8 前仍关闭多人可见性、递交、共同活动等多人产品能力和多人 Activity execution
- **产品不变量：** 每个 Owner/realm scope 始终保留且仅保留一个 canonical primary world record、其中至多一个为 active；canonical `worldId` 不因 suspended/archived 而替换；`createActor` 只加入 active 的该 world，绝不按 actor 创建 world；不设计普通产品级 world merge/switch/transfer；sandbox 与 production realm 始终隔离
- **前置可靠性基线：** 阶段 A 的 `LifeActivity` 单一事实源、Agenda 单向投影、持久 fencing、幂等副作用、有界重试、统一模型执行门禁和启动 reconciliation 约束继续有效

---

## 1. 背景与架构决策

EMA 已具备单角色生活状态、有限地点图、动态地点、住宅家具观察、生活活动执行和完成副作用等能力，但当前数据模型主要围绕 `actorId` 建立：

- 角色生活状态以 `ActorLifeStateEntity` 保存，`actorId` 唯一；
- 当前地点直接保存在角色生活状态的 `currentLocationId`；
- 家具以 `HomeObjectEntity` 保存，并以 `(actorId, worldId, objectKey)` 唯一；
- 动态地点和地点连接由角色拥有，并分别以：
  - `(actorId, worldId, placeKey)`；
  - `(actorId, worldId, fromPlaceId, toPlaceId, kind)`
  去重；
- `LifeActivityEntity` 只有一个 `actorId`，活动幂等键也以 `(actorId, idempotencyKey)` 唯一；
- 当前住宅查询、移动、家具观察和地点探索 API 均以 `actorId` 作为首要资源范围；
- 默认住宅布局虽然代码注释称为 actor-independent seed，但实例化时会复制成 actor-owned 家具；
- 地点详情已经区分 `unknown/reported/observed`，但这种认知边界尚未抽象为独立、统一的 actor knowledge 模型；
- `LifeActivity` 已经是活动业务状态的唯一权威来源，Agenda 仅为可重建执行投影，完成副作用具有 fencing 和幂等账本。

这些实现对当前单角色产品有效，但若继续把库存、家具、身体、烹饪和空间状态都建成 actor-owned 私有投影，未来启用多角色时将出现以下结构性问题：

1. 同一件家具或物品在不同角色名下形成多份互相冲突的“事实”；
2. 一个角色移动物品后，其他角色仍看到旧副本；
3. 穿戴、递交、共同烹饪等跨角色动作无法原子表达；
4. 无法区分“世界中确实存在”和“某角色知道或相信它存在”；
5. 联合活动只能拆成多个独立 `LifeActivity`，从而丢失统一状态、参与者 barrier 和完成条件；
6. actor-owned 地点图无法成为 Owner canonical world 中唯一、可授权的共享拓扑；
7. 以 `actorId` 为唯一键前缀的接口和索引会把所有权、权限、可见性和事实归属混为一谈。

因此，本路线图采用以下核心决策：

> **每个 Owner/realm scope 始终只有一个 canonical primary world record、至多一个 active；canonical `worldId` 跨 suspended/archived 生命周期保持不变，新角色仅在其 active 时加入；共享事实从 W1 起即为 world scope。W8 前仅关闭多人产品入口与多人执行，不把角色隔离实现成多个 world。私有空间、物品、可见性和认知分别由 policy、ownership、visibility 与 knowledge 表达。**

兼容期可以保留 actor-scoped 读模型和旧接口，但它们只能是共享事实的投影或适配层，不得继续成为新领域事实的权威写入点。

---

## 2. 目标

### 2.1 近期目标

1. 建立可扩展的 `worldId / locationId / spaceId` 空间身份体系。
2. 建立世界级 `presence`，替代把位置事实只保存在 actor life state 中的做法。
3. 建立物品实例、容器、持有、收纳、转移、购买和消费的统一事实模型。
4. 建立身体、身体槽位、穿戴和 outfit 投影。
5. 建立家具、容器和物品之间统一、可并发保护的交互契约。
6. 建立食材、配方、烹饪步骤、产物和消耗账本。
7. 把已有 `LifeActivity` 演进为可表达参与者集合的活动聚合，近期只允许单参与者，未来无需改写事实模型即可支持 `JointActivity`。
8. 建立 action、interaction、activity、event 之间清晰的职责边界。
9. 建立世界事实与角色认知的分离模型，防止聊天陈述领先于实际状态。
10. 延续阶段 A 的幂等、恢复、失败原子、模型预算和有界重试要求。

### 2.2 长期目标

1. 在既有 canonical primary world 上安全开放多个角色互相可见并操作同一物品、家具和地点的产品能力。
2. 支持共同居住、共享容器、递交物品、共同进餐和共同烹饪。
3. 支持具有多个参与者、参与者独立确认和统一完成条件的 `JointActivity`。
4. 支持角色之间不同的可见范围、权限和认知状态。
5. 支持从共享世界事件分别生成每个角色的认知、记忆和叙事。
6. 支持跨实例并发执行时仍保持世界事实唯一、活动单一事实源和副作用精确幂等。

---

## 3. 非目标

本路线图近期明确不包含：

1. W8 前不开放多个角色互相可见、递交或共同生活的产品入口；但它们从 W1 起已属于同一 canonical primary world，并用于 synthetic verification。
2. W7C 前不提供 Proposal/Invitation/Schedule Hold；W8 前不物化或执行多人 `JointActivity`。
3. 不实现大型 MMO 式实时物理模拟、碰撞检测或连续坐标系统。
4. 不实现通用经济系统、市场撮合、货币汇率或供应链模拟。
5. 不实现完整人体医学、生理参数或伤害系统。
6. 不实现任意复杂的 3D 家具摆放和空间几何。
7. 不允许模型自由创建未经校验的物品、余额、购买结果、烹饪产物或地点事实。
8. 不在本路线图中拆分微服务；优先保持模块化单体和明确的 application/domain/repository 边界。
9. 不立即删除旧 `ActorLifeStateEntity`、`HomeObjectEntity`、`WorldPlaceEntity` 或 `LifeActivityEntity` 字段。
10. 不通过一次启动时全量重写正式数据库完成迁移。
11. 不提供普通产品级 world 创建、选择、切换、合并或跨 world transfer。
12. 不建立全局周 barrier、全员固定 Plan/Review 调用、单一 life reward 或单一关系分数。

---

## 4. 当前实现基线

本节描述当前代码事实，而不是目标设计。

### 4.1 世界与地点

当前 `packages/ema/src/world/` 提供：

- 固定 `DEFAULT_WORLD_ID = "ema-default"`；
- 固定地点目录，包括卧室、客厅、厨房、阳台和若干附近地点；
- `WorldLocation`：
  - `id`
  - `worldId`
  - `name`
  - `tags`
  - `openHours`
  - `availableActivityTypes`
  - `weatherExposure`
  - `reachableLocationIds`
  - `private`
  - `details`
- 固定地点之间的可达关系；
- 持久化动态地点和地点连接；
- 基于重要度和已完成访问次数的地点详情预算；
- 地点详情中的 `unknown/reported/observed` 知识等级。

当前缺少独立 `spaceId`。住宅房间、公共地点、导航节点和交互所在空间都由 `locationId` 同时承担。

### 4.2 角色位置与生活状态

当前 `ActorLifeStateEntity` 保存：

- `actorId`
- `worldId`
- `homeLocationId`
- `currentLocationId`
- `currentActivityId`
- mood
- location fencing
- 最近完成活动及完成状态投影

数据库对 `actorId` 建立唯一索引。这意味着一个角色当前只能有一份生活状态，也意味着“角色在哪”仍是 actor-owned 状态，而不是共享世界中的 presence 事实。

### 4.3 家具

当前 `HomeObjectEntity` 保存：

- `actorId`
- `worldId`
- `objectKey`
- `locationId`
- `name/kind/description`
- `container`
- `interaction.position`
- `contentsKnowledge`
- `observedContents`
- `observedAt`

唯一键为 `(actorId, worldId, objectKey)`。

当前实现已经具备两个正确方向：

1. 默认家具是稳定 seed，不应因 reconciliation 覆盖已有交互状态；
2. 未观察容器内容时保持 `unknown`，不得凭空补全。

但家具本身仍复制到每个 actor 名下，`observedContents` 仍是字符串数组，无法表示真实物品实例、数量、位置、所有权和并发转移。

### 4.4 动态地点

`WorldPlaceEntity` 和 `WorldPlaceConnectionEntity` 均包含 `actorId`。其自然键也是 actor scope，因此当前“角色知道某地点”和“世界中存在某地点”是同一记录。

这对单角色探索简单有效，但无法表达：

- 地点客观存在，但某角色尚未知晓；
- 两个角色知道同一地点但掌握不同细节；
- 同一地点只有一份状态和访问计数；
- 某条路线存在，但只对部分角色可见或可通行。

### 4.5 活动与执行

当前 `LifeActivityEntity` 已具备：

- 单一 `actorId`
- 业务状态 `planned/running/completed/cancelled`
- generation
- attempt token、lease、attempt history
- 有界 retry 和 needs-attention
- Agenda 单向 projection
- completion effects ledger
- activity-level idempotency key
- 旧 attempt fencing 和终态不可回退

这些可靠性约束必须保留。

目前缺口是活动只支持一个 actor，且地点仅保存 `locationId`，没有：

- `worldId`
- `spaceId`
- participants
- initiator
- interaction/action 来源
- 多参与者 barrier
- 参与者独立结果
- 共享资源 reservation

### 4.6 需要避免固化的现状

以下当前行为只能视为兼容实现，不能成为后续新领域模型模板：

- 以 `actorId` 作为家具或地点事实的所有权范围；
- 用 `ActorLifeState.currentLocationId` 作为唯一位置事实；
- 为每个角色复制相同家具；
- 用字符串数组表示容器实际内容；
- 用多个单角色活动模拟一个联合活动；
- 用记忆、聊天或模型陈述反向更新世界事实；
- 将“私有”简单等同于 `actorId` 所有；
- 将“角色不知道”解释为“世界中不存在”。

---

## 5. 总体原则

### 5.1 世界事实属于 world scope

物品、容器、家具、地点、空间、presence、活动和世界事件的权威记录必须带 `worldId`。

`actorId` 只能表达以下一种或多种关系：

- actor 是参与者；
- actor 是当前持有人；
- actor 是所有者之一；
- actor 是事件发起者；
- actor 对资源有权限；
- actor 观察或认知了某事实；
- actor 是某个私有读模型的 projection target。

不得再使用 `actorId` 表示“这是该角色独有的一整份世界”。

### 5.2 所有权、可见性、权限和位置相互独立

必须分别建模：

- **Ownership：** 法理或业务所有权；
- **Possession：** 当前由谁持有；
- **Placement：** 当前处于哪个空间、容器或身体槽位；
- **Visibility：** 当前是否可被某角色观察；
- **Knowledge：** 某角色是否知道、相信或曾观察到；
- **Permission：** 某主体是否可查看、打开、取出、放入、穿戴、使用或修改。

一个角色拥有某物，不代表当前持有、当前看得到或当前有权让其他角色使用。

### 5.3 单一事实源

每类事实必须只有一个权威来源：

| 事实 | 权威来源 |
|---|---|
| 角色当前所在世界/地点/空间 | `Presence` |
| 物品当前位置或持有关系 | `ItemPlacement` 或 item 聚合中的唯一 placement |
| 容器内容 | 由 item placement 查询，不保存字符串副本 |
| 穿戴状态 | item placement 的 `body_slot` 关系 |
| 当前 outfit | 由已提交穿戴事实派生的投影 |
| 活动业务状态 | `Activity` 聚合 |
| 执行任务状态 | 可重建 execution projection |
| 购买是否成功 | 已提交交易/动作结果及对应事件 |
| 食材是否消耗 | cooking action 的原子消耗账本 |
| 角色是否知道某事实 | `ActorKnowledge` |
| 聊天可陈述事实 | 已提交事件或明确标记的不确定认知 |

### 5.4 先提交事实，再生成叙事

模型输出不是世界事实。正确顺序为：

1. 读取当前授权视图；
2. 模型提出 action intent 或结构化候选；
3. 领域服务校验地点、presence、权限、资源、并发版本和预算；
4. repository 原子提交事实；
5. 追加 world event；
6. 更新认知和记忆投影；
7. 聊天或活动结果只引用已提交事实及对应 event watermark。

任何失败、超时或 fence 丢失都不得让聊天先声称动作完成。

### 5.5 Actor-local 长期生活闭环与非权威 Advisor

可吸收 `Plan → Contact → Activity → Review`，但它只能是 **actor-local、event-driven、可跳过且有预算** 的 cadence：

- Plan 只产生 proposal，不是 Activity fact；Contact 由 W7C 的显式协商聚合承载；Activity 仍以已提交聚合为权威；Review 只消费 committed events；
- cadence 使用 `(actorId, cadenceType, localPeriodKey)` 自然键，并区分 `eventTime/committedAt/scheduledFor/observedAt/reviewedThroughWatermark`；漏期仅允许有界合并，不逐周期补调用；无显著新事件时 Review 的 provider attempt 必须为 0；
- Environment Advisor 只能提出描述、计划或 outcome candidate，World Kernel 才能决定 authorization、Presence、Placement、资源、Activity、goal/skill evidence、fencing 与事件；
- 每次模型调用必须有 Context Manifest，冻结授权 facts、visibility、fact snapshot token、allowed actions、retrieval target、最大 attempts、input/output token、retrieval token 与 context item 数；
- 关系拆分为客观互动事件、actor 主观认知与叙事摘要；主观关系不能作为 consent、ACL 或对方感受的证据；
- 长期加速仿真仅可在物理隔离 sandbox 中运行，默认使用 deterministic stub，严禁快进或回写 `.ema_dev/runtime` 正式角色；
- 禁止全局周 barrier、按全员/每周期固定调用模型、空闲自动补活动、单一 life reward、单一关系分数或可操纵的“人生总分”。

---

## 6. 最终领域模型

### 6.1 World

`World` 是共享事实的最高隔离单元。

建议字段：

```ts
interface World {
  worldId: string;
  realmId: string;
  schemaVersion: number;
  worldKey: string;
  name: string;
  timezone: string;
  status: "active" | "suspended" | "archived";
  ownerPrincipalId: string;
  worldRole: "primary";
  visibilityPolicyId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
```

约束：

- `worldId` 是不可变 ID；
- `worldKey = "primary"`，并以 `(realmId, ownerPrincipalId, worldRole)` 保证每个 Owner/realm scope 始终只有一个 canonical record，且至多一个处于 `active`；
- canonical `worldId` 在 `active → suspended → active` 及 `archived` 生命周期中不可替换；inactive record 不得通过创建第二条 active world 绕过；
- `ensurePrimaryWorld(owner)` 只在 Owner/realm 首次初始化且 record 确实不存在时幂等创建；已存在 active record 时返回原 record；遇 `suspended/archived` 必须 fail closed 并要求显式恢复/解档流程，绝不创建替代 world；
- Owner 停用将原 record 置为 `suspended` 并拒绝新 membership/mutation；Owner 显式恢复时以 CAS 恢复同一 `worldId`。`archived` 保留身份、provenance 与引用并默认不可写；若保留策略允许解档，也必须经显式审批恢复同一 record/ID；
- `createActor` 只能在 active canonical world 增加 membership、初始 Presence 和 actor-private projection，不得创建 world；
- 所有 world 领域实体必须携带 `worldId`；
- `realmId` 用于 sandbox/production 等物理或逻辑隔离，不允许只依赖名称前缀；
- 任何跨 world/realm 操作默认拒绝；普通产品级 merge/switch/transfer 不在本路线图中设计或预留入口。

自然键：

```text
(realmId, ownerPrincipalId, worldRole=primary)
```

### 6.2 Location 与 Space

#### 6.2.1 Location

`Location` 表示地图、语义和导航上的地点节点，例如住宅、咖啡馆、公园、商店。

```ts
interface Location {
  worldId: string;
  locationId: string;
  locationKey: string;
  kind: string;
  name: string;
  parentLocationId?: string;
  status: "active" | "closed" | "archived";
  privacyClass: "public" | "shared" | "private";
  accessPolicyId: string;
  weatherExposure: "indoor" | "outdoor" | "mixed";
  availableActionTypes: string[];
  provenanceEventId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
```

#### 6.2.2 Space

`Space` 是 presence 和实体交互的最小一致性边界，例如卧室、厨房主区、咖啡馆窗边座位区。

```ts
interface Space {
  worldId: string;
  locationId: string;
  spaceId: string;
  spaceKey: string;
  parentSpaceId?: string;
  kind: "room" | "zone" | "seat_area" | "counter" | "outdoor_area";
  name: string;
  capacity?: number;
  accessPolicyId: string;
  status: "active" | "closed" | "archived";
  createdAt: number;
  updatedAt: number;
  revision: number;
}
```

职责分离：

- `locationId` 负责地图身份、发现、导航和开放时间；
- `spaceId` 负责 presence、家具摆放、物品交互、可见范围和局部容量；
- 一个 location 至少包含一个默认 space；
- 当前房间型 `locationId` 在兼容期映射为一个确定的默认 space：`spaceId = "space:" + locationId + ":main"`；
- 不允许将 `spaceId` 永久定义为 `locationId` 的别名；兼容映射只用于迁移。

自然键：

```text
Location: (worldId, locationKey)
Space:    (worldId, locationId, spaceKey)
```

地点连接应逐步改为：

```ts
interface LocationConnection {
  worldId: string;
  connectionId: string;
  fromLocationId: string;
  toLocationId: string;
  kind: string;
  direction: "one_way" | "two_way";
  status: string;
  accessPolicyId: string;
  provenanceEventId: string;
  revision: number;
}
```

自然键：

```text
(worldId, fromLocationId, toLocationId, kind)
```

不得包含 `actorId`。角色是否知道该连接由认知记录表达。

### 6.3 Presence

`Presence` 是“某角色当前在哪里”的唯一权威事实。

```ts
interface Presence {
  worldId: string;
  actorId: number;
  locationId: string;
  spaceId: string;
  state: "present" | "in_transit" | "offline" | "unknown";
  enteredAt: number;
  updatedAt: number;
  revision: number;
  transitionId: string;
  sourceActivityId?: string;
  visibilityPolicyId: string;
}
```

约束：

- 每个 `(worldId, actorId)` 最多一个 active presence；
- `spaceId` 必须属于同一 `worldId/locationId`；
- move 必须使用 expected revision 或 transition fencing；
- 移动不能只修改 `ActorLifeState.currentLocationId`；
- `ActorLifeState.currentLocationId` 在兼容期改为 presence 的投影；
- presence 变更产生持久 world event；
- 活动开始、物品交互和家具操作必须验证 actor presence；
- 未来联合活动要求参与者 presence 满足活动策略，但近期 participants 只有一个。

自然键：

```text
(worldId, actorId)
```

接口：

```ts
movePresence(command: {
  worldId: string;
  actorId: number;
  fromLocationId: string;
  fromSpaceId: string;
  toLocationId: string;
  toSpaceId: string;
  expectedRevision: number;
  idempotencyKey: string;
  requestId: string;
  correlationId: string;
}): Promise<CommittedResult<Presence>>;
```

### 6.4 Item 与 Container

#### 6.4.1 Item Definition

定义可复用的物品类型，不表示实际库存数量。

```ts
interface ItemDefinition {
  definitionId: string;
  definitionKey: string;
  schemaVersion: number;
  name: string;
  kind: string;
  tags: string[];
  stackPolicy: "unique" | "stackable";
  unit: string;
  wearable?: WearableDefinition;
  edible?: EdibleDefinition;
  container?: ContainerDefinition;
  durabilityPolicy?: string;
}
```

#### 6.4.2 Item Instance

每个真实物品或批次只有一个 world-scoped 实例。

```ts
interface ItemInstance {
  worldId: string;
  itemId: string;
  definitionId: string;
  instanceKey?: string;
  quantity: number;
  unit: string;
  state: "active" | "consumed" | "disposed" | "destroyed";
  ownerPrincipalIds: string[];
  accessPolicyId: string;
  provenanceEventId: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}
```

`ownerPrincipalIds` 可包含 actor、user、household 或 world principal，避免将所有权字段锁定为单一 `actorId`。

#### 6.4.3 Placement

一个 active item 必须恰好有一个有效 placement：

```ts
type ItemPlacement =
  | {
      kind: "space";
      worldId: string;
      itemId: string;
      locationId: string;
      spaceId: string;
    }
  | {
      kind: "container";
      worldId: string;
      itemId: string;
      containerItemId: string;
    }
  | {
      kind: "held";
      worldId: string;
      itemId: string;
      holderActorId: number;
    }
  | {
      kind: "body_slot";
      worldId: string;
      itemId: string;
      wearerActorId: number;
      bodySlotId: string;
      layer: number;
    }
  | {
      kind: "terminal";
      worldId: string;
      itemId: string;
      terminalState: "consumed" | "disposed" | "destroyed";
    };
```

强约束：

- 同一 `itemId` 只能有一个当前 placement；
- 禁止同时出现在容器、手持和身体槽位；
- 禁止容器循环包含；
- item 与 container 必须在同一 world；
- quantity 减少、拆分、合并必须产生幂等 ledger；
- stack 合并不能抹掉 provenance、有效期或权限差异；
- 容器内容通过 placement 查询，不保存 `observedContents: string[]` 作为事实。

#### 6.4.4 Container

容器是 item 或 world object 的能力组件，而不是另一套私有库存系统。

```ts
interface ContainerComponent {
  worldId: string;
  containerId: string;
  hostType: "item" | "world_object";
  hostId: string;
  capacityPolicy: {
    maxSlots?: number;
    maxQuantity?: number;
    allowedDefinitionTags?: string[];
  };
  openState: "open" | "closed" | "locked" | "not_applicable";
  accessPolicyId: string;
  revision: number;
}
```

容器自然键：

```text
(worldId, hostType, hostId)
```

物品自然键：

- 系统 seed 实例：`(worldId, sourceType, sourceNaturalKey)`
- 购买产物：`(worldId, purchaseActionId, lineItemKey)`
- 烹饪产物：`(worldId, cookingActionId, outputKey)`
- 拆分物品：`(worldId, splitActionId, outputOrdinal)`

不得使用 `(actorId, itemKey)` 作为物品事实自然键。

### 6.5 Furniture / World Object

固定家具、灶台、冰箱等应成为 world-scoped `WorldObject`：

```ts
interface WorldObject {
  worldId: string;
  objectId: string;
  objectKey: string;
  locationId: string;
  spaceId: string;
  kind: string;
  name: string;
  description: string;
  accessPolicyId: string;
  capabilities: string[];
  state: Record<string, unknown>;
  provenanceEventId: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
}
```

自然键：

```text
(worldId, objectKey)
```

默认住宅家具只在 Owner canonical primary world 中 seed 一次。新角色加入时不得重新 seed 或复制家具；私人物品和私密房间仍是同一 world 内受 ownership/policy/visibility 保护的资源。

`HomeObjectEntity` 在迁移期作为旧读模型或适配 DTO，不能继续承载新物品库存事实。

### 6.6 Body 与 Outfit

#### 6.6.1 Body Profile

```ts
interface BodyProfile {
  actorId: number;
  bodyProfileId: string;
  schemaVersion: number;
  slotLayoutVersion: number;
  bodySlotIds: string[];
  traits: Record<string, unknown>;
  privacyPolicyId: string;
  updatedAt: number;
  revision: number;
}
```

身体属于 actor identity，不属于某个 world；但穿戴中的物品属于 world，穿戴关系必须携带 `worldId`。

#### 6.6.2 Body Slot

标准槽位示例：

- `head`
- `upper_body_inner`
- `upper_body_outer`
- `lower_body`
- `feet`
- `left_hand`
- `right_hand`
- `accessory_neck`
- `accessory_wrist`

槽位定义必须支持：

- 层级；
- 互斥组；
- 可覆盖；
- 双手占用；
- 尺寸或标签兼容规则。

不得把服装只保存为角色字符串属性。

#### 6.6.3 Outfit

`Outfit` 是当前 body-slot placement 的可重建投影：

```ts
interface OutfitProjection {
  worldId: string;
  actorId: number;
  projectionVersion: number;
  sourceEventWatermark: string;
  wornItems: Array<{
    itemId: string;
    bodySlotId: string;
    layer: number;
  }>;
  generatedAt: number;
}
```

权威事实仍是 item placement。Outfit 投影不得反向覆盖 placement。

穿戴动作必须原子完成：

1. 验证 presence；
2. 验证 actor 持有或可访问物品；
3. 验证 wearable definition 和槽位；
4. 处理被替换衣物的目标 placement；
5. 提交新 placement；
6. 写入 event；
7. 更新 outfit projection。

### 6.7 Action

`Action` 表示一个准备改变世界事实的、可校验且幂等的命令执行。

```ts
interface Action {
  worldId: string;
  actionId: string;
  actionType: string;
  initiatorPrincipalId: string;
  actorIds: number[];
  locationId: string;
  spaceId: string;
  targetRefs: EntityRef[];
  status:
    | "proposed"
    | "validated"
    | "executing"
    | "committed"
    | "rejected"
    | "failed"
    | "result_unknown"
    | "needs_attention";
  idempotencyKey: string;
  requestId: string;
  correlationId: string;
  causationId?: string;
  expectedRevisions: EntityRevisionRef[];
  attemptPolicy: BoundedAttemptPolicy;
  createdAt: number;
  committedAt?: number;
  revision: number;
}
```

近期 `actorIds` 只能包含一个 actor，但字段必须从第一版即为数组。

强制要求：

- 所有 mutation 都通过 action/application command 边界；
- route 或模型工具不得直接写 repository；
- action 必须记录 world/location/space；
- action 必须具有幂等键和预期 revision；
- 模型生成 intent 不等于 action committed；
- 外部购买等不确定结果进入明确状态，不得超时后盲目重试。

### 6.8 Interaction

`Interaction` 是 actor、目标实体和动作语义之间的领域请求，可产生一个或多个 action。

```ts
interface Interaction {
  worldId: string;
  interactionId: string;
  interactionType: string;
  participantActorIds: number[];
  locationId: string;
  spaceId: string;
  targetRefs: EntityRef[];
  requestedActionIds: string[];
  status: "requested" | "in_progress" | "completed" | "rejected" | "cancelled";
  idempotencyKey: string;
  correlationId: string;
  createdAt: number;
  completedAt?: number;
  revision: number;
}
```

例子：

- 打开衣柜；
- 把衣服放入衣柜；
- 从冰箱取食材；
- 穿上外套；
- 将物品递给另一角色；
- 使用灶台烹饪。

近期 participant 仍为单 actor，但契约不允许使用单值 `actorId` 取代数组。

Interaction 不保存新的世界事实副本；它协调 action，并引用提交后的事件。

### 6.9 Activity 与 JointActivity

#### 6.9.1 Activity 聚合

未来不应建立彼此独立的 `LifeActivity` 与 `JointActivity` 两套事实表。建议统一为可容纳参与者集合的 `Activity` 聚合：

```ts
interface Activity {
  worldId: string;
  activityId: string;
  activityType: string;
  title: string;
  initiatorActorId: number;
  participants: ActivityParticipant[];
  locationId: string;
  spaceId: string;
  status: "planned" | "running" | "completed" | "cancelled";
  coordinationMode: "solo" | "joint";
  completionPolicy: "initiator" | "all_required" | "quorum";
  plannedAt: number;
  plannedStartAt: number;
  startedAt?: number;
  completedAt?: number;
  cancelledAt?: number;
  generation: number;
  idempotencyKey: string;
  currentAttemptToken?: string;
  attempts: ActivityAttempt[];
  projection?: ActivityExecutionProjection;
  effectLedger: ActivityEffectLedger;
  resultEventIds: string[];
  revision: number;
}
```

参与者：

```ts
interface ActivityParticipant {
  actorId: number;
  role: "initiator" | "required" | "optional" | "observer";
  participationStatus:
    | "invited"
    | "accepted"
    | "ready"
    | "active"
    | "completed"
    | "declined"
    | "left";
  required: boolean;
  joinedAt?: number;
  completedAt?: number;
  resultEventIds: string[];
}
```

#### 6.9.2 近期门控

近期只允许：

```text
coordinationMode = "solo"
participants.length = 1
participants[0].actorId = initiatorActorId
```

任何多 participant 写入必须 fail closed，并返回明确的 `JOINT_ACTIVITY_NOT_ENABLED`，但 schema、repository 和 DTO 不得删除 participant 集合。

#### 6.9.3 JointActivity 的未来语义

启用联合活动时：

- 同一个 activity ID 是唯一业务事实；
- 不为每个 actor 建一条独立活动再按标题或时间猜测合并；
- 每个参与者有独立 participation status；
- 活动开始需要满足 presence、权限、资源和参与者 barrier；
- 活动完成遵循显式 completion policy；
- attempt fencing 针对 activity aggregate；
- participant worker 不能独立把 aggregate 提前置为 completed；
- 完成副作用使用 `(activityId, generation, effectType, targetRef)` 自然键；
- 某参与者失败不得产生无限新活动；
- 参与者记忆是已提交 activity event 的独立认知投影。

活动自然键：

```text
(worldId, idempotencyKey)
```

兼容期可保留 `(actorId, legacyIdempotencyKey)`，但新记录必须生成 world-scoped key，actor 只作为 key payload 的业务组成部分，而不是数据库隔离范围。

### 6.10 Event

`WorldEvent` 是已提交事实变化的不可变审计边界。

```ts
interface DomainEvent {
  worldId: string;
  eventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  aggregateRevision: number;
  actorIds: number[];
  locationId?: string;
  spaceId?: string;
  occurredAt: number;
  committedAt: number;
  correlationId: string;
  causationId?: string;
  idempotencyKey: string;
  visibilityPolicyId: string;
  facts: Record<string, unknown>;
  schemaVersion: number;
}
```

要求：

- event 只能在权威事实成功提交后产生；
- event append 与状态提交必须位于同一事务，或使用持久 outbox 保证最终且幂等地追加；
- event 不得包含不必要的隐私字段；
- event schema 必须版本化；
- event consumer 使用持久 checkpoint；
- 每个 projection 记录 source event watermark；
- 旧 consumer 遇到未知 schema/version 必须 fail closed 或进入 needs-attention，不得静默猜测。

一个 Action 可原子地产生多个 canonical events；事件自然键固定为：

```text
(worldId, actionId, eventOrdinal)
```

`eventOrdinal` 在 Action 结果内稳定、连续且不可因重放改变。跨 aggregate 的可比较 fact snapshot token 由 canonical event commit order/cursor 生成；aggregate revision 不能冒充全局 snapshot token。

---

## 7. 事实与认知分离

### 7.1 三层模型

#### A. 世界事实

由 repository 中的当前实体和已提交事件表示，例如：

- 物品实际在衣柜中；
- 衣柜当前关闭；
- actor 当前在厨房；
- 某件衣服已穿在上身外层；
- 某份食材已被烹饪动作消耗；
- 活动已完成。

#### B. 角色认知

认知采用两层结构，不能用可覆盖的一条当前记录丢失 provenance：

```ts
interface KnowledgeAssertionOrObservation {
  worldId: string;
  knowledgeEntryId: string;
  actorId: number;
  subjectRef: EntityRef;
  predicate: string;
  value: unknown;
  epistemicStatus: "reported" | "observed" | "inferred" | "disputed";
  sourceEventIds: string[];
  sourceActorId?: number;
  observedAt?: number;
  validFrom?: number;
  validUntil?: number;
  visibilityPolicyId: string;
  factSnapshotToken: string;
  createdAt: number;
}

interface ActorKnowledgeProjection {
  worldId: string;
  actorId: number;
  subjectRef: EntityRef;
  predicate: string;
  currentStatus: "unknown" | "reported" | "observed" | "inferred" | "disputed" | "stale";
  sourceKnowledgeEntryIds: string[];
  schemaVersion: number;
  sourceEventWatermark: string;
  revision: number;
}
```

ledger append-only；projection 以 checkpoint CAS 可重建。Memory projection 必须携带 `worldId/sourceEventIds/factSnapshotToken/visibility/epistemicStatus`。Embedding、相似记忆、模型摘要和“忘记”操作都不得反向提升、覆盖或删除世界事实与客观 provenance。

#### C. 叙事与记忆

聊天、短期记忆和长期记忆只消费：

- 已提交 event；
- actor 当时可见的事实；
- 明确标记为 reported/inferred 的认知；
- 角色自己的感受、意图和未完成计划。

记忆不得反向把活动、购买、穿戴或移动改为 completed。

### 7.2 叙事水位线

每次生成与世界事实有关的聊天或活动结果时，应携带：

```ts
interface NarrativeFactBoundary {
  worldId: string;
  actorId: number;
  sourceEventWatermark: string;
  factSnapshotToken: string;
  generatedAt: number;
}
```

要求：

- query 必须读取截至 `factSnapshotToken` 的授权事实快照；不得读取最新事实再附旧 token，也不得陈述 token 之后尚未提交的动作；
- action 失败或超时时，只能陈述尝试、失败或不确定；
- `planned` 不能叙述为已发生；
- partial progress 不能叙述为 completed；
- 未打开或未观察的容器内容保持 unknown；
- 角色 A 的私密认知不能自动进入角色 B 的上下文。

---

## 8. 分阶段工作包与依赖

每阶段进入实现前均需独立 OpenSpec、ADR、Migration Manifest、rollout/rollback runbook、capacity sheet 与 QA 裁决。除 W0A 契约工作外，前一阻断阶段未通过不得提前实现后续权威写链。**W1–W7 每个阶段都必须以同一 canonical primary world 中的两个 synthetic actors 强制验证事实唯一、授权隔离、认知差异与并发竞争；这不是 W8 才开始的测试。**

### 8.1 W0A：身份、授权、不变量与兼容契约

**目标：** 在不宣称或改变业务实现的前提下冻结身份、Owner-world 归属、auth root、DTO 与迁移契约。

**依赖：** 阶段 A 可靠性约束。

**工作内容与门禁：**

1. 冻结 opaque `realmId/worldId/locationId/spaceId`、typed `EntityRef/PrincipalRef` 和 schema version。
2. requester 只能由 Web session 或 channel owner binding 的可信 auth root 注入；客户端、actor 或模型自报 requester/owner/world 一律不可信。
3. 建立 world membership、ownership 与 policy 的权威 repository；所有 query/mutation default deny，先授权再分页，禁止全量读取后应用层过滤。
4. 冻结 `(realmId, ownerPrincipalId, worldRole=primary)` record 唯一不变量、至多一个 active、不可替换 canonical ID、inactive fail-closed `ensurePrimaryWorld` 及 Owner 停用/恢复/归档状态机；`createActor` 不得创建 world。
5. sandbox/prod realm 隔离；跨 realm 与普通产品级 world create/merge/switch/transfer 均 fail closed。
6. 冻结渠道四维独立状态：**domain fact**（not_committed/committed/result_unknown）、**narrative**（not_generated/generated/failed/needs_attention）、**outbox**（not_enqueued/queued/dispatched/failed/needs_attention）、**platform delivery**（channel_accepted/delivered/delivery_unknown/delivery_failed）；UI operation 是对上述状态的显式组合视图，不是第五个权威状态机。任何一维不得推导或回写另一维。
7. 冻结渠道阶段门控：W1 仅允许授权 query；W2 起 mutation 逐 operation capability allowlist 开放低风险操作；高风险 mutation 和主动通知默认关闭。
8. 冻结主动通知 policy：只消费 committed source event，以 `(channelBindingId, recipientPrincipalId, sourceEventId, notificationType)` 或等价稳定自然键去重；必须满足 Owner opt-in、recipient consent、quiet hours、频率上限及退订/禁用。群聊默认禁止披露私密 world facts；不得发现联系人、自动拉群或代 Owner 联系第三人。
9. `delivery_unknown` 不得盲目重发，delivery failure 不得重新执行 domain fact；仅允许按 delivery natural key 进入有界 provider 查询或人工处理；只有 provider 明确证明未 accepted、原 natural key 可安全去重且 policy 再授权时才可有限重发。
10. 多 participant gate 拒绝时必须为零 Activity、零 reservation、零 Agenda、零 event、零 provider attempt。
11. 输出 legacy inventory、确定性 ID mapping、migration conflict manifest 与专用 read DTO，不写正式数据。

**验收：** requester/realm/owner/actor 伪造均 fail closed；同一 Owner/realm 不能产生第二个 canonical record 或第二个 active world；suspended/archived 时 `ensurePrimaryWorld` 不创建替代 record，显式恢复保持原 `worldId`；两个 synthetic actors 被映射到同 world，私密资源不可互相枚举；四维渠道状态不能互相回写，主动通知默认关闭。

### 8.2 W0E：Mutation Kernel（前置阻断阶段）

**目标：** 在任何新 world mutation 前建立唯一、可恢复、预算有界的写入内核。W0E 未通过，W1 不开工。

**工作内容与门禁：**

1. **Command receipt：** canonical payload hash；同 key 同 payload replay 同一 canonical result，同 key 异 payload 返回 conflict 且零事实/零 event/零模型调用。
2. **Action execution：** generation、attempt、token、lease、heartbeat、attempt history、最大 attempts；每次 effect 前后校验 fence。外部结果不确定进入 `result_unknown`，不得盲目重试或叙述成功/失败。
3. **Canonical event/outbox：** aggregate 与 outbox 同事务；一个 Action 多事件使用 `(worldId, actionId, eventOrdinal)`；projection checkpoint CAS、gap detection 与幂等 replay。
4. **Fact snapshot：** 定义跨 aggregate 可比较的 canonical event cursor/fact snapshot token；`CommittedResult` 返回 event IDs、aggregate revision 和真实 token。不同 visibility facts 不装入无法安全裁剪的复合 event。
5. **Knowledge/Memory：** append-only Knowledge ledger + 可重建 ActorKnowledgeProjection；Memory projection 带 source event、visibility、epistemic status 与 token。
6. **Tool capability：** operation-scoped capability 限定 requester、realm/world、action type、target、有效期、authority epoch 与 fence；禁止宽粒度 mutation boolean。
7. **任务级预算：** 除统一 provider guard 外，为 action/activity/cadence/run 持久记录 attempts、planning/repair/shared narration/participant narration/evaluator/embedding 上限、input/output tokens、retrieval tokens、retrieval count 和 context item count；Context Manifest 固定来源与可见范围。
8. **Cadence：** `(actorId, cadenceType, localPeriodKey)` 与 Review event-window 自然键；无新 event Review 为 0 provider attempt；漏期有界合并。
9. **Authority epoch：** 每类事实持久状态机 `legacy_authoritative → shadowing → new_writes_only → new_authoritative → legacy_projection_only → retired`，转换 CAS；旧 binary 在更高 epoch 下 fail closed，不能回写新权威。
10. **Transaction capability：** 启动/发布探测 Mongo driver/deployment 的真实 transaction 能力；不能证明原子性时，必须改用单文档聚合或经评审的持久 saga，否则在模型和外部工具前 fail closed。
11. **单向投影：** 默认采用一个权威写入 + 同事务 event/outbox + legacy projection；不以应用层顺序双写作为常态。

**验收：** 100 路同 key 同 payload 仅一个 canonical result；异 payload 零副作用；commit 后 projection 前崩溃只投影一次；权限撤销、lease 失效、旧 binary 和 event gap 均 fail closed；两个 synthetic actors 在同 world 下不能越权复用 capability；任务级 attempts/tokens/retrieval/context 不超过可计算上界。

### 8.3 W1：Canonical World / Location / Space / Knowledge

**依赖：** W0A、W0E。

**工作内容：**

- 为每个 Owner/realm 幂等建立或映射唯一 canonical primary world；把 legacy `ema-default` 映射为现有 Owner 的 primary world，不按 actor 拆分。
- 住宅采用一个 `Location`，卧室、客厅、厨房、阳台为其下 `Space`；外部地点保持独立 Location；legacy 房间 ID 采用确定性 default-space 映射。
- Location、Space、Connection、WorldObject seed 从第一笔新事实即按 world 唯一；Discovery/Observation 进入 actor-specific Knowledge ledger/projection。
- 新角色只增加 membership、私有 Knowledge/Memory/BodyProfile 和必要 policy，不重复 seed world facts。
- 渠道在 W1 仅开放经 auth root、policy 与 fact token 约束的授权 query；所有渠道 mutation、主动通知和高风险数据披露保持关闭。

**双 synthetic actor 强制验收：** 同 world 同一 Location/Object 只有一份；两 actor 可有不同 knowledge；私密 Space 由 policy 隔离；未观察详情不被模型或迁移补全；重启和重复 seed 不增殖。

### 8.4 W2：Presence 与位置权威切换

**依赖：** W1。

**工作内容：** 建立 `(worldId, actorId)` Presence；move 使用 revision/transition/action fence；所有 command facade、活动条件和交互读取 Presence；`ActorLifeState.currentLocationId` 仅为 event 驱动的 legacy projection；启动 reconciliation 有界且零模型调用。渠道 mutation 从 W2 起只能通过 operation-scoped capability allowlist 逐项开放低风险操作；未列入 allowlist、高风险动作与主动通知继续 fail closed。

**双 synthetic actor 强制验收：** 两 actor 在同 world 可有独立 Presence；私密空间不可越权枚举；同 actor 双实例 move 只成功一次；旧 facade/旧 binary 不覆盖 Presence；A 的移动不改写 B；projection crash replay 精确一次。

### 8.5 W7A：LifeActivity additive solo-compatible 演进

**依赖：** W2。**必须早于 W3–W6 的资源活动。**

**工作内容：** 在现有 `LifeActivity` 权威上 additive 增加 `worldId/locationId/spaceId/initiator/participants[]/revision/resultEventIds`；保留 generation、attempt token、lease/history、终态不可回退、Agenda 单向投影、completion-effect ledger、有界 retry 与 needs-attention；不新建第二套 Activity 状态机。`coordinationMode=solo` 且 participant 恰为一人；多人写请求 fail closed。

**双 synthetic actor 强制验收：** 同 world 两 actor 的 solo Activity 互不串写；每条 activity participant 正确；拒绝多人请求产生零 activity/job/reservation/event/model attempt；旧 attempt 和 Agenda 不回退权威状态。

### 8.6 W3：WorldObject / Item / Placement / Container MVP

**依赖：** W7A。

**工作内容：** 先实现一个不可堆叠 item 在 container/held/space 间的唯一 placement，再引入 stack；默认家具 world scope seed 一次；容器内容由 placement 查询；Interaction 仅在跨 Action 且需恢复/观察时持久化，短操作不强制堆叠三层状态。

**双 synthetic actor 强制验收：** A/B 并发 take 同一 item 仅一个成功；私有物品与容器由 ownership/policy/visibility 隔离；B 的观察不提升 A 的 knowledge；容器环、put/wear 竞争、transaction unknown replay、重复 seed 全部受控。

### 8.7 W4A：无真实货币的获得、领取与收纳

**依赖：** W3。可与 W5、W6 并行。

使用确定性 catalog、action line-item natural key 与目标 placement；不建立余额、不声称支付或真实外部购买成功。item + placement 必须原子或进入受审 saga/needs-attention。

**双 synthetic actor 强制验收：** 同 world 两 actor 的受益人、ownership、visibility 与 placement 正确；callback/replay 不重复发放；A 不能领取 B 专属资源；模型不能创造 catalog 库存。

### 8.8 W5：Body / Wear / Outfit

**依赖：** W3。可与 W4A、W6 并行。

BodyProfile 属于 actor；穿戴物品与 `body_slot` placement 属于 world；wear/remove/swap 原子转移，replacement destination 明确；Outfit 仅为 projection。

**双 synthetic actor 强制验收：** A/B body 与隐私隔离；物品不能同时被两 actor 穿戴或留在容器；旧 attempt 不撤销新 outfit；commit 前不叙述已穿上。

### 8.9 W6：Recipe 与烹饪结算

**依赖：** W3、W7A。recipe definition 可提前并行设计，reservation/consumption/output 不得绕过 Mutation Kernel 和 Activity。

固定 recipe revision、单 actor、少量输入/工具/输出起步；reservation、consumption、output 使用 action generation/fence 与稳定自然键；恢复有界且零模型调用。

**双 synthetic actor 强制验收：** A/B 竞争食材只允许一次消耗；私有容器和工具不可越权；重放不重复产物；失败不同时保留完整输入和完整输出；多人烹饪 execution 仍关闭。

### 8.10 W7G：Goal / Growth / Review Projection

**依赖：** W4A、W5、W6（以及 W7A）；按本路线图顺序在三条并行资源工作包完成后进入，只消费 committed events。

- Goal 是 actor-local 意图聚合，只能产生 ActivityProposal；progress/achieved 必须引用 committed event。
- skill/growth 使用 evidence ledger 与确定性成长 envelope；persona 核心变化只形成低频 proposal。
- Review 以 event window/watermark 幂等生成 Knowledge/Memory/Goal projection，不能反写 Activity 终态或世界事实。
- Plan→Contact→Activity→Review 可跳过、事件驱动且预算有界，不是 world barrier。

**双 synthetic actor 强制验收：** A/B 的 Goal、Review、关系认知不互相泄漏；同一 event replay 不重复成长；无新事件为零调用；不存在全员固定调用、单一 life reward 或关系分数。

### 8.11 W7C：Proposal / Invitation / ParticipantResponse / ScheduleHold

**依赖：** W7A、W7G；必须在 W8 前完成。**本阶段只完成领域契约、单人兼容路径和隔离 sandbox 协调验证，多人 Activity 物化与执行仍 feature-disabled。**

状态机至少覆盖 proposal revision、draft/proposed/negotiating/confirmed/rejected/expired/cancelled/needs_attention，participant invited/accepted/declined/ready，以及 hold expiry/cancel/conflict。时间、地点、参与者或敏感内容改变后提升 revision 并要求受影响参与者重新确认；不得从聊天语气推断接受，也不得代替另一 actor 同意。

**双 synthetic actor 强制验收：** 接受/取消、过期/改期、旧 revision 和 schedule conflict 可重放；visibility/consent 隔离；多人 feature-disabled 时，即使双方 accepted 也为零 Activity、零 Agenda、零 reservation、零 execution provider attempt。

### 8.12 W7B：Activity / Interaction / Event 与资源 effects 收口

**依赖：** W3、W4A、W5、W6、W7G、W7C。

收口 Command（调用与收据）、Action（确定性原子变更/可恢复 saga）、Interaction（必要时的 application orchestration）、Activity（scheduler 驱动长期聚合）和 Event（canonical audit/outbox）的边界；所有资源 effects、result events、knowledge/memory projections 使用 target-scoped natural key 与同一 authority/fencing 规则。

**双 synthetic actor 强制验收：** 同 world 两 actor 的并发资源活动无重复 effect、无串写、无隐私泄漏；100/1000 backlog、双实例、连续重启、故障注入与模型预算均有理论上界。

### 8.13 W4B：真实外部购买/支付（条件阶段）

**状态：** 默认不启动；只有产品、安全、财务与运维另行书面批准后立项。**依赖：** W7B。

必须具备权威金额/币种/商品 revision、operation-scoped external capability、provider natural key、accepted/result_unknown/confirmed/failed 状态、人工 needs-attention 与不可盲重试证明。未获批准时路线图完成不依赖 W4B。

### 8.14 W8：开放多人产品能力与 JointActivity execution

**状态：** 远期关闭，另行批准。**依赖：** W7B；若涉及真实购买再依赖获批 W4B。

W8 不负责合并 world，也不把事实“变共享”；shared facts 从 W1 已成立。W8 只开放多人可见性、邀请确认后的统一 Activity 物化/执行、递交、共同生活/进餐/烹饪等产品能力。启用前必须完成 participant barrier、退出/超时、资源 reservation、总预算、隐私裁剪、UI 状态和独立安全/QA 评审。不得以多条 actor activity 模拟统一活动。

---

## 9. 依赖关系与发布顺序

```text
W0A Identity/Auth/Invariant Contract
  ↓
W0E Mutation Kernel
  ↓
W1 Canonical World / Location / Space / Knowledge
  ↓
W2 Presence
  ↓
W7A LifeActivity additive solo-compatible
  ↓
W3 WorldObject / Item / Placement / Container
  ├── W4A No-money Acquire/Receive/Store ─┐
  ├── W5 Body / Wear / Outfit             ├─ parallel after W3
  └── W6 Recipe / Cooking Settlement ─────┘
  ↓
W7G Goal / Growth / Review Projection
  ↓
W7C Proposal / Invitation / Schedule Hold
  ↓
W7B Activity / Interaction / Event / Effects Closure
  ├── W4B Real External Purchase (separate approval only)
  └── W8 Multi-actor Product Capabilities / JointActivity (separate approval)
```

W4A/W5/W6 在 W3 后并行，三者通过后进入 W7G；W7C 必须在 W8 前，且不开放多人执行；随后由 W7B 完成收口。不存在“原 W7 整体晚置、其可靠底座可晚于 W3–W6”或“W8 才建立共享事实”的路径。

---

## 10. 迁移、Authority Switch 与兼容策略

### 10.1 总体策略

采用 additive schema、一个权威写入、同事务 canonical event/outbox、shadow read/projection、按事实类别 CAS authority epoch、兼容窗口和最终退役。仅在同一 receipt/payload hash/revision/fence/失败语义均可证明时允许短期受控双写；新权威接收真实事实后，默认停写、回切读路径和前向修复，不承诺旧快照机械回滚。

正式发布固定为：dark launch → sandbox → 正式 dry-run → bounded shadow → allowlist canary → authority switch → compatibility window。启动同步路径不做全量迁移、无界建索引或模型调用。

### 10.2 Canonical primary world 映射

1. legacy `ema-default` 解析为**现有 Owner 在对应 realm 的 canonical primary world**，保留稳定映射与 provenance；不得为每个 actor 拆分 world。
2. 新角色创建只写 membership、初始 Presence、actor-private Knowledge/Memory/BodyProfile 与 policy；不得 seed 新 world。
3. actor-owned 重复家具/地点是 **projection conflict manifest**，不是多个 world，也不是 world merge 输入；迁移不得自动合并、删除或按名称择一覆盖。
4. manifest 至少记录 owner/realm、legacy refs、候选 canonical ref、字段差异、policy version、稳定 proposal ID、裁决状态和 provenance；规则化或人工裁决后才可 apply。
5. 私有地点、家具和物品迁入同一 world 后，以 policy/ownership/visibility/knowledge 保持私有，不转换成 actor world。
6. disabled/deleted actor 的 provenance 与私人 projection 按保留策略处理，不因 actor 状态删除共享事实。

### 10.3 Legacy 实体映射

| Legacy | 目标与约束 |
|---|---|
| `ActorLifeState.worldId/currentLocationId` | Owner primary world + Presence seed；authority switch 后仅为 Presence event 单向投影 |
| `HomeObject(actorId, worldId, objectKey)` | canonical `WorldObject(worldId, objectKey)` 的迁移候选；重复/冲突进入 projection conflict manifest；`observedContents` 仅进 actor Knowledge，不创建 Item |
| `WorldPlace/Connection(actorId, ...)` | 客观字段候选进入 Location/Connection；actor provenance/detail/visit experience 进入 Knowledge/experience projection；冲突不自动合并 |
| `LifeActivity(actorId, ...)` | additive 补 world/space/initiator/single participant；保留 generation、attempt、terminal time、effects，不伪造 history |
| `ema-default` | 现有 Owner canonical primary world 的 legacy key/alias，不按 actor 克隆 |

旧缺失字段使用最保守默认：无法可靠解析 Owner/world、policy、事实或时间时进入 needs-attention；不根据聊天/记忆推断物品、容器、outfit、位置、购买或完成状态；revision 可初始化为迁移版本但不得伪造历史次数、`lastRunAt` 或观察时间。

### 10.4 Migration Job 约束

默认 dry-run、fixture 隔离、稳定 proposal ID、policy version、范围选择、批次/速率上限、apply 幂等、无关记录逐字段不变证明。唯一索引前先输出冲突聚合；冲突即 `MIGRATION_NEEDS_ATTENTION`。高风险正式 apply 前按仓库守则记录基线并快照，使用固定 `.ema_dev/runtime` 核验；不得 `drop()`、`deleteMany({})`、覆盖现存集合或调用模型。

---

## 11. 并发、一致性、幂等与恢复

- Presence、Placement、Container、Wear、reservation/consumption、Activity claim/terminal/effects、proposal revision、authority epoch 和 projection checkpoint 均使用 revision/token/lease/CAS fencing。
- 权限撤销、epoch 变化或 fence 丢失后，旧 worker 不得调用外部工具、提交事实或生成成功叙事。
- mutation receipt 保存 canonical payload hash；随机数/时间戳不能替代业务 natural key。
- 多实体写优先使用经真实探测的 Mongo transaction；否则使用单文档聚合或经评审 saga；能力不足时在模型/工具前 fail closed。
- 自动 retry 必须持久、有最大次数、明确 retryable 分类并终止于 needs-attention；`result_unknown` 不盲重试；失败不创建新 Activity 掩盖旧失败。
- boot、midnight、backlog reconciliation 只做自然键去重、有界投影，provider attempt 为 0；100/1000 backlog 与双实例竞争必须有理论上界。

---

## 12. 授权、隐私与 Actor 隔离

统一 principal 至少覆盖 owner/user、actor、world 与 system。auth root 负责可信 requester/owner binding；membership 不等于任意资源权限。权限至少细分 `world.read/location.enter/space.observe/presence.read/object.inspect/container.open/container.list_contents/item.take/item.place/item.transfer/item.wear/body.outfit.read/activity.read/activity.participate/proposal.respond/event.read`。

- default deny；query 先授权再分页；DTO 由服务端计算 allowed actions。
- ownership、possession、placement、visibility、knowledge 与 permission 相互独立。
- 同 world 不等于全员可见：私密 Presence、容器、购买、Body/Outfit、Goal/Review、Knowledge/Memory 分别裁剪。
- event 按 visibility 最小化；不能安全裁剪的不同密级 facts 分成多个 event。
- actor A 的观察、关系认知或接受不能替代 actor B；模型生成 `<private>`/`<visible_to>` 不是安全边界。
- 角色删除/撤权只撤 principal 关系与私人 projection 访问，不删除共享事实。

---

## 13. 模型、Environment Advisor 与预算

确定性 World Kernel 负责 authorization、ID、Presence、Placement、容器/穿戴规则、资源 settlement、Activity/Proposal 状态机、Goal evidence、event、migration 与恢复。Environment Advisor 只生成 action/plan/outcome/description proposal 或 committed facts 的叙事，不得替代 schema、CAS、transaction、fencing 与事实校验。

每次调用使用三层 Context Manifest：稳定角色层；任务层（授权 facts、visibility、fact snapshot token、allowed actions、schema 和 retrieval targets）；本次 invocation 层（结束后丢弃原始 tool trace）。持久预算同时限制 provider attempts、input/output tokens、retrieved-memory tokens、retrieval count 与 context item count。

Plan/Contact/Activity/Review 是 actor-local/event-driven/skippable cadence。无事件 Review、boot、migration、reconciliation、被拒多人请求均为零 provider attempt。action commit 后叙事失败只能有限重试叙事，不能重新执行事实 action。模型 evaluator 只作有界质量评测，不能证明事实安全。

禁止单一 life reward、关系分数、PageRank 社交评价或在线人生总分。关系主观投影可不对称，但不能作为 consent/ACL。长期 accelerated simulation 只在物理隔离 sandbox，结果不得写回正式角色。

---

## 14. API、DTO 与事实边界

```text
Route / Channel / Tool
  → Auth-root bound Application Command/Query
  → Default-deny Authorization + Idempotency Receipt + Capability + Fact Boundary
  → Domain Aggregate / Deterministic World Kernel
  → Transaction Port + Canonical Event/Outbox
  → Projection / Knowledge / Memory / Safe DTO
```

Command 必须含 schema/realm/world/request/correlation/idempotency/requester/actorIds/expected revisions/payload；服务端重新绑定 requester，不信任 wire value。`CommittedResult` 返回 `committed|replayed`、value、event IDs、aggregate revision、可比较 fact snapshot token；`result_unknown` 使用独立状态。query 的 `factAsOf` 必须读取真实 as-of 授权快照。

冻结专用 DTO：`WorldSceneDTO`、`PresenceViewDTO`、`VisibleContainerDTO`、`InventoryViewDTO`、`OutfitViewDTO`、`OperationStatusDTO`、`AttentionItemDTO`。DTO 含 revision、fact token、knowledge status、allowed actions 和稳定恢复信息。

SSE 仅作 invalidation，不是事实源。payload **只能**包含 opaque entity/reference ID、resource/aggregate revision、fact snapshot token 和 invalidation scope；不得携带 core entity、未按 requester policy 裁剪的 facts、容器内容、Presence、Body/Outfit、Goal、关系或记忆正文。客户端遇断线、乱序、重复、token gap 或低于当前 snapshot 的旧 revision 时，必须丢弃/标记失效并重新拉取授权 snapshot；snapshot 始终为准，不能用 SSE payload 拼接或回放成事实状态。

UI、operation 与 delivery 必须完整区分：`proposed` / `submitting`；`accepted` / `executing`；`committed` / `replayed`；`result_unknown`；`failed_retryable`；`needs_attention`；以及独立的平台 `channel_accepted` / `delivered` / `delivery_unknown` / `delivery_failed`。渠道只能把 committed fact 叙述为已发生；narrative、outbox、platform delivery 与 domain fact 四维各自独立。`delivery_unknown` 不盲目重发，delivery failure 不重做事实。

---

## 15. 跨阶段验收与路线图完成定义

### 15.1 每阶段强制矩阵

W1–W7 每个工作包必须在**同一个 canonical primary world** 中配置 synthetic actor A/B，并验证：

1. 客观事实只一份，actor-specific policy/ownership/visibility/knowledge 分离；
2. A/B 并发、乱序、双实例、旧 worker、权限撤销与 projection replay；
3. 未授权读取/写入 fail closed 且日志/event/DTO 不泄漏；
4. commit 前不叙述完成，`result_unknown` 不叙述成功或失败；
5. boot/reconciliation 零模型调用，任务 attempts/tokens/retrieval/context 有理论上界；
6. 多人 execution gate 拒绝时零 Activity/Agenda/reservation/event/model attempt；
7. 重启后自然键不增殖，不用新任务或新 Activity 掩盖失败；
8. 渠道 domain fact/narrative/outbox/platform delivery 四维状态独立；W1 query-only、W2 mutation allowlist 生效，高风险与主动通知默认关闭；
9. 主动通知只来自 committed source event，稳定去重并遵守 opt-in/consent/quiet hours/频率/退订，群聊私密默认禁止；`delivery_unknown` 不盲重发且 delivery failure 不重做事实；
10. SSE 断线、乱序、重复、token gap、旧 revision 均回到授权 snapshot，且 payload 不含 core entity 或未裁剪事实；
11. canonical world suspend/archive/restore 全程保持同一 ID，inactive ensure fail closed，不产生替代 world。

### 15.2 数据与迁移门禁

正式 apply 必须默认 dry-run、幂等复跑、冲突 manifest、无关记录不变、当前基线/快照和固定 `.ema_dev/runtime` 前后核验。需保持角色 ID/名称/数量/active revision、配置/渠道、对话/STM/LTM、life/activity/Agenda、world/place/object 与 Mongo/Lance 数据可访问。无法取得基线时不得声称完整一致。

### 15.3 完成定义

本路线图近期完成意味着 W0A、W0E、W1、W2、W7A、W3、W4A、W5、W6、W7G、W7C、W7B 全部门禁通过；不要求未获批 W4B，也不表示 W8 多人产品能力已上线。完成时必须满足：

- 每个 Owner/realm 始终仅有一个 canonical primary world record、至多一个 active；canonical ID 不因 suspend/archive/restore 替换，inactive ensure 不创建替代 world；新角色只加入 active record；shared facts 从 W1 一直成立；
- Presence、Placement、Activity 分别为单一事实源，Knowledge ledger/projection 与 Memory/叙事不反写事实；
- 所有 mutation 经 auth、payload hash receipt、operation capability、fencing、transaction capability 与 canonical event/outbox；
- LifeActivity additive 演进，无第二套活动权威；Proposal/Invitation 已可安全表达但多人执行仍关闭；
- 所有自动执行、恢复和模型上下文有固定上界；长期仿真仅 sandbox；
- W8 开放时无需 merge actor worlds 或把私有副本重建为 shared facts；
- 渠道四维状态、分阶段 capability、主动通知 consent/限流/退订、delivery unknown 边界及 SSE snapshot/invalidation 契约均通过跨阶段验收。

---

## 16. 明确禁止方案

1. 按 actor 创建 world，或提供普通产品级 world create/select/switch/merge/transfer。
2. 将 W8 当作共享事实开始点；W1 起 shared facts 与双 synthetic actor 验证不可延期。
3. 将私有空间/物品/认知实现为另一个 world，而不是 policy/ownership/visibility/knowledge。
4. actor-owned inventory/furniture/location graph，nullable actorId 表示 shared，或 actor projection 双向写权威。
5. 把 legacy actor-owned 重复家具/地点自动合并、删除或解释成待 merge worlds；它们只能进入 projection conflict manifest。
6. 字符串库存/outfit，或以 memory/chat/模型文本反向确认事实。
7. 用多条 LifeActivity 猜测 JointActivity，另建第二套 Activity 状态机，或让 W7A 晚于资源活动。
8. route/WebUI/模型工具直接写 DB；宽粒度 mutation boolean；信任客户端/模型自报 requester/owner/world。
9. auth allow-by-default、先全量读取后过滤、仅靠 UI 隐藏权限。
10. 同幂等 key 不校验 payload hash；一个 action 多 event 无稳定 ordinal；aggregate revision 冒充可比较 snapshot token。
11. 外部 unknown 盲重试、fence 丢失后继续 effect、无限 retry/defer/follow-up，或新活动掩盖失败。
12. transaction capability 不明时先读后写并继续模型/外部副作用；应用层无证明顺序双写。
13. Agenda、Outfit、Knowledge、Memory、Review 或 WebUI projection 反向覆盖权威事实。
14. action commit 前叙述成功，读取最新事实后附旧 token，或把 belief/inference 说成 observed。
15. Environment Advisor 决定权限、资源、状态、Activity 结果或 consent。
16. 全局周 barrier、全员/每周期固定 Plan/Review 调用、空闲自动补活动、启动逐周期 catch-up。
17. 单一 life reward、关系/好感分数、PageRank 或让内部数值劫持角色生活。
18. Context/retrieval/token 随历史无界增长；绕过统一 provider guard 或任务级预算。
19. 在正式 realm/`.ema_dev/runtime` 快进长期仿真，或把 sandbox 人格、关系、记忆写回正式角色。
20. 模型创造余额、支付成功、库存、食材消耗、产物或用 judge 通过证明无幻觉。
21. 启动同步路径全量迁移、无界索引/投影、按 actor/backlog 调模型。
22. 伪造 `lastRunAt`、访问/观察/购买/完成时间或历史 attempt；删除/覆盖 `.ema_dev/runtime`。
23. 在 event/log/metric/DTO 泄漏不必要的私密 Presence、身体、库存、Goal、关系、聊天或记忆。
24. 未另行批准即实现 W4B，或在 W8 前打开多人 Activity 物化/执行。

---

## 17. 已决策事项与开放问题

### 17.1 已决策，不再开放

- 每个 Owner/realm 始终保留一个 canonical primary world record、至多一个 active；canonical ID 跨 suspend/archive/restore 不变，inactive `ensurePrimaryWorld` fail closed，`createActor` 只加入 active record。
- legacy `ema-default` 映射为现有 Owner primary world；不按 actor 拆分，不设计产品级 merge/switch。
- sandbox/prod realm 隔离；住宅为 Location、房间为 Space。
- W1 起 shared facts；W1–W7 每阶段同 world 双 synthetic actor 验证；W8 只开放多人产品能力。
- Activity additive 演进现有 LifeActivity；W7A 前置；W4B 需另行批准。
- Plan/Contact/Activity/Review 仅 actor-local/event-driven/skippable；Advisor 非权威；长期加速仿真仅 sandbox。
- 渠道四维状态独立；W1 query-only、W2 低风险 mutation allowlist；高风险与主动通知默认关闭，主动通知受 committed-event、consent、quiet-hours、频率、退订和群聊隐私约束。

### 17.2 仍需 ADR 的问题

1. `realmId` 与现有 runtime realm 的精确绑定、Owner principal repository 归属、primary-world 唯一索引形态，以及 archive 后允许解档的审批/保留期限（不可通过新 ID 替代）。
2. opaque ID 格式、legacy alias 生命周期、Location entrance Space 与容量策略。
3. Item stack/provenance/expiry、多 owner 份额、借用/赠送语义及 WorldObject/Item 边界。
4. 容器观察何时变 stale、持续在场 visibility 如何触发 Knowledge assertion。
5. Body slot/叠穿/双手/替换目的地与渠道隐私默认。
6. W4B 若获批时的 provider、权威账本、人工处理与审计要求。
7. Recipe cancellation、partial consumption、品质和 reservation 子聚合边界。
8. participant barrier、退出/超时/quorum 与 W8 用户 participant 范围。
9. canonical cursor/token 的存储实现、event retention/archive、checkpoint shard 与 gap 修复。
10. API 兼容窗口、各事实 authority switch 的 canary/stop-write/forward-fix runbook。
11. cadence period/catch-up 上限、Goal evidence envelope、persona proposal 审批与显著事件定义。
12. Context Manifest 各调用类型的 retrieval target、tokens/context 上限及 evaluator 降级策略。

---

## 18. 必需 ADR 清单

1. `ADR-WORLD-001`：Owner Canonical Primary World、realm 隔离与 membership
2. `ADR-WORLD-002`：Auth Root、Default Deny、Principal/Policy 与 operation capability
3. `ADR-WORLD-003`：Command Receipt、Payload Hash、Action Fencing 与 Result Unknown
4. `ADR-WORLD-004`：Canonical Event/Outbox、Multi-event Ordinal 与 Comparable Fact Token
5. `ADR-WORLD-005`：Authority Epoch、Legacy Binary Fail-closed 与 Transaction Capability
6. `ADR-WORLD-006`：Location/Space/Presence 与住宅映射
7. `ADR-WORLD-007`：Knowledge Ledger/Projection、Memory 与 Narrative Fact Boundary
8. `ADR-WORLD-008`：Item Placement、Container、Ownership/Visibility/Permission
9. `ADR-WORLD-009`：Body Slot 与 Outfit Projection
10. `ADR-WORLD-010`：LifeActivity Additive Evolution、Agenda 与 Resource Effects
11. `ADR-WORLD-011`：No-money Acquire 与 Conditional External Purchase
12. `ADR-WORLD-012`：Recipe Reservation/Consumption/Output Atomicity
13. `ADR-WORLD-013`：Temporal Cadence vs Business Time、Plan Proposal vs Activity Fact
14. `ADR-WORLD-014`：Environment Advisor Non-Authority 与 Role Narrative Principles
15. `ADR-WORLD-015`：Context Manifest、Attempts/Tokens/Retrieval/Context Budget
16. `ADR-WORLD-016`：Goal/Growth/Review Evidence Boundary 与 Relationship Epistemics
17. `ADR-WORLD-017`：Proposal/Invitation/Schedule Hold、Consent 与 Participant Barrier
18. `ADR-WORLD-018`：Accelerated Simulation Isolation
19. `ADR-WORLD-019`：Legacy `ema-default` Mapping 与 Projection Conflict Manifest
20. `ADR-WORLD-020`：Channel Fact/Narrative/Outbox/Delivery State、Capability Rollout、Notification Consent 与 SSE Invalidation

---

## 19. 验证与发布证明要求

每阶段 QA 证明至少覆盖：100-way receipt race、同 key 异 payload、双实例 CAS、旧 fence/旧 epoch、权限撤销、transaction/outbox crash、event gap/replay、100/1000 backlog、连续重启、模型调用理论上界、Context 增长斜率、同 world 双 actor 隐私/竞争，以及 rejected multi-participant 零副作用。

长期 sandbox harness 使用 deterministic stub 为主、少量真实模型抽样，验证 10/100 actors 的 task/event/memory/provider attempts 有固定公式上界，不产生 activity/goal 增殖，不以 reward 指标挤压休息、独处或技能成长。该证明不能替代正式迁移 dry-run、canary 和角色数据前后核验。

---

## 20. 当前实施声明

本文只批准和约束后续建设方向，是路线图而非实现说明。每阶段必须先完成对应 OpenSpec、ADR、迁移/回滚、并发、权限隐私、容量与模型预算评审；本文不能替代评审或 QA 裁决。

截至本文修订时，不因本文而宣称 W0A/W0E、canonical primary world、Presence、Item/Container、Body/Outfit、Goal/Review、Proposal/Invitation、统一 Activity、外部购买或 JointActivity 已实现、迁移或启用。现有代码与数据事实仍以第 4 节“当前实现基线”为准。
