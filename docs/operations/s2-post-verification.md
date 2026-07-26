# S2 变更后只读 Ops 核验

- **取证时间：** 2026-07-26 16:46–16:52 CST
- **核验范围：** S2 isolated、zero-paid、synthetic engineering 的关闭门禁
- **对照基线：** `docs/operations/s2-preflight-and-rollout.md`（2026-07-26 16:04–16:08 CST）
- **依据：** 根目录 `AGENTS.md`、`docs/project/S2_EXECUTION_PLAN.md`、S2 contracts/acceptance plan、当前实际 worktree diff 与 isolated evidence metadata
- **本轮行为：** 只读 HTTP、进程/文件 holder、Mongo metadata/projection/count、evidence 路径和 Git/docs 检查；未写 `.ema_dev/runtime`，未启动、停止、重启或 kill 进程，未调用 provider/channel/outbound，未执行 snapshot、migration、deployment 或 authority switch

## 1. 最终裁决

- **关闭 isolated S2：GO。** 本裁决只覆盖当前 S2 的物理隔离、zero-paid、synthetic 工程实现、测试与证据闭环。
- **任何 production migration/authority/user-display/provider/channel/outbound：NO-GO。** 本报告不批准生产写入、迁移、authority epoch 切换、真实用户展示、provider/channel probe、部署或重启。

核验未观察到 isolated tests/build/acceptance 对生产持久数据的突变，也未观察到第二个写入固定生产 WiredTiger 路径的 writer。S2 preflight 的角色身份、配置 presence 和全部列出的受保护计数在本次点时复核中完全相同。该结论是只读点时证据，不等同于历史全量 I/O 审计；运行中服务的 WiredTiger 文件 mtime 自然变化不能归因于 isolated S2。

## 2. 服务、initialization 与唯一生产 writer

| 检查 | S2 preflight | post 实测 | 结论 |
|---|---|---|---|
| Initialization | HTTP 200；`needsInitialization=false`、`status=complete`、`detectedConfig=true`、`configPath=database:global_config` | 相同 | PASS |
| Web/API listener | Next PID `2246686`，`127.0.0.1:3000` | 同一 PID、同一 listener | PASS；未重启 |
| Mongo listener | PID `773626`，`127.0.0.1:43237` | 同一 PID、同一 listener | PASS；未重启 |
| Mongo dbpath/engine | `.ema_dev/runtime/mongodb`、WiredTiger | 命令行仍为固定绝对 dbpath、`--storageEngine wiredTiger` | PASS |
| 固定路径 holder | PID `773626` 唯一持有 `WiredTiger.wt` | 固定路径 `lsof` 仅 PID `773626`；另见并发测试在 `/tmp/mongo-mem-*` 的独立 mongod，不持有生产文件 | PASS；恰好一个固定路径 writer |
| WiredTiger 文件 | 三个文件存在且 mode `0600` | 相同；目录约 252 MiB | PASS |
| Lance/workspace | 428 KiB / 4 KiB | 428 KiB / 4 KiB | 无可见漂移 |

当前服务仍无可归属本批次的独立 ready 日志文件，因此本轮不能新增声称 `Global config loaded → Actors restored → Server ready` 日志链已复核。真实 initialization、listener 与 DB holder 正常不能替代该证据；这不阻断 isolated S2 关闭，但继续阻断 production rollout。

## 3. Actor identity、revision 与配置 presence

Mongo 物理 actor **3**、active actor **1**，与 preflight 完全相同：

| actor id | 名称 | enabled/deleted | active revision | revision record |
|---:|---|---|---|---|
| 1 | `atori` | true / 否 | `char-dfaaf90d87f8af0a` | 存在 |
| 2 | 无 role 名称 | false / 是 | `char-02553795c2b330d7` | 存在 |
| 3 | 无 role 名称 | false / 是 | `char-9a082ebcac7ed5f1` | 存在 |

仅核对 presence，未读取配置值或人格正文：

- global config、access-token 字段、default LLM、default Embedding 均存在；
- actor 1 personality、Web Search、channel、QQ、WeChat 均存在，actor-specific LLM/Embedding 不存在并继续继承全局；
- actor 2 Web Search 存在，actor-specific LLM/Embedding/channel/QQ/WeChat 不存在；
- actor 3 上述 actor-specific 配置均不存在；
- external identity bindings **2**，model execution admission singleton **1**。

actor 3 仍是 preflight 已冻结的 deleted/disabled 结构漂移；S2 未创建替代 active actor，也未改变其 ID/revision。actor 3 来源仍须在任何生产变更前解释。

## 4. 受保护计数与 world/presence/activity 对照

以下均为运行中 Mongo 的只读点时 `countDocuments`/aggregation；未读取对话、记忆、活动、关系或私密 world 正文。

| 资源 | preflight | post | 差异 |
|---|---:|---:|---:|
| conversations / messages | 2 / 443 | 2 / 443 | 0 / 0 |
| STM / LTM | 67 / 16 | 67 / 16 | 0 / 0 |
| LifeActivity / Agenda | 2695 / 2722 | 2695 / 2722 | 0 / 0 |
| Activity cancelled / completed / planned / running | 2679 / 3 / 13 / 0 | 2679 / 3 / 13 / 0 | 全部 0 |
| inbox / outbox | 51 / 37 | 51 / 37 | 0 / 0 |
| scheduler candidates / epochs | 3 / 1 | 3 / 1 | 0 / 0 |
| world places / connections / discoveries | 1 / 0 / 1 | 1 / 0 / 1 | 全部 0 |
| home objects / actor life states | 12 / 1 | 12 / 1 | 0 / 0 |
| relationship states / events | 1 / 1 | 1 / 1 | 0 / 0 |
| actor interests / web discoveries / share candidates | 3 / 14 / 3 | 3 / 14 / 3 | 全部 0 |

actor 1 presence 仍为：`worldId=ema-default`、timezone 存在、home=`home-bedroom`、current location=`home-living-room`、current activity 不存在、mood 存在。所有字段与 preflight 相同。

**判定：** 在可比较的 production identity/config/count/world/presence/activity 观测面上，S2 preflight → post 差异为零；没有 production mutation 的可见证据。因为未启用历史审计或冻结运行中服务，不能把该点时一致性扩大解释为逐写操作的历史证明。

## 5. Isolated runner 与证据路径隔离

实际 worktree 包含 S2 canonical world、actor-policy shadow、synthetic WebUI、contracts/OpenSpec、12-case acceptance runner/verifier 与相关测试。runner 实现执行以下 fail-closed 边界：

- evidence root 必须在 repository、仓库 `.ema_dev/runtime` 和 home runtime 之外，realpath 再校验；
- isolated `dbPath` 固定为 evidence root 下的 `mongodb`，拒绝非空路径；
- provider 各类 cap 必须为 0；Mongo 使用 runner 自有的单成员 replica set/free port；只正常停止 runner 自己创建的 children；
- 当前仓库内未发现 S2 `manifest.json`、`result.json` 或 `vitest.json` evidence 落盘。

实测保留了 5 个 mode `0700` 的 evidence roots，均为 `/tmp/ema-s2-acceptance.*`，与 `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime` 及 repository 不相交。四个完整 result 的安全汇总字段均为 12/12 PASS、failed/blocked/notRun/P0/P1 全 0、四卡 PASS、`acceptanceClaim=true`；另一个早期 root 只有 manifest，仍位于相同隔离边界。对上述 5 个 S2 evidence root 的 WiredTiger 文件核验时均无 holder。最终复查期间短暂观察到另一个并发测试的 `/tmp/mongo-mem-C7oW75` mongod PID `3690535`；其 dbpath 与 repository、S2 evidence roots 和 `.ema_dev/runtime` 均不相交，且不持有生产 `WiredTiger.wt`。该进程并非本轮启动，本轮未停止或干预；随后由其 owner 自行退出。

因此：acceptance/并发测试可使用各自隔离 Mongo writer，但没有第二 writer 写固定生产 dbpath；S2 evidence roots 没有遗留 holder。该短暂 `/tmp/mongo-mem-*` writer 不构成生产第二 writer，其生命周期归其启动者管理。未读取 evidence 中的 private/synthetic payload bodies。

## 6. 关闭范围与未来 production 前置条件

### isolated S2 关闭：GO

GO 仅表示：当前代码、测试、build/acceptance 证据和 post-change production 不变性检查足以关闭 isolated S2 工程阶段。它不改变 `docs/project/S2_EXECUTION_PLAN.md` 的禁止能力。

### production：继续 NO-GO

任何 production migration、authority write/switch、真实用户展示、provider/channel/outbound 或 deployment 之前，至少必须：

1. 由 service owner 在批准窗口创建 Mongo + LanceDB + workspace 静止一致快照，并完成私密 manifest/hash/index coverage；
2. 在与 production canonical path 不相交的全新空目标完成全栈 restore + secondary-index 演练，逐集合 count、actor identity/revision、config presence、conversation/memory/world/Lance/workspace 对比零 mismatch；
3. 重新冻结生产前基线，补齐可审计 ready 日志链和 collection/index hashes，并解释 actor 3 来源；
4. 提交 versioned additive、默认 dry-run、幂等 replay 的 migration manifest，通过 CAS/transaction/fencing/race/fault-injection 和无关记录/索引不变性证明；
5. 验证独立 kill switches、排空 fenced work 与 rollback/forward-repair 流程；禁止通过停 Mongo 或覆盖现有 DB 回滚；
6. 取得单独 capability/production approval 与独立 QA GO，按 flags-off → dual-read → isolated shadow → 单 actor/单 transition canary 分阶段执行；
7. rollout 后再次核验 initialization、同一 actor ID/name/revision/count、关键配置、conversation/memory/world/presence/activity、ready 链和固定路径唯一 WiredTiger holder。

任一 identity/config/count 下降、duplicate fact/effect、epoch/fence/privacy violation、意外 provider/outbound 或第二固定路径 writer 都应立即 NO-GO 并冻结后续生产写入。

## 7. QA remediation 后最终窄域复核

- **取证时间：** 2026-07-26 17:59–18:00 CST
- **对照：** 本报告 2026-07-26 16:46–16:52 CST post 基线
- **行为边界：** 仅只读 initialization、listener/process、固定 WiredTiger holder、Mongo projection/count 与 isolated acceptance holder；未写 `.ema_dev/runtime`，未重启/停止/kill，未调用 provider/channel

| 检查 | prior post | final post | 差异/结论 |
|---|---|---|---|
| Initialization | HTTP 200；false/complete；config detected | HTTP 200；`needsInitialization=false`、`status=complete`、`detectedConfig=true`、`configPath=database:global_config` | 0；PASS |
| Web/API | Next PID `2246686`，`127.0.0.1:3000` | 同一 PID、同一 listener | 0；未重启 |
| Production Mongo | PID `773626`，`127.0.0.1:43237`，固定 runtime WiredTiger | 同一 PID/listener/dbpath/engine | 0；未重启 |
| 固定路径 writer | PID `773626` 唯一 holder | `WiredTiger.wt` 仅 PID `773626` 持有；系统未见其他 mongod | 0；恰好一个 production writer |
| Active actor | `id=1`、`atori`、rev `char-dfaaf90d87f8af0a` | 完全相同；physical actors 仍为 3、active 仍为 1 | 0；PASS |
| Isolated acceptance Mongo | S2 evidence roots 无 holder | `/tmp/ema-s2-acceptance.*/mongodb/WiredTiger.wt` 均无 holder | 0；无遗留 writer |

受保护计数 final post 与 prior post **全部差异为 0**：conversations/messages `2/443`、STM/LTM `67/16`、LifeActivity/Agenda `2695/2722`、activity cancelled/completed/planned/running `2679/3/13/0`、inbox/outbox `51/37`、scheduler candidates/epochs `3/1`、places/connections/discoveries `1/0/1`、home objects/actor life states `12/1`、relationship states/events `1/1`、interests/web discoveries/share candidates `3/14/3`、external identity bindings/model admission `2/1`。actor 1 world/presence presence 也完全相同：`ema-default`、home `home-bedroom`、current location `home-living-room`、timezone/mood 存在、current activity 不存在。

**最终关闭裁决：isolated S2 GO。** QA remediation 后没有观察到 production identity、受保护计数、固定 writer 或隔离边界漂移；没有 isolated acceptance Mongo holder。GO 仍仅覆盖 isolated、zero-paid、synthetic S2 的关闭；本报告第 6 节的全部 production 前置条件与 **production NO-GO** 不变。
