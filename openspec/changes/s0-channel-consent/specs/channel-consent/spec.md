## ADDED Requirements

### Requirement: Proactive consent is explicit per category and channel
The system MUST fail closed unless the owner explicitly opted in to the exact proactive category and channel and the decision references the current consent and preference revisions.

#### Scenario: Consent is absent or revoked
- **WHEN** no matching grant exists, a revoke is current, or a referenced revision is stale
- **THEN** the decision MUST suppress the candidate with a stable reason code
- **AND** no Outbox responsibility or provider attempt may be created

### Requirement: Recipient attention is bounded
The system MUST enforce quiet hours, snooze, daily/weekly recipient limits, category limits, minimum interval and unanswered backoff across actors and channels.

#### Scenario: A budget is exhausted
- **WHEN** any applicable recipient or category budget is exhausted
- **THEN** the candidate MUST be deferred or suppressed deterministically
- **AND** old candidates MUST NOT be batch-sent later after expiry

### Requirement: Exit and response rights are immediate
The user MUST be able to snooze, unsubscribe a category or disable all nonessential proactive contact in no more than two actions, and MAY reply, ignore, reject, correct or end an open loop without penalty.

#### Scenario: User ends a loop
- **WHEN** the user rejects, ends, corrects away, withdraws or requests forgetting
- **THEN** further proactive follow-up based on the superseded content MUST stop
- **AND** silence MUST NOT become consent, relationship damage or escalation

### Requirement: Revocation wins before dispatch
The system MUST revalidate consent and preference revisions atomically before every connector/provider attempt.

#### Scenario: Consent is revoked after enqueue
- **WHEN** a pending responsibility references an older revision
- **THEN** it MUST be cancelled before dispatch
- **AND** provider attempt count MUST remain zero

### Requirement: Open-loop channel disclosure is restricted
Sensitive UserOpenLoop content MUST NOT cause external proactive contact, and private loops MUST NOT be disclosed proactively in groups.

#### Scenario: Sensitive external follow-up is considered
- **WHEN** a sensitive loop produces an otherwise eligible external candidate
- **THEN** the candidate MUST be suppressed with `sensitive_open_loop_channel_forbidden`

### Requirement: Decision and delivery responsibilities remain distinct
Candidate, NotificationDecision, NarrativeArtifact and Outbox MUST have separate responsibilities and stable natural keys; bridge acceptance MUST NOT be represented as platform delivery.

#### Scenario: Bridge accepts without delivery evidence
- **WHEN** the connector acknowledges submission but no platform receipt exists
- **THEN** state MAY be `accepted_by_bridge`
- **AND** `platformDeliveredAt` MUST remain null

### Requirement: Empty and pre-release paths fail closed
No candidates MUST yield zero decisions, zero Outbox rows and zero provider attempts. S0 MUST prohibit all proactive outbound, Web cross-session proactive MUST remain closed before S4, and external proactive MUST remain closed before S7.

#### Scenario: Candidate list is empty
- **WHEN** the planner receives no candidates
- **THEN** it MUST return exactly zero decisions, Outbox rows and provider attempts
