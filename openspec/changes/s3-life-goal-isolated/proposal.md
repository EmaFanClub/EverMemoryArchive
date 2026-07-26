## Why

S3 requires restart-safe W7A LifeActivity, Goal-core, Proposal-lite and shared episodes before any runtime canary can claim bounded authority. Process-local fixtures cannot prove replay or competing-worker uniqueness.

## What Changes

- Add an isolated, physically separated persistent authority adapter with natural-key uniqueness, receipts, proof/fencing state, settlement, Goal evidence, episode keys and authority epochs.
- Prove process A to process B restart/crash recovery and 100 concurrent OS-process admissions.
- Return bounded stale-epoch Actor Policy vetoes rather than crashes.
- Freeze four-card acceptance evidence and production prohibitions.

## Impact

Only isolated synthetic zero-paid engineering is authorized. This change authorizes no production database/writer, migration, `.ema_dev/runtime` access, provider/model/tool/channel/outbound call, deployment, WebUI release or real-user authority.
