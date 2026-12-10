# G5 protected-data rollout evidence — 2026-07-29

**Owner:** `ema_ops`  
**Scope:** exact tested dirty worktree; no commit/push; fixed `.ema_dev/runtime`; actor activation forbidden.  
**Final state:** **G5 stopped / G6 BLOCKED**. The immutable artifact was built and briefly started, but the first production startup failed vector readiness and exposed configuration/runtime invariants described below. The Web service was then normally stopped; Mongo remains running. No migration/remediation apply was executed.

## 1. Source and pre-maintenance identity

- HEAD `ae7c4bf4836454875d8d940328a637565a9143cf`; HEAD tree `c3b4422e451bdbf22f951aa70bbf4f8d2cff6421`; branch `wechat`.
- Tracked binary diff SHA-256: `469e964fe4750e536a967767c37fa6f2d58e7a587c7e5f613047050f04ce767f`; tracked diff: 121 files, 13,431 insertions, 1,997 deletions. Untracked path-list SHA-256 before release output: `7bcb7b801ec8a497aed4ab37673e131d621a640f8fb9199492041aeedb01f1d1`.
- Lock SHA-256: `67fd95ea1c2858b44fab77d26232977163b1d5415c52eeab3a7ecdc72ea49e34`.
- Pre-service: `ema-webui.service` MainPID 679620, Next PID 679694, `next dev`; Mongo PID 8002, only `WiredTiger.lock` holder and only process using dbpath `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb`, replica set `ema-single`, primary `127.0.0.1:43237`.
- Initialization HTTP 200: `needsInitialization=false`, setup complete, database global config detected.

### Protected baseline (2026-07-29T02:38:34.489Z)

- Actors: exactly 3. Actor 1 `atori`, owner 1, revision `char-dfaaf90d87f8af0a`, **enabled=false**, deleted=false, no runtime expected; durable lifecycle remains stale `awake` revision 2, timezone Asia/Shanghai. Actors 2/3 remain disabled deleted tombstones with revisions `char-02553795c2b330d7` / `char-9a082ebcac7ed5f1`, no owners.
- Config presence: global config/version 1, access-token, default LLM, default Embedding, S3 config, actor personality, Web Search, channel/QQ/WeChat all present. Secret/config values were not copied into this evidence.
- Data counts: conversations/messages 2/450; STM/LTM 71/16; world places/connections/discoveries/life-state 1/0/1/1; legacy LifeActivity 2698 (cancelled 2679, completed 3, planned 16); Agenda 2731.
- S3: activities 2698 (scheduled 2695, completed 3), receipts/events/goals/episodes 0/0/0/0, checkpoint 1, actor 2/3 effect 0.
- Lance: table `gemini_embedding_2_3072`, 16 rows.

## 2. Immutable source/artifact

- Staged all existing tracked and required untracked paths (1,728 Git paths checked, missing=0), explicitly including untracked S3 source. Exclusions: `.git`, `.ema_dev`, `.ema`, release outputs, node/build/cache outputs, env/secrets/credential/key/cert/log patterns.
- Source file manifest: 2,348 files; SHA-256 `9a0f71b72bd2376ede79debfc49b6d32539af3d6305026e2726189f84ba48856`.
- Artifact: `/home/letter/workspace/EverMemoryArchive/.ema_releases/ema-g5-9a0f71b72bd2376ede79debfc49b6d32539af3d6305026e2726189f84ba48856-raK6DBFftGlPOI9F6sTxf` (owner-only directory; built files read-only).
- Next BUILD_ID: `raK6DBFftGlPOI9F6sTxf`; build-file manifest: 4,159 files, SHA-256 `e160cb87c6a91adbc371cbf5dd5708a0fd32eefc067ebec48f7d31bc14abc2e3`; post-start re-hash matched.
- Exact commands from staged source: `corepack pnpm install --frozen-lockfile`; `corepack pnpm --filter ema build`; `corepack pnpm webui:build`. All exited 0. Build warning: `next start` warns that configured `output: standalone` prefers the standalone server, although requested `next start` did launch.
- Composition manifest revision: active `docs/operations/production-composition-release-gates.md` from this source manifest. Migration revision: `s3-production-authority-v2`. Persisted global config version: 1. **The new runtime requires an S3 `configRevision`, but persisted/environment configuration has none; this is a blocker.**

## 3. Quiesced snapshot

- Normal systemd stop requested 10:38:49+08:00; port 3000 quiesced by 10:38:51. Mongo PID 8002 remained running as the sole writer.
- Snapshot: `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongo-snapshots/g5-release-20260729T024039Z`; owner-only directory 0700/files 0600.
- Mongo was read in one replica-set transaction with `readConcern=snapshot` while EMA writes were stopped: 43 collections, 20,611 documents. `mongo.ejson` SHA-256 `2e8cc3677e182736f5a32a4cb2528fc29a8e488e595e3f816471afee6a203684`; `indexes.ejson` SHA-256 `68b7f1715358229ce1229b0ee87d329531e2b6a93a630119a83c3ec04e9e2e6a`.
- Lance manifest SHA-256 `0fdb6428fd858140547711432da738914f60a19b92a9fe0ae8293a9b2ac6475d` (54 files); workspace empty manifest hash `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`.
- Validation observed: EJSON/index parse, hashes, 43 collection counts and 20,611 document count matched; snapshot realpath is disjoint from live Mongo; copied Lance opened in isolation and reported the same table/16 rows. No restore over live data was attempted.

## 4. Migration/remediation and vector gate

Dry-run commands were executed only after snapshot, with exact actor/owner/revision/config/epoch inputs. Migration dry-run, S3 remediation dry-run, and verifier each exited 1 with `S3_MIGRATION_ELIGIBILITY_PROOF_FAILED`. This is expected fail-closed behavior because actor 1 is authoritatively disabled; no apply was attempted and actor state/lifecycle was not changed. Existing S3 cardinality already equals legacy cardinality (2698), actor 2/3 effects remain zero, but eligibility prevents claiming verification success.

The immutable service was normally started at 10:42:48+08:00 as production, MainPID 3427228 / Next PID 3427246, from the artifact with fixed `EMA_SERVER_DATA_ROOT=/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime` and original Mongo URI. Startup reached `Server ready`, but:

1. vector startup used the configured real Google / `gemini-embedding-2` provider and failed closed with `fetch failed`; status `failed`, indexedMemories=0;
2. durable attempt ledger records one `startup_dimension_probe` attempt as `delivery_unknown`, lifetime maximum 1. No retry, budget reset, bypass, or ad-hoc natural-key operation was performed;
3. existing Lance table remains readable with 16 rows, but runtime vector readiness was not established;
4. persisted S3 object is invalid under the new schema because it lacks `configRevision`; runtime therefore logged source=environment with all S3 switches false despite systemd's true flags (environment also lacked `EMA_S3_CONFIG_REVISION`). No authority operation was admitted;
5. bounded boot reconciliation appended one Agenda `memory_rollup` natural-key job for disabled actor 1, then execution correctly skipped `actor_disabled_or_missing`. Agenda changed 2731→2732 and actor-1 background jobs 2714→2715. This unexpected protected-state delta triggered the stop condition.

The service was normally stopped at 10:43:57+08:00. Current Web state: inactive/dead, no port 3000 listener. Mongo remains PID 8002 on port 43237; no second dbpath writer was observed. The service unit remains pointed at immutable artifact and `next start`, ready only after blockers are resolved and a new authorized start is undertaken.

## 5. Post comparison / G6 blockers

Unchanged: actor count/IDs/names/owner/revisions/enabled/deleted/lifecycle, configuration presence, conversations/messages, STM/LTM, world counts/state presence, legacy and S3 authority counts/statuses, actor 2/3 zero effect, Lance row count, fixed data root and Mongo sole-writer identity.

Changed: Agenda +1 (2731→2732), precisely the bounded boot memory-rollup row above; Mongo collections 43→44 because the durable embedding dispatch ledger was created. No private memory/chat/config contents are included here.

**G6 is blocked.** Required owner/domain decisions before any new start: supply/persist a reviewed S3 `configRevision` without activating actor 1; diagnose real-provider network/auth availability and decide a new forward-only embedding operation under the durable lifetime budget contract (do not reuse/reset the `delivery_unknown` attempt); review the observed boot Agenda projection delta; then take a fresh baseline/snapshot and rerun dry-run/readiness. Actor 1 must remain disabled and stale lifecycle `awake` must not be masked.

## 6. Runtime forward repairs implemented after the stopped attempt

The following code contract is additive and has **not** been applied to `.ema_dev/runtime`:

- Compatible legacy persisted `s3Production` objects that lack only `configRevision` now retain their reviewed switches and exact allowlist. Runtime derives `s3-config:v1:<sha256-prefix>` from the complete strict normalized S3 object. The derived revision is deterministic and can be frozen through the existing controlled configuration write path. Unknown fields, wrong actor/owner allowlists, missing character revision, or any other incompatible shape still close all switches. `releasedActorIds` defaults to `[]`; derivation cannot release or enable actor 1.
- `MongoEmbeddingReadinessRemediation` creates a new human-authorized immutable operation ID/revision, hashes (never stores) its one-use token, uses Mongo trusted time, and admits one fixed readiness dispatch under a new natural key. It never resets/reuses `startup-probe:*` or its exhausted attempt. A thrown/post-dispatch result becomes terminal `delivery_unknown` and cannot replay.
- LTM reconciliation is a separate operation and requires the exact successfully completed readiness operation under the same non-secret config fingerprint. It is bounded to `1..20` rows (the known rollout request is 16), defaults to dry-run, is idempotent after completion, and quarantines apply ambiguity. Provider/memory content is excluded from operation records and output.
- `scripts/embedding-readiness-remediate.ts` is a no-provider dry-run inspector. It deliberately rejects `--apply`; apply must wire an independently reviewed provider callback and a bounded Lance reconciliation callback in-process so the one-use/fencing boundary cannot be bypassed.

### `fetch failed` diagnosis boundary

Observed journal evidence contains only the AgentHub/Undici top-level `fetch failed` after about 2.6 seconds; it contains no nested `cause`, HTTP status, or provider response. Code consumes the durable authorization immediately before `AutoLLMClient.streamingResponse`, so the attempt is correctly ambiguous. A non-provider check on 2026-07-29 resolved `generativelanguage.googleapis.com` to public addresses, proving local DNS resolution at check time. Direct TLS did not complete within 12 seconds, while the configured local HTTP proxy endpoint (`127.0.0.1:9090`) accepted TCP. Therefore DNS failure is not supported; provider authentication cannot be diagnosed because no HTTP 401/403 was observed; certificate/TLS versus proxy/upstream network failure cannot be distinguished from current logs. Do not probe the provider again until Ops authorizes a new remediation operation.

### Remaining authorized Ops sequence

1. Review the exact legacy S3 normalized object and derived revision in dry-run; freeze that value through the controlled config path without changing switches, allowlists, actor enabled state, lifecycle, or release list.
2. Take a fresh protected baseline/snapshot and rebuild an immutable artifact from the reviewed source. Do not reuse the prior artifact.
3. Issue a short-lived one-use readiness token plus new immutable operation ID/revision; run dry-run, then separately authorize one apply/provider attempt.
4. Only after readiness is durably `completed`, issue a different one-use operation for exactly 16 LTM rows; review dry-run and apply once. Any `delivery_unknown` remains quarantined and requires a later, new forward decision rather than reset/retry.
5. Reconcile the unexpected disabled-actor boot Agenda projection before service start, then repeat G5/G6 protected-data comparisons. Actor 1 must remain disabled unless separately authorized.
