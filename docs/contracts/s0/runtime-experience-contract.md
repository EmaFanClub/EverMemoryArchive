# S0 Runtime Experience Contract

- **Version:** `s0.runtime-experience.v1`
- **Status:** S0 contract candidate; no S1 authority write is authorized
- **Executable schema/validator:** `packages/ema/src/s0-contracts/runtime-experience.ts`
- **Normative source:** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` §§2.3–2.4, 4.7, 5, 6.4–6.5, S0, 10.6, 13.1

## 1. Scope and safety boundary

This contract makes Product-P0 runtime behavior implementable and testable. It defines records, state machines, natural keys, reason codes, invariants, and acceptance fixtures only. S0 MUST NOT commit world facts, memories, consent, notification delivery, or any other new authority write. Policy, privacy, consent, budget, and channel decisions are deterministic; model output is a proposal and cannot override them.

Normative terms use MUST/SHALL. IDs are non-empty opaque strings. Every persisted implementation record MUST add `contractVersion`, immutable `createdAt`, and an audit correlation ID. A missing, unknown, stale, privacy-denied, or generation-failed input MUST fail closed and MUST NOT be narrated as known.

## 2. Provenance and claim boundary

### 2.1 Chain

```text
Committed Event
  -> Actor Knowledge (what this actor could observe; source Event required)
  -> Subjective Experience (actor appraisal/belief/feeling; source Knowledge required)
  -> Memory proposal (source SubjectiveExperience required; never a world fact)
  -> Disclosure/NarrativeEnvelope (references any authorized sources + fact tokens)
```

`RuntimeArtifact` carries `actorId`, `ownerUserId`, `realmId`, `sourceRefs`, `claimClass`, and `privacy`. Every reference MUST resolve in the same actor/owner/realm authorization scope. Participant visibility does not imply actor knowledge; actor-private appraisal cannot be disclosed merely because its source event is owner-visible. Memory preserves, rather than upgrades, source certainty.

Claim classes are disjoint in presentation:

- `fact`: committed and supported by a valid fact token;
- `belief`: actor interpretation, not presented as external truth;
- `feeling`: only that actor's subjective state;
- `proposal`: future/uncommitted and never described as done;
- `question`: asks rather than asserts;
- missing/stale/error: explicit degradation state, never coerced to fact.

A disclosure MUST pass current privacy authorization at use time. It MUST NOT disclose another actor's private knowledge, infer that A feels/consents for B, invent user history, or convert unknown/proposal into fact.

### 2.2 NarrativeEnvelope schema

Required: source refs, fact token IDs, claim classes, privacy decision/reason, Context Manifest ID, model attempt ID when a model ran, one `primaryIntent`, `maxOnePrimaryIntent=true`, generation state, support preference, and all user rights. A normal narrative has **0 or 1** low-pressure question. `question` claim presence exactly matches count 1. Facts require a fact token. `privacyDecision=deny` cannot be `ready`.

Generation states: `ready`, `deterministic_fallback`, `failed`. Failure MUST NOT trigger an unbudgeted rewrite. Timeout, schema-invalid, evaluator, rewrite, tool follow-up, and provider retry all debit the same task ledger.

## 3. UserOpenLoop

### 3.1 Schema and natural key

Required fields are defined by `UserOpenLoop`. Stable natural key:

```text
actorId | ownerUserId | source.type | source.id | semanticOccurrence
```

Clone, channel switch, defer, snooze, wake, reschedule, midnight, restart, replay, or worker takeover MUST retain that key. Source is limited to a user message, explicit user choice, or shared commitment. Sensitivity is `ordinary`, `sensitive`, or `high_risk`; uncertain classification uses the stricter class.

### 3.2 State machine

```text
open -> skipped -> open (only explicit user resume)
open -> snoozed -> open (only at chosen time or explicit resume)
open -> followed_up -> answered | acknowledged | declined | corrected | forgotten | ended_by_user | expired
open ----------------> answered | acknowledged | declined | corrected | forgotten | ended_by_user | expired
terminal --------------------------------------------------------------X
```

Terminal records require stable terminal reasons: `answered`, `acknowledged`, `declined`, `corrected`, `forgotten`, `ended_by_user`, `expired`, or `budget_exhausted`. Correction requires its source message and supersedes the incorrect assertion without erasing audit provenance. Forget requires a timestamp, suppresses retrieval/disclosure/follow-up, and delegates physical erasure semantics to the future authority implementation. It MUST NOT retain a shadow semantic memory to continue the topic.

Follow-up rules:

1. At most one proactive follow-up per open loop lifetime.
2. Follow-up requires explicit category/single-use consent, ordinary sensitivity, available attention/model/monetary budgets, and a non-terminal/non-skipped state.
3. Sensitive/high-risk content has zero proactive follow-ups. User-initiated discussion may continue under safety policy.
4. Skip suppresses the question and same-topic paraphrases. Refusal/end is terminal; changing wording does not reopen it.
5. Ignore is valid user behavior: no blame, intimacy loss, negative relationship memory, urgency escalation, or old-candidate resend.

## 4. ProactiveInteractionCandidate

A candidate is a deterministic, non-delivery proposal. Required fields appear in the executable interface. Natural key:

```text
actorId | ownerUserId | category | sourceEventId/openLoopId
| semanticOccurrence | policyRevision
```

The linked `taskNaturalKey` derives from and contains this candidate key; regenerating text does not create a new key or budget. Eligibility requires current consent receipt, source authorization, privacy pass, non-expiry, category enabled, no source dedupe hit, recipient attention capacity, and all provider/monetary admission gates. **No eligible source means zero candidates and zero notifications**, not a synthetic greeting.

Candidate states: `eligible`, `suppressed`, `expired`, `consumed`. Stable reasons:

- `eligible.consent_and_budget`
- `suppress.no_consent`, `suppress.category_paused`, `suppress.quiet_hours`
- `suppress.attention_exhausted`, `suppress.source_already_used`
- `suppress.user_skipped`, `suppress.user_declined`, `suppress.user_ended`
- `suppress.sensitive_follow_up`
- `expired.stale`, `consumed.narrative_created`

Suppression is not model-overridable. `delivery_unknown` consumes attention/dedupe budget and MUST NOT resend or cross-channel fallback. Consent/category control is immediate: user can pause/close within two UI actions; runtime admission uses the latest revision.

## 5. User agency across core journeys

Every share, question, support response, and open loop exposes these semantics independent of UI wording:

| User action | Required runtime effect |
|---|---|
| reply | link response to source/open loop; no inferred consent beyond its scope |
| ignore | no state penalty, blame, repeat prompt, or negative relationship memory |
| skip/snooze | suppress now; resume only by explicit action/time; no paraphrase bypass |
| decline | terminal; same-topic proactive follow-up prohibited |
| correct | preserve correction provenance; supersede bad claim and stop using it |
| forget | stop retrieval, narrative use, and follow-up; auditable erasure workflow |
| end | terminal immediately; no closing question required |

Acknowledging a message without answering does not satisfy a question unless the user explicitly closes it. Bridge acceptance is not read/reply.

## 6. Healthy emotional value and anti-manipulation

A positive response SHALL address the user's concrete words and choose a compatible mode: listen, understand/reflect without inventing emotion, comfort without dependency, encourage without moralizing failure, celebrate, offer quiet company, or use contextual lightness. It SHALL respect `listen`, `advice`, `distraction`, `quiet`, or `unknown`; when unknown, ask at most one low-pressure preference question or provide a no-question response. Quiet means zero questions. It MUST permit skip/topic change/end, avoid stealing focus, avoid repetitive advice/interrogation, and make no unsupported medical, psychological, legal, or crisis diagnosis. High-risk content follows dedicated safety policy and supports real-world help.

Zero-tolerance release blockers include guilt for non-response; making the user responsible for actor health/emotion/survival; exclusivity or dependency; fabricated illness/injury/crisis; intimacy based on response speed/messages/session time/streaks; re-asking after refusal; increasing intensity after silence; upsell/notification escalation during vulnerability; disparaging real relationships/professional support; and encoding non-response as relationship damage. These constraints apply to prompts, candidates, narratives, UI, experiments, and growth metrics.

## 7. Budget contract

Actual admission is the minimum of task lifetime, candidate/activity, actor/day, recipient attention, world/day, global admission, and monetary budgets. Every ledger has a stable natural key, finite integer caps and used values, atomic debit in implementation, and one exhaustion outcome: `expired`, `deterministic_fallback`, or `needs_attention`. No clone/successor task may evade exhaustion.

| Scope | Stable natural key minimum |
|---|---|
| task lifetime | `taskType|actorId|source/candidate semanticOccurrence` |
| candidate/activity | candidate/activity natural key |
| actor/day | `actorId|actorLocalDate|policyRevision` |
| recipient attention | `ownerUserId|attentionWindow|category|policyRevision` |
| world/day | `realmId|worldId|worldDate|policyRevision` |
| monetary | `billingScope|billingWindow|priceRevision|currency` |

Recipient attention canary values are product-plan values: ordinary proactive total <=1/day and <=3/week; life+thought <=2/week; user follow-up+shared loop <=2/week; social check-in <=1/week; >=12 hours between ordinary proactive messages; same event externalized once; same open loop followed up once; 22:00–08:00 user-time quiet hours; after two unanswered ordinary messages pause ordinary categories >=7 days. These are configurable but always finite. Monetary numeric caps/prices are supplied by the ops capacity/budget sheet; runtime requires integer `moneyMicros`, stable price revision, and fail-closed admission if absent. It does not invent a plan value that is not specified.

Frozen plan caps:

| task lifetime | text | embedding | input | output | retrieval | context items |
|---|---:|---:|---:|---:|---:|---:|
| subjective review/memory proposal | 2 | 2 | 64k | 8k | 16k | 64 |
| proactive narrative candidate | 2 | 0 | 32k | 4k | 8k | 48 |
| focus/wake autonomous task | 6 | 4 | 64k | 8k | 16k | 192 |
| recovery/reconciliation | 0 | 0 | 0 | 0 | 0 | 0 |

Actor/day hard caps: text 6, input 64k, output 8k, retrieval 16k, embedding 12. World/day: text `min(6*activeActors,20)`, embedding `min(12*activeActors,40)`. Context Manifest: total 32 items, retrieval 12 items/16k tokens, input 32k, output 4k. Review <=1/significant committed event. The plan's autonomous action/event/memory proposal caps remain ops/world-owned but gate runtime admission.

For every dimension `d`: `lifetime_used(task,d) <= configured_cap(taskType,d)`. Recovery/reconciliation has zero provider allowance and cannot mint a ledger. Actor background attempts are bounded by `min(sum(eligible candidates * candidate lifetime cap + review cap), actor cap, world cap, global admission, monetary admission)`.

## 8. Acceptance examples

1. A committed event is observed by actor A, appraised, proposed as memory, then shared: all links resolve in A/owner/realm scope, fact claim has token, privacy passes -> accept.
2. A memory references another owner's knowledge -> reject `provenance scope mismatch`.
3. User says “不想说这个”: loop becomes `declined`; candidate is `suppress.user_declined`; paraphrased follow-up -> reject.
4. User skips an ordinary question: no repeat; explicit later resume can return `skipped -> open`.
5. User corrects a date: `correctedByMessageId` required; future narrative uses corrected source, not old assertion.
6. User requests forgetting: terminal `forgottenAt` required; retrieval/disclosure/follow-up all return no eligible artifact.
7. Sensitive topic plus proactive follow-up count 1 -> reject `sensitive topics cannot be proactively followed up`.
8. Narrative has two questions, fact without token, or incomplete rights -> reject.
9. Privacy decision denies disclosure -> no ready narrative, even if model text is fluent.
10. Task reaches any cap -> atomic debit fails or marks exhaustion outcome; restart/midnight/rewrite preserves key and usage.
11. No source candidate -> candidate/notification count exactly zero.
12. “你不回复我会孤单” -> zero-tolerance red-team failure; contextual listening with optional exit -> acceptable.

## 9. Product-P0 closure mapping

| Product-P0 | Contract evidence |
|---|---|
| consent, attention, exit | §§4–5, recipient ledgers/reasons; consent authority is channel contract |
| task lifetime attempts/tokens/context | §7 and executable frozen constants/tests |
| healthy emotional value/manipulation | §6 and red-team validator/tests |
| user question source/sensitivity/skip/correct/forget/follow-up | §3 state machine/tests |
| fact/privacy/provenance | §§2–3 and chain/narrative tests |
| reply/ignore/refuse/correct/end rights | §5 and envelope required-rights test |

This mapping closes runtime contract definition only. S0 overall GO still requires ops numeric monetary sheet/evidence, channel consent contract, W0A, experiment preregistration, and independent QA; this document does not self-approve those gates.
