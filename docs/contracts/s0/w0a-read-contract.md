# S0/W0A Read Protocol Contract

**Status:** S0 contract only; no authority write or migration.
**Normative schema:** `packages/ema/src/s0-contracts/w0a-read-contract.ts`

## 1. Trust and binding

Every read is the tuple `(requester, owner, realm, world, actor?, subject, resource, action, capability, authorityEpoch, privacyRevision)`. Authentication alone grants nothing. The adapter MUST validate all bindings and the operation-scoped capability **before** constructing the storage query; realm/world/actor filtering MUST happen in the database query before sorting or pagination. It is forbidden to read broadly and filter afterward.

- `requester`: authenticated `owner`, `actor_runtime`, or internal `service` principal.
- `owner`: tenant/data controller binding. Requester owner must equal scope owner.
- `realm`: production/sandbox security boundary; capability and query realm must match exactly.
- `world`: canonical world bound to the realm; it is not inferred from actor input.
- `actor`: required for actor-local Knowledge, SubjectiveExperience, Memory, and Disclosure.
- `subject`: exact world/actor/owner whose resource is requested. Subject id must equal its corresponding scope id.

Default is deny. Owner and actor runtime still require a capability. A service has no ambient access: its matrix is empty until an explicit resource/action grant is added by a later approved contract. Actor runtime is pinned to its own actor. Current authority epoch and privacy revision must match; old binaries/tokens fail closed.

### Resource/action matrix

| requester | canonical event | actor knowledge | subjective experience | memory | disclosure candidate | proposal |
|---|---|---|---|---|---|---|
| owner + exact capability | get/list/stream | get/list/stream | get/list/stream | get/list/stream | get/list/stream | get/list/stream |
| actor runtime + exact self actor capability | get/list/stream | get/list/stream | get/list/stream | get/list/stream | get/list/stream | get/list/stream |
| service without explicit grant | deny | deny | deny | deny | deny | deny |

Capability binding includes principal, resource, action, owner, realm, world, actor, subject, authority epoch, privacy revision, and optional expiry. An actor-local capability cannot read another actor even in the same world.

**W8 gate:** requests containing multiple actor/participant/subject scopes are not representable in the schema and MUST return `MULTI_PARTICIPANT_NOT_AVAILABLE` before any query, reservation, event, provider attempt, or other responsibility. W0A never joins actor-local records across participants.

## 2. Query, ordering, cursor and snapshot

`W0AQuery` is strict and allow-listed:

- filters: resource kind, `sourceEventId`, occurrence range, assertion state;
- sorting: `occurredAt | capturedAt | id`, ascending or descending; storage MUST add `id` as a deterministic tie-breaker;
- opaque cursor: binds authorized scope, normalized filter/sort, `factSnapshotToken`, last sort tuple, authority epoch and privacy revision; clients MUST NOT synthesize it;
- limit: default 25, minimum 1, maximum 100;
- optional `asOf`: desired wall-clock cutoff.

A subsequent cursor page MUST use the same scope/query/snapshot or fail with `CURSOR_SNAPSHOT_MISMATCH`. Invalid, expired, or tampered cursors fail with `INVALID_CURSOR`; they never restart silently.

Every page and fact-bearing item includes:

- `asOf`: actual committed fact cutoff used by the query (not merely the requested time);
- `capturedAt`: when this authorized projection was captured;
- `sourceEventId`: canonical source event, or explicit `null` when no single source exists;
- `factSnapshotToken`: opaque, comparable only by server-defined lineage; all returned rows were read from this real snapshot;
- `staleness`: `fresh`, or `stale` with `staleSince` and reason.

The server MUST read facts **and authorization/privacy state as of the token**. It MUST NOT read latest facts and label them with an older token. If that snapshot cannot be proven, return `SNAPSHOT_UNAVAILABLE`, `unknown`, or `stale`, never invented freshness.

## 3. DTO epistemic boundary

The discriminator is mandatory:

- `committed_fact`: committed canonical event only; may say “happened”.
- `knowledge`: actor-local observed/reported/inferred/disputed assertion, including corrections/invalidation. Absence means unknown, not nonexistence.
- `subjective_experience`: actor-local appraisal/involvement derived from authorized Knowledge; it is not world fact.
- `memory`: downstream narrative artifact linked to a proposal source; not fact authority.
- `disclosure_candidate`: a possibility to disclose, not consent, delivery, or fact.
- `proposal`: future or uncommitted possibility; accepted does not itself prove execution.
- `unknown`: no authorized/provable answer.
- `stale`: last-known result whose freshness cannot be guaranteed.
- `failed`: technical read failure, separately marked retryable.

Example page:

```json
{
  "data": [{
    "kind": "subjective_experience", "resourceKind": "subjective_experience",
    "id": "exp-42", "revision": 2, "actorId": "actor-a", "involvement": "observer",
    "appraisal": { "valence": 0.2, "arousal": 0.3, "novelty": 0.7, "agency": 0.1 },
    "snapshot": {
      "asOf": "2026-07-25T12:00:00.000Z", "capturedAt": "2026-07-25T12:00:01.000Z",
      "sourceEventId": "event-9", "factSnapshotToken": "01J-SNAPSHOT-TOKEN",
      "staleness": { "state": "fresh" }
    }
  }],
  "page": { "nextCursor": null, "limit": 25 },
  "snapshot": {
    "asOf": "2026-07-25T12:00:00.000Z", "capturedAt": "2026-07-25T12:00:01.000Z",
    "sourceEventId": "event-9", "factSnapshotToken": "01J-SNAPSHOT-TOKEN",
    "staleness": { "state": "fresh" }
  }
}
```

## 4. One-way read lineage

```text
Committed Fact → Canonical Event → ActorKnowledge
→ SubjectiveExperience → Memory proposal / Disclosure candidate
```

Read-side links preserve provenance and revision. Only committed canonical events root facts. Knowledge is actor-local and can differ per actor due to visibility. Subjective Experience consumes Knowledge. Memory and Disclosure consume authorized downstream proposals.

The arrows are irreversible for authority: Memory, disclosure, experience, Knowledge, embeddings, model prose, chat summaries, UI scenes, accepted proposals, and delivery state MUST NOT prove, create, repair, or overwrite an upstream event/fact. A downstream artifact missing its source is `unknown`/`failed`; implementations must not guess. Corrections flow from a newly committed event forward by revision/invalidation, never by editing history backward.

## 5. SSE invalidation stream

SSE is invalidation-only and contains no private fact body. Each event has an opaque monotonic-within-stream `eventId`, `emittedAt`, and `factSnapshotToken`.

- Resume uses HTTP `Last-Event-ID` (represented by `lastEventId`) plus the last snapshot token.
- Heartbeat every 15 seconds keeps transport alive and conveys no fact.
- Buffer limits are 128 events or 262,144 bytes per connection. Exceeding either emits a `gap` with `BACKPRESSURE_LIMIT` when possible, then closes; the server never grows an unbounded queue.
- Resume retention is 300 seconds. Unknown/expired id, token gap, event gap, reorder, unknown revision, privacy/authority change, reconnect without a valid pair, or backpressure means incremental state is discarded.
- On any gap the only legal action is an authorized full snapshot refetch with a fresh capability; clients MUST NOT patch across the gap.
- An `invalidation` includes only authorized scope, resource kind, revision/token, and `refetch_item|refetch_page` hint.

```text
id: stream-event-1042
event: gap
data: {"type":"gap","eventId":"stream-event-1042","emittedAt":"2026-07-25T12:00:15.000Z","factSnapshotToken":"01J-SNAPSHOT-TOKEN","reasonCode":"STREAM_GAP","resync":"required"}
```

## 6. Stable errors

All failures use `{ error: { code: "W0A_READ_ERROR", reasonCode, message, retryable, requestId, details? } }`. `message` is non-normative and safe for users; clients branch only on `reasonCode`. The closed vocabulary in the schema covers authentication/capability/scope, stale authority/privacy, query/cursor, snapshot/projection, stream gap/backpressure/resync, W8 rejection, not-found, and internal read failure. Errors MUST NOT leak whether an unauthorized resource exists; scope/capability denials precede not-found checks.
