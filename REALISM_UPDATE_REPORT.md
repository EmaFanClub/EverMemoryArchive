# Atori 具身真实感安全迁移：更新报告

- **执行时点：** 2026-07-24 21:37–21:43 CST
- **对象：** actor 1 / `atori`；固定运行目录 `.ema_dev/runtime`
- **恢复基准：** `.ema_dev/runtime/mongo-snapshots/pre-realism-atori-correction-2026-07-24T20-25-00.json`；实测 SHA-256 `ee3f3f0da822a0559b08e62dc224c2fe510849b19480768f373ab45ad90c1c47`
- **安全边界：** 未停止或重启进程，未启动第二个 Mongo writer，未删除/清空/替换运行目录，未删除聊天或记忆，未修改 actor 2。本报告不含密钥、Token、聊天原文、记忆原文或角色提示词。

## 1. 发布前门禁

- 当前代码定向测试：5 个文件、61 项测试全部通过（memory remediation、character、Mongo life/world、world/home、dynamic place）。
- `pnpm --filter ema build`（TypeScript）迁移前和迁移后均通过。
- 现有服务 `GET /api/v1beta1/settings/global` 实测 Lance index：`state=ready`，8/8 条长期记忆已索引。
- actor 1 effective embodiment 实测为 `embodied`。

## 2. Remediation dry-run 与 apply

Dry-run 仅输出以下元数据，人工检查命中记录的结构特征后确认不是条件句、引文或已有纠偏文本，选择唯一 proposal：

| source | id | reason | proposalId | 选择 |
|---|---:|---|---|---:|
| short-term | 18 | `unsupported_absence_inference` | `93e30b17d3d259ef04c1` | 是 |

- 首次 apply：proposed 1、selected 1、appended 1、alreadyApplied 0。
- 同 proposal ID 复跑：appended 0、alreadyApplied 1；correction 自然键记录仍精确为 1 条。
- 原 source short memory 18 与快照逐字段一致并保留；actor 1 原长期记忆 8 条全部保留；未删除任何原记忆。
- 精确追加校验通过：correction 的 source storage/id/policyVersion、自然键、固定纠偏正文均与 proposal 定义完全一致（报告不披露正文）。

## 3. Character revision

- 基于当前 role 1 新建并发布 revision `char-dfaaf90d87f8af0a`：schemaVersion 2，effective/persisted embodiment `embodied`。
- 新 revision 的 `supersedesRevisionId` 为旧 revision `char-6032eeac6b6e605b`；actor 1 active revision 已前向切换。
- 旧 schemaVersion 1 revision 仍为已发布记录；共保留 2 条 actor 1 revisions。
- role 1 与 personality 1 均与前置快照逐字段一致；未原地改写旧 revision。
- 整体迁移复跑仍为同 revision ID、2 条 revisions，未生成重复 revision。

## 4. Home 与 world place

- 通过 `MongoLifeWorldDB.upsertHomeObject` 的 insert-only 自然键路径写入默认家具 12 件；复跑仍为 12 件。
- 衣柜 `bedroom-wardrobe`：`position=closed`、`contentsKnowledge=unknown`，未虚构柜内物品。
- actor 1 的 world/home/current location 保持 `ema-default` / `home-bedroom` / `home-bedroom`，与前置快照一致。
- 既有 world place id 1 安全补全为 `importance=ordinary`、`visitCount=0`、`detailLevel=outline`、`details=[]`。
- place id 和 visitCount 均保持不变；没有增加访问次数、访问时间或声称发生访问。

## 5. 更新后真实证据

### 服务与持久化

- `GET http://127.0.0.1:3000/api/v1beta1/initialization`：HTTP 200，`needsInitialization=false`，setup `complete`，detectedConfig true。
- 认证后的 global settings 和 actors API 均 HTTP 200；服务仍报告 Lance `ready`、8/8 已索引。
- 现有 Next 服务仍监听 `127.0.0.1:3000`；现有 Mongo PID 773626 仍监听 `127.0.0.1:43237`。
- Mongo 命令行仍为 `--dbpath .../.ema_dev/runtime/mongodb --storageEngine wiredTiger`；`WiredTiger` 与 `WiredTiger.wt` 均存在。
- 现有 2026-07-24 服务日志实测包含：Database service initialized（dataRoot/Lance 路径均为固定 runtime）、Global config loaded、Actors restored、Server ready。

### 身份与配置不变性

| 项目 | 前置基线 | 更新后 |
|---|---:|---:|
| actors 总数 | 2 | 2 |
| active actors | 1 | 1 |
| actor 1 | atori，enabled，未删除 | 不变 |
| actor 2 | 苍星怜，disabled，已删除 | 逐字段与快照一致 |
| roles | 1 | 1 |
| global/access/default LLM/default Embedding presence | 有 | 有；global config 逐字段一致 |
| actor 1 personality/Web Search/channel/QQ/WeChat presence | 有 | 均有；personality 逐字段一致 |
| external identity bindings | 2 | 2 |

### 对话、记忆及世界计数

运行服务在基线后继续产生数据，因此使用“不减少 + 指定纠偏精确一次”校验：

| 项目 | 前置基线 | apply 前点时 | 更新后 |
|---|---:|---:|---:|
| conversations | 2 | 2 | 2 |
| messages | 297 | 322 | 322 |
| actor 1 short memories | 18（全库基线） | 19 | 20（仅追加 1 条纠偏） |
| actor 1 long memories | 8 | 8 | 8 |
| 指定 correction | 0 | 0 | 1 |
| home objects | 0 | 0 | 12 |
| actor 1 revisions | 1 | 1 | 2 |

## 6. 限制

- 运行中的服务在快照后、迁移前自行追加了消息和一条 short memory；因此短期记忆的“前置基线 18”是全库快照点时值，而 apply 前真实 actor 1 值为 19。验证依据是原记录逐项保留、计数不减少、指定自然键只追加一次。
- 本次 correction 只命中 short-term proposal；没有 long-term proposal，因此没有触发 provider/Embedding 写调用，亦无 401/403。
- 未执行恢复演练；恢复快照只用于只读对比，且未被修改。
