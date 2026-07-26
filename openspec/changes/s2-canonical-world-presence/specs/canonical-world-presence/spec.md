## ADDED Requirements

### Requirement: Canonical world and actor-local epistemics

EMA SHALL keep exactly one stable canonical World record per realm/owner, SHALL scope Location/Space to it, and SHALL derive actor-local Knowledge only from authorized committed Event lineage.

#### Scenario: Two actors know different things
- **WHEN** one canonical Event is visible to actor A but not actor B
- **THEN** the Event remains one authority copy, A may receive an actor-local assertion, and B receives unknown without existence or count leakage

#### Scenario: Suspended canonical world
- **WHEN** ensure is called for a suspended or archived canonical world
- **THEN** it fails closed and does not create a replacement world

### Requirement: Presence is sole location authority

EMA SHALL keep at most one active Presence per world/actor and SHALL commit movement only with current epoch, snapshot, revision CAS, receipt fencing and one canonical Event.

#### Scenario: Concurrent move
- **WHEN** two processes move from the same Presence revision to different destinations
- **THEN** exactly one commits and replay, loser and stale worker create no duplicate effect

#### Scenario: Legacy location
- **WHEN** a consumer reads currentLocation after the authority switch
- **THEN** it receives only an epoch-tagged one-way Presence projection and cannot write authority through it

### Requirement: Authorized consistent surfaces

EMA SHALL construct HomeSnapshot, MapScene, ActorRoom and Chat grounding DTOs from one trusted fact envelope and SHALL preserve privacy and epistemic class.

#### Scenario: Projection lag
- **WHEN** a surface cannot prove the requested fact token
- **THEN** it returns neutral stale or unknown and does not mix latest facts with the old token

#### Scenario: Chat before movement commit
- **WHEN** narrative proposes a destination before Presence commits
- **THEN** Chat treats it as proposal and cannot state that the actor arrived

### Requirement: SSE is invalidation only

EMA SHALL send only bounded authorized invalidation metadata over SSE; gaps SHALL discard incremental state and require a newly authorized full refetch.

#### Scenario: Private Presence invalidation
- **WHEN** a private Presence revision invalidates a surface
- **THEN** SSE contains no location, label, prose, Knowledge value or private DTO body

### Requirement: Affordance preserves legal agency

EMA SHALL compute at most eight deterministic opportunities from actor-authorized snapshots, including meaningful move/observe/rest/no_action where legal, without selecting or ranking a life for the actor.

#### Scenario: Unknown private destination
- **WHEN** model text names an unknown, private, closed or unreachable destination
- **THEN** it is outside the allowed set and creates no Presence, Activity, Event or responsibility

#### Scenario: Typical choice width
- **WHEN** a typical frozen S2 snapshot is evaluated
- **THEN** it has at least two behaviorally meaningful legal choices and explicit rest and no_action, while a single effective action receives no agency credit

### Requirement: Shadow has zero paid and authority effects

EMA SHALL accept only synthetic proposal adapters during S2 shadow and SHALL cap text, Embedding, classifier, evaluator, tool and channel attempts at zero.

#### Scenario: Maintenance paths
- **WHEN** boot, wake, midnight, reconcile, replay or projection rebuild runs
- **THEN** provider attempts remain zero and no shadow trace commits Activity, Presence, Event, Agenda, reservation or Outbox
