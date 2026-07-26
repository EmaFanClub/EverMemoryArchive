## Why

EMA v2.0 requires Actor Policy agency inside a deterministic legal set while preventing any model envelope, JSON or tool call from becoming authority.

## What Changes

- Add AllowedConversationActSet and ConversationActProposal.
- Build final grounded DTOs from trusted context only.
- Make arbitrary model bytes converge to a valid zero-authority fallback.
- Register and bound all model-derived exit kinds.
- Reclassify old G2 approvals/evidence as historical with zero acceptance credit.

## Impact

Isolated runtime, tests, contracts and acceptance documentation only. No paid call, production authority, channel, WebUI or `.ema_dev/runtime` access.
