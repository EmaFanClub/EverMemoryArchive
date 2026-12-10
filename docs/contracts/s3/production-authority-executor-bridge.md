# S3 Production Authority / Executor / Legacy Bridge Contract

- **Canonical authority:** `s3_life_activities_v1`, `s3_activity_receipts_v1`, and `s3_committed_activity_events_v1`.
- **Production scope:** exactly `(realmId=default, worldId=ema-default, actorId=1, current persisted authorityEpoch)`.
- **Legacy boundary:** `life_activities` remains a daily-planning/Agenda compatibility projection only. It MUST NOT independently settle an S3 activity or advance Goal evidence.

## Legacy import matrix

| Legacy state | S3 import                                   |                                Executable | Evidence boundary                                 |
| ------------ | ------------------------------------------- | ----------------------------------------: | ------------------------------------------------- |
| `planned`    | `scheduled`                                 | yes, only after normal executor admission | none                                              |
| `cancelled`  | terminal `not_achieved`                     |                                        no | none                                              |
| `running`    | terminal `delivery_unknown_needs_attention` |                                        no | none                                              |
| `completed`  | terminal `completed`                        |                                        no | `imported_legacy_unverified`; never Goal evidence |
| unknown      | terminal `not_achieved`                     |                                        no | none                                              |

The reverse adapter is a lossy Agenda view marked `authority=s3_projection_only`. Legacy consumers may schedule/display it but may not write a second outcome.

## Admission and execution

Admission fails closed unless authority and kill switches are released, model/tool execution is enabled, and `executorAdapterId` names an adapter with transactional settlement, CAS, epoch fencing, and attempt fencing. There is no “queued now, executor later” production admission.

Receipts persist finite attempt count (default 3, hard max 10), generation/token, adapter, lease, retry deadline, settlement and terminal reason. `heartbeatExecution` extends only the matching live fenced lease. `failExecutionBeforeDispatch` retries only a proven zero-dispatch failure with repository-owned delay. `abortExecution` terminalizes nonretryable/operator aborts. Expired executing leases reconcile once to `needs_attention/delivery_unknown`; startup reconciliation is bounded to 100 and performs no model/tool/external dispatch.

Runtime may issue home capabilities later, but the input is frozen as `OperationScopedHomeCapabilityGrantInput`: it binds one operation/receipt/attempt generation and token, exact home/object IDs, capability, scope/epoch, and expiry. S3 does not issue the grant.

## Reads and migration

`listActivityReadDTOs` and `listReceiptReadDTOs` require current scope/epoch, cap limit at 100, and return an `{asOf, authorityEpoch}` snapshot with every DTO. `asOf` is bounded by repository time.

Migration/remediation is additive, replay-idempotent and dry-run by default. It never drops or deletes historical rows. Initial imports bind the real production scope/current epoch. Already-migrated bad-root rows use `remediateS3ImportedAuthority`: an immutable canonical superseding row receives the corrected root scope/current epoch/status while the original row remains archived with a supersession pointer. Current-scope authority reads therefore cannot return the stale row. Legacy source natural key and canonical aggregate are deduplicated, so replay or coexistence cannot create two current aggregates or two executable activities. Applying additionally requires exact actor-1 Owner/published-active-revision eligibility, exact current epoch, the migration switch, and operator `--apply`; batches publish a durable checkpoint transactionally. `scripts/s3-mongo-remediate.ts` requires `--revision` and `--epoch`, defaults to dry-run, and caps `--limit` at 1000. No production apply is authorized by this contract.

## Actor-disable and committed-fact recovery semantic

Actor disable is a **future-effect isolation fence**, not deletion or rollback of
canonical facts. Storage first closes effect admission for runtime generation
`G`, drains durable grants already dispatched under `G`, and only then commits
`enabled=false` and generation `G+1`. No provider, generic tool, host action,
outbound publication, actor-visible message/buffer/continuity write, S3
settlement, or live projection may begin without a durable grant bound to the
current enabled generation. A stale grant fails closed immediately before
irreversible dispatch; an external operation whose delivery cannot be proved is
classified delivery-unknown and is never blindly resent.

A committed S3 Event/Outcome remains authoritative, recoverable, and readable
after disable. Its projection responsibility records the runtime generation
that committed it. While disabled or stale, only the generation-aware,
effect-free canonical episode projector may rebuild the read model from that
fact. Legacy live state, STM, LTM/embedding, outbound, and other actor-visible or
provider-backed projections are quarantined as `runtime_generation_stale`.
Re-enable does not authorize replay of old-generation live effects; an explicit
new-generation remediation decision is required. This distinction preserves
fact recovery without making disable an actor-visible side-effect loophole.

The S3 selector identity is
`actorId + actorRuntimeGeneration + sourceOpportunityId + sourceGeneration`.
The same durable selection key is passed into the global low-level provider
attempt gate and consumed under a generation-bound runtime effect grant. Every
retry consumes that same lifetime budget identity; stale generation cannot
start provider dispatch or persist/settle authorship.
