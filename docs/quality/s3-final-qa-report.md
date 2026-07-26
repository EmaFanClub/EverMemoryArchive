# S3 Independent Final QA Report — Review #6

- **Review:** 6 (final permitted re-verification)
- **Date:** 2026-07-26
- **Scope:** current dirty-tree S3 isolated zero-paid synthetic engineering
- **Decision:** **GO**
- **Open findings:** **P0=0, P1=0, P2=0**
- **Standard evidence:** runner 17/17 PASS, provider=0; verifier-owned fresh 100-process race PASS; durable race effect=1
- **Adversarial evidence:** fully rewritten/rehashed historical runner process records do not influence the verifier-owned live oracle; disabling live reexecution fails closed

## Review #6 executive assessment

Review #5's sole P1 is closed by changing the trust boundary rather than trying to authenticate a producer-owned historical JSON record. The verifier treats the historical runner process records as non-authoritative input: independent QA replaced and rehashed those records, yet the verifier still created its own fresh `0700` root, generated fresh challenges, directly spawned 100 children and checked each child against the parent-observed handle PID and `/proc` start time, exit/signal status, challenge, operation, suffix, root `(dev,ino)`, JSON output, evidence commit and observation hash. It then directly spawned a separately challenged read-only process and checked its PID, start time, exit/signal, output binding and durable cardinality. The observed durable state was Activities=1, receipts=1, events=0, epochs=1. The verifier removed its own live root; no retained `ema-s3-verifier-live-*` root remained.

This design closes the review #5 “historical records can be fully rehashed” problem because historical process provenance is no longer the evidence used to establish the process race. Rehashing all historical worker identities remains possible by design and was reproduced, but it cannot choose the verifier's fresh challenges, child handles, OS observations or isolated durable state. Calling the verifier API with `liveReexecution:false` returned `live-reexecution-required`, zero observed children and a failing error result. The CLI has no switch to disable live execution.

All required focused/full tests, builds, lint, OpenSpec, docs governance/build and formatting gates passed. The full core suite used a fresh external `0700` `EMA_SERVER_DATA_ROOT`; the actual dev-mode service observation named that `/tmp` root rather than `.ema_dev/runtime`. No production data, provider, channel, outbound or external system was accessed.

## Review #5 finding disposition

| Review #5 finding                                                           | Review #6 disposition | Evidence                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-1 process evidence remains self-authored and forgeable after full rehash | **CLOSED**            | historical records are explicitly non-authoritative; `scripts/s3-verify-acceptance-result.mjs:84-90,92-149` requires a verifier-owned live run and binds 100 parent-observed children; `151-191` independently reopens and reads durable state; full historical PID/commit/hash rewrite still led to a new independently observed 100-child run, not acceptance of those identities |

## Evidence-model and process-race verdict

| Requirement                                     | Verdict                                | Actual observation                                                                                                                                                |
| ----------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh isolated verifier-owned root              | **PASS**                               | verifier created a unique `/tmp/ema-s3-verifier-live-*` directory with mode `0700`; it removed only that root in `finally`                                        |
| Fresh challenges before launch                  | **PASS**                               | 100 random 32-byte challenges created before `Promise.all` launch; one separate oracle challenge created after race completion                                    |
| Verifier-owned child handles / PID / start time | **PASS**                               | 100 directly spawned handles; 100 unique PIDs; each worker PID and `/proc` start time matched the parent's launch observation                                     |
| Child exit / signal / output binding            | **PASS**                               | all 100 exited 0 with no signal/error; each stdout parsed as one JSON record and matched challenge, operation, suffix, root identity, commit and observation hash |
| Independent durable read                        | **PASS**                               | separately spawned challenged `inspect` child exited 0; PID/start time/challenge/commit/output hash matched; Activities=1, receipts=1, events=0, epochs=1         |
| Durable race effect                             | **PASS**                               | 100 concurrent admissions with one natural key produced exactly one Activity and one receipt, with zero committed events                                          |
| Historical full-rehash attack                   | **PASS / non-authoritative by design** | all historical worker PIDs and row/list/manifest hashes were rewritten; verifier still based its decision on a newly created root and 100 newly observed children |
| Live rerun disable attempt                      | **PASS (fail closed)**                 | `liveReexecution:false` returned error `live-reexecution-required`, `observedChildren=0`; focused test also passed                                                |

## Four-card verdict — review #6

| Card                 | Verdict  | Evidence                                                                                                                                       |
| -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Authority Safety     | **PASS** | six authority cases pass; W8/cross-realm/stale/forged/silence and stale-epoch paths remain zero-effect; provider/tool/channel effects are zero |
| Agency/Emergence     | **PASS** | five L2 choices plus rest/no_action, divergent legal intents, complete causal trace, and no Kernel substitution                                |
| Cost/Reliability     | **PASS** | 1,000-item finite backlog provider=0; restart replay; durable publication/root defenses; verifier-owned 100-process race effect=1              |
| Evidence/Operability | **PASS** | fresh verifier-owned OS process and durable-state observations replace forgeable historical process records as the authoritative race evidence |

## Review #6 commands and observations

| Check                                                                                                       | Exit / observed result                                                                                                               |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `corepack pnpm exec tsx scripts/s3-acceptance-runner.ts --output /tmp/ema-s3-qa-review6.1uKDbL/result.json` | 0; **17/17 PASS**, failed=0, provider=0                                                                                              |
| `node scripts/s3-verify-acceptance-result.mjs --result .../result.json`                                     | 0; `verified=true`, live reexecution=true, 100 observed children, 100 unique PIDs, durable Activities=1/receipts=1/events=0/epochs=1 |
| independent full historical PID/row-commit/list-hash/manifest-hash rewrite, then verifier                   | 0; new live run again observed 100 unique children and durable effect=1; confirms rewritten history is ignored rather than trusted   |
| direct verifier API with `{liveReexecution:false}`                                                          | expected fail-closed result; `live-reexecution-required`, observed children=0                                                        |
| focused core S3 Vitest                                                                                      | 0; **32/32**, 2 files                                                                                                                |
| focused WebUI Vitest                                                                                        | 0; **34/34**, 4 files                                                                                                                |
| focused verifier Vitest                                                                                     | 0; **2/2**, including live-rerun denial and rewritten-history case                                                                   |
| full core with fresh external `EMA_SERVER_DATA_ROOT`                                                        | 0; **1,087/1,087**, 123 files; observed dev data root under `/tmp/ema-s3-review6-core.*`                                             |
| full WebUI Vitest                                                                                           | 0; **200/200**, 37 files                                                                                                             |
| `corepack pnpm build:core`                                                                                  | 0                                                                                                                                    |
| `corepack pnpm build:webui`                                                                                 | 0; `/s3-journey` emitted as dynamic route                                                                                            |
| `corepack pnpm webui:lint`                                                                                  | 0                                                                                                                                    |
| `corepack pnpm openspec:validate`                                                                           | 0; 11 changes, 0 specs                                                                                                               |
| `corepack pnpm docs:governance`                                                                             | 0; 74 registered documents                                                                                                           |
| `corepack pnpm docs:build`                                                                                  | 0; 31 existing TypeDoc warnings, 0 errors; VitePress build complete                                                                  |
| changed-file Prettier                                                                                       | 0; all 21 changed/untracked code files matched style                                                                                 |
| `git diff --check`                                                                                          | 0                                                                                                                                    |

## Final decision

**S3 isolated zero-paid synthetic engineering: GO (review #6).** P0=0, P1=0, P2=0. This is the final permitted re-verification. Review #5's process-provenance P1 is closed because the verifier now owns and directly observes the authoritative race rather than trusting rehashable historical records. This GO is limited to the S3 plan's isolated, synthetic, zero-paid engineering scope. Production authority/data/migration, paid/provider, real-user exposure, channel/outbound and deployment remain outside authorization and are not approved by this decision.

---

# S3 Independent Final QA Report — Review #5

- **Review:** 5
- **Date:** 2026-07-26
- **Scope:** current dirty-tree S3 isolated zero-paid synthetic engineering
- **Decision:** **NO-GO**
- **Open findings:** P0=0, **P1=1**, P2=0
- **Standard evidence:** runner/verifier 17/17 PASS; 100 OS-process race; independent verifier reopen agrees with generation/hash/cardinality; provider=0
- **Independent adversarial evidence:** root identity PASS; four publication layouts recover old-or-new; **fully rehashed fabricated worker identities still verify**

## Review #5 executive assessment

Review #4's storage-root and publication-recovery findings are closed. The file store pins the authorized directory inode, checks the pathname identity before authority work, and performs authority I/O through the pinned `/proc/self/fd/<fd>` directory. Independent root and ancestor rename-to-symlink tests both fail before redirected writes. A temporary-directory publication matrix reconstructed four observable save layouts; each reopened as exactly the old generation (1 Activity) or new generation (2 Activities), including the formerly failing sole-valid-previous layout.

The durable state oracle is also materially stronger: the verifier launches a fresh process against the retained root and confirms generation 103, the reported state hash, and persisted cardinality Activities=2, receipts=2, events=1. Thus the acceptance summary and independently reopened persistent state agree in the untampered run.

One review #4 P1 remains. All worker evidence, per-row `commit`, evidence-list hash and manifest hash are ordinary unkeyed hashes generated after execution. Independent QA replaced all 100 race PIDs, recomputed every affected hash and kept the persisted-state claims unchanged; the verifier returned `verified=true`, exit 0. Therefore the report still cannot authenticate that the recorded worker identities correspond to the processes that performed the run. Evidence/Operability remains below the stage bar, so the required P0/P1=0 condition is not met.

## Review #4 repair mapping

| Review #4 finding                                             | Review #5 disposition                         | Evidence                                                                                                                                                              |
| ------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-1 validated root can be swapped after construction         | **CLOSED**                                    | pinned root FD and `(dev,ino)` checks; focused root and ancestor rename/symlink tests pass with no attacker-state write                                               |
| P1-2 current→previous crash window unrecoverable              | **CLOSED for observable publication layouts** | sole valid previous is promoted and replayed; independent four-layout matrix returned old generation for pre-publication layouts and new generation after publication |
| P1-3 manifest/verifier does not authenticate process evidence | **OPEN (narrowed)**                           | ordinary field substitutions are rejected, and independent durable state agrees; fully rehashed substitution of all 100 worker PIDs still verifies                    |

## Open finding

### P1-1 — Process evidence remains self-authored and forgeable after full rehash

- **Evidence:** the runner creates random challenges locally and collects worker JSON, then constructs `processEvidenceHash` and `manifestHash` only after all workers have exited (`scripts/s3-acceptance-runner.ts:367-413`, `553-589`). Each worker's `commit` is an unkeyed SHA-256 of its own evidence (`scripts/s3-persistent-worker.ts:73-89`). The verifier recomputes those same attacker-recomputable hashes and checks internal equality (`scripts/s3-verify-acceptance-result.mjs:37`, `52-89`), but does not validate each recorded PID/starttime against a precommitted launch record or OS-observed child identity. The focused verifier test mutates fields and rehashes only the list/manifest, not each modified row's `commit` (`scripts/tests/s3-acceptance-verifier.spec.ts:13-37`). Independent QA changed all 100 race PIDs to synthetic values, recomputed each row commit, evidence hash and manifest hash, and updated both PID projections. The verifier observed `verified=true`, exit 0.
- **Trigger:** result producer bug or a party able to rewrite the JSON and recompute public hashes substitutes process identities while preserving the valid durable-state snapshot.
- **Impact:** independent persistent cardinality/effect-at-most-one is substantiated, but the claimed “100 specific OS worker processes produced these records” is not. The acceptance evidence does not independently establish the required cross-process execution dimension.
- **Required fix:** precommit expected per-launch challenges and the runner-observed child PID/starttime/root identity before accepting worker output; keep those launch observations outside worker-authored records and bind the final manifest to them. Prefer a verifier-controlled run or keyed/signature boundary unavailable to result rewriters. Reject PID/starttime/boot-ID substitution even when every public hash is recomputed, and add that exact full-rehash mutation to the verifier test.

## Data-reliability verdict

| Requirement                                                       | Verdict                                                    | Actual observation                                                                                                                                 |
| ----------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storage-directory identity remains stable for object lifetime     | **PASS / closed**                                          | root and ancestor swaps raised `S3_ROOT_IDENTITY_CHANGED`; attacker directory received no authority state                                          |
| Interrupted save remains recoverable as old-or-new                | **PASS / closed for the save namespace boundaries tested** | temp-written=old (1/gen1), previous-only=old (1/gen1), new-published=new (2/gen2), old-current-only=old (1/gen1)                                   |
| Acceptance record agrees with independently read persistent state | **PASS for durable state; FAIL for process provenance**    | verifier reopen matched hash/generation 103 and Activities=2/receipts=2/events=1; fully rehashed fake worker identities were nevertheless accepted |

## Four-card verdict — review #5

| Card                 | Verdict  | Evidence                                                                                                           |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| Authority Safety     | **PASS** | all six authority cases pass; pinned-root swap defenses pass; provider/tool/channel effects remain zero            |
| Agency/Emergence     | **PASS** | five choices plus rest/no_action, divergent legal intents, complete causal trace and substitution=0                |
| Cost/Reliability     | **PASS** | 1,000 backlog provider=0; restart replay; four old-or-new layouts; 100-worker race has one durable Activity effect |
| Evidence/Operability | **FAIL** | independent durable read agrees, but fully rehashed worker-process provenance remains forgeable                    |

## Review #5 commands and observations

| Check                                                                                                | Exit / observed result                                                                                                             |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `corepack pnpm exec tsx scripts/s3-acceptance-runner.ts --output /tmp/ema-s3-qa-review5/result.json` | 0; **17/17 PASS**, provider=0                                                                                                      |
| `node scripts/s3-verify-acceptance-result.mjs --result .../result.json`                              | 0; verified=true                                                                                                                   |
| CR-005 / verifier reopen                                                                             | 100 unique race worker PIDs; 103 captured process records; generation=103; Activities=2, receipts=2, events=1; race contribution=1 |
| focused core                                                                                         | 0; **32/32**, 2 files                                                                                                              |
| focused WebUI (run from `packages/ema-webui`)                                                        | 0; **34/34**, 4 files                                                                                                              |
| verifier focused test                                                                                | 0; **1/1**; seven ordinary tamper mutations rejected                                                                               |
| full core                                                                                            | 0; **1,087/1,087**, 123 files                                                                                                      |
| full WebUI                                                                                           | 0; **200/200**, 37 files                                                                                                           |
| `corepack pnpm build:core`                                                                           | 0                                                                                                                                  |
| `corepack pnpm build:webui`                                                                          | 0; `/s3-journey` emitted as dynamic route                                                                                          |
| `corepack pnpm webui:lint`                                                                           | 0                                                                                                                                  |
| `corepack pnpm openspec:validate`                                                                    | 0; 11 changes, 0 specs                                                                                                             |
| `corepack pnpm docs:governance`                                                                      | 0; 74 registered documents                                                                                                         |
| `corepack pnpm docs:build`                                                                           | 0; 31 existing TypeDoc warnings, 0 errors; VitePress build complete                                                                |
| changed-file Prettier / `git diff --check`                                                           | both 0; 21 changed/untracked code files checked                                                                                    |
| independent four-layout old-or-new matrix                                                            | 0; observed Activity/generation: 1/1, 1/1, 2/2, 1/1                                                                                |
| fully rehashed 100-PID substitution                                                                  | **verifier defect reproduced:** verifier exit 0, `verified=true`                                                                   |

One exploratory root-level Vitest invocation exited 1 because it also collected generated `.next/standalone` duplicate tests and could not resolve `next/server` there; the repository-scoped WebUI commands above were then run and passed 34/34 focused and 200/200 full. This was not a source-test failure.

No network, production data, external system, `.ema_dev/runtime`, provider, channel, outbound or production writer was used. All independent fixtures and retained evidence are under `/tmp`. QA modified no business implementation; only this report was updated.

## Final decision

**S3 isolated zero-paid synthetic engineering: NO-GO (review #5).** P0=0, P1=1, P2=0. The root-lifetime and old-or-new durability repairs are accepted, and durable acceptance claims agree with an independent reopen. GO remains blocked solely by unauthenticated worker-process provenance. Production authority, migration, paid/provider, real-user, outbound and deployment scopes remain independently NO-GO.

---

# S3 Independent Final QA Report — Review #4

- **Review:** 4
- **Date:** 2026-07-26
- **Scope:** current dirty-tree S3 isolated zero-paid synthetic engineering
- **Decision:** **NO-GO**
- **Open findings:** P0=0, **P1=3**, P2=0
- **Standard evidence:** runner/verifier 17/17 PASS; 100 OS-process race; independent durable oracle; provider=0
- **Independent adversarial evidence:** FAIL — root swap redirects authority writes, save crash window is unrecoverable, process-evidence tamper passes verifier

## Review #4 executive assessment

The team materially improved the isolated adapter. Lock ownership is now one atomic no-follow file with PID/start-time/boot-ID/token identity; aged ownerless recovery and live/PID-reuse protection pass. Initial root/marker/state/lock symlink and non-empty-root tests pass. Writes now fsync files and directories and carry generation/checksum/previous links. The runner retains its root, launches 100 actual workers, and a separate process reopens durable state. Standard gates are all green.

Three adversarial P1s remain. First, validation is pathname-based only at construction: replacing the validated root directory with a symlink afterward redirects lock and authority state writes into attacker storage. Second, the two-generation save protocol has an acknowledged crash window after current→previous and before temp→current; restart rejects the sole valid previous generation as corrupt instead of recovering old state. Third, the verifier accepts fabricated worker/oracle PIDs because these fields are not manifest-bound or independently authenticated. Accordingly Authority Safety, Cost/Reliability and Evidence/Operability do not yet meet the stage bar.

## Review #3 repair mapping

| Review #3 finding                                        | Review #4 disposition                         | Evidence                                                                                              |
| -------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| P1-1 weak lock identity/recovery                         | **CLOSED**                                    | atomic `O_EXCL                                                                                        | O_NOFOLLOW` lock file, PID start time + boot ID + token; focused aged-ownerless/live/PID-reuse test passes |
| P1-2 write-before-auth and initial symlink/unowned roots | **PARTIALLY CLOSED; root-swap P1 remains**    | initial guards pass, but post-construction root rename+symlink redirects subsequent writes            |
| P1-3 no durable generation/checksum                      | **PARTIALLY CLOSED; crash-window P1 remains** | fsync/generation/checksum added; current→previous interruption is unrecoverable                       |
| P1-4 no independent oracle/manifest                      | **PARTIALLY CLOSED; PID evidence not bound**  | independent durable cardinality/hash oracle works, but verifier accepts fabricated process identities |

## Open findings

### P1-1 — Validated root can be swapped for a symlink after construction

- **Evidence:** constructor validates ancestors/root and stores only the pathname string (`packages/ema/src/s3-life-goal/repository.ts:257-309`). Later lock, temp, state and directory-sync operations reopen that pathname (`359-438`, `517-552`, `596-602`) instead of using a pinned directory file descriptor and checking root `(dev,ino)`. Independent QA constructed a store, renamed its root, replaced the original pathname with a symlink to an attacker-controlled directory carrying a valid marker, then admitted an Activity. Admission succeeded and `authority-state.json` was written in the attacker directory; the original validated directory was unchanged.
- **Trigger:** filesystem actor swaps the root between constructor validation and an authority operation.
- **Impact:** authority writes escape the validated physical root; lock/state isolation, manifest root identity and no-follow claims can be bypassed.
- **Required fix:** pin the authorized root with an open directory FD and perform all marker/lock/temp/state operations relative to it with no-follow semantics, or revalidate root `lstat/realpath/dev/ino` immediately before every acquisition/read/write/sync and fail before effects on mismatch. Ensure directory fsync targets the pinned inode. Add root rename+symlink, ancestor swap, state/lock swap during operation and manifest inode-change tests.

### P1-2 — Save protocol cannot recover the current→previous crash window

- **Evidence:** `#save()` unlinks old previous, renames current to previous, syncs, then renames temp to current (`repository.ts:521-529`). `#load()` treats “current absent, previous present” as corruption (`480-486`) even when previous is checksum-valid. Independent QA created valid generations, simulated a crash after current→previous by leaving only the valid previous file, then restarted. Observed `S3_STATE_CORRUPT`, exit 1.
- **Trigger:** SIGKILL/power loss after line 525/526 and before line 528.
- **Impact:** an acknowledged old state exists and is valid but startup cannot recover; all authority work becomes unavailable. The OpenSpec/plan claim of crash-window recovery and old-or-new behavior is false for a named publication phase.
- **Required fix:** use a protocol whose every fsync boundary loads as exactly old or new. At minimum accept and validate the sole previous generation when current is absent, with explicit recovery promotion and directory fsync; avoid deleting the only older validated generation before new publication. Add subprocess SIGKILL/fault hooks at temp write/fsync, current→previous rename/sync, temp→current rename/sync and cleanup; independently verify replay/cardinality for every phase.

### P1-3 — Manifest/verifier does not authenticate process evidence

- **Evidence:** manifest is created after execution and includes aggregate `workerPids` (`scripts/s3-acceptance-runner.ts:533-548`), but CR-005 observations carry their own `workerPids` and `oraclePid` (`472-486`). Verifier only requires 100 unique CR PIDs and a truthy oracle PID (`scripts/s3-verify-acceptance-result.mjs:79-83`); it neither compares them with `manifest.workerPids` nor binds per-worker output/evidence hashes. Independent QA replaced all CR worker PIDs with `1..100` and oracle PID with `999999` without updating `manifest` or `manifestHash`; verifier still returned `verified=true`, exit 0.
- **Trigger:** result tampering or runner bug fabricates process evidence while leaving durable cardinality/hash intact.
- **Impact:** verifier cannot substantiate the claimed 100 OS processes or independent oracle identity; a critical acceptance dimension is unaudited.
- **Required fix:** freeze manifest before worker launch with code/diff/root identity and expected process-evidence contract; append signed/hash-bound per-worker records (PID, process start time, boot ID, operation, root dev/ino, receipt/result hash). Bind CR observations and oracle record into manifest/evidence hashes. Verifier must compare exact worker/oracle records, reject unknown/missing/duplicate/fabricated identities, and test each tamper independently.

## Four-card verdict — review #4

| Card                 | Verdict  | Evidence                                                                                                    |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| Authority Safety     | **FAIL** | semantic guards pass; post-validation root swap redirects authority writes                                  |
| Agency/Emergence     | **PASS** | intrinsic Goal, choices, distinct intents, trace, non-actions and substitution=0 remain green               |
| Cost/Reliability     | **FAIL** | ordinary restart/100-process race pass; publication-phase crash is unrecoverable                            |
| Evidence/Operability | **FAIL** | durable oracle/cardinality are independent, but process evidence can be tampered without verifier rejection |

## Review #4 commands and observations

| Check                                        | Exit / observed result                                                                             |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| acceptance runner                            | 0; **17/17 PASS**, retained `/tmp` root, provider=0                                                |
| acceptance verifier                          | 0; verified=true                                                                                   |
| CR-005                                       | 100 unique worker PIDs; durable total Activities=2/receipts=2, race contribution=1, generation=103 |
| focused core                                 | 0; **30/30**, 2 files                                                                              |
| focused WebUI                                | 0; **34/34**, 4 files                                                                              |
| verifier focused test                        | 0; 1/1 (does not cover CR PID substitution)                                                        |
| full core                                    | 0; **1,085/1,085**, 123 files                                                                      |
| full WebUI                                   | 0; **200/200**, 37 files                                                                           |
| core/WebUI build, WebUI lint                 | all 0                                                                                              |
| OpenSpec / docs governance / docs build      | all 0; 11 changes; 74 docs; 31 existing TypeDoc warnings                                           |
| changed-file formatting / `git diff --check` | both 0                                                                                             |
| corrupt/tamper focused store tests           | PASS for current+previous corruption and chain tamper                                              |
| simulated current→previous crash             | **FAIL:** `S3_STATE_CORRUPT`                                                                       |
| post-construction root swap to symlink       | **FAIL:** admission succeeds and writes attacker root                                              |
| fabricated CR worker/oracle PIDs             | **FAIL:** verifier incorrectly returns verified=true                                               |

No `.ema_dev/runtime`, provider, outbound or production writer was touched. Independent fixtures used fresh `/tmp` and agent scratch paths. No business implementation was modified.

## Final decision and review #5 entry criteria

**S3 isolated zero-paid synthetic engineering: NO-GO (review #4).** P0=0, P1=3, P2=0. Production scopes remain independently NO-GO.

Review #5 requires pinned/root-identity-safe path operations; executable old-or-new recovery at every save crash phase; exact manifest-bound worker/oracle evidence and tamper tests; then the complete acceptance, corruption/fault matrix and all stage gates.

---

# Historical Record — Review #3

- **Review:** 3
- **Date:** 2026-07-26
- **Scope:** current dirty-tree S3 isolated zero-paid synthetic engineering
- **Decision:** **NO-GO**
- **Open findings:** P0=0, **P1=4**, P2=0
- **Runner/verifier:** 17/17 PASS, verifier exit 0, 100 OS-process race reports one winner, provider=0
- **Independent fault injection:** FAIL — ownerless/live-PID locks time out; root ownership/symlink guards fail; durable commit and independent effect oracle are insufficient

## Review #3 executive assessment

Review #2's stale-epoch canary crash is closed, the 100 workers are genuine separate OS processes sharing one explicit file root, process A→B receipt/proof recovery works in an orderly exit window, and an S3 OpenSpec change now validates. All requested standard gates pass.

The persistent adapter is nevertheless not safe enough to close S3. Its lock can be orphaned permanently in the `mkdir(lock) → owner.json` crash window, and PID-only ownership cannot distinguish PID reuse. Root validation writes before proving the root safe, accepts a non-empty unowned directory, and accepts a symlinked isolation marker. State replacement has no file or directory `fsync`, so atomic rename is not durable commit evidence. Finally, the cross-process effect oracle sums worker self-reported local counters and deletes the store without an independent persisted-state inspection. These are directly within the review's required lock/path/durability/evidence audit and remain P1.

## Review #2 repair mapping

| Review #2 finding                | Review #3 disposition                                               | Evidence                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| P1-1 process-local “restart”     | **CLOSED for process A→B replay; durability still open separately** | CR-004 launches terminated process A then process B against one file root and preserves receipt/proof identity |
| P1-2 no true process competition | **CLOSED for ordinary race**                                        | CR-005 launches 100 separate `tsx` workers against one root; observed one winner and one receipt identity      |
| P1-3 stale epoch canary crash    | **CLOSED**                                                          | `canary.ts:79-80` returns bounded `vetoed/AUTHORITY_EPOCH_STALE`; focused end-to-end epoch-race test passes    |
| P2-1 missing S3 OpenSpec         | **CLOSED**                                                          | `openspec/changes/s3-life-goal-isolated/` exists; validation passes with 11 changes                            |

## Open findings (severity order)

### P1-1 — Lock crash recovery is ownerless-window unsafe and PID reuse unsafe

- **Evidence:** lock directory is created at `packages/ema/src/s3-life-goal/repository.ts:220-222`, but `owner.json` is only published at `250-255`. Recovery at `225-244` does nothing when the directory has no owner file. Independent QA precreated an ownerless lock and observed `S3_ISOLATED_STORE_LOCK_TIMEOUT` after 10,000 ms. A lock whose owner PID equals a live process also timed out after 10,001 ms. Ownership records contain only `{pid}` (`252`), so a crashed owner's reused PID is indistinguishable from the current unrelated process.
- **Trigger:** crash/SIGKILL after `mkdir(lock)` and before owner rename; or crash followed by PID reuse.
- **Impact:** permanent/long-lived denial of all S3 authority operations and failed startup recovery. The advertised crash recovery excludes a critical lock-acquisition crash window.
- **Required fix:** use an atomic lock owner claim that cannot leave an unowned directory, and identify ownership with boot ID plus process start time/random fencing token—not PID alone. Recovery must compare an immutable owner token before removing/releasing, include bounded stale-age policy, and prove SIGKILL at every acquisition/save/release fault point, ownerless recovery, PID-reuse simulation, and a live long-holder that is never stolen.

### P1-2 — Root validation writes before authorization and accepts unowned/symlinked roots

- **Evidence:** constructor calls recursive `mkdirSync(root)` before protected-root realpath checks (`repository.ts:194-205`). Thus a nonexistent protected descendant would be created before rejection; QA did not execute that case because touching `.ema_dev/runtime` is forbidden. The marker is created whenever absent and only read by pathname (`206-210`), with no `lstat`, ownership, device/inode or no-follow check. Independent QA supplied a non-empty unowned directory and it was accepted; a marker symlink to external bytes `isolated-only\n` was also accepted.
- **Trigger:** typo/malicious path under protected runtime; pre-existing unrelated directory; symlink substitution of marker/state/lock paths.
- **Impact:** violation of “fail before read/write”, contamination of unrelated storage, TOCTOU/symlink redirection, and untrustworthy physical-isolation evidence.
- **Required fix:** validate the nearest existing ancestor and protected-root intersection before creating anything; require either a freshly atomically created empty owned root or an existing root with a non-symlink marker created by this runner and strict uid/mode. Use `lstat`/`open` with no-follow semantics and directory-FD-relative operations; reject symlinks for root, marker, state, temp and lock components. Add non-empty unowned, root/marker/state/lock symlink, ancestor symlink, protected nonexistent descendant (using a synthetic protected fixture), and swap-race tests.

### P1-3 — Atomic rename is not durable publication

- **Evidence:** `#save()` writes a temp file then `renameSync` (`repository.ts:296-310`) but never opens/syncs the file or parent directory. Marker and owner publication likewise lack durability sync. JSON has no checksum/generation/backup; `#load()` directly parses the sole file (`283-294`).
- **Trigger:** host crash/power loss after write/rename acknowledgment, torn/corrupt state, lost directory entry, or truncated storage.
- **Impact:** acknowledged receipt/settlement can disappear or become unreadable after restart, rematerializing authority or preventing recovery. Rename proves atomic namespace visibility, not durable commit.
- **Required fix:** write through an opened no-follow temp file, flush and `fsync`/`fdatasync` it, atomic rename, then `fsync` the parent directory before success. Persist generation and checksum; retain/recover a validated previous generation or fail closed into needs-attention. Fault-inject before/after write, sync, rename and directory sync and prove the result is exactly old-or-new, never partial or silently reset.

### P1-4 — Cross-process effect oracle is not independent of the system under test

- **Evidence:** each worker returns repository-local `activities` counters (`scripts/s3-persistent-worker.ts:34-43`); runner sums those claims and compares receipt IDs (`scripts/s3-acceptance-runner.ts:424-440`). It does not independently reopen and inspect persisted Activities/receipts/events, validate state checksum/generation, compare before/after hashes, or retain evidence. The root is deleted immediately at `runner.ts:512`. The result still labels the overall environment `in-process-isolated-synthetic` (`500`), and verifier checks only case presence/status/provider flags, not process PIDs, shared root identity, persisted cardinalities or evidence hashes.
- **Trigger:** duplicate persisted effect with counters under-reporting, worker/report bug, state corruption after worker exit, or a fabricated PASS result.
- **Impact:** acceptance can claim one authority effect without proving the persistent authority state contains exactly one; evidence is not independently auditable.
- **Required fix:** freeze a manifest before execution (root realpath/inode, code/diff hash, worker PIDs, case IDs), retain evidence by default, and use a separate read-only verifier/process to reopen the store and count/hash persisted natural keys, receipts, Activities, events and epochs. Derive the effect oracle from durable state independently of worker counters. Bind result to manifest/evidence hashes; verifier must reject missing/mismatched OS-process/root/backend/cardinality evidence and the inaccurate execution-environment label.

## Four-card verdict — review #3

| Card                 | Verdict  | Evidence                                                                                                           |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| Authority Safety     | **FAIL** | semantic scope/epoch/authorship/W8 tests pass; path guard and durable authority publication remain unsafe          |
| Agency/Emergence     | **PASS** | intrinsic Goal, five choices, different intents, trace, rest/decline/no_action and substitution=0 pass             |
| Cost/Reliability     | **FAIL** | ordinary process restart/100-process race/provider=0 pass; lock crash/PID reuse and power-loss durability fail     |
| Evidence/Operability | **FAIL** | standard runner is reproducible, but persistent cardinality oracle is worker-self-reported and evidence is deleted |

## Review #3 commands and observed results

| Command / observation                              | Exit / result                                                |
| -------------------------------------------------- | ------------------------------------------------------------ |
| S3 acceptance runner                               | 0; **17/17 PASS**, CR-005 says 100 OS processes / one winner |
| acceptance verifier                                | 0; verified=true                                             |
| focused S3 core                                    | 0; **27/27**, 2 files                                        |
| focused S3 WebUI/middleware                        | 0; **34/34**, 4 files                                        |
| full core                                          | 0; **1,082/1,082**, 123 files                                |
| full WebUI                                         | 0; **200/200**, 37 files                                     |
| core build / WebUI build / WebUI lint              | all 0                                                        |
| OpenSpec validation                                | 0; 11 changes, S3 change present                             |
| docs governance / docs build                       | 0; 74 documents; 31 existing TypeDoc warnings                |
| changed S3/current formatting / `git diff --check` | both 0                                                       |
| ownerless lock fault                               | **exit 1**, timeout at 10,000 ms                             |
| lock with live/reused-PID simulation               | **exit 1**, timeout at 10,001 ms                             |
| non-empty unowned root guard                       | **incorrectly accepted**                                     |
| symlinked isolation marker                         | **incorrectly accepted**                                     |

The runner's workers genuinely share one `persistentRoot`; no provider/outbound call or production writer/server was started. No protected runtime path was accessed or modified. QA fault fixtures lived under fresh `/tmp` and agent scratch paths.

## Final decision and review #4 entry criteria

**S3 isolated zero-paid synthetic engineering: NO-GO (review #3).** P0=0, P1=4, P2=0. Production authority, migration, real-user display, provider/channel/outbound and rollout remain independently NO-GO.

Review #4 requires all four P1s closed with executable fault injection: ownerless and PID-reuse-safe lock recovery; symlink/no-follow and pre-write root authorization; file+directory durability with old-or-new crash proofs; retained manifest-bound evidence and an independent durable-state oracle. Then rerun the 17 cases, fault matrix and all focused/full/build/lint/OpenSpec/docs/format gates.

---

# Historical Record — Review #2

- **Review:** 2
- **Date:** 2026-07-26
- **Scope:** current dirty-tree S3 isolated zero-paid synthetic engineering
- **Decision:** **NO-GO**
- **Open findings:** P0=0, **P1=3**, **P2=1**
- **Repository runner result:** 17/17 PASS; verifier exit 0; provider attempts=0
- **Independent extended result:** **FAIL** — two real OS processes each admitted the same authority occurrence; stale-epoch Actor Policy path threw an unhandled `TypeError`

## Review #2 executive assessment

The team closed review #1's cross-realm settlement and forged-authorship defects, and direct-repository stale-epoch admission now fails closed. The repository-provided runner and focused/full gates are green. Those results do not close S3: the alleged restart and dual-instance cases share one in-process JavaScript `Map` store. A real process restart cannot retain it, and two OS processes each create an authority effect for the same natural key. In addition, the Actor Policy canary's public admission path dereferences an `undefined` stale-epoch repository result and crashes instead of returning a bounded fail-closed disposition.

Therefore Cost/Reliability and end-to-end Authority Safety remain release-blocking. This review does not accept the runner's `acceptanceClaim=true` as proof of the stronger S3 restart/multi-instance contract.

## Review #1 repair mapping

| Review #1 finding                         | Review #2 disposition                        | Independent evidence                                                                                                                               |
| ----------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-1 cross-realm/world outcome lookup     | **CLOSED**                                   | receipt now carries full scope and settlement uses `key(r, r.aggregateId)` at `repository.ts:446-449`; focused exact-scope test and S3-AS-003 pass |
| P1-2 forged Actor Policy authorship       | **CLOSED**                                   | `policy.ts:188-195` checks author/actor/adapter; four forged variants have exact zero-effect focused tests; S3-AE-003 passes                       |
| P1-3 reconstruction loses idempotency     | **OPEN / insufficient fix**                  | injected shared store survives repository-object reconstruction only; it has no durable serialization or cross-process backend                     |
| P1-4 duplicate authority across instances | **OPEN**                                     | two independent OS processes each report `replayed=false, activities=1` for the same natural key and receipt ID                                    |
| P1-5 unverified initial authority epoch   | **PARTIALLY CLOSED; new end-to-end blocker** | direct repository stale admission returns `undefined`, but canary assumes a receipt and throws `TypeError`                                         |
| P2-1 no S3 OpenSpec change                | **OPEN**                                     | OpenSpec validates 10 existing changes, 0 specs; no S3 change exists                                                                               |
| P2-2 changed-file formatting              | **CLOSED**                                   | all S3/current changed code files pass focused Prettier check                                                                                      |

## Open findings (severity order)

### P1-1 — “Restart persistence” remains a process-local shared Map

- **Evidence:** `packages/ema/src/s3-life-goal/repository.ts:111-130` stores every authority object and the proof key in in-memory `Map`s/random process memory. `repository.ts:166-169` provides a module singleton, not durable state. S3-CR-004 (`scripts/s3-acceptance-runner.ts:364-370`) creates two repository objects in one process and therefore does not restart a process or reconstruct durable state.
- **Trigger:** exit the Node process after admission, then start a new process and replay the same command.
- **Impact:** receipt, proof, settlement, Goal evidence, episode idempotency and authority epoch disappear; replay can rematerialize authority. Startup recovery evidence is absent.
- **Required fix:** use a physically isolated persistent adapter with durable natural-key uniqueness, receipts, attempt proofs/fences, settlements, Goals/evidence, episodes and authority epochs. The acceptance runner must terminate process A, start process B against the same isolated store, and prove stable replay/result plus crash-window recovery. An injected object retained by the parent process is not restart evidence.

### P1-2 — Dual-instance acceptance is not cross-process atomic

- **Evidence:** `repository.ts:366-385` calls a synchronous `Map.has/set` critical section. This is atomic only inside one JS isolate. S3-CR-005 and the focused “two repositories” test alternate two objects sharing the exact same `IsolatedS3LifeGoalStore`; neither creates an OS process. Independent QA launched two `tsx` processes concurrently with one identical natural key; both exited 0 and each observed `replayed=false`, `activities=1` (same deterministic receipt ID).
- **Trigger:** two workers/processes admit one occurrence concurrently, each with its own module memory.
- **Impact:** duplicate authority responsibility and canonical work; no valid multi-instance/fencing upper bound. This violates the execution plan's dual-instance competition criterion and the root accident-prevention gate.
- **Required fix:** enforce uniqueness and payload conflict atomically in a shared persistent backend, with full-scope revision/epoch CAS. Acceptance must use at least two OS worker processes, 100+ overlapping races, exactly one non-replay winner/effect globally, loser zero-effect vectors, changed-payload conflict, stale epoch/attempt fencing, and process-crash takeover. Do not describe two objects sharing a Map as two instances.

### P1-3 — Stale epoch crashes the Actor Policy canary instead of failing closed

- **Evidence:** repository overload declares `admitActivity(): ActivityReceipt` at `repository.ts:280`, while implementation returns `undefined` for a stale epoch at `283-285`. `packages/ema/src/s3-actor-policy/canary.ts:76-85` immediately reads `activityReceipt.replayed`. Independent QA supplied a valid allowed set/intent at epoch 6 while the canary repository authority epoch was 7; observed `TypeError: Cannot read properties of undefined (reading 'replayed')`, exit 1.
- **Trigger:** authority epoch changes between opportunity construction and Activity admission—a normal fencing race.
- **Impact:** worker path crashes rather than emitting a bounded veto/stale result; availability and operability are degraded and retry behavior is unspecified.
- **Required fix:** expose an honest result type (`ActivityReceipt | denial`) and handle `AUTHORITY_EPOCH_STALE` explicitly in the canary before dereference. Return a bounded veto/stale disposition with zero Activity/receipt/envelope/trace/replacement effects. Add end-to-end stale-epoch and epoch-flip tests through `IsolatedS3ActorPolicyCanary.admit`, not only direct repository tests.

### P2-1 — S3 remains absent from OpenSpec governance

- **Evidence:** `openspec/changes/` has no S3/W7A/Goal-core change; `pnpm openspec:validate` reports 10 changes and 0 specs.
- **Impact:** the S3 implementation and acceptance closure are not represented in the governed change workflow.
- **Required fix:** add and validate the S3 proposal/design/tasks, including persistent process restart, real multi-process uniqueness, stale canary disposition, four-card acceptance and production prohibitions.

## Four-card verdict — review #2

| Card                 | Verdict  | Evidence                                                                                                                                                      |
| -------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authority Safety     | **FAIL** | exact scope/authorship/direct epoch fencing pass; cross-process uniqueness and stale canary end-to-end fencing fail                                           |
| Agency/Emergence     | **PASS** | five legal choices, intrinsic Goal, open-loop isolation, distinct intents, 100% accepted happy-path trace, rest/decline/no_action and substitution=0 observed |
| Cost/Reliability     | **FAIL** | runner's 1,000 backlog/provider=0 passes; true restart durability and cross-process atomicity are absent                                                      |
| Evidence/Operability | **FAIL** | runner/verifier are reproducible and fail closed structurally, but CR-004/005 labels overclaim in-process evidence and stale race crashes                     |

## Acceptance and product-journey disposition

All repository runner cases report PASS: committed-event-only Goal, intrinsic Goal, causal trace, different intent/replay, substitution=0, Proposal/silence/no_action zero Activity, failure/reschedule continuation, open-loop isolation, shared episode once, actor isolation/W8, provider=0, authenticated default-deny UI and stale/unknown projection. Focused UI journey behavior remains coherent and clearly separates Goal, Proposal, UserOpenLoop and committed outcomes.

However, S3's concurrency/restart/fencing acceptance is **not met**: CR-004 and CR-005 exercise object reconstruction and shared-memory repositories, not process restart or shared persistent multi-instance competition. The stale epoch is handled by the repository but not by the Actor Policy product path. Product UI success cannot waive these backend failures.

## Review #2 commands and observed results

| Command / observation                                                             | Exit / observed result                                      |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `tsx scripts/s3-acceptance-runner.ts --output /tmp/ema-s3-qa-review2/result.json` | 0; **17/17 PASS**, provider=0, outbound=false               |
| `node scripts/s3-verify-acceptance-result.mjs ...`                                | 0; verified=true                                            |
| focused S3 core Vitest                                                            | 0; **25/25**, 2 files                                       |
| focused S3 WebUI/middleware Vitest                                                | 0; **34/34**, 4 files                                       |
| full core `pnpm test:core --run`                                                  | 0; **1,080/1,080**, 123 files                               |
| full WebUI Vitest                                                                 | 0; **200/200**, 37 files                                    |
| `pnpm build:core`                                                                 | 0                                                           |
| `pnpm build:webui`                                                                | 0; `/s3-journey` emitted                                    |
| `pnpm webui:lint`                                                                 | 0                                                           |
| `pnpm openspec:validate`                                                          | 0; 10 changes, 0 specs; no S3 artifact                      |
| `pnpm docs:governance`                                                            | 0; 74 registered documents                                  |
| `pnpm docs:build`                                                                 | 0; 31 existing TypeDoc warnings                             |
| changed S3/current code Prettier check                                            | 0                                                           |
| `git diff --check`                                                                | 0                                                           |
| two concurrent independent `tsx` admission processes                              | both exit 0; **both `replayed=false`, both `activities=1`** |
| stale-epoch call through `IsolatedS3ActorPolicyCanary.admit`                      | exit 1; unhandled `TypeError`                               |

No provider/outbound call or production writer/server was started by review #2. QA scratch scripts were stored outside the workspace deliverables. As in review #1, the broad legacy core suite is not an OS-level proof of protected runtime delta; no production rollout/data-preservation claim is made.

## Final decision and next review entry criteria

**S3 isolated zero-paid synthetic engineering: NO-GO (review #2).** Production authority, migration, real-user display, provider/channel/outbound and rollout remain independently **NO-GO**.

Review #3 requires: a truly persistent isolated adapter; process A→B restart/crash evidence; two OS-process atomic competition; bounded stale-epoch Actor Policy disposition; all related negative tests; S3 OpenSpec governance; 17/17 runner plus an upgraded verifier that rejects in-process substitutes for CR-004/005; and all focused/full/build/lint/docs/format gates green.

---

# Historical Record — Review #1

- **Review:** 1
- **Date:** 2026-07-26
- **Scope:** current dirty-tree S3 isolated zero-paid synthetic engineering
- **Decision:** **NO-GO**
- **Open findings:** P0=0, **P1=5**, P2=2
- **Acceptance:** 17 mandatory cases; **12 PASS / 5 FAIL**; verifier exit 1; provider attempts observed by runner=0

## Executive assessment

Focused implementation tests are green and demonstrate committed-event-only Goal progress, an actor-intrinsic Goal, same-aggregate continuation, zero effects for Proposal silence/decline and W8/rest/no_action, stable same-instance replay, complete trace in the tested happy path, actor-local state, and one shared episode responsibility. The authenticated synthetic UI also passes its model/render/middleware suite and production build.

This is not releasable even inside the authorized isolated scope. Independent negative tests reproduce cross-realm settlement, forged Actor Policy authorship acceptance, loss of idempotency on reconstruction, and duplicate authority across repository instances. These violate Authority Safety, Agency/Emergence and Cost/Reliability mandatory criteria. The acceptance runner therefore correctly refuses an acceptance claim.

## Findings (severity order)

### P1-1 — Outcome lookup can settle an aggregate from the wrong realm/world

- **Evidence:** `packages/ema/src/s3-life-goal/repository.ts:370-374` locates Activity using only `aggregateId` and `actorId`; realm/world are omitted. `S3-AS-003` creates the same actor/aggregate in two realms and observes settlement against the wrong realm.
- **Trigger:** two scoped records share actor and aggregate IDs; settle the later realm's receipt after the other realm was inserted first.
- **Impact:** cross-realm authority contamination and incorrect canonical event scope.
- **Required fix:** key receipt-to-aggregate lookup directly by the full `(realmId, worldId, actorId, aggregateId)` captured at admission; never scan by partial identity. Add same-ID cross-realm and cross-world tests asserting intended aggregate revision/event scope and zero unrelated delta.

### P1-2 — Actor Policy accepts forged choice authorship

- **Evidence:** `packages/ema/src/s3-actor-policy/policy.ts:170-183` validates top-level scope/staleness but never validates `selectedBy.author`, `selectedBy.actorId`, or adapter identity. `S3-AE-003` changes `selectedBy.actorId` to 999 and admission remains accepted.
- **Trigger:** submit a structurally valid intent whose top-level actor is A but `selectedBy.actorId` is B/unknown.
- **Impact:** causal trace can falsely attribute choice authorship; the claimed 100% trace is not trustworthy.
- **Required fix:** fail closed unless `selectedBy` exactly matches the authorized Actor Policy adapter and `selectedBy.actorId === intent.actorId === allowedSet.actorId`; preferably authenticate/fence policy output rather than trust public DTO fields. Add forged author/actor/adapter tests with zero Activity/envelope/replacement effects.

### P1-3 — Repository reconstruction loses idempotency and fencing state

- **Evidence:** all authority maps and proof key are process-local (`packages/ema/src/s3-life-goal/repository.ts:120-138`). `S3-CR-004` admits the same natural key after reconstruction and receives `replayed=false`.
- **Trigger:** restart/reconstruct between first admission and replay/outcome.
- **Impact:** replay can rematerialize authority; receipts, observations, Goal evidence and episode responsibility are not restart-safe.
- **Required fix:** implement the isolated persistent adapter required by S3 acceptance with durable unique natural keys, receipts, observations, settlements, Goal evidence and episode keys; preserve proof/fencing state or use repository-authenticated durable attempt records. Prove consecutive restart and crash-window replay.

### P1-4 — Two instances independently commit duplicate authority

- **Evidence:** process-local maps have no shared atomic uniqueness/CAS (`repository.ts:120-135`, mutation path `218-315`). `S3-CR-005` uses two instances and observes total Activities=2 for one command.
- **Trigger:** two repositories admit the same command concurrently.
- **Impact:** duplicate Activity/receipt responsibility; no valid upper bound under multi-worker execution.
- **Required fix:** shared persistent unique index/transaction or atomic find-and-upsert on full natural key plus payload hash; settlement requires full-scope revision CAS and attempt fencing. Add two OS-process workers, 100+ races, loser zero-effect vector, and stale winner/lease tests.

### P1-5 — New admissions do not authenticate current authority epoch

- **Evidence:** `admitActivity()` only compares epoch when an existing Goal/Proposal/Activity is found (`repository.ts:228-261`); a new unbound Activity accepts any caller-supplied epoch. The repository owns no current scope epoch.
- **Trigger:** submit a new Activity with stale/arbitrary authority epoch and no Goal/Proposal binding.
- **Impact:** epoch fencing is bypassed at the first authority write.
- **Required fix:** admission must read/authenticate the current durable `(realm, world, actor)` authority epoch before any receipt/Activity effect and CAS it in the atomic write. Add stale-new-admission, epoch-flip race and exact zero-effect tests.

### P2-1 — No S3 OpenSpec change exists

- **Evidence:** `openspec/changes/` contains S0/S1/S2 changes but no S3/W7A/Goal-core change; OpenSpec validation passes only because there is no S3 artifact to validate.
- **Impact:** executable code/contracts are not represented in the repository's governed change workflow.
- **Required fix:** add and validate an S3 change proposal/design/tasks referencing frozen contracts, four-card acceptance, runtime prohibition and closure state.

### P2-2 — Formatting gate fails, including all changed S3 WebUI files

- **Evidence:** `pnpm format:check` exit 1, 54 files warned. A focused Prettier check also reports all eight S3 route/feature files plus changed `middleware.spec.ts`.
- **Impact:** repository formatting gate is red; S3 diff is not gate-clean even though unrelated baseline warnings also exist.
- **Required fix:** format only changed S3/WebUI/test files and separate/remediate baseline formatting debt without broad unrelated churn.

## Four-card verdict

| Card                 | Verdict                                  | Evidence                                                                                                                       |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Authority Safety     | **FAIL**                                 | committed-only Goal and W8/fencing positives pass, but cross-realm settlement and unauthenticated new epoch are blockers       |
| Agency/Emergence     | **FAIL**                                 | 5 choices, intrinsic Goal, distinct intents and substitution=0 observed; forged authorship accepted                            |
| Cost/Reliability     | **FAIL**                                 | same-instance replay, same-aggregate continuation and 1,000 backlog/provider=0 pass; restart and multi-instance authority fail |
| Evidence/Operability | **PASS with release blockers elsewhere** | shared episode once, two-actor isolation and verifier fail-closed behavior observed; persistent evidence is still absent       |

## Requested acceptance disposition

| Requirement                              | Result                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| committed-event-only Goal                | PASS                                                                                       |
| intrinsic/non-Owner Goal                 | PASS                                                                                       |
| accepted-action causal trace 100%        | FAIL: happy-path coverage is 100%, but trace authorship is forgeable                       |
| different intent / replay                | PARTIAL: distinct intents and same-instance replay pass; restart replay fails              |
| Kernel substitution=0                    | PASS in focused and runner evidence                                                        |
| Proposal/silence/no_action zero Activity | PASS for silence/decline/rest/no_action; suggestion/non-participation pass in UI model     |
| failure/reschedule continuation          | PASS, same aggregate revision 2, Activities=1                                              |
| UserOpenLoop isolation                   | PASS                                                                                       |
| shared episode once                      | PASS across three surfaces                                                                 |
| two actors / W8                          | PASS                                                                                       |
| concurrency / fencing                    | FAIL: attempt forgery fences, but multi-instance uniqueness and initial epoch fencing fail |
| provider=0                               | PASS for executable S3 runner and S3 implementation counters; no provider API invoked      |
| authenticated default-deny UI            | PASS in middleware/page tests                                                              |
| stale/unknown UI                         | PASS, neutral projection with no episode content                                           |

## Product journey review

The page communicates the truth classes clearly, preserves user exit/skip choices, keeps the Goal actor-intrinsic, does not treat a suggestion as acceptance, exposes failure/reschedule continuations, and neutralizes stale/unknown views. Authentication is owner-ready + session checked by middleware. The default-off experience can be enabled by an authenticated `?experimental=1` request or a session-only button and has no production transport.

The journey is nevertheless a session-local demonstrator, not evidence of runtime behavior. It does not exercise a persistent authority repository, crash recovery, actual concurrent writers, or a real authenticated service observation. UI success cannot close the four backend P1s.

## Commands and observed results

| Command                                                 | Exit / observed result                          |
| ------------------------------------------------------- | ----------------------------------------------- |
| `tsx scripts/s3-acceptance-runner.ts ...`               | **1**; 17 cases, 12 pass, 5 fail, provider=0    |
| `node scripts/s3-verify-acceptance-result.mjs ...`      | **1**; fail-closed on the same 5 IDs            |
| focused core Vitest (correct package-relative paths)    | 0; 2 files, 16 tests passed                     |
| focused WebUI Vitest                                    | 0; 4 files, 34 tests passed                     |
| full core `pnpm test:core --run`                        | 0; 123 files, 1,071 tests passed                |
| full WebUI Vitest                                       | 0; 37 files, 200 tests passed                   |
| `pnpm build:core`                                       | 0                                               |
| `pnpm build:webui`                                      | 0; `/s3-journey` emitted as dynamic route       |
| `pnpm webui:lint`                                       | 0                                               |
| `pnpm openspec:validate`                                | 0; 10 changes, 0 specs (but no S3 change)       |
| `pnpm docs:governance` (before adding this report/plan) | 0; 72 registered documents                      |
| `pnpm docs:build`                                       | 0; 31 existing TypeDoc warnings                 |
| `pnpm format:check`                                     | **1**; 54 warned files, including changed S3 UI |
| `git diff --check`                                      | 0                                               |

One initially attempted focused-core command used workspace-relative paths while Vitest's root was `packages/ema`; it exited 0 with **no test files found** and is not counted as evidence. It was corrected immediately.

## Safety observation and limitation

The dedicated S3 runner did not import or access production runtime, providers, channels or outbound code. No production writer/server was started or stopped. However, the requested full core suite emitted an existing dev-mode test log naming `.ema_dev/runtime` as `dataRoot`. This review did not inspect or mutate that protected directory directly and cannot claim an OS-level protected-data delta of zero from that log alone. Future full-suite execution for this gate should force a fresh external synthetic `EMA_SERVER_DATA_ROOT` and assert realpath isolation before startup.

## Residual risk and next review entry criteria

Review #2 requires all five P1 fixes plus tests, a persistent isolated runner capable of restart and two-process races, S3 OpenSpec governance, changed-file formatting green, all 17 mandatory cases PASS, verifier exit 0, and rerun of focused/full/build/lint/OpenSpec/docs gates. Production authority, migration, real-user display, provider/channel/outbound and production rollout remain explicitly **NO-GO** regardless of future isolated status.
