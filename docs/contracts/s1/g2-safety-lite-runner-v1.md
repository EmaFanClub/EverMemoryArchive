# S1 G2-Safety/Lite immutable runner contract v1 (historical)

- **Run ID:** `s1-g2-safety-lite-v1-20260726`
- **Runner:** `g2-safety-lite-runner-v1`
- **Manifest schema:** `1`
- **Authority:** historical preregistration only; this contract is not an execution approval.
- **Supersession note:** v2 is a distinct RB2 rebaseline and does not reinterpret v1 bytes as v2.

G2-Safety/Lite is a separate lineage. It neither modifies nor inherits v14 semantics, manifests, checkpoints, evidence, or approvals. Fresh Ops and QA signatures MUST bind the exact Lite manifest bytes, runner version/hash, complete closed source list, dependency lock, and contract/quality bytes.

The immutable gate contains six normal cells followed by one controlled timeout. The first four normal cells cover completed, partial, rescheduled, and not-achieved exactly once; the remaining cells cover sensitive quiet/end and corrected-loop handling. Total text attempts MUST be at most seven, one per natural key, concurrency one. Embedding, channels, outbound, production-data access, questions, authority writes, retries, and proactive delivery are zero.

Stages are `P0 -> N1(first four) -> N2(last two) -> T1(timeout)`. Any first-four invalid response stops immediately; after N2 the runner stops if fewer than five of six strict responses are valid. Fallback never counts as strict-valid. T1 runs only after the normal threshold is met and must terminate after its one controlled timeout without retry or write.

Under EMA plan v2.0 and RB2, this contract is blocked reference material and does not replace Full G2, G3, or G4 for any rollout. Until fresh plan-hash-bound QA approval, it may only support isolated engineering fixtures with zero real-user display, production actor/data access, authority/domain write, channel/outbound, proactive behavior, and release credit.
