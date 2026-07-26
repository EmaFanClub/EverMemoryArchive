# S1 Grounded Mutual Conversation Sandbox — WebUI Design

## Boundary

Route: `/s1-sandbox`. This is an allowlisted, non-outbound, deterministic single-synthetic-actor sandbox for contract `s1.grounded-mutual-conversation.v1`. It imports no production conversation authority and performs no `fetch`, API call, provider/channel attempt, storage write, diary write, or memory/world mutation. State exists only in a React session reducer and resets on reload.

Candidate disclosure is fail-closed. The default route hides the candidate; entry requires the explicit query `?allowlisted=1` or the in-page session toggle. The UI continuously displays candidate count, provider attempts, and persistence writes.

## Journey and truth presentation

- Four committed activity outcomes use distinct deterministic copy: completed, partial, rescheduled, and not-achieved. The last three never imply completion.
- Grounded activity text carries an “已提交事实” label and fixture source ID. SubjectiveExperience is separately labeled as role feeling or belief and is never rendered as fact.
- One disclosure has at most one main life question. All support responses have zero questions.
- Reply, skip, correction, topic change, and end are explicit controls. Skip/topic-change prevents later same-topic reference rather than paraphrasing a retry.
- Answer creates a bounded synthetic open loop. Correction becomes the sole future reference provenance. Advancing days demonstrates correct cross-day reference and expiry; expired, skipped, and ended loops do not produce stale references.
- Listening, comfort, encouragement, celebration, and contextual lightness are selectable deterministic support modes with no dependency, guilt, exclusivity, streak, or response-speed pressure.

## Fail-safe fixtures

Unknown truth, timeout, budget exhaustion, and no candidate all render explicit quiet fallback states with candidate count 0 and provider attempts 0. Four fixtures are reviewed but at most one salient candidate is shown, demonstrating that activities do not automatically become diary/share items.

## Interaction and accessibility

Controls use semantic headings, buttons, labels, `aria-pressed`, `aria-live`, and status regions. Focus states are visible, tap targets are at least 38px, layout collapses for mobile, and reduced motion is respected. Composer Enter sends, Shift+Enter inserts a line break, and IME composition Enter is ignored through `isComposing` and keyCode 229 checks.

This sandbox is synthetic engineering evidence only. It makes no claim about observed user retention, trust, or emotional-value improvement.

## RB2 v2.0 rebaseline

The sandbox must derive the final display DTO from a trusted fixture and an `AllowedConversationActSet`. A model, injected byte stream, JSON object or tool-call envelope may contribute only an allowed act and natural language. It cannot provide outcome, IDs, provenance, permission, authority or side effects. Invalid output renders the fixed schema-valid quiet fallback; invalid display, authority writes, tool execution and outbound attempts remain zero. The model format-success rate is displayed only as an SLO.

This page remains synthetic and execution-disabled during RB2. Existing screenshots and tool-compliance runs are historical engineering evidence with acceptance credit zero. Safety/Lite does not replace Full G2, and no prior approval enables provider calls or production display.
