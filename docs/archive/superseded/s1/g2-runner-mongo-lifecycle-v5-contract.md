# S1 G2 runner Mongo lifecycle contract v5

**Status:** executable safety contract for `g2-full-matrix-runner-v5` and `g2-diagnostic-runner-v4`.

1. Every G2 run owns only `<runDir>/mongodb`; production Mongo and `.ema_dev/runtime` MUST NOT be addressed.
2. The first CLI invocation atomically writes `mongodb-runtime-v1.json`, binding SHA-256 hashes of the run ID and absolute dbPath to one loopback port and replica-set name. Later invocations MUST verify that record and MUST NOT regenerate identity or reset data.
3. A stage starts one foreground-owned `mongod`, forces the recorded port, repairs only that one-member replica-set host through a direct connection, waits for PRIMARY, and normally stops it with `doCleanup:false`. No stage may leave a deliberate daemon running.
4. The stage-owner mkdir lock admits at most one process for a dbPath. A live owner causes fail-closed rejection. A dead PID lock may be reclaimed without deleting database bytes; malformed ownership data fails closed.
5. `s1_g2_lifetime_budget_v1` and model-execution admission documents remain in WiredTiger across pause/resume and CLI exits. Their `$setOnInsert` initialization is idempotent; completed attempts, reservations, settlement, and token usage MUST NOT reset. Existing natural keys remain exhausted after reopening.
6. Port conflict, runtime-record hash drift, replica-set identity drift, reconfiguration failure, or failure to elect PRIMARY aborts before provider construction/dispatch. No snapshot fallback or production database fallback is allowed.
7. Changes to the lifecycle, runner, budget, or guard source require a new runner contract version/hash and fresh Ops/QA source-byte approval. v4 full-matrix and v3 diagnostic approval bindings are superseded and MUST fail closed.
