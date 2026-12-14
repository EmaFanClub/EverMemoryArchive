# RFC-0010 One first person, many agents

[中文](RFC-0010-shared-identity.zh.md)

- Feature Name: `shared-identity`
- Start Date: 2026-12-14
- RFC PR: Pending
- Implementation PR: Separate

> **Status and provenance**: Draft · v1.0.0 · targeting `next`. A design contract, not a list of shipped features. Current mechanisms, the first experiment, and future work are distinguished below.

## Summary

**The character in an EMA instance owns the first person. No single inference owns the character.** Role-play is the medium; continuity is the promise. Models, prompts, memory engines and contributors are replaceable. They maintain one attributable life, not several independently authoritative autobiographies.

We want people to recognize and love a character over time. Both “that doesn't sound like her” and “I never expected her to like that, but it fits” matter. Affection does not mean obedience, message volume, retention or time spent. No claim about machine consciousness is required.

## Motivation

After a model change, a character can recite every shared event yet disregard boundaries the two parties have respected for years. Conversely, she might develop a taste for an author her companion dislikes, and be all the more endearing for it. Neither recall nor agreement alone distinguishes these cases.

An author may know a character long before finding the words to describe her. A character card is not a one-shot exam. If all we offered her were jokes, the fact that she opened one says little about her taste. A poor portrayal should not automatically become a training target.

**The day we understood the author is not necessarily the day she changed. Nor does it prove she was always like this.** Rendering “likes reading” as “liked reading before we met” can contradict “I only recently got into books” within the very same request. Correct the portrayal without demanding a fictional conversion story.

## Guide-level explanation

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

### Existing seams

1. The base model and training supply dispositions and capacity. Anchors, persona and runtime prefix determine whom to portray. Memory and environment supply the journey so far. Versioned `origin-taste.json` supplements the portrayal, not model weights or immutable anchors. See [RFC-0004](RFC-0004-in-context-memory-index-and-os.md) and [Native](../docs/NATIVE.md).
2. [EmaActor and Worlds](RFC-0001-ema-worlds-and-actors.md) distinguish subject from environment. [enqueueCompanionTurn](../packages/use-ema/src/services/chat-session.ts) serializes foreground mutations per persona. [World dispatch](../packages/use-ema/src/services/world-dispatch.ts) uses the persistent route session for inbound, deferred and idle turns. Studio also has a host session path. **Identity is not a session ID.** The in-process queue is not a distributed lock.
3. The [lifecycle](../packages/use-ema/src/services/companion-lifecycle.ts) distinguishes commitments from discovery windows. [Reading windows](../packages/use-ema/src/services/reading.ts) distinguish an offer from an opened excerpt. [World receipts](../packages/ema/src/cognition/world-posts.ts) and [trace parsing](../packages/ema/src/cognition/trace-parser.ts) bound what may be indexed. Preserve the confirmation semantics of each World; do not promise exactly-once delivery.
4. [RFC-0006](RFC-0006-memory-compaction.md) and [RFC-0007](RFC-0007-dreaming-and-background-consolidation.md) already govern compaction, dreaming and background commits. Workers can refine indexes and interpretations, not rewrite anchors by debate. Training, consolidation, author edits and acting have different write authorities.

### Who can say “I”?

Multiple agents means divided judgment, not a full model per function or one self per private session. Welcome dissent. No participant may unilaterally promote a hypothesis, send a draft, or substitute a local goal for the subject's. Study overreach, contamination and disagreement as testable failure modes, not presumed motives.

```text
World / Studio / scheduled wake
  → foreground queue: establish scope and freeze evidence
      ├─ interest: what might be worth exploring?    ┐
      ├─ memory: what did I actually encounter?      ├─ disagree or abstain; advise only
      └─ relationship: is now a good time to share?  ┘
  → check provenance, permission, version, deadline → one Actor may act or abstain
  → existing World execution and receipts → observable trajectory / memory → consolidation
```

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

### v1.0.0

- Initial draft: author clarification, memory ownership, one subject, advisory collaborators and a falsifiable first experiment.
