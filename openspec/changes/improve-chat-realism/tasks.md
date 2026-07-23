## 1. Persistence and domain services

- [x] 1.1 Add blueprint, relationship, conversation state, and attention entity/repository types with backward-compatible optional actor/conversation fields.
- [x] 1.2 Implement Mongo character and relationship repositories, conversation state/attention atomic updates, indices, exports, DBService wiring, and snapshot coverage.
- [x] 1.3 Implement deterministic CharacterCompiler and CharacterService validation, idempotent legacy migration, publishing, and valid-revision fallback.
- [x] 1.4 Implement RelationshipService high-confidence event capture, bounded relationship state, and person identity isolation.
- [x] 1.5 Implement ConversationContinuityService state updates, prompt formatting, attention reset, and bounded focus backoff.

## 2. Runtime integration

- [x] 2.1 Wire realism services into Server without restart-only initialization or destructive migration.
- [x] 2.2 Compile a blueprint during actor creation and publish new revisions when training updates the role.
- [x] 2.3 Inject identity, dialogue, relationship, conversation state, and Conversation Act guidance into foreground/background prompts; remove empty `None.` identity fallback.
- [x] 2.4 Capture important relationship evidence and update conversation/attention state in ActorWorker message and response handling.
- [x] 2.5 Make focus scheduling use persisted adaptive intervals and reset on new user input without modifying unrelated schedules.
- [x] 2.6 Initialize life interests from character life seeds while preserving existing actor interests.

## 3. Tests and verification

- [x] 3.1 Add repository tests for immutable revisions, fallback, event idempotency, person isolation, conversation updates, indices, and snapshot round trips.
- [x] 3.2 Add character/compiler tests for identity persistence, legacy migration, role updates, unknown fact handling, and restart-like service recreation.
- [x] 3.3 Add prompt/runtime tests proving foreground/background identity injection, relationship/conversation context, immediate capture, and no empty identity fallback.
- [x] 3.4 Add scheduler tests for exponential focus backoff, user-message reset, and unrelated schedule isolation.
- [x] 3.5 Add life tests for blueprint interest seeds and no overwrite of existing interests.
- [x] 3.6 Run formatter, OpenSpec validation, core build/typecheck and focused/full tests; review acceptance criteria, diff, and worktree status without restarting live services.
