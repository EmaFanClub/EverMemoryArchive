## Why

S0 requires a frozen, testable W0A read boundary before any new authority write. Existing readers do not provide one shared contract for identity binding, snapshots, epistemic DTOs, pagination, or resumable invalidation.

## What Changes

- Define default-deny requester/owner/actor/realm/world/subject authorization and a resource/action matrix.
- Define bounded filtering, deterministic sorting, opaque cursor pagination, authentic as-of snapshots and staleness.
- Define fact/knowledge/experience/memory/disclosure/proposal/degraded DTO boundaries.
- Define bounded invalidation-only SSE resume, heartbeat, gap and resync behavior.
- Define stable error envelopes and fail-closed W8 handling.
- Add executable Zod schemas and contract tests only; no route, database, migration, or write implementation.

## Capabilities

### New Capabilities

- `w0a-read-protocol`: S0 read-side security, snapshot, DTO and streaming contract.

### Modified Capabilities

None.

## Impact

Contract-only files under `docs/contracts/s0`, this OpenSpec change, and `packages/ema/src/s0-contracts/w0a-*`. No runtime authority or persistence behavior changes.
