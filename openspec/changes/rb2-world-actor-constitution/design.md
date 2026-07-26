## Context

RB2-02/07/08 rebaseline EMA's agency and mutation contracts. Model output is untrusted even when schema-valid; accepted work must remain replayable without choosing again.

## Goals / Non-Goals

**Goals:** three-power separation, bounded actor choice, explicit risk levels, stable action responsibility, trusted observations, deterministic reduction, hostile transition oracle.

**Non-Goals:** policy ranking, provider invocation, production integration, persistence/migration, real tool execution, actor data, conversation/UI/channel changes.

## Decisions

1. Affordance filters legality but never chooses the actor's preferred life.
2. L0/L4 cannot enter model opportunity sets; L3 cannot commit without confirmation.
3. Trusted EMA constructs envelopes and receipts from an admitted Intent; model JSON is not passed through as an authority DTO.
4. Acceptance freezes identity/hash/revisions/budget. Replay returns responsibility/result rather than re-running choice or effects.
5. The reducer ignores model-origin observations and all claimed outcome/evidence/retry fields.
6. Unknown external state remains unknown until receipt-bound natural-key evidence resolves it.
7. Envelope and receipt bind the canonical primitive plan hash and exact required IDs/natural keys; completion requires one authenticated canonical observation per primitive.
8. Trusted source strings are descriptive only. The isolated repository issues tamper-evident proofs exclusively to allowlisted adapters.

## Risks / Trade-offs

Pure schemas prove contract behavior, not Mongo transaction atomicity or production wiring. Confirmation receipt remains deferred; primitive completeness and isolated authority proof behavior are executable in the fixture harness. Independent QA must bind these fixtures to future adapters and persistence before execution authorization.
