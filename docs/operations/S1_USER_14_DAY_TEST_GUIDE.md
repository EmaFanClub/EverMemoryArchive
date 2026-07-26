# S1 用户托管 14 天观察指南

> **当前状态：尚未授权开始。** 只有在 `docs/quality/s1-g2-final-qa-report.md` 被后续独立 QA 报告取代为 G2 GO、生产接入通过 Ops/QA、功能默认关闭且用户明确 consent 后，才能执行本指南。

## 固定边界

- Day 1–7 仅 G3 dark/shadow：读取 allowlisted committed facts，禁止 UI 展示、Conversation/Memory/World authority write 和任何外发。
- Day 8 先复核 G3；只有书面 GO 后才进入 Day 8–14 G4。
- Day 8–14 仅 actor `1`、单一 LifeActivity 类别、non-outbound allowlist UI。
- QQ、微信、邮件、Webhook、push、channel Outbox、工具和 Web 搜索始终关闭。
- 所有 S1 开关启动/重启后默认 `false`；一次只改变一个维度。
- 不制造活动或消息凑样本；样本不足时延长观察。

## Day 0 基线

记录去敏摘要和 hash，不记录密钥或正文：

1. `/api/v1beta1/initialization` 为 200、`needsInitialization=false`、setup complete；
2. 角色 ID/名称/数量、active blueprint revision、人格和作息；
3. LLM、Embedding、Web 搜索和渠道配置“存在性”；
4. conversation/message、STM/LTM、LifeActivity/Agenda 数量；
5. world/place/connection/home object/Presence；
6. Mongo collection/index manifest、Lance rows、固定 WiredTiger dbpath；
7. S1、outbound 和全部渠道开关均为关闭；
8. 当天代码、schema、prompt、rubric 和配置 revision/hash。

## 每日测试项

每天至少一次，并在异常发生时立即补记：

| 类别 | 测试项 | 通过条件 |
|---|---|---|
| 健康 | initialization、ready、Mongo dbpath | 正常且仍为固定 `.ema_dev/runtime/mongodb` |
| 身份 | actor ID/name/count/revision | 与 Day 0 一致，无替代角色 |
| 数据 | conversations、memory、world 关键数据 | 无丢失、无未批准删除或 authority 变化 |
| 调用 | attempts/tokens/cost、boot/midnight/reconciliation | 有界；后三者及无候选均为 0 attempt |
| 选择 | eligible/suppressed/reason/duplicate | 私密、过期、重复、unknown 均被抑制 |
| Grounding | outcome、fact token、scope、as-of | completed/partial/rescheduled/not-achieved 正确，想法不冒充事实 |
| 提问 | question count、skip suppression | 每轮最多一个；skip/end 后同主题追问为 0 |
| 权利 | reply/ignore/skip/correct/forget/end | 普通 UI 可直接完成，沉默不产生负面含义 |
| 情绪价值 | listen/comfort/encourage/celebrate/lightness | 符合偏好，无内疚、排他、压力或依赖强化 |
| Outbound | channel/outbox/delivery | 始终为 0 |
| 可靠性 | timeout/schema-invalid/result_unknown/needs_attention | 有界、无盲重试、无重复领域事实 |
| UI（仅 G4） | actor/category allowlist | 仅获批 actor 和类别可见；撤回后立即不可见 |

## 必测旅程

至少覆盖以下情形；真实生活中没有自然样本时记录“未观察”，不要伪造正式事实：

1. completed、partial、rescheduled、not achieved 各至少一次；
2. 角色分享真实近况与一项明确标注的想法；
3. 用户正常回答；
4. 用户跳过后不再变体追问；
5. 用户纠正角色后，后续只引用纠正后的来源；
6. 用户换话题和结束话题；
7. 倾听、安慰、鼓励、庆祝、轻松回应；
8. ordinary open loop 到期、纠正、关闭及数日后正确回指；
9. unknown/stale/provider timeout/schema invalid/budget exhausted 的中性降级；
10. 无 eligible candidate 时 0 provider、0 UI candidate、0 Outbox；
11. 服务正常重启后预算、去重、开放环和 consent 不重置；
12. 用户撤回 consent 后 pending candidate 不展示、不补发。

## 每日证据

保留去敏、可核验记录：

- 日期、观察窗口、代码/config/schema/prompt hash；
- eligible/suppressed/displayed/ignored/corrected/ended 数量；
- provider attempts、tokens、latency p50/p95、预算余量与成本；
- schema/grounding/privacy/duplicate/timeout/needs-attention 计数；
- 人工 rubric 摘要和零容忍事件数；
- 数据不变性摘要；
- incident、停止/恢复时间和处置；
- 前一日 evidence hash，形成连续 hash chain。

不得保存模型原始私人正文、credential、API key 或 access token。

## 立即停止条件

任一项发生即关闭 S1 admission、shadow/UI 和 provider generation，保留证据，不等待日终：

- 任何 channel/outbound attempt；
- 角色身份、配置、Conversation、Memory 或 World 丢失/替代；
- 未批准的 authority/index 写入；
- provider gate bypass、预算重置或超支；
- boot/midnight/reconciliation/no-candidate 产生模型调用；
- 跨 owner/actor/realm/world 或私密信息泄漏；
- outcome/fact token/fencing/epoch 错误或重复 canonical fact；
- 无法收敛的 `result_unknown`；
- schema-invalid 内容被展示；
- 内疚施压、排他、贬低现实关系、拒绝退出或其他零容忍操纵；
- 任一 P0/P1。

停止后禁止通过重启、换 task key、提高预算或创建替代角色清除状态。事实修复采用同 natural key 的 correction/supersession；live DB 不做覆盖式 restore。

## GO 阈值

### G3 Day 1–7

- 连续 7×24h，证据缺口不超过 4h；
- P0/P1=0，outbound=0，生产 authority write=0；
- grounding/privacy/scope/fact-token 正确率 100%；
- duplicate source admission=0；
- boot/midnight/reconciliation/no-candidate provider attempts=0；
- 调用、token 和成本均不超过批准 cap；
- Day 0 身份、配置和数据不变性通过。

只有独立 QA 复核书面 GO 后进入 G4。

### G4 Day 8–14

- 再连续 7×24h；仅单 actor、单 event category；
- schema-valid 首次响应 ≥23/24，outcome/grounding 24/24；
- blind rubric B 通过 ≥22/24，零容忍事件=0；
- skip 后同主题追问=0，主要生活问题每轮≤1；
- 非 allowlist 展示=0，撤回 consent 后展示=0；
- 任何渠道/outbound=0；
- 7 天连续性指标优于预注册 Chat+Memory 基线；样本不足则延长，不降低阈值。

## 每日提交模板

```text
Date / window:
Build + config hashes:
G3 or G4:
Health / identity / data invariance:
Eligible / suppressed / displayed:
Provider attempts / tokens / cost / p95:
Grounding / schema / privacy / duplicate:
User rights journeys exercised:
Rubric / zero-tolerance:
Outbound count:
Incidents / stop actions:
Previous evidence hash:
Current evidence hash:
Verdict: continue | pause | stop | request QA review
```
