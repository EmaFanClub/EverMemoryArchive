## 1. Persistence and execution lifecycle

- [x] 1.1 Implement versioned collections/indexes and default-off switches.
- [x] 1.2 Implement transactional admission revision CAS, settlement, epoch/attempt fencing, Goal/Proposal/Episode rules.
- [x] 1.3 Implement durable claim leases, heartbeat, bounded pre-dispatch retry, stale settlement fencing, and delivery-unknown terminal recovery.

## 2. Migration

- [x] 2.1 Implement bounded dry-run/apply/replay migration and CLI.
- [x] 2.2 Bind migration to actor-1 Owner/revision eligibility and prove actor 2/3 zero authority effect.

## 3. Server and controller

- [x] 3.1 Compose the repository with DBService's existing MongoClient and default-off persistent/environment configuration.
- [x] 3.2 Keep create/stop failure atomic with no S3-owned second connection or worker.
- [x] 3.3 Enforce actor 1, enabled/nondeleted, Owner relation, active revision, epoch, bounded reads, Mongo rate limiting, and reason audit.

## 4. Authenticated WebUI API

- [x] 4.1 Expose bounded Goal/Proposal/committed-event/Episode reads and allowlisted mutation DTOs.
- [x] 4.2 Issue a session/origin-bound CSRF token on authenticated GET and require exact Origin/Host plus that token on POST.
- [x] 4.3 Reject missing/cross-origin/forged/other-session CSRF and actor 2/3 before controller mutation; expose no private execution data.

## 5. Verification

- [x] 5.1 Cover Server lifecycle/index rollback, controller kill/ownership/rate limits, API CSRF/DTO, 100-way admission, restart/lease/heartbeat/stale settlement, and provider/outbound zero.
- [ ] 5.2 Production restart/health and role-state comparison are operations-window work and MUST NOT run during this code-only change.

## 6. Frozen life/world domain completion

- [x] 6.1 Freeze S3 Event/Activity as sole production authority and strict one-way legacy Agenda bridge.
- [x] 6.2 Define import-state/evidence matrix and real production scope/current epoch.
- [x] 6.3 Require executor capability at admission; expose heartbeat, terminal abort and bounded startup reconciliation.
- [x] 6.4 Freeze operation-scoped home capability grant input and Activity/Receipt as-of DTO queries.
- [x] 6.5 Add additive idempotent default-dry-run forward remediation for already-migrated rows.
