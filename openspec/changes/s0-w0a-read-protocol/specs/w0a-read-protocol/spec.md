## ADDED Requirements

### Requirement: Exact default-deny read authorization

The system MUST bind requester, owner, realm, world, actor and subject to an operation-scoped capability before querying storage, and MUST apply authorized scope before pagination.

#### Scenario: Actor runtime requests another actor's knowledge

- **WHEN** an actor runtime capability or request scope identifies a different actor
- **THEN** the read MUST fail closed with an actor/scope reason code
- **AND** no broad read followed by application filtering is permitted

#### Scenario: W8 multi-participant request is received

- **WHEN** a read contains multiple participants, actors or subjects before W8 approval
- **THEN** it MUST fail with `MULTI_PARTICIPANT_NOT_AVAILABLE`
- **AND** it MUST perform no query, reservation, event, provider attempt or responsibility creation

### Requirement: Snapshot-consistent bounded queries

The system MUST offer allow-listed filters, deterministic sorting, opaque cursor pagination with limits from 1 through 100, and a real authorization/fact snapshot represented by `asOf`, `capturedAt`, `sourceEventId`, `factSnapshotToken` and staleness.

#### Scenario: Cursor does not match snapshot or query

- **WHEN** a cursor is reused with a different scope, normalized query, authority/privacy revision or fact snapshot
- **THEN** the system MUST reject it with `CURSOR_SNAPSHOT_MISMATCH`
- **AND** MUST NOT silently restart pagination

#### Scenario: Historical snapshot is unavailable

- **WHEN** the server cannot prove facts and authorization at the requested snapshot
- **THEN** it MUST return `SNAPSHOT_UNAVAILABLE`, unknown, or stale
- **AND** MUST NOT attach an old token to latest facts

### Requirement: Epistemically explicit read DTOs

The system MUST distinguish committed fact, actor knowledge, subjective experience, memory, disclosure candidate, proposal, unknown, stale, and failed by a mandatory discriminator.

#### Scenario: Downstream narrative exists without upstream evidence

- **WHEN** memory, disclosure, experience or model prose lacks an authorized committed-event lineage
- **THEN** it MUST NOT be represented as a committed fact
- **AND** the answer MUST be unknown, stale, failed, or the correctly typed downstream artifact

### Requirement: One-way event lineage

Read lineage MUST flow from committed fact through canonical event, actor knowledge and subjective experience to memory/disclosure, and MUST NOT confer reverse authority.

#### Scenario: Proposal is accepted

- **WHEN** a proposal has status accepted but no committed execution event exists
- **THEN** the proposal MUST remain a proposal in reads
- **AND** acceptance MUST NOT prove activity completion or world change

### Requirement: Bounded resumable invalidation stream

SSE MUST carry invalidation metadata only, use event IDs and snapshot tokens for resume, heartbeat every 15 seconds, and enforce bounded buffer and retention limits.

#### Scenario: Stream continuity cannot be proven

- **WHEN** an event ID/token is missing, expired, gapped, reordered, unknown, or invalidated by authority/privacy revision
- **THEN** the stream MUST emit/return a gap requiring resync where possible
- **AND** the client MUST discard incrementals and fetch a fresh authorized snapshot

#### Scenario: Consumer exceeds backpressure bounds

- **WHEN** buffered data exceeds 128 events or 262144 bytes
- **THEN** the connection MUST terminate with `BACKPRESSURE_LIMIT` where possible
- **AND** the server MUST NOT grow an unbounded queue

### Requirement: Stable non-leaking errors

Failures MUST use the stable W0A error envelope and closed reason-code vocabulary, and authorization failures MUST occur before existence checks.

#### Scenario: Unauthorized resource may exist

- **WHEN** requester binding or capability validation fails
- **THEN** the response MUST use the corresponding authorization reason
- **AND** it MUST NOT disclose whether the resource exists
