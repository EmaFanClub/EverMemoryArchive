## ADDED Requirements

### Requirement: Versioned character blueprint

The system SHALL persist immutable character blueprint revisions containing an identity anchor, dialogue style, and life seeds, and SHALL identify the active revision separately.

#### Scenario: Publish a compiled role

- **WHEN** an actor is created from a non-empty role name and an optional role book
- **THEN** the system publishes a valid blueprint revision and points the actor to it

#### Scenario: Preserve old revision

- **WHEN** a later role revision is compiled and published
- **THEN** the previous blueprint remains readable for audit and rollback

### Requirement: Effective identity is always valid

The system MUST inject one valid identity anchor into foreground and background prompts and MUST NOT substitute `None.` for a missing identity.

#### Scenario: Legacy actor is loaded

- **WHEN** an actor has no blueprint but has a legacy role with a non-empty name
- **THEN** the system idempotently compiles that role and injects its canonical name and revision

#### Scenario: Active revision is invalid

- **WHEN** the actor pointer references a missing or invalid revision
- **THEN** the system falls back to the latest valid published revision

#### Scenario: Identity cannot be recovered

- **WHEN** neither a valid revision nor a legacy role with a non-empty name exists
- **THEN** the actor operation fails with an identity-integrity error rather than running with an empty identity

### Requirement: Character-specific life seed

The life system SHALL initialize new actor interests from the active blueprint and SHALL NOT overwrite existing interests.

#### Scenario: Blueprint has explicit interests

- **WHEN** life state is first initialized for an actor whose blueprint has interest seeds
- **THEN** those seeds initialize the actor interests with their source and confidence
