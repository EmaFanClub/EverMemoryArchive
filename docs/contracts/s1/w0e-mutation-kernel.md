# S1/W0E Mutation Kernel Contract

- **Contract:** `s1.w0e-mutation-kernel.v1`
- **Status:** implementation-ready design; **authority activation is NO-GO until the Ops gate**
- **Scope:** one synthetic actor in an isolated sandbox, then allowlisted non-outbound UI
- **Normative inputs:** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` §§7.2–7.5 and S1; S0 W0A/runtime/channel contracts; Stage A A4 activity contract; `docs/project/S1_EXECUTION_PLAN.md`
- **Current change boundary:** this contract and `openspec/changes/s1-w0e-mutation-kernel/**` only. It does not change a production route, worker, schema, migration, authority epoch, or provider path.

Normative terms are MUST, MUST NOT, and SHALL. This contract extends, and does not relax, the S0 and Stage A contracts. `LifeActivity.status` remains the sole activity business truth; Agenda remains a rebuildable one-way projection.

## 1. Decision and invariants

W0E is implementable on the current modular monolith, subject to the transaction and Ops gates below. The accepted write shape is:

```text
Route / scheduler result adapter / tool adapter
  -> trusted AuthRoot binds requester and owner
  -> pre-admission W8 shape gate
  -> MutationApplicationService
  -> receipt + capability + authority-epoch validation
  -> fenced Action attempt
  -> deterministic domain command
  -> Mongo transaction: aggregate CAS + receipt result + canonical event(s)
                        + canonical projection-outbox responsibility + fact cursor
  -> bounded no-provider projectors
       -> Actor Knowledge ledger/projection
       -> legacy LifeActivity effects/read projections
  -> W0A reads / runtime fact consumer
```

The following invariants are unconditional:

1. One `(realmId, worldId, idempotencyKey)` identifies one command lifetime. A canonical payload hash identifies its immutable meaning.
2. Same key and same hash returns the same canonical result; same key and another hash returns `IDEMPOTENCY_PAYLOAD_CONFLICT` before action/effect/provider work.
3. A committed fact exists only after aggregate CAS, receipt result, canonical event, event cursor, and projection-outbox responsibility commit atomically.
4. Model prose, Memory, Knowledge projection, Agenda observation, HTTP success, bridge acceptance, and platform delivery never create or revise a domain fact.
5. Every automatic retry is persisted, finite, and attached to the original command/action/task lifetime. Exhaustion enters `needs_attention`; no successor command/activity/task is synthesized.
6. A lost token, expired lease, revoked capability, stale expected revision, old authority epoch, event gap, or unproved transaction capability fails closed.
7. `result_unknown` is terminal for automatic execution. It states neither success nor failure and is never blindly retried.
8. Boot, midnight, migration, reconciliation, outbox replay, and projection repair are bounded and make zero provider attempts.
9. Before W8, a request that represents more than one participant/actor fails at the structural gate with the zero-side-effect guarantee in §11.

## 2. Command, canonicalization, and receipt

### 2.1 Command envelope

```ts
interface MutationCommand<TPayload> {
  schemaVersion: "s1.w0e.command.v1";
  requestId: string;
  correlationId: string;
  idempotencyKey: string;
  realmId: string;
  worldId: string;
  requester: PrincipalRef;       // informational on wire; replaced by AuthRoot
  actorIds: [number];            // exactly one in S1; tuples of other sizes reject
  actionType: string;
  targetRefs: EntityRef[];
  expectedRevisions: Array<{ ref: EntityRef; revision: number }>;
  capabilityId: string;
  authority: { factClass: string; epoch: number };
  payload: TPayload;
}
```

AuthRoot MUST replace wire requester/owner bindings with trusted session/channel/service bindings. The receipt scope is `(realmId, worldId, idempotencyKey)`. Request IDs are tracing data, not idempotency keys.

### 2.2 Canonical payload hash

`payloadHash = "sha256:" + hex(SHA-256(JCS(hashEnvelope)))`, where JCS is RFC 8785 canonical JSON and `hashEnvelope` contains:

- command schema version, trusted principal/owner identity, realm/world;
- the single actor ID, action type, sorted typed target refs;
- sorted expected revisions;
- operation capability ID and bound authority fact class/epoch;
- normalized domain payload.

The hash excludes `requestId`, `correlationId`, receipt timestamps, lease/token values, generated IDs, and retry counters. Values with ambiguous canonical form (non-finite numbers, binary without an explicit encoding, duplicate normalized keys, unknown fields, unnormalized dates) MUST return `INVALID_COMMAND` before receipt insertion. Payload normalization is versioned; a schema-version change requires a new idempotency key unless the canonical bytes remain contractually identical.

### 2.3 Receipt states and replay

```ts
type ReceiptState =
  | "accepted" | "executing" | "committed" | "rejected"
  | "failed_retryable" | "result_unknown" | "needs_attention";

interface MutationReceipt {
  contractVersion: "s1.w0e-mutation-kernel.v1";
  realmId: string; worldId: string; idempotencyKey: string;
  payloadHash: string; actionId: string; state: ReceiptState;
  authorityFactClass: string; authorityEpoch: number;
  generation: number; attemptCount: number; maxAttempts: number;
  currentAttemptToken?: string; leaseUntil?: number;
  canonicalResult?: CommittedResult | RejectedResult | UnknownResult;
  retryAt?: number; needsAttentionAt?: number;
  createdAt: number; updatedAt: number;
}
```

A unique index on receipt scope decides the 100-way race. Insert uses `$setOnInsert`; duplicate-key recovery re-reads by exact scope. Hash comparison precedes claim. A terminal same-hash replay returns the persisted `canonicalResult` byte-for-byte in meaning (including event IDs, revision, and token) with response disposition `replayed`; it does not create another event or outbox item. An in-flight same-hash request returns the existing operation status or participates only through the repository claim protocol; it does not start parallel work.

## 3. Action execution, CAS, fencing, and unknown results

An Action has immutable `actionId`, receipt scope, aggregate targets, generation, bounded attempt policy, and append-only attempt audit. Attempt claims use a fresh random token and wall-clock lease. A claim is valid only while all of these still match persisted state: receipt/action state, generation, token, live lease, capability revision, authority epoch, and expected aggregate revisions.

The worker MUST call `assertLiveFence`:

1. immediately after claim;
2. immediately before every provider/model/external-tool attempt;
3. after every such attempt;
4. immediately before transaction commit;
5. before publishing any success-bearing narrative responsibility.

Heartbeat renewal is conditional on the same token/generation/epoch and never extends the command lifetime or retry budget. A stale worker cannot settle, retry, emit an event, enqueue narration, or update an aggregate.

CAS mismatch returns `REVISION_CONFLICT` and no event. It is not automatically re-planned by a model. A deterministic caller may submit a new command with a new idempotency key and explicitly observed revisions.

External effects require a provider natural key and operation-scoped provider capability. A timeout or lost fence after dispatch, where provider acceptance cannot be proved, atomically settles the Action and receipt as `result_unknown`. Automated execution and delivery stop. Only a bounded status inquiry using the same provider natural key may later create a *new evidence event* that confirms success/failure; it must not rewrite history or repeat the effect.

## 4. Transaction capability and atomic commit

### 4.1 Required capability

S1's existing `LifeActivity` document, receipt, canonical event, event cursor, and outbox responsibility occupy multiple documents. Therefore the S1 authority path requires a real Mongo multi-document transaction. Application-level ordered dual writes are forbidden.

At startup/dark launch, a `TransactionCapabilityProbe` MUST use the configured driver and deployment to execute and abort/commit a disposable, realm-isolated two-document transaction, verify session/transaction support and majority acknowledgement, and persist a capability observation containing deployment fingerprint, driver version, checked time, expiry, and result but no secret URI. A cached observation is accepted only for the same deployment fingerprint and within its bounded TTL. The command path rechecks the observation before claim and treats transaction-labelled errors conservatively.

If capability is absent, stale, or cannot be proved, startup may remain read-only, but mutation admission returns `TRANSACTION_CAPABILITY_UNAVAILABLE` **before model or external tool execution**. The only alternatives are a future reviewed single-document aggregate design or persistent saga with equivalent proof; neither is approved by this contract.

### 4.2 Commit unit

One transaction MUST:

1. re-read and fence receipt/action/capability/epoch;
2. CAS the `LifeActivity` (or future aggregate) expected revision and execution token;
3. allocate a monotonically increasing `(realmId, worldId)` fact cursor;
4. insert one or more immutable canonical events with unique `(worldId, actionId, eventOrdinal)`;
5. insert projection-outbox responsibilities with unique `(projectorName, sourceEventId, projectorVersion)`;
6. persist the terminal/retry receipt result and Action attempt audit.

A transaction with an unknown commit result MUST resolve by reading the receipt and event natural keys, not by rerunning domain work. If persisted commit cannot be proved, settle `result_unknown` and require attention. `CommittedResult` is returned only when the canonical receipt proves the commit.

## 5. Canonical events, outbox, and fact tokens

```ts
interface CanonicalEvent<TBody> {
  eventId: string;
  eventType: string;
  eventVersion: 1;
  realmId: string; worldId: string;
  actionId: string; eventOrdinal: number;
  aggregateRef: EntityRef; aggregateRevision: number;
  actorIds: [number];
  occurredAt: number; capturedAt: number;
  visibility: VisibilityDescriptor;
  body: TBody;
  factCursor: string; // zero-padded unsigned decimal or equivalent ordered storage value
  authorityFactClass: string; authorityEpoch: number;
  causationId?: string; correlationId: string;
}
```

Events are append-only. Corrections are new events that reference superseded assertions/events. Different visibility classes MUST use separate events when a body cannot be safely redacted. The outbox is a durable projection responsibility, not channel delivery. Projectors claim by token/lease, detect cursor gaps, and advance checkpoints with CAS only after idempotent writes. A gap enters `needs_attention`/full authorized rebuild; it never skips forward.

A `factSnapshotToken` is an authenticated opaque encoding of `(tokenVersion, realmId, worldId, authorityFactClass/epoch lineage, factCursor, authorization/privacy revision)`. It is comparable only by the server for the same lineage. It proves that committed facts and authorization were readable through that cursor; it is not minted from wall time and cannot describe an uncommitted event. S1 issuance/consumption MUST remain compatible with the W0A snapshot contract.

## 6. Knowledge ledger and projections

`ActorKnowledgeLedger` is append-only and actor-local. Its natural key is `(realmId, worldId, actorId, sourceEventId, assertionOrdinal, knowledgeRevision)`. Each assertion records source event/cursor/token, visibility decision and policy revision, epistemic state (`observed | reported | inferred | disputed | corrected | invalidated`), confidence where applicable, and captured time. Absence means unknown.

`ActorKnowledgeProjection` is rebuildable from authorized ledger rows. It stores source watermark/checkpoint and revision; it never edits the canonical event. A correction appends a new ledger row and projects supersession/invalidation. A projector MUST prove that the event visibility grants this actor access; same-world membership alone is insufficient.

SubjectiveExperience, episodic Memory proposal, disclosure candidate, and narrative are downstream runtime-owned projections. They require actor-local Knowledge source refs and a valid fact token. They cannot write back to Event, Knowledge ledger, `LifeActivity.status`, or result receipts. A failed/missing projector yields stale/unknown/failed, never a fabricated known fact.

## 7. Existing LifeActivity result-to-event adapter

The S1 adapter consumes the already validated `LifeActivityAttemptResult` draft only after the A4 activity attempt is claimed and fenced. The draft remains non-authoritative. The canonical outcome vocabulary is deliberately separate from `LifeActivity.status`:

| S1 canonical outcome/event | Existing structured draft / A4 transition | Activity business state after commit | Narrative fact boundary |
|---|---|---|---|
| `completed` / `life_activity.completed.v1` | `completed`; fenced running→completed | `completed` | may say the evidenced activity completed |
| `partial` / `life_activity.partial_progress.v1` | `partial`; progress persisted | `planned` + progress + bounded `nextAttemptAt` | may say what progress occurred; MUST NOT say completed |
| `rescheduled` / `life_activity.rescheduled.v1` | `partial`, `blocked`, or retryable `failed` with policy-chosen retry time | `planned` + bounded `nextAttemptAt` | may say the next attempt was rescheduled and why, not that the goal happened |
| `not_achieved` / `life_activity.not_achieved.v1` | non-retryable `failed`, blocked without a safe retry, or retry exhaustion | conservative A4 representation: `planned` + `autoRetryDisabled` + `needsAttentionAt` (unless an explicit user/domain cancel separately commits) | may say this attempt did not achieve its goal; MUST NOT invent permanent cancellation |

A partial result emits either `partial_progress` or, when a persisted retry schedule is part of the same commit, two ordered events (`partial_progress`, `rescheduled`). Event bodies include activity ID/generation, attempt number, evidenced result/progress/reason, planned retry time if any, source attempt token hash (never the secret token), and post-CAS revision. They do not copy private chain-of-thought or unbounded tool output.

Legacy records missing additive fields use `activityGeneration=1` only where A4 already permits that compatibility default. The adapter MUST NOT fabricate `lastRunAt`, attempt history, evidence, completion time, world/owner mapping, or canonical event for historical rows. Historical backfill is a separate default-dry-run migration proposal and is not part of S1 activation.

`LifeActivity.status` remains authoritative. The event records a committed transition/outcome and is its propagation root; Knowledge/Memory/chat cannot reverse-write the activity. A projection failure after commit is recovered from outbox exactly once by natural key.

## 8. Retry and attention policy

Retry classification is a closed deterministic vocabulary: transient storage before unknown commit, provider unavailable before dispatch, lease contention, and explicitly retryable domain block. Invalid command, authorization denial, epoch mismatch, payload conflict, revision conflict, unsupported transaction, non-retryable domain result, and `result_unknown` are not automatic retries.

Each action stores `maxAttempts`, absolute `lifetimeExpiresAt`, cumulative attempts, provider attempts, tokens, retrieval counts/tokens, context items, and repair/evaluator/embedding counts under the original task natural key. Backoff is bounded and persisted (`retryAt`); model output cannot choose an unbounded time. At either attempt or lifetime exhaustion, a conditional update settles `needs_attention`. Reconciliation scans at most 20 receipts and 20 projection responsibilities per invocation and creates no new action/activity/task. Concrete caps are deployment policy but MUST be finite, versioned, test-fixtured, and no weaker than the S0 lifetime-budget contract.

## 9. Authority epoch

Each fact class has one control record:

```text
legacy_authoritative -> shadowing -> new_writes_only -> new_authoritative
                     -> legacy_projection_only -> retired
```

Transitions use expected-state/revision CAS, are append-audited, and are performed only by an Ops-authorized command. Commands, receipts, capabilities, events, checkpoints, and fact tokens bind the epoch. A binary declares its maximum supported epoch per fact class. If persisted epoch is newer, or the command/capability epoch differs, the binary fails closed before claim/provider/tool/aggregate write. Epoch rollback never overwrites new facts; after new authority accepts a fact, rollback means stop writes, restore old reads only where safe, and forward repair.

## 10. Four independent status dimensions

`OperationStatusDTO` is a composition, not a fifth authority state machine:

- **domain fact:** `not_committed | committed | result_unknown | failed_retryable | needs_attention`;
- **narrative artifact:** `not_generated | generated | failed | needs_attention`;
- **outbox responsibility:** `not_enqueued | queued | dispatched | failed | needs_attention`;
- **platform delivery:** `not_requested | channel_accepted | delivered | delivery_unknown | delivery_failed`.

No dimension infers or updates another. Narrative generation failure does not undo/retry the fact. Delivery failure does not rerun the action. HTTP/bridge acceptance is not platform delivery. `result_unknown` cannot generate success/failure prose. S1 non-outbound UI keeps platform delivery `not_requested`; canonical projection outbox is not a channel outbox.

## 11. W8 structural gate and zero side effects

Before Auth repository access, receipt/hash insertion, activity lookup/creation, reservation, Agenda operation, canonical event/outbox, task ledger, model/embedding, or external tool, the command decoder verifies `actorIds` is a one-element tuple and that payload/targets contain no participant collection, joint policy, or second actor subject. Rejection returns `MULTI_PARTICIPANT_NOT_AVAILABLE`.

The rejection path guarantees: **0 Activity + 0 reservation + 0 Agenda + 0 receipt/responsibility + 0 canonical event/outbox + 0 task/candidate + 0 provider/embedding/tool attempt + 0 domain write**. Only bounded non-persistent request metrics/logging without private payload is allowed.

## 12. API/service boundary and stable failures

S1 adds no route until Ops approval. The implementation boundary SHALL be:

```ts
MutationApplicationService.submit(trustedContext, command): Promise<
  | { disposition: "committed" | "replayed"; result: CommittedResult }
  | { disposition: "accepted" | "executing" | "failed_retryable"; operation: OperationStatusDTO }
  | { disposition: "result_unknown" | "needs_attention"; operation: OperationStatusDTO }
>;
```

Repositories expose conditional operations and transactions; they do not accept wire DTOs. Routes/controllers/tools cannot access Mongo collections directly. Runtime consumes only `CommittedFactPort`/W0A DTOs and submits downstream projection proposals through separate ports. The LifeActivity result adapter is domain-owned and receives a validated draft plus live attempt context; it cannot call a model.

Stable errors use `{ error: { code: "W0E_MUTATION_ERROR", reasonCode, message, retryable, requestId, operationId? } }`. Closed reasons include `INVALID_COMMAND`, `UNAUTHENTICATED`, `CAPABILITY_DENIED`, `CAPABILITY_REVOKED`, `SCOPE_MISMATCH`, `MULTI_PARTICIPANT_NOT_AVAILABLE`, `IDEMPOTENCY_PAYLOAD_CONFLICT`, `AUTHORITY_EPOCH_STALE`, `TRANSACTION_CAPABILITY_UNAVAILABLE`, `REVISION_CONFLICT`, `FENCE_LOST`, `LEASE_EXPIRED`, `RESULT_UNKNOWN`, `RETRY_EXHAUSTED`, `EVENT_GAP`, `PROJECTION_NEEDS_ATTENTION`, and `INTERNAL_FAILURE`. Authorization/scope denials precede resource existence disclosure.

## 13. Additive migration and rollout contract

All collections/fields/indexes are additive and old-record tolerant. Candidate collections are `mutation_receipts`, `canonical_events`, `projection_outbox`, `fact_cursors`, `actor_knowledge_ledger`, `actor_knowledge_projection`, `projection_checkpoints`, and `authority_controls`; names are finalized with Ops before implementation. Unique indexes are created idempotently only after dry-run conflict aggregation. Existing `life_activities` adds optional `revision`, `realmId`, canonical `worldId`, authority epoch, and last source event refs; absence remains readable and does not imply a fact.

Migration tooling is separate from startup: default dry-run, isolated fixture, bounded batch/rate, stable proposal ID, resumable checkpoint, idempotent apply, conflict→needs-attention, and unrelated-record field-by-field invariance proof. It performs zero model/embedding/channel calls and never uses `drop()`, empty `deleteMany`, or historical narrative inference. Formal apply requires `.ema_dev/runtime` baseline, recoverable snapshot, transaction probe, isolated restore rehearsal, capacity approval, rollback/forward-repair runbook, canary allowlist, and post-update identity/config/conversation/memory/life/world verification.

Rollout is dark launch → isolated sandbox → production dry-run → bounded shadow projection → allowlisted non-outbound canary → explicit epoch CAS. Until that final gate, existing production authority and scheduler behavior remain unchanged.

## 14. Implementation file ownership (post-Ops gate)

This is an ownership proposal based on the current code inspection; it prevents overlap rather than authorizing edits.

### `ema_life_world` exclusive/new files

- `packages/ema/src/mutation-kernel/{contracts,canonicalize,service,repository,transaction-probe,fact-token,authority-epoch,projector}.ts`
- corresponding `packages/ema/src/mutation-kernel/tests/**`
- `packages/ema/src/life/activity_event_adapter.ts` and focused tests
- a new Mongo driver such as `packages/ema/src/db/drivers/mongo.mutation_kernel.ts`
- W0E repository interfaces in a new `packages/ema/src/mutation-kernel/ports.ts` (preferred over expanding shared `db/base.ts`)

### Shared files requiring leader/Ops serialization

- `packages/ema/src/db/service.ts` and `packages/ema/src/db/drivers/index.ts`: register the new repository only.
- `packages/ema/src/server.ts`: inject/probe/start bounded projectors only after Ops gate; coordinate with runtime because this is lifecycle-critical.
- `packages/ema/src/db/base.ts`: avoid if possible; if unavoidable, life_world owns one serialized patch window.
- `packages/ema/src/scheduler/jobs/actor.job.ts`: life_world owns only the structured-result handoff block around current lines ~1030–1080; no prompt/session changes.
- `packages/ema/src/controller/life_controller.ts`: only a future read/status endpoint after DTO approval.

### `ema_runtime` exclusive boundary

Runtime owns SubjectiveExperience, episodic Memory proposal, UserOpenLoop, NarrativeEnvelope, Context Manifest assembly, prompt/session code, and grounded-conversation policy. It consumes `CommittedFactPort`; W0E does not edit runtime prompts, MemoryManager, Actor/SessionQueue, channel adapters, or WebUI. Shared provider budget admission remains the existing global guard plus runtime task ledger; life_world provides action facts and hard caps, not a bypass.

### Explicitly untouched in S1/W0E kernel implementation

`packages/ema/src/gateway/**`, `packages/ema/src/channel/**`, `packages/ema-webui/**`, existing Inbox/Outbox delivery collections, and production authority routes. Channel outbox and canonical projection outbox remain distinct types and collections.

## 15. Mandatory test matrix

| Area | Required proof |
|---|---|
| Receipt/hash | 100 same-key/same-payload contenders across two instances yield one action/result/event set; replay identical; same key/different payload has zero fact/event/outbox/provider work; RFC 8785 edge cases stable |
| Transaction | aggregate+receipt+events+outbox all-or-none at every injected crash point; unsupported/standalone/stale probe fails before model/tool; unknown commit resolved by natural key without duplicate execution |
| CAS/fence | two expected revisions; token takeover; request longer than lease with heartbeat; old worker late return; revoked capability; old epoch; every case prevents stale commit/narrative |
| Unknown/retry | timeout before dispatch retryable within cap; timeout after possible dispatch→`result_unknown`; no blind retry; max attempt/lifetime→needs-attention; repeated restart creates no successor task/activity |
| Event/outbox | multi-event ordinals unique; commit-before-projector crash; duplicate delivery; checkpoint CAS; gap/reorder; rebuild; 100/1000 backlog bounded and zero provider |
| Fact token | monotonic same-lineage comparison, cross-lineage rejection, tamper rejection, real as-of read, privacy/epoch revision invalidation |
| Knowledge | visibility split, A/B different knowledge from one event, append-only correction/invalidation, replay idempotence, no reverse authority from Memory/narrative |
| LifeActivity | completed, partial, partial+rescheduled, blocked rescheduled, nonretryable/retry-exhausted not-achieved; status/progress/retry/attention and event agree; legacy missing fields readable; no fabricated history |
| Four dimensions | narrative fail after fact commit, channel/outbox fail, delivery unknown, and fact unknown remain independent; no fact re-execution from downstream failure |
| W8 | malformed/multiple actor IDs, nested participants, joint target: zero Activity/reservation/Agenda/receipt/event/outbox/task/provider/tool/domain writes |
| Bounds/recovery | boot/midnight/reconciliation/no event/no candidate = 0 provider; 20-item scan limits; continuous restart; two-process competition; theoretical provider/token/retrieval/context upper bound asserted |
| Migration/Ops | dry-run/apply/reapply; conflict manifest; unrelated rows byte/field invariant; old binary at new epoch fail-closed; isolated restore; rollback/forward repair; fixed runtime identity/config/life/world checks |

Release requires focused/unit/integration tests, full EMA tests/build, strict OpenSpec validation, `git diff --check`, independent QA with P0/P1=0, and the repository Ops/data gate. Passing ordinary full tests does not substitute for race/fault-injection evidence.

## 16. Known risks and implementation verdict

**Verdict: implementable after Ops gate, not safe to activate now.** The current A4 LifeActivity claim/lease/natural-key foundation is reusable, and the new kernel can remain additive. The principal risks are:

1. Current Mongo test/development topology may be standalone; S1 multi-document authority must be replica-set/transaction-capable or fail closed.
2. Existing A4 completion and effects are separate conditional writes, not an event-atomic W0E commit. The adapter must introduce a single transactional repository boundary rather than wrap current methods in application order.
3. `LifeActivity` lacks a general aggregate revision and canonical owner/realm mapping. Additive revision/mapping needs conflict inventory and conservative legacy handling.
4. Current structured outcomes are `completed/partial/blocked/failed`; `rescheduled/not_achieved` must remain deterministic domain mappings as frozen in §7, not model-selected labels.
5. `DBService.createIndices()` and `Server.start()` are shared lifecycle paths. Probe/index/projector changes require Ops/runtime serialization and rollback tests.
6. Canonical projection outbox must not be confused with existing channel `message_outbox`; sharing states or retry workers would violate the four-dimensional boundary.
7. Fact-token as-of semantics require retention/cursor/privacy lineage design that must match W0A; a signed latest-cursor label alone is insufficient.
8. Historical event backfill is intentionally excluded. Without a separately approved migration, pre-W0E activities remain legacy facts/read models rather than invented canonical events.

## 16. G2-Safety/Lite committed LifeActivity read authority (implemented)

The additive life/world-owned implementation is `MongoLifeActivityFactAuthority` in
`packages/ema/src/life/activity-fact-authority.ts`. It is intentionally not registered
with Server, ActorWorker, channels, models, or the mutable S1 fixture service.

For Lite, the only eligible S1 read is `readVerifiedFacts(request)`. The repository
MUST join an eligible immutable `life_activity_events_v1` row to an actor-local
`life_activity_actor_knowledge_v1` row under the exact realm, world, owner, actor,
authority epoch, and privacy revision. Owner reads exclude `actor_private`. Actor reads
require the exact actor/owner binding. Missing control, revoked control, stale epoch or
privacy revision, missing Knowledge, invalidation, future `occurredAt`, or a cursor above
`asOfCursor` fails closed. A signed snapshot token is derived from the resulting scope
and cursor; no token is derived from `life_activities` or wall time alone.

`commitOutcome` is the only supplied canonical creation point. In one majority Mongo
transaction it fences the running activity by actor, generation, attempt token and live
lease; applies the completed/partial/rescheduled/not-achieved business transition;
allocates the world fact cursor; inserts the immutable event; and inserts durable
Knowledge projection responsibility. Its natural key and payload fingerprint make same
input replayable and conflicting input rejectable. The attempt token is never stored in
the event. Correction and invalidation append events and never rewrite history.

Historical `life_activities` rows are deliberately ignored. There is no backfill or
remediation path. Migration defaults to dry-run conflict inventory and apply only creates
additive collections/indexes idempotently. Existing runtime integration remains disabled
until trusted owner/realm binding and transaction capability are supplied at the
structured LifeActivity result handoff; callers MUST NOT fall back to synthesizing an
event from a mutable or already-completed activity row.

### 16.1 Active wiring decision for standalone Mongo

The structured result handoff is identifiable at `scheduler/jobs/actor.job.ts` after
`submit_life_activity_result` validation and before `LifeService.completeActivity` /
`requeueActivity`. Current actor ownership is available from `UserOwnActorDB.getActorOwner`
and world binding from `ActorLifeState.worldId`; neither supplies a durable authority
realm/privacy/epoch configuration or event-first projection state on `LifeActivity`.

Therefore active event-first wiring is intentionally **not** enabled. On standalone Mongo,
an immutable event committed before the mutable activity requires the event to contain a
durable projection command plus a projector CAS/fence protocol; otherwise a crash after
event insert leaves the event claiming an outcome that the business authority never
accepted, while a crash after projection but before acknowledgement cannot distinguish
replay from a conflicting result. The current `completeLifeActivity` and
`requeueLifeActivity` methods are direct business mutations and do not consume such an
event command. Reordering calls alone is unsafe.

The read/commit authority now requires an injected `ActivityFactScopeVerifier` on every
control, commit, correction, and read. A verifier MUST compare the supplied owner with the
current ownership repository and the supplied world with current actor life state, while
binding realm from trusted runtime isolation. Failure or ownership change fails closed.
There is no permissive/default verifier.

The smallest safe activation change is a single-document event aggregate containing the
immutable outcome and an idempotent projection responsibility, followed by a bounded
projector that applies the existing execution-token/generation CAS and records the source
event ID on `LifeActivity`. Only after those driver primitives and explicit authority
realm/epoch/privacy configuration exist may the default-off scheduler branch call it.
The disabled branch MUST remain byte-for-byte behaviorally equivalent and emit no event.
