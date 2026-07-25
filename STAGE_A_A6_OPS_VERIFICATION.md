# Stage A / A6 Ops Verification

- **时点：** 2026-07-25 01:49–02:02 CST
- **边界：** 未停止/杀死他人进程，未重启正式服务，未发送 atori/渠道消息，未执行模型或 embedding probe，未对正式业务集合执行修复写入；`.ema_dev/runtime` 未删除、清空、重建、覆盖或切换。

## 1. A6 交付与真实热加载

运行中心在 `developer-center` read model 中新增跨 actor 的完整只读对账：Inbox/Outbox 按权威状态计数、LifeActivity 按业务状态计数、业务/Agenda projection 语义不一致和 completed effects 缺口。返回的 repair plan 固定为 `mode: dry-run`、`executable: false`、所有 action `writesPerformed: 0`；UI 明示只读和零写入。单元测试证明实现只调用 aggregate/countDocuments，不具备 apply 入口。

现有正式 Next dev 未由本代理启动，故未重启。它安全热编译了新代码；真实 Owner 会话 API 观测：HTTP 200，`realm=default`、`productionDomain=read_only`、`writeTests=false`，summary actors=1（有效 actor）、backlog=0、needsAttention=46、health=degraded；Inbox/Outbox 均 0；LifeActivity 2687（planned 8/cancelled 2679）；repair writes=0。`/developer` 未认证访问为 307、capabilities 未认证为 401，Owner 门禁有效。

A7 裁决后修正查询口径：历史 cancelled/completed 记录若缺失 `projection.status`，单独计入 `legacyProjectionUnknown`，不属于 mismatch，也绝不进入 repair plan candidates；只有 projection 字段存在且非 terminal 的 cancelled/completed 记录才是真实 mismatch。原观测的 2679 条因此归类为 `legacyProjectionUnknown=2679`（P2、无需 migration），真实 mismatch 为 0，completed effects 缺口为 0。该修订仅修改查询/read model 与测试，未连接或修改正式数据。

## 2. Sandbox 物理启动与清理证据

首次 run `a6-physical-20260725` 揭示同一 worktree 的 Next `.next/dev/lock` 冲突，未触及正式数据；修复仅为给 sandbox 配置独立 Next distDir。该失败 run cleanup 结果为 dry-run `removed=false`、apply `true`、幂等 apply `false`。

成功 run `a6-physical2-20260725`：

- HTTP `127.0.0.1:3117`；manifest 达到 `running`；initialization HTTP 200、`needsInitialization=true`（空隔离域，未写入初始化配置）。
- data root `.ema_sandbox/runs/a6-physical2-20260725`；独立 mongod 端口 37923、dbpath `<run>/mongodb`；Mongo DB `ema_sandbox_a6_physical2_20260725`；Agenda collection `agenda_sandbox_a6_physical2_20260725`；Lance/workspace 均在 run root。
- manifest capabilities：`modelMode=blocked`、`realChannels=false`、`proactiveOutbound=false`、domain-only clock。
- 日志仅见空 sandbox 的 database initialized / indices created / global config missing；没有 actor runtime、渠道、模型 attempt。
- 通过本代理前台会话 Ctrl-C 正常停止整个仅由本代理启动的进程组；随后 3117 listener 和该 run mongod 均不存在。
- cleanup：dry-run `removed=false`；apply `removed=true`；重复 apply `removed=false`；data root 最终不存在。manifest 保留为审计记录。

## 3. A0 → A6 正式数据对比

| 项目                                                        |                                                     A0 |                                       A6 | 判定                                                            |
| ----------------------------------------------------------- | -----------------------------------------------------: | ---------------------------------------: | --------------------------------------------------------------- |
| initialization                                              |                                       false / complete |                         false / complete | 不变                                                            |
| actor 总数                                                  |                                                      2 |                                        2 | 不变                                                            |
| actor 1                                                     |        atori, enabled, role 1, `char-dfaaf90d87f8af0a` |                                       同 | 不变                                                            |
| actor 2                                                     |            disabled + deleted, `char-02553795c2b330d7` |                                       同 | 不变                                                            |
| conversations/messages                                      |                                                2 / 337 |                                  2 / 337 | 不变                                                            |
| short/long memories                                         |                                                24 / 10 |                                  24 / 10 | 不变                                                            |
| LifeActivity                                                |                        2687: cancelled 2679, planned 8 |                                       同 | 不变                                                            |
| Inbox/Outbox                                                |                                           集合尚未落地 |                                    0 / 0 | additive 空集合；零正式消息污染                                 |
| home/world/connections                                      |                                             12 / 1 / 0 |                               12 / 1 / 0 | 不变                                                            |
| life state                                                  | home-bedroom、ema-default、Asia/Shanghai、mood present |                                       同 | 不变                                                            |
| global config / admission / identity bindings / personality |                        present / present / 2 / present |                                       同 | presence 不变                                                   |
| Agenda                                                      |               2699；disabled 2678；locked 0；nextRun 2 | 2703；disabled 2677；locked 0；nextRun 7 | **自然运行增量**；服务持续运行跨越调度时点，无 A6 command/write |

正式 mongod 仍为 PID 773626，命令行固定 `.ema_dev/runtime/mongodb`、WiredTiger、43237；`WiredTiger`/`WiredTiger.wt` 均存在且 mode 0600，目录 228 MiB。Lance 276 KiB、workspace 4 KiB。

热编译触发的当前服务批次日志 `2026-07-25_01-57-12-735.jsonl` 实测依次包含 Database initialized、Global config loaded、Actors restored、boot reconciliation、Scheduler started、Server ready；路径仍为 `.ema_dev/runtime` 且 `resetOnStart=false`。这不是由 A6 主动重启，而是既有 Next dev 的热编译生命周期。

## 4. Lance 当前 10 条长期记忆

当前 ready 日志直接观测：state `ready`，fingerprint `gemini_embedding_2_3072`，dimensions 3072，`totalMemories=10`、`indexedMemories=10`。Mongo long-term memories 同为 10。未重建、删除、补写或 provider probe。

## 5. 门禁

- EMA full：94 suites / **762 tests passed**。
- WebUI full：24 files / **109 tests passed**。
- EMA core build：通过。
- WebUI production build：通过（含 `/developer` 与 developer APIs）。
- WebUI lint：通过。
- OpenSpec validation：3 changes、0 specs，通过。
- `git diff --check`：通过。
- A6 focused reconciliation：1/1，通过。

一次 lint 曾被首次绝对 distDir 生成目录误导而扫描构建产物；删除该纯 sandbox 生成目录并把 distDir 改为相对 WebUI 的外部 run 路径后，lint 重新通过。未删除任何持久正式数据。

## 6. 限制与 A7 建议

A7 已将 2679 条 legacy cancelled 记录裁决为查询口径错误/P2、无需 migration；A6 已按裁决将其归入 `legacyProjectionUnknown` 并排除在 mismatch/repair candidates 外。阶段 A 是否发布仍服从 A7 对其他 P0/P1 的最终裁决。正式运行中心为 Owner/session 受控；Agenda 的 +4 jobs、disabled -1、nextRun +5 明确归因为持续运行自然增量，未观察到角色、消息、记忆、life/world/home 数据减少。

## 7. A7 裁决后的只读口径修订（2026-07-25）

- `projection.status` 缺失且业务状态为 cancelled/completed：`legacyProjectionUnknown`，只读展示，不生成 repair candidate。
- `projection.status` 存在但 cancelled/completed 非 terminal，或 planned/running 错误标为 terminal：真实 `projectionMismatches`。
- repair plan 的 `inspect_projection.candidates` 仅等于真实 mismatch；legacy unknown 永不进入 apply 候选。
- 修订期间不连接正式服务/Mongo/Lance，不修改任何正式数据。
- 修订后验证：focused 3 files / 10 tests、WebUI full 24 files / 109 tests、WebUI production build、lint、`git diff --check` 均通过。首次 build 与其他代理并发改动相撞，短暂观察到 `channel_controller.ts` 未定义 `enabled` 的领域兼容错误；该文件不属本任务且随后由其 owner 修正，未由 A6 修改，独立重跑 build 通过。
