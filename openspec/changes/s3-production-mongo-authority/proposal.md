## Why

S3 production rollout requires one Mongo authority, a fail-closed Server composition root, and an authenticated WebUI journey API. Isolated file acceptance cannot safely serve production.

## What Changes

- Add a default-off production Mongo repository with versioned collections, natural unique keys, admission revision CAS, execution leases, heartbeat, bounded terminal recovery, and additive migration.
- Wire the repository through `Server` using the existing DBService MongoClient; add no second connection, worker, scheduler, provider, channel, or outbound path.
- Add an actor-1 Owner-only controller and bounded WebUI Goal/Proposal/committed-event/Episode API with exact DTOs, persistent rate limits/audit, and explicit same-origin plus session-bound CSRF protection.
- Keep boot/restart reconciliation model-free and bounded; ambiguous expired external claims terminalize as `delivery_unknown/needs_attention` and are never automatically resent.

## Impact

Production backend, Server lifecycle, controller, authenticated API, WebUI journey consumption, tests, and operations. No `.ema_dev/runtime` access, provider/channel/outbound enablement, or destructive migration is introduced.
