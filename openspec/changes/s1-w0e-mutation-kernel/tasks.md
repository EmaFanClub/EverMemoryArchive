## 0. Current design gate

- [x] 0.1 Freeze the W0E implementation contract and inspect current LifeActivity, Mongo driver, DBService, Server, scheduler result handoff, S0, and A4 boundaries.
- [x] 0.2 Define implementation file ownership and runtime/channel/WebUI exclusions.
- [x] 0.3 Run strict OpenSpec validation and scoped diff checks.
- [ ] 0.4 Obtain Ops approval for baseline, snapshot/restore, transaction topology, migration/capacity, rollout/rollback, and authority activation.

## 1. Kernel contracts (blocked on 0.4)

- [ ] 1.1 Implement strict command/receipt/result/error schemas and RFC 8785 payload hashing.
- [ ] 1.2 Implement W8 pre-admission structural rejection with zero-side-effect instrumentation.
- [ ] 1.3 Implement operation capability, expected-revision, and authority-epoch validation.
- [ ] 1.4 Implement durable bounded Action attempts, heartbeat, fencing, retry, result-unknown, and needs-attention.

## 2. Persistence and transactions (blocked on 0.4)

- [ ] 2.1 Implement deployment-bound Mongo transaction capability probe and read-only fail-closed behavior.
- [ ] 2.2 Add additive collections/indices after conflict dry-run.
- [ ] 2.3 Implement the transaction that atomically CASes aggregate/receipt and inserts fact cursor, canonical events, and projection-outbox responsibilities.
- [ ] 2.4 Resolve unknown transaction commits from receipt/event natural keys without repeating domain work.

## 3. Projection and knowledge (blocked on 2)

- [ ] 3.1 Implement token/lease claimed, gap-detecting, checkpoint-CAS projection workers with bounded batches and zero provider calls.
- [ ] 3.2 Implement authenticated comparable fact snapshot tokens compatible with W0A as-of semantics.
- [ ] 3.3 Implement append-only ActorKnowledge ledger, visibility decisions, corrections/invalidation, and rebuildable projection.

## 4. LifeActivity adapter (blocked on 2)

- [ ] 4.1 Atomically map completed, partial, rescheduled, and not-achieved outcomes while preserving A4 status authority.
- [ ] 4.2 Preserve legacy missing-field compatibility without fabricating history, timestamps, evidence, owner/world, or events.
- [ ] 4.3 Expose a committed-fact port for runtime; do not implement runtime narrative or Memory projections here.

## 5. Migration and release (blocked on Ops)

- [ ] 5.1 Build isolated fixtures and a bounded default-dry-run conflict/migration manifest with idempotent reapply and unrelated-row invariance proof.
- [ ] 5.2 Complete baseline, snapshot, restore rehearsal, capacity sheet, staged rollout/rollback, and fixed `.ema_dev/runtime` verification.
- [ ] 5.3 Keep production authority unchanged through shadow; switch only with explicit fact-class epoch CAS.

## 6. Verification

- [ ] 6.1 Pass 100-way/two-process receipt races and payload-conflict zero-side-effect tests.
- [ ] 6.2 Pass CAS/fence/lease/heartbeat/revocation/old-epoch/long-request fault injection.
- [ ] 6.3 Pass transaction crash/unknown-commit, outbox replay/gap, 100/1000 backlog, and continuous-restart tests.
- [ ] 6.4 Pass LifeActivity outcome, Knowledge privacy, fact-token, four-dimensional independence, W8-zero-effects, and lifetime-bound matrices.
- [ ] 6.5 Pass focused and full tests/build, strict OpenSpec validation, diff check, Ops verification, and independent QA with P0/P1=0.

## 7. Ops-approved isolated G1 fixture (does not satisfy production-blocked items 1–5)

- [x] 7.1 Implement the executable pure-memory kernel under `packages/ema/src/w0e/**`, with no Server/DBService/provider/channel registration.
- [x] 7.2 Cover 100-way/two-instance race, replay/conflict, CAS/fence/heartbeat, timeout/result-unknown, restart-like recreation, bounded budgets/retry, epoch, W8 zero effects, events/outbox/token/Knowledge, four dimensions, and LifeActivity result mappings in focused tests.
- [x] 7.3 Verify transaction-probe fail-closed behavior and boot/midnight/reconciliation/no-candidate zero-provider behavior in the isolated fixture.
- [ ] 7.4 Obtain independent QA evidence for process-level races, replica-set transaction fault injection, 100/1000 projection backlog, migration/recovery, and production integration. This remains blocked by 0.4.

## 8. Isolated persistent G1 engineering evidence (still not production authority approval)

- [x] 8.1 Add an unregistered replica-set Mongo repository with additive named indexes, default dry-run, empty-sandbox-only apply, and idempotent reapply.
- [x] 8.2 Verify real OS-process 100-way natural-key admission and the 1/3/10/100 actor × 100/1000 backlog matrix with zero provider audit.
- [x] 8.3 Implement automatic request heartbeat/abort, worker fencing, retryAt admission, and server-authoritative actor-local visibility rejection.
- [x] 8.4 Add persistent atomic task/actor/world/global/monetary provider-attempt ledgers (default monetary cap zero) and independent four-dimensional operation state transitions.
- [x] 8.5 Verify transaction before-commit/unknown-after-commit recovery, restart resolution, and natural-key idempotency in the isolated replica set.
