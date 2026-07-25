# Stage A A3 — Channel ingress, durable Outbox, and connector contract

## Ingress acceptance

All new Web/QQ/WeChat chat callbacks enter through `Gateway.dispatchChannel` and the A2 `InboxService` before bridge/application acceptance. A stable key is exactly:

`realm | connector | conversationId | externalMessageId`

The external ID must be non-empty and bridge-stable. Missing IDs fail with `INGRESS_STABLE_ID_REQUIRED`; wall time and `Date.now()` are never substitutes. Reusing a key with another canonical payload fails `INBOX_IDEMPOTENCY_CONFLICT`. Callback replay returns the original Inbox responsibility and creates no second actor input.

Before Inbox persistence, A3 validates: runtime realm/capability, registered connector, actor-owned existing conversation, exact connector/session match, actor owner, and connector-scoped external identity binding. Web identity is the exact owner user ID. QQ/WeChat require `(channel, uid)` binding to that owner. No real-channel callback is accepted in sandbox. Unknown channel conversations are rejected and are not auto-created; only the existing explicit Web conversation command retains its compatible creation behavior.

`IngressAcceptedDTO` v1 states `accepted + persisted`, duplicate/deferred state and IDs. HTTP/bridge 2xx means only atomic durable Inbox persistence; it does not mean actor processing, bridge acceptance, or delivery.

## Outbox and delivery

`message_outbox` is the sole new outbound responsibility ledger for actor replies and proactive messages. `Gateway.dispatchActorResponse` validates conversation/actor/session/realm, then enqueues by stable key:

`realm | connector | conversationId | actor-msg:<msgId>`

Replies and proactive sends use the same `OutboxService`. Sandbox blocks real connectors and all proactive outbound. Sending occurs only after persistence. A send failure updates the same Outbox row and never re-enqueues actor input or invokes the model.

States are `pending → attempting → accepted_by_bridge → delivered`, with `failed_retryable`, terminal `delivery_unknown`, `needs_attention`, and `cancelled`. Claims are atomic across instances; owner/token/live lease fence renew/settle. Retry is persisted and bounded (default 5, maximum 20). Exhaustion and permanent auth errors enter `needs_attention`; a timeout/throw where delivery may have happened enters `delivery_unknown` and is not automatically retried. Authorization revocation cancels unsent rows for that actor/connector. `OutboxReadDTO` v1 excludes payload and claim secrets and reports attempt/timing/delivery/attention separately.

Bridge accepted is not delivered: `accepted_by_bridge` only means the connector acknowledged submission. `delivered` requires a connector result with delivery semantics (the local Web listener path is immediate). WeChat HTTP configuration has no liveness proof and therefore reports `degraded/configured_without_liveness_probe`, never connected merely because config exists.

## Connector query

`ChannelController.getConnectorState` returns application DTO v1 with one of `configured | online | degraded | offline | auth_failed | needs_attention`. Current runtime transport provides online/degraded/offline/configured; durable auth/attention delivery states remain queryable from `OutboxService.list` and can be combined by the runtime/BFF without exposing persistence entities.

## Compatibility and index safety

The Inbox/Outbox collections and fields are additive. Outbox uniqueness is a partial v1 index, so malformed legacy rows do not make startup fail. Identity lookup is now connector-scoped. The historical global unique UID index is preserved (no startup drop/rebuild); a non-unique `(channel, uid)` lookup index is added. Consequently existing deployments remain readable and startup-safe, but inserting the same literal UID on two connectors remains blocked until an explicit audited migration removes the legacy global index. Runtime routing itself never resolves by UID alone.

## Known boundary

A3 exposes durable services/DTOs and routes current Gateway callbacks/replies. A connector worker scheduler and a bridge-specific delivered webhook are not added in A3; callers drive bounded `processOne`/`recover`, and connectors without delivery receipts remain at accepted or unknown rather than being mislabeled delivered.

## A7 P1 remediation — owned worker and slow-send fencing

`Server.start()` now creates and owns one `OutboxWorker`; `Server.stop()` first stops and awaits that worker before channel and Mongo teardown, and startup failure participates in normal rollback. Startup performs at most one bounded expired-claim repair batch and schedules transport work asynchronously; every loop drains at most 20 rows, then yields to a timer. Enqueue only persists and kicks the worker. The worker claims pending or due `failed_retryable` rows, preserving repository `availableAt` as the durable next-retry time; attempts remain capped by each row's `maxAttempts`, with exhaustion entering `needs_attention`. Disabling QQ/WeChat invokes connector-scoped cancellation before connector teardown. This path contains no actor/model call.

An expired `attempting` send is now repaired to terminal `delivery_unknown`, not `failed_retryable`: the bridge may have accepted it before the crash, so automatic resend is forbidden. A live send renews its lease every at most one third of the lease duration and receives an `AbortSignal`. Renew failure aborts the transport; after transport unwind the old worker cannot settle. Settle and retry scheduling read a fresh wall-clock value after send completion rather than reusing claim time. Mongo still requires the current token and a lease live at that fresh settle time, so an obsolete late return cannot overwrite a newer attempt.

## A7 second-round P1-3 remediation — mutually exclusive claim and recovery

Ordinary outbound claim eligibility is strictly limited to due `pending` and `failed_retryable` rows whose attempt budget remains. `attempting`, including an expired lease, is not claimable by any delivery worker and therefore can never reach the bridge through the ordinary send path. Expired `attempting` belongs exclusively to recovery: each bounded recovery step uses one atomic Mongo `findOneAndUpdate` guarded by `status=attempting AND leaseUntil<=now`, clears ownership, and terminalizes the row as `delivery_unknown`. Claim and recovery predicates are disjoint state sets, so their execution order or concurrency across instances cannot turn an unknown delivery into a resend.

Recovery runs both during bounded startup repair and at the beginning of each bounded production poll. Recovered rows consume the same per-tick batch budget as sends. Thus leases that expire after startup are terminalized without an unbounded scan, while concurrent ordinary claimers observe no eligible row. Repository and worker integration tests race two real repository instances at startup and during a running poll over multiple rows/rounds; bridge send count remains zero, stale settle is fenced, and every row ends at `delivery_unknown`.
