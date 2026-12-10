# S3 production-completion read-only baseline — 2026-07-28

Captured at `2026-07-28T19:50:48+08:00` by `ema_ops`. This is a read-only comparison baseline. No service/process was stopped or started; no actor was enabled, rebuilt, or created; no snapshot, migration, deployment, commit, push, or protected-data write was performed. Private message contents and secrets are excluded.

## Source, worktree, service, and artifact identity

- Branch: `wechat...origin/wechat [ahead 11]`.
- `HEAD`: `ae7c4bf4836454875d8d940328a637565a9143cf`; tree: `c3b4422e451bdbf22f951aa70bbf4f8d2cff6421`; subject: `feat: complete isolated S3 shared journey engineering` (2026-07-26 20:59:51 +0800).
- Before this artifact was added, `git status --porcelain` contained 101 paths: 62 modified, 2 deleted, 37 untracked, no staged changes. Tracked diff: 64 files, 5,189 insertions, 1,387 deletions. All pre-existing shared-tree changes were preserved.
- `pnpm-lock.yaml` SHA-256: `67fd95ea1c2858b44fab77d26232977163b1d5415c52eeab3a7ecdc72ea49e34`.
- All root/core/WebUI package versions report `1.0.0-beta.1`.
- `ema-webui.service` is active since 2026-07-27 20:50:24 +0800, MainPID 679620; Next PID 679694 listens only on `127.0.0.1:3000`.
- The service command is explicitly `pnpm webui -- --dev ...` → `next dev` from this shared worktree. It is therefore still a **dirty-tree Next development service**, not an immutable production artifact. A `.next/BUILD_ID` (`-8CRsSZ41VaKGv2cFrvJh`) exists with mtime 2026-07-28 18:31, but the running process uses `.next/dev`; this BUILD_ID does not identify the deployed service.

## Initialization, readiness, process, listener, and storage evidence

- `curl http://127.0.0.1:3000/api/v1beta1/initialization`: HTTP 200, `needsInitialization=false`.
- Startup journal (2026-07-27 20:50:25–30): Next `Ready in 700ms`; DB service initialized with DB `ema`, data root `.ema_dev/runtime`, Lance path `.ema_dev/runtime/lancedb`, `resetOnStart=false`; global config loaded; actors restored; actor 1 boot completed `status=awake`; scheduler/outbox started; `Server ready`.
- Mongo service is active since 2026-07-27 09:17:21 +0800, PID 8002, listening on `127.0.0.1:43237`. Exact process dbpath is `/home/letter/workspace/EverMemoryArchive/.ema_dev/runtime/mongodb`, engine `wiredTiger`, replica set `ema-single`.
- A read-only Mongo `hello` returned `setName=ema-single`, `isWritablePrimary=true`, primary/sole host `127.0.0.1:43237`.
- `lsof` showed PID 8002 alone holding `WiredTiger.lock` (`10uw`). `pgrep`/`ps` found only this mongod. No second Mongo dbpath writer exists.
- LanceDB is 428 KiB at `.ema_dev/runtime/lancedb`; latest observed manifest is version 19 (mtime 2026-07-25 23:11:30). `lsof +D` found no open Lance files at capture time. No second Lance holder/writer was observed. This proves current local holders, not distributed hosts outside this machine.

## Protected actor/config/data comparison values

### Actor identity and lifecycle

Mongo contains 3 actor documents:

| actor | name/role | owner | active revision | enabled | deleted | lifecycle |
|---|---|---:|---|---:|---:|---|
| 1 | `atori` / role 1 | user 1 | `char-dfaaf90d87f8af0a` | **false** | no | durable `actor_lifecycles.phase=awake`, timezone `Asia/Shanghai`, orderRank 0 |
| 2 | role 2 absent/tombstoned | none observed | `char-02553795c2b330d7` | false | yes | none |
| 3 | role 3 absent/tombstoned | none observed | `char-9a082ebcac7ed5f1` | false | yes | none |

Actor 1 has two published blueprint revisions; active revision remains the second revision above. `runtimeGeneration` is absent in the current actor 1 BSON document. Actor 1 `updatedAt=1785222958327` (`2026-07-28T07:15:58.327Z`).

Current in-process runtime evidence is **not awake**: journal shows runtime created and booted awake at 15:15:27–30, then `PATCH /actors/1/runtime` completed and `Actor runtime disposed` at 15:15:58. The persisted actor is disabled, so current controller semantics report offline even though the separate durable lifecycle row remains `awake`.

### Relevant configuration/readiness

- S3 config from Mongo/service startup: authority, kill-switch release, API, and mutation enabled; model/tool execution disabled; migration apply disabled; allowlist actor 1 / owner 1 / revision `char-dfaaf90d87f8af0a`; read limit 40; mutation rate 20/min.
- Default LLM and embedding configuration records are present (provider URLs/credentials omitted). Actor 1 has QQ channel configured enabled, WeChat disabled, and web search enabled; no credential values were read or recorded.
- Vector startup state is **failed**: provider `google`, model `gemini-embedding-2`, total memories 16, indexed 0, error `The model exit natural-key lifetime budget is exhausted.` Complete S3/vector readiness therefore cannot be claimed.
- S3 authority epoch row: actor 1, authorityEpoch 1, revision 0. Schema meta contract revision: `s3.life-goal-proposal-episode.v1`, schemaVersion 1.

### Counts (safe metadata only)

- Conversations 2; conversation messages 450 (contents not inspected).
- STM 71; LTM 16.
- Actor life state 1; interests 3; world places 1; world connections 0; home objects 12; web discoveries 14; place discoveries 1.
- Inbox 56 (`responded=53`, `intentionally_silent=2`, `failed=1`); outbox 39 (`accepted_by_bridge=28`, `delivered=11`). No contents inspected.
- Legacy LifeActivity 2,698 (`cancelled=2679`, `completed=3`, `planned=16`).
- S3 activities 2,698 (`completed=3`, `scheduled=2695`); receipts 0; committed events 0; goals 0; proposals 0; shared episodes 0.
- Migration checkpoint 1; S3 API audit rows 5. Actor 2/3 have no grouped effects in the listed actor-scoped stores.

## Atori disabled/awake inconsistency: observed cause assessment

Observed sequence and code support this narrow conclusion:

1. At 15:15:27 a runtime PATCH created actor 1, and boot completed awake at 15:15:30.
2. At 15:15:58 another runtime PATCH persisted disabled state and disposed the runtime.
3. The actor row is now `enabled=false`, while the independent lifecycle row is still `phase=awake` with an earlier update time.
4. Current `RuntimeController.disable()` persists the actor enable fence, fences S3, unloads runtime, and removes channels, but contains no actor-lifecycle update. `ActorRegistry.restoreAll()` filters on `actor.enabled`, so a fresh boot would not restore actor 1 despite the stale awake lifecycle row.

Likely root cause, limited to observed code/data/logs: **actor administrative enablement/runtime residency and sleep/wake lifecycle are separate persisted authorities, and the disable path does not project an offline/disabled state into `actor_lifecycles`; therefore the lifecycle row remains awake after a successful disable.** The present runtime itself is disposed/offline; “awake” is a stale durable lifecycle value, not proof of a currently resident actor. Logs do not identify who/what issued the PATCHes, so attribution is not possible. No remediation was attempted.

## Commands and limitations

Representative exact read-only commands used:

```sh
git status --short --branch
git status --porcelain=v2
git diff --stat; git diff --cached --stat
git rev-parse HEAD HEAD^{tree}; git worktree list --porcelain
systemctl --user status ema-webui.service --no-pager -l
systemctl --user cat ema-webui.service --no-pager
systemctl --user status ema-mongodb.service --no-pager -l
ss -ltnp
ps -eo pid,ppid,lstart,etime,user,args --sort=pid
lsof .ema_dev/runtime/mongodb/WiredTiger.lock
lsof +D .ema_dev/runtime/lancedb
journalctl --user -u ema-webui.service ...
curl -sS http://127.0.0.1:3000/api/v1beta1/initialization
# Node MongoClient read-only find/count/aggregate and hello queries against db ema
```

- Bearer-header probing of `/actors` returned unauthorized because WebUI authentication is cookie-based; actor evidence therefore comes from direct read-only Mongo queries and service logs, not an authenticated actor-list API response.
- No authenticated S3 mutation or journey read was issued, because this baseline was strictly non-writing and no login cookie was available without a state-changing auth flow.
- A process-level dev server can hot-compile shared-tree changes; there is no immutable source/artifact identity for the currently served code. G5 remains unmet.
- No snapshot was taken. Any later maintenance, consistent snapshot requiring stopped/quiesced writes, migration/remediation, actor repair, service stop/restart, or deployment requires **explicit user authorization** and an owner-controlled mechanism. It must also preserve the fixed data root and prevent a second writer.
