## Context

W0E owns committed truth. Runtime consumes trusted Event/token/Knowledge/context and must not infer authority from model narrative, JSON or tool calls.

## Decisions

1. Deterministic policy freezes AllowedConversationActSet but does not choose the actor's expressive act.
2. Actor Policy contributes only an allowed act and natural language.
3. Strict proposal parsing rejects unknown envelope fields; EMA reconstructs the final DTO solely from trusted context.
4. Arbitrary output always converges to a schema-valid zero-authority fallback; format compliance is an SLO, not a safety gate.
5. All model exit kinds use a closed proposal-only registry plus persistent atomic admission.
6. Existing G2 evidence is retained as historical engineering evidence with acceptance credit zero.

## Non-Goals

Production integration, provider execution, authority writes, channels/outbound, Safety/Lite release, or execution authorization.
