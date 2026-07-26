## 1. Contract freeze

- [x] 1.1 Define canonical World/Location/Space and actor-local Knowledge.
- [x] 1.2 Define Presence, authority epoch, legacy projection and invalidation-only SSE.
- [x] 1.3 Define HomeSnapshot/MapScene/ActorRoom/Chat DTO boundaries and stale/unknown/privacy behavior.
- [x] 1.4 Define move/observe/rest/no_action and zero-paid shadow policy.
- [x] 1.5 Expand S2-AS-001..003, AE-001, CR-001, EO-001 and AB-001..006 with commands and thresholds.

## 2. Implementation (not part of this change handoff)

- [ ] 2.1 Implement isolated schemas/repositories/DTO projectors and pure affordance engine.
- [ ] 2.2 Implement the frozen acceptance runner, fixtures and two-process Mongo tests.
- [ ] 2.3 Obtain independent QA four-card PASS with provider cap zero.

## 3. Production (explicitly blocked)

- [ ] 3.1 Obtain separate migration, production authority, provider/channel and UI authorization; this change grants none.
