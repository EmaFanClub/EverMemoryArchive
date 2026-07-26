# S3 变更后最终只读 Ops 核验

- **取证时间：** 2026-07-26 20:52–20:55 CST
- **核验范围：** S3 isolated、zero-paid、synthetic engineering 在 QA review #6 GO 后的最终 Ops 门禁
- **对照基线：** `docs/operations/s3-preflight-and-rollout.md`（2026-07-26 18:37–18:40 CST）
- **QA 依据：** `docs/quality/s3-final-qa-report.md` review #6（isolated S3 GO，P0=0/P1=0/P2=0）
- **行为边界：** 仅执行 HTTP、进程/listener、文件 holder、Mongo projection/count、日志、隔离路径和 Git diff/status 的只读检查；未启动、停止、重启或 kill 任何服务/进程，未写 `.ema_dev/runtime`，未启动第二 writer，未执行 migration、snapshot、deployment、provider/channel/outbound 或 production authority 操作

## 1. 最终裁决

- **Production：继续 NO-GO。** S3 未部署到 production，现有 production 服务未重启；本报告不批准 production migration、authority write/switch、真实用户展示、paid/provider/channel/outbound、deployment 或服务重启。
- **Production 不变性观测：PASS。** initialization、服务 PID/listener、active actor identity/revision/count、关键配置 presence、全部基线保护计数、world-state presence、唯一 Mongo writer/dbpath/WiredTiger holder 与 ready 启动日志链均和 preflight 一致。
- **S3 隔离运行态清理：writer/process PASS，root FAIL。** 未观察到 S3 isolated writer 或 worker/verifier/runner 进程，也未观察到 S3 root 的 WiredTiger holder；但 `/tmp` 下仍有 **33** 个以 `ema-s3` 开头的隔离/QA artifact（32 个目录、1 个文件），因此不能声称“无 S3 isolated root 遗留”。本轮遵守只读边界，未删除、移动或修改这些未知归属 artifact。

QA review #6 的 isolated engineering GO 不等于 production 授权，也不能覆盖本次实际观察到的 root 清理缺口。若“零 root 遗留”是阶段关闭硬门禁，则 S3 Ops 最终关闭仍为 **NO-GO pending owner cleanup/reconciliation**；清理只能由 artifact owner 确认归属和保留策略后执行，并须再次只读复核。

## 2. Initialization、服务生命周期与 ready

| 检查 | preflight | post 实测 | 差异/结论 |
|---|---|---|---|
| Initialization | HTTP 200；`needsInitialization=false`、`status=complete`、`detectedConfig=true`、`configPath=database:global_config` | 2026-07-26 20:52:09 CST HTTP 200；四项完全相同 | 0；PASS |
| Web/API | Next PID `2246686` 监听 `127.0.0.1:3000` | 同一 PID、同一 listener；进程启动时间仍为 2026-07-25 01:57:08 CST | 0；未重启 |
| Mongo | PID `773626` 监听 `127.0.0.1:43237` | 同一 PID、同一 listener；启动时间仍为 2026-07-23 22:59:54 CST | 0；未重启 |
| Ready 日志链 | 当前启动日志记录 DB/config/actors/ready/vector-ready | `.ema_dev/runtime/logs/server/2026-07-25/2026-07-25_01-57-12-735.jsonl` 仍记录 `Database service initialized` → `Global config loaded from database` → `Actors restored` → `Server ready` → `Long term memory vector index ready`（UTC 2026-07-24 17:57:12–14） | PASS；与当前 PID 启动相符 |

本轮没有部署 S3 代码，也没有触发 production 服务 reload/restart。ready 结论来自现有启动日志和当前仍存活的同一 PID，不声称本轮产生了新的 ready 事件。

## 3. 唯一 Mongo writer、固定路径与 WiredTiger

| 检查 | post 实测 | 结论 |
|---|---|---|
| 系统 mongod | 仅 PID `773626` | 恰好一个 mongod |
| 命令行 | `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth` | 固定 production path/engine 未变 |
| Production holder | `lsof .ema_dev/runtime/mongodb/WiredTiger.wt` 仅 PID `773626` | 唯一固定路径 holder；无第二 production writer |
| WiredTiger 文件 | `WiredTiger`、`WiredTiger.wt`、`WiredTiger.lock` 均存在且 mode `0600` | PASS |
| 数据根体积 | Mongo `254M`；LanceDB `428K`；workspace `4.0K` | Mongo 较 preflight 展示值约增 1 MiB；运行中 WiredTiger 自然变化，不能归因于 isolated S3；Lance/workspace 展示值不变 |

未启动第二 writer，未连接 Mongo 执行写操作。本节 Mongo 查询均为运行中服务的只读点时查询。

## 4. Actor identity、revision 与关键配置 presence

Mongo 物理 actor **3**、active actor **1**，与 preflight 完全相同：

| actor id | 名称 | enabled/deleted | active revision | revision record |
|---:|---|---|---|---|
| 1 | `atori` | true / 否 | `char-dfaaf90d87f8af0a` | 存在（schema v2） |
| 2 | 无 role 名称 | false / 是 | `char-02553795c2b330d7` | 存在（schema v1） |
| 3 | 无 role 名称 | false / 是 | `char-9a082ebcac7ed5f1` | 存在（schema v2） |

仅检查字段/记录 presence，不记录 secret、配置值、人格或角色正文：

- global config、access-token 字段、default LLM、default Embedding 均存在；
- actor 1 personality、Web Search、channel、QQ、WeChat 结构存在；actor-specific LLM/Embedding 不存在并继续继承全局；
- actor 2 仅 Web Search 结构存在；actor-specific LLM/Embedding/channel/QQ/WeChat 不存在；
- actor 3 上述 actor-specific 配置均不存在；
- external identity bindings **2**；model execution admission singleton **1**。

**差异：0。** 未生成替代 active actor。deleted/disabled actor 2/3 仍保留；actor 3 来源仍须在任何 production 变更前解释。

## 5. 保护集合计数与 world-state 对账

以下为点时 `countDocuments`/aggregation，不含正文：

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
| external identity bindings / model admission | 2 / 1 | 2 / 1 | 0 / 0 |
| users / user-own-actors | 1 / 1 | 1 / 1 | 0 / 0 |
| token usage records | 11662 | 11662 | 0 |

actor 1 world-state presence 仍为 `worldId=ema-default`、timezone 存在、home=`home-bedroom`、current location=`home-living-room`、current activity 不存在、mood 存在；与 preflight 差异为 **0**。

因此在 preflight 明列的 production identity/config/count/world 观察面上没有可见 S3 mutation。由于服务持续运行且没有历史全量审计，该点时对账不能扩大为“期间绝无任何底层写入”。

## 6. S3 isolated writer/process/root 遗留检查

### 6.1 Writer 与 process

- 系统进程表仅观察到 production Mongo PID `773626`；没有其他 mongod。
- 排除本轮只读观察命令自身后，未观察到 `s3-acceptance`、`s3-persistent-worker`、`s3-verify-acceptance` 或 `ema-s3` runner/worker/verifier 进程。
- 对 `/tmp/ema-s3-*` 候选 root 检查未发现 `WiredTiger.wt`，亦无相关 holder。

**结论：无 S3 isolated writer/process 遗留的可见证据。** 这是点时进程/holder观察，不是历史运行审计。

### 6.2 Root/artifact

`/tmp` 下实测 **33** 个 `ema-s3*` 条目：

- **32 个目录**，包括 acceptance、QA review、leader、race/path/crash/swap 与 review6 core artifact；目录 mode 混合为 `0700` 和 `0775`；
- **1 个文件**：`/tmp/ema-s3-review6-root.txt`（mode `0664`）；
- 所有候选目录当前均无 WiredTiger 文件/holder；`/tmp/ema-s3-review6-core.6NC2xW` 为空，其余多为保留的 JSON/evidence fixture；
- QA review #6 明确声称其 verifier-owned live root 已自行移除；本次观察没有看到 `ema-s3-verifier-live-*`，但其他 S3 artifact roots 仍然存在。

**结论：root 遗留检查 FAIL。** 这些路径位于 `/tmp`、与 `.ema_dev/runtime` 不相交，当前没有 production holder，故未发现它们触碰 production 数据；但实际存在使“无 S3 isolated root 遗留”这一陈述不成立。本轮未删除未知进程或数据，也未尝试推断所有 artifact 的 owner/保留必要性。

## 7. 未部署声明与后续门禁

1. 本轮 **未部署、未迁移、未重启 production**；production 仍运行原 PID、端口、固定数据根和同一 actor 数据。
2. QA review #6 的 **GO** 仅覆盖 isolated、zero-paid、synthetic engineering；不批准 production。
3. **Production 继续 NO-GO。** `docs/operations/s3-preflight-and-rollout.md` 第 6 节全部 production 前置条件仍未解除，包括静止一致快照、空目标全栈恢复/index 演练、actor 3 来源解释、additive dry-run migration、kill switches、分阶段 canary 和单独审批。
4. artifact owner 应先清点上述 33 个条目的归属、证据保留需求与安全清理授权；本报告不授权删除。完成 owner-controlled reconciliation 后，须再次只读确认没有 S3 writer/process/root，并重做 production 不变性对账。
5. 在 root 缺口关闭及独立 production 审批前，不得执行 S3 production migration、authority write/switch、真实用户展示、paid/provider/channel/outbound、deployment 或 restart。
