# Stage A A2 — Durable Inbox and actor-consumption contract

## Authority and compatibility

- Mongo collection `message_inbox` is the only processing-responsibility ledger for new A3 ingress. `SessionQueue` is an optional wake/dispatch accelerator; queue overflow, process disposal, or restart does not acknowledge or delete an Inbox row.
- State is explicit: `persisted → processing → responded | intentionally_silent | failed | needs_attention`, with `deferred_until_wake` for sleeping actors. `received` is reserved for ingress tracing before the atomic persist acknowledgement; no durable row is exposed as accepted before `persisted`/`deferred_until_wake`.
- Existing `conversation_messages` without an Inbox row are `legacy_unknown`. Boot/wake repair never synthesizes Inbox rows from chat history and therefore never bulk replays historical messages.
- Fields and the new collection are additive. Index creation is idempotent. Missing collection/fields are safe; there is no startup migration, destructive rewrite, `drop`, or unbounded scan.

## A3 ingress contract

A3 calls `InboxService.ingest(InboxIngress)` before returning callback acceptance:

- scope: `actorId`, `conversationId`;
- stable natural key: `ingressKey` (channel/account/session/external-message identity, or an A3-generated callback key that A3 persists before retry);
- tracing: `correlationId`;
- normalized actor payload: `payload`;
- sleep decision: `deferUntilWake`;
- optional bounded `maxAttempts` (default 5).

Mongo atomically upserts unique `(actorId, ingressKey)`. Canonical payload SHA-256 must match on a duplicate; key reuse with different payload fails with `INBOX_IDEMPOTENCY_CONFLICT`. HTTP 200 means this upsert completed, not that the actor processed or replied.

A3 must not put credentials, connector objects, or non-serializable values in `payload`. A3 must not persist the same responsibility separately in `SessionQueue`. Outbox/delivery acknowledgement remains A3 scope and is not inferred from Inbox `responded`.

## Actor consumer contract

`InboxService.processOne(actorId, handler, options)` performs one atomic claim using a random token, owner, wall/database-time lease and incremented persistent attempt count. Two processes cannot claim the same row simultaneously. Renew/complete/fail/defer require the live token and unexpired lease; old tokens fail fencing. The handler returns exactly one business outcome:

- `responded`: response business commit completed once;
- `intentionally_silent`: explicit no-reply decision committed once.

Thrown work is persisted as `failed` with a bounded retry time. Exhausted attempts become terminal `needs_attention`; there is no recursive or model-selected retry. Consumer implementations must make response/chat/outbox side effects naturally idempotent by `inboxId` and commit them before calling `complete`; a fence rejection must not repeat provider/tool work. All real LLM/Embedding attempts continue through the existing persistent `ModelExecutionGuard`; this Inbox API adds no provider path.

Sleeping consumption calls `deferUntilWake` without invoking the handler. Wake releases at most 20 deferred rows per call. Boot recovery repairs at most 20 expired leases and invokes no handler/model. More backlog remains durable for later bounded worker ticks; startup never synchronously processes backlog or calls a provider.

## A5 query contract

`InboxService.list` returns `InboxReadDTO` schema v1, not persistence entities. It exposes state, actor/conversation/correlation identity, attempt budget, timing, and attention/error information. It excludes payload, payload hash, ingress key, claim owner and claim token. Limit is clamped to 1–200.

## Guarantees and boundaries

- Guaranteed by A2: atomic dedupe, payload conflict detection, cross-instance claim, lease/token fencing, persistent bounded retry, sleep defer, bounded wake/restart repair, explicit processing outcomes, legacy no-replay, application DTO.
- A3 still owns channel callback key derivation, use of `InboxService.ingest`, persistent Outbox and connector delivery semantics.
- Existing direct gateway dispatch is retained for backward compatibility until A3 adopts this ingress contract. Consequently Stage A end-to-end channel reliability is not complete until A3 routes new callbacks through Inbox and consumes by `inboxId`.

## A7 P1 remediation — durable worker commit and long-lease fencing

The callback path now stops at atomic Inbox persistence. It neither claims nor marks `responded` when an item merely enters `SessionQueue`. `Gateway.consumeInbox` owns a bounded persistent claim and waits on `Actor.processInboxInput`; only the matching `ActorWorker.workFinished` event after persisted reply or persisted explicit silence resolves the handler. Queue overflow/disposal leaves the Mongo claim recoverable after lease expiry; boot/wake invokes the bounded consumer after recovery. Actor response rows carry `inboxId`, and Mongo enforces the partial compound `(inboxId, inboxCommitRole)` business-commit index described below, so a late/reconstructed worker cannot create a second outcome while preserving the corresponding input.

`InboxService.processOne` renews every lease/3 using current wall time, passes `AbortSignal` plus `assertLive()` to the handler, verifies the fence before expensive actor work, immediately before worker reply/silence persistence, on worker completion, and again before Inbox settle. Renewal loss aborts actor model work and rejects the waiter; stale workers cannot settle. Failure and completion timestamps are sampled at operation time rather than reusing claim time. This is not a claim of distributed exactly-once provider execution: the guarantee is live claim fencing plus naturally idempotent local business commit by `inboxId`. Any future tool/remote side effect in this consumer must invoke `assertLive()` immediately before execution and use `inboxId` as its idempotency key; otherwise it must fail closed.

## A7 second-round remediation

Conversation business idempotency is now `(inboxId, inboxCommitRole)`, where role is `input` or `outcome`. A user input and its actor reply/explicit silence therefore coexist, while one Inbox has at most one actor outcome. Duplicate replay succeeds only when actor, conversation, role, message kind and canonical persisted message match; a mismatch fails closed with `INBOX_BUSINESS_COMMIT_CONFLICT`. The partial compound unique index applies only to new rows carrying both fields, so legacy rows lacking `inboxCommitRole` remain readable and do not require row migration. Startup performs a guarded forward index migration: it recognizes only the exact rejected `inbox_business_commit_unique` definition (`{inboxId:1}`, unique+sparse, no partial filter), audits target-key conflicts, creates/verifies `inbox_commit_role_unique` first, and only then drops that exact legacy index by name. Unexpected options/names or conflicting `(inboxId,role)` rows fail closed with `INBOX_INDEX_MIGRATION_NEEDS_ATTENTION`; no row is deleted or rewritten. Repeated and concurrent initialization is idempotent, including old/new index coexistence.

`SessionQueue.push` returns the complete evicted value. `SessionManager.enqueue` propagates it and Actor immediately rejects/removes the associated waiter with `INBOX_QUEUE_CAPACITY_RETRY`. This unwinds `InboxService.processOne`, stops its heartbeat, and persists `failed` with bounded retry; the responsibility is then reclaimable. Real `Actor` + `SessionManager` + `SessionQueue` tests drive 21/100 inputs, observe only 20 volatile entries, all evicted claims rejected for durable retry, and zero waiters after dispose/restart simulation.

Runtime startup is independently failure-atomic. Concurrent `Server.start()` calls share one in-flight promise. Vector-index initialization is now an awaited owned startup phase rather than detached work; the current vector API has no external AbortSignal contract, so runtime writers are not created until that promise settles. Any later restore/boot/scheduler/Outbox-stage failure therefore returns only after vector work is drained, and an immediate retry cannot overlap a prior ensure. Cleanup then reverses owned runtime resources in order (Outbox, scheduler, actors, channels), clears runtime references, and permits retry. `stop()` waits an in-flight start (including vector ensure), remains concurrent/idempotent, and storage closure remains owned by the outer server lifecycle; `Server.create()` still invokes complete stop/close after a start failure.
