# atori 事故修复前运维基线与恢复快照

- **只读基线时点：** 2026-07-24 22:24–22:27 CST；Mongo 数据点时视图来自快照创建与随后直读核验。
- **范围：** 固定开发目录 `.ema_dev/runtime`；MongoDB 数据库 `ema`。
- **安全边界：** 未重启、停止或杀死任何进程；未启动第二个 Mongo/EMA writer；未修改任何业务记录；未删除、清空、重建或覆盖 `.ema_dev/runtime`。唯一新增持久产物是恢复快照与本报告。
- **保密：** 本报告不含聊天/记忆正文、角色 prompt、Token、密钥或 provider endpoint。快照含完整私密数据，必须按 `0600` 受控本机保存。
- **并发提示：** 服务仍在运行，以下计数是点时基线；后续自然追加不应被误判为本次只读操作写入。

## 1. 服务健康与固定持久路径

- `GET http://127.0.0.1:3000/api/v1beta1/initialization` 两次实测均为 **HTTP 200**：
  - `needsInitialization: false`
  - `setupState.status: complete`
  - `setupState.detectedConfig: true`
- 既有监听保持不变：Next `127.0.0.1:3000`；MongoDB `127.0.0.1:43237`。
- 既有 Mongo PID `773626` 命令行实测包含：
  - `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb`
  - `--storageEngine wiredTiger --port 43237 --bind_ip 127.0.0.1 --noauth`
- `.ema_dev/runtime/mongodb/WiredTiger`、`WiredTiger.wt` 存在，mode 均为 `0600`；Mongo 目录约 **225 MiB**。
- LanceDB：`.ema_dev/runtime/lancedb`（存在，约 **276 KiB**）；角色 workspace：`.ema_dev/runtime/workspace`（存在）。
- 当前 server 日志 `2026-07-24_18-12-10-251.jsonl` 实测存在完整恢复链：`Database service initialized`、`Global config loaded from database`、`Actors restored`、`Server ready`；日志中的 `dataRoot` 与 LanceDB 均指向固定 `.ema_dev/runtime`。
- 未带认证访问 `/api/v1beta1/health` 返回 HTTP 401，符合受保护端点行为；本报告不读取或输出访问令牌，以 initialization、监听、Mongo 直连及 ready 日志作为健康证据。

## 2. Actor IDs、身份与状态

Mongo 共 **2** 条 actor、**1** 条 role、**3** 条 character blueprint revision：

| actor id | canonical/role name | enabled | 删除状态 | role id | active revision | revision 存在 | personality |
|---:|---|---:|---|---:|---|---:|---:|
| 1 | `atori` | true | 未删除 | 1 | `char-dfaaf90d87f8af0a` | 是 | 是 |
| 2 | 无可用 canonical/role name | false | 已删除（`deletedAt` 存在） | 2（role 缺失） | `char-02553795c2b330d7` | 是 | 否 |

> 删除状态按 `deletedAt` presence 判定；未读取或记录 blueprint/prompt 正文。

## 3. Conversations / messages 与 memories

| 数据 | 总数 | actor 1 | actor 2 |
|---|---:|---:|---:|
| conversations | 2 | 2 | 0 |
| conversation messages | 330 | 330 | 0 |
| short-term memories | 24 | 24 | 0 |
| long-term memories | 10 | 10 | 0 |

- short-term kind：activity **20**、day **3**、month **1**。
- long-term index 元数据计数：`过往事件/owner` **7**、`经验方法/general` **2**、`人物画像/owner` **1**。
- 全程未输出任何消息或记忆正文。

### 非法 date 事故记录（仅元数据）

按当前 canonical date 约束（activity/day=`YYYY-MM-DD`、month=`YYYY-MM`、year=`YYYY`）发现 **2** 条非法 date：

| id | actor | kind | date（元数据） | createdAt | updatedAt | processed | source metadata |
|---:|---:|---|---|---:|---:|---:|---|
| 20 | 1 | activity | `remediation:93e30b17d3d259ef04c1` | 1784900553829 | 1784901307954 | 是 | sourceType/sourceId 均缺失 |
| 23 | 1 | day | `remediation:93e30b17d3d259ef04c1` | 1784901307954 | 1784901307954 | 否 | sourceType/sourceId 均缺失 |

未读取、复制或输出这两条记录的 `memory` 正文，亦未执行纠偏。

## 4. Home objects、current location 与 world

actor 1 life state：

- world id `ema-default`；timezone `Asia/Shanghai`
- home location `home-bedroom`；current location `home-bedroom`
- current activity id：无；running activity：0
- mood 字段存在；recent completed activity ids：0

Home objects 共 **12**（均属 actor 1 / `ema-default`）：

- location：`home-bedroom` 4、`home-living-room` 3、`home-kitchen` 3、`home-balcony` 2。
- kind：furniture 3、appliance 2、shelf 2、wardrobe/cupboard/desk/drawer/table 各 1。
- 已核验对象 ID 连续为 1–12，objectKey 唯一；涉及卧室、客厅、厨房、阳台的床、衣柜、床头柜、书桌、沙发、书架、茶几、冰箱、橱柜、灶台、花架、藤椅。这里只记录标识性元数据，不含 description/interaction 正文。
- world places **1**、connections **0**、place discoveries **1**。

## 5. Activities / jobs / model admission 事故态

### Activities

- 总数 **2687**，均属 actor 1。
- status：cancelled **2679**、planned **8**、running **0**、completed **0**。
- type：explore **2679**、bake/clean/garden/read 各 **2**。
- `needsAttentionAt` 存在 **2681**；`autoRetryDisabled: true` **2681**；最大 `attemptCount` **44**。

### Agenda jobs

- 总数 **2699**；disabled **2678**；locked **0**；`nextRunAt` 存在 **2**。
- name：`actor_background` **2691**、`actor_foreground` **8**；type 均为 `normal`。

### Model execution admission

- singleton `global` 存在；policy version **1**。
- `manualPaused: false`；`maxConcurrent: 4`；`maxAttemptsPerWindow: 60`；window **60000 ms**；lease **300000 ms**。
- 连续失败阈值 **8**；失败率阈值 **0.5** / 最少样本 **20**；circuit cooldown **300000 ms**。
- 点时 state：leases **0**、window attempts **10**、consecutive failures **0**。

> 事故证据：活动/Agenda 呈显著增殖，且绝大多数已 cancelled/disabled 或 needs-attention；本次仅记录，没有修改、清理或重排。

## 6. 配置 presence（仅存在性）

### 全局

| 项目 | presence |
|---|---:|
| singleton global config | 是 |
| access token 字段（非空） | 是 |
| default LLM | 是 |
| default Embedding | 是 |
| 全局 Web Search | 否 |
| 全局 channel config | 否 |
| external identity bindings | 是（2 条） |
| model execution admission | 是（1 条） |

### Actor 1 / atori

| 项目 | presence |
|---|---:|
| personality | 是 |
| actor-specific LLM | 否（使用全局默认） |
| actor-specific Web Search | 是 |
| channel / QQ / WeChat config | 是 / 是 / 是 |

actor 2 已删除且禁用：actor-specific Web Search 存在；personality、channel、QQ、WeChat 均不存在。

## 7. 新恢复快照与完整性验证

通过仓库 `DBService.snapshot(name, extraCollections)` 安全 API 创建，`extraCollections` 取 Mongo 当时实际集合列表，使恢复点覆盖所有实际集合（包括 Agenda 与 scheduler projection 集合）：

- **路径：** `.ema_dev/runtime/mongo-snapshots/atori-incident-preupdate-2026-07-24T22-27-00.json`
- **绝对路径：** `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongo-snapshots/atori-incident-preupdate-2026-07-24T22-27-00.json`
- **大小：** 9,224,206 bytes
- **owner/group：** `letter:letter`
- **mode：** `0600`
- **SHA-256：** `f96b134e65e4e7c1c71e09cba2f5a485e29fd5fbd90400130d275f64ee908337`
- **BSON EJSON：** 使用项目 MongoDB BSON `EJSON.parse` 实测重新解析成功（canonical/non-relaxed Extended JSON）。
- **覆盖：** 29 个集合；快照内关键计数为 actors 2、roles 1、conversations 2、messages 330、short memories 24、long memories 10、home objects 12、life activities 2687、agenda 2699、model admission 1。
- **写入方式：** 项目 `RealFs.write` 同目录临时文件 + 原子 rename；创建进程 umask `0077`，随后复核 mode `0600`。

### 恢复安全说明（未执行恢复）

仓库 `restoreFromSnapshot` 会对快照列出的集合先清空后插入。因此只能由服务所有者在批准窗口中，在**完全为空的新隔离持久 Mongo 数据目录**上验证恢复；不得对当前非空 `.ema_dev/runtime/mongodb` 导入，不得让两个 mongod 指向同一 dbpath，不得覆盖或删除原 runtime。恢复前必须复核上述 SHA-256，恢复后逐项对比本报告中的 actor、配置、对话/记忆、home/world、activity/jobs/admission 与 initialization。

## 8. 更新后最小不变性对比键

1. initialization 仍为 false/complete；server ready；Mongo 仍使用固定 WiredTiger dbpath。
2. actor 1 仍为 enabled 的 `atori` / role 1；actor 2 删除与禁用状态不被无关改变；revision 连续性保持。
3. 配置与 external identity binding presence 不丢失；不得输出密钥值。
4. conversations/messages、short/long memories 可访问且无非预期减少；非法 date 的处置必须默认 dry-run、幂等并仅修改已审批目标。
5. home objects 12、home/current location、world 状态保持；与事故修复无关的 world 数据不得改变。
6. activities、Agenda jobs 与 admission 必须按修复设计有界收敛；任何真实 remediation apply 前需隔离 fixture、默认 dry-run、幂等复跑和无关记录不变证明。
