# Stage A A5 / A1 Developer Center completion report

- Date: 2026-07-25
- Owner: `ema_webui`
- Scope: WebUI/BFF and A1 diagnostic control plane only. No core life/channel DB implementation was changed.
- Safety: did not connect to or modify `.ema_dev/runtime`; did not start, stop, or signal a service.

## Delivered

1. Global settings has an Owner-authenticated, session-scoped Developer Mode entry. The separate `/developer` page cannot be used until the server issues its HttpOnly Developer Mode cookie.
2. `GET /api/v1beta1/developer/capabilities` proves sandbox from the loaded bootstrap realm, exact testRunId-derived Mongo DB and Agenda namespaces, `.ema_sandbox/runs/<id>` data root, and closed channel/outbound capabilities. The default realm is diagnostic-only; test runs and clock writes fail closed with `SANDBOX_ISOLATION_REQUIRED`.
3. Developer APIs use `{ schemaVersion, requestId, ok, data|error }`. Inputs are strict and expose no arbitrary script, Job, DB query, actor mutation, path, or provider execution surface.
4. Fixed tests are limited to `diagnostic_snapshot`, `message_state_snapshot`, and `life_read_model_snapshot`. Runs are persisted atomically under the proven sandbox runtime's `developer-control/test-runs.json`, can be listed/refetched after browser or server refresh, and retain only bounded (100-row) sanitized summaries.
5. Sandbox domain clock state is persisted under the same sandbox-only control directory. Tick is monotonic, 0–100 budget bounded, domain-only, and currently executes a no-provider projector with zero projected work. Wall/database clocks are untouched.
6. Runtime Center summarizes backlog, needs-attention and health, and displays Inbox responsibility state, Outbox delivery state, connector state and LifeActivity read models. Copy explicitly says HTTP 200 means persistence only, not read/processing/delivery; sleep deferred, intentionally silent, delivery failure/unknown and connector degraded are distinct.
7. Life log route now consumes `LifeController` application reads and maps the A4 DTO, separating business/execution/projection/effects. `planned + progress` is “已有进展·待继续”; `completed + pending effects` is “已完成·状态同步中”. Both life log and Developer Center reject older activity revisions on refresh.

## API surface

- `POST /api/v1beta1/developer/mode`
- `GET /api/v1beta1/developer/capabilities`
- `GET /api/v1beta1/developer/diagnostics`
- `GET|POST /api/v1beta1/developer/test-runs`
- `GET /api/v1beta1/developer/test-runs/:testRunId`
- `GET /api/v1beta1/developer/domain-clock`
- `POST /api/v1beta1/developer/domain-clock/ticks`

## Verification

- WebUI focused: 3 files / 19 tests passed.
- WebUI full: 23 files / 108 tests passed.
- WebUI ESLint passed.
- WebUI production build passed and emitted `/developer` plus all new routes.
- Relevant EMA contract tests: sandbox, clock/lifecycle, Inbox, ingress, Outbox and life service — 7 files / 55 tests passed.
- `git diff --check` passed.
- Standalone `tsc --noEmit` still reports five pre-existing actor-sticker test typing errors; production `next build` TypeScript validation passed with the A5 code.

## Boundaries

- “test run” persistence is intentionally Web server-layer and sandbox-local; no new core repository or production collection was added.
- Fixed tests are safe read-model snapshots, not end-to-end model/channel probes. Sandbox model mode remains blocked and real channels/proactive outbound remain disabled.
- Domain tick currently advances persisted domain time and invokes a zero-work no-provider projector. Wiring future domain projections requires a dedicated bounded application adapter; the endpoint must not accept a Job/script selector.
- Real authenticated browser verification was not performed because the existing service was not started/stopped or used and `.ema_dev/runtime` was not accessed. Build and route/component/contract tests are the available evidence for this work package.
