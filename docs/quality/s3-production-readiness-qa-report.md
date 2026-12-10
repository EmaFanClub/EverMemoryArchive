# S3 production readiness QA review #1

- Date: 2026-07-26
- Reviewer: `ema_qa` (independent QA)
- Scope: current dirty tree, Mongo authority/migration, runtime/controller/API, WebUI final diff, rollout/rollback chain
- Decision: **NO-GO** for production dry-run/apply, authority enablement, restart, or rollout
- Safety: this review did **not** write `.ema_dev/runtime`, contact a provider/channel, start EMA Server, or stop/restart any existing process. All Mongo execution used `mongodb-memory-server` replica sets owned by the test process.

## P0/P1 findings (release blockers)

### P0 — migration has no actor-1 positive allowlist and can migrate actor 2/3

**Evidence:** `scripts/s3-mongo-migrate.ts:25-31` constructs the repository without `allowedActorId`; `packages/ema/src/s3-life-goal/mongo-migration.ts:119-128` queries every source row after the checkpoint; `packages/ema/src/s3-life-goal/mongo-migration.ts:163-197` writes every valid actor row directly and never calls the repository scope guard. The 2695 test fixture itself deliberately contains actors 7 and 8 and expects all 2695 to migrate (`packages/ema/src/s3-life-goal/tests/s3-mongo-production.spec.ts:240-283`).

**Trigger:** any actor 2/3 (or any non-1 actor) legacy row appears before production dry-run/apply, including concurrent legacy writes after a baseline was captured.

**Impact:** violates the required storage-boundary predicate `actorId=1 AND enabled=true AND deletedAt absent AND owner exists AND active revision matches`; actor 2/3 zero-effect is not enforced by implementation. The rollout runbook explicitly says inability to enforce this positive allowlist is a blocker.

**Required fix:** make migration accept a mandatory immutable eligibility tuple (actor 1, owner 1, exact revision), validate current actor/owner/revision/tombstone state in the same production Mongo authority, include `actorId: 1` in the source query, reject (not silently skip) any out-of-scope source row, persist the predicate/hash in the checkpoint, and add actor-2/3 source fixtures proving apply/replay leave every S3 collection unchanged for them. CLI apply must fail closed unless the exact tuple is supplied and verified.

### P1 — claimed executions have no crash recovery, expiry, bounded attempts, or needs-attention terminal state

**Evidence:** `claimExecution()` changes `attemptToken` from `UNCLAIMED` once (`packages/ema/src/s3-life-goal/mongo-repository.ts:577-600`). There is no lease deadline, heartbeat, retry count, recovery query, reclaim transition, or terminal state. A process crash after claim and before settlement leaves a receipt that no future worker can claim. No boot/reconcile path handles it.

**Trigger:** crash/restart, deployment, host sleep, timeout, or worker exception after claim but before `commitOutcome()`.

**Impact:** durable activities become permanently stuck; an operator cannot establish a bounded completion/retry upper bound. If the provider completed before the crash, blindly adding a retry later could duplicate external effects without an explicit unknown-delivery terminal policy.

**Required fix:** implement durable lease/heartbeat plus generation fencing and bounded attempt count; expired attempts must follow an explicit safe policy (`delivery_unknown`/`needs_attention` where outcome is ambiguous), never automatic resend. Add real replica-set tests for crash after claim, restart/reconstruction, lease expiry, stale settlement fencing, max-attempt terminalization, and two-instance recovery competition. State a computable bound.

### P1 — admission revision does not advance, allowing multiple commands at the same expected revision and stale settlement

**Evidence:** existing aggregate admission constructs `next` without incrementing `revision` (`packages/ema/src/s3-life-goal/mongo-repository.ts:518-540`) and receipts retain the caller's unchanged `expectedRevision` (`:548-555`). Independent reproduction on a real in-memory replica set admitted two different natural commands against aggregate `same` with expected revision 0; both receipts reported revision 0, then the first stale receipt still committed successfully: `{"firstRevision":0,"secondRevision":0,"settledKind":"x","settledRevision":1}`.

**Trigger:** two sequential or concurrent distinct commands target one aggregate using the same expected revision, followed by settlement in either order.

**Impact:** compare-and-set does not serialize admitted intent; later admission is not fenced and stale work can settle. This defeats revision/attempt fencing and can lose or reorder scheduling intent.

**Required fix:** admission must atomically advance an aggregate admission revision (or reserve a distinct generation) and bind the receipt to that new version; competing commands with the same expected revision must yield exactly one admission. Settlement must require that bound version/generation. Add 100+ two-instance competition and opposite-order settlement tests.

### P1 — mutation API lacks an explicit CSRF boundary

**Evidence:** `POST packages/ema-webui/src/app/api/v1beta1/actors/[actorId]/s3-journey/route.ts:16-23` accepts a cookie-authenticated mutation without checking `Origin`, `Host`, `Sec-Fetch-Site`, or a CSRF token. Middleware authenticates the cookie but performs no CSRF check (`packages/ema-webui/src/middleware.ts:50-77`). The auth cookie is `SameSite=Lax` (`packages/ema-webui/src/server/services/access-token.ts:36-47`), which is not an explicit same-origin guarantee and does not prevent same-site cross-origin requests.

**Trigger:** an authenticated browser visits attacker-controlled same-site content or a deployment/proxy weakens browser cookie-site assumptions.

**Impact:** attacker-originated goal/activity/proposal mutations can execute with the owner's session.

**Required fix:** reject unsafe methods unless a normalized `Origin` exactly matches the trusted external origin (with correctly constrained proxy headers), and require a session-bound CSRF token or equivalent robust same-origin mechanism. Add route-level negative tests for absent/foreign origin and positive tests for trusted origin. Do not rely only on `SameSite=Lax`.

### P1 — OpenSpec authority is stale and excludes the runtime/API being released

**Evidence:** `openspec/changes/s3-production-mongo-authority/proposal.md:8` says “Backend persistence and operations only. No WebUI ... or runtime data access”, and `tasks.md:8` says export without server wiring. The dirty tree now wires server/runtime/controller/API/WebUI. The OpenSpec has no normative owner/revision/CSRF/rate-limit/DTO/privacy/boot/lifecycle requirements for those paths.

**Trigger:** approval based on `openspec:validate` despite the implementation exceeding the reviewed contract.

**Impact:** validation passes syntactically while major production surfaces have no accepted requirements or traceable acceptance scenarios; release and rollback behavior cannot be audited against the authority spec.

**Required fix:** update proposal/design/spec/tasks to cover the actual runtime, Server lifecycle, exact actor/owner/revision allowlist, switches, API DTO/error/privacy/CSRF/rate limiting, audit failure policy, provider/outbound zero, boot/reconcile bound, migration and rollback; rerun validation and map each scenario to a test/evidence command.

## Other verified risk observations

- Defaults are fail closed in `runtime.ts:32-47`; incomplete env configuration closes all switches. Repository construction also defaults authority/model/migration off.
- Runtime/API code contains no model, tool, channel, or outbound invocation. Therefore S3-specific provider/outbound attempts have a static upper bound of **0 per boot, restart, midnight, backlog size, role count, and API request** in this diff. There is no S3 scheduler/reconcile loop. This does not cure the claim-crash terminality blocker.
- Repository API scope operations enforce `allowedActorId`, and controller checks actor 1, enabled/not-deleted, owner 1, and exact active revision. Those checks do not protect the migration path described above.
- Rate limiting is Mongo-atomic per owner/actor/minute and capped by config, but route-level real Mongo/API tests are absent. Audit insertion is on the authorization critical path; an audit write failure denies the operation (fail closed for mutations, availability cost).
- Schema initialization is awaited during `loadGlobalConfig()` and existing `Server.create()` rollback calls `stop()`, so observed startup failures flow through owned-resource cleanup. No S3 worker/resource was added. A real Server failure-injection/retry test specific to S3 index failure is still absent.
- Migration is default dry-run, bounded to 1000, transactional with its checkpoint, additive, and replay-idempotent for a stable source set. `hashUnrelatedRecords()` hashes documents but not index definitions (`mongo-migration.ts:86-100`); `s3-mongo-verify.ts` also does not assert actor 2/3 zero effect or unrelated index hashes, so the repository verifier alone is weaker than the rollout claims.
- Rollback documentation correctly forbids destructive restore over production, but an in-flight authority kill requires restart because repository flags are immutable. Before release, document and test how admitted/claimed work is fenced and classified across switch-off/restart; current claim model cannot do so safely.

## Executed verification

| Command / observation | Result |
|---|---|
| `corepack pnpm --filter ema test --run src/s3-life-goal/tests/s3-mongo-production.spec.ts src/controller/tests/s3_life_goal_controller.spec.ts` | exit 0; 2 files, 13 tests passed; replica set, two clients, 100 races, 2695 migration, transaction crash/replay |
| `corepack pnpm test:core --run` | exit 0; 125 files, 1100 tests passed |
| `corepack pnpm --filter ema build` | exit 0 |
| `corepack pnpm webui:build` (final rerun after concurrent WebUI edits settled) | exit 0; S3 route/page included |
| `corepack pnpm webui:lint` (final tree) | exit 0 |
| `corepack pnpm --filter ema-webui exec vitest run src/features/s3-journey/model.spec.ts src/features/s3-journey/rendering.spec.tsx src/app/s3-journey/page.spec.ts` | exit 0; 3 files, 8 tests passed |
| `corepack pnpm openspec:validate` | exit 0; 12 changes, 0 errors (scope-staleness finding remains) |
| `corepack pnpm docs:governance` | exit 0; 77 registered documents |
| `corepack pnpm docs:build` | exit 0; VitePress built, 33 existing TypeDoc reference warnings |
| isolated stale-revision reproduction in reviewer scratch replica set | exit 0; both revision-0 admissions accepted and stale first settlement committed |

An earlier Web build/lint run observed the WebUI while it was still being edited and failed on a transient parser error in `model.ts`; the final reruns above passed. No production service behavior was claimed or modified.

## Exit criteria for QA review #2

1. Close all five blockers above with code/spec/tests.
2. Re-run a fresh isolated replica-set drill with actor 1 plus explicit actor 2/3 source rows; prove actor 1 cardinality, actor 2/3 zero effect, dry-run/apply/replay, crash recovery, and unrelated document **and index** hashes.
3. Run two-instance 100+ admission/claim/settlement races and crash/restart at every transaction/external-attempt boundary, demonstrating stale fencing and a finite terminal bound.
4. Exercise the built API through authenticated and CSRF-negative requests with real Mongo, while observing provider/channel/outbound attempt count exactly zero.
5. Re-run full core/Web build, tests, lint, OpenSpec, docs, and release rollback checklist on one stable diff.

**Current verdict: NO-GO.**

---

# S3 production readiness QA review #2

- Date: 2026-07-26
- Reviewer: `ema_qa` (independent re-review)
- Basis: final dirty tree after reported Review #1 remediation and WebUI canary
- Decision: **NO-GO** — Review #1 fixes substantially improve the implementation, but two release-chain/scope P1 blockers remain
- P0/P1 count: **P0 = 0, P1 = 2**
- Safety: no production endpoint was called, no EMA Server was started, no existing process was stopped/restarted, and `.ema_dev/runtime` was not written. Replica sets were disposable `mongodb-memory-server` instances owned by test/reproduction processes.

## Review #1 remediation disposition

| Review #1 blocker | Review #2 disposition |
|---|---|
| migration lacked actor-1 eligibility | **Implementation fixed:** source query is actor 1, transaction proves enabled/nondeleted/owner/revision, checkpoint binds proof, actor 2/3 tests show zero target effect |
| no durable execution recovery | **Core mechanics fixed:** durable lease/heartbeat/generation, bounded pre-dispatch retries, expired ambiguity → `needs_attention/delivery_unknown`; one residual actor-scope P1 below |
| admission revision did not advance | **Fixed:** transactional `expectedRevision + 1`; two-instance 100-way distinct competition has exactly one winner |
| mutation API lacked CSRF | **Fixed:** session/origin-bound HMAC and strict Origin/Host/Fetch Metadata checks; 12 route tests include negative cases |
| OpenSpec excluded runtime/API | **Fixed:** normative Server/API/CSRF/migration/execution bounds now included |

## Remaining P1 blockers

### P1 — receipt-only execution/reconciliation methods bypass the actor-1 repository allowlist

**Evidence:** repository construction stores `allowedActorId` and scoped methods call `assertAllowedScope()` (`packages/ema/src/s3-life-goal/mongo-repository.ts:171-176,248,265,277`), but `claimExecution()`, `heartbeatExecution()`, `reconcileExpiredExecutions()`, and `failExecutionBeforeDispatch()` never add actor 1 to their Mongo filters (`:594-749`). `commitOutcome()` obtains the receipt but also never invokes `assertAllowedScope(r)` (`:789-815`). Reconciliation scans all executing receipts globally (`:657-696`).

**Independent real replica-set reproduction:** with a repository configured `allowedActorId: 1`, an isolated pre-existing actor-2 receipt was successfully claimed and then mutated by reconciliation:

```json
{"claimActor2Succeeded":true,"generation":1,"reconciled":1,"state":"needs_attention","terminalReason":"delivery_unknown"}
```

This is not reachable through the current actor-1 API admission path, but it is reachable for legacy/corrupt/manual/imported records and violates the OpenSpec requirement that **every repository command** be actor-1 limited and the rollout requirement that actor 2/3 have zero S3 effect.

**Trigger:** any actor-2/3 receipt exists before rollout or is introduced through remediation/import/corruption; an execution worker invokes claim by receipt ID or an operator invokes bounded reconciliation.

**Impact:** actor 2/3 execution state is mutated and an adapter could receive an execution lease for a forbidden actor. `claimExecution()` is the gate immediately preceding model/tool work, so storage contamination can cross the allowlist boundary.

**Required fix:** include `actorId: allowedActorId` in claim/heartbeat/fail/reconcile/commit Mongo predicates and fail closed when no allowlist is configured for production execution; additionally invoke/assert scope after receipt lookup inside the settlement transaction. Add actor-2/3 receipt fixtures proving claim, heartbeat, fail, commit and reconcile all have zero effect, including two-instance reconciliation.

### P1 — checked-in migration runbook and verifier no longer implement the repaired migration contract

**Evidence:** the CLI now requires `--revision` (`scripts/s3-mongo-migrate.ts:22-24`), but every documented drill command omits it (`docs/operations/s3-production-mongo-authority.md:24-37`), so the prescribed production preflight exits before dry-run. More importantly, `scripts/s3-mongo-verify.ts:27-49` compares **total** source count to expected target count and has no actor-1 eligibility/revision input or actor-2/3 zero-effect assertion. With the newly required coexistence fixture (2695 actor-1 rows plus actor-2/3 rows), total source is greater than 2695 while valid target is 2695, so the official verifier necessarily returns failure. It also does not verify unrelated index hashes, despite the rollout gate requiring them.

**Trigger:** operator follows the checked-in authority runbook, or correctly adds actor-2/3 source fixtures to the isolated 2695 drill.

**Impact:** the approved command cannot execute as documented; after manually repairing the command, the repository-provided verifier rejects a correct actor-1-only migration or tempts operators to omit actor-2/3 coexistence. The release chain therefore cannot machine-prove its mandatory actor-2/3 zero-effect and unrelated-index invariants.

**Required fix:** update every runbook command with the exact approved `--revision`; change verifier output to report actor-1 eligible source count separately from total/rejected actor-2/3 counts, assert target rows are actor 1 and migration keys/cardinality equal eligible actor-1 source, assert zero actor-2/3 rows across every S3 collection, bind/assert checkpoint eligibility hash/revision, and include unrelated normalized index hashes (or call a checked-in index verifier). Add a CLI integration test using 2695 actor-1 plus actor-2/3 rows and replay.

## Verified behavior and bounds

- Two Mongo clients over a real disposable WiredTiger replica set: identical 100-way admission produced one natural effect; distinct 100-way same-revision competition produced exactly one winner and 99 conflicts.
- The former stale-revision path is closed: admission reserves revision 1 and a subsequent revision-0 command fails.
- Crash/reconstruction, lease heartbeat across repository instances, expiry, two-reconciler race, stale settlement fencing, bounded pre-dispatch retry, and `needs_attention` terminalization passed.
- Migration transaction crash rolled back target/checkpoint; 2695 actor-1 rows migrated in bounded batches and replayed with zero extra target effect. Actor-2/3-only migration fixture produced zero S3 collections. Eligibility revision drift failed closed.
- CSRF route tests rejected absent Origin/Host/token, foreign origin, cross-site Fetch Metadata, untrusted forwarded host, forged/expired/other-session tokens before controller mutation; exact same-origin token proceeded.
- Injected S3 schema/index failure during `Server.create()` preserved the original failure and closed Mongo/Lance once.
- Static call-path inspection found no S3 provider, channel, fetch or outbound call and no S3 startup/reconcile invocation. Thus S3-specific provider/channel/outbound attempts are exactly **0** at boot/restart/API/reconcile for this tree. Explicit reconciliation is capped at 100 rows/call; pre-dispatch attempts are finite (default 3, maximum 10); ambiguous expired dispatch receives zero retries.

## Commands and observed results

| Command / observation | Result |
|---|---|
| focused core S3/controller/Server specs | exit 0; 3 files, 38 tests |
| focused Web API/CSRF and WebUI specs | exit 0; 4 files, 20 tests |
| `corepack pnpm test:core --run` | exit 0; 125 files, 1104 tests |
| `corepack pnpm --filter ema build` | exit 0 |
| `corepack pnpm webui:build` | exit 0; production build includes `/s3-journey` and S3 API route |
| `corepack pnpm webui:lint` | exit 0 |
| `corepack pnpm openspec:validate` | exit 0; 12 changes, 0 validation errors |
| `corepack pnpm docs:governance` | exit 0; 78 registered documents |
| `corepack pnpm docs:build` | exit 0; 33 TypeDoc reference warnings, no errors |
| `git diff --check` | exit 0 |
| isolated actor-2 receipt reproduction | exit 0; forbidden receipt was claimed and reconciled, confirming P1 |

## Review #2 verdict

**NO-GO. P0 = 0, P1 = 2.** Production dry-run/apply, authority enablement, restart, and rollout remain blocked until both findings are fixed and independently rerun. Review #1 evidence is retained above unchanged.

---

# S3 production readiness QA review #3

- Date: 2026-07-26
- Reviewer: `ema_qa` (independent re-review)
- Scope: Review #2 P1 remediations plus prior focused/full release gates
- Decision: **NO-GO**
- P0/P1 count: **P0 = 0, P1 = 1**
- Safety: no production endpoint was called, no EMA Server was started, no existing process was stopped/restarted, and `.ema_dev/runtime` was not written. All Mongo behavior tests used disposable reviewer/test-owned replica sets.

## Review #2 remediation disposition

### Receipt execution actor/scope/epoch fencing — fixed

All execution paths now require a production execution allowlist exactly equal to actor 1 (`packages/ema/src/s3-life-goal/mongo-repository.ts:178-181`) and include actor 1 in receipt/event predicates. Claim, heartbeat and reconciliation transactionally validate the current authority epoch (`:598-777`); fail-before-dispatch and commit also validate actor and epoch (`:780-905`).

The exact Review #2 malicious actor-2 reproduction now exits with `ATTEMPT_FENCED` at claim instead of returning a lease. The expanded real replica-set test preloads an actor-2 executing receipt and proves claim, heartbeat, fail, commit and two-instance reconciliation all reject/return zero while the receipt and event count remain unchanged (`packages/ema/src/s3-life-goal/tests/s3-mongo-production.spec.ts:288-367`).

### Migration hashing and verifier semantics — implementation improved, release chain still blocked

`hashUnrelatedRecords()` now includes normalized index definitions as well as documents (`packages/ema/src/s3-life-goal/mongo-migration.ts:94-112`). The verifier now accepts revision/eligible count/hash, separates actor-1 from out-of-scope source, checks checkpoint eligibility, and reports per-collection actor-2/3 effects. The runbook includes `--revision`, `--expected-eligible`, coexistence semantics, and unrelated state hash.

However, the checked-in commands cannot run in the workspace, so this remediation is not production-ready.

## Remaining P1 blocker

### P1 — repository-provided migration CLI/verifier are unexecutable from the documented workspace command

**Evidence:** both scripts import the bare package `mongodb` from root-level `scripts/` (`scripts/s3-mongo-migrate.ts:2`, `scripts/s3-mongo-verify.ts:3`), but `mongodb` is only a dependency/symlink under `packages/ema/node_modules`; there is no root `node_modules/mongodb`. The exact documented invocation fails before connecting to Mongo:

```text
corepack pnpm exec tsx scripts/s3-mongo-migrate.ts ...
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'mongodb' imported from .../scripts/s3-mongo-migrate.ts
exit 1

corepack pnpm exec tsx scripts/s3-mongo-verify.ts ...
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'mongodb' imported from .../scripts/s3-mongo-verify.ts
exit 1
```

This was reproduced both against a reviewer-owned live replica set containing 2695 actor-1 plus actor-2/3 coexistence rows and with a connection-failure URI; module resolution fails before any Mongo operation. Consequently the required real CLI dry-run/apply/replay/verifier drill cannot be executed, and no checked-in CLI integration test catches the failure.

There is also a verifier coverage defect within the same release-chain blocker: `scripts/s3-mongo-verify.ts:73-76` checks `{actorId: {$in:[2,3]}}` for every collection, but committed-event documents store scope at `event.actorId` (`mongo-repository.ts:912-923`). A malicious/legacy actor-2 event would therefore be reported as zero effect. “All collection zero effect” is not actually machine-proved.

**Impact:** operators following the authority runbook cannot perform dry-run, apply, or final verification. The mandatory 2695/coexistence/unrelated document+index release gate is unavailable, while the verifier can miss actor-2/3 effects in the events collection.

**Required fix:** make both CLIs resolve dependencies in the supported workspace layout (for example, move them into the `ema` package with package scripts, add the dependency at their actual package boundary, or use a supported workspace entrypoint), then execute the exact runbook commands in CI. Add a checked-in CLI integration test that starts a replica set, seeds eligibility plus 2695 actor-1 and actor-2/3 rows, executes default dry-run, 900/900/895 apply plus replay, and invokes the verifier. Define collection-specific actor scope predicates (`event.actorId` for events, direct `actorId` where applicable) and inject malicious actor-2 rows into every scoped shape to prove detection. Require unrelated document and normalized index hash equality.

## Revalidated behavior

- Real replica-set focused S3 tests: identical and distinct two-instance 100-way races, aggregate CAS/stale receipt, durable crash/restart lease, long heartbeat, expiry, bounded retry, two-instance reconcile, malicious actor-2 receipt zero effect, eligibility migration, crash rollback and 2695 replay all passed.
- CSRF/API/WebUI focused tests passed, including negative origin/host/session/token cases.
- `Server.create()` S3 schema failure rollback test passed.
- Static S3 call path still has no provider/channel/outbound operation or startup reconciliation; S3-specific provider/outbound bound remains exactly 0.

## Commands and observed results

| Command / observation | Result |
|---|---|
| focused core S3/controller/Server specs | exit 0; 3 files, 39 tests |
| focused Web API/CSRF/UI specs | exit 0; 4 files, 20 tests |
| exact Review #2 malicious actor-2 reproduction | expected nonzero due to `ATTEMPT_FENCED`; prior unauthorized lease/effect no longer reproduced |
| `corepack pnpm test:core --run` | exit 0; 125 files, 1105 tests |
| `corepack pnpm --filter ema build` | exit 0 |
| `corepack pnpm webui:build` | exit 0; production route/page generated |
| `corepack pnpm webui:lint` | exit 0 |
| `corepack pnpm openspec:validate` | exit 0; 12 changes, 0 errors |
| `corepack pnpm docs:governance` | exit 0; 78 registered documents |
| `corepack pnpm docs:build` | exit 0; 33 TypeDoc reference warnings, no errors |
| `git diff --check` | exit 0 |
| documented migration CLI against reviewer replica set | exit 1; `ERR_MODULE_NOT_FOUND: mongodb` |
| documented verifier invocation | exit 1; same module-resolution failure |

## Review #3 verdict

**NO-GO. P0 = 0, P1 = 1.** Core authority/runtime/API fixes pass, but production rollout remains blocked until the actual operator CLI and verifier execute end-to-end and correctly inspect collection-specific actor scope. Reviews #1 and #2 remain retained above.

---

# S3 production readiness QA review #4

- Date: 2026-07-26
- Reviewer: `ema_qa` (independent final re-review)
- Scope: Review #3 final P1, real root CLI success/tamper failure, nested event actor path, and stable release gates
- Decision: **production rollout GO**
- P0/P1 count: **P0 = 0, P1 = 0**
- Safety: no production endpoint/database was accessed, no EMA Server was started, no existing process was stopped/restarted, and `.ema_dev/runtime` was not written. Mongo drills used disposable reviewer/test-owned replica sets only.

## Review #3 blocker disposition — closed

### Root CLI execution is operational

Both root scripts now resolve MongoDB through the owning `ema` package using `createRequire(new URL("../packages/ema/package.json", import.meta.url))`; they no longer depend on a root hoisted `mongodb` package. The exact root command proceeds to Mongo (a deliberate dead URI now fails with `ECONNREFUSED`, not module resolution).

A real isolated replica-set CLI drill executed from repository root with 2695 eligible actor-1 rows plus actor 2 and 3 coexistence rows:

```json
{
  "dry": { "sourceMatched": 900, "rejected": 2 },
  "batches": [900, 900, 895, 0],
  "verify": {
    "passed": true,
    "total": 2697,
    "eligible": 2695,
    "out": 2,
    "effect": 0,
    "hash": true
  },
  "actor23Total": 0
}
```

This observes default dry-run, bounded apply, replay/no-work, eligibility/coexistence, actor-2/3 zero effect across S3 collections, and unchanged unrelated document+normalized-index hash.

### Nested events actor path is verified and tamper fails

`scripts/s3-mongo-verify.ts:77-100` now defines collection-specific scope paths, including `events: "event.actorId"` and `migrations: "eligibility.actorId"`. The checked-in real replica-set integration test runs migrate/verify through root CLI, inserts `{event: {actorId: 2}}`, and observes verifier exit **2**, `actor23Effects.events=1`, `actor23EffectTotal=1`, `passed=false` (`packages/ema/src/s3-life-goal/tests/s3-mongo-production.spec.ts:511-580`). The untampered invocation succeeds.

## Final release evidence

| Command / observation | Result |
|---|---|
| focused core S3/controller/Server specs | exit 0; 3 files, 40 tests; includes root CLI success/tamper failure |
| independent 2695+2 root CLI replica-set drill | exit 0; dry 900, apply 900/900/895, replay 0, verifier passed, actor 2/3 effect 0, unrelated doc/index hash equal |
| focused Web API/CSRF/UI specs | exit 0; 4 files, 20 tests |
| `corepack pnpm test:core --run` | exit 0; 125 files, 1106 tests |
| `corepack pnpm --filter ema build` | exit 0 |
| `corepack pnpm webui:build` | exit 0; production S3 route/page generated |
| `corepack pnpm webui:lint` | exit 0 |
| `corepack pnpm openspec:validate` | exit 0; 12 changes, 0 errors |
| `corepack pnpm docs:governance` | exit 0; 78 registered documents |
| `corepack pnpm docs:build` | exit 0; 33 TypeDoc reference warnings, no errors |
| `git diff --check` | exit 0 |

All prior mandatory properties remain covered: two-instance 100-way identical/distinct competition, aggregate CAS and stale fencing, crash/reconstruction, lease expiry/long heartbeat/bounded retry/reconcile, malicious actor-2 receipt zero effect, 2695 transaction crash/replay, strict CSRF negative cases, Server.create rollback, switch defaults off, and S3 provider/channel/outbound upper bound exactly zero.

## Review #4 verdict and authorization boundary

**production rollout GO — P0 = 0, P1 = 0.** QA authorizes proceeding through the documented owner-controlled production rollout sequence: refresh baseline/snapshot, production dry-run and verifier, approval, phased switch release, canary observation, and rollback/stop conditions. This GO is not authorization to bypass the runbook, mutate production from QA, skip fresh production evidence, or restart outside normal process ownership controls. Reviews #1–#3 remain retained above.
