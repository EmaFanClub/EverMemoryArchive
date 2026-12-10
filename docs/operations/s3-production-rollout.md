# S3 production rollout：Ops 基线、恢复演练与门禁

- **执行窗口：** 2026-07-26 21:05–21:35 CST
- **执行人/进程所有权：** `ema_ops`；仅启动并正常停止本轮隔离恢复 Mongo PID `4101642`、旧 migration drill replica-set Mongo PID `4103022` 与 v2 migration drill replica-set Mongo PID `4110068`
- **现有服务边界：** 未停止、重启、kill 或修改现有 Web/API PID `2246686` 与 production Mongo PID `773626`；未启动第二个指向 production dbpath 的 writer
- **最终裁决：** **production pre-deploy GO（有条件）**。migration collision v2 已在全新、空且与 runtime 不相交的真实快照恢复 root 通过 cardinality、重放、checkpoint crash recovery、无关数据/index 与 actor 2/3 零影响门禁；actor 3 在严格 actor 1 正向 allowlist 下不单独阻断。此裁决仅允许进入 production dry-run/审批阶段，不是本轮执行 production migration、authority switch、重启或 rollout 的授权

## 1. 当期只读 production 基线

### 1.1 服务、initialization 与持久路径

| 项目              | 观察结果                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initialization    | `GET 127.0.0.1:3000/api/v1beta1/initialization` HTTP 200；`needsInitialization=false`、`setupState.status=complete`、`detectedConfig=true`、`configPath=database:global_config`             |
| Web/API           | 原 PID `2246686` 继续监听 `127.0.0.1:3000`                                                                                                                                                  |
| Mongo             | 原 PID `773626` 继续监听 `127.0.0.1:43237`；启动参数为 `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth` |
| WiredTiger holder | `.ema_dev/runtime/mongodb/WiredTiger.wt` 仅由 PID `773626` 持有                                                                                                                             |
| Ready 链          | 当前启动日志仍有 `Database service initialized` → `Global config loaded from database` → `Actors restored` → `Server ready` → `Long term memory vector index ready`                         |
| LanceDB           | 表 `gemini_embedding_2_3072`，行数 16                                                                                                                                                       |

### 1.2 Actor identity 与配置 presence

| actor | 名称         | enabled / deleted | active revision         |
| ----: | ------------ | ----------------- | ----------------------- |
|     1 | `atori`      | true / 否         | `char-dfaaf90d87f8af0a` |
|     2 | 无 role 记录 | false / 是        | `char-02553795c2b330d7` |
|     3 | 无 role 记录 | false / 是        | `char-9a082ebcac7ed5f1` |

物理 actor 3、active actor 1。global config、access-token 字段、default LLM、default Embedding 均存在（仅记录 presence）；actor 1 personality/Web Search/channel/QQ/WeChat 结构存在并继承全局 LLM/Embedding；actor 2 仅 Web Search 结构存在；actor 3 无 personality、actor-specific LLM/Embedding/Web Search/channel。external identity bindings 2、model admission 1、users 1、user-own-actors 1。未记录任何 secret、人格、消息或记忆正文。

### 1.3 受保护状态

- conversations/messages：2/443；STM/LTM：67/16。
- LifeActivity/Agenda：2695/2722；状态 cancelled 2679、completed 3、planned 13、running 0。
- production 当前无名称含 `goal` 的集合，Goal count 0；这表示 S3 Goal authority 尚未部署，而非 Goal 数据已迁移。
- world places/connections/discoveries：1/0/1；actor life states 1。
- actor 1 world presence：worldId、timezone、home、current location、mood 均存在；current activity 不存在。

## 2. 可恢复快照与 manifest

使用 `umask 077` 创建了全新的非覆盖目录：

- manifest：`.ema_dev/runtime/mongo-snapshots/s3-production-2026-07-26T13-11-11-257Z/manifest.json`
- Mongo logical EJSON：同目录 `mongo.ejson`
- Mongo index definitions：同目录 `indexes.ejson`
- LanceDB/workspace 文件副本与逐文件 SHA-256 manifest：同目录 `lancedb/`、`workspace/`

快照覆盖 31 个 Mongo collection，记录逐集合 count/document hash/index count/index hash；Mongo logical dump、index metadata、LanceDB 与 workspace 均记录文件/树 hash。目录与全部内容已收紧为 owner-only（目录 `0700`、文件 `0600`），未覆盖旧快照，未输出正文或 secret。

**一致性限定：** production 为持续运行的 standalone Mongo，且本轮明确不得停服；因此 Mongo 是顺序逻辑只读、Lance/workspace 是 live copy，不是跨 Mongo/Lance/workspace 的静止原子时间点。恢复演练证明该快照自身完整可恢复，但不能把它扩大声称为跨存储静止一致快照。

## 3. 全栈 restore/index drill

隔离 root：`/home/letter/.penguin/data/default_project/agents/ema_ops/scratchpad/session-2026-07-26-21-05-50-9366005c/s3-production-restore-2026-07-26T13-11-11-257Z`。该 root 创建前为空，realpath 与 `.ema_dev/runtime` 不相交；未提交、未复制回 production。

### 3.1 启动参数与 PID ownership

第一次恢复实例：

```text
/home/letter/.cache/mongodb-binaries/mongod-x64-ubuntu-8.2.1
  --port <ephemeral-port>
  --dbpath <isolated-root>/mongodb
  --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth
```

PID `4101642` 由本轮启动，恢复核验后收到 SIGTERM 并正常退出。为验证 transaction-based migration，随后仅在同一隔离 dbpath 启动 PID `4103022`，增加 `--replSet s3drill`、端口 `45123`；该 PID 也由本轮启动并已用 SIGINT 正常停止。结束后系统仅剩原 production mongod PID `773626`。

### 3.2 恢复结果

- 31/31 collections：count、document SHA-256、index count、index SHA-256 全部零 mismatch。
- restore/upsert/index 创建重复执行两次：两次 observed hash 均为 `71808b28e713295680905344b5e3a134d5a4267d3847cc30b7af786a7a797b14`，零新增、幂等。
- actors 1/2/3 的 ID、enabled/deleted、revision 均恢复；global/actor config presence、LifeActivity、Agenda、conversation/memory 与 world-state presence 恢复。
- LanceDB 与 workspace 恢复树 hash 均与 snapshot manifest 相同；LanceDB 表可打开且行数 16。
- 恢复证据（私密 scratch，不是交付 artifact）：`.../s3-production-restore-2026-07-26T13-11-11-257Z/restore-evidence.json`。

## 4. Migration collision v2 隔离恢复复验

使用全新空 root `/home/letter/.penguin/data/default_project/agents/ema_ops/scratchpad/session-2026-07-26-21-05-50-9366005c/s3-migration-v2-drill-2026-07-26T13-30Z`，从本次 production 快照恢复 31 collections / 17773 documents。该 root 与 `.ema_dev/runtime` 不相交；单节点 replica set `s3v2drill` 仅监听 `127.0.0.1:45231`，Mongo PID `4110068` 由本轮启动，复验后以 SIGINT 正常停止。

`migrationId=s3-production-authority-v2` 的实测结果：

1. batch size 1000 的 dry-run 连续执行两次，JSON 输出逐字相同：`sourceMatched=1000`、`plannedUpserts=1000`、`targetExisting=0`、`invalidScopeRecords=0`。
2. 首次 apply 前注入 `faultBeforeCheckpoint=true`，收到预期 `S3_INJECTED_MIGRATION_CRASH`；transaction rollback 后 target count 0、checkpoint count 0，31 个原有 collection 的 count/document hash/index hash 与 unrelated aggregate hash 均与注入前完全相同。随后正常 apply 可恢复推进。
3. 三批 apply 的 `sourceMatched` 精确为 **1000 / 1000 / 695**，每批 `invalidScopeRecords=0`；checkpoint 最终 `batchesApplied=3`。
4. `scripts/s3-mongo-verify.ts --expected=2695` 通过：**source=2695、target=2695、distinct migration sourceNaturalKey=2695、passed=true**。unrelated hash 前后均为 `e7db0e2e3d03c9915554ca75355d158c8c273835172279de79307f869c47096d`。
5. apply replay 连续两次均 `sourceMatched=0`、`plannedUpserts=0`、`targetExisting=2695`；target document hash 重放前后均为 `7764e6e84bd6560aa8d91123e74af717265fb3ac1fc529ab79e3d0a392e3902a`，复验仍为 2695/2695/2695。
6. 31 个迁移前既有 collection 的 count、document SHA-256、normalized index SHA-256 前后逐项完全相同。actor 2 与 actor 3 在 legacy source 均为 0，且全部 9 个 versioned S3 collection 的 `{actorId: 2}` / `{actorId: 3}` count 前后均为 0，即 effect=0。
7. 聚焦实现测试 `src/s3-life-goal/tests/s3-mongo-production.spec.ts`：1 file、6 tests 全部通过，包含 2695 条迁移、checkpoint crash rollback/recovery 与 replay effect zero。

旧 v1 演练发现的 2695→1 collision blocker 已由 v2 的 physical source `_id` natural key 与 `same-source-id-replay-only` policy 关闭。production 本身未执行 dry-run/apply，未创建 S3 authority collection，也未发生 authority write/switch。

## 5. Actor 3 forensic、入口判断与冻结

### 5.1 时间校正与可审计时间线

Mongo 时间戳与 server JSONL 均为 epoch/UTC。actor 3 并非 2026-07-25 14:03 CST 创建，而是：

| 事件                         | UTC                        | CST (UTC+8)               | 证据                                              |
| ---------------------------- | -------------------------- | ------------------------- | ------------------------------------------------- |
| actor/role/revision 创建开始 | `2026-07-25T14:03:00.296Z` | `2026-07-25 22:03:00.296` | actor `createdAt`；revision 4 `createdAt=...301Z` |
| runtime created / boot       | `14:03:12.903–.916Z`       | `22:03:12.903–.916`       | server JSONL，actorId 3，boot status sleep        |
| soft delete                  | `14:04:35.721Z`            | `22:04:35.721`            | actor `deletedAt=updatedAt`                       |
| runtime disposed             | `14:04:35.723Z`            | `22:04:35.723`            | server JSONL，actorId 3                           |

存活约 95.425 秒。CST 14:03（UTC 06:03）附近的 server 日志只有 actor 1 的既有 background activity，没有 actor 3 lifecycle；此前将 UTC `14:03Z` 直接写作本地时间属于报告时间标签错误，本节予以纠正。

### 5.2 入口与残留形态

当前实现的产品创建入口是认证后的 `POST /api/v1beta1/actors`（dashboard 的 `createActor()` 也调用该路由），随后进入 `createActorService()` → `ActorController.create()`。该路径依次创建 role、disabled actor（`origin=blank`）、compiler character revision、owner relation、Web conversation、sleep schedule/runtime。删除入口是 `DELETE /api/v1beta1/actors/3` → `deleteActorService()` → `ActorController.delete()`；它先写 deleted/disabled tombstone，再 dispose runtime，并异步清理 owner relation、conversation/messages、memory、world/personality、role、scheduler job 和 actor log，但按设计保留 actor tombstone与 compiler revision。

actor 3 的实际形态与这组 create→delete 语义逐项吻合：

- `origin=blank`、先 disabled、active revision 为 compiler revision；revision 4 仍存在，`source=compiler`、schema v2、published；
- 创建后 12.607 秒出现 runtime create/boot；delete timestamp 后 2 ms 出现 runtime disposed；
- role 3、owner relation、conversation、external binding、personality、actor-specific config 均不存在；没有 actor 3 的 message/memory/token/channel 关联；
- actor tombstone 与 revision 被保留，符合删除 cleanup 的刻意保留边界，而不像 snapshot restore、migration 或 S0 deterministic fixture 的数据形态；
- S0 verifier 只操作 in-memory deterministic actor numbers，不调用 actor HTTP API；`.ema_sandbox/runs` 的 S0/S1 证据 root 与 production runtime 物理隔离。Git 在该窗口没有提交/reflog 能解释 production actor 写入；production Web/Mongo PID 也没有重启。

因此可以审计地判断：**actor 3 是通过正式应用的 blank actor create/delete lifecycle 产生的短命测试/试建残留，而不是 migration、restore、boot 自动生成或 S3 authority 数据。** 可将入口收敛到 Web/API 的 actor create/delete application path；其 95 秒生命周期、无业务关联和完整 delete-cleanup 形态使“manual/smoke test 后立即删除”成为高置信解释。

但现有 Next/server 没有保存 HTTP access/audit log，server JSONL 也没有记录 create/delete request ID、principal 或 client；当时 agent traces 在精确窗口只见 S1 runner 源码编辑/测试轮询，未见 POST/DELETE actor 命令。故**不能审计到具体操作者、浏览器、请求 ID，也不能把 high-confidence manual/smoke 归因提升为确定事实**。

### 5.3 风险处置与 actor 1 单 actor rollout 边界

actor 3 继续冻结为 deleted/disabled tombstone：禁止启用、删除、补建 role/ownership/conversation、迁移为 active、用于 canary，亦不得创建替代 actor。快照、基线与 rollback 必须逐字段保留其 ID、deleted/enabled、created/deleted time、origin 与 revision linkage；S3 migration/canary allowlist 必须精确固定为：

```text
actorId = 1
AND enabled = true
AND deletedAt absent
AND owner relation exists
AND active revision = char-dfaaf90d87f8af0a
```

actor 3 本身**不阻断严格 actor 1 单 actor rollout**，但前提是上线实现可机器证明上述正向 allowlist，而不是使用“所有 actors”或“ID != 3”的负向排除：actor 1 是唯一 active、唯一有 owner relation、唯一有 role/personality/真实 conversation-memory/world/config presence 的 actor；actor 3 没有 Goal、LifeActivity、Agenda、conversation、memory、binding 或 canary eligibility，且 deletion cleanup 已将其从产品 actor listing/owner scope 隔离。rollout 前后只读断言必须同时证明 actor 1 identity/state 不变、actor 2/3 tombstone 不变、actor 3 effect/count 为 0。

若 migration、scheduler、canary selection 或 authority repository 无法在 storage query/command boundary 实施并测试该正向 allowlist，则 actor 3 仍恢复为 rollout blocker；不得仅依赖 UI 隐藏、运行时 `enabled` 检查或事后过滤。

## 6. Rollout、rollback 与停止条件

### Rollout（当前禁止执行）

仅当 actor 3 与 migration 两个 blocker 均关闭后，重新取得新基线和新快照/恢复证据；先默认 flags off，执行 production dry-run 并核对 source/target cardinality 与 hash，再经 owner/QA 批准分阶段打开 migration、authority、kill-switch release。不得通过重启或 Mongo 停机代替 feature kill switch；不得切换 `.ema_dev/runtime`。

### Rollback

先关闭 authority/admission/kill-switch release 并 fence 在途执行，保存 natural key、receipt、epoch 与 hash；优先 additive forward repair。仅可把本快照恢复到**全新空 dbpath/root**做调查或 owner-controlled 切换，禁止覆盖当前 production dbpath，禁止 drop/deleteMany/重建 actor、conversation、memory、Goal、LifeActivity 或 world state。

### 立即停止条件

- actor ID/name/revision/config presence 改变，尤其 actor 3 tombstone 改变；
- initialization 非 complete/false，ready 链缺失，或 WiredTiger holder/dbpath 改变；
- 出现第二个 production dbpath writer或隔离路径与 runtime 相交；
- migration source/target cardinality、natural key、document/index hash 不一致，重放 effect > 0，或无关记录变化；
- Goal/LifeActivity/world state/count 下降或出现无法解释漂移；
- provider/channel/outbound 非预期尝试，fencing/kill switch 失效，或任何 P0/P1。

触发后仅停止本 rollout 自己启动的进程，关闭 authority admission，保留证据并报告；不得干预现有 production 服务。

## 7. 最终裁决

**production pre-deploy GO（有条件）。** Snapshot/restore/index/Lance/workspace drill 与 migration collision v2 复验均通过：dry-run 两次稳定，checkpoint 前 crash 完整 rollback 后可恢复，apply 为 1000/1000/695，source/target/distinct natural key 为 2695/2695/2695，连续 replay 零新增，无关 collection document/index hash 不变，actor 2/3 effect=0。Actor 3 在 storage boundary 强制 actor 1 正向 allowlist并持续断言 actor 2/3 effect=0 时不单独阻断。

此 GO 只表示可进入 production dry-run和变更审批，**不等于 production migration/apply、authority switch、服务重启或 rollout 授权**。本轮未写 production、未迁移、未重启现有服务；隔离 Mongo 已正常停止。实际发布仍须重新确认当期基线/快照与 allowlist，production dry-run通过，并取得 owner/QA 明确批准。

## 8. 2026-07-26 23:00 CST：standalone → single-node replica set 只读接管评估

### 8.1 裁决：**NO-GO（不得重启、不得 apply、不得 authority write）**

MongoDB 8.2.1/WiredTiger 本身支持在**同一固定 dbpath** 上由 standalone 转为 single-node replica set，不需要删除、重建、导入或切换 `.ema_dev/runtime/mongodb`。但当前 production Mongo 生命周期已经脱离可正常控制的原启动进程，且现有快照不是停写冷一致快照。虽然用户已请求重启，本轮范围仍明确禁止实际停止/写 production；在下列 blocker 关闭前，不能把技术可转换性解释成可执行授权：

1. **生命周期 owner/supervisor blocker：** PID `773626` 属于用户 `letter`，PPID 已为 user systemd PID `1792`，位于 GNOME Terminal 的 transient VTE scope；没有 Mongo systemd unit、容器、pm2、cron 或仓库 supervisor。当前 API/Next 进程不是它的父进程，也不拥有其 `MongoMemoryServer` handle。停止当前 Web/API 不会可靠停止该 mongod；终止整个 VTE scope 又会连带 Penguin 与无关进程，绝对禁止。
2. **可恢复证据 blocker：** 21:11 CST 快照已通过隔离恢复，但它是 live standalone 上的顺序逻辑读取，加上 live Lance/workspace copy，不是 Mongo 多集合或跨 Mongo/Lance/workspace 的静止一致点；它不能作为原地拓扑变更前的最终冷回退证据。
3. **执行批准 blocker：** 必须由 production owner 明确指定可向 PID `773626` 发送正常 shutdown 的操作者/维护窗口，并批准新的、受监督的固定启动链、replica-set name `ema-single` 与成员地址 `127.0.0.1:43237`。还须批准停写窗口内创建冷快照及隔离恢复演练。QA 对 S3 repository/migration 的批准不等于 Mongo 生命周期接管批准。
4. **连接拓扑 blocker：** 当前 dev `MemoryMongo` 重连 URI 不带 `replicaSet`，可连接单节点 primary，但上线前必须实测所有 DBService、Agenda、migration 与 authority 客户端使用 `mongodb://127.0.0.1:43237/ema?replicaSet=ema-single`（或被批准的等价 URI），并 fail closed 断言 `hello.setName=ema-single`、`isWritablePrimary=true`；禁止在 REMOVED/STARTUP 状态执行写入。

### 8.2 实际 owner、supervisor 与原启动链

只读观察：

- mongod：PID `773626`，UID/GID `letter:letter`，Mongo `8.2.1`，只监听 `127.0.0.1:43237`，唯一持有 `.ema_dev/runtime/mongodb/{mongod.lock,WiredTiger.lock,WiredTiger.wt}`。
- 精确 argv：`mongod-x64-ubuntu-8.2.1 --port 43237 --dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth`；`hello` 无 `setName`，确认 standalone。
- 原应用链：PID `773406` `corepack pnpm webui -- --dev --host 127.0.0.1 --port 3000` → `tsx scripts/webui.ts` → `pnpm --filter ema-webui dev` → Next PID `773462`/当前 server PID `2246686`。
- `scripts/webui.ts --dev` 设置固定 `EMA_SERVER_DATA_ROOT=.ema_dev/runtime`、`EMA_SERVER_MONGO_KIND=memory`、`EMA_SERVER_PERSIST_DEV_DB=true`。`MemoryMongo.connect()` 首次通过 `MongoMemoryServer.create()` 启动持久 mongod；之后 Next 热重启只根据 `mongod.lock`/`/proc/<pid>/cmdline` 接回既有进程，并置 `ownsMongoServer=false`。
- 时间证据吻合：应用链 2026-07-23 22:59:43–44 CST 启动，mongod 22:59:54 启动；mongod 原父进程已退出，现被 user systemd 收养。它只是 VTE scope 成员，不是由该 scope 作为独立 Mongo service 管理。

因此，**当前不存在可调用的正常 service stop/restart 方法**。在 owner 授权维护窗口内，唯一可接受的旧进程停止方式是：先正常停止应用写入方并验证连接排空，再由获批操作者通过 admin `shutdown` 命令（优先）请求 mongod clean shutdown，等待 PID 退出、43237 释放、锁释放及日志出现 successful shutdown；不得 `kill -9`、不得停止/kill VTE scope。若 admin shutdown 不成功，立即中止并升级，不得强制接管。

### 8.3 获批后的固定、可监督启动链（计划，未执行）

不能再次依赖 `MongoMemoryServer` 的匿名子进程。应先交付并评审一个 user-systemd Mongo unit（或 owner 指定的等价 supervisor），其 `ExecStart` 固定为同一 binary、port、bind、storage engine 与原 dbpath，仅增加 `--replSet ema-single`；`Restart=on-failure`，日志进入可审计 journal，且 unit 只管理 mongod，不包含 Web/API/Penguin。首次启动后：

1. 用 direct connection 只连接 `127.0.0.1:43237`；若 `local.system.replset` 不存在，执行一次 `rs.initiate({_id: "ema-single", members: [{_id: 0, host: "127.0.0.1:43237"}]})`；若存在不同 name/host，停止，不得覆盖/reconfig 猜测修复。
2. 等待 `hello.setName=ema-single`、`isWritablePrimary=true`、member state PRIMARY；再用带 `replicaSet=ema-single` 的 URI 做 transaction canary。PRIMARY 前保持应用停止。
3. 先以 S3 flags 全 off 启动应用并完成第 8.5 节不变性核验；随后才允许 production dry-run。apply/authority 仍需独立 owner/QA 批准。

single-node replica set 不提供节点冗余或自动故障转移；它只提供 oplog/majority/transaction 语义。磁盘或单进程故障仍会停服，不能把它宣称为 HA。

### 8.4 必须先完成的冷一致快照与恢复演练

在批准的停写窗口内，顺序必须是：

1. 重新采集 initialization、actor 1/2/3 identity/tombstone/revision、global/actor config presence、conversation/message/STM/LTM、LifeActivity/Agenda、Goal/S3、world state、Lance table/hash、workspace tree hash及全部 Mongo collection count/document/index hash。
2. 正常停止 Web/API/worker/scheduler/channel 写入方；证明 3000 不再提供写服务且 mongod `currentOp` 无应用写事务。
3. 通过 admin shutdown 正常停止 PID `773626`；证明 PID/43237/WiredTiger locks 全部释放、日志 clean shutdown。
4. 以 `umask 077` 在 `.ema_dev/runtime/mongo-snapshots/<new-id>/` 创建**非覆盖**冷物理副本：完整 Mongo dbpath、LanceDB、workspace；记录源/目标 realpath、文件 size/mode 与 SHA-256 tree manifest。不得复制活跃锁文件作为恢复时有效锁；原件不得更改。
5. 将冷副本恢复到全新、空且与 runtime 不相交的隔离 root；先以 standalone 启动并逐集合验证 count/document/index hash、actor/config/conversation/memory/world、Lance/workspace tree hash。
6. 在同一隔离恢复 root 上 clean shutdown，增加 `--replSet ema-single-drill`，initiate 为隔离端口，等待 PRIMARY，执行 transaction commit/abort、S3 dry-run/apply/replay fixture；再 clean shutdown并验证全部受保护 hash/identity。
7. 演练 cold snapshot → **全新空 dbpath**恢复，证明 RTO、启动日志及 API ready 链。不得为了演练覆盖 production dbpath。

磁盘当前可用约 309 GiB，Mongo dbpath 约 255 MiB，容量不是当前 blocker；仍需在窗口开始前重查空间与 inode。

### 8.5 转换后发布门禁

至少核验并与窗口前基线逐项相等：

- `GET /api/v1beta1/initialization` HTTP 200、`needsInitialization=false`、setup complete；
- actor 数量、ID、名称、enabled/deleted、active revision，尤其 actor 1 `atori` 与 actor 2/3 tombstone；
- global config及 LLM/Embedding/Web Search/QQ/WeChat/channel binding presence；
- conversations/messages、STM/LTM、Lance table/row/hash、workspace；
- LifeActivity/Agenda、S3 collections/checkpoint/receipt、actor 2/3 effect=0；
- world place/connection/discovery/life state与 actor 1 location/mood/activity presence；
- 日志 ready 链：Database initialized → global config restored → actors restored → server ready → Lance ready；
- `getCmdLineOpts.storage.dbPath` 仍是固定 `.ema_dev/runtime/mongodb`，仅一个 holder/writer；`hello` 为 `ema-single` PRIMARY；事务 canary commit/abort均正确。

任一不一致、SECONDARY/REMOVED、连接 URI 未声明预期 replica set、第二 writer、锁未释放、冷快照 hash mismatch，均立即 NO-GO；保持应用写入关闭并保留证据。

### 8.6 rollback 到 standalone 的兼容性

本轮在**全新隔离逻辑恢复 root**（非 production）实测了 Mongo 8.2.1：31 个 EMA collection 恢复后以 `--replSet emaSingleNode` initiate 成 single-node PRIMARY，事务提交成功；clean shutdown 后在同一隔离 dbpath 去掉 `--replSet` 可作为 standalone 启动，31 个 collection count 零 mismatch，事务写入记录仍可读，standalone 新写成功。`local.system.replset` 配置仍保留，standalone 会忽略它。证据位于私有 scratch `.../single-node-conversion-drill-v2/report.json`；所有隔离 mongod 已正常停止，系统仍只剩 production PID `773626`。

这证明**存储格式具有方向兼容性**，但 rollback 不是数据回滚：

- replica-set 期间已提交的 S3 migration/authority 事务及 `local.oplog.rs`/replica config 会保留；去掉 `--replSet` 不会撤销业务写入。
- standalone 上所有需要 transaction 的路径会再次失败，因此 rollback 前必须先关闭 authority/migration/admission、fence 在途事务，并部署兼容旧拓扑且不会触发事务写的应用版本。
- 只有在转换后、S3 apply/authority write **尚未发生**时，拓扑 rollback 才接近低风险。发生业务写后优先 flags-off + forward repair；不能 drop/delete collections，也不能用旧快照覆盖当前 production。
- rollback 操作同样要求 clean app stop、clean mongod shutdown、原 binary/port/dbpath启动但去掉 `--replSet`，随后执行完整第 8.5 节核验。若随后再回 replica set，必须沿用保留的 set name/member host；不一致时不得强行 re-initiate。

### 8.7 当期只读复核

2026-07-26 23:01 CST：initialization HTTP 200、`needsInitialization=false`、setup complete；Mongo仍为 PID `773626` standalone且唯一持有固定 WiredTiger dbpath；未停止、重启或写 production，未启动第二个 production-dbpath writer。隔离演练结束后 `pgrep mongod` 也只观察到 PID `773626`。

## 9. 2026-07-27 09:24–09:42 CST：production rollout 最终独立只读 Ops post-verification

### 9.1 裁决：**NO-GO，立即执行 owner-controlled flags-off rollback/fencing**

本轮未写 Mongo、未修改 systemd unit、未停止或重启任何服务，也未启动 mongod。拓扑、数据与 migration cardinality 门禁通过，但发现两个 production 异常，不能签发最终 GO：

1. **provider/outbound 已实际发生，违反“model/tool execution off”预期。** 启动日志中 `modelToolExecutionEnabled=false`，但随后 Long-term-memory embedding 初始化向 provider 发起请求并以 `fetch failed` 结束；actor 1 boot wake 又实际发起 LLM 请求，日志出现至少 4 条 provider `403 no active subscription`、11 条 `LLM request retry`，最终由 lifetime budget guard 拦截。`Server ready` 虽出现，但 Lance/embedding ready 链未通过，实际为 `Long term memory vector index failed`。
2. **认证后的 localhost S3 GET 未通过。** 注入的 `EMA_ACCESS_TOKEN` 可通过 `POST /api/v1beta1/auth/session`（HTTP 200并签发 cookie），相同 session 可打开 `/s3-journey` 页面（HTTP 200，标题 `S3 Production Canary · EMA`），但 `GET /api/v1beta1/actors/1/s3-journey` 仍为 HTTP 401 `S3_OWNER_AUTH_REQUIRED`；匿名同一路由为 HTTP 401。故 anonymous 401 门禁通过，但 authenticated API GET 门禁失败。Bearer header 不是当前 WebUI 认证协议，不能用其 401 代替 cookie-session 结果。

此外日志持续出现 memory-rollup 对 `short_term_memories(actorId=1,kind=day,date=2026-07-26)` 的 duplicate-key 错误；该问题未导致当前 STM/LTM count 下降，但属于 rollout 后运行异常，应由领域工程师处理，Ops 不做数据修复。

### 9.2 通过项与 prebaseline 对比

- **systemd ownership / 唯一 writer：** user units `ema-mongodb.service`、`ema-webui.service` 均 enabled + active/running，分别由 user-systemd PID `1799` 直接托管 MainPID `8002` / `8135`；Mongo unit只管理 mongod。`127.0.0.1:43237` 仅 PID `8002` 监听；全机只观察到这一条 mongod argv。`WiredTiger.wt`、`WiredTiger.lock`、`mongod.lock` 均只有 PID `8002` 持有。
- **固定路径 / RS：** `getCmdLineOpts.storage.dbPath` 与 argv 均为 `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb`；`hello.setName=ema-single`、`isWritablePrimary=true`、member/me=`127.0.0.1:43237`，日志确认 clean startup 与 SECONDARY→PRIMARY。
- **initialization / ready：** localhost initialization HTTP 200，`needsInitialization=false`、`setupState.status=complete`、`detectedConfig=true`、`configPath=database:global_config`；日志有 Database initialized、global config loaded、Actors restored、Server ready。Lance embedding ready **未通过**，见 9.1。
- **actor identity：** physical actors 仍为 3，actor 1 `atori` enabled、revision `char-dfaaf90d87f8af0a`；actor 2/3 仍 disabled/deleted tombstone，revision 分别为 `char-02553795c2b330d7` / `char-9a082ebcac7ed5f1`。仅 actor 1 有 role/personality，未生成替代 actor。
- **配置 presence：** global access token、default LLM、default Embedding均存在；actor 1 personality、Web Search、channel config及 external bindings 2 均存在。global `s3Production` 为 authority/kill-switch/API/mutation enabled，model-tool execution 与 migration apply disabled，allowlist仍精确指向 actor/user 1与上述 revision。
- **conversation / memory / world：** conversations/messages 2/443、STM/LTM 67/16，与 prebaseline相等；world places/connections/discoveries 1/0/1、actor life state 1，与 prebaseline相等；actor 1 worldId/timezone/home/current location/mood presence仍在。
- **允许的自然增长：** legacy LifeActivity 从 2695 增至 2698，Agenda 从 2722 增至 2731，均未下降；当前 LifeActivity cancelled/completed/planned/running = 2679/3/16/0。增长符合持续运行边界，但不抵消 9.1 的 outbound 异常。
- **S3 / epoch / migration：** 当前 42 collections，其中 11 个 S3 versioned collections均存在；`s3_life_activities_v1=2695`，actor 1/2/3 = 2695/0/0；checkpoint 1 条，`migrationId=s3-production-authority-v2`、`batchesApplied=3`、rejected out-of-scope 0；authority epoch 1 条，actor 1、world `ema-default`、`authorityEpoch=1`、revision 0。Goal/proposal/receipt/committed-event/shared-episode均 0。production rollout 已记录的 apply 900/900/895、最终 source/target/distinct=2695、replay=0、actor 2/3 effect=0及 unrelated hash不变未被本轮只读观察推翻。

### 9.3 cold snapshot manifest

`.ema_dev/runtime/mongo-snapshots/s3-production-cold-20260726T153416Z` 为 owner-only：root/全部目录 `0700`，全部文件 `0600`，owner `letter:letter`；manifest 自身 SHA-256 为 `a9f1145f9cca86ce05aacf360a8bb216e7843f4ec0955a7ba4a921b07795d1ae`。manifest 声明 220 个文件（Mongo 166、LanceDB 54），本轮逐文件复算 size + SHA-256，**220/220 匹配、0 mismatch**。production 仅有 PID `8002` 持有活动 WiredTiger 文件，快照路径无第二 writer/holder。

### 9.4 rollback / 处置边界

最终裁决为 **NO-GO**。由 production owner 立即通过既有受控配置路径关闭 S3 authority、kill-switch release、API mutation/admission，并 fence 在途执行；同时禁用 boot wake / embedding/provider outbound，直到统一持久执行门禁可证明覆盖 boot LLM 与 Lance embedding。修复 authenticated S3 GET 的 session/config 传递后，重新做 localhost authenticated 200、anonymous 401、页面、Lance ready与零 provider attempt复验。

不得 drop/delete/覆盖 Mongo、不得恢复冷快照到当前 dbpath、不得自行重启或停服务。若 owner 判断必须拓扑 rollback，只能先受控停写、clean shutdown，再按第 8.6 节退回 standalone；当前数据优先 flags-off + forward repair，冷快照仅恢复到全新空 root用于调查。

## G5 attempt — 2026-07-29

The owner-authorized immutable rollout attempt and protected-data evidence are recorded in `docs/operations/g5-protected-data-rollout-2026-07-29.md`. G6 is blocked: actor 1 remained disabled, migration/remediation eligibility failed closed, the real embedding startup probe ended `delivery_unknown`, the new S3 config schema requires a missing `configRevision`, and boot added one bounded memory-rollup Agenda projection. The Web service was normally stopped; Mongo and `.ema_dev/runtime` remain in place.
