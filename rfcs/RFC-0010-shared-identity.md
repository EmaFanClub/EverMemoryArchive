# RFC-0010 Multi-Agent Coordination Protocol: One Actor, Inference Budgets and Response Latency

[中文](RFC-0010-shared-identity.zh.md)

- Feature Name: `shared-identity`
- Start Date: 2026-12-14
- RFC PR: [#69](https://github.com/EmaFanClub/EverMemoryArchive/pull/69) (v1.0.0)
- Implementation PR: [#70](https://github.com/EmaFanClub/EverMemoryArchive/pull/70) (local-only)

> **Status**: Draft · v1.2.0 · targeting `next`. `local-only` describes the merged reading policies. `advisory-async` and its admission criteria are proposals, not a deployed scheduler, configuration keys or a service guarantee.
>
> **Implementation note:** The adviser protocol below is historical. The current [public shelf](../docs/reference/world.md#公共书架) lets the Actor query and open excerpts directly. See [SDK migration](../docs/reference/migration.md#适配器与-sdk) for retired exports.

## Summary

This RFC specifies how multiple contributors offer advice to **one foreground Actor**, and what must stay off the reply path. It covers dispatch, visibility, reconciliation, budget admission and failure. Logical roles are not a deployment topology. There is no requirement to allocate a model instance per role.

Default: **an inbound message neither starts adviser inference nor waits for an adviser vote.** Two local policies can nominate candidates during idle reading. The Actor alone decides whether to act. Existing calls, tools, queues and background consolidation still cost resources.

## Motivation

**The character in an EMA instance owns the first person. No single inference owns the character.** Role-play is the medium; continuity is the promise. Models, prompts, memory engines and contributors are replaceable. They maintain one attributable life, not several independently authoritative autobiographies.

We want people to recognize and love a character over time. Both “that doesn't sound like her” and “I never expected her to like that, but it fits” matter. Affection does not mean obedience, message volume, retention or time spent. No claim about machine consciousness is required.

After a model change, a character can recite every shared event yet disregard boundaries the two parties have respected for years. Conversely, she might develop a taste for an author her companion dislikes, and be all the more endearing for it. Neither recall nor agreement alone distinguishes these cases.

An author may know a character long before finding the words to describe her. A character card is not a one-shot exam. If all we offered her were jokes, the fact that she opened one says little about her taste. A poor portrayal should not automatically become a training target.

**The day we understood the author is not necessarily the day she changed. Nor does it prove she was always like this.** Rendering “likes reading” as “liked reading before we met” can contradict “I only recently got into books” within the very same request. Correct the portrayal without demanding a fictional conversion story.

## Guide-level explanation

### Execution units and call paths

| Unit | Input and responsibility | Additional model requests |
| --- | --- | --- |
| Actor | Interpret input, act or abstain in the existing foreground session | Existing cost. One turn may involve several requests and tool cycles |
| Interest and continuity advisers | Nominate fresh slots and grounded follow-ups in eligible idle windows | Two local functions by default, zero requests combined |
| Index, D₀/D₁ | Existing consolidation policy and independent commit gates | Can use models; account separately, not synchronous reviewers of every message |
| Future roles such as relationship advice | Optional local judgments, not speakers | Not connected; no dedicated model reserved |

```text
Inbound → batch / subject queue → existing Actor → World → first successful ack → tail
Idle    → same subject queue → eligibility → two local policies → ≤2 offers → existing Actor
Backend → committed evidence → consolidation → existing gates (no vote on the current reply)
```

A shared identity does not imply shared access to all information. Authorship and memory semantics below define what an adviser may observe or claim.

### Three clocks

| Question | Example | Consequence |
| --- | --- | --- |
| When did something happen? | She opened a synopsis last week. | Preserve its source, time and scope. Not a finished novel or a shared experience. |
| When did we learn or correct something? | Today the author added a disposition toward stories. | Version the edit. Do not date the onset of the interest or announce a change. |
| When did the description apply? | She only recently acquired a taste for novels; this week she is into instrumental music. | An unspecified beginning stays unknown. A disposition, change and passing state can coexist. |

Distinguish **clarifying a portrayal**, **correcting a fact**, and **writing an alternate story**. Clarification requires explicit author confirmation, not proof that an earlier portrayal was wrong. Fact repair must locate evidence and derivatives, including revocation and forgetting. An alternate story may revise a fictional past; invented shared events must not leak into the original timeline. The latter two are goals, not claims about existing Studio controls. Ordinary conversation can affect how two people get along without being an edit command.

When someone says “that song's just okay,” she can drop the recommendation and listen again on her own. She need not agree. Silence is not assent. If her own taste later changes, allow that too.

### Memory is hers

The character should rely on her memory rather than play a stranger studying a biography. **The memory system is responsible for what it knows, on what grounds, and with what uncertainty.** Trust includes trusting “not sure” and “I don't know.” Provenance is not instruction authority.

| Kind | Source | Does not establish |
| --- | --- | --- |
| Authored disposition or anchor | Persona package, confirmed author revision | A past event or a user's preference |
| Experience or receipt | Authorized World, tool or interaction | Exposure as reading, sent as read, draft as commitment |
| Recollection or interpretation | Traceable index, contemporary understanding, later correction | Inference as fact, copies as independent evidence |
| Intention or state | Current turn, personal plans, short-term state | Wanting as doing, a mood as permanent identity |
| Advice | Local judgment within one valid round | A decision, action or experience |

Do not erase old experiences with new instructions or give old inferences a veto over authorship. First distinguish subjects, times and kinds of evidence. Preserve uncertainty when unresolved. For incompatible backstory changes show the author the impact and offer a separate timeline where necessary. Never invent a reconciliation.

## Reference-level explanation

### Advisory interface and commit authority

The [reading protocol](https://github.com/EmaFanClub/EverMemoryArchive/blob/v0.2.0/packages/ema/src/activities/reading-council.ts) and [host adapter](https://github.com/EmaFanClub/EverMemoryArchive/blob/v0.2.0/packages/use-ema/src/services/reading-plan.ts) show the reference implementation in `v0.2.0`. The host owns source material and slot mappings. The projections receive **different** single-use invocation identifiers even if slots overlap.

```text
InterestView   = { round, choices: [{ slot, draw }], wander }
ContinuityView = { round, choices: [{ slot, link: "byline" | "section" | "revisit" }] }
Advice         = { round, slots: number[] }  // interest 0..2; continuity 0..1
```

Only distinct slots in the current invitation are eligible. Reject additional fields, stale and cross-role responses. Reconcile by role, not completion order: first fresh, continuation, second fresh; deduplicate by slot and take at most two. On failure or timeout use the other role alone; no valid recommendations means no offer. Recheck directory, route, window and author version on single-use handoff. **Advice confers no authority to speak, commit, certify reading or write memory.**

### Inference and concurrency budgets

These are protocol constraints, not TOML settings. Account by subject, foreground/background path, model and billing window. A character turn, a provider request, a persistent session and a concurrency slot are four different units.

| Execution profile | Added adviser requests on direct replies | Background advisers | Failure or lack of budget |
| --- | --- | --- | --- |
| `local-only` (current default) | `extra_model_requests = 0` | `paid_advisers = 0`; only local policies during idle reading | Ignore invalid advice; retain the Actor |
| `advisory-async` (optional future) | Also zero; read only valid results already available | Explicit opt-in; initial pilot at most one paid recommendation in flight per subject, separately limited globally | Fall back immediately; no waiting, catch-up call or use of essential funds |

A background model may process minimal projections only within the authorized cognition pipeline. It must not start an independent session acting as the character. Do not fan out full transcripts. Reserve foreground capacity first. Bound background requests, input/output tokens, spend and deadline. Missing rates, unknown capacity or no global slot means no new paid advice. Coalesce identical work; cancel or discard stale results by subject, route, edition, evidence cursor and expiry. Cancellation is not a refund. Retries count. See [G-1/G-2](../specs/ARCHITECTURE.md).

Price each request by cache reads, uncached input and output at their respective rates, plus separate tool and media costs. Missing prices mean unknown, not free. Report foreground, idle, D₀/D₁ and incremental advisers separately. Never add host request counts to EMA turn records. Zero new requests does not guarantee unchanged tokens in the main request. Even with incomplete pricing report requests and all three token buckets, not a substitute rate from another model.

### First response and queueing

For reply-eligible input use timestamps from a single correlated chain:

```text
T_queue     = actor_start - enqueued
T_first_ack = first_confirmed_outbound - inbound_received
            = (enqueued - inbound_received) + T_queue
              + (first_confirmed_outbound - actor_start)
T_tail      = turn_end - first_confirmed_outbound
```

`inbound_received` is local receipt, not the user's clock. For batches record first and last arrival, counting user wait from the first. First token, tool completion, platform acknowledgement, user read and turn end are not interchangeable. Count missing receipts, silence, failures, timeouts and mismatches separately, never as zero latency. Without reliable correlation report only the observed segment.

**Current limitations**: the [foreground queue](../packages/use-ema/src/services/chat-session.ts) serializes turns per subject. An [idle turn](../packages/use-ema/src/services/companion-lifecycle.ts) also holds the queue, so inbound may wait for the entire turn. [Dispatch timing](../packages/use-ema/src/services/world-dispatch.ts) starts at the Actor call and does not measure end-to-end latency. Local policies wait in parallel with a default asynchronous timeout of 100 ms, clamped to 1–250 ms. Timers cannot preempt synchronous execution or bound the model, network or queue. This is not a first-response guarantee.

**Proposed control**: give inbound priority over queued idle work. Run cancellable computation outside the queue; validate and commit only current results inside it. Inbound invalidates disposable idle work. Reconcile irreversible actions before proceeding; do not resend. Background work must leave foreground inference capacity available. Parallel fan-out alone does not solve latency: a barrier still waits for the slowest model.

### Paid adviser admission tests (not enabled)

- Compare no advice, local policies and asynchronous advice with identical prefixes, models, tools and concurrency. Exercise bursts during idle work, stalls, reordering, budget exhaustion and changes in authorization.
- Hard gates: no new adviser inference on inbound, no barrier waiting for remote advice, no duplicate send. Respect allocated concurrency and daily spend. Fall back to local policies on breach.
- Proposed regression gate, not a live SLA: at least 200 correlated replies per arm per route. Report total attempts, missingness, P50/P95 for queue and first ack, failure rate and spend. First ack P95 must not regress more than 5% relative to local policies, with no increase in failures or missingness. Keep the default if data or pricing is incomplete or blind evaluation shows no user benefit.

### Existing seams

1. The base model and training supply dispositions and capacity. Anchors, persona and runtime prefix determine whom to portray. Memory and environment supply the journey so far. Versioned `origin-taste.json` supplements the portrayal, not model weights or immutable anchors. See [RFC-0004](RFC-0004-in-context-memory-index-and-os.md) and [Native](../docs/NATIVE.md).
2. [EmaActor and Worlds](RFC-0001-ema-worlds-and-actors.md) distinguish subject from environment. [Studio, Room, World and Life](../packages/use-ema/src/services/actor-runner.ts) share a [logical session](../packages/ema/src/cognition/actor-session.ts) and a [per-persona queue](../packages/use-ema/src/services/chat-session.ts). The foreground lease covers processes sharing the local store, not other machines. **A transport ID is not an identity.**
3. The [lifecycle](../packages/use-ema/src/services/companion-lifecycle.ts) distinguishes commitments from discovery windows. [Reading windows](../packages/use-ema/src/services/reading.ts) distinguish an offer from an opened excerpt. [World receipts](../packages/ema/src/cognition/world-posts.ts) and [trace parsing](../packages/ema/src/cognition/trace-parser.ts) bound what may be indexed. Preserve the confirmation semantics of each World; do not promise exactly-once delivery.
4. [RFC-0006](RFC-0006-memory-compaction.md) and [RFC-0007](RFC-0007-dreaming-and-background-consolidation.md) already govern compaction, dreaming and background commits. Workers can refine indexes and interpretations, not rewrite anchors by debate. Training, consolidation, author edits and acting have different write authorities.

### Visibility and authority

Multiple agents means divided judgment, not a full model per function or one self per private session. Welcome dissent. No participant may unilaterally promote a hypothesis, send a draft, or substitute a local goal for the subject's. Study overreach, contamination and disagreement as testable failure modes, not presumed motives.

No group chat or exchange of private reasoning. Parallel contributors receive different projections of a common snapshot. **One subject does not mean universally shared information.** Bind evidence to instance, persona, World, channel and scope. Cross-context dispositions do not authorize quoting another conversation.

| Phase | Contract |
| --- | --- |
| Frame | Host owns subject, route, round, author revision, evidence cursor and budget. Give each contributor only a minimal view and ephemeral references. |
| Propose | At most one response per invited role, including abstention. Only valid references and enums; no executable speech, addresses, commands or memory writes. |
| Reconcile | Authorization, evidence, user boundaries and existing commitments precede preference and novelty. Not a majority vote or first arrival. Keep the original foreground path without advisers. |
| Act | Return control to the original Actor. Sending, committing, saving and reading are separate actions. Revalidate scope and freshness. Inbound can supersede idle advice. Only outcomes support experiences. |
| Consolidate | Preserve lineage, corrections and revocation. Summarization cannot upgrade evidence. Votes, timeouts and retries are not character experiences. |

Multiple processes will need subject-scoped ownership, version checks, idempotency keys and receipt reconciliation. Do not retry uncertain delivery blindly or assume distributed exclusion. Preserve [RFC-0008](RFC-0008-ema-data-and-config.md) data boundaries and [G-1/G-2](../specs/ARCHITECTURE.md) foreground, budget and media rules for any remote implementation.

### First experiment: the next page

Begin with a choice that needs no speech.

- Use an existing authorized idle window. Remove skipped items before dispatch, including the revisit path.
- Interest nominates up to two fresh items. Continuity nominates at most one same-author, same-section or revisit lead grounded in a previously opened synopsis on this route. Neither sees the other's answer.
- Use round-local slots, not addresses. Preserve a fresh item, reserve room for continuity, coalesce overlapping evidence, cap at two. Discard late, failed, cross-round, out-of-set and instruction-bearing responses. Drop old suggestions on author revision mismatch.
- Offer only through the existing reading window. The Actor may skip both. Until an excerpt is opened, the trajectory must show zero reads. No extra send capability, model spend or background memory write.
- Replay the recent-reader counterexample and repair the temporal meaning of a disposition. This experiment is not an automatic resolver for all historical contradictions.

Start with in-process strategies; use isolated offline workers to exercise the protocol. No additional live model is required. Relationship advice, optional model-backed advisers and multi-host recovery follow only if comparisons justify their cost.

### P0 / P1 · One actor in changing surroundings

> **Historical proposal.** This section preserves the original design and acceptance tests. The current [Actor and World contract](../specs/ARCHITECTURE.md#actor-and-world) imposes no six-exchange limit. A change of listener alone does not require rebuilding context or restricting the Actor’s recall. See [recent dialogue selection](../docs/reference/memory.md#近期对话的选取) and [continuity across conversations](../docs/reference/actor.md#换了现场如何接续).

**P0 — Bind before recall.** [EMA core](../packages/ema/src/cognition/actor-turn.ts) checks the canonical persona directory, project, private space and source against an installation grant. [Studio](../packages/use-ema/src/services/actor-context.ts) renders the shared checkpoint, style anchor and authored revision. No grant means no shared projection. Do not inject an empty scene index as evidence of amnesia. No migration of prior history. QQ, groups, other actors and other users cannot borrow this projection or its transport.

- Read at most six completed private exchanges, scoped summaries and key facts, and the last day of the actor's own activity, reflections and displayed utterances. Exclude hidden annotations, action fields, orphans and drafts. Current activity expires after two minutes without a heartbeat. Recollection does not prove an object is still in place.
- The living service remains the sole activity writer. Its private snapshot is separate from the Inspector and contains no page text, wishes, visitor speech or reasoning. Only the matching live recipient's final caption receipt counts as displayed. Intent, pose receipts, audio requests and interruptions do not establish delivery of the entire line, let alone that anyone heard it.
- The current transport can resume only within the same visibility boundary. On a change, reconstruct from the committed log. [Memory projection](../packages/ema/src/cognition/actor-memory.ts) shows a rolled-up summary only if all its sources are visible; for a mixed epoch it can use the matching source scenes instead.

**P1 — Events change affordances, not identity.** A message, scheduled clock, nearby presence, arrival and call are five inputs to one actor. Only a message contains new speech. The executor owns timing, limits, observations and actions. It does not prescribe a personality for being alone or require a greeting. Proximity adds no call. Authorized visits and calls retain the current page, recent experience and uncompleted interests, without permission to advance a page, consume an interest or move the next scheduled turn. No local utterance is delivered without an eligible audience. Physical actions still require independent authorization.

**Counterfactual test.** Hold actor, clock, evidence and envelope constant; change only the event. Identity and projected experience must match. Change project, recipient or space: reject private recall. Expired or interrupted presentations do not count as completed utterances. Diagnostics retain source categories actually supplied and receipt timestamps, not private material or claims about what the actor thought. This is not another inference pass, an autonomy policy or a distributed writer lock.


### World action port (P0/P1)

A World declares stable skill IDs, labels and optional access scopes using its instance-local
`ctx.actions.register`; it binds `observe(actor)` and `start(actor,id,check,report)`.
The trusted host calls `hub.actionWorlds.get(world)?.offer(actor)`. Only the description and
allowlisted observations reach the Actor. Only a structured ID from that turn can be consumed
once by `choose`. An unavailable skill is knowledge, not authority. Do not parse player speech
or the Actor's dialogue to infer an action. Refusal, stop, cancellation and revocation are
immediate safety controls. Physical cooperation needs a separate partner decision.
Use World Access for protected effects even when listed. Recheck before execution and at
asynchronous boundaries. Trace selection, actual start, optional contact and the terminal
outcome separately. Do not turn a selection into a shared memory of success.
HD0 v2 uses this protocol with distinct transports for local Studio and the headless timer;
no second inference or queued replay. A visit alone grants no physical authority. No
new external access or movement of the visitor is implied by knowing an action.

## Invariants

### one-accountable-subject

> Every outward action has one attributable subject and an authorized execution path. Advisers only propose.

A model swap, session migration or contributor cannot acquire another speaking identity.

### provenance-before-inference

> Authorship, interpretation, advice and receipts cannot impersonate one another. Derived memories cannot gain certainty or visibility.

Correction and forgetting are part of memory. A new revision cannot invent events or onset dates.

### bounded-dissent

> Disagreement, late replies, replay and adviser failure cannot expand authority, block essential chat or become character experiences.

A reader can close the book in silence. Neither silence nor a missing vote means assent.

### no-inference-barrier

> Foreground decisions on inbound messages must not depend on the completion of additional adviser inference. The single-Actor path remains complete without advice.

This limits coordination dependencies, not provider latency.

## Drawbacks

One decision path can bottleneck. Additional participants increase latency, cost, exposure and failure modes; summaries may inherit the same error. Bound context, concurrency and waits. Keep a single-Actor control and rollback. Structural success does not prove good portrayal.

## Rationale and alternatives

Independent autobiographies diverge. One giant prompt obscures authority. Votes cannot decide history. Forbidding edits fossilizes initial misunderstandings. Prefer one accountable subject with zero or more contributors.

## Prior art

[World versus personal memory](RFC-0002-social-media-channel.md), [causal training replay](RFC-0005-script-to-persona-memory-training.md) and [D₀/D₁](RFC-0007-dreaming-and-background-consolidation.md) already define distinct boundaries. This proposal connects them without replacing their commits.

## Unresolved questions

How can Studio expose clashes without leaking conversations? How should model upgrades be judged? How do revocations reach offline copies and derived indexes? Which device may take over an unconfirmed action?

## Future possibilities

Use [RFC-0009](RFC-0009-memory-model.md) blind causal comparison on identical prefixes: single Actor, local policies, then model-backed advice. Reverse completion order and inject failures. Require zero unauthorized sends, scope leaks, fabricated receipts and stale overwrites. Compare first-token latency, resources, voluntary returns and restraint. Ask authors blindly about recognizability, independent choice and respect for disagreement, not engagement counts.

Let ordinary users see “encountered → chose → came back” alongside an explicitly authored trait in [Trajectory](../docs/TRAJECTORY.md), not agent logs. Allow “unknown.”

---

## Changes

### v1.2.0

- Specify private actor binding, shared evidence, environmental events and caption receipts.

### v1.1.0

- Reframe around the multi-agent protocol: execution units, interface, incremental costs, queue limitations, first-ack measurement and the paid pilot gate. Preserve continuity semantics and stable file names.

### v1.0.0

- Initial draft: author clarification, memory ownership, one subject, advisory collaborators and a falsifiable first experiment.
