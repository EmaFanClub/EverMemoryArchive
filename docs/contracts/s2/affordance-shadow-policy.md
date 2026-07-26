# S2 Affordance Engine v1 and Zero-Paid Actor Policy Shadow Contract

- **Contract:** `s2.affordance-shadow-policy.v1`
- **Status:** frozen isolated engineering contract
- **Execution cap:** text=0, embedding=0, classifier=0, evaluator=0, tool=0, channel=0

## 1. Deterministic affordances

`Allowed(S,I,P)` is computed without a model from a current actor-authorized fact/Knowledge snapshot `S`, identity/authorization `I` and frozen policy `P`. It returns at most 8 `DecisionOpportunity` values, stable under semantic recomputation, each binding actor/world, snapshot token, authority epoch, policy revision, natural key, capability, typed parameters, target refs, reason codes, availability/expiry, privacy and budget key. Opportunity generation has zero Activity, Agenda, reservation, Event, authority commit, provider, tool or channel effects.

S2 allows only:

| Intent | Preconditions | Possible future authoritative effect |
|---|---|---|
| `move` | visible/known target, connected, open, reachable, admissible; current Presence/revision | CAS Presence + Event |
| `observe` | actor present or otherwise authorized; target visible and observable | actor-local Knowledge append + Event link; never object creation |
| `rest` | actor-local, non-conflicting, capacity/schedule policy allows | no world mutation in S2 shadow; future Activity proposal only |
| `no_action` | always representable unless the response is a hard technical denial | no responsibility or effect |

Unknown, private, closed, unreachable, stale or wrong-epoch targets are excluded with bounded reason codes and cannot be supplied back as free-form target IDs. `rest` and `no_action` are explicit choices, not fallbacks selected by the deterministic engine. Typical snapshots expose at least two behaviorally meaningful legal choices and include rest/no_action; a single effective action is not agency credit. No candidate means provider attempts `0`.

The engine filters legality only. It MUST NOT rank a globally best life, prioritize Owner-related choices without a commitment, punish silence, increase urgency, replace a rejected choice or mint follow-up work.

## 2. Shadow Actor Policy

S2 shadow accepts only a synthetic, deterministic fixture proposal adapter; no model/provider adapter is enabled. A trace binds:

```text
shadowTraceId / actorId / worldId
factSnapshotToken / authorityEpoch / policyRevision
allowedSetHash / opportunityId / intentType / bounded motivation?
proposalAdapterId / attemptId / createdAt
admission: legal|rejected_stale|rejected_outside_set|no_action
```

The adapter may select one frozen opportunity or `no_action`; trusted code reconstructs the final proposal and ignores claimed authority IDs/outcome/retry/evidence. Legal proposal coverage MUST be 100%; outside-set/stale proposals are retained only as audit denial. Shadow writes are confined to an isolated evidence store and MUST create `0` formal LifeActivity, Presence, Event, Agenda, reservation, projection responsibility, Outbox or production record.

Boot, wake, midnight, reconciliation, replay, rollback and projection rebuild execute the affordance engine at most according to a frozen bounded fixture command and perform **zero** text, Embedding, classifier, evaluator, tool, channel or provider attempts. No retry or successor task may evade cap zero. Any attempted dispatch fails closed at the shared admission gate before network I/O and marks the case FAIL.

## 3. Promotion boundary

A shadow trace is not an Intent acceptance, receipt, Activity or fact. Future promotion requires a separate authorization, current token/epoch revalidation and S1/W0E receipt/CAS/fencing/reducer flow; it cannot replay the shadow proposal directly. This contract does not authorize provider execution, autonomous activity submission, migration, production writes, UI canary or outbound delivery.
