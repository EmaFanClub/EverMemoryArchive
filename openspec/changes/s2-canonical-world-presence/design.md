## Context

Current life/world persistence uses actor life `currentLocationId`, default locations, world places/connections and actor-owned home objects. Those are legacy inputs/projections under the canonical plan: Presence must become sole location authority and Knowledge must remain actor-local.

## Decisions

1. One World per `(realm, owner)` retains identity through suspend/archive; actors join it rather than own private worlds.
2. Location is graph identity; Space carries nested privacy/admission/capability boundaries. Authorization precedes enumeration.
3. Presence has at most one active row per world/actor and moves commit by epoch + snapshot + revision CAS with one Event.
4. Knowledge is append-only actor-local epistemic lineage from committed Events; absence is unknown and never reverses into authority.
5. Legacy location is one-way epoch-tagged projection. Old epochs/binaries/tokens fail closed and dual writes are forbidden.
6. Surface DTOs share one trusted fact envelope. Missing freshness becomes neutral stale/unknown; Chat cannot lead Presence.
7. SSE carries invalidation metadata only and gaps force authorized full refetch.
8. Affordance v1 filters legal move/observe/rest/no_action without ranking. Shadow records only synthetic legal proposals and has provider cap zero.

## Non-Goals

Core/runtime implementation, database schema or migration, production authority switching, remediation/apply, provider/model execution, channels/outbound, production data, Web canary or real-user display.

## Risks

Contract fixtures do not prove a future Mongo transaction or process lifecycle. Independent QA must execute the frozen two-process race and rollback cases. Existing legacy records may conflict; conflicts must later enter a dry-run manifest/needs-attention flow rather than being guessed or overwritten.
