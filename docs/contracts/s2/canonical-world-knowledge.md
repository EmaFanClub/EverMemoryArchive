# S2/W1 Canonical World, Location, Space and ActorKnowledge Contract

- **Contract:** `s2.canonical-world-knowledge.v1`
- **Status:** frozen implementation contract; not execution or production authorization
- **Scope:** isolated, synthetic, zero-paid S2 engineering only
- **Normative inputs:** `EMA_PRODUCT_DEVELOPMENT_PLAN.md` §§4, 6.6–6.8, 7 and S2; S0/W0A; S1/W0E; RB2 Decision/Action contracts

Normative terms are MUST, MUST NOT and SHALL. This contract adds no route, database write, migration, provider/channel call, authority switch or production permission.

## 1. Authority graph and identity

```text
Canonical World/Location/Space/Presence mutation
→ immutable Canonical Event
→ actor-local Knowledge ledger
→ actor-local Knowledge projection
→ authorized surface DTO / actor context
```

No reverse arrow is authority. Knowledge, Memory, model prose, Chat, DTOs, SSE, legacy fields and UI scenes MUST NOT create, repair or overwrite World, Location, Space, Presence or Event.

### World

A canonical World is keyed by `(realmId, ownerPrincipalId)` and has stable `worldId`, `status: active|suspended|archived`, `revision` and `authorityEpoch`. Exactly one canonical record exists and at most one is active. `ensurePrimaryWorld` may insert only when no canonical record exists. Suspended/archived records fail closed; they are restored by explicit CAS on the same `worldId`, never replaced. Actor creation adds membership and Presence; it does not create an actor-private world. Production and sandbox realms never share identity, storage scope or tokens.

### Location and Space

`Location` is stable place identity and graph node. It binds `worldId`, name/description keys, status, opening policy, visibility class, connection refs and capabilities. `Space` is an addressable bounded area within one Location and binds `locationId`, parent-space ref (optional), privacy class, admission policy, capacity and capabilities. A Space cannot change world through nesting; cycles are invalid. IDs and connections come only from authority storage, never caller/model text.

Visibility classes are `public | owner_private | actor_private | capability_scoped`. Visibility and Knowledge are separate: visibility permits an authorized observation; it does not prove the actor observed it. Authorization precedes query construction, enumeration, pagination and not-found checks. A denial reveals neither existence nor count. Unknown/closed/private/unreachable names supplied by a model create zero Presence, Activity, Event, reservation, Agenda or provider responsibility.

## 2. Actor-local Knowledge

Each assertion is keyed within `(realmId, worldId, actorId)` and includes:

```text
knowledgeId / actorId / assertionRevision
subjectRef / predicate / bounded valueRef
sourceEventId / sourceEventRevision
status: observed|reported|inferred|disputed|corrected|unknown
privacyClass / visibilityBasis
factSnapshotToken / capturedAt / invalidatedAt?
```

Knowledge is append-only at the ledger boundary; the projection chooses the current assertion by deterministic revision rules. Correction/invalidation appends lineage and never edits the source Event. Absence is `unknown`, not false or nonexistent. Two actors in one world may have different lawful assertions and appraisals about one Event. Queries require an exact self-actor capability; cross-actor joins and post-read filtering are forbidden. Shared world facts remain one canonical copy—Knowledge does not duplicate authority.

An `observe` operation may append Knowledge only when the source Event/entity is visible to that actor at the bound snapshot and the observation receipt is current. It cannot create the observed object or change Presence. `reported` and `inferred` remain actor-local epistemic assertions and cannot be rendered as committed facts.

## 3. Snapshot, privacy and errors

Every authorized read binds principal, owner, realm, world, optional actor, capability, authority epoch, privacy revision and a real as-of `factSnapshotToken`. Facts and authorization MUST be read from the same provable snapshot. A stale token, epoch or privacy revision fails closed. Storage filtering occurs before sort/page. Stable denial/error classes are:

- `SCOPE_DENIED` / `CAPABILITY_DENIED` (non-enumerating);
- `AUTHORITY_EPOCH_STALE` / `PRIVACY_REVISION_STALE`;
- `SNAPSHOT_STALE` / `SNAPSHOT_UNAVAILABLE`;
- `LOCATION_CLOSED` / `UNREACHABLE` only after authority to know the target is proven;
- `UNKNOWN` for no authorized, provable answer.

Logs/evidence MUST use opaque refs and counts; private fact bodies do not enter SSE or denial evidence.

## 4. Legacy projection and epoch switch

Existing `ActorLifeState.currentLocationId`, default-location constants, `world_places`, place connections and actor-owned home objects are legacy inputs/projections, not S2 authority. During an approved future switch:

1. new authority gets a monotonically changed `authorityEpoch` through CAS;
2. legacy reads are rebuilt one-way from current World/Location/Space/Presence facts and carry that epoch plus snapshot token;
3. legacy writes, dual writes and projection-to-authority writes are forbidden;
4. old binaries, cursors, opportunities, intents, receipts and write tokens fail before provider/effect/commit;
5. rollback disables the new gate and rebuilds projections or forward-repairs; it never deletes committed facts or decrements/reuses an epoch.

Migration/apply, production switching and remediation are outside this contract and remain NO-GO.
