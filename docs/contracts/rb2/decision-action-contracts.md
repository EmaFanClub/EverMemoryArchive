# RB2-08 Decision and Action Contracts

**Version:** v1 · **Boundary:** isolated executable authority harness; no production/provider/data wiring

Canonical schemas and the harness live in `packages/ema/src/rb2-world-actor/`.

`DecisionOpportunity` and `AllowedTransitionSet` describe bounded legal possibilities. `Intent` is untrusted input; rejection, decline, defer, and no-action produce no deterministic replacement. `ActionEnvelope` is trusted-code output and binds identity, payload, CAS/epoch, finite attempts, canonical primitive plan hash, exact required primitive IDs, and per-primitive effect natural keys. `CommitReceipt` preserves those bindings.

`ExecutionObservation.sourceKind` is descriptive, not authorization. Settlement requires an allowlisted adapter identity and repository-issued HMAC proof over the whole observation. Callers/models cannot obtain authority by sending `trusted_tool` or mutating a signed observation.

| Case | Required result |
|---|---|
| same key + same payload | replay one receipt/responsibility; no provider/effect/re-choice |
| same key + different payload | reject payload; no replacement |
| changed revision / old epoch | `rejected_cas` / `rejected_fence` |
| takeover | increment generation/new token; old observation fenced |
| unknown external result | natural-key effect reread; no blind replay |
| missing/duplicate/wrong source/wrong key/mixed primitives | fail closed; never `completed` |
| all required canonical observations succeed | `completed` |
| exhausted attempts | `needs_attention`; no successor action/budget |

The v2 adversarial fixture is a parameterized, executable 20-case matrix. Every row supplies operation/input/expected fields and is executed by Vitest, including disposition and repository authority/provider/effect/replacement counters.
