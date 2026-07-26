# RB2-07 ActivitySuccessPolicy

**Policy revision:** `rb2.activity-success-policy.v1` · **Executable implementation:** `packages/ema/src/rb2-world-actor/`

## Authority and completeness

A LifeActivity outcome is derived only from a current `CommitReceipt`, current CAS/epoch, repository-authenticated fenced `ExecutionObservation[]`, and this deterministic policy. `ActionEnvelope` freezes a canonical primitive plan hash plus the exact ordered required primitive IDs. Admission copies that identity and each primitive natural key into the receipt.

`completed` requires exactly one canonical `succeeded` observation for every required primitive. Each observation must match action, plan hash, primitive ID and natural key, current attempt token/generation/epoch, and a cryptographic proof issued by an allowlisted isolated adapter repository. Merely claiming `sourceKind: kernel|trusted_tool` is not authority. Missing, duplicate, wrong-source, wrong-natural-key, wrong-plan, or mixed-status sets fail closed and cannot complete.

A complete all-`partial` set may yield `partial`. A canonical `unknown`/timeout yields `result_unknown`; recovery rereads each effect by its bound natural key and does not blindly invoke a provider or effect. Exhausted finite attempts yield `needs_attention`/`not_achieved`, never a replacement Activity.

## Explicitly non-authoritative

Model prose, Intent/tool-call arguments, evaluator scores, Memory, summaries, narrative/UI/projection state, model confidence, claimed outcome/evidence/retry time, and caller-manufactured trusted source strings or proofs MUST NOT change reducer output. Repository proofs cover the complete immutable observation payload; tampering invalidates them.

## Idempotency and recovery

The isolated receipt repository demonstrates same-key/same-payload responsibility replay, same-key/different-payload rejection, takeover fencing, natural-key effect reread, and authority/provider/effect/replacement counters. Once committed, a receipt's canonical result replays before current-state checks. Retry time comes only from the bounded server policy.
