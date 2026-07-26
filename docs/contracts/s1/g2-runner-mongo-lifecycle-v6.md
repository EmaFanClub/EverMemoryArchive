# S1 G2 runner containment and immutable binding contract v6

**Status:** active preparation contract for the unapproved `g2-full-matrix-runner-v7` / `s1-g2-full-matrix-v14-20260726` lineage. It grants no provider execution authority.

1. Full-matrix v2/v3/v4/v7/v8/v11/v12/v13 and runner contracts through v6 are superseded and fail closed. No approval or evidence transfers to v14.
2. The canonical run directory MUST resolve strictly beneath the repository's canonical `.ema_sandbox/runs`; the root itself, symlink escapes, protected paths, and `.ema_dev/runtime` ancestors or descendants are rejected.
3. `credentialRef` MUST be an unfragmented relative `file:` reference resolving to a regular file strictly beneath canonical runDir. Absolute paths, traversal, missing files, directories, and symlink escapes are rejected before provider construction.
4. Every G2 run owns only `<runDir>/mongodb`. Persistent admission and budget state survive stage exit, while port, replica-set, runtime-record, and stage-owner conflicts fail closed.
5. The runner binding is an explicit closed list covering runner/lifecycle, grounded service and schemas, LLM client/model/guard/retry/schema/utils, config/admission storage, `packages/ema/package.json`, exact `pnpm-lock.yaml`, this lifecycle contract, and the quality rubric. Missing, extra, path-invalid, or byte-drifted material rejects preparation.
6. Manifest schema version is exactly 14. Preparation and execution both require exact manifest bytes plus fresh Ops and QA signatures bound to runner v7/hash; no default CLI action bypasses approval.
7. Named-tool forcing is admitted only for a model route whose registry explicitly declares `agenthub_gpt_responses_allowed_tools`. GPT Responses via AgentHub `gpt-5.5` is supported; every unproven route fails before shared-guard/provider admission.
8. The model is instructed to submit tool arguments, not free-form JSON. Local acceptance and deterministic fallback remain governed by `grounded-mutual-conversation.md`.
9. Changes to any bound behavior, dependency, containment, capability, schema, parser, fallback, lifecycle, or run control require another fresh lineage and independent approvals.
