## Context

Legacy LifeActivity rows may omit every W7A field. Production authority must preserve them while preventing split authority, stale admissions, duplicate external effects, cross-actor access, and browser-forged mutations.

## Decisions

1. New `_v1` collections are additive. S3 reuses DBService's existing MongoClient and owns no second connection or background worker.
2. Authority, kill release, API, mutation, model/tool execution, and migration switches default OFF. Invalid/incomplete configuration closes all switches. The auditable allowlist is exactly actor 1, Owner 1, enabled/nondeleted, exact active published revision.
3. Admission transactionally increments aggregate revision and binds the receipt to it. Settlement requires aggregate revision, authority epoch, attempt generation/token, and a live lease.
4. Execution claim/heartbeat state is durable. A proven pre-dispatch failure can retry after a durable delay up to `maxExecutionAttempts`; an expired in-flight claim is ambiguous and terminalizes as `delivery_unknown/needs_attention`, never automatic resend. Recovery scans at most 100 rows per explicit call and boot does not invoke it.
5. Goal progress is committed-event-only. Proposal silence is read-only; explicit acceptance is atomic with one Activity. Episode projection uses a frozen natural key.
6. Migration is bounded, resumable, actor-1 eligibility-bound, dry-run by default, and never drops or deletes.
7. Controller authorization precedes authority access and requires the exact actor/Owner/revision/world/epoch tuple. Reads are bounded; mutations are exact-key DTO commands, Mongo-rate-limited, and reason-audited without private payloads.
8. Unsafe WebUI requests require all of: authenticated HttpOnly access-token session, non-empty `Origin`, exact normalized Origin = request URL origin = Host, same-origin Fetch Metadata when present, no untrusted forwarded-origin headers, and an HMAC token issued by authenticated GET and bound to session plus origin. Missing, forged, other-session, or cross-origin requests fail before controller mutation.
9. Server schema/index initialization is awaited and uses the existing failure-atomic `Server.create()/stop()` rollback. S3 adds no closeable resource. Boot/restart performs zero actor/backlog scans and zero S3 provider/tool/channel/outbound attempts.

## Safety bounds

- S3 provider/tool/channel/outbound attempts: exactly 0 for every boot, reconciliation batch, API request, and actor count while model/tool execution remains OFF.
- API reads: at most configured `readLimit`, hard maximum 100 per collection.
- Mutation admissions: at most configured per-owner/actor minute cap, hard maximum 100.
- Explicit expired-claim reconciliation: at most 100 receipts per call.
- Retryable pre-dispatch claims: at most configured `maxExecutionAttempts` (default 3, hard maximum 10); ambiguous post-dispatch claims receive zero automatic retries.

### Production readiness fencing
Migration requires immutable `{actorId:1, ownerUserId:1, activeCharacterRevisionId}` input. The transaction proves actor 1 is enabled, not deleted, currently points at that revision, owner relation 1 exists, and the revision is published. Source reads include `actorId:1`; actor 2/3 cardinality is reported as rejected and creates no S3 collection effect. Checkpoints bind the eligibility proof hash.

Admission reserves `expectedRevision + 1` atomically and receipts bind that admitted revision. A second command at the old revision loses CAS; settlement requires the exact admitted revision.

Execution claims persist lease deadline, attempt token, generation and bounded attempt count (default 3, maximum configurable 10). Heartbeat extends only a live matching lease. Proven pre-dispatch failures use a repository-owned fixed one-second retry delay; model output cannot choose retry timing. Expired in-flight work is delivery-ambiguous and transitions once to `needs_attention/delivery_unknown`, never automatic resend. The finite automatic external dispatch bound is one per receipt because any crash/expiry after claim terminalizes; proven zero-dispatch failures may be reclaimed up to the configured attempt count.

### Receipt path and verifier hardening
Every claim, heartbeat, pre-dispatch failure, settlement receipt read/update and expiry reconciliation query includes the immutable actor-1 allowlist at Mongo storage boundary and authenticates the persisted authority epoch. Reconciliation candidates and CAS updates both carry actor and epoch fences; malicious pre-existing actor-2/3 receipts remain byte-for-byte unchanged, including under two reconcilers. The migration verifier distinguishes total source, eligible actor-1 source and rejected source, checks actor-2/3 effect cardinality in every S3 collection, binds the exact revision proof, and hashes both unrelated documents and normalized unrelated index definitions.

### Root CLI module and actor-path boundary
Operations scripts resolve the existing Mongo driver from the EMA package manifest using `createRequire`, allowing documented repository-root `tsx` commands without adding a root dependency. Verification uses an explicit collection-to-actor-path registry (`event.actorId` for event envelopes, `eligibility.actorId` for checkpoints, direct `actorId` for scoped records); unscoped meta is excluded rather than queried with an invalid path.

## Frozen domain authority addendum

S3 committed Activity/Event is the sole production outcome authority. Legacy `LifeActivity` is limited to daily planning and Agenda projection through the strict adapter; it cannot independently settle. Import mapping is planned→scheduled, cancelled→terminal, running→delivery-unknown/needs-attention terminal, and completed→terminal with explicitly unverified imported evidence. Production scope is `default/ema-default/actor 1/current epoch`.

Production admission requires an enabled atomic executor capability at admission time. Runtime may later issue only operation-scoped home grants using the frozen input DTO; this repository does not issue them. Receipt lifecycle includes heartbeat, fenced nonretryable abort, finite retry, bounded model-free startup reconciliation, and as-of Activity/Receipt queries. Existing migrated production rows are remediated only additively and idempotently, dry-run by default; status and history are never overwritten or deleted.
