# Sleep/Wake P0 production 更新前只读基线

- **取证窗口：** 2026-07-27 13:04–13:07 CST（UTC+8；Mongo 最终计数点 13:07:30）
- **目标：** P0 sleep/wake 补丁部署前，冻结 production 身份、作息、运行态、受保护数据、Agenda、模型 attempt、唯一 writer 及 Web 启动/归属证据。
- **行为边界：** 仅执行 HTTP GET、Mongo `find/count/listCollections/aggregate`、进程/listener/holder、systemd 与日志的只读检查；未启动、停止、重启、kill 或 signal 任何进程；未写 Mongo、LanceDB、workspace 或 `.ema_dev/runtime`；未读取或记录 secret、人格、消息、记忆、活动内容正文。唯一工作树写入为本文件。
- **时点性质：** 服务在持续运行，以下是多个相邻只读点时观测，不是跨 Mongo/Lance/workspace 的原子快照。更新后只能按相同观察面比较，不能扩大为“期间无任何底层写入”。

## 1. 结论与停止所有权判定

1. **Initialization 正常：** `GET http://127.0.0.1:3000/api/v1beta1/initialization` 于 13:04:28 CST 返回 HTTP 200；`needsInitialization=false`、`setupState.status=complete`、`detectedConfig=true`、`configPath=database:global_config`。
2. **角色身份稳定：** Mongo 物理 actor 3、active actor 1；唯一 active 角色仍为 `id=1`、名称 `atori`、revision `char-dfaaf90d87f8af0a`、enabled。
3. **当前 actor runtime 为 sleep：** 当前启动日志记录 actor 1 boot 完成 `status=sleep`。该状态是本次启动的最后一条 runtime 状态证据；当前 API 未提供只读 runtime GET（runtime route 只有 PATCH），因此不能声称取得了更晚的实时 getter 快照。
4. **作息记录存在且 Agenda 无失败标记：** actor 1 daily sleep/wake recurring jobs 均存在、enabled、未锁定、无 `failCount/failReason/failedAt`；另有 3 条历史/一次性 wake job（详见第 4 节）。
5. **唯一 production Mongo writer：** 系统仅观察到 mongod PID `8002`，唯一持有固定 `.ema_dev/runtime/mongodb/WiredTiger.wt` 并监听 `127.0.0.1:43237`。
6. **Web 正常但严格所有权门禁下不可由 `ema_leader` 直接停：** Web 是 user systemd unit `ema-webui.service`，MainPID `63419`、PGID/SID `63419`、cgroup 全链完整，systemd 支持 `systemctl --user stop ema-webui.service` 的正常 90 秒 stop；但是现有可审计证据只能归属到 user systemd（PPID `1799`），不能证明该进程由 `ema_leader` 本轮亲自启动。按“只能停止自己启动的进程”的严格代理门禁，**当前判定为 `NO — ownership not proven`**。若后续获得用户对停止该 unit 的明确授权，或由可审计启动 owner 执行，则技术上应正常 stop unit，禁止对叶子 PID/PGID 直接 kill。
7. **重要 pre-P0 异常：** 当前启动时 LTM vector index 失败，原因为 natural-key lifetime budget exhausted；Agenda 本身没有失败 job，但 2026-07-27 09:17–09:25 CST 旧启动日志连续记录 5 次 actor 1 wake failure。P0 更新后必须专门对账。

## 2. 服务、启动链、日志与固定数据根

### 2.1 Web/API 进程链

| 项目 | 只读实测 |
|---|---|
| systemd unit | `ema-webui.service`，loaded/enabled，active/running，`Restart=on-failure`，`KillMode=control-group`，`TimeoutStopSec=90` |
| unit 启动时间 | 2026-07-27 10:13:32 CST |
| unit 归属 | user systemd PID `1799` → MainPID `63419`；cgroup `/user.slice/user-1000.slice/user@1000.service/app.slice/ema-webui.service` |
| Main PID/PGID/SID | `63419 / 63419 / 63419` |
| 启动链 | `63419 corepack pnpm webui` → `63431 tsx scripts/webui.ts` → `63447 tsx loader node` → `63460 pnpm --filter ema-webui dev` → `63473 next dev` → `63490 next-server` |
| cwd | `/home/letter/workspace/EverMemoryArchive`（链上核验） |
| listener | Next PID `63490` 监听 `127.0.0.1:3000` |
| 原启动参数 | `pnpm webui -- --dev --mongo mongodb://127.0.0.1:43237/?replicaSet=ema-single --host 127.0.0.1 --port 3000` |

unit 文件为用户级配置 `/home/letter/.config/systemd/user/ema-webui.service`（owner `letter`，mtime 2026-07-27 09:16:02 CST）。journal 显示上一实例于 10:13:25 以 exit 130 结束，当前 unit 于 10:13:32 再启动；没有 agent/session 标识可把当前启动归因给 `ema_leader`。

### 2.2 当前启动日志链

当前启动日志：`.ema_dev/runtime/logs/server/2026-07-27/2026-07-27_10-13-41-869.jsonl`。已观察到：

- 10:13:41.893 `Database service initialized`，Mongo db `ema`、remote URI 指向本机 43237，`dataRoot=.ema_dev/runtime`，LanceDB path 为 `.ema_dev/runtime/lancedb` 且 `resetOnStart=false`；
- 10:13:41.951 `Global config loaded from database`；
- 10:13:41.982 `Long term memory vector index failed`：总记忆 16、indexed 0，natural-key lifetime budget exhausted；
- 10:13:42.005 `Actors restored`；
- 10:13:42.245 actor 1 boot 完成，`status=sleep`；
- 10:13:42.295 `Server ready`。

**秘密安全说明：** 当前 server/journal 启动日志中存在 access-token 值被明文记录的现象。本基线未复制、未展示该值；后续补丁/运维应把该日志泄露作为独立安全问题处理。

### 2.3 Mongo/WiredTiger/Lance/workspace

| 检查 | 实测 |
|---|---|
| mongod | PID `8002`，启动于 2026-07-27 09:17:21 CST |
| 参数 | `--port 43237 --dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth --replSet ema-single` |
| writer 数 | 系统进程表恰好 1 个 mongod；没有第二 production dbpath writer |
| holder | `lsof .ema_dev/runtime/mongodb/WiredTiger.wt` 仅 PID `8002` |
| WiredTiger | `WiredTiger`、`WiredTiger.wt`、`WiredTiger.lock` 均存在，owner `letter:letter`、mode `0600` |
| 展示体积 | Mongo `263M`；LanceDB `428K`；workspace `4.0K` |

## 3. Actor identity、revision、enabled 与配置 presence

Mongo 物理 actor **3**、enabled 且未删除 actor **1**：

| actor id | role 名称 | enabled / deleted | active revision | revision record |
|---:|---|---|---|---|
| 1 | `atori` | true / 否 | `char-dfaaf90d87f8af0a` | 存在，schema v2，published；另保留旧 v1 revision |
| 2 | role 记录不存在 | false / 是 | `char-02553795c2b330d7` | 存在，schema v1，published |
| 3 | role 记录不存在 | false / 是 | `char-9a082ebcac7ed5f1` | 存在，schema v2，published |

仅记录结构 presence，不读取/记录配置秘密或人格正文：

- global config：1 条，`id=global`、version 1；access-token 字段、default LLM、default Embedding、S3 production 配置字段均存在；
- actor 1：personality 记录存在；actor channel 与 Web Search 配置结构存在；
- actor 2：channel 不存在、Web Search 结构存在；actor 3：两者均不存在；
- external identity bindings 2、model execution admission singleton 1、users 1、user-own-actors 1；
- 当前启动日志的 S3 presence 标记：authority/api/mutation enabled，model-tool execution disabled，allowlist actor 1 / revision `char-dfaaf90d87f8af0a`。未记录任何密钥正文。

## 4. Runtime、作息、Agenda wake/sleep 与失败 job

### 4.1 Runtime 与作息

- actor 1 当前启动（10:13:41–42 CST）boot 状态：`sleep`。
- recurring sleep：actor 1，enabled，cron `0 23 * * *`，next `2026-07-27T15:00:00Z`（23:00 CST），last run/finish `2026-07-26T15:00:00.001Z/.025Z`，无失败/锁。
- recurring wake：actor 1，enabled，cron `0 7 * * *`，next `2026-07-27T23:00:00Z`（2026-07-28 07:00 CST），last run `2026-07-25T23:00:00Z`、finish `23:01:59.014Z`，无失败/锁。
- 因代码的 noon-based axis 映射，上述 cron 对应 controller sleep schedule input `startMinutes=660`、`endMinutes=1140`（睡眠 8 小时；实际本地时钟 23:00–07:00）。

### 4.2 wake/sleep job cardinality

Agenda 中 `data.task in [wake,sleep]` 共 **5** 条：

- 2 条 canonical recurring（actor 1 sleep/wake，均 enabled）；
- 1 条 actor 1 历史一次性 wake，enabled 但 `nextRunAt=null`；
- 1 条 actor 1 历史一次性 wake，disabled、`nextRunAt=null`，最后于 2026-07-27 09:24:11–09:25:13 CST 运行；
- 1 条 actor 3 历史一次性 wake，enabled、`nextRunAt=null`，最后于 2026-07-27 09:17:32 CST 运行。actor 3 已 deleted/disabled，因此该残留必须纳入更新后不变性与异常核验，不能静默删除。

### 4.3 Agenda 与失败态

- Agenda 总数 **2731**：`actor_background=2715`（disabled 2691）、`actor_foreground=16`；查询时 locked 0。
- Mongo Agenda failure 字段查询：`failCount>0` 或非空 `failedAt/failReason` 的 job **0**。
- 但旧启动日志 `.ema_dev/runtime/logs/server/2026-07-27/2026-07-27_09-17-28-748.jsonl` 记录 actor 1 在 09:17:32、09:18:03、09:19:09、09:21:07、09:24:11 CST 开始 wake，随后均 `Actor wake failed`。因此“Agenda failed job=0”不等于“wake 没失败”；这是 P0 的关键审计基线。

## 5. 活动、world 与受保护计数

最终点时（13:07:30 CST）只读计数：

| 资源 | count / presence |
|---|---:|
| conversations / messages | 2 / 443 |
| STM / LTM | 67 / 16 |
| LifeActivity / Agenda | 2698 / 2731 |
| activity cancelled / completed / planned / running | 2679 / 3 / 16 / 0 |
| activity needs-attention | 2688（cancelled 2678 + planned 10） |
| activity auto-retry-disabled | 2688（cancelled 2678 + planned 10） |
| world places / connections / discoveries | 1 / 0 / 1 |
| home objects / actor life states | 12 / 1 |
| relationship states / events | 1 / 1 |
| actor interests / web discoveries / share candidates | 3 / 14 / 3 |
| external identity bindings / model admission | 2 / 1 |
| users / user-own-actors | 1 / 1 |
| token usage records | 11697 |
| S3 goals / S3 life activities | 0 / 2698 |

actor 1 world-state presence：`worldId=ema-default`、timezone 存在、home=`home-bedroom`、current location=`home-living-room`、current activity 不存在、mood 存在。仅记录标识/presence，不记录活动、记忆、对话或人格正文。

## 6. 模型 provider attempt 基线 / 可审计标记

Mongo `model_execution_admission` singleton 于 13:06:47 CST 的原子持久状态观测：

- policy：version 1，manual paused=false，max concurrent 4，window 60 秒，window cap 60 attempts，lease 300 秒；
- persisted attempts **38**：settled 38，success 35，failed 3，unsettled 0；当前 60 秒窗口内 0；leases 0；
- kind：text 34、embedding 1、legacy/unmarked 3；
- admission-marked natural-key lifetime rows：35 个，全部 `count=1 / maximumAttempts=1`；其中 `ema.scheduler.actor.text` 34 个，`ema.memory.index.embedding` 1 个；
- natural key 正文未记录。Mongo 行中的 `attemptId` 与 natural-key 可作为后续审计 authority；本文件仅冻结聚合计数，避免暴露业务键；
- 当前启动 LTM embedding projection 因相同 natural-key lifetime budget exhausted 而在 provider dispatch 前失败。这说明“当前窗口 0”不等于 lifetime marker 未耗尽。

`token_usage_records=11697` 是独立使用记录数，不应与 admission attempts 38 混同；更新后两者分别对账。

## 7. P0 更新后的最小强制对账

1. initialization 仍为 false/complete，actor 物理 3、active 1，ID/name/revision/enabled 与本表完全一致；不得创建替代 actor。
2. actor 1 runtime、23:00 sleep / 07:00 wake recurring 各恰好一条；5 条现存 wake/sleep Agenda 记录不得在无 remediation 授权下被删除或复制。
3. conversations/messages、STM/LTM、world/config presence 与所有保护计数不得下降；持续运行导致的增长须解释。
4. 核验 wake failure 是否进入有界终态，Agenda failure 字段与 runtime 日志语义一致；不得再次出现无限 retry/defer。
5. 对账 model admission attempts、active leases、natural-key lifetime cardinality，并证明启动/wake/sleep 没有超出理论上界的 provider attempt。
6. 仍仅有 Mongo PID `8002`（若数据库未重启）或一个经授权正常重启的新 PID 持有同一固定 dbpath；绝不允许第二 writer。
7. 必须观察新的 `Database initialized → Global config loaded → Actors restored → Server ready` 日志链，并单独核验 LTM vector ready/failure；禁止把 `Server ready` 替代 vector-ready。
8. 停服前先解决所有权：由明确 owner 或用户明确授权执行 `systemctl --user stop ema-webui.service`；不得直接 kill `63490`、`63419` 或 PGID。重启必须使用同一 unit、Mongo URI、端口和 `.ema_dev/runtime`。

## 8. 继续任务复核窗口（2026-07-27 19:31:09–19:33:25 CST）

> 本节为上线动作前的第二次只读点时复核。沿用文首行为边界：未对 `.ema_dev/runtime`、Mongo、LanceDB、workspace、服务或进程执行写入/停止/重启/signal；仅追加本节。生产服务持续运行，因此本节仍不是跨存储原子快照。

### 8.1 执行命令（参数与输出均不包含 secret）

以下命令在仓库根目录执行；Mongo 查询只使用 `listCollections/findOne/find/countDocuments` 与 `hello`，投影不读取人格、消息、记忆、活动正文或 natural key：

```bash
date --iso-8601=seconds
curl -sS -o /tmp/ema_init_baseline.json -w 'HTTP %{http_code}\n' \
  http://127.0.0.1:3000/api/v1beta1/initialization

systemctl --user show ema-webui.service \
  -p Id -p ActiveState -p SubState -p MainPID -p ControlGroup -p FragmentPath \
  -p ExecStart -p Restart -p KillMode -p TimeoutStopUSec -p ActiveEnterTimestamp
ps -o user,pid,ppid,pgid,sid,lstart,stat,args --forest -g 63419
ss -ltnp '( sport = :3000 or sport = :43237 )'

ps -o user,pid,ppid,pgid,sid,lstart,stat,args -p 8002
lsof .ema_dev/runtime/mongodb/WiredTiger.wt
stat -c '%n type=%F mode=%a owner=%U:%G size=%s mtime=%y' \
  .ema_dev/runtime/mongodb/WiredTiger \
  .ema_dev/runtime/mongodb/WiredTiger.wt \
  .ema_dev/runtime/mongodb/WiredTiger.lock
du -sh .ema_dev/runtime/mongodb .ema_dev/runtime/lancedb .ema_dev/runtime/workspace

# Node Mongo driver，URI 固定为：
# mongodb://127.0.0.1:43237/ema?replicaSet=ema-single
# 执行 listCollections；actors/roles/revisions/global_config/personalities、受保护资源、
# actor_life_states、wake/sleep Agenda 的投影 find/countDocuments；以及 admin hello。

# 对 /proc/[0-9]*/cmdline 按 argv 精确解析，仅统计 executable basename 以 mongod 开头、
# 且 --dbpath 精确等于仓库 .ema_dev/runtime/mongodb 的进程。

# 对当前 server JSONL 逐行解析，只输出固定日志标签及时间，不输出任意 metadata：
# Database service initialized / Global config loaded from database /
# Long term memory vector index failed / Actors restored / Server ready
```

### 8.2 脱敏点时证据与前次基线对账

- **Initialization：** 19:31:09 CST，HTTP 200；`needsInitialization=false`，`setupState.status=complete`，`setupState.detectedConfig=true`，`setupState.configPath=database:global_config`。
- **角色身份/revision：** Mongo 物理 actor 仍为 3，active actor 仍恰好 1；actor 1 仍是 `atori`、enabled、未删除，active revision 仍为 `char-dfaaf90d87f8af0a`。actor 2/3 仍 disabled/deleted，active revision 分别仍为 `char-02553795c2b330d7` / `char-9a082ebcac7ed5f1`。revision 总记录仍为 4（actor 1 的 v1 与 published v2、actor 2 v1、actor 3 v2）。未生成替代角色或 revision。
- **关键配置 presence：** `global_config` 仍恰好 1 条，`id=global`、version 1；access-token、default LLM、default Embedding、S3 production 字段 presence 均为 true。actor 1 personality 仍 1 条；actor 1 channel/Web Search 结构仍在，actor 2 仍仅 Web Search 结构存在，actor 3 两者仍不存在。未读取字段值或人格正文。
- **对话/记忆可访问性：** 对 actor 1 分别执行带安全投影的 `findOne`，conversations、conversation_messages、STM、LTM 均返回记录；计数仍为 **2 / 443 / 67 / 16**，与 13:07 基线相同。
- **world/life 可访问性：** actor 1 `actor_life_states`、world place、life activity 的安全投影均可读取。life state 仍为 `worldId=ema-default`、home=`home-bedroom`、current location=`home-living-room`，timezone/mood presence=true、current activity presence=false。world places/connections/discoveries 仍 **1/0/1**，home objects/life states **12/1**，life activities **2698**。
- **其余受保护计数：** Agenda 2731；relationship states/events 1/1；actor interests/web discoveries/share candidates 3/14/3；external bindings/model admission 2/1；users/user-own-actors 1/1；token usage 11697；S3 goals/S3 life activities 0/2698。均与上一基线相同。
- **作息/Agenda：** wake/sleep 仍恰好 5 条：actor 1 canonical recurring sleep/wake 各 1 条，cron 与 nextRunAt 仍为 `0 23 * * *` / `2026-07-27T15:00:00Z`、`0 7 * * *` / `2026-07-27T23:00:00Z`；另 3 条历史/一次性 wake 的 actor、disabled 与 `nextRunAt=null` 状态均未变化。failure-field 查询仍为 0，locked 均为空。这里不把 failure-field=0 推断为历史 wake 未失败。
- **Mongo 拓扑与唯一 writer：** `hello.setName=ema-single`、`isWritablePrimary=true`。唯一精确匹配固定 production dbPath 的 writer 是 PID `8002`；命令行为 `mongod-x64-ubuntu-8.2.1 --port 43237 --dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger --bind_ip 127.0.0.1 --noauth --replSet ema-single`，PGID/SID 均为 8002，cgroup 为 `ema-mongodb.service`，监听 `127.0.0.1:43237`。`lsof WiredTiger.wt` 仅显示 PID 8002。WiredTiger 三个标志文件存在、owner `letter:letter`、mode `0600`；展示体积 Mongo/Lance/workspace 为 **269M/428K/4.0K**。Mongo 展示体积相较 13:07 的 263M 增长不等于受保护记录计数下降。
- **Web PID/PGID 与可证明归属：** `ema-webui.service` 仍 active/running，MainPID/PGID/SID `63419/63419/63419`，Next listener PID `63490` 仍监听 `127.0.0.1:3000`；进程链、cwd、原启动参数、cgroup、`Restart=on-failure`、`KillMode=control-group`、90 秒 stop timeout 均与第 2 节一致。MainPID parent 是 user systemd PID 1799，进程 OS owner 是 `letter`；这只证明 **user systemd unit/OS 用户归属**，仍不能证明由 `ema_leader` 本轮亲自启动，故代理停止所有权判定仍为 **NO — ownership not proven**。
- **ready 与 vector 状态：** 当前启动日志文件未变化；脱敏复读再次观察到 10:13:41.893 Database service initialized、10:13:41.951 Global config loaded from database、10:13:41.982 LTM vector index failed、10:13:42.005 actors restored、10:13:42.295 server ready。故服务 ready 可证，但 LTM vector ready 不可证，失败阻断仍在。

### 8.3 上线建议与阻断（本窗口）

1. **可以把本节作为 sleep/wake P0 上线前身份与持久数据只读基线；不能据此宣称可立即执行停服。** 数据面相较 13:07 基线未发现身份、配置 presence、对话/记忆、world/life 或受保护计数下降。
2. **停服所有权仍是硬阻断：** `ema_leader` 不得 stop/kill 当前 Web PID、PGID 或 unit。必须先取得用户对 `systemctl --user stop ema-webui.service` 的明确授权，或交由可审计启动 owner 正常停止该 unit。Mongo 同理不得停止；持久性补丁若要求 Mongo restart/migration，必须另行授权并先做合规可恢复快照。
3. **LTM vector index failure 是上线后验收阻断项：** 可先上线不触碰数据的 sleep/wake P0 的前提是变更自身测试/审查均通过且授权停服已解决；但不得宣称“完整生产健康”或“持久性补丁上线完成”，直到新启动日志明确区分并核验 vector ready/failure，且 lifetime admission marker 处置符合幂等、有限 attempt 与不覆盖数据要求。
4. **更新后必须按第 7 节逐项对账：** 特别是角色 ID/name/revision、5 条 wake/sleep job、所有受保护计数、唯一 dbPath writer、真实 ready 链，以及 wake/sleep/provider attempt 理论上界；任何下降、替代角色、第二 writer、无限 retry/defer 或未授权 remediation 均应立即停止后续写入并报告。

## 9. Sleep/Wake P0 + persistence patch production rollout（2026-07-27 20:46–20:55 CST）

> 用户已明确授权仅以 `systemctl --user stop/start ema-webui.service` 正常重启。本窗口没有停止或 signal Mongo PID 8002，没有直接 kill Web 叶子 PID/PGID，没有手工触发 wake/provider，也没有执行 destructive remediation。所有 Mongo 检查仅为逻辑导出或只读查询；本文不记录 secret、natural key、attempt ID、人格、消息、记忆或活动正文。

### 9.1 紧邻上线基线与可恢复快照

- 20:46:01 CST：unit 仍 active/running，旧 MainPID/PGID/SID 为 `63419/63419/63419`，Next listener PID `63490` 监听 `127.0.0.1:3000`；Mongo PID `8002` 继续监听 `127.0.0.1:43237`，且是 `.ema_dev/runtime/mongodb/WiredTiger.wt` 唯一 holder。Initialization HTTP 200，`needsInitialization=false`、`status=complete`、`detectedConfig=true`、`configPath=database:global_config`。
- 20:49:43 CST 的紧邻 Mongo 点时基线与第 8 节一致：物理 actor 3、active 1；actor 1=`atori`、revision `char-dfaaf90d87f8af0a`、enabled；revision 总数 4；global config、default LLM/Embedding、S3、actor 1 personality/channel/Web Search presence 均在；wake/sleep Agenda 恰好 5 条；所有受保护计数与第 8 节相同。`actor_lifecycles` 在补丁启动前尚不存在。model admission 为 attempts 38（settled 38、success 35、failed 3）、60 秒窗口 0、leases 0。
- 新快照（未覆盖/未清理任何旧快照）：`.ema_dev/runtime/mongo-snapshots/sleep-wake-p0-rollout-2026-07-27T12-47-41-274Z`。目录与全部后代均 owner-only（目录 `0700`、文件 `0600`，owner `letter:letter`）。
- 快照包含 42 个集合的完整 Mongo canonical EJSON（20,528 documents）、全部 indexes EJSON、manifest；Mongo EJSON 12,721,905 bytes，SHA-256 `40adaf16c9ba3d1af201bd05d72fba41f321cc1eecccc69a38ff526d0e02383a`；indexes EJSON 16,016 bytes，SHA-256 `ed2708806235aeb205d82c174af309ec1a44a554209fac1f45468722571e95fd`。
- 同一快照包含 LanceDB 与 workspace 副本。LanceDB 54 files、tree SHA-256 `2b3e45752c0c45fbbcf707241c864e0b0dc7a9e34881fa3c86d5686a1cd59593`；workspace 0 files、tree SHA-256 `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945`。
- 逐文件重新计算并通过 Mongo/index SHA-256 与 Lance/workspace tree hash；manifest 可解析，Mongo/index EJSON 可由 BSON EJSON parser 读回且均含 42 个集合；权限扫描无 group/other 权限。该快照是服务持续写入期间的 sequential logical/live-file snapshot，不是跨 Mongo/Lance/workspace 原子快照；恢复时应导入全新空数据库/目录，不得覆盖现有 production。

### 9.2 正常 stop/start 与进程边界

- 20:49:57 CST 仅执行 `systemctl --user stop ema-webui.service`，20:49:59 返回。systemd journal 确认 `Stopping` → `Stopped`，旧 MainPID 以 143 退出，因此 unit 当时显示 failed/failed；未采取任何 kill/remediation。stop 后 MainPID=0，旧 cgroup 不存在，3000 listener 消失。
- stop 后 Mongo 未中断：PID 仍为 `8002`，43237 listener 正常，`WiredTiger.wt` 唯一 holder 仍为 PID 8002。
- 20:50:24 CST 仅执行 `systemctl --user start ema-webui.service`，返回 0；新 MainPID/PGID/SID `679620/679620/679620`，新 Next listener PID `679694`。最终 unit active/running、`Result=success`、`NRestarts=0`；3000 与 43237 均正常监听。

### 9.3 真实 ready、schema authority 与持久数据对账

- 新启动日志链：20:50:29.733 `Database service initialized`（仍为本机 Mongo 43237、`.ema_dev/runtime`、固定 LanceDB、`resetOnStart=false`）→ 20:50:29.907 `Global config loaded from database` → 20:50:29.982 `Actors restored` → actor 1 boot → 20:50:30.327 `Server ready`。Initialization 随后仍 HTTP 200、false/complete。
- actor 物理/active 仍为 **3/1**；actor 1 仍为 `id=1`、`atori`、enabled、revision `char-dfaaf90d87f8af0a`。actor 2/3 仍 disabled/deleted 且 revision 不变；revision 总数仍 4；关键 config/personality/channel/Web Search presence 不变。
- 新集合 `actor_lifecycles` 已由补丁幂等创建，含 `_id_` 与唯一 index `actorId_1 {actorId:1}`；恰好 1 条 authority，属于 actor 1，phase=`awake`、timezone=`Asia/Shanghai`、dayDate=`2026-07-27`、revision=1、boundary 为当日 07:00 CST wake。此状态与 20:50:30 actor boot 日志 `status=awake` 一致；没有手工触发 wake。
- 作息投影未复制或删除：canonical sleep/wake 各 1 条，仍为 `0 23 * * *` / `0 7 * * *`；原有 5 条 wake/sleep Agenda 全部保留，disabled/nextRunAt/failure/lock 状态未变，Agenda 总数仍 2731。
- 对话/记忆/world/life/config 均可读。最终相对 20:49:43 基线：conversations 2（±0）、messages 444（+1）、STM/LTM 67/16（±0）、LifeActivity/Agenda 2698/2731（±0）、world places/connections/discoveries 1/0/1、home objects/life states 12/1、relationships 1/1、interests/web discoveries/share candidates 3/14/3、external bindings/users/ownership 2/1/1、S3 goals/life activities 0/2698；均未下降。token usage 11697→11729（+32，持续运行增长）。
- Mongo `hello` 仍为 `ema-single` writable primary；精确 production dbpath 仅 PID 8002，`lsof WiredTiger.wt` 仅 PID 8002。WiredTiger 三标志文件均 `0600 letter:letter`；展示体积 Mongo/Lance/workspace 270M/428K/4.0K。

### 9.4 Vector 与 model admission 上界

- Vector **未 ready**：20:50:29.948 started，20:50:29.961 明确 failed，16 memories / indexed 0，原因仍为 natural-key lifetime budget exhausted。该失败发生在已有 embedding natural key 的 `maximumAttempts=1` 上界处；本文不记录 key 值。
- admission policy 未变：max concurrent 4、60 秒最多 60 attempts、lease 300 秒。最终稳定点 persisted attempts 74、settled 74、leases 0；其中 legacy 3、embedding 1、text 70。71 个 admission-marked natural keys 全部 `maximumAttempts=1` 且每个 observed count 恰好 1，未观察到同一 natural key 越界。
- attempts 相对上线前 38 增至 74（+36）。20:52:14 中间点曾观察到 attempts 63、unsettled/leases 2、60 秒窗口 8，均在 max concurrent 4/window cap 60 内；最终归零。持续运行日志显示 background activity 请求，因此不能把全部 +36 归因于 boot；但 boot 没有对角色数直接产生无界同步调用，也未观察 wake/sleep retry storm。未手工调用 provider。

### 9.5 验证与上线判定

- 聚焦测试：`pnpm --filter ema test --run src/db/tests/actor_lifecycle.spec.ts src/actor/tests/actor_group_lifecycle.spec.ts src/actor/tests/actor_boot_init.spec.ts src/scheduler/tests/actor_job.spec.ts`，4 files / 69 tests 全部通过（20:54:49 CST，exit 0）。
- **Sleep/Wake P0 + lifecycle persistence rollout：GO。** 正常 unit stop/start、真实 ready、authority collection/index/actor 1 state、身份/作息/5 条 Agenda、受保护计数及唯一 Mongo writer 均通过。
- **完整 vector health：NO-GO / 已知限制。** LTM vector projection 仍明确失败，故不得宣称“完整生产健康”。没有执行未经授权的 marker remediation；应由后续独立任务以幂等、默认 dry-run、无关记录不变证明处理。
