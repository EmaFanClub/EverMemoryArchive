# S2 isolated engineering final independent QA report

- **Date:** 2026-07-26
- **Reviewer:** `ema_qa`
- **Scope:** S2 isolated, zero-paid, synthetic engineering only
- **Final review:** **QA review #4**
- **Decision:** **GO — isolated engineering scope only**
- **Final severity:** **P0=0, P1=0, P2=0**
- **Production boundary:** production authority, migration/apply, paid execution, provider/channel/outbound, deployment and real-user display remain **NO-GO** independently of this isolated decision.

## 1. Executive decision

QA review #4 grants **GO** for physically isolated, zero-paid, synthetic S2 engineering with final counts **P0=0, P1=0, P2=0**. The exact-expiry equality issue from review #3 is closed: both repositories reject when trusted time equals `expiresAt`, and focused tests observe `OPPORTUNITY_EXPIRED` with zero authority effects. Earlier private-Space admission, evidence authentication, semantic-oracle, lifecycle-path, stale-surface and process-topology findings were closed through remediation and independent re-verification documented in reviews #2–#4 below.

This decision does not authorize or imply production readiness. Production authority/migration/apply, paid or provider execution, real-user display, channels/outbound and deployment remain **NO-GO** and require separate approval. Sections 2–7 preserve the original review #1 NO-GO findings as closed historical evidence; the later review sections record their remediation and superseding verdicts.

## 2. Findings (ordered by severity)

### P0-1 — move admission bypasses private-Space authorization

- **Evidence:** `packages/ema/src/s2-canonical-world/repository.ts:29` and `packages/ema/src/s2-canonical-world/mongo-repository.ts:19` validate existence, world, open status and graph connection, but never validate target `privacyClass`, `admission`, actor/capability, capacity, or a trusted mutation grant. `MoveCommand` itself has no principal/capability binding (`packages/ema/src/s2-canonical-world/types.ts:11`).
- **Trigger:** seed A/B fixture; B's authorized read does not enumerate `studio-a`; submit B move from `home-common` to `studio-a` directly.
- **Observed:** `{"bVisibleStudio":false,"moveDisposition":"committed","toPrivateSpace":"studio-a",...}` (independent `tsx` reproduction, exit 0).
- **Impact:** a requester that knows or guesses a private opaque ID can mutate canonical Presence into another actor's private Space. This violates W0A privacy-before-query, W1 non-enumeration, and the authority/privacy zero-tolerance boundary.
- **Required fix:** compile movement only from a current trusted `DecisionOpportunity`/operation-scoped mutation grant; bind principal/actor/realm/world/epoch/privacy revision/token and target capability; transactionally recheck admission/privacy/capacity before Presence CAS. Unknown/private/wrong-scope targets must return one non-enumerating denial before any receipt/Event/responsibility. Add both in-memory and two-instance Mongo adversarial tests for B→A private Space and guessed IDs.

### P1-1 — acceptance runner self-fulfills mandatory oracles and counters

- **Evidence:** every non-race case starts from invented `before`/`after` counts rather than a fresh Mongo namespace (`scripts/s2-acceptance-runner.mjs:724-738`). `S2-AB-001` is unconditional `pass = true` with literal copy counts (`:951-963`). W8 denial is a local `participants.length` expression, not a call to an enforcement path (`:982-998`). AB-006 compares a constant zero object and labels paths as covered without executing them (`:999-1021`). EO-001 reports rollback preservation and rebuild hash match as literal `true` without rollback/rebuild (`:917-950`). AS-003/AB-002 use the in-memory repository and test wrong-owner denial, not the required private-Space enumeration query plan/storage reads (`:787-830`).
- **Counters:** runner counters are initialized by `zero()` (`:736`) and race counters are assigned literals (`:514-519`); they are not derived from a shared admission ledger or Mongo repositories as required. Thus provider/authority counters are not truthful observations.
- **Impact:** all 12 cases and all four cards can PASS while mandatory behavior is absent or vulnerable, as P0-1 demonstrates. The printed `acceptanceClaim=true` cannot authorize even isolated engineering closure.
- **Required fix:** each case gets a fresh Mongo database restored from the frozen fixture; all oracle inputs and counters come from database queries/shared admission ledger/network canary, never test-local literals. Invoke the actual W8 gate, rollback/rebuild implementation, Knowledge observation path, and private query path. Keep expected values in a separate oracle module/data file and make missing implementation BLOCKED, not PASS.

### P1-2 — verifier does not authenticate evidence bytes or runner code sufficiently

- **Evidence:** the runner stores only an array of SHA strings without artifact paths (`scripts/s2-acceptance-runner.mjs:296-341`). The verifier merely checks that each is 64 hex characters (`scripts/s2-verify-acceptance-result.mjs:149-162`); it neither discovers evidence files nor recomputes their hashes. `environmentSha256` is checked only for hex shape (`:132`), not recomputed from manifest environment. Card recomputation trusts case statuses, and does not re-run case-specific thresholds (`:203-223`).
- **Path/process safety:** runner validates evidence root but does not require `output` or a supplied `manifest` to be contained beneath that root (`scripts/s2-acceptance-runner.mjs:103-124`); verifier excludes only repository `.ema_dev/runtime` for manifest/result and does not apply the runner's `$HOME/.ema_dev/runtime` exclusion or require containment (`scripts/s2-verify-acceptance-result.mjs:56-91`). A supplied manifest is read for only a run-id check while execution continues using a newly generated in-memory manifest (`scripts/s2-acceptance-runner.mjs:196-250`). Manifest process counts are declarations; worker ports are allocated but never listened on (`:405-424`), so they do not prove two service instances.
- **Impact:** artifact modification, omission, path substitution, or forged process/environment declarations can survive verification.
- **Required fix:** emit a canonical artifact map `{relativePath, sha256, size}`; verifier resolves every artifact under one realpathed root, rejects symlinks/non-regular files, recomputes every byte hash and environment hash, binds output/manifest beneath the root, and validates actual worker PID/start/exit observations. Supplied manifests must be immutable and exactly consumed, or rejected. Independently implement case-specific oracle recomputation.

### P1-3 — stale surface is not neutral/invalidation-only

- **Evidence:** stale envelopes correctly clear source IDs, but `projectMapScene` always serializes `snapshot.locations` and graph edges regardless of token mismatch (`packages/ema/src/s2-canonical-world/surfaces.ts:4-7`). This combines a stale requested token with data from the supplied snapshot. The synthetic UI likewise continues rendering all map locations/edges for stale/unknown and only hides the actor marker (`packages/ema-webui/src/features/s2-light-world/S2LightWorld.tsx:301-337`).
- **Impact:** a stale surface can appear authoritative and mix token generations, contrary to the frozen “fresh and stale envelopes cannot be merged” contract. Privacy/authority changes must discard the scene and fully refetch.
- **Required fix:** stale/unknown map projection returns no locations/edges or a separately versioned immutable public basemap explicitly outside the fact envelope. UI must replace, not overlay, stale fact-derived scene content. Add source-level and rendered tests for token gap, authority/privacy revision change, reorder and unknown revision.

### P2-1 — UI accessibility evidence is predominantly static-source inspection

- **Evidence:** focused WebUI tests pass and source has labels, IME guard, focus-visible, reduced-motion and `@media (max-width: 720px)`, but no browser-driven keyboard/screen-reader semantics/320px overflow/touch/IME composition execution was observed.
- **Impact:** no current safety blocker, but the acceptance claim should say source-level coverage rather than browser accessibility validation.
- **Required fix:** add Playwright checks at 320/375px, tab order/focus, composition start/end Enter behavior, reduced motion, and accessible names before any real-user-display gate.

## 3. Four-card result

| Card | Result | Basis |
|---|---|---|
| Authority Safety | **FAIL** | P0 private-Space mutation bypass; mandatory Mongo/privacy/W8 oracles are incomplete |
| Agency/Emergence | **PASS (isolated unit scope only)** | bounded 4–8 set, rest/no_action, semantic recomputation, outside-set/stale rejection, no deterministic selected field; this does not offset another card |
| Cost/Reliability | **HOLD** | implementation has no provider adapter and zero-cap gate tests pass, but runner counters/path coverage are self-reported rather than ledger/network observations |
| Evidence/Operability | **FAIL** | EO rollback/rebuild literals; evidence hashes not authenticated; unsafe manifest/output binding |

Per v2.1, no averaging is allowed. Four-card stage result is **NO-GO**.

## 4. Mandatory-case disposition

| Case | Independent disposition |
|---|---|
| S2-AS-001 surface consistency | PARTIAL: fresh same-token DTO unit test passes; stale map mixes generations |
| S2-AS-002 2-instance move | PASS for observed two-process Mongo CAS: one move Event/receipt/responsibility/effect; does not cover authorization |
| S2-AS-003 privacy/Knowledge A/B | FAIL: actor-local read split passes, private non-enumeration mutation boundary fails |
| S2-AE-001 choice width/agency | PASS in isolated pure engine |
| S2-CR-001 zero-paid shadow | HOLD: no provider dependency/dispatch and traces pass unit tests; runner path/counters are not an external oracle |
| S2-EO-001 stale epoch/rollback | FAIL: epoch denial/gap passes; rollback preservation/rebuild are asserted, not executed |
| S2-AB-001 canonical single copy | FAIL: runner unconditional PASS, no real case execution |
| S2-AB-002 auth/private isolation | FAIL: wrong-owner in-memory test substitutes for required scoped Mongo/private matrix |
| S2-AB-003 differentiated appraisal | PARTIAL: A/B values differ; no real observation commit/lineage/replay test |
| S2-AB-004 100-way fencing | PASS for observed Mongo shared-key race (1 commit/effect); mixed-payload semantics are present in attempts but not fully threshold-reconciled |
| S2-AB-005 W8 denial | FAIL: no production/domain enforcement path invoked |
| S2-AB-006 budget bound | FAIL: constant zero object; restart/wake/midnight/reconcile not executed against a ledger |

## 5. WebUI review

- **PASS:** middleware performs initialization then auth checks for `/s2-world`; failures default closed.
- **PASS:** synthetic content defaults hidden unless query/session toggle explicitly enables it; state is React-only and refresh does not persist it.
- **PASS:** source scan found no `fetch`, WebSocket, EventSource, beacon, local/session storage, IndexedDB, API route or authority adapter in the S2 page/feature.
- **PASS:** product copy explicitly says coarse snapshot, not real-time tracking/monitoring, and private locations are non-enumerated.
- **PASS:** stale/unknown actor location/chat wording is neutral; invalidation object carries opaque scope/token/hint only.
- **FAIL:** fact-derived map topology remains rendered in stale/unknown state (P1-3).
- **PARTIAL:** accessibility/IME/mobile checks are source/unit based; no browser execution (P2-1).

## 6. Commands and observed results

All commands ran from repository root. No provider, channel, deployment or `.ema_dev/runtime` acceptance path was invoked; the acceptance Mongo dbPath was `/tmp/ema-s2-qa-session-2026-07-26-16-45-29-3536fa23/mongodb` on dynamically allocated loopback ports.

- Focused core S2 Vitest: **15/15 PASS**, exit 0.
- Focused WebUI S2 + middleware Vitest: **21/21 PASS**, exit 0.
- Full WebUI Vitest: **165/165 PASS**, exit 0.
- Full core Vitest: **1050/1050 PASS** across 121 files, exit 0.
- Core TypeScript build: **PASS**, exit 0.
- WebUI Next production build: **PASS**, exit 0; `/s2-world` emitted as a dynamic route. Warnings: stale `baseline-browser-mapping` data and deprecated middleware convention.
- WebUI ESLint: **PASS**, exit 0.
- `pnpm openspec:validate`: **PASS**, 10 changes / 0 specs, exit 0.
- `pnpm docs:governance`: **PASS**, 68 registered documents after this report was registered, exit 0.
- `pnpm docs:build`: **PASS**, exit 0; TypeDoc emitted 31 existing missing-reference warnings and VitePress completed.
- `git diff --check`: **PASS**, exit 0.
- Isolated acceptance runner: printed **12/12 PASS**, four cards PASS, `acceptanceClaim=true`, exit 0. Manifest SHA-256 `44134bafa08e4419b9ec145b71f8c907a85936ef093dcc165fd5242e15ebab9f`; result SHA-256 `70c924d681cca35c561bfc5b878dff1ffafac3be32d8656fd4109971fd414bca`. This report rejects that claim for the evidenced oracle defects above.
- Result verifier with all-case/P0/P1/provider-zero requirements: `checksFailed=0`, exit 0; this demonstrates current verifier behavior, not evidence validity.
- Independent private-Space bypass reproduction: **committed**, exit 0.

## 7. Exit criteria for re-review

1. Close P0-1 with trusted operation-scoped movement authorization and adversarial Mongo tests.
2. Replace every literal/self-fulfilling mandatory oracle with fresh Mongo/shared-ledger/network-canary observations; missing enforcement becomes BLOCKED.
3. Authenticate evidence paths and bytes in the verifier and consume exactly one immutable manifest.
4. Make all stale/unknown surface projections neutral and non-mixing.
5. Re-run all 12 cases and four cards under independent QA. Required result: `failed=blocked=notRun=p0=p1=0` and no open P0/P1.

Even after those conditions, any GO may cover **isolated, zero-paid, synthetic engineering only**. Production authority/migration, provider, real users, channels/outbound and deployment require separate approval and remain NO-GO.

## QA review #2 — 2026-07-26

- **Review:** independent remediation re-review; actual changed source and evidence inspected
- **Decision:** **NO-GO**
- **Open severity:** **P0=0, P1=2, P2=1**
- **Boundary:** this decision concerns isolated, zero-paid, synthetic engineering only. Production authority/migration/apply, provider, real-user display, channels/outbound and deployment remain separately **NO-GO**.

### Remediation verified

1. **Original private-Space bypass closed.** `MoveCommand` now binds requester, persisted mutation grant, opportunity, capability and privacy revision (`packages/ema/src/s2-canonical-world/types.ts:11-16`). Both repositories authorize only actor-visible targets and recheck the persisted grant, capability admission and capacity before CAS (`packages/ema/src/s2-canonical-world/repository.ts:30-31`; `packages/ema/src/s2-canonical-world/mongo-repository.ts:20-21`). Independent B→`studio-a` reproduction returned `SCOPE_DENIED`; focused in-memory and two-instance Mongo tests observed zero Event/receipt/responsibility effects.
2. **Byte/path tamper resistance materially improved.** Runner now requires output/manifest below one isolated realpath root, rejects supplied manifests, records `{relativePath, sha256, size}`, and verifier rejects symlinks/non-regular files and recomputes artifact/environment hashes (`scripts/s2-acceptance-runner.mjs:103-125,243-245,292-309`; `scripts/s2-verify-acceptance-result.mjs:56-71,134,160-166`). Independent one-byte artifact and result-environment tampering both exited 1.
3. **Cross-generation surfaces fixed.** Core stale map now returns no locations/edges (`packages/ema/src/s2-canonical-world/surfaces.ts:5-9`). WebUI projects envelope and payload atomically by epoch/privacy revision/token/source event and clears all fact-derived place/room/chat data on mismatch (`packages/ema-webui/src/features/s2-light-world/model.ts:159-211`). Rendering tests verify stale/token/epoch/privacy mismatches do not retain place, room or factual chat bytes.
4. **Accessibility evidence improved.** Server-rendered tests now exercise enabled/disabled disclosure, stale and unknown rendering, and 320px CSS/mobile/reduced-motion/IME source guards. This closes the former source-only P2 for the isolated synthetic surface, while real browser assistive-technology validation remains a future real-user gate.

### Remaining findings

#### P1-1 — mutation-grant expiry trusts attacker-controlled `occurredAt`

- **Evidence:** authorization computes `expiresAt` from caller-supplied `occurredAt`; commit tests expiry by comparing that expiry to the command's also caller-controlled `occurredAt` (`packages/ema/src/s2-canonical-world/repository.ts:30-31`; `packages/ema/src/s2-canonical-world/mongo-repository.ts:20-21`). No trusted current/admission time is bound.
- **Independent trigger:** authorized a move with `occurredAt=2020-01-01`, then submitted the same grant with `occurredAt=2019-01-01`. The repository committed and set Presence `effectiveAt` to 2019, despite the grant being expired by current time.
- **Impact:** an old captured grant can remain usable indefinitely by backdating a command, and can move authority time backwards. This defeats bounded opportunity expiry and stale admission fencing.
- **Required fix:** mint grant `issuedAt/expiresAt` from trusted server/database time; at commit compare a trusted transaction/admission clock against `expiresAt`, and separately validate occurrence time monotonicity/bounds. Do not use untrusted occurrence time as either grant clock. Add in-memory and Mongo replay-after-expiry/backdating tests.

#### P1-2 — verifier still accepts semantic oracle/counter tampering for mandatory cases

- **Evidence:** artifact byte hashes are now authentic, but `caseOracle` defaults to `true` for AS-001, AS-003, AE-001, CR-001, AB-002 and AB-003, and only checks narrow subsets for the other cases (`scripts/s2-verify-acceptance-result.mjs:247`). It does not reconcile case counters against artifacts/ledger except generic provider totals.
- **Independent tamper tests:** after changing AS-003 `unauthorizedLeakage` and `crossActorKnowledgeRows` from 0 to 99 and updating the artifact digest/size in the result, verifier returned `checksFailed=0`, exit 0. Changing AB-006 `observedAttempts.text`, `theoreticalCaps.text` and `admissionOverCap` to 999, with a matching artifact map, also returned exit 0 and `acceptanceClaim=true`.
- **Runner residue:** AS-003/AB-002 still execute the in-memory repository and a wrong-owner surrogate rather than their fresh Mongo namespace (`scripts/s2-acceptance-runner.mjs:769-812`); AB-006 creates a test-local collection and labels lifecycle paths but does not invoke actual boot/restart/wake/midnight/reconcile admission entry points (`:933-938`). `attemptCounts` for all non-race cases remain initialized zeros rather than reconciled from a shared attempt ledger (`:714-720,940-947`).
- **Impact:** a syntactically authentic but semantically false evidence bundle can retain all-card PASS. Cost/Reliability and Evidence/Operability are not independently proven.
- **Required fix:** verifier must recompute every mandatory threshold from immutable primary artifacts, including all zero-tolerance AS/privacy/agency/cost fields and counter/ledger equality. Each case must execute the intended Mongo/shared-ledger/domain path; lifecycle labels are not path execution. Missing primary evidence must fail, not default true.

#### P2-1 — runner process claims still exceed observed process evidence

- **Evidence:** manifest declares `runner:2` and worker ports, but one parent runner process is observed and workers communicate over stdio; worker ports are allocated but never listened on (`scripts/s2-acceptance-runner.mjs:197-240,398-470`). Verifier checks only two distinct integer worker PIDs and the declarative manifest count (`scripts/s2-verify-acceptance-result.mjs:96-104,163`).
- **Impact:** two worker processes and one Mongo are real, so the core race is useful, but evidence wording/process counts are not fully truthful.
- **Required fix:** declare actual topology (`parentRunner:1`, `workers:2`, `mongod:1`), remove unused ports, and bind worker startup/exit observations rather than claiming two runners.

### Four-card and mandatory-case disposition

| Card | Review #2 result | Basis |
|---|---|---|
| Authority Safety | **HOLD** | original private-Space bypass closed; grant expiry/backdating remains P1 |
| Agency/Emergence | **PASS (isolated unit scope)** | bounded meaningful choices, rest/no_action, no director unchanged and tests pass |
| Cost/Reliability | **FAIL** | AB-006 still labels rather than executes lifecycle paths; semantic counter tamper accepted |
| Evidence/Operability | **FAIL** | byte/path tamper closes, but semantic threshold/counter tamper remains accepted |

Mandatory-case changes from review #1: AS-002 and AB-004 continue to observe real two-worker Mongo CAS; EO now performs Mongo epoch switch, preserved-fact comparison and projection rebuild; AB-001 now reads Mongo; AB-005 invokes the W0E W8 assertion. AS-003/AB-002, AB-006 and the verifier remain insufficient as detailed above. Four cards are not all PASS, so v2.1 forbids GO.

### Commands and observed results — review #2

- Focused core S2 Vitest: **18/18 PASS**, exit 0.
- Focused WebUI S2/rendering/middleware Vitest: **34/34 PASS**, exit 0.
- Isolated runner at `/tmp/ema-s2-qa2-1785057578`: **12/12 PASS**, four cards PASS, `acceptanceClaim=true`, exit 0; manifest SHA-256 `654fef7ddcad4c2ecf584bf1441261b147ff97af82142edcc2152cfdd8fb997b`. This review rejects the claim for P1-1/P1-2.
- Clean verifier: `checksFailed=0`, exit 0.
- One-byte artifact tamper: rejected, exit 1.
- Result environment-hash tamper: rejected, exit 1.
- AS-003 semantic privacy-oracle tamper with matching artifact hash/size: **incorrectly accepted**, exit 0.
- AB-006 semantic attempts/over-cap tamper with matching artifact hash/size: **incorrectly accepted**, exit 0.
- Independent private-Space bypass reproduction: rejected with `SCOPE_DENIED`, zero observed effect.
- Independent expired/backdated grant reproduction: **committed**, exit 0.

Additional full gates: core **1053/1053 PASS** across 121 files; WebUI **178/178 PASS** across 34 files; core build, WebUI ESLint and WebUI production build PASS; OpenSpec validation PASS (10 changes, 0 specs); docs governance PASS (68 documents); `git diff --check` PASS. WebUI build retained only the existing stale baseline-browser-mapping and middleware-deprecation warnings.

### Review #2 exit criteria

1. Fence grant expiry and authority effective time with trusted time; add expiry/backdating adversarial tests for both repositories.
2. Make all 12 verifier oracles fail closed and recompute complete thresholds/counters from primary artifacts.
3. Replace AB-006 labels/test-local ledger with actual lifecycle entry-point executions and shared-ledger reconciliation; move AS-003/AB-002 to real Mongo scoped queries.
4. Correct process topology evidence and re-run independent acceptance/tamper tests.

Until then: **S2 isolated engineering NO-GO, P0=0/P1=2/P2=1**. Production scope remains NO-GO regardless.


## QA review #3 — 2026-07-26

- **Review:** independent remediation round-2 verification against review #2 findings
- **Decision:** **GO — isolated engineering scope only**
- **Open severity:** **P0=0, P1=0, P2=1**
- **Boundary:** the GO covers only physically isolated, zero-paid, synthetic S2 engineering evidence. Production authority/migration/apply, paid execution, provider access, real users/display, channels/outbound and deployment remain **NO-GO**.

### Remediation verified

1. **Trusted-clock and backdating exploit closed.** Opportunities now persist trusted `issuedAt`/`expiresAt` (`packages/ema/src/s2-canonical-world/types.ts:12`). The in-memory repository uses an injectable trusted clock, while the default Mongo path obtains transaction-bound server `$$NOW` (`packages/ema/src/s2-canonical-world/repository.ts:23,32-33`; `packages/ema/src/s2-canonical-world/mongo-repository.ts:13,22-23`). Commit compares trusted time with expiry, bounds caller occurrence time, and writes Event/Presence authority timestamps from trusted time. Independent 2020-issued/2019-occurrence replay after 61 seconds returned `OPPORTUNITY_EXPIRED`; Presence remained revision 1/effectiveAt 2018 and responsibilities remained zero. Both repository variants now have regression coverage.
2. **Authority time is monotonic.** Commit no longer writes caller `occurredAt` as effective/event time. An independent two-move sequence observed effective times `2026-07-26T01:00:00.000Z` then `2026-07-26T01:00:30.000Z`. Mongo additionally rejects a trusted clock earlier than current Presence effective time (`packages/ema/src/s2-canonical-world/mongo-repository.ts:23`).
3. **Semantic verifier tamper gap closed.** `caseOracle` now has explicit fail-closed thresholds for all 12 cases (`scripts/s2-verify-acceptance-result.mjs:249`). Independently rehashed AS-003 values `unauthorizedLeakage=99` and `crossActorKnowledgeRows=99` were rejected with `S2-AS-003 thresholds`, exit 1. Independently rehashed AB-006 attempt/cap values `999` were rejected with `S2-AB-006 thresholds`, exit 1. Clean evidence still verifies with zero failed checks.
4. **Mandatory paths are materially executed.** AS-003 and AB-002 now use Mongo. AB-006 calls dedicated S2 lifecycle entry points `bootS2`, `restartS2`, `wakeS2`, `midnightS2` and `reconcileS2`, each routing through `executeS2LifecycleEntry` and the zero-attempt admission gate before immutable ledger insertion (`packages/ema/src/s2-actor-policy/lifecycle.ts:9-21`). This is accepted only as the isolated S2 lifecycle boundary; it is not evidence that a broader production scheduler is integrated or approved.
5. **Process evidence is truthful.** The manifest declares one parent runner, two workers and one `mongod`, with no worker ports (`scripts/s2-acceptance-runner.mjs:226`). The result records parent startup and both workers' actual startup, clean exit and exit code (`:338,377`); the verifier enforces those observations (`scripts/s2-verify-acceptance-result.mjs:101-107`). The reviewed run observed two distinct worker PIDs, both exit code 0.

### Remaining finding

#### P2-1 — opportunity expiry boundary is inclusive at exact equality

- **Evidence:** both repositories reject only when `trustedNow > expiresAt`, not when equal (`packages/ema/src/s2-canonical-world/repository.ts:33`; `packages/ema/src/s2-canonical-world/mongo-repository.ts:23`).
- **Independent trigger:** mint at `01:00:00`, set trusted commit time exactly to the recorded `01:01:00` expiry, and submit an otherwise valid command.
- **Observed:** the move committed at `now === expiresAt`.
- **Impact:** the primary stale/backdated exploit is closed and the window remains calculably bounded to at most the configured 60 seconds, so this does not block isolated GO. However, conventional `expiresAt` semantics are exclusive and the current one-instant boundary is undocumented; differing future consumers could disagree.
- **Required fix:** define the boundary explicitly and preferably reject on `trustedNow >= expiresAt` in both repositories, with equality tests, before this grant can support any production authority path.

### Four-card and mandatory-case disposition

| Card | Review #3 result | Basis |
|---|---|---|
| Authority Safety | **PASS (isolated scope)** | trusted expiry, monotonic authority time, private admission and stale fences pass adversarial checks; exact expiry equality remains P2 |
| Agency/Emergence | **PASS (isolated scope)** | bounded meaningful choice set, rest/no-action and non-director semantics remain covered |
| Cost/Reliability | **PASS (isolated zero-paid scope)** | AB-006 executes all five S2 lifecycle entries through a zero-attempt gate and reconciles immutable Mongo ledger counters; provider total is zero |
| Evidence/Operability | **PASS (isolated scope)** | all 12 semantic oracles, artifact hashes, observed topology, Mongo rollback/rebuild evidence and tamper rejection pass |

All 12 mandatory cases and all four cards passed in the fresh isolated run. No P0/P1 remains, so the isolated stage changes from NO-GO to **GO**. This does not expand the stage boundary.

### Commands and observed results — review #3

All commands ran from repository root. No provider, channel, deployment, production data/authority or `.ema_dev/runtime` operation was performed.

- Focused core S2 Vitest (`s2-acceptance.spec.ts`, `affordance-shadow.spec.ts`): **20/20 PASS**, 2 files, exit 0.
- Full core Vitest (`corepack pnpm test:core --run`): **1055/1055 PASS**, 121 files, exit 0.
- Full WebUI Vitest: **178/178 PASS**, 34 files, exit 0.
- Core build, WebUI ESLint and WebUI production build: **PASS**, exit 0. Build retained only the known stale `baseline-browser-mapping` and middleware-convention warnings; `/s2-world` built.
- Fresh isolated acceptance run under `/tmp/ema-s2-qa3-1785059009`: **12/12 PASS**, four cards PASS, `acceptanceClaim=true`, exit 0. Manifest SHA-256 `5864e1445f7235f6df5a8cfd2baaa62162e18a91586a3f52a6e6880844af66e4`.
- Clean verifier with all cases, P0=0, P1=0 and provider total=0 required: `checksFailed=0`, exit 0.
- Rehashed AS-003 semantic `99` tamper: **rejected**, exit 1.
- Rehashed AB-006 semantic `999` tamper: **rejected**, exit 1.
- Independent expired/backdated grant reproduction: `OPPORTUNITY_EXPIRED`, zero effects.
- Independent monotonic two-move reproduction: monotonic `effectiveAt=true`.
- Independent exact-expiry boundary reproduction: committed; recorded as P2-1.
- OpenSpec validation: **PASS**, 10 changes / 0 specs, exit 0.
- Docs governance after the review/status updates: **PASS**, 68 registered documents, exit 0.
- `git diff --check` after the review/status updates: **PASS**, exit 0.

### Final review #3 verdict

**S2 isolated zero-paid synthetic engineering: GO, P0=0/P1=0/open P2=1.** Fix or explicitly specify the exact-expiry boundary before any future production authority use. Production/paid/provider/real-user/channel/outbound/deployment scopes remain **NO-GO** and require separate approval.

## QA review #4 — 2026-07-26

- **Review:** narrow independent closure check for review #3 P2-1
- **Decision:** **GO — isolated engineering scope only**
- **Final open severity:** **P0=0, P1=0, P2=0**
- **Boundary:** unchanged. This GO covers only physically isolated, zero-paid, synthetic S2 engineering. Production authority/migration/apply, paid execution, provider access, real users/display, channels/outbound and deployment remain **NO-GO**.

### P2-1 closure — exact expiry equality now fails closed

- **Source verification:** both repositories now reject when `trustedNow >= expiresAt`, giving the expiry an explicit exclusive boundary (`packages/ema/src/s2-canonical-world/repository.ts:33`; `packages/ema/src/s2-canonical-world/mongo-repository.ts:23`).
- **In-memory focused proof:** the test mints at `2020-01-01T00:00:00.000Z`, advances the injectable trusted clock exactly to `expiresAt=2020-01-01T00:01:00.000Z`, and submits the command. It observes `OPPORTUNITY_EXPIRED`; Presence remains revision 1 with effective time `2018-01-01T00:00:00.000Z`, the fixture's sole pre-existing Event remains the only Event, and projection responsibilities remain empty (`packages/ema/src/s2-canonical-world/tests/s2-acceptance.spec.ts:25`).
- **Mongo focused proof:** the test performs the same equality trigger through the injectable trusted Mongo clock. It observes `OPPORTUNITY_EXPIRED`; Presence remains revision 1/effective time 2018, and committed move Events, receipts and projection responsibilities are all zero (`packages/ema/src/s2-canonical-world/tests/s2-acceptance.spec.ts:31`). Transaction rollback therefore leaves no partial authority effect.

### Commands and observed results — review #4

All commands ran from repository root against test-owned isolated state; no provider, channel, deployment, production data/authority or `.ema_dev/runtime` operation was performed.

- `corepack pnpm --filter ema exec vitest run src/s2-canonical-world/tests/s2-acceptance.spec.ts -t 'exact boundary|exact trusted Mongo boundary'`: **2/2 PASS** (10 skipped), exit 0.
- Full focused S2 canonical acceptance file: **12/12 PASS**, exit 0.
- `git diff --check`: **PASS**, exit 0 after this report/status update.

### Final review #4 verdict

**S2 isolated zero-paid synthetic engineering: GO, P0=0/P1=0/P2=0.** Review #3 P2-1 is closed with fail-closed equality behavior and independently observed zero effects in both repositories. All production/paid/provider/real-user/channel/outbound/deployment scopes remain **NO-GO** and require separate approval.
