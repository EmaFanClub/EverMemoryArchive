# EMA 阶段 A（可靠生存）实施计划

- 状态：已完成（A7 第四轮最终批准；P0/P1 已清零）
- 创建日期：2026-07-24
- 负责人：`ema_leader`
- 工作区：`/home/letter/workspace/EverMemoryArchive`
- 安全红线：不得删除、清空、重建、覆盖或切换 `.ema_dev/runtime`；不得在正式 atori 上执行功能测试；不得停止非自己启动的进程；所有模型/Embedding attempt 必须经过统一持久门禁。

## 1. 目标与完成定义

阶段 A 要在正式角色零污染前提下，完成以下闭环：

1. 独立 sandbox runtime 与开发者测试中心；测试不能读写正式角色的角色、会话、记忆、日程、世界、渠道或 workspace 数据。
2. 持久 Inbox/Outbox；消息在睡眠、重启、重复投递、跨实例竞争和 100+ backlog 下不丢、不重复产生业务副作用。
3. `LifeActivity` 成为生活活动唯一权威状态；Agenda 只作为执行投影；WebUI 区分业务状态、attempt/retry 和 projection/effects。
4. 建立 Route → Application Query/Command → Domain Service → Repository/Port 边界；新增接口采用统一 schema、版本、错误码、request/correlation/idempotency 元数据。
5. 建立运行中心、对账、故障恢复和发布门禁；独立 QA 完成跨实例、长请求、连续重启、100/1000 backlog 与故障注入验收。

完成必须同时满足：相关构建、全量测试、契约测试、独立 QA、真实服务健康、更新前后正式角色数据核对全部通过。

## 2. 实施边界与决策

### 2.1 Sandbox

- 阶段 A 使用物理隔离 sandbox：独立 Mongo DB/Agenda namespace/Lance/workspace/端口。
- 不在 `.ema_dev/runtime` 中创建自动化测试角色。
- sandbox 默认禁用 QQ/微信和主动外发，模型默认 mock；显式真实 provider probe 仍经过统一模型门禁。
- Developer Mode 是控制面入口，不是隔离边界；服务端无法证明隔离时仅允许只读诊断。
- 虚拟时钟只控制 sandbox 领域时间；租约、门禁、超时和审计使用真实数据库/墙钟时间。

### 2.2 消息

权威处理状态：

`received → persisted → deferred_until_wake → processing → responded | intentionally_silent | failed | needs_attention`

出站状态：

`pending → attempting → accepted_by_bridge → delivered | delivery_unknown | failed_retryable | needs_attention | cancelled`

HTTP 200 只表示 EMA 已完成幂等持久化，不表示角色已读、处理或回复送达。

### 2.3 活动

- `LifeActivity.status` 是唯一业务事实。
- `planned + progress` 表示“已有进展，待继续”，不是完成。
- Agenda Job 是可重建投影，不能反向覆盖业务状态。
- Memory/chat 只能消费已提交事件，不能反向推断完成。
- `completed` 终态不能被旧 attempt、旧投影或旧 Web 响应回退。

### 2.4 架构

- 阶段 A 保持模块化单体，不拆微服务。
- 新增 API 使用运行时 schema；Core entity 不直接暴露为 Web DTO。
- 命令/事件/查询统一携带 schemaVersion、requestId、correlationId、idempotencyKey、actor/realm scope。
- 所有重试持久、有界，耗尽后进入 needs-attention。

## 3. 工作包、负责人和依赖

| ID  | 工作包                                                         | 主责                      | 依赖       | 状态                                 |
| --- | -------------------------------------------------------------- | ------------------------- | ---------- | ------------------------------------ |
| A0  | 更新前真实服务/数据基线、快照建议、隔离端口与发布门禁          | `ema_ops`                 | 无         | 已完成                               |
| A1  | Sandbox runtime、run manifest、虚拟时钟控制面、诊断 API        | `ema_ops` + `ema_runtime` | A0         | 已完成（provider 默认 blocked；A7 已批准） |
| A2  | 持久 Inbox、消息 claim/fencing、睡眠 defer/wake/restart 恢复   | `ema_runtime`             | A0         | 已完成（A3 已接入；A7 已批准）     |
| A3  | 渠道入站幂等、持久 Outbox、connector/投递状态与渠道隔离        | `ema_channels`            | A2         | 已完成（A7 已批准）              |
| A4  | LifeActivity attempt/权威状态、Agenda 单向投影和有界对账       | `ema_life_world`          | A0         | 已完成（A7 已批准）                  |
| A5  | WebUI Developer Center、消息状态、活动/投影状态、统一 BFF 契约 | `ema_webui`               | A1-A4 接口 | 已完成（A7 已批准）                   |
| A6  | 运行中心指标、对账报告、迁移/恢复/热更新核验                   | `ema_ops`                 | A1-A5      | 已完成（A7 已批准；P2 限制已记录）         |
| A7  | 独立可靠性审计、故障注入、全量测试与发布裁决                   | `ema_qa`                  | A1-A6      | 第四轮完成（批准：P0/P1=0）          |

## 4. 交付顺序

1. A0：先冻结安全基线，记录正式 actor ID/数量/配置 presence、Mongo/Lance/Agenda/消息/记忆/life/world 计数和服务健康。
2. A1/A2/A4：在接口与文件范围明确后并行实现；共享 DB 类型由最先落地的上游统一维护，其他模块不得并发修改同一文件。
3. A3：基于 Inbox 契约接入渠道 Outbox 和幂等。
4. A5：只消费已稳定的 application query/DTO，不直连 repository。
5. A6：完成真实服务更新、单向对账、指标与数据不变性核验。
6. A7：独立 QA；P0/P1 未清零不得宣布完成。

## 5. 必测矩阵

- Sandbox：跨域写正式 actor fail closed；正式 Mongo/Lance/Agenda/workspace/channel 零写入；重复 testRunId 幂等。
- 睡眠消息：1/20/21/100 条、持久化后崩溃、wake 边界并发、重启恢复、双实例 claim。
- 入站：同一 callback 重放 10 次、相同 key 不同 payload、缺失外部 message ID。
- 出站：平台成功、短暂失败、鉴权失败、超时但可能已送达、重启、授权撤销。
- 活动：partial、missing structured result、completed、旧 attempt 晚返回、completed 后投影崩溃、100/1000 backlog、连续重启。
- WebUI：终态不被乱序 planned 覆盖；projection lag 明示；契约不兼容 fail closed；requestId 可追踪。
- 模型：两实例并发上限、长请求、Mongo admission 不可用、无 LLM/Embedding 旁路。
- 数据：原角色 ID/数量/active revision、对话、记忆、配置、渠道、世界、住宅及固定 `.ema_dev/runtime/mongodb` 前后保持。

## 6. 禁止事项

- 禁止用 `isTest`、名称前缀或前端隐藏代替隔离。
- 禁止在正式 atori 上发送验收消息、强制唤醒或修改作息。
- 禁止测试角色绑定正式 QQ/微信或主动外发。
- 禁止全局 monkey-patch `Date.now()`。
- 禁止按标题合并活动，或根据聊天/记忆文本自动改 completed。
- 禁止 route 直接新增跨域 DB 写入。
- 禁止无界 retry、递归补偿、启动时按 backlog 调模型。
- 禁止 `drop()`、空条件 `deleteMany({})`、测试 teardown 触碰 `.ema_dev/runtime`。

## 7. 执行记录

- 2026-07-24：项目组完成只读方案评审，用户批准落地。
- 2026-07-24：建立本共享实施文档；后续每个工作包完成后由负责人或 `ema_leader` 更新状态、验证和限制。
- 2026-07-25：A0 完成。只读核验真实服务与固定 `.ema_dev/runtime`，记录 actor/config/conversation-memory/life-world-home/Agenda/model-admission/Lance/WiredTiger/ready 基线；创建 29 集合 EJSON 恢复快照 `.ema_dev/runtime/mongo-snapshots/stage-a-preupdate-2026-07-25T00-45-00.json`（SHA-256 `86b67b4cbd5852283ca5945da21e3586b889167b430f6d192f3634ecd61e7829`，mode `0600`）；完整结果与 A1-A7 门禁见 `STAGE_A_PREUPDATE_BASELINE.md`。未停止/重启既有进程，未启动第二 writer，未修改正式业务记录。

- 2026-07-25：A1 ops 子部分完成：新增物理 sandbox launcher/config、持久 test-run/resource manifest、默认 dry-run 且精确幂等的 cleanup/TTL janitor、正式 data root 路径保护；Mongo DB/Agenda collection/Lance/workspace/loopback HTTP 均按 run scope 隔离。Core bootstrap 强制 sandbox scope，真实 QQ/微信与主动外发 capability 关闭；因当前模型架构没有完整可维护 mock，LLM/Embedding 默认 fail closed。已定义后续虚拟时钟/角色领域 API/WebUI 消费的 `SandboxRuntimeScope`/`SandboxCapabilities` 契约。A1 剩余：虚拟时钟控制面、角色领域/诊断 API、Developer Center WebUI，以及完整 mock provider（或继续明确 blocked 限制）的后续实现与独立 QA。使用和限制见 `SANDBOX_RUNTIME.md`。

- 2026-07-25：A4 实现完成（待 A7 独立 QA）。`LifeActivity` 增加 generation/attempt audit/projection 契约；Agenda generation 在模型执行前 fencing，terminal 不回退；current activity 使用精确 repository query；应用层 DTO v1 分离 business/execution/projection/effects；completion effects 与 boot/reconcile 保持无模型、自然键幂等、每轮/每分钟有界。设计见 `STAGE_A_A4_ACTIVITY_CONTRACT.md`。focused 103 tests 与 1000-backlog focused 29 tests 通过；EMA build 通过（同时补齐共享 A1 Agenda collection 配置的本地类型兼容）；EMA full 737 tests 中 732 通过、5 个共享 A1 `embedding_client.spec.ts` 因 bootstrap 未加载失败（非 A4 路径）；未连接或修改 `.ema_dev/runtime`，未启动/停止服务。
- 2026-07-25：A1 测试回归修复与复验完成。模型/Embedding fail-closed 判断改为安全读取已加载 bootstrap：已加载 sandbox 时仍严格 blocked，未加载 bootstrap 的独立 unit client 保持既有非 sandbox 行为，不再因读取 `bootstrapConfig` 抛错。`embedding_client.spec.ts` 5/5、A1 focused 56/56、EMA 全量 88 suites / 737 tests 均通过；EMA build 与 `git diff --check` 通过。未连接真实服务或主动访问/写入正式数据。

- 2026-07-25：A2 core 完成（待 A3 接入与 A7 独立 QA）。新增 `message_inbox` additive collection、原子 `(actorId, ingressKey)` 去重与 payload conflict、跨实例 claim/lease/token fencing、`deferred_until_wake`、显式 `responded/intentionally_silent/failed/needs_attention`、最大 attempt 和应用层 DTO；boot/wake 恢复每次最多 20 且不执行 handler/model，legacy conversation rows 不推断、不重放。A3 ingress/actor consumer/A5 query 边界见 `STAGE_A_A2_INBOX_CONTRACT.md`。A1 runtime 同步补齐 domain-only monotonic Clock 与 0–100 手动 bounded no-provider tick 基础，不 patch `Date.now()`、不修改正式作息。focused 23/23（最终增量 12/12）、EMA full 91 suites / 749 tests 与 build 通过；未连接/写 `.ema_dev/runtime`，未启动/停止服务。现有 direct Gateway 保持兼容，A3 尚未接入前不宣称渠道端到端已持久 Inbox 化。

- 2026-07-25：A3 实现完成（待 A7 独立 QA）。Web/QQ/微信 Gateway 入站先校验 realm/actor-owner/conversation/connector/identity，再以 `realm|connector|conversation|externalMessageId` 进入 A2 Inbox；缺稳定 ID、payload conflict、sandbox 真实渠道均 fail closed，未知正式会话不自动创建。新增持久 `message_outbox`、跨实例 claim/lease/token fencing、有界分类重试及 accepted/delivered/delivery_unknown/needs_attention/cancelled 语义；回复与主动消息共用 Outbox，发送失败不回调模型。新增 ingress/outbox/connector DTO，微信仅有配置时不再冒充 connected。索引为 additive/partial；保留历史全局 UID 唯一索引，跨 connector 同字面 UID 的新增绑定仍需后续显式审计迁移。契约见 `STAGE_A_A3_CHANNEL_CONTRACT.md`。
- A3 本轮验证：focused 9 suites / 40 tests 通过（最终 wake consumer 增量 focused 6 suites / 35 tests 通过）；EMA full 94 suites / 762 tests 通过；EMA build 与 `git diff --check` 通过。一次并行全量运行发生 `mongodb-memory-server` 临时随机端口占用（761/762），随后独立 focused 及完整 full 重跑均通过。未连接或修改 `.ema_dev/runtime`，未启动/停止服务或真实渠道。

- 2026-07-25：A1 诊断控制面与 A5 WebUI 完成（待 A7 独立 QA）。新增 Owner/session 受控 Developer Mode 与独立 `/developer`；capabilities 以 bootstrap realm、testRunId 派生 Mongo/Agenda namespace、sandbox data root、channel/outbound closed 共同证明隔离，证明失败时正式域仅可只读诊断，test-run/domain clock 写入 fail closed。固定三类安全 read-model test run 与 domain-only bounded tick 状态原子持久在 sandbox run 自有 control 目录，不暴露脚本/Job/DB/provider。运行中心汇总 backlog/needs-attention/health，查询 Inbox/Outbox/connector/LifeController activity DTO；life log 不再映射 core entity，展示 business/execution/projection/effects 并用 revision 阻断旧响应。详见 `STAGE_A_A5_WEBUI_DEVELOPER_CENTER_REPORT.md`。WebUI focused 19、full 108、lint/build，及 EMA 相关契约 55 tests、diff-check 均通过；未连接/修改 `.ema_dev/runtime`，未启动/停止服务。

- 2026-07-25：A6 完成（有限制，待 A7）。运行中心新增全量只读 Inbox/Outbox/LifeActivity/projection 对账汇总与不可执行的默认 dry-run repair plan（writes=0）；现有 Next dev 热加载后真实 Owner API 返回正式域 read-only、writeTests=false。独立 `.ema_sandbox` 物理启动验证通过：run-scoped Mongo/Agenda/Lance/workspace/3117，model blocked、真实渠道/主动外发关闭；仅正常停止本代理启动进程，cleanup dry-run、apply、重复 apply 分别为 removed=false/true/false。更新后正式 initialization/actor identity/revision/config/conversation-memory/life-world-home/Agenda/WiredTiger/ready 与 A0 对比完成；Lance 日志实测当前 10/10 ready，未重建。EMA 94 suites/762 tests、WebUI 24 suites/109 tests、core/WebUI build、WebUI lint、OpenSpec validation、diff-check 通过。自然增量仅 Agenda 2699→2703（nextRunAt 2→7，disabled 2678→2677）；其余关键业务计数不变。历史 cancelled 记录缺 projection 字段导致对账报告 2679 个 inspection candidates，只读报告不自动修复，交 A7/领域 owner 裁决。详见 `STAGE_A_A6_OPS_VERIFICATION.md`。

- 2026-07-25：A7 独立审计完成，裁决 **拒绝发布**（P0 0 / P1 4 / P2 2）。Inbox 在业务 commit 前终态化且长处理无 lease heartbeat；Outbox 缺少生产恢复/重试 worker且慢发送无 heartbeat，均为发布阻断。2679 cancelled projection candidates 判定为 legacy 字段缺失被 `$nin` 误计的查询口径问题，不需数据 migration。EMA 762、WebUI 109、build/lint/OpenSpec/diff-check 及真实服务只读复核通过，但不能覆盖 P1。详见 `STAGE_A_A7_QA_REPORT.md`。

- 2026-07-25：按 A7 裁决修订 A6 对账口径。2679 条 cancelled legacy 记录因 `projection.status` 缺失归入独立 `legacyProjectionUnknown`（P2），不计入真实 mismatch，且不生成 repair plan apply 候选；仅字段存在且 cancelled/completed 非 terminal（以及 planned/running 错标 terminal）计入 mismatch。无需 migration，本轮未连接或修改正式数据。WebUI focused/full、build/lint 与 diff-check 复验见 `STAGE_A_A6_OPS_VERIFICATION.md`。
- 2026-07-25：A7 退回的 A3 P1-3/P1-4 已修复：新增 Server-owned 持久 Outbox recovery/retry worker，启动 repair 与每轮 drain 均有界 20，failed_retryable 按持久 `availableAt` 重试并在 attempt 上限进入 needs-attention，connector disable 接线授权撤销取消；enqueue 后 crash/重建可继续 drain。慢 send 增加 lease heartbeat/renew + AbortSignal，settle 使用发送完成后的新墙钟；renew/fence 丢失时旧 worker 无法提交。过期 attempting 直接进入 delivery_unknown，禁止盲目重发。新增双实例长于 lease、crash recovery、nextRetryAt/耗尽、unknown no-resend、revoke、Server worker stop/rollback 生命周期测试。未连接真实数据、服务或渠道。

- 2026-07-25：A7 退回 A2 P1-1/P1-2 后完成修复：Ingress 持久成功不再 claim/提前 `responded`；持久 consumer 将 `inboxId` 贯穿 SessionQueue/ActorWorker，等待实际 persisted reply 或 explicit silence 后 settle，worker failure 持久 `failed`，queue overflow/crash 由 lease recovery 继续负责。增加 lease/3 heartbeat、AbortSignal、模型/业务提交前 `assertLive`、完成时 wall-clock settle，以及 conversation business commit 的 `inboxId` sparse unique 自然幂等。明确不宣称 provider 分布式 exactly-once，而是 live fencing + 本地业务提交幂等；外部副作用必须携带 `inboxId` 并在执行前验证 fence。新增 enqueue-before-commit、claim loss abort、21/100 volatile overflow、长于 lease heartbeat/current-time settle、stale fence、重建/双实例 repository 回归。待 A7 复验后更新发布裁决。

- 2026-07-25：A2 P1 修复验证：focused 7 files / 51 tests、EMA full 96 suites / 774 tests、EMA build、`git diff --check` 均通过。未连接或写入正式数据/服务。
- 2026-07-25：A3 P1 修复最终验证：Outbox focused（worker/service/repository/gateway/controller/server）6 suites / 38 tests 通过；共享 Inbox 集成 focused 亦通过；EMA full 96 suites / 774 tests、EMA build、`git diff --check` 均通过。全量运行中一次共享测试文件并发采集出现瞬时作用域错误，当前文件独立 16/16 与随后全量 774/774 均通过。未连接或写入 `.ema_dev/runtime`，未启动/停止真实服务或渠道。

- 2026-07-25：A7 第二轮独立复验完成，仍 **拒绝发布**（P0 0 / P1 4 / P2 2）。原 heartbeat/worker/revoke 与 legacy 查询口径修复有实质证据，但发现：同一 inboxId 的 user/actor 唯一索引吞 actor outcome；真实 21/100 queue 溢出仍可永久续租 processing；expired Outbox attempting 可被普通 claim 重发；`Server.start()` 自身非失败原子且新增测试绕过真实 start。EMA 774、WebUI 109、build/lint/OpenSpec/diff-check 与正式只读核验通过，不能覆盖这些 P1。详见 `STAGE_A_A7_QA_REPORT.md`。
- 2026-07-25：A7 二轮退回 A3 P1-3 已修复。Outbox 普通原子 claim 仅允许 due `pending/failed_retryable`，与 expired `attempting` 状态集合严格互斥；expired attempt 仅由带 `status + leaseUntil` 条件的逐条原子 recovery 终结为 `delivery_unknown`。常驻 worker 在启动和每轮 poll 均先执行共享 batch budget 内的有界 recovery，运行期间到期记录亦不会被第二实例抢先重发。新增 repository 及 worker 两实例 startup/runtime recover-vs-claim 多轮竞争测试，断言 bridge sends=0、旧 token settle=false、最终全部 `delivery_unknown`。未连接正式数据或渠道。

- 2026-07-25：A7 二轮退回的 runtime P1-1/P1-2/P1-4 已修复：conversation commit key 分为 `(inboxId,input|outcome)`，真实 user 与 actor reply/silence 共存且 outcome 唯一，重复 payload conflict fail closed；partial compound index 兼容 legacy 缺字段记录。真实 SessionQueue 现在返回 evicted input，Actor 立即终止对应 waiter/heartbeat 并使 Inbox 持久 failed/retry，不再无限 processing；21/100 测试使用真实 Actor/SessionManager/SessionQueue。`Server.start()` 增加单一 in-flight promise、分阶段逆序 rollback、失败后可重试，`stop()` 等待 start 且并发幂等；测试直接调用真实 start 路径注入 restore/boot/scheduler 失败和并发 start/stop。待 A7 独立复验。
- 2026-07-25：A3 P1-3 二轮修复验证：A3 focused 6 suites / 41 tests，Outbox race focused 2 files / 11 tests，EMA full 96 suites / 781 tests，EMA build 与 `git diff --check` 全部通过。全量期间共享 A2/P1-4 文件仍在并发更新，先后出现两次采集期瞬时失败；对应 Inbox/Server 独立 23/23 通过，文件稳定后完整全量重跑 781/781 通过。未连接或写入 `.ema_dev/runtime`，未访问真实渠道。

- 2026-07-25：A7 二轮 runtime P1-1/P1-2/P1-4 最终自检：补充 MemoryManager 对 user/reply/silence commit-role 映射、Mongo outcome payload conflict fail-closed 及 10 路并发相同提交唯一化测试；补充真实 `Server.start()` Outbox recovery 失败逆序回滚测试。runtime focused 9 suites / 87 tests、EMA full 96 suites / 784 tests、EMA build 与 `git diff --check` 通过。未启动/停止真实服务或渠道，未执行正式数据写入；发布裁决仍等待 A7 独立复验。
- 2026-07-25：A7 第三轮最终独立复验完成，裁决仍为 **拒绝发布**（P0 0 / P1 2 / P2 2）。第二轮 queue overflow 与 Outbox recover-vs-claim 已关闭；fresh DB commit-role 与 Server 主 runtime phase rollback 通过。但真实升级路径没有检测/移除旧 `{inboxId:1}` unique index，隔离旧+新索引复现实测 outcome 仍 code 11000；且 `Server.start()` phase failure rollback 不等待/取消已启动的 vector-index background task，失败返回后仍可能继续存储/Embedding 工作并与 retry 重入。EMA 96/784、WebUI 24/109、EMA/WebUI build、WebUI lint、OpenSpec、diff-check 全通过；正式域只读关键计数与 A0 一致，未写 runtime/调用 provider/渠道。详见 `STAGE_A_A7_QA_REPORT.md`。

- 2026-07-25：A7 三轮退回的 runtime/storage P1 修复完成（待独立复验）。conversation message 启动索引初始化仅识别精确旧 `inbox_business_commit_unique`（key/名称/unique/sparse/partial 全审计），先审计 compound key 冲突、先建立/验证新 partial compound index，再按精确名称移除旧索引；并发/重复初始化幂等，legacy 缺 role 行不改写，异常定义或冲突行以 `INBOX_INDEX_MIGRATION_NEEDS_ATTENTION` fail closed，不删改业务数据。Vector ensure 改为 awaited owned start phase；当前 API 无外部 AbortSignal，故 actor/channel/scheduler writers 仅在 ensure settle 后创建，后续 phase 失败返回和立即重试不会与旧 ensure 重叠，stop 继续等待完整 start attempt。补充隔离 Mongo 旧+新共存、并发/重复迁移、冲突数据不变，以及 deferred vector settle/失败/立即重试单实例测试。focused 9 suites / 90 tests、EMA full 96 suites / 787 tests 通过；EMA build 与 diff-check 见本轮最终验证。未连接正式数据。
- 2026-07-25：A7 第四轮最终独立复验完成，**批准 Stage A 发布**（P0 0 / P1 0 / P2 2）。隔离真实 Mongo 覆盖精确旧索引、old-only/old+new、先新后旧、并发及重复初始化、异常定义与冲突数据 fail closed，确认不改业务行且迁移后 input/outcome 共存；deferred vector ensure 覆盖长驻、后续 phase failure、start 返回前 settle、立即 retry 最大并发 1，以及 QA 独立 start-stop 并发下 storage 不提前关闭/重复 stop 幂等。focused 68、QA 独立 3、EMA full 96/787、WebUI 24/109、EMA/WebUI build、WebUI lint、OpenSpec、diff-check 全通过。正式服务只读计数与 A0 一致；未写 `.ema_dev/runtime`、未 probe/provider/channel、未重启服务。P2 为正式进程未执行新 DDL及 ensure 无显式 AbortSignal（依赖既有 timeout/guard drain），均非发布阻断。详见 `STAGE_A_A7_QA_REPORT.md`。
