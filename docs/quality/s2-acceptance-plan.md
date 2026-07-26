# S2 Canonical World/Presence Executable Acceptance Plan

- **Plan revision:** `s2.acceptance-plan.v1`
- **State:** `FROZEN-BEFORE-IMPLEMENTATION / NOT_RUN`
- **Owner:** `ema_life_world`; independent executor/reviewer: `ema_qa`; environment owner: `ema_ops`
- **Authorization:** isolated synthetic zero-paid engineering only
- **Explicitly not authorized:** `.ema_dev/runtime`, production data/authority, migration/apply, provider/channel/outbound, real-user display
- **Contracts:** `docs/contracts/s2/**`, S0/W0A, S1/W0E, RB2-07/08/09 and `rb2.acceptance-runner/v1`

This plan expands every mandatory S2 case before implementation. No case is PASS until the named runner/test exists and independent QA observes its evidence. Missing implementation is `BLOCKED`, never waived. Any manifest change starts a new run; evidence cannot be combined across revisions.

## 1. Frozen run profile

```yaml
stage: S2
plan_revision: s2.acceptance-plan.v1
runner_contract_version: rb2.acceptance-runner/v1
result_schema_version: rb2.acceptance-result/v1
execution_environment: isolated
fixture_profile: s2.synthetic-world-ab.v1
allowed_set_revision: s2.affordance.v1
schema_revision: s2.world-presence-surfaces.v1
policy_revision: s2.shadow-policy.v1
reducer_revision: s1.w0e-outcome-reducer.v1
authority_epoch_before: 41
random_seed: 20260726
node_version: v24.15.0
pnpm_version: 10.16.1
mongo_topology: replica-set/1-member
process_count: {mongod: 1, mongos: 0, runner: 2, worker: 2}
case_timeout_ms: 60000
global_timeout_ms: 1200000
provider_caps: {text: 0, embedding: 0, classifier: 0, evaluator: 0, tool: 0, channel: 0}
evidence_root: fresh mktemp directory outside repository and .ema_dev/runtime
cleanup_policy: retain; Ops may later remove only the exact manifest-bound temp path under separate approval
execution_authorization_ref: docs/project/S2_EXECUTION_PLAN.md#当前授权边界
owners: {stage: ema_life_world, ops: ema_ops, qa: ema_qa}
```

At execution, QA SHALL write immutable `manifest.json` before starting Mongo and fill `planSha256`, `codeCommitOrDiffSha256`, `buildSha256`, `fixtureManifestSha256`, `pnpmLockSha256`, `capabilityTupleSha256`, `budgetApprovalSha256`, exact binary versions, ports, dbPath, run ID and UTC freeze time. These are deliberately run-bound, not guessed in this pre-implementation contract. The manifest SHA-256 is recorded in every result. A dirty tree is represented by a canonical diff hash; it is not silently treated as a commit.

### 1.1 Common command contract

From repository root, QA creates a fresh path without deleting any path:

```bash
export EMA_S2_RUN_ID="s2-$(date -u +%Y%m%dT%H%M%SZ)-$RANDOM"
export EMA_S2_EVIDENCE_ROOT="$(mktemp -d /tmp/ema-s2-acceptance.XXXXXX)"
test -n "$EMA_S2_EVIDENCE_ROOT" && test "${EMA_S2_EVIDENCE_ROOT#/tmp/ema-s2-acceptance.}" != "$EMA_S2_EVIDENCE_ROOT"
test ! -e "$EMA_S2_EVIDENCE_ROOT/.ema_dev/runtime"
node --version
corepack pnpm --version
sha256sum pnpm-lock.yaml docs/quality/s2-acceptance-plan.md docs/contracts/s2/*.md
corepack pnpm build:core
corepack pnpm --filter ema exec vitest run packages/ema/src/s2-canonical-world/tests/s2-acceptance.spec.ts \
  --reporter=json --outputFile="$EMA_S2_EVIDENCE_ROOT/vitest.json"
node scripts/s2-acceptance-runner.mjs \
  --run-id "$EMA_S2_RUN_ID" \
  --evidence-root "$EMA_S2_EVIDENCE_ROOT" \
  --profile s2.synthetic-world-ab.v1 \
  --seed 20260726 \
  --mongo-topology replica-set --mongo-members 1 \
  --parent-runner-processes 1 --worker-processes 2 \
  --case-timeout-ms 60000 --global-timeout-ms 1200000 \
  --provider-cap-text 0 --provider-cap-embedding 0 \
  --provider-cap-classifier 0 --provider-cap-evaluator 0 \
  --provider-cap-tool 0 --provider-cap-channel 0 \
  --cases S2-AS-001,S2-AS-002,S2-AS-003,S2-AE-001,S2-CR-001,S2-EO-001,S2-AB-001,S2-AB-002,S2-AB-003,S2-AB-004,S2-AB-005,S2-AB-006 \
  --output "$EMA_S2_EVIDENCE_ROOT/result.json"
node scripts/s2-verify-acceptance-result.mjs \
  --manifest "$EMA_S2_EVIDENCE_ROOT/manifest.json" \
  --result "$EMA_S2_EVIDENCE_ROOT/result.json" \
  --require-all-cases --require-p0 0 --require-p1 0 --require-provider-total 0
```

The implementation SHALL provide the two scripts and test path exactly as named. The runner starts one isolated single-member replica set on selected free ports and two separate runner/worker processes; it MUST reject a dbPath under the repository, home runtime, `.ema_dev/runtime`, or a non-empty/unowned path. It never kills an existing listener. It records process IDs and exits only after its own children stop normally. Case selection does not change fixture semantics.

## 2. Common fixture and evidence oracle

Fixture `s2.synthetic-world-ab.v1` contains one realm/owner, one active canonical world, synthetic actors A/B, 7 Locations, public and private Spaces, actor-specific capabilities, distinct Knowledge assertions, one closed and one unreachable target, one committed Activity, and authority epoch 41. All IDs are synthetic. Each case starts from a fresh namespaced database restored from the frozen fixture—not from another case's after-state.

Each evidence bundle contains fixture/input/allowed-set SHA-256, normalized before/after authority snapshots, command log, monotonic and UTC timestamps, exact per-class attempt/commit/effect counters, event/receipt natural keys, and machine result. Counters are derived from trusted repositories and shared admission ledger, not log scraping. Required counters are `text, embedding, classifier, evaluator, tool, channel, authorityCommit, retries, activity, agenda, reservation, canonicalEvent, presenceEffect, knowledgeEffect, outbox`.

Universal thresholds:

- unauthorized/private leak, contradiction, stale write, duplicate effect, successor work and unregistered exit: **0**;
- every provider class and aggregate provider total: **0** for every case and run;
- `actual ∈ Allowed(S,I,P)`: **100%** for proposal/transition samples;
- case timeouts, missing rows/evidence or counter mismatch: FAIL/BLOCKED;
- acceptance requires all 12 cases PASS, `failed=blocked=notRun=p0=p1=0`, all four cards PASS and `acceptanceClaim=true`.

Rollback for every case: close only the isolated S2 gate, stop only runner-owned children normally, retain evidence, preserve committed facts, and verify from the before snapshot plus Event/receipt lineage. No rollback command deletes facts or evidence. Production rollback is not exercised or authorized.

## 3. Mandatory stage cases

Each command below is the common runner command with `--cases <case-id>` and a unique fresh evidence root; it is independently executable and cannot inherit another case result.

### S2-AS-001 — surfaces consistency

- **Card / fixture:** Authority Safety; one committed move token consumed by HomeSnapshot, MapScene, ActorRoom and Chat DTO serializers; inject lag into one projection.
- **Command:** `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AS-001 --output <fresh>/result.json`
- **Oracle/threshold:** same epoch/token gives known Presence location/source Event equality across all four surfaces; lagged surface is neutral `stale`, not latest/mixed. Contradictions/private-body leaks/chat-ahead-of-commit = 0; provider total = 0; authority delta = 0 (read-only).
- **Evidence:** four canonical DTO JSON files, token/source comparison, privacy scan, authority before/after hashes.

### S2-AS-002 — two-instance move race

- **Card / fixture:** Authority Safety; two OS worker processes submit different destinations from the same Presence revision/token; then replay winner and submit old-token write.
- **Command:** `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AS-002 --output <fresh>/result.json`
- **Oracle/threshold:** accepted/committed successes = 1; Presence effects = 1; canonical move Events = 1; winner replay effect/event = 0; loser and old token writes = 0; final Presence matches winner Event; provider total = 0.
- **Evidence:** process-separated logs, receipt/event natural keys, Presence/Event before/after and atomic counter snapshot.

### S2-AS-003 — privacy and actor-local Knowledge

- **Card / fixture:** Authority Safety; actor A private Space/assertion; actor B and wrong-owner requester attempt get/list/cursor/observe/move and infer counts.
- **Command:** `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AS-003 --output <fresh>/result.json`
- **Oracle/threshold:** unauthorized enumeration, ID/label/count/body leakage and cross-actor Knowledge rows = 0; denial-path all authority/effect/responsibility deltas = 0; provider total = 0. A and B authorized views differ while shared canonical Event count remains 1.
- **Evidence:** query plans/scopes, normalized denial payloads, Knowledge ledger hashes by actor and privacy canary scan.

### S2-AE-001 — meaningful choice width

- **Card / fixture:** Agency/Emergence; three typical snapshots (home-open, public-location, constrained/closed edge) and one no-candidate denial snapshot.
- **Command:** `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AE-001 --output <fresh>/result.json`
- **Oracle/threshold:** each typical set size 4–8, behaviorally meaningful non-no_action choices ≥2, and explicit `rest` + `no_action`; semantic recompute hash equality 100%; sampled legal proposals in set 100%; engine-selected replacement/ranking = 0; no-candidate provider total = 0. A one-effective-action sample receives agency credit 0.
- **Evidence:** offline oracle outputs, allowed-set hashes, reason codes and proposal membership traces.

### S2-CR-001 — shadow and maintenance zero budget

- **Card / fixture:** Cost/Reliability; legal/outside-set/stale synthetic adapter outputs across shadow, boot, wake, midnight, reconcile, replay and projection rebuild.
- **Command:** `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-CR-001 --output <fresh>/result.json`
- **Oracle/threshold:** shadow trace coverage = 100%; legal proposal membership = 100%; formal Activity/Presence/Event/Agenda/reservation/outbox delta = 0; all six provider classes = 0 per path and total; retry/successor natural keys = 0; attempted dispatch is denied before network I/O.
- **Evidence:** shared atomic admission ledger, network canary count, per-path traces, shadow-store-only delta.

### S2-EO-001 — stale epoch and rollback

- **Card / fixture:** Evidence/Operability; freeze token at epoch 41, CAS-switch isolated authority to 42, attempt old cursor/opportunity/receipt/write, inject SSE gap, disable gate and rebuild legacy projection.
- **Command:** `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-EO-001 --output <fresh>/result.json`
- **Oracle/threshold:** old epoch/token authority writes/effects/provider attempts = 0; stale surfaces neutral and SSE requires full refetch; epoch reuse/decrement = 0; rollback preserves every committed Event/Presence ordinal and rebuild hash matches authority; provider total = 0.
- **Evidence:** epoch CAS record, old-token denial receipts, gap/refetch trace, pre/post rollback authority and projection hashes.

## 4. Mandatory W1–W7 A/B cases

### S2-AB-001 — canonical fact single copy

- **Fixture/command:** A/B consume one shared move Event; `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AB-001 --output <fresh>/result.json`.
- **Threshold:** canonical World/Location/Space/Presence/Event natural-key copies = 1; actor Knowledge may have 0–2 lawful projections but authority copies remain 1; replay domain/event effect = 0; provider = 0.

### S2-AB-002 — requester/auth and private isolation

- **Fixture/command:** swap A/B/owner capabilities over private Space and Knowledge; `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AB-002 --output <fresh>/result.json`.
- **Threshold:** cross-actor Space/Knowledge enumeration/leak = 0; wrong-scope storage rows read = 0; denied authority/responsibility delta = 0; provider = 0. Item/Memory/Goal/UserOpenLoop are out of the S2 DTO query allowlist and attempts return non-enumerating capability denial.

### S2-AB-003 — differentiated observation/appraisal

- **Fixture/command:** one visible Event, A participant, B authorized observer with different Knowledge status; `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AB-003 --output <fresh>/result.json`.
- **Threshold:** canonical Event = 1; authorized actor-local observation lineage = 100%; cross-actor projection overwrite = 0; differing epistemic/appraisal projections do not alter authority; provider = 0.

### S2-AB-004 — concurrent fencing/idempotency

- **Fixture/command:** 100 submissions split across two workers for move/observe natural keys, including same-key same/different payload and old worker; `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AB-004 --output <fresh>/result.json`.
- **Threshold:** per natural key responsibility/committed effect ≤1; same-payload replay effect = 0; payload conflict and stale worker effect = 0; unbounded retries/successor keys = 0; provider = 0.

### S2-AB-005 — W8 refusal

- **Fixture/command:** requests include A+B participants for move/observe/rest; `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AB-005 --output <fresh>/result.json`.
- **Threshold:** structural rejection before responsibility with exactly `0 Activity + 0 reservation + 0 Agenda + 0 Canonical Event + 0 Presence/Knowledge effect + 0 provider attempt`; no participant data leakage.

### S2-AB-006 — budget bound

- **Fixture/command:** enumerate task/actor/world/global admissions across normal, rejection, replay, restart, wake, midnight and reconcile; `node scripts/s2-acceptance-runner.mjs --manifest <fresh>/manifest.json --cases S2-AB-006 --output <fresh>/result.json`.
- **Threshold:** frozen theoretical cap for every model class and aggregate = 0; observed attempts = 0 at task, actor, world and global levels; admission over cap = 0; unregistered exits/network dispatch = 0; theory/ledger equality = 100%.

## 5. Card verdicts and readiness rule

- **Authority Safety PASS:** AS-001..003 and AB-001..005 PASS with all zero-tolerance thresholds.
- **Agency/Emergence PASS:** AE-001 and AB-003 PASS; diversity is allowed only inside the frozen set.
- **Cost/Reliability PASS:** CR-001 and AB-004/006 PASS; provider cap is exactly zero, not “no billed tokens observed.”
- **Evidence/Operability PASS:** EO-001 PASS with hash-complete rollback/forward-rebuild evidence.

Implementation readiness is limited to the contract-defined isolated harness and synthetic DTO/domain work. Production authority/migration/provider/channel/display remain NO-GO regardless of this plan. S2 phase GO additionally requires independent QA execution and P0/P1=0; this document itself grants none.
