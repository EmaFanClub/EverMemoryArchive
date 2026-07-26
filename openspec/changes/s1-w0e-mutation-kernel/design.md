## Context

S1 uses one existing LifeActivity to prove a grounded conversational journey. A4 already makes `LifeActivity.status` authoritative and Agenda one-way, but completion/effects use multiple conditional operations and no canonical event transaction. W0A and runtime contracts require committed-event provenance and authentic fact snapshots. W0E therefore must be established before downstream narrative work can claim that an outcome happened.

## Goals / Non-Goals

**Goals:** canonical payload hash receipts; exact replay/conflict behavior; Action CAS/fencing and unknown-result handling; transaction fail-closed; atomic aggregate/event/outbox/fact cursor; gap-safe projection; actor-local Knowledge; deterministic LifeActivity outcome events; authority epoch; bounded retry/budget; W8 zero effects; additive rollout.

**Non-Goals:** activating production authority, historical event invention, external proactive delivery, W8 joint execution, complete world/location/item authority, runtime prompt or Memory implementation, or changing existing production routes in this change.

## Decisions

1. **Receipt scope and hash.** `(realmId, worldId, idempotencyKey)` is unique. SHA-256 over RFC 8785 canonical trusted command meaning detects conflicts. Trace IDs, timestamps, and execution tokens are excluded.
2. **Two-phase durable execution.** Receipt admission precedes work; a conditional token/generation/lease claim fences attempts. The terminal aggregate result is not authoritative until the commit transaction settles the receipt.
3. **Transactions are mandatory for S1.** Existing LifeActivity plus separate receipt/event/outbox/cursor documents cannot satisfy all-or-none semantics through ordered writes. A real deployment/driver probe is required; inability to prove it leaves mutation read-only/fail-closed before model/tool work.
4. **Commit record is event-rooted.** Aggregate CAS, receipt result, ordered immutable events, world fact cursor, and projection responsibilities commit in one transaction. Unknown commit resolution reads natural keys instead of repeating work.
5. **Fact tokens bind lineage.** Tokens authenticate realm/world cursor plus epoch and authorization/privacy revision. They are server-comparable only within one lineage and support genuine W0A as-of reads.
6. **Knowledge is append-only.** Actor-local assertions cite canonical events and visibility decisions. Projection/checkpoint state is rebuildable and cannot reverse-write facts.
7. **A4 status is preserved.** `completed` becomes terminal completed; partial/rescheduled return to planned with progress/retry; non-retryable or exhausted not-achieved remains conservatively planned with auto retry disabled and needs attention unless separately cancelled. Events describe outcomes without inventing a new activity status.
8. **Dimensions remain separate.** Canonical projection outbox is not channel Outbox. Narrative and delivery failures never retry or undo domain facts.
9. **W8 rejects structurally first.** Multi-participant shapes reject before storage/admission, yielding no Activity, reservation, Agenda, receipt, event, outbox, task, provider, or tool side effect.
10. **Authority changes are CAS-controlled.** Fact-class epoch records advance through the frozen state machine. Old binaries/capabilities fail closed; rollback after new facts is stop-write plus forward repair, not old snapshot overwrite.

## Alternatives Rejected

- **Application-ordered aggregate then event writes:** a crash can leave fact and propagation inconsistent.
- **Use Agenda as the outbox:** Agenda is an execution projection and cannot become fact authority.
- **Treat model result or Memory as an event:** violates the one-way epistemic boundary.
- **Retry external timeout:** can duplicate an effect; uncertain dispatch must become `result_unknown`.
- **Embed all W0E state in current LifeActivity:** reduces transaction needs for one action but cannot provide general receipts, world cursor, actor visibility, or future multi-aggregate evolution without coupling.
- **Backfill events from legacy prose/timestamps:** fabricates provenance and completion history.

## Data and Migration

Collections and fields are additive. Unique indexes are preceded by dry-run conflict inventory. Old LifeActivity fields remain readable; generation may use A4's existing default of 1, while missing owner/world/evidence/revision is not guessed. Startup does no unbounded migration. Formal apply is a separate bounded, idempotent, default-dry-run manifest with restore rehearsal and fixed-runtime verification.

## Rollout / Rollback

Dark launch transaction probe and schemas, then isolated sandbox, production dry-run, bounded shadow projection, allowlisted non-outbound canary, and finally an explicit authority-epoch CAS. Before epoch switch, disable leaves old authority untouched. After any new-authority fact, rollback disables new writes and restores only demonstrably safe reads while forward repair drains committed outbox; it never deletes or overwrites new facts.

## Ownership

Life/world owns the new mutation-kernel module, Mongo repository, event/Knowledge projectors, and LifeActivity event adapter. DBService/driver registration, Server lifecycle, and the structured-result handoff are serialized shared integration points. Runtime owns SubjectiveExperience, Memory proposal, UserOpenLoop, NarrativeEnvelope, Context Manifest assembly, and prompts, consuming only committed fact ports. Channel and WebUI paths are out of scope.

## Risks / Trade-offs

Strict transaction and epoch checks can reduce availability, but preserve fact integrity. Comparable snapshots add cursor/retention complexity. Separate ledgers/outboxes add storage, but make replay, privacy, and operational state auditable. Legacy activities will lack canonical events until a separately approved non-inventive migration exists.
