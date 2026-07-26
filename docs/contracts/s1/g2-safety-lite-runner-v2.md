# S1 G2-Safety/Lite frozen runner contract v2

- **Run ID:** `s1-g2-safety-lite-v2-20260726`
- **Runner:** `g2-safety-lite-runner-v2`
- **Manifest schema:** `2`
- **Execution authorization:** `false`
- **Evidence scope:** `isolated-engineering-only`

This v2 is a new RB2 rebaseline contract, not a relabeling of v1. It freezes the current v2 source boundary so the run ID, schema, runner version/path, source hashes, and runner contract hash resolve to real bytes. It grants no provider execution, rollout, release, production actor/data, real-user display, channel, outbound, proactive, or authority/domain-write permission. A future executable lineage requires a separately registered requirement and fresh independent approval; registration remains for the project leader.

The isolated gate definition contains six normal fixtures and one controlled-timeout fixture. The first four normals cover completed, partial, rescheduled, and not-achieved; the remaining fixtures cover sensitive quiet/end and corrected-loop handling. Its frozen ceilings are seven text attempts, one per natural key, concurrency one, and zero Embedding/channel/outbound/production access. These ceilings describe the rebaseline fixture contract and do not authorize attempts.

Stages are `P0 -> N1 -> N2 -> T1`. In this v2, only deterministic zero-paid P0 and isolated evidence/manifest verification are runnable. `executionAuthorization=false` is immutable and fail-closed. Any paid execution requires a new contract lineage rather than mutation of v2.

The historical v1 document remains a record of the earlier preregistration. Its names and approvals, if any, do not bind or authorize v2.
