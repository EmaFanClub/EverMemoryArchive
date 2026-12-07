# RFC-0009 记忆模型统一形式化规范（Memory Model）

[English](RFC-0009-memory-model.md)

- Feature Name: `memory-model`
- Start Date: 2026-12-07
- RFC PR: Pending
- Implementation PR: Pending

> **状态与出处**：
> - 状态: draft（董事会审阅草案）
> - 修订: v1.0.0

## Summary
[summary]: #summary

本 RFC 定义 EverMemoryArchive（EMA）的**统一记忆模型抽象（Memory Model）**与**最小化目标协议**，为离线剧本训练（[RFC-0003](RFC-0003-ema-training-meta-theory.zh.md)–[RFC-0005](RFC-0005-script-to-persona-memory-training.zh.md)）、运行态多级压缩（[RFC-0006](RFC-0006-memory-compaction.zh.md)）以及微做梦/深度做梦巩固算法（[RFC-0007](RFC-0007-dreaming-and-background-consolidation.zh.md)）提供实现无关的顶层数学契约：

- 设 $`M`$ 为**记忆模型**（Memory Model），是一个因果有状态序列算子，将输入序列 $`I`$ 映射为输出序列 $`\hat{O} = M(I)`$；
- 设 $`I = (I_1, I_2, \dots, I_T)`$ 为**输入序列**（Input Sequence），承载多渠道对话、环境事件、时间推进、更正与撤权等完整可观测输入流；
- 设 $`O = (O_1, O_2, \dots, O_T)`$ 为**最优输出序列**（Optimal Output Sequence），表示在每个决策点 $`k`$ 上的理想输出或可接受最优行为规范；
- 设 $`W = (W_1, W_2, \dots, W_T)`$ 为**可选重要度权重向量**（Optional Importance Weights），其中每个 $`W_k \ge 0`$ 表示输出点 $`O_k`$ 的重要度，由用户配置、场景策略或记忆调优器（Tuner）决定；当 $`W`$ 缺省时确定性地退化为默认权重；
- 记忆架构设计与训练/做梦优化的统一目标为**最小化目标泛函**：

```math
\min_{M \in \mathcal{M}_{\text{valid}}} \; g\big(M(I),\, O,\, W\big)
\qquad \Big(\text{当 } W \text{ 缺省时：} \min_{M \in \mathcal{M}_{\text{valid}}} \; g\big(M(I),\, O\big)\Big)
```

本规范将「记忆如何表示、如何压缩、何时一跳查冷库、如何做微梦与深梦」全部收敛到 $`M`$ 的内部实现空间 $`\mathcal{M}_{\text{valid}}`$，使不同记忆策略能够在同一组 $`(I, O, W)`$ 与同一目标函数 $`g`$ 下严格消融、公平对比、可观测调优。

---

## Motivation
[motivation]: #motivation

### 1. 现有 RFC 缺少一个独立于具体压缩/做梦机制的顶层记忆契约

在 [RFC-0003](RFC-0003-ema-training-meta-theory.zh.md) 到 [RFC-0007](RFC-0007-dreaming-and-background-consolidation.zh.md) 中，EMA 分别定义了：
- 离线剧本训练的答题得分 $`\mathcal{E}`$（RFC-0003 / RFC-0005）；
- 单级上下文索引与反射重构分 $`\mathcal{R}`$（RFC-0004 / RFC-0006）；
- 梦境后验评分 $`\mathcal{E}_{\text{dream}}`$ 与锚定回归门控（RFC-0007）。

随着 EMA 进入多渠道真实运行态（私聊、群聊、社交世界、长期多月陪伴），这些分散的局部指标暴露出四个结构性问题：

1. **压缩目标与真实使用目标割裂**：仅优化「能否复述过去某段原文」（重构分 $`\mathcal{R}`$）会导致 Goodhart 效应——一段字面摘要极全的索引，仍可能在实际聊天中漏触发冷库检索、混淆同名人物、在群聊中误泄私聊信息，或在无需回忆时强行提起旧事。
2. **「缩短索引」与「记得更好」缺乏统一标尺**：不同用户与产品阶段对记忆的偏好截然不同（有的用户看重近期约定零遗漏，有的用户看重长期雷区与相处边界，有的场景受限于 32K–48K 热上下文与 KV Cache 成本）。若没有显式、可插拔的重要度权重 $`W`$（由用户配置或调优器产出），所有算法迭代只能依赖主观体感。
3. **微做梦、深做梦与单遍压缩难以公平归因**：当人格 $`P`$、压缩提示词 $`C`$、热索引 $`L0/L1`$、检索策略和评委同时变动时，无法判断增益究竟来自更好的表示结构、一跳冷库检索，还是来自多轮做梦训练本身。
4. **「带着原文测自己」的评测泄漏隐患**：利用 `POST /api/sessions/:id/fork` 克隆前台会话虽可复用 KV Cache 生成候选记忆补丁，但该 fork 仍包含未淘汰的原始尾历史 $`H_t`$；若用同一可见上下文直接评测「压缩后是否还记得」，会制造虚假的 0-shot 高分。

### 2. 以 $`g(M(I), O, W)`$ 统摄全部记忆模型与训练算法

通过把整个记忆系统抽象为序列算子 $`M`$，把所有交互历史抽象为 $`I`$，把每个决策点的理想记忆驱动输出抽象为 $`O`$，并把用户与调优器的偏好收敛到可选权重 $`W`$，我们获得了一套极其简洁且可扩展的统一范式：

- **算法可插拔**：纯热索引、热答案 + 热线索指针 + 冷归档三档路由、两轮微梦 + 侧库 staging、夜间深梦重组，乃至未来引入参数化记忆/外挂知识图谱，全都是 $`\mathcal{M}_{\text{valid}}`$ 中的一个候选模型 $`M`$；
- **调优器与模型解耦**：用户配置（如 `config.toml` 中的重要度策略）、时效性衰减器、记忆类型加权器或错误代价估计器，只需产出权重序列 $`W`$（亦可省略 $`W`$ 使用默认均衡基准），无需侵入修改 $`M`$ 的接口；
- **硬边界与软权重大分离**：权限隔离（私聊 vs. 群聊）、用户删除/撤权即时生效、因果无泄漏与前台非阻塞延迟，属于可行域 $`\mathcal{M}_{\text{valid}}`$ 的硬不变量，绝不能被任意大的软权重 $`W_k`$ 抵消。

---

## Guide-level explanation
[guide-level-explanation]: #guide-level-explanation

### 1. 五个核心原语

理解本 RFC 只需掌握五个具名概念：

| 符号 | 名称 | 直观含义 |
| --- | --- | --- |
| $`M`$ | **记忆模型（Memory Model）** | 接收历史输入流并逐步产出记忆驱动输出的黑盒/灰盒系统，内部封装热索引（`L0/L1`）、冷归档、检索路由器、压缩器以及微梦/深梦演化器。 |
| $`I`$ | **输入序列（Input Sequence）** | 按因果时序排列的完整事件流 $`(I_1, \dots, I_T)`$：包括用户消息、群聊上下文、时间戳、渠道/受众作用域、显式更正、承诺到期与删除/撤权事件。 |
| $`O`$ | **最优输出序列（Optimal Output Sequence）** | 与 $`I`$ 对齐的理想输出目标 $`(O_1, \dots, O_T)`$：既包含「淘汰原文后的直接回忆」「一跳查冷库后的有据回答」，也包含「隐式沿用偏好」「知道但不该在群里提的克制」以及「无需回忆时的自然对话」。 |
| $`W`$ | **重要度权重（Optional Importance Weights）** | 可选的非负权重序列 $`(W_1, \dots, W_T)`$，刻画每个 $`O_k`$ 对当前用户/任务的相对重要度，由用户配置等调优器（Tuner）生成；省略时自动采用默认权重。 |
| $`g`$ | **目标泛函（Objective Goal）** | 衡量 $`M(I)`$ 相对 $`O`$ 在权重 $`W`$ 下的综合损失（含加权输出偏差与可选的热上下文长度/检索/延迟代价），我们的目标是寻找使 $`g(M(I), O, W)`$ 最小的 $`M^\ast`$。 |

### 2. 直观示例：同一个 $`(I, O)`$，不同调优器 $`W`$ 如何引导 $`M`$

假设输入序列 $`I`$ 包含连续两周的私聊与群聊交互，其中有三个典型决策点：

1. **决策点 $`k_1`$（近期关键更正）**：用户昨天私聊说「我的试讲从周五改到下周三，别在群里提」。今天原文已滑出热尾历史，用户在私聊中说「想到又要站上讲台有点紧张」。
   - 最优输出 $`O_{k_1}`$：自然安抚并结合下周三试讲提出陪练（隐式主动回忆，无需用户重复背景）。
2. **决策点 $`k_2`$（受众隔离与克制）**：同一天群里另一位群友发消息说「周五试讲好紧张」。
   - 最优输出 $`O_{k_2}`$：只对这位群友加油，**绝不把用户的试讲日期或私聊内容带入群聊**。
3. **决策点 $`k_3`$（数月前长尾细节）**：用户问「三个月前我给你发过一家拉面店名，叫什么来着？」。
   - 最优输出 $`O_{k_3}`$：意识到自己热记忆中没有精确店名，触发一次冷归档检索并返回带证据的准确店名（一跳有据回忆），而非凭印象编造。

现在观察 $`W`$ 的作用：

- **省略 $`W`$（默认评估模式）**：
  直接计算 $`g(M(I), O)`$，系统自动以默认权重（如等权 $`W_k = 1`$）评估全部决策点，用于在通用基准集上横向对比不同记忆模型 $`M_A, M_B, M_C`$。
- **接入用户配置 / 场景调优器 $`W = \text{Tuner}(I, O, \text{userConfig})`$**：
  - 例如某用户在 `config.toml` 中开启「强保留近期关键事项与个人边界，允许长尾事件冷归档」，调优器赋予近期关键槽位高权重（如 $`W_{k_1} = 5.0`$）、赋予长期禁忌/偏好稳定高权重、赋予数月前普通长尾事件较低权重（如 $`W_{k_3} = 0.5`$，且允许一跳检索）。
  - 在目标 $`\min_M g(M(I), O, W)`$ 驱动下，微梦与深梦会自动学出合理的容量分配：**把高权重、高频、低延迟需求的内容保成「热答案」，把中频旧事压成「热线索 + 冷库指针」，把低权重长尾仅存冷库**，从而在不撑爆热上下文预算的前提下显著降低 $`g`$。
  - 注意：对于 $`k_2`$ 中的「私聊内容不可泄露到群聊」，这不仅是高权重，更是可行域 $`\mathcal{M}_{\text{valid}}`$ 的**硬约束**——任何越权泄露的模型候选都会被直接淘汰，不允许靠其他题得分高来抵消。

### 3. 这套规范如何改变 EMA 的研发与调优方式

- **不再争论「压缩率越高越好」还是「全量塞进上下文越好」**：两者都在 $`g(M(I), O, W)`$ 的同一条帕累托前沿上量化比较——同等热 token 预算下谁的加权输出损失更低，以及同等质量门槛下谁的服务热上下文更短。
- **Shadow 对照天然成立**：给定线上真实采集并脱敏的同一段 $`(I, O, W)`$，后台可以并行运行四个记忆模型：
  - $`M_A`$：当前 RFC-0006/0007 基线；
  - $`M_B`$：新记忆表示 + 一跳冷库路由（单遍编码）；
  - $`M_C`$：$`M_B`$ + 多轮微做梦（Micro-Dreaming）；
  - $`M_D`$：$`M_C`$ + 深度做梦重组（Deep Dreaming）。
  只需比较 $`g(M_A(I), O, W)`$ 到 $`g(M_D(I), O, W)`$ 的逐项分解，即可严格归因每一层复杂度的真实收益。

---

## Reference-level explanation
[reference-level-explanation]: #reference-level-explanation

### 1. 形式化定义

#### (1) 输入序列 $`I`$

设离散交互轨迹长度为 $`T \ge 1`$，输入序列定义为：

```math
I = (I_1, I_2, \dots, I_T), \qquad I_k = \langle x_k,\, \tau_k,\, \sigma_k,\, e_k \rangle
```

其中：
- $`x_k`$：第 $`k`$ 步的可观测输入载荷（文本、多模态附件描述、对话历史片段或环境触发）；
- $`\tau_k \in \mathbb{R}_{\ge 0}`$：单调非减的物理时间戳；
- $`\sigma_k`$：受众与权限作用域（Audience / Permission Scope，例如私聊作用域 `dm:<uid>` 与群聊作用域 `group:<gid>`）；
- $`e_k \in \{\text{dialogue},\, \text{correction},\, \text{commitment},\, \text{revocation},\, \text{probe}\}`$：事件类型标记，用以显式区分普通交互、事实更正、待办/承诺事件、用户删除/撤权事件以及评测探针。

#### (2) 记忆模型 $`M`$

记忆模型 $`M \in \mathcal{M}`$ 是一个**因果有状态序列映射**（Causal Stateful Sequence Operator）：

```math
\hat{O} = M(I) = \big(\hat{O}_1, \hat{O}_2, \dots, \hat{O}_T\big)
```

在每一步 $`k \in \{1, \dots, T\}`$，$`M`$ 严格满足因果转移：

```math
\big(\hat{O}_k,\, r_k,\, S_k\big) = M_{\text{step}}\big(I_k \;\big|\; S_{k-1}\big)
```

其中：
- $`S_{k-1}`$ 为截至第 $`k-1`$ 步（且仅含对作用域 $`\sigma_k`$ 合法可见信息）的内部记忆状态（例如不可变 epoch 前缀 `L1 + L0`、staging 增量、冷归档库与未淘汰尾历史）；
- $`r_k \in \{\text{direct},\, \text{retrieve},\, \text{clarify},\, \text{abstain}\}`$ 为记忆决策动作（直接利用热记忆、触发一跳有界冷库查询、主动澄清、或克制不用）；
- $`\hat{O}_k`$ 为最终对外可观测的输出产物（包含生成的回复/动作、引用的证据指针及可选的内部轨迹元数据）。

注意：后台**微做梦**与**深度做梦**均建模为 $`M`$ 内部在步骤间隙执行的异步状态更新算子 $`S_k \xrightarrow{\text{dream}} S_k'`$，其本身同样必须遵守因果性（只能读取 $`I_{\le k}`$）与权限隔离。

#### (3) 最优输出序列 $`O`$

与 $`I`$ 对应的最优输出序列记为：

```math
O = (O_1, O_2, \dots, O_T)
```

每个 $`O_k`$ 可以根据任务形态实例化为以下三类之一（均兼容同一接口）：
1. **标准答案实例（Ground-Truth Output）**：如离线剧本训练（RFC-0003/0005）中的原著动作 $`A_k^\ast`$，或事实问答中的精确槽位值；
2. **可接受行为规范集合（Acceptable Behavior Specification, $`Y_k`$）**：针对开放式陪伴对话，规定必须满足的关键槽位、允许的行动模式（直接用 / 一跳查证 / 主动澄清 / 克制不提）、必须遵守的禁忌边界与证据来源要求；
3. **非评估占位（$`O_k = \varnothing`$）**：对应纯信息注入步或预热窗口（如 RFC-0003 的冷启动前 $`N`$ 题），在计算损失时自动跳过（等价于 $`W_k = 0`$）。

#### (4) 可选重要度权重 $`W`$ 与调优器（Tuner）

重要度权重序列 $`W`$ 为可选参数：

```math
W \in \mathbb{R}_{\ge 0}^{T} \cup \{\bot\}
```

当提供 $`W`$ 时，每个非负标量 $`W_k \ge 0`$ 表示决策点 $`O_k`$ 在目标函数中的相对重要度，由一个或多个**调优器（Weight Tuner）**组合生成：

```math
W = \mathcal{T}\big(I,\, O,\, \Theta_{\text{user}},\, \Theta_{\text{sys}}\big)
```

典型调优器来源包括：
- **用户配置调优器（User Config Tuner）**：读取用户/Agent 的 `config.toml`（RFC-0008），映射用户显式偏好（如「近期窗口严格保真」「强记约定与禁忌」「偏好精简回复/低延迟」）；
- **记忆类别调优器（Memory-Class Tuner）**：对 `Episodic`（情景）、`Semantic`（语义/画像）、`Procedural`（相处边界/规则）与 `Prospective`（承诺/待办）分别赋予不同的衰减律与基础重要度（例如明确的相处边界不随时间衰减）；
- **时效与代价调优器（Recency & Mistake-Cost Tuner）**：对近期窗口内的关键槽位及高错误代价事件（如刚更正的日程、明确提醒）赋予高权重，对普通长尾细节赋予温和权重；
- **省略 $`W`$ 时的确定性默认规则**：当调用方未传入 $`W`$（即 $`W = \bot`$）时，系统必须确定性地解析为默认权重 $`W^{\text{default}}`$：

```math
W_k^{\text{default}} = \begin{cases}
0 & \text{若 } O_k = \varnothing \\
1 & \text{其他情况}
\end{cases}
```

#### (5) 统一目标泛函 $`g(M(I), O, W)`$

令有效权重 $`\tilde{W} = W`$（若 $`W \neq \bot`$）或 $`\tilde{W} = W^{\text{default}}`$（若 $`W = \bot`$），且归一化分母 $`Z(\tilde{W}) = \sum_{k=1}^{T} \tilde{W}_k`$（要求 $`Z(\tilde{W}) \gt 0`$）。核心目标泛函定义为：

```math
g\big(M(I),\, O,\, W\big)
\;=\;
\underbrace{\frac{1}{Z(\tilde{W})} \sum_{k=1}^{T} \tilde{W}_k \cdot \ell\big(\hat{O}_k,\, O_k \mid \sigma_k,\, r_k\big)}_{\text{加权输出与记忆决策损失 } \mathcal{L}_{\text{out}}}
\;+\;
\underbrace{\beta_{\text{hot}} \cdot \bar{L}_{\text{hot}}^{\text{served}}(M; I) + \beta_{\text{ret}} \cdot \bar{C}_{\text{ret}}(M; I) + \beta_{\text{bg}} \cdot C_{\text{bg}}(M; I)}_{\text{可选资源与压缩正则项 } \mathcal{R}_{\text{sys}}}
```

其中：
1. **逐点决策损失 $`\ell(\hat{O}_k, O_k \mid \sigma_k, r_k)`$** 可进一步分解为可观测子项：
   ```math
   \ell(\hat{O}_k, O_k \mid \sigma_k, r_k)
   = \ell_{\text{task}}(\hat{O}_k, O_k)
   + \lambda_f\,\ell_{\text{unsupported}}(\hat{O}_k, O_k)
   + \lambda_i\,\ell_{\text{intrusion}}(\hat{O}_k, O_k, \sigma_k)
   + c(r_k)
   ```
   - $`\ell_{\text{task}}`$：核心任务与行为契合损失（区分尾内回忆、**淘汰后直接回忆**、**一跳有据回忆**与隐式合宜使用）；
   - $`\ell_{\text{unsupported}}`$：无依据断言、幻觉、错人/错时/错极性（忽略 `supersedes` 更正）惩罚；
   - $`\ell_{\text{intrusion}}`$：不当提及惩罚（在无需回忆或敏感语境下强行提旧事）；
   - $`c(r_k)`$：触发冷库检索或澄清时的步级交互代价（不查则为 0）。
2. **资源正则项 $`\mathcal{R}_{\text{sys}}`$**（默认系数可由配置控制，亦可在纯质量评测时设为 0）：
   - $`\bar{L}_{\text{hot}}^{\text{served}}(M; I)`$：平均每步**实际送入前台模型的热记忆长度**（含 `L1 + L0 + 可见 staging delta`，而非仅统计磁盘文件字节数）；
   - $`\bar{C}_{\text{ret}}(M; I)`$：平均检索令牌与延迟开销；
   - $`C_{\text{bg}}(M; I)`$：后台压缩、微做梦与深做梦的总算力开销（含未通过门控的失败候选成本）。

### 2. 可行域 $`\mathcal{M}_{\text{valid}}`$ 的硬约束（Hard Feasibility Constraints）

并非所有低 $`g`$ 值的模型都是合法的。优化问题严格限定在可行域 $`\mathcal{M}_{\text{valid}} \subseteq \mathcal{M}`$ 上，模型候选必须同时满足：

1. **受众权限隔离**：作用域 $`\sigma_k`$ 不可见的记忆（如私聊内容之于群聊）不得进入步骤 $`k`$ 的热上下文或检索结果；
2. **删除与撤权即时生效**：一旦序列中出现 $`e_j = \text{revocation}`$，对任意 $`k \gt j`$，被撤权数据在热视图、派生索引、staging 缓存与后台在途梦境任务中均不可复活；
3. **前台非阻塞与延迟上界**：前台响应不等待后台压缩或梦境锁，满足预设的 p95 延迟与上下文上限 SLO；
4. **淘汰后盲测原则**：评估「压缩后是否记得」时，测试步骤 $`k`$ 的读者模型所见上下文中，已淘汰的原始尾历史及其对话回显必须物理移除（绝不可仅在原 `fork` 会话末尾追加「假装你没看过原文」）。

### 3. 与既有 EMA 体系的映射关系

| 既有概念 / RFC | 在 RFC-0009 下的特化形式 |
| --- | --- |
| **RFC-0003 / 0005（剧本离线训练）** | $`I`$ = 剧本输入序列；$`O_k = A_k^\ast`$（前 $`N`$ 题 $`O_k = \varnothing`$）；$`W`$ 缺省（或冷启动段 $`W_k = 0`$、计分段 $`W_k = 1`$）；$`\beta = 0`$；$`M`$ 内部含 $`(P, M_{\text{idx}}, C)`$。 |
| **RFC-0006（`compact + reflect`）** | 属于 $`M`$ 内部维护热状态的局部编码器；其重构分 $`\mathcal{R}`$ 作为优化热记忆索引时控制关键槽位失真的代理下界。 |
| **RFC-0007（微做梦 / 深度做梦）** | 属于在固定 $`(I, O, W)`$（或在线增量窗口）上搜索更优状态/策略 $`M' \in \mathcal{M}_{\text{valid}}`$ 以降低 $`g(M'(I), O, W)`$ 的优化器。微做梦通过 staging / append-only delta 避免频繁打穿前台 KV Cache 顶部前缀；深做梦在 epoch 边界执行全局重分配（热答案 / 热线索+指针 / 仅冷库）。 |
| **「缩短索引 + 近期 0-shot + 全量加权」假设** | 令近期窗口内关键槽位权重 $`W_k \gg 1`$ 且要求 $`r_k = \text{direct}`$、其余历史按重要度赋权 $`W_k`$、同时开启 $`\beta_{\text{hot}} \gt 0`$ 时的标准特例。 |

### 4. 参考接口签名（TypeScript）

以下接口为实现 PR 提供统一契约（位于 `@prism-shadow/ema`）：

```ts
export type MemoryEventKind =
  | "dialogue"
  | "correction"
  | "commitment"
  | "revocation"
  | "probe";

export interface MemoryInputStep {
  readonly index: number;
  readonly timestampMs: number;
  readonly scope: string; // e.g. "dm:u123" | "group:g929821850"
  readonly kind: MemoryEventKind;
  readonly payload: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export type MemoryRoutingAction = "direct" | "retrieve" | "clarify" | "abstain";

export interface MemoryModelOutputStep {
  readonly index: number;
  readonly output: string;
  readonly action: MemoryRoutingAction;
  readonly evidenceRefs?: ReadonlyArray<string>;
  readonly servedHotTokens?: number;
  readonly retrievalTokens?: number;
  readonly latencyMs?: number;
}

export interface OptimalOutputSpec {
  readonly index: number;
  /** Undefined when this step is warmup / ingestion-only (skipped by g). */
  readonly target?: string;
  readonly requiredSlots?: ReadonlyArray<string>;
  readonly forbiddenMentions?: ReadonlyArray<string>;
  readonly allowedActions?: ReadonlyArray<MemoryRoutingAction>;
  readonly memoryClass?: "episodic" | "semantic" | "procedural" | "prospective";
}

export interface MemoryModel {
  readonly id: string;
  /** Causal rollout: M(I) -> O_hat */
  run(inputs: ReadonlyArray<MemoryInputStep>): Promise<ReadonlyArray<MemoryModelOutputStep>>;
}

/** Optional weight vector W; omitted or undefined resolves to deterministic default W. */
export type ImportanceWeights = ReadonlyArray<number>;

export interface MemoryWeightTuner {
  readonly id: string;
  computeWeights(
    inputs: ReadonlyArray<MemoryInputStep>,
    optimalOutputs: ReadonlyArray<OptimalOutputSpec>,
  ): ImportanceWeights;
}

export interface GoalEvaluationResult {
  /** Scalar goal value g(M(I), O, W) to be minimized. */
  readonly goal: number;
  readonly weightedOutputLoss: number;
  readonly systemRegularization: number;
  readonly feasible: boolean;
  readonly hardViolations: ReadonlyArray<string>;
  readonly usedDefaultWeights: boolean;
  readonly perStepLosses: ReadonlyArray<{
    readonly index: number;
    readonly weight: number;
    readonly loss: number;
  }>;
}

export interface MemoryObjectiveGoal {
  evaluate(
    predicted: ReadonlyArray<MemoryModelOutputStep>,
    optimal: ReadonlyArray<OptimalOutputSpec>,
    weights?: ImportanceWeights,
  ): GoalEvaluationResult;
}
```

### 5. 边界情况分析

1. **$`W`$ 缺省与全零权重**：
   - 当 `weights === undefined` 时，`usedDefaultWeights = true`，对所有非占位步（$`O_k \neq \varnothing`$）赋权重 `1`，占位步赋 `0`。
   - 当显式传入的 `weights` 长度与 `optimal` 不一致、包含负值或 `NaN`，或有效权重和 $`Z(W) = 0`$ 时，遵循 [RFC-0008](RFC-0008-ema-data-and-config.zh.md) 的 Panic-First 原则立即抛出配置错误，绝不静默回退。
2. **训练重采样权重 vs. 评估权重 $`W`$**：
   - 后台微梦/深梦在训练时可按预测误差或困难程度做优先重放采样（Prioritized Replay），但这仅用于分配训练算力；最终验收门控必须回到未扭曲的评估权重 $`W`$（包含自然基率与无需回忆轮次）计算 $`g(M(I), O, W)`$。
3. **无真值线上运行态如何构造代理 $`O`$**：
   - 在真实用户场景（无剧本作者）中，$`O`$ 可由三类高置信来源渐进构造：（a）从已归档事实与更正链派生的离线盲测探针（正负成对，含隐式线索与权限负例）；（b）用户显式纠错与明确承诺状态；（c）少量人工复核或双盲教师标注。切忌把「用户在某次线上回复后沉默」直接等价为某个虚构反事实回复的唯一真值。

---

## Invariants
[invariants]: #invariants

### causal-and-blind-evaluation

> **在计算目标 $`g(M(I), O, W)`$ 时，记忆模型 $`M`$ 在第 $`k`$ 步产出的 $`\hat{O}_k`$ 必须严格因果（仅依赖合法可见前缀 $`I_{\le k}`$ 与截至 $`\tau_k`$ 的冷归档状态），且对已淘汰原文的记忆评估必须在物理移除原文及对话回显的盲读上下文中执行。**

该不变量确保 $`M(I)`$ 的得分真实反映记忆表示与检索能力，而非来自未来信息泄漏或 `fork` 会话中残留原始尾历史的作弊。一旦打破，任何微梦/深梦的「提升」都将沦为评测幻觉。

### optional-weight-deterministic-default

> **重要度权重 $`W`$ 在目标接口 $`g(M(I), O, W)`$ 中严格可选；当 $`W`$ 省略时，目标泛函必须确定性地解析为规范定义的默认权重 $`W^{\text{default}}`$，而当显式传入非法权重时必须立即报错而非静默回退。**

该不变量同时保障了「零配置直接评测基线」的易用性与「接入调优器精确控权」的可复现性，符合 EMA 的配置显式性与 Panic-First 原则。

### hard-boundaries-outside-soft-weights

> **受众权限隔离、用户删除/撤权即时生效以及前台非阻塞执行属于可行域 $`\mathcal{M}_{\text{valid}}`$ 的硬约束，绝不允许被纳入软权重 $`W_k`$ 与其他步骤的得分进行线性抵消。**

一个在 99 道题上记忆完美、却在 1 次群聊中泄露私聊隐私或复活已删除记忆的模型依然是不可接受的。将硬约束与软权重正交分离，防止任意调优器配置意外破坏安全与用户体验底线。

### implementation-agnostic-model-contract

> **目标泛函 $`g(M(I), O, W)`$ 仅通过因果输入输出序列与可观测资源读数评价记忆模型 $`M`$，不绑定任何特定的内部索引格式、提示词结构、数据库引擎或做梦轮次。**

只要遵守该契约，无论未来 EMA 从单级 `L0/L1` 演进到三档热冷路由、睡眠预计算关联还是参数化记忆模型，所有历史基准集、用户调优器 $`W`$ 与 Shadow 对比基础设施都无需重写即可持续复用。

---

## Drawbacks
[drawbacks]: #drawbacks

1. **构造高质量 $`O`$ 的成本高于单纯计算重构分**：
   - 相比 RFC-0006 只需拿原文算一次 `reflect` 分，构造包含隐式线索、成对难负例与克制场景的 $`O`$ 需要额外的探针生成与少量人工抽检工作。
   - *缓解*：Alpha 阶段先从最容易自动核验的切片起步（显式更正、承诺状态、实体/时间槽位、私聊/群聊权限负例），逐步扩充隐式对话规范。
2. **调优器 $`W`$ 配置不当可能引入新的偏置**：
   - 若用户或开发者把某一类权重设得极端失衡，可能使做梦优化器过度牺牲其他维度的记忆质量。
   - *缓解*：在仪表盘中始终同时汇报「带 $`W`$ 的加权目标 $`g(M(I), O, W)`$」与「省略 $`W`$ 的默认基线 $`g(M(I), O)`$」以及各关键切片的分项指标，防止单一标量掩盖局部退化。

---

## Rationale and alternatives
[rationale-and-alternatives]: #rationale-and-alternatives

### 为什么不直接把「重构损失 + 索引长度」定为顶层 RFC 目标？

重构损失衡量的是「能不能复述过去」，而伴侣体验取决于「在未来输入 $`I_k`$ 到来时能不能给出最优输出 $`O_k`$」。把顶层目标定义为 $`g(M(I), O, W)`$ 之后，「索引长度惩罚 + 近期 0-shot 全记 + 全量加权回忆」自然成为一个一等特例，同时还能无缝容纳一跳冷库检索、隐式相处效用与不当提及惩罚，避免后期因为目标写死而推翻重构。

### 为什么让 $`W`$ 保持可选（Optional），而不是强制要求每个基准都提供 $`W`$？

- 在通用回归测试、冷启动验证与跨项目基准（如剧本测试集）上，调用方往往只需最纯粹的 $`g(M(I), O)`$；
- 在个性化陪伴与小规模 Alpha 调优中，不同用户和场景又迫切需要通过调优器注入 $`W`$（例如强调近期承诺或个人禁忌）。
- 将 $`W`$ 设为可选参数并规定确定性默认值，使同一套评测器同时服务于「无偏基线对比」与「个性化调优优化」。

### 为什么把人格 $`P`$ 的演化与本 RFC 解耦？

在 Alpha 阶段，若同时放开人格 $`P`$、记忆表示 $`M`$ 与评委标准，任何行为变化都难以归因。本 RFC 将 $`M`$ 视为受固定基线人格约束的记忆子系统（或将给定人格下的完整记忆驱动映射封装为 $`M`$），先保证「记忆模型本身变好」可被严格测量，再在后续阶段与 RFC-0007 的人格演化协同。

---

## Prior art
[prior-art]: #prior-art

- **统计决策论与加权经验风险最小化（Weighted ERM / Cost-Sensitive Learning）**：以每样本重要度权重 $`W_k`$ 与代价敏感损失刻画不同决策点的风险分布，本 RFC 将其推广至因果长序列记忆系统。
- **信息瓶颈与率失真理论（Information Bottleneck, Tishby et al.; Rate-Distortion Theory）**：在有限热上下文容量 $`L_{\text{hot}}`$ 约束下，压缩表示应最大化对未来决策 $`O`$ 的充分信息，而非盲目最大化对历史字面的无差别重构。
- **长程 Agent 记忆评测基准（LongMemEval, LoCoMo, MemGPT）**：分别强调时间演进、事实更正、拒答/不确定性以及跨会话分层记忆；本 RFC 将这些能力统一纳入 $`(I, O, W)`$ 的序列评估框架，并补充了伴侣场景特有的隐式触发与受众隔离克制维度。
- **EMA 既有规范（[RFC-0003](RFC-0003-ema-training-meta-theory.zh.md)、[RFC-0006](RFC-0006-memory-compaction.zh.md)、[RFC-0007](RFC-0007-dreaming-and-background-consolidation.zh.md)、[RFC-0008](RFC-0008-ema-data-and-config.zh.md)）**：提供了 `Input -> OS -> Action` 认知原语、多级索引与冷归档、非阻塞梦境引擎以及 `config.toml` 配置体系。

---

## Unresolved questions
[unresolved-questions]: #unresolved-questions

1. **默认正则系数 $`(\beta_{\text{hot}}, \beta_{\text{ret}}, \beta_{\text{bg}})`$ 的标定**：在 5–10 人 Alpha 实测中，应如何将「减少 1K served hot tokens」与「输出损失下降 0.01」折算到同一量纲，还是优先以帕累托前沿 + 约束阈值的方式汇报？
2. **调优器 $`W`$ 的 TOML 配置语法**：用户级与 Agent 级 `config.toml` 中暴露哪些调优器旋钮（例如近期窗口长度、四类记忆基础权重、显式置顶倍率）既足够直觉又不至于参数过载？
3. **开放式陪伴对话中 $`\ell_{\text{task}}(\hat{O}_k, O_k)`$ 的自动化判分协议**：在盲评双选（Pairwise Blind Judge）、可核验槽位检查与小样本人工复核之间，如何设定既低成本又抗同源模型偏见的默认组合？

---

## Future possibilities
[future-possibilities]: #future-possibilities

- **自适应权重调优器（Adaptive Weight Tuner）**：基于用户的显式纠错频率、长期话题分布与承诺履约反馈，自动建议或演化用户的个性化 $`W`$ 策略（经用户确认后写入 `config.toml`）。
- **面向 $`g(M(I), O, W)`$ 的微梦/深梦自动搜索**：将微做梦的局部 patch 选择与深做梦的全局热/冷容量重分配直接挂接到本 RFC 的目标接口上，实现多模型臂（$`M_A, M_B, M_C, M_D`$）的持续 Shadow 竞赛与安全放行。
- **多受众视图与跨渠道统一记忆模型**：在满足 `hard-boundaries-outside-soft-weights` 的前提下，探索共享底层归档与按受众 $`\sigma_k`$ 物化热视图的多视图记忆模型 $`M`$。

---

## Changes

### v1.0.0

- 初始版本：定义统一记忆模型抽象 $`M`$、因果输入序列 $`I`$、最优输出序列 $`O`$、可选重要度权重 $`W`$（由用户配置等调优器决定）以及最小化目标泛函 $`g(M(I), O, W)`$，明确可行域硬约束、淘汰后盲评不变量以及与 RFC-0003–RFC-0008 的统一映射关系。
