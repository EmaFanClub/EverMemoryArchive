# S3 production Mongo authority runbook

No switch implies authority. Runtime/server must construct `MongoS3LifeGoalRepository` explicitly and enable all applicable flags; defaults are fail-closed.

1. Use an empty isolated replica-set fixture first. Run dry-run (default): `tsx scripts/s3-mongo-migrate.ts --uri=... --db=... --revision=<exact-active-revision> --allowed-actor=1`.
2. Review counts/checkpoint and snapshot the production database through approved operations.
3. Apply requires `--apply` plus `EMA_S3_AUTHORITY_ENABLED=true`, `EMA_S3_KILL_SWITCH_RELEASED=true`, and `EMA_S3_MIGRATION_APPLY_ENABLED=true`.
4. Re-run dry-run/apply until `sourceMatched=0`; each run is a bounded batch. Never use `drop` or `deleteMany`.
5. Runtime API: register scope, admit, claim execution, commit outcome, and project episode. Call `assertModelToolExecutionAllowed(adapterId)` before any model/tool boundary. Kill by clearing either authority or kill-switch-release flag and restarting through normal operations.

The script is not wired to `.ema_dev/runtime`, providers, channels, Agenda, or Server.

Before any source, target, or checkpoint scan, migrate, remediation, and verifier preflight read and positively prove the same immutable eligibility facts: actor 1 is enabled with no `deletedAt`; actor 1 has exactly one owner relation and it is user 1; the actor active revision exactly equals the requested published revision; the configured allowlist is exactly actor 1; and the `default` / `ema-default` authority epoch exists (and equals the remediation epoch when supplied). Failure emits no success report and performs no S3 write. Apply re-proves the identical fact hash inside its transaction and persists that hash in the checkpoint; an eligibility change between preflight and transaction aborts before authority/checkpoint writes. Actor 2/3 remain excluded by a positive actor-1 query. `--allowed-actor=1` (or `EMA_S3_ALLOWED_ACTOR_ID=1`) is mandatory and does not itself authorize apply.

## Empty isolated recovery drill (collision fix v2)

The only legal deduplication is replay of the same physical source `_id`. Duplicate or missing legacy `id`, `activityId`, and `aggregateId` do **not** collapse rows. Invalid/missing `actorId` fails apply; it is not silently filtered. Therefore a 2695-row valid source fixture has expected target cardinality **2695**.

Run against a disposable, empty replica-set database only (never the production DB):

```bash
export DRILL_URI='mongodb://127.0.0.1:<isolated-port>/?replicaSet=<isolated-rs>'
export DRILL_DB='ema_s3_migration_drill_v2'

# Default dry-run; confirm invalidScopeRecords=0 and deduplicationPolicy.
corepack pnpm exec tsx scripts/s3-mongo-migrate.ts \
  --uri="$DRILL_URI" --db="$DRILL_DB" --source=life_activities --batch-size=900 \
  --revision="$DRILL_ACTIVE_REVISION" --allowed-actor=1

# Apply three batches for 2695 source rows, then one replay/no-work pass.
for pass in 1 2 3 4; do
  EMA_S3_AUTHORITY_ENABLED=true \
  EMA_S3_KILL_SWITCH_RELEASED=true \
  EMA_S3_MIGRATION_APPLY_ENABLED=true \
  corepack pnpm exec tsx scripts/s3-mongo-migrate.ts \
    --uri="$DRILL_URI" --db="$DRILL_DB" --source=life_activities \
    --batch-size=900 --revision="$DRILL_ACTIVE_REVISION" --allowed-actor=1 --apply
done

# Required assertion (repository-provided verifier; exits 2 on mismatch).
corepack pnpm exec tsx scripts/s3-mongo-verify.ts \
  --uri="$DRILL_URI" --db="$DRILL_DB" --source=life_activities \
  --revision="$DRILL_ACTIVE_REVISION" --allowed-actor=1 --expected-eligible=2695 \
  --expected-unrelated-hash="$DRILL_UNRELATED_HASH_BEFORE"
```

The fourth apply must report `sourceMatched=0`; target remains 2695. Run `s3-mongo-verify.ts` before apply to capture `unrelatedStateHash`, then export it as `DRILL_UNRELATED_HASH_BEFORE`; after replay require exact equality. The normalized hash covers unrelated documents and index definitions (excluding server-generated `v`/`ns`) and excludes only versioned S3 collections. The verifier separately reports total source, eligible actor-1 source, out-of-scope source, per-S3-collection actor-2/3 effects, and requires actor-2/3 effect total zero. Do not reuse a v1 checkpoint or a non-empty failed target: create a fresh empty isolated drill database. This procedure grants no production apply authorization.

The commands above are intentionally run from the repository root. Both scripts resolve the existing `mongodb` dependency relative to `packages/ema/package.json` via `createRequire`; no root dependency or duplicate lockfile entry is required. Verifier actor paths are schema-specific: committed events use `event.actorId`, migration checkpoints use `eligibility.actorId`, and directly scoped collections use `actorId`. A tampered actor-2 committed-event envelope must make the verifier exit `2` with `actor23Effects.events > 0`.
