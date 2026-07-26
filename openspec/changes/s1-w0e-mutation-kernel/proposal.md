## Why

S1 must propagate real `LifeActivity` outcomes into grounded conversation without allowing retries, model prose, projection failures, old workers, or delivery state to create or overwrite facts. The current A4 activity authority has useful fencing but no general receipt/hash protocol, atomic canonical event/outbox commit, comparable fact token, Knowledge ledger, or authority epoch.

## What Changes

- Freeze an implementation-ready W0E command/receipt/hash and Action execution contract.
- Require CAS, token/lease fencing, bounded retries, `result_unknown`, and old-epoch rejection.
- Require proven Mongo transaction capability and fail closed before model/external tools when absent.
- Define atomic canonical events, projection outbox, fact cursors/tokens, and gap-safe replay.
- Define append-only actor Knowledge ledger and rebuildable projection.
- Map existing LifeActivity completed/partial/rescheduled/not-achieved outcomes to events without changing A4's sole business authority.
- Keep domain fact, narrative, outbox responsibility, and platform delivery independent.
- Define additive migration, API/service ownership, W8 zero-side-effect rejection, and the QA matrix.
- Produce design artifacts only; no production route, persistence, migration, provider, scheduler, or authority switch changes.

## Capabilities

### New Capabilities

- `w0e-mutation-kernel`: reliable single-actor mutation admission, atomic fact commit, event propagation, and recovery contract.

### Modified Capabilities

None. S0 contracts and Stage A A4 remain unchanged and are dependencies.

## Impact

Only `docs/contracts/s1/w0e-mutation-kernel.md` and this OpenSpec change are modified. A later Ops-approved implementation would add an isolated mutation-kernel module and Mongo repository, then use narrowly serialized integration points in DBService, Server, and the LifeActivity result handoff. Runtime prompt/memory/open-loop work remains runtime-owned.
