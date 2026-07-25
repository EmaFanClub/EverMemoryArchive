# EMA Stage A / A7 独立可靠性审计与发布裁决（第四轮最终复验）

- 日期：2026-07-25
- 审计角色：`ema_qa`（独立 QA；正式域只读）
- **最终裁决：批准（APPROVED）**
- **问题计数：P0 0 / P1 0 / P2 2（非阻断限制）**
- 约束：未写 `.ema_dev/runtime`，未 wake，未发送 atori/渠道消息，未调用模型、Embedding 或渠道 probe，未停止/重启现有服务。

## 1. 第三轮 P1 关闭结论

### P1-1 旧全局 Inbox 索引迁移 — 已关闭

**代码证据**

- `packages/ema/src/db/drivers/mongo.conversation_message.ts:390-418`：只识别精确定义的旧索引：名称 `inbox_business_commit_unique`、key `{inboxId:1}`、`unique:true`、`sparse:true`、无 partial filter；同 key 异名或任一选项异常均以 `INBOX_INDEX_MIGRATION_NEEDS_ATTENTION` fail closed。
- `:420-442`：创建目标索引前审计 `(inboxId,inboxCommitRole)` 重复；发现冲突即停止，不删除或改写业务行。
- `:444-473`：先创建/验证精确 compound partial unique，再按精确名称 drop 旧索引；并发 drop 的 index-not-found 仅在复查确认旧索引已消失时视为相同迁移成功。不存在无唯一约束窗口。
- `:510-521`：目标索引也校验名称、key 顺序、unique、非 sparse 及精确 partial filter。

**隔离 Mongo 实测**

1. 生产测试 old+new 共存，两个 `createIndices()` 并发并再次重复执行：旧索引消失、新索引保留、legacy 缺 role 两行保持 2 行；同 inbox input+outcome 成功共存。
2. 生产测试无目标索引且存在重复 `(inboxId,role)` 行：迁移以 needs-attention 失败；目标索引未创建，2 行原样保留。
3. QA 临时独立测试 old-only：迁移前后 legacy 文档深比较相等；迁移后 input+outcome 为 2 行。
4. QA 临时独立测试同旧名称但 partial/non-sparse 定义：fail closed；原文档及异常旧索引均保留。
5. commit replay：相同 outcome 重放、10 路并发同 payload 唯一化通过；冲突 payload 仍 `INBOX_BUSINESS_COMMIT_CONFLICT`。

结论：精确定义、先新后旧、重复/并发幂等、冲突 fail closed 且不改业务数据均有实际证据，第三轮 P1-1 关闭。

### P1-2 vector ensure startup ownership — 已关闭

**代码证据**

- `packages/ema/src/server.ts:313-320`：`ensureVectorIndex` 成为 awaited startup phase，且位于 Gateway/Actor/Scheduler/Outbox writers 创建之前。
- `:377-405`：ensure promise 被 owned task set 跟踪，并在 `start()` 继续前完整 settle；无悬空 ensure。
- `:300-310`：并发 start 共享同一个 `startPromise`；失败 attempt settle 后才清空，立即 retry 不会与旧 ensure 重叠。
- `:415-425`：stop 捕获并等待 in-flight start；stop 生效后新 start fail closed。

**故障复验**

- deferred 长驻 ensure 时，后续 restore 尚未执行且 start 未返回；释放 ensure 后注入 restore failure，start 才 reject，active ensure=0、background task set=0。
- 失败后立即重试，ensure 总调用 2 次、最大同时 active=1；第二次 runtime 成功并正常 stop。
- restore/boot/scheduler/outbox 后续 phase failures 均走真实 `Server.start()`，逆序停止 Scheduler/Actor/Channel/Outbox；runtime/startPromise 回到可重试状态。
- QA 临时独立并发 stop 测试：长驻 start 期间 stop 不提前关闭 Mongo/Lance；stop 后新 start 被拒；start settle 后 storage 各关闭一次，重复 stop 幂等。

说明：底层 ensure API 当前没有 AbortSignal，因此 stop 不强制中断它，而是等待其 settle 后再关闭存储。这满足“start 返回前 settle、无重叠、stop 不越过 owned task”的安全门禁；长驻 provider 自身的超时/guard 仍由既有模型执行层负责。

结论：第三轮 P1-2 关闭。

## 2. 前轮关键可靠性项回归

- commit-role：input/outcome 共存；identical replay 幂等；conflicting outcome fail closed。
- 真实 21/100 SessionQueue：容量 20，被淘汰 waiter 以 `INBOX_QUEUE_CAPACITY_RETRY` 结束并进入 durable fail/retry 路径，无永久 `processing` 续租链。
- Outbox：普通 claim 与 expired attempting recovery 状态互斥；双实例 startup/runtime recover-vs-claim 均 0 sends，最终 `delivery_unknown`，旧 token 不能 settle。
- Server：真实 start phase rollback、并发 start 单 attempt、stop owned resources/幂等均通过。
- 静态复核本轮改动未新增 provider 直连、模型 guard 绕过、定时递归或无界循环。索引迁移仅一次 bounded aggregate + DDL；vector ensure 每个 start attempt 至多一次。

## 3. 实际命令与退出结果

| 命令 | 结果 |
|---|---|
| focused 7 files（conversation migration/commit、MemoryManager、queue/Inbox、Outbox race、Server lifecycle） | exit 0；**7 files / 68 tests** |
| QA 临时 old-only/异常定义隔离 Mongo 测试 | exit 0；**2/2**；临时文件已删除 |
| QA 临时 start-stop 并发测试 | exit 0；**1/1**；临时文件已删除 |
| `corepack pnpm --filter ema test --run` | exit 0；**96 files / 787 tests** |
| `corepack pnpm --filter ema-webui exec vitest --run` | exit 0；**24 files / 109 tests** |
| `corepack pnpm --filter ema build` | exit 0（中断风险后单独重跑确认） |
| `corepack pnpm --filter ema-webui lint` | exit 0（单独重跑确认） |
| `corepack pnpm --filter ema-webui build` | exit 0；Next production build 完成；BUILD_ID `xqUkjgDx2YmA8woWh9khI` |
| `corepack pnpm openspec:validate` | exit 0；3 changes / 0 specs |
| `git diff --check` | exit 0 |

## 4. 正式服务只读核对

- initialization：`needsInitialization=false`、`status=complete`、`detectedConfig=true`。
- 服务：Next `127.0.0.1:3000`；Mongo PID 773626、`127.0.0.1:43237`、WiredTiger、dbpath `.ema_dev/runtime/mongodb`。
- 关键计数：actors 2、roles 1、conversations 2、messages 337、STM 24、LTM 10、Life 2687（cancelled 2679 / planned 8）、Inbox 0、Outbox 0。
- 对账：projection mismatch 0；legacyProjectionUnknown 2679，与 A0/第三轮一致。
- `conversation_messages` 仍为原有 7 个索引，说明当前长期运行 dev 进程尚未执行新 migration；本轮未借 QA 验证写正式索引。升级正确性由隔离真实 Mongo DDL 测试验证。

## 5. P2 非阻断限制

1. 正式服务按约束未重启，故未在正式库执行新索引 DDL、未动态观察本轮新 startup；上线时仍应先备份并观察 migration needs-attention 日志。
2. ensure API 无 AbortSignal，stop 对永久不 settle 的底层调用只能依赖 provider/guard timeout 后 drain；当前验证证明 stop 不提前关闭存储且不会重叠 retry，但后续可增加显式 cancellation 改善停机时延。

## 6. 最终发布裁决

**P0/P1 已清零，A7 第四轮批准 Stage A 发布。** 两项 P2 均为已知、受控、非数据正确性阻断限制。发布操作仍须遵守 A0/A6 的备份、单 writer、先观察 migration、禁止自动修复 legacy projection 的运维边界。
