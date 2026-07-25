# EMA Sandbox Runtime (Stage A / A1 ops foundation)

The sandbox is a **physical runtime boundary**, not a UI flag. Each `testRunId` owns a data root under `.ema_sandbox/runs/`, a Mongo DB and Agenda collection namespace, LanceDB directory, actor workspace, and loopback HTTP port. The launcher never derives a path under `.ema_dev/runtime` and cleanup refuses protected/out-of-root paths.

## Commands

```bash
# Allocate directories and a persistent manifest, without starting EMA
pnpm sandbox prepare --run run-example --port 3101

# Start one isolated runtime in the foreground (re-checks port availability)
pnpm sandbox start --run run-example --port 3101

# Both are dry-run unless --apply is explicit
pnpm sandbox cleanup --run run-example
pnpm sandbox cleanup --run run-example --apply
pnpm sandbox janitor
pnpm sandbox janitor --apply
```

Do not reuse a live `testRunId`. Cleanup never signals processes: stop the sandbox process you own first; an observed live manifest PID makes apply fail closed. Missing resources make repeated cleanup a successful no-op. TTL defaults to 24 hours and janitor only considers expired, non-cleaned manifests.

## Capability/scope contract

`SandboxRuntimeScope` is the mandatory server-side context for future virtual-clock, actor-domain and Developer Center APIs. Mutating requests must carry and resolve the exact `realm: sandbox` + `testRunId`; resource access must derive from that scope rather than accepting actor IDs or filesystem paths as an isolation proof. `capabilities` currently declares:

- virtual time is `domain-only`; leases, admission, timeouts, TTL and audit use wall/database time;
- real QQ/WeChat channels and proactive outbound are disabled;
- model mode is `blocked` because the current provider architecture has no maintained complete mock. LLM and Embedding calls fail closed. A later mock may change the manifest capability to `mock`; any explicit real-provider probe must use the persistent global admission gate.

The launcher passes the scope into core bootstrap via `EMA_RUNTIME_REALM`, `EMA_SANDBOX_TEST_RUN_ID`, and `EMA_AGENDA_COLLECTION`. Core config validates the sandbox namespace, scheduler uses the scoped collection, and channel/model facades enforce closed defaults. This package does not yet provide virtual-clock/domain APIs or WebUI.

## Domain clock and bounded tick foundation (A1 runtime)

Core now exports `DomainClock`, `WallDomainClock`, and `SandboxDomainClock`. Sandbox time is monotonic and domain-only; it never patches `Date.now()`. `boundedSandboxTick` advances a sandbox clock and invokes a caller-supplied **no-provider** projector once with an explicit 0–100 budget, rejecting projector results above that budget. Lease, Inbox fencing, model admission, timeout, TTL and audit timestamps remain wall/database time. This is runtime foundation only: A1 control/diagnostic HTTP endpoints and WebUI remain separate work.

## Developer Center and diagnostic control plane (A1/A5)

WebUI now exposes an Owner/session-gated Developer Mode and separate `/developer` center. Server capabilities prove isolation from the loaded bootstrap's realm, exact testRunId-derived Mongo/Agenda namespace, sandbox run data root, and disabled real-channel/outbound capabilities. If any proof is absent, production remains read-only and test-run/domain-clock writes return `SANDBOX_ISOLATION_REQUIRED`.

The API surface is `/api/v1beta1/developer/{capabilities,diagnostics,test-runs,domain-clock}` plus explicit mode and tick commands. Every response carries schemaVersion/requestId and a structured error code. Test types are a fixed allow-list of read-model snapshots; no script, Job, DB query/path, provider execution, or actor mutation is accepted. Test-run and domain-clock control records persist atomically only under the proven sandbox run's `developer-control/` directory. Tick stays domain-only and 0–100 bounded; its current projector performs zero provider/domain work.
