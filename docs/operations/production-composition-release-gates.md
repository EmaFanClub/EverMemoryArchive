# Production composition and release gates

Status: active  
Owner: `ema_leader`  
Applies to: every EMA change that alters a production domain path, composition root, persistence schema, provider/tool exit, scheduler, or user-facing command.

## Problem this gate prevents

A module can satisfy its local contract while the shipped process never constructs it, constructs an incompatible adapter, leaves a second writer authoritative, admits work without an executor, or deploys different source than was tested. Unit and module integration success is therefore necessary but is not release evidence.

## Canonical production composition manifest

Every affected production path must have one reviewable manifest in its contract or release evidence. The manifest names, in execution order:

1. public or scheduled entry point;
2. authorization, feature/kill switches, actor allowlist, current authority epoch, and readiness predicates;
3. policy/model exit and the persistent provider-attempt budget key;
4. command/envelope compiler;
5. canonical authority repository and compatibility projections;
6. receipt claim, lease, heartbeat, fencing, abort, reconciliation, and terminal retry bound;
7. real host capability/tool and durable evidence identity;
8. outcome/event/goal commit boundary;
9. durable episode, read, STM, LTM, and embedding projections;
10. API/SSE/UI readers and their consistency semantics;
11. the exact server composition root that constructs and starts each component.

Each edge has one owning team. A compatibility store may project canonical state, but it cannot independently admit or settle the same work. A release that changes an edge must update its contract and manifest in the same phase.

For S3, the canonical chain is:

`Actor Policy choice → Intent/ActionEnvelope → Activity/Receipt → fenced execution + heartbeat → evidence-bound Outcome → committed Event → Goal progress → Episode/read/memory projections`.

S3 Activity/Event/Receipt storage is authoritative. Legacy daily planning and Agenda are compatibility and trigger adapters only; they must not become a second activity authority.

The shipped S3 composition root is `Server.create()/start()`: it constructs the Mongo authority repository and bounded reconciliation before `AgendaScheduler`, routes `actor_background` through the production selector and immutable provider-attempt authorization, compiles the intent/envelope, claims and heartbeats a generation-fenced receipt, executes through `Agent` and the scoped `home-navigation-skill`, commits evidence-bound outcome/Event/Goal state, and starts the durable episode/legacy/STM/LTM projection worker. Actor administrative disable advances the persisted runtime generation; receipt tokens, capability grants, settlements, and live projections are valid only for that captured generation. Canonical committed facts remain readable, while stale-generation live responsibilities terminalize rather than replay after restart or re-enable.

## Required gates

A production-affecting phase advances only when all applicable gates pass in this order.

### G1 — Contract and semantic migration

- Define authority, scope, epoch, provenance, idempotency, fencing, finite retry, and terminal-state semantics before implementation approval.
- Migration tests verify meaning, not only row counts: every source status maps to an explicit executable or terminal destination.
- Apply tooling is forward-only, idempotent, defaults to dry-run, has an immutable actor/owner/revision/scope predicate, and proves unrelated records unchanged.
- Previously incorrect rows are superseded/archive-linked, never hidden by deletion or by creating a replacement actor.

### G2 — Composition-root reachability

- A test constructs the real `Server` composition root with production adapters and proves every manifest node is reachable.
- The readiness matrix is table-tested. Admission must be impossible unless authority, actor release, executor readiness, model/tool permission, provider budget, current epoch, and kill switch agree.
- Static module imports or directly constructed repositories do not satisfy this gate.
- Startup failure and shutdown are tested for rollback, concurrency safety, and no orphan workers.

### G3 — Actual-route end to end

At least one deterministic E2E must traverse the actual production route, not call internal settlement helpers or forge observations. It must prove:

- real policy selector/provider hook (with a controlled provider fixture);
- immutable budget identity across choice and execution, counting low-level provider attempts;
- intent/envelope admission, receipt claim, heartbeat, and fenced execution;
- a real scoped host capability such as bake/garden/clean and its append-only action/evidence record;
- evidence-bound outcome, committed event, goal progress, and durable projection;
- restart/reconciliation and stale-token rejection;
- non-action choice with zero receipt/tool/provider-execution effect.

Fault injection must include provider retry/timeout, crash at a commit boundary, 100+ backlog, two-instance contention, lease expiry, and projection adapter failure. The test must assert a computable upper bound, not merely eventual success.

### G4 — Full verification

- Focused contract/composition/fault tests pass.
- Core and Web full suites pass; reliability-sensitive core suites pass twice from clean test processes.
- Core and Web production builds, lint, docs governance, OpenSpec validation, and `git diff --check` pass.
- Independent `ema_qa` reports P0=0 and P1=0. Full-suite green cannot waive a design finding.
- QA findings and their closure evidence are retained. Six failed reviews stop the work item for escalation.

### G5 — Immutable artifact and protected-data rollout

- G5 admission requires a verified isolated Sandbox snapshot-restore rehearsal (restoring a protected-data snapshot into an isolated Sandbox run without touching `.ema_dev/runtime`) and independent `ema_qa` sign-off with P0=0 and P1=0.
- Record Git tree/commit, lockfile hash, build command, build output hash or immutable artifact identifier, configuration schema revision, migration revision, and composition-manifest revision.
- Production runs the tested `next build`/`next start` artifact; a dirty-tree `next dev` process is prohibited as a release target.
- Before data change, Ops captures an owner-controlled, stopped-write/consistent recoverable snapshot and a baseline of actor IDs/count, active revision, owner binding, enabled/deleted state, lifecycle, relevant configuration, memory/world state, Mongo dbpath, and authority counts/statuses.
- Never delete, rebuild, overwrite, or switch `.ema_dev/runtime`. Never run two writers against its Mongo dbpath.
- Migration/remediation tools must default to dry-run and remain forward-only and idempotent; apply remediation only after dry-run semantic diff is reviewed and provider/executor/readiness gates are healthy.
- Stop or restart only through an authorized owner-controlled mechanism; an agent cannot kill a process it did not start.

### G6 — Real-service release proof

Against the deployed immutable artifact and original actor/data:

- initialization is complete and service ready;
- actor count, ID, name, owner, revision, enabled/deleted state, persona/schedule/configuration, conversations, memory, world state, and `.ema_dev/runtime/mongodb` dbpath match baseline;
- authenticated production S3 read and mutation boundaries behave as contracted;
- the released actor completes the actual Activity/Receipt/tool/evidence/Event/Goal/Episode/read/memory path;
- SSE reconnect/resync and bounded consistency are observed;
- no actor outside the allowlist and no stale epoch receives effects;
- provider attempt, receipt retry, lease expiry, needs-attention, projection lag/failure, and compatibility-projection metrics remain within declared bounds.

Record timestamps, IDs, HTTP/status evidence, database counts, artifact identity, and logs sufficient to reproduce the conclusion. Do not claim any check that was not observed.

## Pull request and phase checklist

Every production-affecting review answers these yes/no questions:

- Is there exactly one authority and one named compatibility direction?
- Is the changed module reachable from the shipped composition root?
- Can any public/scheduled route admit work when no executor is ready?
- Does an E2E use the real provider hook and real tool/capability rather than helper-forged evidence?
- Are provider attempts, retries, crashes, backlog, and projection retries persistently bounded?
- Does migration prove status/scope/epoch semantics and unrelated-record invariance?
- Are public timestamps and evidence established by trusted server/storage time?
- Is the artifact immutable and identical to what passed the gates?
- Is there a protected-data baseline, recoverable snapshot, and post-deploy comparison?
- Has independent QA reached P0=0/P1=0?

Any “no” is a release blocker unless the gate is demonstrably not applicable and the reviewer records why.

## Observability and ownership

Runtime dashboards/alerts must separate admission, claim, provider low-level attempts, tool effects, settlement, projection, and read freshness. Include actor/scope/epoch and natural-key dimensions without secrets or private content. Alert on admission-without-executor, stale epoch effects, attempt-budget exhaustion, unknown delivery, repeated needs-attention, projection backlog/lease expiry, authority divergence, and artifact/config drift.

The domain owner maintains contracts and semantic tests; Runtime owns model/tool/provider accounting; Life/World owns authority, execution, reconciliation, and projections; WebUI owns public DTO/CSRF/SSE semantics; Ops owns immutable deployment and protected-data evidence; QA independently owns release verdict. The project lead verifies cross-module composition and may not substitute subteam reports for observed release evidence.
