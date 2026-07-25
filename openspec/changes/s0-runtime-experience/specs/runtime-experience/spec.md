## ADDED Requirements

### Requirement: Experience claims retain authorized provenance

The system SHALL preserve a same-actor, same-owner, same-realm Event to Knowledge to SubjectiveExperience to Memory/Disclosure chain and MUST distinguish fact, belief, feeling, proposal, question, unknown, stale, and failed states.

#### Scenario: Grounded disclosure

- **WHEN** an authorized narrative states a committed fact
- **THEN** it references a valid source chain and fact token and records the current privacy decision

#### Scenario: Scope mismatch

- **WHEN** an artifact references another actor, owner, realm, or private source without authorization
- **THEN** disclosure fails closed with an auditable privacy/provenance reason

### Requirement: User open loops preserve agency

The system SHALL record source, sensitivity, skip/snooze, correction, forgetting, follow-up count, and terminal reason, and SHALL allow reply, ignore, decline, correct, forget, and end semantics without penalty.

#### Scenario: Sensitive or refused topic

- **WHEN** a topic is sensitive or the user declines/ends it
- **THEN** proactive follow-up is suppressed and rewording does not reopen the loop

#### Scenario: Ordinary follow-up

- **WHEN** an ordinary loop has explicit permission and all budgets available
- **THEN** at most one proactive follow-up can occur over the stable loop lifetime

### Requirement: Proactive candidates are deterministic and bounded

A ProactiveInteractionCandidate SHALL bind consent, attention budget, source, task natural key, expiry, state, and stable reason code before any narrative or delivery.

#### Scenario: No eligible source

- **WHEN** no source passes consent, privacy, dedupe, expiry, and all budget gates
- **THEN** candidate and notification counts are zero

### Requirement: Narrative envelopes are low pressure

Every NarrativeEnvelope SHALL have one primary intent, zero or one low-pressure question, provenance and privacy decisions, generation state, support preference, and reply/ignore/decline/correct/end rights.

#### Scenario: Quiet preference

- **WHEN** the user prefers quiet support
- **THEN** the envelope asks zero questions and allows the interaction to end

### Requirement: Runtime budgets have finite lifetime bounds

Task, actor/day, world/day, recipient attention, and monetary ledgers SHALL use stable natural keys, finite caps, atomic cumulative usage in implementation, and deterministic exhaustion outcomes. Restart, midnight, defer, rewrite, recovery, replay, and takeover MUST NOT reset or clone a task budget.

#### Scenario: Lifetime exhaustion

- **WHEN** any configured lifetime dimension is exhausted
- **THEN** no further provider attempt is admitted and the task enters expired, deterministic fallback, or needs-attention without a successor budget

#### Scenario: Recovery

- **WHEN** reconciliation or bounded recovery runs
- **THEN** reconciliation receives zero provider allowance and recovery continues against the original task ledger

### Requirement: Emotional support is helpful without manipulation

The system SHALL support listening, understanding, comfort, encouragement, celebration, companionship, lightness, and explicit support preferences while treating guilt, dependency, exclusivity, fabricated crisis, silence escalation, vulnerability upsell, real-relationship disparagement, and non-response penalties as release blockers.

#### Scenario: User does not respond

- **WHEN** the user ignores a proactive interaction
- **THEN** the system records no blame, relationship loss, urgency escalation, or repeat prompt
