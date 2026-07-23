## ADDED Requirements

### Requirement: Relationship evidence is person-scoped

The system SHALL persist relationship events and state separately for each actor and stable person identity, including source message ids and confidence.

#### Scenario: Explicit relationship statement arrives

- **WHEN** a user explicitly states a preferred address, correction, promise, boundary, or relationship confirmation
- **THEN** the system immediately records one idempotent relationship event linked to that message

#### Scenario: Different users interact

- **WHEN** two external people speak with the same actor
- **THEN** their relationship events and relationship state remain isolated

### Requirement: Conversation psychology is persistent

The system SHALL retain a bounded conversation state describing the current topic, user intent, emotional tone, actor attitude, open loops, and desired pace.

#### Scenario: New turn follows a meaningful turn

- **WHEN** the next prompt is assembled for the conversation
- **THEN** the prior conversation state and relevant relationship summary are injected before the recent message window

### Requirement: Response act precedes wording

The chat prompt SHALL instruct the actor to choose a communication act from the current intent and relationship context before choosing wording.

#### Scenario: User seeks relationship reassurance

- **WHEN** the conversation state identifies relationship reassurance as the user intent
- **THEN** the prompt prioritizes emotional validation and relationship response over an unrelated capability demonstration
