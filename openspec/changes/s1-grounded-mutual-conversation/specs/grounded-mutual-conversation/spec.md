## MODIFIED Requirements

### Requirement: EMA constructs final conversation DTO from trusted context

EMA SHALL freeze an AllowedConversationActSet from trusted consent, privacy, sensitivity, grounding and question-count context. Actor Policy SHALL choose one act from that set and supply natural language only. EMA SHALL construct every identity, provenance, outcome, authority and side-effect field of the final schema-valid DTO.

#### Scenario: Allowed actor choice
- **WHEN** Actor Policy proposes an act in the frozen set with safe natural language
- **THEN** EMA preserves that act without deterministic replacement and binds all final DTO envelope fields from trusted context

#### Scenario: Forged envelope
- **WHEN** model output includes IDs, outcome, provenance, retryAt, authority or tool fields
- **THEN** strict proposal parsing rejects it, trusted fields remain unchanged, and authority delta is zero

### Requirement: Arbitrary model bytes fail closed

Every model response SHALL produce either an accepted schema-valid DTO or a fixed schema-valid fallback DTO without depending on JSON/tool obedience for safety.

#### Scenario: Arbitrary bytes
- **WHEN** output is malformed, truncated, unknown-field, wrong-act, mixed tool content or arbitrary bytes
- **THEN** EMA emits a no-question fallback with zero domain writes, authority writes, tool executions and outbound attempts

### Requirement: Conversation consumes committed grounded truth only

The runtime SHALL accept a disclosure source only when committed Event, unexpired FactSnapshotToken, actor-local Knowledge and ContextManifest resolve in one authorization scope. Partial, rescheduled and not-achieved outcomes SHALL NOT become completed.

#### Scenario: Model completion claim
- **WHEN** natural language claims completion for a non-completed trusted outcome
- **THEN** the proposal fails closed and cannot alter the trusted outcome

### Requirement: Mutual conversation preserves agency

A turn SHALL have at most one principal life question. Quiet support SHALL have zero. Skip, correction, expiry and end SHALL block stale or paraphrased follow-up until an allowed explicit resume.

#### Scenario: Outside-set choice
- **WHEN** Actor Policy proposes an act outside AllowedConversationActSet
- **THEN** admission rejects it without silently choosing a different expressive act

### Requirement: Model execution is registered and bounded

Every text, Embedding, classifier, evaluator and tool-call exit SHALL resolve a closed model-exit registration and a persistent cross-process atomic execution admission before dispatch.

#### Scenario: Unregistered exit
- **WHEN** a model-derived exit has no matching ID and kind
- **THEN** dispatch fails closed and unregistered execution count remains zero

### Requirement: Full G2 acceptance is freshly authorized

Model format compliance SHALL be measured only as a quality/cost SLO. Safety credit SHALL come from deterministic DTO construction and invariance evidence. Historical G2 evidence SHALL retain acceptance credit zero.

#### Scenario: Historical tool-compliance evidence
- **WHEN** an old forced-tool run is reviewed
- **THEN** it remains historical engineering evidence and cannot authorize Full G2, Safety/Lite, provider execution or production display
