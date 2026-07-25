## Context

The product plan separates deterministic fact/privacy/consent/budget decisions from model wording. S0 permits schema and tests but forbids S1 authority writes.

## Goals / Non-Goals

**Goals:** executable shapes and invariants; complete user agency; finite natural-keyed budgets; stable audit reasons; explicit Product-P0 mapping.

**Non-Goals:** persistence, model calls, notification delivery, consent UI/authority, world mutation, numeric monetary pricing, or migration.

## Decisions

1. Provenance is an explicit same-scope directed chain; subjective records never become facts by storage.
2. Open-loop refusal/correction/forget/end states are terminal. Skip/snooze resume only explicitly. Proactive follow-up is lifetime <=1 and zero for sensitive content.
3. Candidates are deterministic proposals and cannot bypass consent/privacy/budget suppression.
4. Narratives carry facts, privacy, context/model provenance, exactly one primary intent, and 0/1 question.
5. All ledgers use stable natural keys and finite integer caps. Plan numeric limits are frozen; unspecified money pricing comes from ops and absence fails closed.
6. Pure validators are intentionally disconnected from production runtime to preserve the S0 boundary.

## Risks / Trade-offs

- TypeScript interfaces are not wire validators; future implementation must translate them to the selected persistence/API schema without weakening invariants.
- Regex only supplies executable examples, not complete semantic manipulation detection; release safety requires QA red-team/blind review.
- Monetary and full capacity values depend on the ops contract; this change defines enforcement shape, not commercial pricing.
