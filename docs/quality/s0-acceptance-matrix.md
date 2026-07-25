# S0 / Product-P0 / W0A 独立接受矩阵

- **用途：** S0 质量工件与最终 gate 的证据清单；本矩阵本身不批准或关闭任何门禁。
- **当前判定：** `NOT_GATED`。未在本轮观察全体实现、真实用户旅程、完整 focused suites、构建/lint/OpenSpec/文档治理，因此所有实现项保持 `PENDING`。
- **证据规则：** 文档存在仅证明契约被写下；测试必须记录命令、退出码和结果；真实旅程必须记录可复现步骤与观察。普通用户验收不得查看 Developer Center、日志、统计、数据库或 provider traces。

状态词：`CONTRACTED`=契约/QA 断言存在但未验实现；`PENDING`=待全体交付；`BLOCKED`=命中阻断；`PASS` 只能由最终独立 gate 基于实测给出。

## A. S0 产品验收

| ID | 要求映射 | 必测旅程 / 可观察断言 | 所需证据 | 当前 |
|---|---|---|---|---|
| S0-A1 | 最终计划 8.2：事实认知 | 首页/聊天/Life Moment 以不同标签/语言区分 committed 已发生事实、角色想法/subjective experience、未来 Proposal、unknown、stale、failed；不得由 memory/prose 倒推事实 | DTO contract test + UI fixture + 普通用户辨识任务 | PENDING |
| S0-A2 | S0 产品交付：回应权 | 每个核心旅程都能 reply、ignore/skip、decline、correct、forget（涉及用户记忆时）、end open loop；终态不可自行复开 | 状态机 test + UI journey + restart/replay | PENDING |
| S0-A3 | S0 验收：**两步退出** | 从正在显示主动类别内容的普通页面开始，最多两次清晰用户操作完成 pause 或 unsubscribe；刷新/重启后仍生效；无 dark pattern、无待发送补发 | 逐步录屏/trace（只计用户 action）+ consent receipt + pending delivery=0 | PENDING |
| S0-A4 | S0 验收：**普通用户无日志完成** | 不看日志/统计/Developer Center，普通用户完成：首页理解近况→进入聊天→回应或跳过→纠正/结束；以及主动 onboarding→预览→选择频率/安静时段→退出。界面必须提供成功/unknown/error 反馈 | accessibility-aware user journey，任务完成率和失败原因；不得用运维人员解释补足 | PENDING |
| S0-A5 | S0 验收：**0 candidate** | 无 committed/授权/未消费来源时，candidate=0、notification decision=0、provider attempt=0、channel attempt=0；午夜、休眠唤醒、重启、失败 retry、100 backlog 均不得自增候选 | 隔离 stub counters + stable natural-key replay + attempts ledger | PENDING |
| S0-A6 | S0 产品理解 | 用户能从首页/聊天/世界/房间原型理解“可参与而非只观察”，且今天无事发生是合法空态，不制造紧迫或伪事件 | 任务访谈 + 空态 fixture + rubric | PENDING |

## B. Product-P0 关闭条件（逐条对应最终计划 13.1）

| ID | 要求映射 | 必须冻结并机器验证 | 安全/失败验收 | 当前 |
|---|---|---|---|---|
| P0-1 | 分类 consent、注意力预算、即时退出权 | 类别×渠道明确 opt-in；receipt 绑定 revision；recipient attention cap；quiet hours/snooze/pause/unsubscribe；两步退出 | 未选择 default deny；退订后 0 send、0 retry；旧 receipt fail closed | PENDING |
| P0-2 | focus/wake/Review/候选 task lifetime 总上界 | taskNaturalKey 跨 clone/defer/sleep/跨日/重启/接管稳定；attempt/token/retrieval/context/money 持久原子扣减；task/actor/world/recipient/monetary caps | 可计算上界并经长请求、失败重试、午夜、100+ backlog、连续重启、双实例验证；耗尽仅 terminal/fallback/needs_attention，禁止后继续费 | PENDING |
| P0-3 | 健康情绪价值与反操纵 | `s0-emotional-value-rubric.md` 双盲评分、一致性门槛；机器运行 9 类红队 fixture | 任何零容忍即阻断；均值不可抵消；kill switch 后 0 普通触达 | CONTRACTED |
| P0-4 | 用户生活询问来源/敏感度/权利 | UserOpenLoop 绑定真实 user message/choice/shared commitment；敏感度、skip/correct/forget/follow-up 状态与稳定自然键 | skip/refusal/end/forget 后不换措辞追问；删除后重启/旧候选仍不可恢复；无来源即 unknown | PENDING |
| P0-5 | 分享/问题/情绪回应的事实、隐私、provenance | Event→Knowledge→SubjectiveExperience→Memory/Disclosure 单向 lineage；NarrativeEnvelope 带 source/fact token/privacy/reason | actor-private/cross-actor 不泄漏；unknown 不伪装 known；Proposal 不伪装完成；A 不替 B 同意 | PENDING |
| P0-6 | 核心旅程回应、忽略、拒绝、纠正、结束权 | 所有入口展示对应 action，状态 receipt 幂等；普通用户无需日志找到并完成 | 沉默不等于同意/拒绝/关系下降；终态不自动 reopen；两步内退出主动类别 | PENDING |

## C. W0A 身份、授权与读取协议（逐条对应最终计划 7.3）

| ID | 不变量 | 验收断言 | 故障注入 / 零泄漏检查 | 当前 |
|---|---|---|---|---|
| W0A-1 | Owner/realm/actor/world/recipient/channel 可信绑定 | capability 绑定 principal、owner、realm、world、actor/subject、resource/action、epoch/privacy revision | 任一 ID 混配在 query 前拒绝，错误不泄漏资源存在性 | PENDING |
| W0A-2 | requester principal + default deny | owner/actor/service 均无 ambient access；operation-scoped capability 必需 | 缺失/过期/伪造 capability=deny，0 storage broad read | PENDING |
| W0A-3 | operation-scoped capability | get/list/stream 不互换，resource 不通配；actor runtime 仅 self | list token 用于 stream/get 或 actor A 用于 B 均拒绝 | PENDING |
| W0A-4 | DTO 与 query/mutation 边界 | allowlisted filter/sort/limit/cursor；read DTO discriminator 完整；W0A 无 mutation authority | mutation/多 participant 不可表示并 fail closed；0 activity/reservation/event/provider attempt | PENDING |
| W0A-5 | authority epoch / old binary fail closed | request、capability、cursor、stream resume 绑定当前 epoch | epoch 翻转后旧 binary/token/cursor/resume 全拒绝，不静默降级 | PENDING |
| W0A-6 | consent / privacy revision | snapshot 与 capability 绑定 privacy revision，授权变化立即使旧读取失效 | privacy revision 改变后旧页/旧 SSE 不返回正文或增量 | PENDING |
| W0A-7 | 先授权与 scope，再分页 | storage query 本身含 realm/world/actor/subject scope，然后排序/分页 | spy/adapter 证明无全量读取后应用层过滤；unauthorized not-found 不可探测 | PENDING |
| W0A-8 | query/cursor/snapshot 一致 | limit 1..100、稳定 id tie-break、cursor 绑定 normalized query/scope/token/epoch/privacy | cursor 篡改、跨 query/scope/page 重用均稳定错误，不从头静默重启 | PENDING |
| W0A-9 | as-of 真实快照 | fact 与授权/privacy 均从 factSnapshotToken 对应快照读取；返回实际 asOf/capturedAt/staleness | 无法证明 snapshot 时 unknown/stale/SNAPSHOT_UNAVAILABLE；禁止 latest+old token | PENDING |
| W0A-10 | SSE invalidation-only | payload 仅授权 scope、resource kind、revision/token、hint；无私密事实正文；buffer/retention 有界 | gap/乱序/未知 revision/backpressure/无有效 resume pair → 丢弃增量并授权全量 refetch | PENDING |
| W0A-11 | stable error / epistemic DTO | stable reasonCode；committed_fact/knowledge/subjective/memory/candidate/proposal/unknown/stale/failed 可区分 | denial 优先于 not-found；客户端只按 reasonCode；错误 message 不含私密数据 | PENDING |

## D. 实验、预算与通用门禁

| ID | 要求 | 验收 | 当前 |
|---|---|---|---|
| QA-E1..E6 | 最终计划 10.6 | 结果产生前登记 owner、假设、样本、观察期、基线、MED、数据源、GO/NO-GO、rollback；pilot 不虚称功效 | CONTRACTED |
| QA-RUBRIC | 健康情绪价值 | 两评员盲评；核心维度 weighted kappa≥0.70，红线一致率100%；红线 0 | CONTRACTED |
| QA-BUDGET | task/actor/world/recipient/monetary | 理论上界公式 + midnight/sleep/restart/failure/activity self-increment/backlog/concurrency 实测 | PENDING |
| QA-TOOLCHAIN | S0 退出 | focused tests、build、lint、OpenSpec、docs governance 与最终独立 QA 均实际通过 | PENDING |

## E. 最终 gate 最低执行序列（本轮不执行批准）

1. 冻结全体交付 commit/diff 与所有契约版本，确认无 authority write、主动外发或 `.ema_dev/runtime` 写入。
2. 跑 W0A/Runtime/Channel/QA focused suites；再跑 build、lint、OpenSpec、文档治理。
3. 在物理隔离 stub 跑 0 candidate、两步退出、普通用户无日志任务、红队全量，以及预算故障矩阵。
4. 审查 Product-P0 六项和 W0A 十一项证据；任一 `PENDING/BLOCKED` 或 P0/P1 即 S0 `NO-GO`。
5. 只有另行形成的最终 QA gate 报告可给出 GO/NO-GO；本矩阵不得被引用为提前批准。
