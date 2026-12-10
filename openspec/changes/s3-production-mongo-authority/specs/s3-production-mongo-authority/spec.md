## ADDED Requirements

### Requirement: Mongo is the fenced S3 production authority

The repository SHALL use versioned collections, natural unique keys, transactions, admission revision CAS, authority epochs, durable attempt leases and generation/token fencing. Every production switch SHALL default OFF.

#### Scenario: Competing distinct admissions

- **WHEN** two repository instances submit 100 commands at one expected aggregate revision
- **THEN** exactly one admission advances the revision and stale commands fail closed

#### Scenario: Claimed worker disappears

- **WHEN** a lease expires without settlement
- **THEN** bounded reconciliation terminalizes it as delivery-unknown needs-attention and never automatically resends it

#### Scenario: Proven pre-dispatch failure

- **WHEN** execution fails before any external dispatch
- **THEN** it may retry only up to the configured finite attempt bound

### Requirement: Server composition and lifecycle are fail closed

Server SHALL reuse the existing DBService MongoClient, await S3 schema/index setup, roll startup failure through existing owned-resource cleanup, and add no S3 connection, worker, scheduler, provider, channel, or outbound lifecycle.

#### Scenario: S3 index initialization fails

- **WHEN** schema/index initialization rejects during Server creation
- **THEN** creation rejects and existing Server rollback closes owned storage without leaking a second connection

#### Scenario: Boot or restart

- **WHEN** runtime starts with any actor/backlog count
- **THEN** S3 performs zero model/outbound attempts and no unbounded reconciliation scan

### Requirement: Actor-1 Owner authority is exact

Every runtime/controller/repository command SHALL be limited to configured actor 1, Owner 1, enabled/nondeleted actor, matching active revision, world scope and authority epoch.

#### Scenario: Actor 2 or 3 requests authority

- **WHEN** actor 2 or actor 3 reaches API/controller/repository boundaries
- **THEN** the request is denied before authority mutation with an auditable reason

### Requirement: Journey API is authenticated, bounded and CSRF protected

The API SHALL expose only bounded Goal, Proposal, committed event and Episode facts plus allowlisted exact DTO mutations. POST SHALL require non-empty exact same-origin Origin/Host and a token issued by authenticated GET, cryptographically bound to the access-token session and origin.

#### Scenario: Missing or cross-origin request

- **WHEN** Origin/Host/token is absent, foreign, forged, forwarded ambiguously, or belongs to another session
- **THEN** POST returns 403 before controller mutation

#### Scenario: Same authenticated session

- **WHEN** GET issues a token and the same session submits it with exact same-origin Origin/Host
- **THEN** the allowlisted mutation may proceed to controller authorization

### Requirement: Goal, Proposal and Episode facts remain bounded

Goal progress SHALL be committed-event-only, silence SHALL create no Activity, and shared episodes SHALL deduplicate by the frozen actor-scoped natural key.

#### Scenario: Proposal silence

- **WHEN** no explicit acceptance is supplied
- **THEN** Proposal and Activity authority state remain unchanged

### Requirement: Migration is additive and operator gated

Migration SHALL default to dry-run, process bounded resumable actor-1 eligibility-bound batches, remain idempotent, and SHALL NOT drop or delete records.

#### Scenario: Actor 2/3 source rows coexist

- **WHEN** migration inspects a source containing actor 1 and actor 2/3 rows
- **THEN** only the exact approved actor-1 tuple is eligible and actor 2/3 receive zero S3 authority effect

### Requirement: Migration eligibility is storage-authoritative
Migration SHALL accept only actor 1 owned by user 1, enabled, non-deleted and bound to the exact published active character revision, and SHALL bind that proof to its checkpoint.
#### Scenario: Deleted or non-owner actor source exists
- **WHEN** actor 2/3 source rows exist or actor 1 proof is stale
- **THEN** those rows create zero S3 effects, rejection count is reported, and stale actor-1 apply fails closed

### Requirement: Admission reserves one aggregate revision
Each new command SHALL atomically move the aggregate from expected revision to expected revision plus one and bind its receipt to the new revision.
#### Scenario: Competing revision-zero commands
- **WHEN** 100 commands across two instances target one aggregate at revision zero
- **THEN** exactly one admits, identical replay is stable, and stale receipts cannot settle after a newer revision

### Requirement: Execution recovery is bounded and fenced
Claims SHALL persist a renewable lease, generation, attempt token and bounded count. Expired ambiguous delivery SHALL become needs-attention and SHALL NOT be resent automatically.
#### Scenario: Worker crashes after claim
- **WHEN** its lease expires
- **THEN** one reconciler terminalizes it as delivery-unknown, old heartbeat/settlement/reclaim fail closed, and no model-selected retry time is accepted

### Requirement: Receipt execution paths enforce actor authority at storage boundary
Every receipt claim, heartbeat, pre-dispatch failure, settlement and expired-claim reconciliation SHALL include actor 1 in Mongo read and CAS predicates and SHALL authenticate the persisted scope epoch before mutation.
#### Scenario: Malicious actor-2 receipt pre-exists
- **WHEN** claim, heartbeat, failure, settlement and two reconcilers target it
- **THEN** all direct operations fail closed, both reconcilers report zero, and the receipt and all other S3 collections remain unchanged

### Requirement: Migration verification covers coexistence
The verifier SHALL compare eligible actor-1 cardinality rather than total source cardinality, report total and actor-2/3 source counts, require zero actor-2/3 rows in all S3 collections, and hash unrelated documents plus normalized indexes.
#### Scenario: Actor 1 coexists with actor 2/3 and unrelated indexes
- **WHEN** apply and replay complete in an isolated fixture
- **THEN** actor-1 target equals eligible source, actor-2/3 effects are zero, and unrelated document/index hash is unchanged

### Requirement: Sole S3 production outcome authority
S3 committed Activity/Event SHALL be the sole production outcome authority. Legacy LifeActivity SHALL be only a planning/Agenda projection and SHALL NOT settle independently.

#### Scenario: Strict legacy import
- **WHEN** planned, cancelled, running, and completed legacy records are imported
- **THEN** only planned maps to executable scheduled, cancelled never becomes scheduled, running is delivery-unknown/needs-attention terminal, and completed is terminal with unverified imported evidence that cannot advance Goal evidence

### Requirement: Executor admission and bounded recovery
Production admission SHALL fail closed without an enabled atomic executor adapter. Claims SHALL persist finite attempts and fenced leases; heartbeat, nonretryable abort, and bounded startup reconciliation SHALL be provided without dispatching model/tool work.

#### Scenario: Missing executor
- **WHEN** authority is enabled but no capable executor/model-tool admission exists
- **THEN** admission creates no Activity or Receipt

### Requirement: Real scope and forward remediation
Migration SHALL bind `default/ema-default/actor 1/current epoch`. Existing bad-root migrated records SHALL be corrected additively by a current-scope canonical superseding row, without deleting, dropping, replacing, or rewriting the original historical row. The original SHALL carry an archive/supersession pointer and SHALL NOT match current-authority queries. Remediation SHALL require exact actor-1 Owner, published active revision and current epoch eligibility, default to dry-run, process bounded transactionally checkpointed batches, and be crash-recoverable.

#### Scenario: 2698 distribution plus running fault
- **WHEN** 2679 cancelled, 16 planned, 3 completed and one running bad-root row are remediated
- **THEN** current authority contains 2679 non-executable `not_achieved`, exactly 16 executable `scheduled`, 3 non-executable `completed/imported_legacy_unverified`, and one non-executable `not_achieved/delivery_unknown_needs_attention`; no imported completion advances Goal

#### Scenario: Remediation replay and legacy-key coexistence
- **WHEN** a batch crashes before checkpoint, then apply completes and is replayed while old target IDs coexist with canonical `legacy_<hash>` keys
- **THEN** the transaction rolls back before checkpoint, recovery creates one current aggregate per source, historical rows remain archived, current reads exclude them, and replay has zero modifications

### Requirement: Runtime integration DTOs
The domain SHALL expose operation-scoped home capability grant input and current-epoch Activity/Receipt read DTO queries carrying an as-of snapshot.

#### Scenario: Snapshot read and grant handoff
- **WHEN** runtime reads Activities/Receipts or requests the home grant input contract
- **THEN** reads carry current epoch/as-of and a grant is bound to exactly one operation, receipt, attempt token/generation, home/object set, and expiry
