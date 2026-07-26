## ADDED Requirements

### Requirement: Isolated S3 authority survives process restart

EMA SHALL persist synthetic S3 receipts, proof/fencing state, settlements, Goal evidence, episodes and authority epochs under an explicit guarded external isolated root.

#### Scenario: Process restart after admission

- **WHEN** process A admits an Activity and exits before settlement
- **THEN** process B using the same isolated root replays the identical receipt and settles it once with the persisted proof identity

#### Scenario: Protected root supplied

- **WHEN** the root is relative, `.ema_dev/runtime`, or its descendant
- **THEN** startup fails closed before authority data is read or written

### Requirement: Cross-process natural keys are atomic

EMA SHALL serialize full-scope natural-key admission and settlement across OS processes with current authority epoch and aggregate revision CAS.

#### Scenario: One hundred competing processes

- **WHEN** 100 overlapping OS processes admit the same natural key and payload
- **THEN** exactly one reports a new Activity/receipt effect, all others replay the same receipt, and provider/outbound effects remain zero

### Requirement: Stale Actor Policy admission is bounded

EMA SHALL represent stale authority epoch admission as a typed denial and SHALL NOT crash or substitute another Activity.

#### Scenario: Epoch changes after opportunity construction

- **WHEN** Actor Policy submits a formerly legal intent after the store epoch advances
- **THEN** canary admission returns `vetoed` with `AUTHORITY_EPOCH_STALE` and creates zero Activity, receipt, envelope, trace or replacement effect

### Requirement: S3 remains isolated-only

EMA SHALL evaluate S3 using the Authority Safety, Agency/Emergence, Cost/Reliability and Evidence/Operability cards without granting production capability.

#### Scenario: Acceptance execution

- **WHEN** S3 acceptance executes
- **THEN** it uses fresh synthetic storage outside protected runtime and performs zero provider, channel, outbound, production writer, migration or deployment operations
