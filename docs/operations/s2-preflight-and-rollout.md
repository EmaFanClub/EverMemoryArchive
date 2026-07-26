# S2 启动预检与发布/回滚门禁

- **取证时间：** 2026-07-26 16:04–16:08 CST
- **阶段：** S2 / W1 / W2
- **依据：** 根目录 `AGENTS.md`、`EMA_PRODUCT_DEVELOPMENT_PLAN.md` v2.1 S2、`docs/project/S2_EXECUTION_PLAN.md`、`docs/project/STATUS.md`、S1 post-check
- **isolated-S2 裁决：** **GO**，仅限 physical isolation、zero-paid、synthetic、无 provider、无 production data/authority/outbound 的工程实现与测试
- **production-authority 裁决：** **NO-GO**；本报告不授权 production migration、authority write/switch、真实用户展示、provider/channel 或 outbound

## 1. 只读取证边界

本轮只复用既有 Web/API 与 Mongo，未启动、停止、重启或 kill 任何进程，未创建快照，未写 `.ema_dev/runtime`，未调用 provider/channel，未读取或记录 secret value、配置正文、对话/记忆正文或私密 world 内容。Mongo 检查仅执行 metadata/projection/count 查询；所有配置只记录 presence。

## 2. 服务、writer 与固定数据目录

| 检查 | 实测 |
|---|---|
| Initialization | `GET 127.0.0.1:3000/api/v1beta1/initialization` HTTP 200；`needsInitialization=false`、`status=complete`、`detectedConfig=true`、`configPath=database:global_config` |
| Web/API | 既有 Next PID `2246686` 监听 `127.0.0.1:3000` |
| Mongo singleton | 系统只观察到 **1** 个 mongod：PID `773626`，监听 `127.0.0.1:43237` |
| Mongo path/engine | 命令行固定 `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger` |
| WiredTiger holder | PID `773626` 持有固定路径 `WiredTiger.wt`；未发现第二 writer |
| WiredTiger files | `WiredTiger` / `WiredTiger.wt` / `WiredTiger.lock` 均存在、mode `0600`；Mongo 目录约 **251 MiB** |
| Other protected roots | `.ema_dev/runtime/lancedb` 约 **428 KiB**；workspace 约 **4 KiB**；本轮未读取 private rows/files |

当前进程没有可归属本批次的独立 ready 日志文件，因此本轮不能独立声称已复核 `Global config loaded → Actors restored → Server ready` 日志链。真实 initialization、DB 连接与 listener 正常不替代 ready-log 证据；production rollout 前必须补齐。

## 3. 角色与配置 presence

Mongo 物理 actor **3**，active actor **1**：

| actor id | 名称 | enabled/deleted | active revision | revision record |
|---:|---|---|---|---|
| 1 | `atori` | true / 否 | `char-dfaaf90d87f8af0a` | 存在 |
| 2 | 无 role 名称 | false / 是 | `char-02553795c2b330d7` | 存在 |
| 3 | 无 role 名称 | false / 是 | `char-9a082ebcac7ed5f1` | 存在 |

不得通过创建、删除或重建 actor 掩盖 ID/revision 漂移。配置 presence（不含值）：

- global config 记录、access-token 字段、default LLM、default Embedding：均存在；
- actor 1：actor-specific LLM/Embedding 不存在（继承全局）；Web Search、channel、QQ、WeChat 结构存在；personality 存在；
- actor 2：Web Search 存在；actor-specific LLM/Embedding/channel/QQ/WeChat 不存在；
- actor 3：上述 actor-specific 配置均不存在；
- external identity bindings=2，model execution admission singleton=1。presence 不证明 provider/channel liveness；本轮按禁令未 probe。

## 4. 受保护数据点时计数与 world-state presence

计数是运行中服务的非事务点时读，允许正常自然增长，不得据此反推正文或执行 remediation。

| 资源 | 当前值 |
|---|---:|
| conversations / messages | 2 / 443 |
| STM / LTM | 67 / 16 |
| LifeActivity / Agenda | 2695 / 2722 |
| Activity status | cancelled 2679 / completed 3 / planned 13 / running 0 |
| inbox / outbox | 51 / 37 |
| scheduler candidates / epochs | 3 / 1 |
| world places / connections / discoveries | 1 / 0 / 1 |
| home objects | 12 |
| actor life states | 1 |
| relationship states / events | 1 / 1 |
| actor interests / web discoveries / share candidates | 3 / 14 / 3 |

actor 1 world-state presence：`worldId=ema-default`、timezone 存在、home=`home-bedroom`、current location=`home-living-room`、current activity 不存在、mood 存在。这里仅记录存在性与非私密稳定标识，不记录 mood、关系、对话、记忆或活动正文。

## 5. 与 S1 post-check 对比及漂移

S1 完成记录（commit `2c29367b`）只冻结：`needsInitialization=false`、active actor `id=1 name=atori`、唯一 Mongo writer/固定 WiredTiger path、受保护数据计数无下降；详细可比数值采用 `docs/operations/s1-preflight-and-rollout.md` 的 S1 点时基线。无法取得 S1 post-check 的逐集合精确数值，故不能声称所有增长均发生在 S1 完成之后，也不能声称“前后完全一致”。

| 项目 | S1 基线/完成声明 | S2 preflight | 结论 |
|---|---:|---:|---|
| initialization | false/complete | false/complete | 无漂移 |
| active actor | 1: `atori`, rev `char-dfaaf90d87f8af0a` | 相同 | 无漂移 |
| physical actors | 2 | 3 | **新增 deleted/disabled actor 3**；不影响 active identity，但属于需保留并追踪的结构漂移 |
| Mongo writer/path | 1；固定 runtime WiredTiger | 1；相同固定路径 | 无漂移 |
| conversations/messages | 2 / 382 | 2 / 443 | 0 / +61，无下降 |
| STM/LTM | 38 / 10 | 67 / 16 | +29 / +6，无下降 |
| LifeActivity/Agenda | 2691 / 2708 | 2695 / 2722 | +4 / +14，无下降 |
| inbox/outbox | 20 / 17 | 51 / 37 | +31 / +20，无下降 |
| places/connections/discoveries/home | 1/0/1/12 | 1/0/1/12 | 无漂移 |
| relationship states/events, interests | 1/1, 3 | 1/1, 3 | 无漂移 |
| web discoveries/share candidates | 13 / 1 | 14 / 3 | +1 / +2，无下降 |
| scheduler candidates/epochs | 2 / 1 | 3 / 1 | +1 / 0，无下降 |

**判定：** 未观察到 active actor identity、固定 dbpath 或受保护计数下降。actor 3 与自然增长计数是明确漂移，不能被 S2 migration 清理、回填或吸收；isolated S2 不接触 production，故不阻断 isolated engineering。它们阻断任何未经单独审批的 production-authority 操作。

## 6. S2 隔离与 rollout 门禁

isolated S2 必须满足：

1. 数据根、Mongo namespace、Lance/workspace 与 `.ema_dev/runtime` canonical path 双向不包含；只用 synthetic fixtures；默认 fail closed。
2. provider/Embedding/channel/outbound/production authority writes 均为 0；boot/midnight/reconcile provider=0。
3. W1/W2 contract 冻结后才实现；canonical World/Location/Space/Presence/Event、Knowledge visibility、authority epoch 与 fact token 不得复用 production authority。
4. 双实例同 snapshot move 单 winner/effect=1，replay effect=0；旧 epoch/token write=0；private Space 不可枚举；synthetic actor A/B Knowledge 隔离。
5. SSE 仅 invalidation，不含 private DTO；Actor Policy 仅 proposal/shadow，不提交 Activity/Presence。
6. 通过 S2 最低矩阵、AB-001..006、相关全量测试/build/docs gates，并由独立 QA 给出 P0=0/P1=0 的明确 GO。任一 authority/privacy P0/P1、effect>1、Knowledge 泄漏、维护路径 provider>0 立即停止。

## 7. Production rollout、snapshot 与 rollback 前置条件

production authority 当前 **NO-GO**。以后申请前必须全部完成：

1. **静止一致快照：** 由服务 owner 在批准写入窗口完成 Mongo + LanceDB + workspace 一致快照；`umask 0077`、私密存储、hash/EJSON/coverage/index manifest 校验，不提交、不上传、不在报告中暴露正文或 secret。
2. **空目标恢复演练：** canonical path 不相交的新空目标；恢复全部集合与 secondary indexes；逐集合 count、actor ID/name/revision、config presence、conversation/memory/world counts、Lance rows/workspace manifest 对比为零 mismatch；禁止对非空 DB 使用会先 `deleteMany()` 的旧 helper。
3. **生产前新基线：** 补 ready 日志链；重取 initialization、全部 actor（含 deleted 2/3）、配置 presence、全部受保护计数、world-state presence、collection/index hashes、WiredTiger holder/path；解释 actor 3 来源并将其纳入不变性清单。
4. **迁移安全：** versioned additive manifest；默认 dry-run；两次 dry-run hash 相同；apply + replay 零新增；CAS/transaction/fencing/race/fault injection PASS；无关文档与索引 hash 不变；禁止 boot/midnight/reconcile 自动 migration。
5. **分阶段发布：** flags 默认 off → dual-read compare → isolated shadow namespace → 单 actor/单 transition canary → 独立 QA；没有单独 capability approval 不得 authority epoch switch、真实用户展示或 outbound。
6. **回滚能力：** 独立 kill switches（authority write/projection/Knowledge/Presence/SSE/shadow/UI）经测试；先关 admission/write，再排空 fenced work，保留证据；禁止通过停 Mongo 代替 kill switch。

若 canary 出现 identity/config/count 下降、duplicate fact/effect>1、epoch/fence/privacy violation、unknown 被提升为 known、private DTO 泄漏或任何意外 provider/outbound：立即关闭对应 admission/write 开关，冻结新写入，保存 receipt/fence/hash 元数据；优先 forward repair。只有批准的快照、空目标 restore/index drill 和 owner-controlled 正常切换具备证据时才能 rollback；不得覆盖现有 production DB，不得删除/重建角色或用新 actor 掩盖损失。

## 8. 最终裁决

- **isolated-S2：GO**，范围严格等同 `docs/project/S2_EXECUTION_PLAN.md` 的 isolated zero-paid synthetic engineering。
- **production-authority：NO-GO**。当前缺少 production snapshot/全栈 restore+index drill、本批次 ready 日志、production migration manifest/审批、kill-switch 演练及独立 QA；actor 3 漂移也须在任何生产变更前解释并冻结。
- 本裁决不批准 snapshot、restart、provider/channel probe、production write/migration/authority switch、真实用户展示或 outbound。
