# S3 W7A / Goal-core / Proposal-lite / Shared Episode Contract

- **Contract:** `s3.life-goal-proposal-episode.v1`
- **Implementation:** `packages/ema/src/s3-life-goal/`
- **Boundary:** isolated, synthetic, zero-paid engineering only; no production authority, migration/apply, provider, channel, outbound, Agenda, WebUI or runtime data

## 1. W7A additive LifeActivity

A W7A record extends, but does not replace, the existing solo LifeActivity. Missing `schemaVersion`, `aggregateId`, `participants`, `revision`, `authorityEpoch`, `goalId`, `proposalId`, and causal trace fields are read as a legacy solo record: `participants=[actorId]`, `aggregateId=activityId`, `revision=0`, no Goal/Proposal claim. Existing fields are not reinterpreted and no backfill is required.

W8 is closed. Admission MUST reject any request whose canonical participant set is not exactly the requesting actor, before Activity, reservation, Agenda, Canonical Event, provider attempt, receipt or responsibility creation. Participant duplicates and hidden/model-supplied participants fail closed rather than being normalized into a solo command.

`partial`, `continue`, and `reschedule` mutate the **same** `aggregateId` under expected-revision CAS and authority-epoch/attempt fencing. They never mint a successor Activity to hide a failure. A committed `partial`/`rescheduled` result remains visible and may later be continued using the same aggregate. Same natural key plus identical payload replays the same receipt/result; changed payload, stale revision, stale epoch, generation or attempt token has zero authority effect.

## 2. Goal-core

Goal state is `active | paused | achieved | abandoned`. Goals are scoped to one `(realmId, worldId, actorId)` and cross-actor reads/writes are denied before lookup. Goal progress and evidence links can change only in the atomic settlement of a repository-authenticated committed Activity event. Proposal acceptance, silence, scheduling, narrative, Knowledge, Memory, model output and open-loop state cannot advance a Goal. `rescheduled` and `not_achieved` contribute zero. `partial`/`completed` can contribute only the bounded progress carried by the authenticated execution observation; progress is clamped to the Goal target and deterministically yields `achieved` at target. Paused/abandoned Goals fail closed for progress.

A user open loop is a separate type and source namespace. It MUST NOT be accepted as Goal evidence or rendered as actor Goal fact.

## 3. Proposal-lite

A Proposal is not an Activity, reservation or Agenda job. `pending`, user silence and expiry create zero Activity. Silence is not a response and does not change proposal state. Explicit `decline` records only the terminal proposal response. Explicit `accept` may admit exactly one bound solo Activity and records the causal trace `(proposalId, proposalRevision, responseNaturalKey, acceptedAt)`. Every accepted discretionary proposal Activity has this trace. Acceptance replay is stable; a conflicting response or payload fails closed.

Proposal creation/response is deterministic local code. No model/provider, tool, channel or outbound call is authorized.

## 4. Shared episode natural key

A shared episode is keyed by:

```text
sha256(contractRevision, realmId, worldId, actorId, sourceCommittedEventId, episodeKind)
```

Chat, Scene and Life Moment project the same episode ID from that key. The first projection inserts one episode responsibility; later surfaces or replay return it with `counted=false`. Surface name, prose, projection time and delivery state are excluded from identity. An event from actor A cannot deduplicate into or disclose actor B's episode.

## 5. Runtime boundary and counters

Runtime may consume only the exported DTOs and methods in `packages/ema/src/s3-life-goal/index.ts`. The isolated repository owns receipts, attempt proofs, CAS/fencing, event settlement, Goal evidence and episode deduplication through an injectable store. `IsolatedS3FileStore` is the acceptance authority adapter: it requires an explicit absolute fresh external root, validates owner/UID/mode/inode and every existing ancestor before writing, rejects symlinks and `.ema_dev/runtime` descendants, and permits an existing root only with its no-follow isolation marker. Lock ownership binds PID, Linux process start time, boot ID and a random fencing token; an aged ownerless claim is recoverable, a live identity is never stolen, and acquisition is bounded fail-closed. Durable state carries generation, checksum and previous-generation checksum; publication fsyncs the no-follow temporary file, atomically renames it and fsyncs the parent directory while retaining a validated previous generation. Corrupt/torn state cannot silently reset authority. The in-memory store remains unit-test-only and cannot provide restart or multi-process acceptance credit; production adapters remain unauthorized. Admission authenticates the current store-owned `(realmId, worldId, actorId)` authority epoch before publishing a receipt/Activity, and settlement repeats that check while looking up the aggregate by the exact full scope captured in the receipt. Kernel denial returns a bounded reason and MUST NOT select a replacement Activity. `decline`, `rest`, `no_action`, stale input and W8 denial produce no substitute.

Acceptance evidence MUST demonstrate provider/channel/tool/Agenda/reservation counts remain zero, actor A/B share one canonical `worldId` while Activity/Goal/Proposal/Episode state remains actor-scoped, and W8 rejection has the exact zero-effect vector required by the product plan.

Acceptance retains its fresh evidence root and manifest through verifier completion. A separate read-only OS process reopens the store and binds root realpath/device/inode, worker PIDs, generation, state hash and persisted Activity/receipt/Event/epoch/episode cardinalities; worker counters are not the effect oracle.

The durable adapter pins the authorized root directory inode with an open directory FD. All authority paths resolve relative to `/proc/self/fd/<fd>` with no-follow opens, while every operation revalidates the public root realpath/device/inode/UID/mode before and after mutation; root or ancestor rename/symlink swaps fail before publication and directory fsync targets the pinned inode. Publication accepts either validated current or the sole validated previous generation: an interrupted current-to-previous boundary promotes previous to current and fsyncs the pinned directory, so each save boundary recovers exactly old or new.

Each acceptance worker receives a runner-generated challenge and emits a random nonce plus PID, process start time, boot ID, operation, root device/inode, observation hash and commit hash. The manifest binds exact worker records and ordering. The verifier recomputes every commit/observation hash, requires the exact 100 race records and oracle record, compares CR observations to manifest identities, then launches a fresh challenged read-only oracle; fabricated, absent or replaced PIDs/outputs are rejected. Durable state remains the authority effect oracle.

Historical runner PID/commit records are diagnostic and non-authoritative; no self-hashed historical manifest is a safety trust anchor. Final process-race acceptance requires the verifier itself to create a fresh external `0700` root, pre-register fresh random challenges, directly spawn and observe 100 concurrent child handles (PID, `/proc` start time, exit/signal), and launch a separate challenged read-only oracle. The durable store must contain exactly one race Activity and receipt and zero Events; any child/binding/provider/cardinality failure fails closed. Only the verifier-created root is removed by the verifier.
