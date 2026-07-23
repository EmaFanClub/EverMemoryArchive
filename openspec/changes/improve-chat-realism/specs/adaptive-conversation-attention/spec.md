## ADDED Requirements

### Requirement: Focus uses persistent adaptive attention

The system SHALL retain attention state per conversation and SHALL adapt focus review intervals to unanswered proactive attention.

#### Scenario: Focus repeats without user response

- **WHEN** consecutive focus heartbeats occur without a new user message
- **THEN** the next focus interval increases with a bounded exponential backoff

#### Scenario: User sends a new message

- **WHEN** a user message reaches a focused conversation
- **THEN** unanswered attention is reset and the existing focus returns to its base review interval

#### Scenario: Other schedules exist

- **WHEN** focus timing is adjusted or removed
- **THEN** chat, activity, wake, sleep, and other-conversation focus schedules remain unchanged
