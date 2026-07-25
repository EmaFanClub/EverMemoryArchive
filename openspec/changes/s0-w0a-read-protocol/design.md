## Context

W0A precedes all new world authority. Reads can leak cross-actor data or misstate narrative output as fact unless scope, authorization snapshot, pagination and epistemic state are one protocol.

## Goals / Non-Goals

**Goals:** fail-closed exact binding; query-before-pagination authorization; authentic snapshots; explicit degraded states; bounded invalidation SSE; irreversible downstream lineage.

**Non-Goals:** HTTP route implementation, authority writes, migration, multi-participant support, provider calls, or runtime data access.

## Decisions

1. Every operation requires an exact operation-scoped capability; service identity has no ambient grant.
2. Cursor binds query, authorization revision and fact snapshot; mismatch is an error, not implicit restart.
3. SSE transports invalidation only. Bounded queues and any continuity doubt force full authorized resync.
4. Discriminated DTOs prevent facts, subjective state, proposals and failures from sharing an ambiguous shape.
5. Multi-participant shapes are unrepresentable until W8 and fail before storage access.

## Risks / Trade-offs

- Strict snapshot availability can return stale/unknown more often, but prevents fabricated consistency.
- Invalidation requires refetch and costs requests, but avoids private body leakage and stale authorization.
- Explicit capability grants add integration work, but make default deny auditable.

## Migration Plan

None. This is an S0 contract and executable reference schema only.
