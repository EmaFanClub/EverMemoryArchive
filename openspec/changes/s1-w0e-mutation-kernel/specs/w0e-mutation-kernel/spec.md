## ADDED Requirements

### Requirement: Canonical receipt replay and conflict safety

Every mutation MUST bind one receipt scope to a versioned canonical payload hash, and MUST return the persisted canonical result for an identical replay without repeating work.

#### Scenario: One hundred identical contenders

- **WHEN** 100 requests across multiple instances use the same receipt scope and canonical payload
- **THEN** exactly one canonical Action/result/event set and projection responsibility set MUST exist
- **AND** every completed replay MUST return the same event IDs, aggregate revision, and fact snapshot token

#### Scenario: Same key has another payload

- **WHEN** an existing receipt scope is submitted with a different canonical payload hash
- **THEN** the request MUST fail with `IDEMPOTENCY_PAYLOAD_CONFLICT`
- **AND** it MUST cause zero aggregate, event, outbox, model, embedding, or external-tool side effects

### Requirement: Mutation execution is CAS- and fence-safe

Every attempt MUST bind generation, token, live lease, capability revision, authority epoch, and expected aggregate revisions, and MUST revalidate the fence around each effect and before commit or success narration.

#### Scenario: Old worker returns after takeover

- **WHEN** a worker loses its lease/token and later returns a result
- **THEN** it MUST NOT settle the receipt, mutate an aggregate, insert an event/outbox item, or create success-bearing narrative responsibility

#### Scenario: External dispatch result cannot be determined

- **WHEN** an external effect may have been accepted but success or failure cannot be proved
- **THEN** the Action and receipt MUST enter `result_unknown`
- **AND** automatic effect retry and success/failure narration MUST stop

### Requirement: Atomic fact commit requires proven transactions

The system MUST atomically commit aggregate CAS, receipt result, canonical event(s), fact cursor, and projection-outbox responsibilities using a deployment-proven transaction capability for the S1 multi-document design.

#### Scenario: Transaction capability is unavailable or stale

- **WHEN** the configured driver/deployment cannot prove the required transaction capability
- **THEN** mutation admission MUST fail with `TRANSACTION_CAPABILITY_UNAVAILABLE` before model or external-tool execution
- **AND** application-ordered dual writes MUST NOT be used as fallback

#### Scenario: Commit acknowledgement is unknown

- **WHEN** the transaction commit response is lost or labelled unknown
- **THEN** recovery MUST inspect receipt/event natural keys before any retry
- **AND** domain work MUST NOT be blindly repeated

### Requirement: Canonical events and fact snapshots are replayable

Canonical events MUST be immutable, ordered by a world fact cursor, uniquely keyed by action and ordinal, visibility-minimized, and exposed through authenticated fact snapshot tokens that represent real as-of facts and authorization lineage.

#### Scenario: Projector crashes after fact commit

- **WHEN** fact commit succeeds and a projector crashes before advancing its checkpoint
- **THEN** the same projection responsibility MUST replay idempotently
- **AND** the checkpoint MUST advance by CAS only after the projection write is proven

#### Scenario: Projector detects a cursor gap

- **WHEN** the next source cursor is missing, reordered, or outside the checkpoint lineage
- **THEN** the projector MUST stop incremental advancement and require bounded resync/attention
- **AND** it MUST NOT skip the gap or invent freshness

### Requirement: Actor Knowledge is append-only and downstream

Actor Knowledge MUST be an actor-scoped append-only ledger sourced from authorized canonical events, with a rebuildable projection and explicit epistemic status.

#### Scenario: Actors have different visibility

- **WHEN** one event is visible to actor A but not actor B
- **THEN** A may receive a source-linked Knowledge assertion while B remains unknown
- **AND** shared world membership MUST NOT copy the assertion to B

#### Scenario: Narrative contradicts a fact

- **WHEN** Memory, disclosure, UI, or model prose conflicts with canonical Event/Knowledge lineage
- **THEN** the downstream artifact MUST NOT alter Event, Knowledge ledger, or LifeActivity authority

### Requirement: Existing LifeActivity outcomes produce precise events

The adapter MUST deterministically map existing completed, partial, rescheduled, and not-achieved outcomes to canonical events while retaining `LifeActivity.status` as the sole business truth and Agenda as a one-way projection.

#### Scenario: Partial or rescheduled attempt

- **WHEN** an evidenced attempt makes partial progress or is safely rescheduled
- **THEN** the activity remains planned with persisted progress/retry policy and emits the corresponding committed outcome event(s)
- **AND** narrative MUST NOT claim the activity completed

#### Scenario: Attempt does not achieve its goal

- **WHEN** failure is non-retryable or bounded retries are exhausted
- **THEN** the activity MUST use the conservative A4 needs-attention representation and emit `life_activity.not_achieved.v1`
- **AND** the implementation MUST NOT create a replacement activity or invent permanent cancellation

### Requirement: Retry and authority lifetimes are bounded

Automatic retry, task budgets, and authority transitions MUST be persistent, finite, CAS-controlled, and retain their original natural keys across restart, replay, midnight, and takeover.

#### Scenario: Retry or lifetime budget is exhausted

- **WHEN** any attempt/lifetime cap is reached
- **THEN** the original Action MUST enter needs-attention without a successor command, task, or activity
- **AND** reconciliation MUST make zero provider attempts

#### Scenario: Old binary observes a newer epoch

- **WHEN** persisted fact-class epoch exceeds the binary or command/capability epoch
- **THEN** the binary MUST fail closed before claim, provider/tool work, or aggregate write

### Requirement: Operation dimensions remain independent

Domain fact, narrative artifact, outbox responsibility, and platform delivery MUST be represented and transitioned independently.

#### Scenario: Narrative or delivery fails after fact commit

- **WHEN** a committed fact cannot be narrated or delivered
- **THEN** the domain fact MUST remain committed and MUST NOT be re-executed
- **AND** only the failed downstream dimension may transition or retry within its own bounded policy

### Requirement: W8 rejection has zero side effects

Before W8 approval, any multi-participant mutation shape MUST fail at pre-admission with `MULTI_PARTICIPANT_NOT_AVAILABLE`.

#### Scenario: Nested or explicit multiple participants

- **WHEN** actor IDs, participant payload, or target subjects represent more than one participant
- **THEN** the request MUST create zero Activity, reservation, Agenda job, receipt, event, outbox responsibility, task, provider/embedding/tool attempt, or domain write

### Requirement: Migration and activation are additive and gated

W0E persistence and LifeActivity evolution MUST be additive, forward-compatible, idempotent, bounded, default-dry-run, and inactive until the Ops and authority-epoch gates approve activation.

#### Scenario: Legacy activity lacks new fields

- **WHEN** a legacy LifeActivity has no W0E revision, event, owner/world binding, or attempt evidence
- **THEN** it MUST remain readable under conservative compatibility rules
- **AND** migration MUST NOT fabricate `lastRunAt`, evidence, event history, completion, or owner/world facts

### Requirement: Lite read authority fails closed on legacy and revoked sources

The life/world read port SHALL return a LifeActivity fact only when an immutable canonical
Event and actor-local Knowledge row agree on realm, world, owner, actor, authority epoch,
privacy revision, and as-of bounds. Mutable LifeActivity state alone SHALL never qualify.

#### Scenario: Historical completion has no canonical event
- **WHEN** a historical `life_activities` row says completed but has no canonical event
- **THEN** the Lite read port returns no fact and performs no backfill

#### Scenario: Privacy or authorization changed
- **WHEN** owner/actor scope differs, control is revoked, or epoch/privacy revision is stale
- **THEN** the read fails closed and does not return the formerly eligible fact
