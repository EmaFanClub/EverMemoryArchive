# atori 事故更新、定向数据修复与真实验收报告

- **执行时间：** 2026-07-24 CST
- **范围：** actor 1（`atori`）、固定 `.ema_dev/runtime`、既有 Next/Mongo 服务
- **安全边界：** 未停止、杀死或重启任何既有进程；未启动第二个 EMA/Mongo writer；未删除聊天或记忆；未覆盖、切换或重建 runtime；未使用数据库覆盖方式恢复住宅位置；报告不含聊天正文、memory 正文、密钥或 token。

## 1. 恢复点与运行环境

- 既有恢复点 `.ema_dev/runtime/mongo-snapshots/atori-incident-preupdate-2026-07-24T22-27-00.json` 重新计算 SHA-256 为 `f96b134e65e4e7c1c71e09cba2f5a485e29fd5fbd90400130d275f64ee908337`，与批准值一致；未修改该文件。
- 唯一 mongod PID 仍为 `773626`，监听 `127.0.0.1:43237`，命令行明确使用 `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb`、`wiredTiger`；`WiredTiger` 文件存在。
- 既有 Next 仍监听 `127.0.0.1:3000`；没有启动临时服务。
- `GET /api/v1beta1/initialization` 实测 HTTP 200，`needsInitialization: false`、setup `complete`、`detectedConfig: true`。
- 既有服务日志实测包含 `Global config loaded from database`、`Actors restored`、`Server ready`，以及 Lance `state: ready`（表 `gemini_embedding_2_3072`、3072 维）。

## 2. 根因与代码/数据修复

### 根因

事故遗留的短期记忆派生记录把 remediation 自然键误写进日期字段，使 activity/day 的 `date` 不满足各 kind 的 canonical 日期约束；旧记录又会进入 prompt/rollup 的日期解析路径。id 23 还与既有 canonical day bucket（id 22）落在同一天，不能直接改为同 kind/day，否则会违反 `(actorId, kind, date)` 唯一索引。此前缺少正式、actor-scoped、默认 dry-run、人工精确选择且保留审计的日期修复脚本。

### 代码防护

- 现有更新将非法日期记录从 prompt/rollup 隔离，并提供 kind 日期校验/格式化。
- 新增正式运维脚本 `packages/ema/scripts.remediate-memory-dates.mjs`：
  - 强制显式 `--actor`；默认 dry-run；apply 强制 `--select`；
  - 验证 mongod lock、进程命令行和固定 dbpath 后才连接既有 Mongo；
  - 不读取或输出正文；只修改选中记录；原 document/id/createdAt 保留；追加 `dateRemediationAudit`；
  - 对已存在 canonical rollup bucket 的冲突记录，保留为同日 activity，而不是覆盖、合并或删除既有 day；
  - 修复后再次 dry-run 得到零 proposal，具备幂等收敛证据。
- 住宅并发检查发现同一时刻重复 inspect 的第二个调用可能因短锁竞争失败；在 `packages/ema/src/db/drivers/mongo.life_world.ts` 增加最多四次、每次 10 ms、且不放宽 actor/world/location/fence 条件的有界串行等待。没有递归或无界重试。

## 3. 日期 remediation：dry-run、人工选择、apply 与幂等

隔离 fixture 自测通过：只扫描 actor 1，id 20/id 23 提案，id 24 month `2026-07` 不提案，actor 2 fixture 不变。

### 首次真实 dry-run（仅元数据）

| proposal ID | natural key | actor | source id | kind | 当前 date | 建议 date | action |
|---|---|---:|---:|---|---|---|---|
| `0144e7dec945bdd16419` | `short-memory-date-v1:1:20:activity:2026-07-24` | 1 | 20 | activity | remediation 非 canonical 键 | `2026-07-24` | canonicalize with audit |
| `6500b833bafc158d8735` | `short-memory-date-v1:1:23:day:2026-07-24` | 1 | 23 | day | remediation 非 canonical 键 | `2026-07-24` | canonicalize with audit |

人工核对后只选择 id 20/id 23。首个 apply 原子成功修复 id 20；随后 id 23 被 Mongo 唯一索引安全拒绝，因为同日 day id 22 已存在。没有覆盖或删除 id 22/id 23。脚本随即按唯一索引事实修正 proposal：

| proposal ID | natural key | actor | source id | 原 kind | 修复后 kind/date | 理由 |
|---|---|---:|---:|---|---|---|
| `3855f97586cbb3ad0982` | `short-memory-date-v1:1:23:activity:2026-07-24` | 1 | 23 | day | activity / `2026-07-24` | 保留派生记录并避免覆盖既有 canonical day bucket |

再次人工核对后只 apply 该 id 23 proposal，结果 `selected=1, modified=1, auditAppended=1`。最终：

- id 20：document/id/createdAt/processed 状态保留，kind activity、date `2026-07-24`，审计数组 1 条且自然键匹配。
- id 23：document/id/createdAt 保留，转换为 activity、date `2026-07-24`，审计数组 1 条且记录原 kind/date 与新 kind/date；没有删除正文。
- id 24：保持 month / `2026-07`，无 remediation audit。
- actor 1 非 canonical date 计数为 0。
- apply 后连续两次真实 dry-run 均为 `proposalCount: 0`；未重复追加审计。
- 本次是短期记忆 metadata 修复，没有新增长期向量写入；apply 前后均观察到既有 Lance ready 日志，专项 Lance/remediation 测试覆盖 ready/fail-closed/healing 路径并通过。

## 4. 更新前后数据不变性

更新前基线采集于本轮真实写入前；更新后在两轮 Web 消息入队后采集。服务仍运行，因此 token usage records 的自然追加单独说明。

| 数据 | 更新前 | 更新后 | 结论 |
|---|---:|---:|---|
| actors | 2 | 2 | 不变 |
| roles | 1 | 1 | 不变 |
| conversations（actor 1 / actor 2） | 2 / 0 | 2 / 0 | 不变，使用既有专用 Web conversation |
| messages（actor 1 / actor 2） | 331 / 0 | 334 / 0 | +3；一次初始错误 session 请求未写入，两个正式测试输入入队；另有一次运行态自然消息追加；未删除 |
| short memories（actor 1 / actor 2） | 24 / 0 | 24 / 0 | 不变，仅 metadata 定向修复 |
| long memories（actor 1 / actor 2） | 10 / 0 | 10 / 0 | 不变 |
| home objects（actor 1 / actor 2） | 12 / 0 | 12 / 0 | 不变 |
| world places（actor 1 / actor 2） | 1 / 0 | 1 / 0 | 不变 |
| life activities（actor 1 / actor 2） | 2687 / 0 | 2687 / 0 | 未创建 schedule/explore |
| Agenda jobs | 2699 | 2699 | 未创建任务 |
| token usage records（actor 1 / actor 2） | 11044 / 0 | 11056 / 0 | +12 运行态计量记录；汇总 token 数值 delta 见聊天验收 |

Actor 身份保持：actor 1 id 1、role 1、名称 `atori`、enabled、active revision `char-dfaaf90d87f8af0a`；actor 2 id 2 仍 disabled/deleted。actor 2 的 actor、short/long memory、home、life-state 元数据哈希前后逐项完全一致。

配置 presence 实测：global config、access-token 字段、默认 LLM、默认 Embedding、actor 1 personality、character revision、actor Web Search、channel/QQ/WeChat 及 2 条 external identity binding 均存在；未输出配置值。actor 1 继续使用全局默认 LLM。

## 5. 无模型真实住宅验收

通过正式 `LifeController` 与 `MongoLifeWorldDB` 能力连接既有 Mongo（未启动 Server/scheduler/writer）：

1. `listHome(1)`：4 个房间、12 件家具，当前位置 `home-bedroom`。
2. 使用正式 `moveHome` 移动到 `home-living-room`；两个相同时间戳并发/重复 move 均返回并持久化同一目标。
3. 在当前客厅使用正式 `inspectHomeObject` 检查家具；`observedAt` 在 Mongo 持久化。
4. 使用正式 `moveHome` 恢复原位置 `home-bedroom`，没有 DB 覆盖回滚；最终当前位置实测为原卧室。
5. 对衣柜执行重复/并发正式 open inspect：最终 `position=open`、`contentsKnowledge=unknown`，`observedContents` 不存在；没有宣称为空或虚构内容。
6. actor 2 life state/home objects 前后相等。

## 6. 两轮真实聊天行为验收

- 认证通过 WebUI 正式 session cookie 完成；token 仅由注入环境变量提交，未写入报告。曾先误用非 canonical session 获得 HTTP 404，未写消息；随后改用正式 `web-chat-1`，不属于认证/provider 错误。
- 最多两轮已执行：两次 `POST /api/v1beta1/actors/1/conversations/web-chat-1/messages` 均 HTTP 200，并分别持久化用户消息 id 332、334；没有 QQ 写入。
- 两轮后活动仍 2687、Agenda 仍 2699，证明没有创建 life schedule/explore；日志中无 `Invalid time string`，无 401/403/订阅/API-key 错误，无工具递归。
- 模型执行 admission 在窗口内观察到 8 条 attempts、0 leases；数量有界。token usage HTTP 汇总两轮前后 delta：cache-read 0、cache-write 0、output 0、total 0。
- **未通过项（不得夸大）：** 等待并读取正式 history 后，只观察到两条用户输入入队，没有观察到本轮 actor 回复；新增服务日志只有 enqueue/调度元数据，没有观察到 home-navigation skill 或 `list_home` 工具执行。因此不能声称回复使用了住宅 skill、优先一次 `list_home`，也不能评价不存在的回复是否虚构衣柜内容。达到“两轮最多”边界后未继续重试。

## 7. 验证命令与结果

- `node packages/ema/scripts.remediate-memory-dates.mjs --self-test`：通过。
- 真实 actor 1 remediation：dry-run → 精确选择 apply → 两次 dry-run 0 proposals。
- `npx vitest run packages/ema/src/db/drivers/tests/mongo.life_world.spec.ts packages/ema/src/skills/home-navigation-skill/tests/index.spec.ts`：2 files、29 tests 全通过。
- `npx vitest run packages/ema/src/memory/tests/remediation.spec.ts packages/ema/src/memory/tests/utils.spec.ts packages/ema/src/db/drivers/tests/lance.long_term_memory.spec.ts`：3 files、22 tests 全通过。
- `npx tsc -p packages/ema/tsconfig.json --noEmit`：通过。
- `git diff --check`：通过。

## 8. 限制与结论

真实 actor1 日期数据修复、审计保留、幂等、住宅持久化、原位置正式恢复、actor/config/消息/记忆/world/home/Mongo/Lance/initialization 核验均完成。唯一未完成的验收结论是“真实聊天产生 actor 回复并实际调用 home-navigation/list_home”：两轮请求虽成功入队，但在观察窗口内没有 actor 回复或工具证据。依照最多两轮和禁止无限重试要求，停止追加消息；后续应由服务 owner 检查既有 actor foreground queue/worker 消费为何未处理这两条 Web 输入，不能通过启动第二 runtime 或重启他人服务规避。
