## ADDED Requirements

### Requirement: Actor authors choices while deterministic systems retain authority

The system SHALL let an actor choose, decline, defer, counter-propose or take no action within a bounded AllowedTransitionSet, while deterministic systems exclusively compute permission and commit facts. It MUST NOT silently choose a replacement after rejection.

#### Scenario: Actor declines

- **WHEN** an actor declines a valid opportunity
- **THEN** admission records decline with no replacement Activity, Intent, urgency or relationship penalty

#### Scenario: Choice outside the set

- **WHEN** an Intent references an absent type/opportunity or stale scope/token/epoch
- **THEN** it is rejected or stale with zero authority effect

### Requirement: Risk levels constrain model authority

Every capability SHALL be classified L0–L4; unclassified capabilities are L4. L0 and L4 MUST NOT be model opportunities, and L3 SHALL require explicit confirmation before commit.

#### Scenario: Model attempts to downgrade risk

- **WHEN** model bytes claim an L3/L4 action is L2
- **THEN** trusted policy classification dominates and admission fails closed or requests confirmation

### Requirement: Accepted actions are idempotent and replayable

Acceptance SHALL bind action identity, payload hash, revisions, finite attempt lifetime and budget. Same-key/same-payload replay SHALL return the existing responsibility or canonical result without re-choice or duplicated effects; same-key/different-payload SHALL fail closed.

#### Scenario: Unknown acknowledgement

- **WHEN** commit acknowledgement is lost
- **THEN** recovery resolves receipt/effect natural keys and MUST NOT blindly execute the action again

### Requirement: Only repository-authenticated complete fenced evidence determines activity success

A versioned model-free OutcomeReducer SHALL derive outcome and retry from receipt-bound primitive plan hash/IDs/natural keys, current CAS/epoch, repository-authenticated fenced observations and ActivitySuccessPolicy. A trusted source-kind string alone SHALL NOT grant authority. Exactly one canonical observation for every required primitive is required for completion; missing, duplicate, wrong-source, wrong-key or mixed outcomes fail closed. Model outcome, retryAt, evidence, confidence, evaluator or narrative claims MUST NOT alter the result.

#### Scenario: Model claims success

- **WHEN** only a model-origin observation claims completion
- **THEN** no completed activity or success event is committed

#### Scenario: Trusted result is unknown

- **WHEN** a current trusted tool times out and its external state cannot be proven
- **THEN** the canonical disposition remains result_unknown and no speculative retry or success occurs

#### Scenario: Caller forges trusted source kind

- **WHEN** model or caller bytes claim `sourceKind=trusted_tool` without an allowlisted adapter repository proof
- **THEN** the observation is non-authoritative and cannot complete the Activity

#### Scenario: Primitive evidence is incomplete or ambiguous

- **WHEN** a required primitive is missing, duplicated, bound to another plan/natural key, or has a mixed outcome
- **THEN** completion fails closed with no replacement action or provider call
