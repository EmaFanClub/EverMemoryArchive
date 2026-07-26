## Context

W7A extends legacy solo LifeActivity while preserving Goal evidence and Proposal causal boundaries. Acceptance requires durable replay and cross-process atomicity without touching protected runtime data.

## Decisions

1. The executable adapter uses an explicit absolute fresh external root, a required isolation marker, atomic rename and a cross-process no-follow exclusive lock file. Realpath checks reject `.ema_dev/runtime` and descendants.
2. One serialized authority state retains proof key, full-scope Activities, receipts, observations, settlements, Goals/evidence, Proposals, episodes and authority epochs.
3. Admission and settlement execute under the same backend lock and repeat epoch/CAS checks at publication. Same natural key/payload replays; changed payload fails closed.
4. Acceptance spawns distinct OS processes. Restart settles a receipt minted by a terminated process; competition runs 100 overlapping workers and requires exactly one authority effect.
5. Stale epoch is an explicit `undefined` repository denial consumed by the canary as `vetoed/AUTHORITY_EPOCH_STALE`, with zero envelope/trace/Activity/replacement effects.

## Four-card evidence

- Authority Safety: committed evidence only, exact scope, W8 zero effects, epoch and attempt fencing.
- Agency/Emergence: legal choice preserved, no deterministic substitute, accepted causal trace authenticated.
- Cost/Reliability: zero paid attempts, restart replay, crash-window recovery and cross-process effect at most one.
- Evidence/Operability: shared episode once, actor isolation, machine-verifiable runner and bounded stale disposition.

## Non-Goals

Production persistence, migration/apply, authority deployment, runtime wiring, provider/channel/outbound, WebUI changes and `.ema_dev/runtime` access remain NO-GO.
