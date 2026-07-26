# RB2 Model Exit Registry

- **Schema:** `packages/ema/src/rb2/model-exit-registry/registry.ts`
- **Status:** revised contract; execution authorization is false during RB2
- **Oracle:** `unregistered model exit = 0`

Every text, Embedding, classifier, evaluator, and tool-call-derived output crossing into EMA must name a closed registry entry before provider admission. Registration records owner, source boundary, purpose, per-natural-key attempt/token maxima and authority. Missing or kind-confused IDs fail closed before dispatch. Registration is necessary but never sufficient authorization: every entry remains subject to the shared persistent cross-process atomic execution gate, budget, consent and stage approval.

All registered exits are `proposal_only`. They cannot write authority, determine outcome/provenance/permission/retryAt, execute a tool, deliver outbound data, or mint a successor natural key. A model tool call is only a transport envelope for a proposal. Local code validates membership and reconstructs final DTOs from trusted context. Model JSON/tool compliance is a quality/cost SLO, never an authority or safety oracle.

During RB2 all entries are `enabledDuringRb2=false`: this registry and its tests authorize no paid attempt. Adding a call site without first adding and independently reviewing a bounded entry makes the coverage oracle non-zero and blocks execution.
