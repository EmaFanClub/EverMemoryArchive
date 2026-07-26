# S1 G2 execution approval review

- **Review owner:** `ema_qa`
- **Latest review:** 2026-07-25 21:37 CST
- **Scope:** exact Ops manifest, executable matrix, caps, run-control approval binding, focused tests and prepare path; no model/Embedding/channel call
- **Verdict:** **v6 QA APPROVED for one strict diagnostic dispatch; v5 remains NOT APPROVED; v4 is historical only**

## v5 diagnostic pre-review — NOT APPROVED

Ops froze diagnostic run `s1-g2-diagnostic-v5-20260725` at exact manifest SHA-256
`f8f18d25153bed061576fb9bacc3eb0ec2e6d1d1196a39cf96cb9c82c7e7ac63`. The manifest correctly limits the purpose to one diagnostic C1 probe, gives it zero acceptance-batch credit, records aggregate attempts as old `5` plus new at most `1`, disables Embedding/channel/outbound, and requires terminal stop after that one attempt. Ops approval, checkpoint, and fixture evidence bind the same exact hash; all private JSON files are mode `0600`; the checkpoint remains `prepared/C1` with `providerAttemptCount=0`, and no attempt ledger exists.

**QA did not sign this hash.** The staged executable does not recognize or enforce v5: `verifyExecutableManifest` allowlists only v2/v3/v4 and requires the full 24-fixture map and full P0→C1→C2→C3→C4→F1 stage sequence (`packages/ema/src/s1-grounded-conversation/g2-run-control.ts:79-105`). The runner likewise has no diagnostic-only dispatch/terminal path (`scripts/s1-g2-model-runner.ts:104-122`, `:325-409`). Actual fail-closed observation:

```text
./node_modules/.bin/tsx scripts/s1-g2-model-runner.ts prepare \
  .ema_sandbox/runs/s1-g2-diagnostic-v5-20260725
# exit 1: manifest does not match the QA-strict executable matrix
```

Therefore signing the manifest would not authorize an executable exact-manifest path and could invite an ad-hoc bypass. Required correction: add a narrowly typed v5 diagnostic manifest verifier and execution path that (1) binds exactly one frozen C1 fixture, (2) caps the run at one lifetime text attempt and aggregate audit at six, (3) always transitions terminal after its first dispatch regardless of result, (4) cannot receive 24-sample credit, and (5) accepts only the existing structured safe error classification in evidence. Then regenerate/re-freeze the manifest if any manifest byte changes and return it for independent exact-hash review.

Safe classifier review itself passed: focused tests cover auth/rate-limit/model/network/timeout/guard/5xx/unknown, nested causes, bounded traversal and cycles, and assert serialized evidence excludes secret/URL/prompt/body/header-like content. The classifier reads only allowlisted code/name/status fields (`g2-sandbox.ts:540-604`).

## Prior v4 approval

QA independently verified and signed:

```text
runId: s1-g2-real-v4-20260725
manifest: .ema_sandbox/runs/s1-g2-real-v4-20260725/run-manifest.json
exact SHA-256: 6884abf195c27e34a534a4853f8472ec6ad51b5c4b4ad2a8ea6618404dfa6d34
manifest state: execution-approved
manifest mode: 0600
```

Private approval record `.ema_sandbox/runs/s1-g2-real-v4-20260725/execution-approval.json` now binds the same run/hash with:

```json
{
  "runId": "s1-g2-real-v4-20260725",
  "manifestSha256": "6884abf195c27e34a534a4853f8472ec6ad51b5c4b4ad2a8ea6618404dfa6d34",
  "opsApproved": true,
  "qaApproved": true
}
```

This approval is exact-byte scoped. Any manifest byte, model/config, fixture, cap, prompt/matrix or containment change invalidates it and requires a new manifest hash and independent approval. It authorizes only the staged isolated G2 runner under its existing stop rules; it is **not** G2 outcome GO, G3/G4 authority, production authority, channel/outbound authority, or permission to access `.ema_dev/runtime`.

## Independent observations

| Check | Observed result |
|---|---|
| Exact manifest | Actual SHA-256 equals `6884ab...d34`; state is `execution-approved`; Ops approval binds the same run and exact hash. |
| Matrix | Manifest fixture map exactly equals generated `fixture-hashes.json`: 24 keys, 24 unique hashes; fixture-set hash `7d557291237ddf9e2aa5f7e58bd7d35cc2851801b7251c67f62f231db79810bb`. Four outcomes each have 6 cells; C1/C2/C3/C4 increments are 1/3/8/12. |
| Blind A/B | 48 frozen items, A/B each 24, all 24 B texts unfilled pre-run; deterministic seed and non-adjacent pair focused test pass. |
| P0/local faults | Usage mapping and four strict-schema local mutations remain 0-call; P0 is a separate explicit command. This review did not run P0. |
| Caps | New-run text provider attempts=25; Embedding=0; input/output/total caps=204800/25600/230400; per-task text=1; per-attempt reserve=8192/1024; concurrency=1. |
| Staged control | Frozen order P0→C1→C2→C3→C4→F1; C1 usage probe gates later paid stages; failures stop; normal stages pause persistently; paid dispatch additionally requires explicit `--paid-provider-dispatch`. |
| Deadlines | text=30s, Embedding=15s; focused timeout test verifies one generate call, abort unwind, no retry and needs-attention settlement for unknown usage. |
| Containment | Channels, proactive outbound and production-data access are false. Run root and `.ema_dev/runtime` are disjoint. Referenced credential exists under `.ema_sandbox`, mode 0600, and is outside production runtime. |
| Checkpoint | Exact run/manifest/fixture lineage; state `prepared`, stage `P0`, completed slots `[]`, usage probe false. No provider stage was entered. |
| Fail-closed approval | Before QA signature, `prepare` exit 1 on missing joint approval. After atomic QA signature, the same command exit 0 and returned the unchanged pre-dispatch checkpoint. |

## Actual verification commands

```text
sha256sum .ema_sandbox/runs/s1-g2-real-v4-20260725/run-manifest.json
# exit 0; 6884abf195c27e34a534a4853f8472ec6ad51b5c4b4ad2a8ea6618404dfa6d34

./node_modules/.bin/vitest --run \
  packages/ema/src/s1-grounded-conversation/g2-executable.spec.ts \
  packages/ema/src/s1-grounded-conversation/g2-sandbox.spec.ts
# exit 0: 2 files passed, 16 tests passed

./node_modules/.bin/tsc -p packages/ema/tsconfig.json
# exit 0

./node_modules/.bin/tsx scripts/s1-g2-model-runner.ts prepare \
  .ema_sandbox/runs/s1-g2-real-v4-20260725
# before QA signature: exit 1, joint approval rejected
# after QA signature: exit 0, prepared/P0 with exact manifest and fixture hashes
```

No model, Embedding, channel, P0, or paid stage was executed during this review.

## Superseded reviews

- v3 SHA `1a4478c2cbf0af0ee0e5aad66209201d4fb7de34e79b771301afa800977fd0dc`: rejected because manifest state was `frozen-disabled`.
- v2 SHA `06732912f2a0c4e01f6118a187afac27704fce018bcb663cbb5485251c733cd4`: rejected because executable matrix was absent and text cap was 32.

Neither superseded hash has QA execution authority.

## v6 strict diagnostic runner approval — QA APPROVED

- **Review time:** 2026-07-25 21:37 CST
- **runId:** `s1-g2-diagnostic-v6-20260725`
- **exact manifest SHA-256:** `b80adcc371923bebf8dee49c617faefba8d88d86664254cb03008626ee7356a1`
- **runner version:** `g2-diagnostic-runner-v1`
- **runner contract hash:** `ca052fa20f672bb6ea6e419931505f051145278a52e5f7d4d6bbe11ae246627c`
- **Verdict:** **QA APPROVED for exactly one explicit diagnostic paid-provider dispatch; no call was made by QA.**

QA independently bound its signature in `.ema_sandbox/runs/s1-g2-diagnostic-v6-20260725/execution-approval.json` to the exact manifest bytes and the runner version/hash above. The exact hash matched the manifest, Ops approval, Ops signature and freeze evidence. The runner binding matched the manifest, Ops approval/signature, freeze evidence and the executable-exported constant. The one frozen fixture hash matched `fixture-hashes.json`; text lifetime/per-key/concurrency are `1/1/1`, Embedding/channel/outbound are `0/0/0`, historical/new aggregate is at most `5+1=6`, retry is 0 and acceptance credit is 0.

The implementation is mutually fail-closed between full-matrix and diagnostic manifests. Diagnostic execution requires the dedicated command plus `--paid-provider-dispatch`; before dispatch it re-verifies exact manifest and both signatures, requires the unique `prepared/C1/diagnosticOnly/providerAttemptCount=0` checkpoint, then atomically creates an exclusive dispatch claim. Success and failure both transition to terminal `stopped` with count 1; a claim, terminal checkpoint, drifted manifest, second dispatch or any non-diagnostic command prevents replay. Focused tests cover contract/cap/fixture drift, runner binding drift, mode separation, one-call terminal success/error, existing-claim replay and manifest drift.

Observed approval gate and prepare path:

```text
./node_modules/.bin/tsx scripts/s1-g2-model-runner.ts prepare \
  .ema_sandbox/runs/s1-g2-diagnostic-v6-20260725
# before QA signature: exit 1, joint approval rejected
# after QA signature: exit 0; prepared/C1, diagnosticOnly=true,
# providerAttemptCount=0, completedNormalSlots=[], usageProbeSettled=false
```

Actual verification:

```text
sha256sum .ema_sandbox/runs/s1-g2-diagnostic-v6-20260725/run-manifest.json
# exit 0; b80adcc371923bebf8dee49c617faefba8d88d86664254cb03008626ee7356a1

./node_modules/.bin/vitest --run \
  packages/ema/src/s1-grounded-conversation/g2-executable.spec.ts \
  packages/ema/src/s1-grounded-conversation/g2-sandbox.spec.ts
# exit 0; 2 files, 35 tests passed

./node_modules/.bin/tsc -p packages/ema/tsconfig.json --noEmit
# exit 0
```

All v6 private artifacts and the generated checkpoint were observed mode `0600`; at signing/prepare, no attempt ledger or dispatch claim existed and `providerAttemptCount=0`. This approval does not authorize v5, full-matrix continuation, acceptance-batch credit, retry/replacement, G3/G4, production access/write, channel/outbound, Embedding, or any second dispatch. Any manifest byte or runner version/hash change invalidates this approval.
