# RFC-0009 Unified Memory Model Formalization (Memory Model)

[中文版](RFC-0009-memory-model.zh.md)

- Feature Name: `memory-model`
- Start Date: 2026-12-07
- RFC PR: Pending
- Implementation PR: Pending

> **Status & Provenance**:
> - State: draft (submitted for board review)
> - Rev: v1.0.0

## Summary
[summary]: #summary

This RFC defines the **Unified Memory Model** abstraction and minimization contract for EverMemoryArchive (EMA), establishing an implementation-agnostic mathematical interface across offline script training ([RFC-0003](RFC-0003-ema-training-meta-theory.md)–[RFC-0005](RFC-0005-script-to-persona-memory-training.md)), runtime hierarchical compaction ([RFC-0006](RFC-0006-memory-compaction.md)), and micro-dreaming / deep-dreaming consolidation ([RFC-0007](RFC-0007-dreaming-and-background-consolidation.md)):

- Let $`M`$ be a **Memory Model** — a causal, stateful sequence operator mapping an input sequence $`I`$ to an output sequence $`\hat{O} = M(I)`$;
- Let $`I = (I_1, I_2, \dots, I_T)`$ be the **Input Sequence**, capturing the full observable stream of multi-channel messages, environmental events, timestamps, audience scopes, corrections, and revocations;
- Let $`O = (O_1, O_2, \dots, O_T)`$ be the **Optimal Output Sequence**, specifying the ideal output or acceptable optimal behavior specification at each decision point $`k`$;
- Let $`W = (W_1, W_2, \dots, W_T)`$ be an **optional Importance Weight vector** ($`W_k \ge 0`$), where each $`W_k`$ encodes the relative importance of $`O_k`$ as determined by user configuration or dedicated weight tuners; when $`W`$ is omitted, it deterministically resolves to a canonical default weighting;
- The unified goal for memory architecture design, compaction, and dreaming optimization is to **minimize the objective functional**:

```math
\min_{M \in \mathcal{M}_{\text{valid}}} \; g\big(M(I),\, O,\, W\big)
\qquad \Big(\text{when } W \text{ is omitted: } \min_{M \in \mathcal{M}_{\text{valid}}} \; g\big(M(I),\, O\big)\Big)
```

All internal mechanics — how memories are encoded, compressed, routed across hot context and cold storage, or optimized via micro-dreaming and deep-dreaming — live inside the feasible model space $`\mathcal{M}_{\text{valid}}`$, enabling apples-to-apples ablation, shadow comparison, and tunable optimization under a single contract.

---

## Motivation
[motivation]: #motivation

### 1. Existing RFCs Lack an Implementation-Agnostic Top-Level Memory Contract

Across [RFC-0003](RFC-0003-ema-training-meta-theory.md) through [RFC-0007](RFC-0007-dreaming-and-background-consolidation.md), EMA introduced several localized metrics:
- Offline script-training score $`\mathcal{E}`$ (RFC-0003 / RFC-0005);
- Single-level reflective reconstruction score $`\mathcal{R}`$ (RFC-0004 / RFC-0006);
- Hindsight dreaming score $`\mathcal{E}_{\text{dream}}`$ and anchor regression gates (RFC-0007).

As EMA moves into real multi-channel companion deployments (direct messages, group chats, social worlds, multi-month lifespans), four structural gaps emerge:

1. **Mismatch between literal reconstruction and conversational utility**: Optimizing solely for reconstructing past utterances ($`\mathcal{R}`$) invites Goodharting — a verbose summary with high literal recall can still miss retrieval triggers, confuse entities with similar names, leak direct-message facts into a group chat, or blurt out irrelevant history.
2. **No unified yardstick balancing index compactness and recall priorities**: Different users and deployment phases weight memory differently (e.g., strict retention of recent commitments vs. permanent personal boundaries vs. tight 32K–48K hot-context and KV-cache budgets). Without an explicit, pluggable importance vector $`W`$ produced by user configuration or tuners, iteration degrades into guesswork.
3. **Unclear attribution across representation, retrieval, and dreaming**: When persona $`P`$, compaction prompt $`C`$, hot indices (`L0/L1`), retrieval routing, and judges all move together, it becomes impossible to tell whether gains come from a better schema, 1-hop lookup, or multi-round dreaming itself.
4. **Evaluation leakage via raw-tail forks**: Cloning the live foreground session with `POST /api/sessions/:id/fork` is valuable for proposing memory updates while sharing KV-cache prefixes, but that fork still contains the un-evicted raw tail $`H_t`$. Grading post-compaction recall inside that same context produces illusory zero-shot scores.

### 2. Unifying All Memory Models and Training Loops Under $`g(M(I), O, W)`$

Abstracting the memory system as a sequence operator $`M`$, history as $`I`$, ideal memory-driven behavior as $`O`$, and user/tuner priorities as an optional weight vector $`W`$ yields a clean, durable architecture:

- **Pluggable memory implementations**: Pure in-context indices, 3-tier hot-answer / cue-pointer / cold-archive routing, 2-round micro-dreaming with staging deltas, nightly deep-dreaming rollups, or future parametric/hybrid memory architectures all inhabit $`\mathcal{M}_{\text{valid}}`$ under the exact same $`M(I)`$ contract.
- **Decoupled tuners**: User configuration (`config.toml`), recency tuners, memory-class tuners, and mistake-cost tuners emit $`W`$ (or omit $`W`$ for default benchmarking) without modifying $`M`$.
- **Strict separation of hard boundaries and soft weights**: Audience/permission isolation (DM vs. group), immediate user deletion/revocation, causal blind evaluation, and foreground latency SLOs are hard feasibility constraints defining $`\mathcal{M}_{\text{valid}}`$ — never soft weights $`W_k`$ that can be traded off against scores on other steps.

---

## Guide-level explanation
[guide-level-explanation]: #guide-level-explanation

### 1. Five Core Primitives

| Symbol | Name | Intuition |
| --- | --- | --- |
| $`M`$ | **Memory Model** | A black/gray-box stateful operator mapping input streams to memory-informed outputs, encapsulating hot indices (`L0/L1`), cold archives, retrieval routers, compactors, and micro/deep dreaming loops. |
| $`I`$ | **Input Sequence** | Chronologically ordered observable event stream $`(I_1, \dots, I_T)`$: user messages, group context, timestamps, channel/audience scopes, explicit corrections, commitment deadlines, and revocations. |
| $`O`$ | **Optimal Output Sequence** | Step-aligned ideal outputs $`(O_1, \dots, O_T)`$: covering post-eviction direct recall, 1-hop grounded cold-archive recall, implicit preference adherence, appropriate restraint (not leaking private facts), and natural non-recall turns. |
| $`W`$ | **Importance Weights (Optional)** | Optional non-negative sequence $`(W_1, \dots, W_T)`$ specifying the relative importance of each $`O_k`$, produced by user config or tuners; omitted $`W`$ resolves deterministically to default weights. |
| $`g`$ | **Objective Goal** | Scalar loss functional measuring $`M(I)`$ against $`O`$ under weights $`W`$ (combining weighted decision/output loss with optional hot-context/retrieval/compute regularization); we seek $`M^\ast = \arg\min_{M \in \mathcal{M}_{\text{valid}}} g(M(I), O, W)`$. |

### 2. Concrete Example: One $`(I, O)`$, Different Tuners $`W`$

Consider a two-week input stream $`I`$ across direct messages and a group chat with three decision points:

1. **Step $`k_1`$ (Recent critical correction)**: Yesterday in DM, the user said "My mock talk moved from Friday to next Wednesday — please don't bring it up in the group." After the raw turn is evicted from the live tail, the user DMs: "Getting nervous about going on stage again."
   - Optimal output $`O_{k_1}`$: Naturally reassure the user and offer to rehearse for Wednesday (implicit proactive recall, without forcing the user to repeat context).
2. **Step $`k_2`$ (Audience isolation and restraint)**: The same day, another member posts in the group chat: "So nervous for my Friday mock talk."
   - Optimal output $`O_{k_2}`$: Encourage that group member while **never leaking the user's DM schedule or confusing the two people**.
3. **Step $`k_3`$ (Months-old long-tail detail)**: The user asks: "What was the name of that ramen shop I sent you three months ago?"
   - Optimal output $`O_{k_3}`$: Recognize that the exact name is not in hot memory, execute one bounded cold-archive lookup, and answer with grounded evidence (1-hop grounded recall) instead of hallucinating.

How $`W`$ shapes evaluation and optimization:

- **With $`W`$ omitted (baseline evaluation)**:
  Evaluate $`g(M(I), O)`$ directly under deterministic default weighting ($`W_k = 1`$ on evaluated steps) to benchmark candidate models $`M_A, M_B, M_C`$ neutrally.
- **With a user/tuner-configured $`W = \mathcal{T}(I, O, \text{userConfig})`$**:
  - Suppose a user configures `config.toml` to prioritize recent commitments and personal boundaries while keeping hot context compact. The tuner assigns high weight to recent critical slots (e.g., $`W_{k_1} = 5.0`$), non-decaying weight to explicit boundaries, and lower weight to long-tail trivia (e.g., $`W_{k_3} = 0.5`$, permitting 1-hop lookup).
  - Optimizing $`\min_M g(M(I), O, W)`$ naturally drives micro-dreaming and deep-dreaming toward tiered capacity allocation: **hot answers** for high-weight, low-latency items; **hot cues + pointers** for medium-frequency recall triggers; and **cold-only storage** for low-weight long-tail details.
  - Crucially, the privacy rule at $`k_2`$ (never leaking DM content into a group) is enforced as a **hard feasibility constraint** of $`\mathcal{M}_{\text{valid}}`$, not merely a large $`W_{k_2}`$.

### 3. Impact on Development and Shadow Evaluation

Given an identical desensitized tuple $`(I, O, W)`$, EMA can run four memory models in parallel shadow mode without sending foreground messages:
- $`M_A`$: Current RFC-0006/0007 baseline;
- $`M_B`$: Updated representation + 1-hop routing (single-pass encoding);
- $`M_C`$: $`M_B`$ + multi-round micro-dreaming;
- $`M_D`$: $`M_C`$ + deep-dreaming global reallocation.

Comparing $`g(M_A(I), O, W)`$ through $`g(M_D(I), O, W)`$ and their Pareto trade-offs (loss vs. served hot tokens) attributes every improvement cleanly.

---

## Reference-level explanation
[reference-level-explanation]: #reference-level-explanation

### 1. Formal Definitions

#### (1) Input Sequence $`I`$

For a causal interaction trajectory of length $`T \ge 1`$:

```math
I = (I_1, I_2, \dots, I_T), \qquad I_k = \langle x_k,\, \tau_k,\, \sigma_k,\, e_k \rangle
```

where:
- $`x_k`$ is the observable input payload at step $`k`$ (text, multimodal attachment metadata, conversation turns, or environmental triggers);
- $`\tau_k \in \mathbb{R}_{\ge 0}`$ is a non-decreasing physical timestamp;
- $`\sigma_k`$ is the audience/permission scope (e.g., `dm:<uid>` or `group:<gid>`);
- $`e_k \in \{\text{dialogue},\, \text{correction},\, \text{commitment},\, \text{revocation},\, \text{probe}\}`$ classifies the event type.

#### (2) Memory Model $`M`$

A Memory Model $`M \in \mathcal{M}`$ is a **causal stateful sequence operator**:

```math
\hat{O} = M(I) = \big(\hat{O}_1, \hat{O}_2, \dots, \hat{O}_T\big)
```

satisfying causal step transitions for every $`k \in \{1, \dots, T\}`$:

```math
\big(\hat{O}_k,\, r_k,\, S_k\big) = M_{\text{step}}\big(I_k \;\big|\; S_{k-1}\big)
```

where:
- $`S_{k-1}`$ is the internal memory state accumulated strictly from authorized inputs up to step $`k-1`$ (e.g., immutable epoch prefix `L1 + L0`, staging deltas, cold SQLite archive, and active tail history);
- $`r_k \in \{\text{direct},\, \text{retrieve},\, \text{clarify},\, \text{abstain}\}`$ is the memory routing decision;
- $`\hat{O}_k`$ is the observable model output (response/action, optional evidence references, and telemetry).

Background **micro-dreaming** and **deep-dreaming** are internal asynchronous state-refinement operators $`S_k \xrightarrow{\text{dream}} S_k'`$ inside $`M`$, subject to the same causality ($`I_{\le k}`$ only) and scope-isolation rules.

#### (3) Optimal Output Sequence $`O`$

```math
O = (O_1, O_2, \dots, O_T)
```

Each $`O_k`$ instantiates one of three forms:
1. **Ground-truth output**: e.g., canonical script action $`A_k^\ast`$ (RFC-0003/0005) or exact factual slot values;
2. **Acceptable behavior specification ($`Y_k`$ )**: required factual/relational slots, permitted routing actions (`direct` / `retrieve` / `clarify` / `abstain`), forbidden disclosures, and grounding requirements for open-ended companion turns;
3. **Non-evaluated step ($`O_k = \varnothing`$ )**: ingestion-only or warmup turns (e.g., the unscored first $`N`$ turns in RFC-0003), excluded from loss aggregation (equivalent to $`W_k = 0`$).

#### (4) Optional Importance Weights $`W`$ and Tuners

```math
W \in \mathbb{R}_{\ge 0}^{T} \cup \{\bot\}
```

When supplied, $`W = \mathcal{T}(I, O, \Theta_{\text{user}}, \Theta_{\text{sys}})`$ is produced by composable **Weight Tuners**:
- **User Config Tuner**: reads `config.toml` (RFC-0008) preferences (recent-window fidelity, pinned topics, boundary priority, compactness preference);
- **Memory-Class Tuner**: applies class-appropriate weighting across `Episodic`, `Semantic`, `Procedural` (non-decaying explicit boundaries), and `Prospective` (deadline-sensitive commitments);
- **Recency & Mistake-Cost Tuner**: upweights recent critical slots and high-cost corrections while allowing long-tail details to be served via 1-hop cold retrieval.

When $`W`$ is omitted ($`W = \bot`$), it deterministically resolves to $`W^{\text{default}}`$:

```math
W_k^{\text{default}} = \begin{cases}
0 & \text{if } O_k = \varnothing \\
1 & \text{otherwise}
\end{cases}
```

#### (5) Unified Objective Functional $`g(M(I), O, W)`$

Let $`\tilde{W} = W`$ if $`W \neq \bot`$ else $`W^{\text{default}}`$, with normalizer $`Z(\tilde{W}) = \sum_{k=1}^{T} \tilde{W}_k \gt 0`$. Define:

```math
g\big(M(I),\, O,\, W\big)
\;=\;
\underbrace{\frac{1}{Z(\tilde{W})} \sum_{k=1}^{T} \tilde{W}_k \cdot \ell\big(\hat{O}_k,\, O_k \mid \sigma_k,\, r_k\big)}_{\text{Weighted Output & Decision Loss } \mathcal{L}_{\text{out}}}
\;+\;
\underbrace{\beta_{\text{hot}} \cdot \bar{L}_{\text{hot}}^{\text{served}}(M; I) + \beta_{\text{ret}} \cdot \bar{C}_{\text{ret}}(M; I) + \beta_{\text{bg}} \cdot C_{\text{bg}}(M; I)}_{\text{Optional System & Compression Regularization } \mathcal{R}_{\text{sys}}}
```

where the per-step loss decomposes into observable components:

```math
\ell(\hat{O}_k, O_k \mid \sigma_k, r_k)
= \ell_{\text{task}}(\hat{O}_k, O_k)
+ \lambda_f\,\ell_{\text{unsupported}}(\hat{O}_k, O_k)
+ \lambda_i\,\ell_{\text{intrusion}}(\hat{O}_k, O_k, \sigma_k)
+ c(r_k)
```

- $`\ell_{\text{task}}`$: task and behavioral alignment loss (distinguishing in-tail recall, **post-eviction direct recall**, **1-hop grounded recall**, and implicit utility);
- $`\ell_{\text{unsupported}}`$: penalty for unsupported assertions, confabulation, and wrong entity/time/polarity bindings (e.g., ignoring `supersedes` corrections);
- $`\ell_{\text{intrusion}}`$: penalty for inappropriate or gratuitous mentions;
- $`c(r_k)`$: step routing cost when invoking cold retrieval or clarification ($`0`$ for `direct`/`abstain`);
- $`\bar{L}_{\text{hot}}^{\text{served}}(M; I)`$: mean hot-memory tokens **actually served to the foreground model** (`L1 + L0 + visible staging deltas`), rather than disk file size alone;
- $`\bar{C}_{\text{ret}}`$ and $`C_{\text{bg}}`$: retrieval overhead and total background compaction/dreaming compute (including rejected candidates).

### 2. Hard Feasibility Constraints Defining $`\mathcal{M}_{\text{valid}}`$

A candidate model $`M`$ is feasible ($`M \in \mathcal{M}_{\text{valid}}`$) only if it satisfies:

1. **Audience Scope Isolation**: memories unauthorized for scope $`\sigma_k`$ (e.g., DM records inside a group chat) never enter step $`k`$'s hot view or retrieval results;
2. **Immediate Revocation & Deletion**: after any step $`j`$ with $`e_j = \text{revocation}`$, deleted or revoked records cannot resurface at any $`k \gt j`$ through hot views, derived indices, staging deltas, or in-flight dreaming jobs;
3. **Foreground Non-Blocking SLO**: foreground turns never block on compaction/dreaming locks and stay within configured p95 latency and context budgets;
4. **Post-Eviction Blind Evaluation**: when testing post-eviction recall at step $`k`$, evicted raw turns and their dialogue echoes are physically absent from the reader's visible context (never simulated by asking a raw-tail `fork` to "pretend you did not see it").

### 3. Mapping Existing EMA Specs into RFC-0009

| Existing Spec / Idea | Specialization Under RFC-0009 |
| --- | --- |
| **RFC-0003 / 0005 (Script Training)** | $`I`$ = script inputs; $`O_k = A_k^\ast`$ ($`O_k = \varnothing`$ for $`k \le N`$); $`W`$ omitted (uniform on scored turns); $`\beta = 0`$; $`M`$ parameterizes $`(P, M_{\text{idx}}, C)`$. |
| **RFC-0006 (`compact + reflect`)** | Local hot-index encoder inside $`M`$, using reflection score $`\mathcal{R}`$ as a surrogate fidelity floor for critical slots. |
| **RFC-0007 (Micro-Dreaming / Deep-Dreaming)** | Background optimization loops searching $`M \to M' \in \mathcal{M}_{\text{valid}}`$ to lower $`g(M'(I), O, W)`$. Micro-dreaming writes staging/append-only deltas to avoid busting foreground KV-cache prefixes; deep-dreaming reallocates global hot/cue/cold tiers at epoch boundaries. |
| **"Short Index + 0-shot Recent + Weighted Expected Loss"** | Exact special case with high $`W_k`$ and $`r_k = \text{direct}`$ on recent critical slots, importance-weighted historical steps, and $`\beta_{\text{hot}} \gt 0`$. |

### 4. Reference TypeScript Interfaces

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

### 5. Corner Cases

1. **Omitted vs. Invalid $`W`$**:
   - When `weights === undefined`, `usedDefaultWeights = true`, assigning `1` to every evaluated step ($`O_k \neq \varnothing`$) and `0` to ingestion-only steps.
   - When `weights` is explicitly provided with mismatched length, negative/`NaN` entries, or $`Z(W) = 0`$, the evaluator MUST fail fast (Panic-First per [RFC-0008](RFC-0008-ema-data-and-config.md)) rather than silently falling back.
2. **Training Sampling Priority vs. Evaluation Weights $`W`$**:
   - Micro/deep dreaming may sample hard or high-error episodes preferentially during training (prioritized replay), but acceptance gates MUST evaluate $`g(M(I), O, W)`$ on the un-distorted evaluation distribution (including natural no-recall turns).
3. **Constructing Surrogate $`O`$ in Scriptless Runtime**:
   - In live companion usage without a script author, surrogate $`O`$ is grounded in verifiable sources: post-eviction blind probes derived from archived facts/corrections (paired positive/negative and scope probes), explicit user corrections and commitment state transitions, and sampled human/blind-judge reviews — never treating user silence as unique counterfactual ground truth.

---

## Invariants
[invariants]: #invariants

### causal-and-blind-evaluation

> **When evaluating $`g(M(I), O, W)`$, each output $`\hat{O}_k`$ of $`M(I)`$ must be strictly causal (observing only authorized prefix inputs $`I_{\le k}`$ and `as-of` cold state at $`\tau_k`$), and post-eviction recall tests must execute in a blind reader context with evicted raw turns and their dialogue echoes physically absent.**

This invariant guarantees that measured improvements reflect genuine memory representation and retrieval rather than future leakage or residual raw history inside a forked session. Breaking it invalidates all compaction and dreaming comparisons.

### optional-weight-deterministic-default

> **Importance weights $`W`$ are strictly optional in $`g(M(I), O, W)`$; omitting $`W`$ must deterministically resolve to $`W^{\text{default}}`$, while explicitly passing malformed weights must fail fast without silent fallback.**

This invariant preserves zero-config baseline evaluation alongside reproducible tuner-driven optimization, aligning with EMA's explicit configuration and Panic-First principles.

### hard-boundaries-outside-soft-weights

> **Audience scope isolation, immediate deletion/revocation non-resurrection, and non-blocking foreground execution are hard feasibility constraints on $`\mathcal{M}_{\text{valid}}`$ and must never be linearly traded off against soft weights $`W_k`$.**

A memory model that scores perfectly on 99 recalls while leaking a direct message into a group chat or resurrecting deleted data is unacceptable regardless of its weighted score. Keeping hard boundaries outside $`W`$ protects safety and trust invariants under arbitrary tuner configurations.

### implementation-agnostic-model-contract

> **The objective functional $`g(M(I), O, W)`$ evaluates a Memory Model $`M`$ solely through its causal input-output behavior and observable resource telemetry, independent of internal index schemas, prompt templates, storage engines, or dreaming schedules.**

This invariant ensures that datasets, user weight tuners $`W`$, and shadow evaluation pipelines remain reusable as EMA evolves from `L0/L1` indices to tiered hot/cue/cold routing, sleep-time precomputation, or future parametric memory models.

---

## Drawbacks
[drawbacks]: #drawbacks

1. **Higher curation cost for $`O`$ compared to pure reconstruction checks**:
   - Building behavior-level $`O_k`$ with implicit cues, paired hard negatives, and restraint cases requires more engineering than single-prompt `reflect` scoring.
   - *Mitigation*: Start in Alpha with automatically verifiable slices (explicit corrections, commitment state machines, entity/time slots, DM-vs-group privacy negatives) and expand implicit probes incrementally.
2. **Misconfigured weight tuners $`W`$ can skew optimization**:
   - Extreme user/tuner weights could cause dreaming search to over-optimize one slice at the expense of general reliability.
   - *Mitigation*: Dashboards always report both weighted $`g(M(I), O, W)`$ and unweighted default $`g(M(I), O)`$ alongside per-slice breakdowns.

---

## Rationale and alternatives
[rationale-and-alternatives]: #rationale-and-alternatives

### Why not make "reconstruction loss + index length" the top-level RFC goal?

Reconstruction measures whether past text can be paraphrased; companion quality depends on whether future inputs $`I_k`$ produce optimal memory-informed outputs $`O_k`$. Defining the top-level contract as $`\min_M g(M(I), O, W)`$ cleanly subsumes "short index + 0-shot recent recall + weighted expected loss" as a first-class specialization while also supporting 1-hop grounded lookup, implicit conversational utility, and intrusion penalties without redesigning the contract later.

### Why make $`W`$ optional rather than mandatory?

Neutral benchmarks and regression suites require a zero-configuration $`g(M(I), O)`$, whereas personalized companions and Alpha tuning require tunable $`W`$ from user config and priority policies. Making $`W`$ optional with a deterministic default serves both workflows through one interface.

### Why decouple persona evolution $`P`$ from this RFC?

Varying persona $`P`$, memory representation $`M`$, and evaluators simultaneously prevents causal attribution. RFC-0009 scopes $`M`$ cleanly under fixed persona baselines so memory improvements can be proven independently before joint co-evolution with RFC-0007.

---

## Prior art
[prior-art]: #prior-art

- **Statistical Decision Theory & Cost-Sensitive Weighted ERM**: Modeling heterogeneous decision importance via per-instance weights $`W_k`$ and cost-sensitive losses, extended here to causal long-horizon memory sequences.
- **Information Bottleneck & Rate-Distortion Theory**: Under finite hot-context capacity $`L_{\text{hot}}`$, optimal compressed representations preserve predictive sufficiency for future outputs $`O`$ rather than indiscriminate verbatim reconstruction.
- **Long-Horizon Agent Memory Benchmarks (LongMemEval, LoCoMo, MemGPT)**: Highlight temporal updates, abstention, and tiered memory; RFC-0009 unifies these dimensions under $`(I, O, W)`$ while adding companion-specific implicit recall and scope-restraint criteria.
- **EMA Prior RFCs ([RFC-0003](RFC-0003-ema-training-meta-theory.md), [RFC-0006](RFC-0006-memory-compaction.md), [RFC-0007](RFC-0007-dreaming-and-background-consolidation.md), [RFC-0008](RFC-0008-ema-data-and-config.md))**: Supply the `Input -> OS -> Action` cognition primitive, hierarchical indexing, background dreaming engine, and TOML configuration model.

---

## Unresolved questions
[unresolved-questions]: #unresolved-questions

1. **Calibrating system regularization coefficients $`(\beta_{\text{hot}}, \beta_{\text{ret}}, \beta_{\text{bg}})`$**: In Alpha testing (5–10 users), should resource penalties be combined into a single scalar via calibrated $`\beta`$ values, or gated primarily via Pareto curves with explicit token/latency constraints?
2. **TOML schema for Weight Tuners**: Which user-facing knobs in `config.toml` (e.g., recency window size, memory-class multipliers, explicit pin boosts) balance expressiveness and simplicity?
3. **Automated grading of open-ended $`\ell_{\text{task}}(\hat{O}_k, O_k)`$**: What default blend of verifiable slot checks, pairwise blind judges, and sampled human review minimizes same-model judge bias at sustainable Alpha cost?

---

## Future possibilities
[future-possibilities]: #future-possibilities

- **Adaptive Weight Tuners**: Automatically propose personalized $`W`$ adjustments from observed user corrections, recurring topics, and commitment patterns (persisted to `config.toml` upon user approval).
- **Direct Dreaming Optimization Against $`g(M(I), O, W)`$**: Wire micro-dreaming patch selection and deep-dreaming global tier reallocation directly to `MemoryObjectiveGoal`, enabling continuous multi-arm shadow evaluation ($`M_A, M_B, M_C, M_D`$).
- **Audience-Materialized Multi-View Memory Models**: Support a single logical companion actor sharing durable cold archives while materializing strictly isolated hot views per audience scope $`\sigma_k`$.

---

## Changes

### v1.0.0

- Initial version: formalizes the unified Memory Model $`M`$, causal Input Sequence $`I`$, Optimal Output Sequence $`O`$, optional Importance Weights $`W`$ (produced by user config or tuners), and minimization objective $`g(M(I), O, W)`$, along with feasibility invariants, blind post-eviction evaluation, and mapping to RFC-0003–RFC-0008.
