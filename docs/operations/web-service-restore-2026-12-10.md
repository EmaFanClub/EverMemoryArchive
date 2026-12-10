# Web basic service safe restore evidence — 2026-12-10

**Owner:** `ema_ops`  
**Scope:** Phase 2 safe restoration of `ema-webui.service` with a fresh immutable production artifact, isolated sandbox rehearsal, protected-data baseline/snapshot, obsolete boot-projection remediation, systemd ordering-cycle fix, and post-start verification against `.ema_dev/runtime`.  
**Final state:** **RESTORED & VERIFIED**. `ema-webui.service` is `active (running)` on `127.0.0.1:3000`; `ema-mongodb.service` (`PID 1966`) remained continuously running and untouched as the sole WiredTiger holder on `.ema_dev/runtime/mongodb`.

## 1. Immutable production artifact (Step 1)

- **Git worktree:** branch `wechat`, HEAD `ae7c4bf4836454875d8d940328a637565a9143cf`, uncommitted diff (`134 files changed, 13760 insertions(+), 2322 deletions(-)`, plus untracked source files).
- **Staged clean source:** `880` files (excluded `.git`, `.ema_dev`, `.ema`, `.ema_sandbox`, `.ema_releases`, `node_modules`, build/cache outputs, env/secret/key/cert/log patterns).
- **Source manifest SHA-256:** `975439a99593c3e4ef296cd01aea9d15b25aea40ab6a364e4f430496a07e14cc` (short hash `975439a99593`).
- **`pnpm-lock.yaml` SHA-256:** `36613fa7aaf6d4e507e6c7072f6ccedf55a1617e1cab1c34f6579b6f6121bfed`.
- **Build commands inside staged dir:** `corepack pnpm install --frozen-lockfile`, `corepack pnpm --filter ema build`, `corepack pnpm build:webui`.
- **Next.js `BUILD_ID`:** `t8nBm7cCeR0VUiMrh8_VJ`.
- **Immutable artifact path:** `/home/letter/workspace/EverMemoryArchive/.ema_releases/ema-web-975439a99593-t8nBm7cCeR0VUiMrh8_VJ` (`0700` artifact root dir; `go-rwx,a-w` immutable permissions on contents).

## 2. Isolated Sandbox rehearsal (Step 2)

- **Run ID / isolated data root:** `web-restore-1796893801915` under `/home/letter/workspace/EverMemoryArchive/.ema_sandbox/runs/web-restore-1796893801915` (cleaned up after verification).
- **Isolated ports / DB:** `next start` on `127.0.0.1:34645` against temporary `MongoMemoryReplSet` (v8.2.1) on port `39705` (`EMA_SERVER_MODE=prod`, `EMA_RUNTIME_REALM=sandbox`, `EMA_SERVER_RESTORE_DEFAULT_SNAPSHOT=false`).
- **Checks:**
  - `GET /api/v1beta1/initialization` → HTTP `200` (`needsInitialization: true`, `reason: "CONFIG_MISSING"`).
  - `GET /login` → HTTP `200` (HTML rendered).
  - Clean `SIGTERM` shutdown (`code: 0`, `signal: null`); `0` orphan processes left behind.

## 3. Pre-service snapshot & scheduler remediation (Step 3)

- **Snapshot path:** `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongo-snapshots/web-restore-20261210T091107Z/` (`0700` directories / `0600` files).
- **Consistency:** single replica-set transaction with `readConcern: "snapshot"` while `ema-webui.service` was stopped (`44` collections, `20,615` documents; EJSON round-trip parse verified).
- **Hashes:**
  - `mongo.ejson` SHA-256: `d8dee815347c5e3548f378b5f4dfca3825a2952954630d529a4a30108d41b9eb`
  - `indexes.ejson` SHA-256: `eac4791265fd2a08a7481136b5b0aee9177f7d37f57cc26f5a6df14d0f14c7f3`
  - `lancedb` manifest SHA-256 (`54` files): `b43ccb14145e2a432b5ab4ee0823d2ba8eb7ff9014e7f30bdae90957e78dc18d`
  - `workspace` manifest SHA-256 (`0` files): `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`
- **Scheduler obsolete boot-projection remediation (`scripts/scheduler-remediate-boot-projections.ts`):**
  - Dry-run `--actor=1`: `5` obsolete `boot_init` rows (`reason: "actor_disabled"`): `boot:memory-rollup:1:2026-07-24`, `boot:wake:1:2026-07-24`, `boot:memory-rollup:1:2026-07-27`, `boot:wake:1:2026-07-27`, `boot:memory-rollup:1:2026-07-28`.
  - Dry-run `--actor=3`: `1` obsolete `boot_init` row (`reason: "actor_deleted"`): `boot:wake:3:2026-07-25`.
  - Applied `--apply` in Mongo transactions for `--actor=1` (`5` rows marked `disabled: true` + `supersession.classification: "obsolete_actor_runtime_projection"`) and `--actor=3` (`1` row marked similarly).
  - Post-apply dry-run for `--actor=1` and `--actor=3`: `count: 0` remaining obsolete projections for both.

## 4. Systemd unit update & service start (Step 4)

- `~/.config/systemd/user/ema-mongodb.service`: removed `After=default.target` (kept `WantedBy=default.target`) to eliminate the `default.target` ordering cycle; `ema-mongodb.service` was **not** restarted (`PID 1966` untouched since `Mon 2026-12-07 08:39:10 CST`).
- `~/.config/systemd/user/ema-webui.service`: updated `WorkingDirectory` and `EMA_WORKSPACE_ROOT` to `/home/letter/workspace/EverMemoryArchive/.ema_releases/ema-web-975439a99593-t8nBm7cCeR0VUiMrh8_VJ`, preserving `.ema_dev/runtime`, `EMA_SERVER_MODE=prod`, remote Mongo `127.0.0.1:43237` (`ema-single`/`ema`), `EMA_S3_MODEL_TOOL_EXECUTION_ENABLED=false`, `EMA_S3_MIGRATION_APPLY_ENABLED=false`, port `3000`.
- `systemd-analyze --user verify` reported zero ordering cycles; `systemctl --user start ema-webui.service` started Main PID `843383` / `next-server` PID `843406` (`Ready in 303ms`).

## 5. Post-start HTTP, journal & protected-data verification (Step 5)

- **Service & listeners:**
  - `ema-webui.service`: `active (running)` (`127.0.0.1:3000` listening on PID `843406`).
  - `ema-mongodb.service`: `active (running)` (`127.0.0.1:43237` listening on PID `1966`, sole holder of `mongod.lock` / `WiredTiger.lock` in `.ema_dev/runtime/mongodb`).
- **HTTP verification:**
  - `GET /api/v1beta1/initialization` → `200`, `needsInitialization: false`, `setupState.status: "complete"`, `detectedConfig: true`.
  - `GET /login` → `200`.
  - Unauthenticated `GET /api/v1beta1/actors` → `401`.
  - Authenticated `GET /api/v1beta1/actors` → `200`, `actors: [{ id: "1", name: "atori", status: "offline" }]`.
  - Authenticated `GET /api/v1beta1/settings/global` → `200`: `access.webui.configured: true`, `identityBindings.qq.configured: true`, `services.llm` (`gpt-5.6-luna`, `apiKey` configured), `services.embedding` (`gemini-embedding-2`, `3072` dims, `apiKey` configured), `services.embeddingIndex.state: "ready"` (`16/16` indexed).
  - Authenticated `GET /api/v1beta1/actors/1/settings` → `200`: `webSearch.enabled: true`, `qq.enabled: true`, `wechat.enabled: false`.
- **Journal ready logs (`ema-webui.service`):**
  - `Database service initialized` (`dbName: "ema"`, `dataRoot: "/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime"`)
  - `Global config loaded from database`
  - `WebUI access token configured {"configured":true}`
  - `Long term memory vector index ready {"state":"ready","activeFingerprint":"gemini_embedding_2_3072","activeProvider":"google","activeModel":"gemini-embedding-2","dimensions":3072,"totalMemories":16,"indexedMemories":16}`
  - `S3 bounded startup reconciliation completed {"reconciled":0,"limit":100}`
  - `Actors restored` / `Actor boot reconciliation completed`
  - `Server ready`
- **Pre-service vs post-start DB baseline comparison:**
  - `actors`: `3` → `3` (`id=1 enabled=false rev=char-dfaaf90d87f8af0a`, `id=2 deleted`, `id=3 deleted`)
  - `actor_lifecycles`: `1` → `1` (`actorId=1 phase="awake" revision=2 timezone="Asia/Shanghai"`, unmasked)
  - `conversations` / `conversation_messages`: `2 / 450` → `2 / 450` (delta `0 / 0`)
  - `short_term_memories` / `long_term_memories`: `71 / 16` → `71 / 16` (delta `0 / 0`)
  - `world_places` / `world_place_connections` / `place_discoveries` / `actor_life_states`: `1 / 0 / 1 / 1` → `1 / 0 / 1 / 1` (delta `0`)
  - `life_activities` / `s3_life_activities_v1`: `2698 / 2698` → `2698 / 2698` (delta `0 / 0`)
  - `agenda`: `2732` → `2732` (delta `0`)
  - `embedding_dispatch_authorizations_v1`: `2` → `3` (`+1` `completed` startup probe; prior `delivery_unknown` preserved)
  - Vector runtime metadata collections initialized (`long_term_memory_vector_reconciliation_v1: 16`, `long_term_memory_vector_scan_v1: 1`, `long_term_memory_vector_writer_lock_v1: 1`)
  - LanceDB (`gemini_embedding_2_3072`): `16` → `16` rows (delta `0`)
