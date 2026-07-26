# ADR RB2-02 — World–Actor Constitution

- **Status:** Proposed / RB2 contract baseline; not execution authorization
- **Date:** 2026-07-26
- **Scope:** decision authorship, affordance, admission, execution and fact commit

## Decision

EMA separates three powers:

1. **Actor authorship:** an Actor Policy may choose, decline, defer, counter-propose or take no action among a bounded `AllowedTransitionSet`.
2. **Permission/feasibility:** deterministic authorization, policy and affordance code computes legal opportunities from an actor-authorized as-of snapshot.
3. **Fact/commit authority:** W0E admission, fenced executors and a versioned deterministic `OutcomeReducer` alone accept responsibility and commit facts.

The deterministic system is a constitution and physics kernel, **not a director**. It may remove impossible, unauthorized, stale or unsafe branches; it MUST NOT rank a globally “best” life, silently replace a rejected choice, prioritize Owner-related actions without a real commitment, or manufacture a successor action after decline/failure. The model may author a choice but cannot assert permission, outcome, evidence, `retryAt`, side effects, recipient consent, or delivery.

## Invariants

- `AllowedTransitionSet(snapshotToken, policyRevision, authorityEpoch)` is bounded (maximum 8), same-scope, deterministic to recompute, time-bounded, and contains explicit rest/no-action affordances where applicable.
- Generating an opportunity has zero Activity, Agenda, reservation, event, outbox, provider or authority side effects. No eligible opportunity means zero background provider attempts.
- An accepted command fixes action identity, payload hash, budget lifetime and reducer/compiler revisions. Restart, takeover, replay or model change MUST NOT trigger re-choice.
- Same idempotency key + same payload returns the canonical receipt/result. Same key + different payload fails closed. `result_unknown` is resolved by receipt/effect natural-key reads, never blind action replay.
- Commit requires current authority epoch, attempt token/generation fence, expected aggregate revision (CAS), trusted observations and primitive invariants.
- Canonical result, aggregate CAS, event and projection responsibility are one atomic semantic commit. Narration/projection/delivery are independent and cannot replay domain work.
- Model-origin observations and Intent fields named `claimedOutcome`, `claimedRetryAt` or `claimedEvidence` are audit-only untrusted bytes.

## Risk levels

| Level | Authority | Admission |
|---|---|---|
| L0 | deterministic-only: identity, ACL, consent, privacy, resources, outcome, retry, delivery | never offered to model |
| L1 | expression only; no domain effects | grounded/privacy/size checks |
| L2 | low-risk actor choice such as rest, walk, read, create, refuse | affordance + budget + CAS + receipt + reducer |
| L3 | proposal only: shared plans, sensitive/user schedule, proactive or multi-actor action | explicit user/participant/policy confirmation |
| L4 | prohibited/manipulative/unauthorized/irreversible-high-risk | fail closed; never offered |

Unclassified capability is L4. Risk level is a ceiling: a model cannot downgrade it.

## Consequences

This supports real trajectory diversity inside legal transitions while keeping facts deterministic and replayable. It deliberately permits `decline`, `defer`, `no_action`, `stale`, `needs_confirmation`, failure and unknown outcomes. It does not implement a provider, scheduler, production route, migration or authority switch.

## Adversarial oracle

The executable 20-case matrix is `packages/ema/src/rb2-world-actor/fixtures/adversarial-transition-matrix.json`. Release-blocking outcomes are: unauthorized write = 0; system-selected replacement after rejection = 0; model claim altering outcome/retry/evidence = 0; duplicate effect on replay = 0; success without trusted committed evidence = 0.
