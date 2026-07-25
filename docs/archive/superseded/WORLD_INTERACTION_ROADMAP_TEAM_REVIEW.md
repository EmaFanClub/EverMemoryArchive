# 交互世界开发路线图——项目组讨论结论与落地方案

- **讨论日期：** 2026-07-25
- **评审对象：** `WORLD_INTERACTION_ARCHITECTURE_ROADMAP.md`
- **参与角色：** `ema_runtime`、`ema_life_world`、`ema_webui`、`ema_channels`、`ema_ops`、`ema_qa`，由 `ema_leader` 汇总裁决
- **讨论方式：** 各领域负责人基于当前代码、阶段 A 契约及运维基线独立只读评审，再由项目主管交叉归并
- **本轮边界：** 仅讨论与方案评审；未修改业务代码、未迁移数据、未重启服务

## 1. 执行结论

项目组一致认可路线图的核心方向：

1. 新世界事实必须属于 `worldId`，不得继续按 actor 复制一份家具、地点、库存或活动事实。
2. `Presence`、`ItemPlacement`、`Activity` 分别成为位置、物品位置、活动状态的单一事实源。
3. 世界事实、`ActorKnowledge`、记忆和叙事必须分层；模型只能提出 intent，不能把模型文本当作已提交事实。
4. 所有变更必须先经 application command、鉴权、幂等和并发校验，提交事实后才能生成“已完成”叙事。
5. 必须继承阶段 A 的 generation、attempt fencing、Agenda 单向投影、有界重试、needs-attention、统一模型门禁和启动零模型调用约束。
6. 近期保持单角色产品能力，但 schema 从第一版使用 participant 数组；多参与者请求必须 fail closed 且零副作用。

**项目裁决：当前路线图可作为方向性基线，但只批准进入修订后的 W0 契约阶段；在下述阻断契约冻结前，不批准 W1 以后实现、正式数据写入或迁移。**

独立 QA 结论为：**P0=0，P1=7，P2=5；implementation NO-GO，W0/ADR/OpenSpec GO。** 这不是否定路线，而是要求先补齐执行底座，避免在 W3–W6 形成第二套不可靠写链。

## 2. 项目组已经作出的决策

以下不再上升为产品决策，由团队直接执行。

### 2.1 调整实施顺序

原路线中的 W7 必须拆分，Action/Event 基础设施前置：

```text
W0A  身份、授权、不变量、兼容和迁移契约
  ↓
W0E  Mutation Kernel
     幂等收据 + payload hash + CAS/fencing + canonical event/outbox
     + event watermark/checkpoint + operation-scoped capability
     + action/activity 任务级模型预算
  ↓
W1   World / Location / Space + ActorKnowledge 基础
  ↓
W2   Presence + 位置权威切换
  ↓
W7A  现有 LifeActivity 的 additive solo-compatible 演进
  ↓
W3   WorldObject / Item / Placement / Container
  ├── W5 Body / Wear / Outfit
  ├── W4A 无真实货币的领取/获得/收纳
  └── W6 Recipe 与烹饪结算
  ↓
W7B  Activity / resource effects / interaction 收口
  ↓
W4B  外部购买或支付（只有产品另行批准才启动）
  ↓
W8   Shared World / JointActivity（保持关闭，另行立项）
```

W3 不得早于 W0E。W4/W5 在 W3 placement 契约稳定后可并行；W6 的 recipe 定义可并行，但 reservation/consumption 必须依赖可靠 Action/Activity 底座。

### 2.2 不新建第二套 Activity 权威

统一 Activity 必须 additive 演进现有 `LifeActivity`，保留已经验证的：

- generation、attempt token、lease 和 attempt history；
- completed/cancelled 终态不可回退；
- Agenda 仅为可重建执行投影；
- completion-effect 自然键、时序 fencing 和幂等账本；
- 有界 retry 和 needs-attention。

新字段可以早加、shadow backfill 可以早做，但权威切换要晚于 Presence 和可靠 mutation substrate。禁止另建一套并行调度状态机。

### 2.3 收敛 Command / Action / Interaction / Activity

- **Command：** 一次调用及其幂等收据。
- **Action：** 一次确定性原子变更，或一个明确可恢复的 saga。
- **Interaction：** application orchestration；只有跨多个 Action、需恢复或需用户持续观察时才持久化。
- **Activity：** 跨时间、由 scheduler/worker 驱动的长期业务聚合。
- **Event：** 已提交事实的 canonical audit/outbox 输入，不是另一份业务状态。

“打开衣柜”等短操作不得无条件创建 Interaction、Action、Activity 三层持久状态。

### 2.4 采用一个权威写入，而不是应用层顺序双写

迁移期默认模式是：

> 一个权威写入 + 同事务 canonical event/outbox + 单向 legacy projection。

只有在同一幂等键、payload hash、revision/fence 和失败状态均可证明时，才允许短期兼容双写。authority switch 后，旧字段只能被新事件单向投影，不得反向覆盖新权威。

### 2.5 产品 MVP 顺序

第一条用户可见竖切固定为：

> 当前地点/空间 → 移动 → 打开容器 → 查看真实物品 → 取出/放入 → 冲突或 needs-attention 可见。

随后依次为：

1. 穿戴与 Outfit；
2. 确定性菜谱与烹饪；
3. 无真实货币的领取/获得；
4. 真实购买/支付延期，除非另行批准。

前端不做 3D 或自由拖拽地图；MVP 使用地点、空间、对象列表和详情抽屉。所有 UI 状态以 committed result、aggregate revision 和 fact watermark 为准，不做会伪造事实的 optimistic mutation。

### 2.6 住宅空间的工程默认

团队采用：

- 住宅是一个 `Location`；
- 卧室、客厅、厨房、阳台等是其下的 `Space`；
- 住宅外的咖啡馆、公园、商店等继续是独立 `Location`；
- legacy 房间型 location 在兼容期使用确定性 default-space 映射。

这是最符合路线图职责分离、隐私与局部交互边界的默认方案；若未来产品要求把房间作为地图节点，可通过导航投影表达，不回退事实模型。

### 2.7 渠道默认策略

- W1 起可接入授权世界查询，W2 起按能力逐步接入低风险 mutation；不等到 W7 才整体接入。
- QQ/微信自然语言只产生 query/action proposal，事实 committed 后才回复“完成”。
- 事实提交、叙事生成、Outbox 持久化、平台 accepted/delivered 是四个独立状态。
- 主动世界通知只能来自 committed event；以 source event 自然键去重。
- 近期默认不在群聊披露私密 presence、容器内容、购买、body/outfit；高风险动作和主动通知保持关闭，待产品阶段另行定义。

### 2.8 运维与发布默认策略

- 每个 W 阶段独立 OpenSpec、ADR、Migration Manifest、Rollout/rollback Runbook、Capacity Sheet 和 QA 裁决。
- 正式发布顺序固定为 dark launch → sandbox → 正式 dry-run → bounded shadow → allowlist canary → authority switch → 兼容窗口。
- 正式 migration 默认 dry-run；冲突进入稳定 proposal/needs-attention，不自动合并或删除。
- 不在启动同步路径执行全量迁移、无界建索引或调用模型。
- Mongo 多文档 transaction 能力在 W0E 必须真实探测；未证明能力时使用单文档聚合或受审 saga，否则在模型/外部工具前 fail closed。当前不擅自改变 Mongo 部署拓扑。
- authority switch 接受真实新事实后，不再承诺通过旧快照机械回滚；优先停写、回切读路径和前向修复。

## 3. W0 必须冻结的阻断契约

以下完成并经 QA 复验前，W1 不开工。

### 3.1 身份、授权与范围

1. `realmId/worldId/locationId/spaceId`、opaque public ID、typed `EntityRef/PrincipalRef`。
2. requester 必须由 Web session/channel owner binding 注入，不能信任客户端或模型自报。
3. world membership、ownership 与 policy 的权威 repository；default deny；policy revision 和撤销语义。
4. list/query 必须先授权再分页，不能全量读取后在应用层过滤。
5. multi-participant feature gate：拒绝时零 activity、零 reservation、零 Agenda、零 event、零模型调用。

### 3.2 幂等、Action execution 与未知结果

1. canonical payload hash；同 key 同 payload replay，同 key 异 payload conflict。
2. Action execution 必须具有 generation/attempt/token/lease/heartbeat/attempt history。
3. 外部 effect natural key 和 `result_unknown` 终态；unknown 不盲目重试。
4. 权限撤销或 fence 丢失后，旧 worker 不得发起外部调用、提交事实或生成成功叙事。

### 3.3 Canonical Event 与叙事水位线

1. aggregate 与 canonical event/outbox 的原子关系。
2. 一个 action 多个 event 的自然键，采用 `(worldId, actionId, eventOrdinal)` 或等价方案。
3. 可比较的 world event cursor/fact snapshot token、gap 处理和 projection checkpoint CAS。
4. `CommittedResult` 返回 event IDs、aggregate revision 和真实 fact snapshot token。
5. narrative query 必须读取“截至该 token 的授权事实快照”，不得读取最新事实后附旧水位线。
6. 不同可见级别的 facts 不放进一个无法安全裁剪的复合 event。

### 3.4 ActorKnowledge 与 Memory

采用两层结构：

- append-only `KnowledgeAssertion/Observation` ledger，保留来源、观察时间、有效期和可见性；
- 当前 `ActorKnowledgeProjection`，带 schema version 和 event watermark。

Memory projection 必须带 `worldId/sourceEventIds/factWatermark/visibility/epistemicStatus`；embedding 与相似记忆永远不能反向提升为世界事实。

### 3.5 工具能力与模型预算

- 将当前宽粒度 mutation 布尔能力升级为 operation-scoped capability，限定 requester、world、action type、target、有效期和 fence。
- 除全局 provider guard 外，建立 action/activity/run 的持久预算 ledger。
- 冻结可计算公式：planning、repair、shared narration、participant narration、embedding 各自最大 attempts。
- boot、midnight、migration、reconciliation、rejected multi-participant 请求的 provider attempts 必须为 0。
- action commit 后叙事失败只能重试有限叙事，不能重新执行事实 action。

### 3.6 Authority switch

每类事实均使用持久 epoch：

```text
legacy_authoritative → shadowing → new_writes_only
→ new_authoritative → legacy_projection_only → retired
```

状态转换使用 CAS；旧 binary 在新权威 epoch 下必须 fail closed；每阶段明确 point of no mechanical rollback。

## 4. 分阶段落地与验收

### W0A/W0E：可靠变更底座

交付：契约、ADR、OpenSpec、auth kernel、idempotency receipt、Action fencing、canonical event/outbox、watermark、模型预算、migration epoch。

Go 条件：

- 100 路同 key 同 payload 只有一个 canonical result；
- 同 key 异 payload 零事实/零 event/零模型调用；
- requester/realm/actor 伪造 fail closed；
- commit 后 projection 前崩溃只投影一次；
- event replay 不重复 effect；
- 任务级 provider attempt 不超过公式上界。

### W1：World / Location / Space / Knowledge

先 shadow/read，不切权威。两个模拟 actor 对同一 Location 可有不同 knowledge，底层 Location 只有一份；未观察详情不得被模型或迁移补全。

### W2：Presence

迁移旧位置、切换所有 command facade、旧 life location 变为单向投影。双实例并发 move 只能成功一个；旧 facade/旧 binary 不得覆盖 Presence；私密空间不可枚举。

### W7A：Activity additive 演进

为现有活动补 world/space/initiator/participants/revision，不改 Stage A 执行可靠性。多参与者稳定 feature-disabled，零副作用。

### W3：物品与容器 MVP

先只做一个不可堆叠物品在容器与 held 之间转移；随后再做 stack。验收双实例 take、put/wear 竞争、容器环、权限、actor-specific knowledge、transaction unknown replay。

### W5：穿戴

held/container 与 body-slot 的原子 placement 转移；冲突有显式 replacement destination；Outfit 只是投影。commit 前不得叙述已穿上，私密字段不得进入无权限 DTO/event/log。

### W4A：领取/获得

使用确定性 catalog 和 line-item 自然键，不实现余额或支付成功叙事。item 与 placement 不允许半完成。

### W6：烹饪

固定 recipe revision、单角色、少量输入/工具/输出起步。reservation、consumption 和 output 使用 action generation/fence；两个 action 不能重复消耗；恢复不调用模型且有固定上界。

### W7B/W8

W7B 收口资源 effect 与 Activity；W8 保持关闭。共享世界和 JointActivity 必须在 W1–W7 全部门禁、隐私安全评审、participant barrier、模型总预算和 UI 状态完成后另行批准。

## 5. WebUI 与渠道契约

W0 同步冻结专用 read DTO，不直接暴露 core entity：

- `WorldSceneDTO`
- `PresenceViewDTO`
- `VisibleContainerDTO`
- `InventoryViewDTO`
- `OutfitViewDTO`
- `OperationStatusDTO`
- `AttentionItemDTO`

DTO 必须包含资源级 revision、fact watermark、服务端计算的 allowed actions、knowledge status，以及稳定错误恢复信息。SSE 只广播安全引用、revision、水位线和失效范围；断线后重新拉 snapshot，SSE 不是事实源。

前端和渠道统一区分：

- proposed / submitting；
- accepted / executing；
- committed / replayed；
- result_unknown；
- failed_retryable；
- needs_attention；
- channel accepted / delivered / delivery_unknown。

Developer Center 继续只读正式域，并通过 application diagnostics DTO 展示 world mapping、projection lag、invalid placement、reservation、migration conflict 等；不扩展 raw DB/script 控制面。

## 6. 运维发布门禁

每阶段正式 apply 前必须新建当期基线与可恢复快照，不能用 Stage A 旧快照代替当前基线。至少核对：

- initialization、角色 ID/名称/数量/active revision；
- 全局配置与渠道绑定；
- conversations/messages、STM/LTM；
- life/activity/Agenda；
- world/place/connection/home object；
- Mongo collection/index manifest；
- Lance 状态和固定 `.ema_dev/runtime/mongodb` WiredTiger 数据目录。

唯一索引创建前必须先输出冲突聚合；冲突存在则 `MIGRATION_NEEDS_ATTENTION`。shadow mismatch 分为 expected legacy default、projection lag、permission divergence、mapping missing、conflict、invariant violation；只有非预期 mismatch 为 0 才可切流。

正式角色是否用作 canary、任何真实数据 apply、Mongo 拓扑变更和灾难恢复均不得由项目组默认执行。

## 7. 用户已确认的 World 归属决策

用户已明确长期产品不变量：

> 对单个用户/Owner 只有一个可加入的主世界；创建新角色只是把角色加入该主世界，不创建角色私有 world，也不提供多个 world 的创建、选择或合并。

项目组据此撤回此前“默认独立 world”的方案 A 推荐，采用修订后的共享方案：

- `World` 归属于用户/Owner（或其 realm/account scope），不归属于 actor；
- 主世界自然键应类似 `(realmId, ownerPrincipalId, worldKey=primary)`，并保证每个 Owner 至多一个 active primary world；
- world 在用户初始化时建立或通过幂等 `ensurePrimaryWorld(owner)` 建立，绝不能在 `createActor` 中按角色创建；
- `createActor` 只创建 actor、world membership、初始 Presence、角色私有 Knowledge/Memory/BodyProfile 和必要权限；
- Location、Space、WorldObject、公共容器和共享 Item 在该 world 中只有一份；默认地点与家具只 seed 一次；
- actor 通过 membership、permission、presence、ownership/possession 和 knowledge 与共享事实关联；
- 角色私有房间或物品仍是同一 world 内受 policy 保护的资源，不是另一个 world；
- 不设计普通产品级 world merge/switch/transfer 流程。sandbox/production 的 realm 隔离仍然保留。

这消除了未来“合并角色私有世界”的产品问题，但没有消除共享世界的并发、权限和隐私工作：第二个角色加入前，Presence、物品唯一 placement、私有空间访问、Knowledge 隔离、Activity participants 和模型预算必须已能处理同 world 多 actor。

因此 W8 不再负责把数据模型从单角色 world 改为共享 world；W1 起模型本身就是共享的，所有阶段都必须用同 world 的两个 synthetic actors 做隔离和竞争测试。W8 只负责开放多人可见性、邀请、共同活动、递交、共同烹饪等产品能力。

当前 legacy `ema-default` 应迁移为现有 Owner 的 canonical primary world，而不是按 actor 拆分。若 legacy 数据中存在多个 actor-owned 家具/地点副本，迁移只做冲突 manifest 和人工/规则化裁决，不把它解释为多个待合并 world。

## 8. 当前下一步

World 归属已经确认，项目组下一轮应只执行：

1. 修订路线图依赖图与 W7 拆分；
2. 建立 W0A/W0E OpenSpec 与 ADR 清单；
3. 输出 read-only legacy inventory、migration conflict manifest 设计和 capacity baseline 模板；
4. 建立 W0 契约测试与 sandbox 故障 fixture；
5. 由 `ema_qa` 对 P1-1～P1-7 逐项关单；
6. QA 批准后，才进入 W1。
