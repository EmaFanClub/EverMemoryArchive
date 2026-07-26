# S2/W2 Presence, Surface DTO and Invalidation SSE Contract

- **Contract:** `s2.presence-surfaces-sse.v1`
- **Status:** frozen implementation contract; no production authority
- **Boundary:** synthetic isolated snapshots; reads/proposals only until separately approved

## 1. Presence authority

Presence is the sole location authority. For each `(realmId, worldId, actorId)` there is at most one active record:

```text
presenceId / actorId / worldId / spaceId / locationId
status: present|in_transit|unknown
revision / authorityEpoch / sourceEventId / factSnapshotToken
observedAt / effectiveAt
```

`locationId` MUST equal the containing Location of `spaceId`. A move binds current epoch, expected Presence revision, from/to refs, graph/open/admission/privacy preconditions and snapshot token. Commit atomically CAS-updates Presence, records one immutable Event, advances the fact token and creates projection responsibility. Two instances racing the same expected revision yield exactly one committed success. Same natural key/payload replays its receipt with effect `0`; a different payload, old epoch/token or stale revision fails closed. `currentLocationId` is read-only legacy projection.

`in_transit` is a real committed state only when explicitly supported; UI must not infer a route. `unknown` is not a hidden known location. Activity, model narrative, heartbeat, SSE or last-known UI cannot advance Presence.

## 2. Trusted surface envelope

All four surfaces are deterministic projections over one `SurfaceFactEnvelope`:

```ts
interface SurfaceFactEnvelope {
  schemaVersion: "s2.surface-fact-envelope.v1";
  actorId: string;
  worldId: string;
  authorityEpoch: number;
  factSnapshotToken: string;
  asOf: string;
  capturedAt: string;
  epistemic: "committed_fact" | "knowledge" | "stale" | "unknown";
  staleness: { state: "fresh" } | {
    state: "stale";
    staleSince: string;
    reasonCode: "TOKEN_GAP" | "PROJECTION_LAG" | "AUTHORITY_CHANGED" | "SOURCE_UNAVAILABLE";
  };
  sourceEventIds: string[];
  privacyClass: "public" | "owner_private" | "actor_private" | "capability_scoped";
}
```

The server binds IDs, epoch, token, sources, epistemic state and privacy. DTO serializers are allowlists and MUST NOT spread storage/model objects.

### HomeSnapshot DTO

`{ envelope, presence, currentActivity, nearbyMoment }`. `presence` is `{state:"known", location:{id,label}, space?:{id,label}, posture?:"resting"|"occupied"|"observing"|"moving"}` or `{state:"stale"|"unknown", reasonCode}`. `currentActivity` is sourced only from committed LifeActivity/Event; `nearbyMoment` is an authorized Knowledge/Experience summary and is never promoted to fact.

### MapScene DTO

`{ envelope, locations, edges, actorMarker }`. Locations/edges are pre-authorized, bounded and non-enumerating. `actorMarker` is exact/coarse/hidden/unknown according to privacy policy. No raw coordinates, tracking trail, private-space topology or hidden entity count is returned. The product copy MUST identify the scene as a coarse life snapshot, not real-time surveillance.

### ActorRoom DTO

`{ envelope, room, actorPresence, visibleObjects, affordanceRefs }`. It contains only the authorized Space and actor-visible objects. `affordanceRefs` are opaque opportunity IDs, not permission or success. A private room denied to the requester returns scope denial before existence checks, never an empty room that confirms existence.

### Chat grounding DTO

`{ envelope, claimBindings, safeContext }`. Each binding is `{claimClass:"fact"|"knowledge"|"feeling"|"proposal", sourceRef, textSlot}`. Narrative text is model-owned only after the trusted envelope is frozen. Fact wording requires fresh committed evidence; Knowledge wording preserves epistemic class. Chat MUST NOT state a move before Presence commit. Stale/unknown uses neutral language and cannot imply exact place, failure, forgetfulness or concealment.

## 3. Cross-surface consistency

For one `(actorId, authorityEpoch, factSnapshotToken)`, HomeSnapshot, MapScene, ActorRoom and Chat MUST resolve identical Presence semantics and source Event. A surface unable to consume that token returns stale/unknown; it MUST NOT silently read latest data or mix tokens. Fresh and stale envelopes cannot be merged. Contradictions include different known locations, Chat claiming completed movement without its Event, hidden/private topology appearing elsewhere, or Activity status presented ahead of authority.

## 4. Invalidation-only SSE

SSE carries no DTO/fact body, labels, prose, private IDs, location, activity, Knowledge value or actor-private content. An event contains only:

```json
{"type":"invalidation","eventId":"opaque","emittedAt":"UTC","scope":{"realmRef":"opaque","worldRef":"opaque","actorRef":"opaque-or-absent"},"resourceKind":"world|location|space|presence|knowledge|surface","revision":7,"factSnapshotToken":"opaque","hint":"refetch_item|refetch_page"}
```

Heartbeat is body-free. Resume requires `Last-Event-ID` and the last token. Authority/privacy change, token gap, reorder, unknown revision, expired resume, missing pair or bounded-buffer overflow emits `gap` when possible and closes. Clients discard incremental state and perform a newly authorized full snapshot. Limits remain S0/W0A: 128 queued events or 262,144 bytes; 300-second resume retention; 15-second heartbeat. SSE is never an authority, delivery receipt or patch stream.
