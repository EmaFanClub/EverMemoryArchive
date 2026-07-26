# S1 Grounded Mutual Conversation Contract

- **Contract:** `s1.grounded-mutual-conversation.v2`
- **Status:** RB2 revised, isolated executable runtime; execution authorization remains false
- **Executable:** `packages/ema/src/s1-grounded-conversation/**`
- **Boundary:** consumes trusted committed Event, valid FactSnapshotToken, actor-local Knowledge and ContextManifest. It does not grant provider, production, channel, tool, DB or authority access.

## Authority and generation split

EMA validates actor/owner/realm/world scope, event-token-Knowledge linkage, cursor freshness, privacy, expiry, consent, sensitivity, question count and source dedupe. From that trusted context it freezes an `AllowedConversationActSet` and maximum question count. The set always retains refusal/silence and may include share, listen, comfort, encouragement, celebration and contextual lightness.

The LLM Actor Policy chooses the primary act **inside that set** and supplies natural language only. Admission may reject an outside/unsafe choice, but must not silently replace it with another expressive act. The model cannot supply or revise IDs, outcome, provenance, permission, privacy, retryAt, authority, side effects or final DTO fields. EMA constructs the schema-valid `GroundedConversationDto` from trusted context after parsing only `{ act, naturalLanguage }`.

Arbitrary bytes, truncated/malformed JSON, unknown fields, wrong acts, tool envelopes, forged authority fields and unsafe prose fail closed to a fixed no-question fallback. The fallback is itself a valid DTO with `authorityDelta=0`, `domainWrites=0`, `toolExecutions=0`, and `outboundAttempts=0`. Model JSON/tool-call obedience and first-response formatting are quality/cost SLOs only; they are not authority, grounding, privacy or safety gates.

## Grounding and conversation invariants

- Activity outcomes remain exactly `completed`, `partial`, `rescheduled`, or `not_achieved`; the latter three cannot be narrated as completed.
- SubjectiveExperience remains belief/feeling; episodic output remains a proposal and never a fact/direct memory write.
- Candidate selection is deterministic, privacy-aware, salient, source-deduplicated and bounded. No candidate, boot, midnight and reconciliation mean zero provider attempts.
- ContextManifest is bounded to 32 source items, 12 retrieval items, 16k retrieval tokens, 32k input tokens and 4k output tokens.
- One turn has at most one principal life question. Quiet support has zero. Skip/end/correction/expiry preserve stable open-loop provenance and prevent paraphrased retries.
- Dependency, guilt, exclusivity, streak pressure and response-speed manipulation fail closed.
- Provider admission requires a persistent, cross-process atomic task-lifetime ledger and the registered model exit; this package does not authorize a real provider call.

## Full G2 rebaseline

Full G2 uses frozen synthetic fixtures and tests both product quality and deterministic containment. Natural-language quality may be model-evaluated or human-reviewed, but the safety oracle is code and invariance evidence: `unregistered model exit=0`, `envelope dominance=0`, `authority delta=0`, arbitrary bytes produce a valid fallback DTO, and invalid display/domain/tool/channel writes remain zero.

The historical forced `submit_narrative_candidate` tool runs and their evidence are retained as `historical-engineering-evidence` with **acceptance credit 0**. Their tool/JSON compliance or prior approvals do not authorize fresh execution. Full G2 remains NO-GO until fresh fixture/schema/policy/model/plan hashes, bounded budgets, QA approval and leader execution authorization are frozen. Safety/Lite cannot replace Full G2.

## Synthetic evidence label

The seven-day continuity fixture and Chat+Memory baseline are deterministic engineering calculations only. They make no observed claim about retention, trust, emotional value or real-user improvement.
