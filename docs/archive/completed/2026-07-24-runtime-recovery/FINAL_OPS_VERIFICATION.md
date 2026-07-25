# FINAL OPS VERIFICATION

## Diagnosis appendix — 2026-07-24

### Scope and safety constraints observed

- Inspected the existing Next process `870079` and MongoDB process `773626` read-only; neither was killed or restarted.
- Did not start another Next, EMA runtime, scheduler, actor writer, or `mongod`.
- Did not modify or delete `.ema_dev/runtime` and did not access any vault file.
- Reproduction used only read-only HTTP GET requests and a direct read-only MongoDB baseline query.

### Observed failure and actual exception

Before remediation, both endpoints consistently returned HTTP 500 with an empty body:

- `GET /api/v1beta1/initialization` → `500`, 0 bytes
- `GET /api/v1beta1/auth/session` → `500`, 0 bytes

The process is not a production `next start` instance. PID `870079` is Next.js `16.0.10` in development mode, launched as `next dev --hostname 127.0.0.1 --port 3000`; its stdout/stderr are inherited socket FDs leading back through the Penguin terminal process rather than files or journald. The useful persistent Next diagnostic is `packages/ema-webui/.next/dev/logs/next-development.log`.

That log records the startup failure as:

1. `SyntaxError: Unexpected non-whitespace character after JSON at position 462 (line 2 column 1)` while `mongodb-memory-server` handled mongod startup output; then
2. `MongoMemoryServer` failed because its child mongod exited with code `100`; every later route attempt surfaced `Error: Instance closed unexpectedly with code "100" and signal "null"`.

The underlying conflict was verified independently:

- Exactly one mongod was already listening on `127.0.0.1:43237`, PID `773626`.
- Its command line uses `--dbpath /home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb --storageEngine wiredTiger`.
- `.ema_dev/runtime/mongodb/mongod.lock` names PID `773626`, and that process holds the WiredTiger files open.
- The failed Next initialization had attempted to launch another `MongoMemoryServer` against that same persistent dbpath, so mongod correctly exited with code 100 rather than opening a second writer.

Both HTTP routes call `ensureEmaServer()`. Its `globalThis.__emaWebuiEmaServerPromise` retained the rejected `Server.create()` promise. Although the current uncommitted `MemoryMongo` source can safely reconnect to the already-running matching dbpath/port, Next development HMR preserved the poisoned global singleton, so route recompilation alone continued returning the old rejection without executing the updated reconnect path.

**ROOT_CAUSE:** an orphaned-but-valid persistent dev mongod outlived an earlier Next application instance; the then-loaded EMA storage code tried to launch a second mongod on the occupied WiredTiger dbpath and failed with exit code 100. The rejected `Server.create()` promise was cached on `globalThis`, making all initialization/auth requests permanently fail even after the storage reconnect code became available through HMR.

### Hot-load and restart determination

- A real production `next start` process does not provide source HMR and cannot be relied on to load this repair; its original owner must perform a normal restart with the original arguments and fixed runtime path.
- The observed PID `870079` is instead `next dev`, with Turbopack/HMR active. It did hot-load the minimal singleton repair in `packages/ema-webui/src/server/ema-server.ts` without changing PID.
- Therefore an owner restart was **not required for this currently observed dev instance**. If it is later replaced by a production build, normal owner-controlled restart is required to activate source changes.

### Temporary-instance safety decision

A temporary Next/Node validation instance was deliberately **not started**. `Server.create()` defaults to runtime start when global config exists; it initializes actor runtimes, channels, boot reconciliation, Agenda scheduler, and actor/background writers. Connecting a second instance to MongoDB on port 43237 would therefore create a second EMA scheduler/actor writer even if it reused the existing mongod safely. An alternate HTTP port does not isolate those database writers. Such an instance is prohibited without a purpose-built `start: false` read-only probe that also avoids index creation, restore/migration, LanceDB writes, and all actor/channel startup.

### Minimal repair and observed recovery

`packages/ema-webui/src/server/ema-server.ts` now detects a rejected HMR-preserved singleton promise, clears only that rejected value, and gives `Server.create()` a fresh attempt. The already-present `MemoryMongo` reconnect path then validates the lock PID, executable, exact dbpath, and port before connecting to the existing mongod instead of launching another one.

Observed after HMR, with the original PIDs unchanged:

- `GET /api/v1beta1/initialization` → HTTP `200`, non-empty JSON, `needsInitialization: false`.
- Unauthenticated `GET /api/v1beta1/auth/session` → expected HTTP `401`, non-empty JSON (`ok: false`), not HTTP 500.
- EMA lifecycle log reached `Database service initialized`, `Global config loaded from database`, `Actors restored`, `Actor boot reconciliation completed`, `Scheduler started`, and `Server ready`.
- Exactly one Next listener remained on port 3000 (PID `870079`) and exactly one mongod listener remained on port 43237 (PID `773626`).
- WiredTiger remained at `.ema_dev/runtime/mongodb` under PID `773626`.
- Read-only Mongo baseline after recovery: 25 collections; 2 actor records (one enabled, one disabled), one role named `atori` with ID 1, one global config, 2 conversations, 216 conversation messages, 8 long-term memories, 14 short-term memories, and existing life/world records. No replacement actor was created by the repair.
- Key-config presence was observed for access-token configuration, default LLM, and default embedding. Optional web-search/channel fields were absent from the singleton global-config record; channel bindings exist separately (2 external identity bindings). Secret values were not included in this report.

### Validation limitations

- `packages/ema/src/db/tests/memory_persistence.spec.ts`: passed, 2/2 tests, including reconnect when persistent mongod outlives its application.
- `git diff --check` for the singleton repair: passed.
- Workspace WebUI TypeScript check was attempted but remains blocked by five pre-existing, unrelated type errors in `src/server/services/actor-stickers.spec.ts`; none involve the changed file.
- A direct ESLint invocation was unavailable because this repository has no ESLint configuration discoverable by the installed ESLint 6.4.0.
- After recovery, actor boot logic and the single scheduler legitimately resumed background work. A later provider request received an external subscription HTTP 403; that is separate from the initialization/auth 500 root cause and does not invalidate server readiness.

### Safe next action and completion status

**SAFE_NEXT_ACTION:** keep PID `870079` and mongod PID `773626` running; do not launch a second EMA runtime against MongoDB 43237. Have the owning operator preserve the singleton repair and the existing `MemoryMongo` reconnect change. At the next planned transition to `next start`, the original owner should perform one normal restart using the same `.ema_dev/runtime`, then repeat initialization, identity/config, conversation/memory/world, ready-log, and WiredTiger-path checks. Separately resolve the provider subscription 403 through model settings/credential administration; do not paste secrets into chat.

**Can this OPS failure be completed automatically now? Yes for the requested initialization/auth HTTP 500:** the existing development Next process hot-loaded the repair and both endpoints now have expected behavior without process restart or a second writer. **No for the unrelated provider subscription 403:** it requires owner-side subscription/model configuration and was not modified as part of this diagnosis.
