## Why

EMA v2.0 requires real actor choice without granting models permission, fact or commit authority. Existing W0E reliability contracts do not fully freeze the pre-admission opportunity/Intent boundary or a model-proof ActivitySuccessPolicy.

## What Changes

- Adopt the World–Actor Constitution and L0–L4 risk levels.
- Define bounded AllowedTransitionSet and DecisionOpportunity contracts with no deterministic director.
- Define Intent, ActionEnvelope, CommitReceipt, ExecutionObservation and OutcomeReducer schemas.
- Define a trusted-evidence ActivitySuccessPolicy.
- Add no-provider pure fixtures/tests for replay, CAS, fencing, unknown results and hostile model claims.

## Capabilities

### New Capabilities

- `world-actor-constitution`: actor authorship within deterministic permission and fact-commit boundaries.

### Modified Capabilities

None.

## Impact

Adds isolated docs and `packages/ema/src/rb2-world-actor/**`. No provider, tool, channel, server, scheduler, database, production runtime, migration, outbound or authority wiring is introduced.
