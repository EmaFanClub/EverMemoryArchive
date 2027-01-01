# EverMemoryArchive Architecture & Governance Specification

This document defines the behavior that EMA must preserve. Review interfaces against that behavior, not against the current package or process layout.

## Actor and World

**Design contract (G-1, `[Not in RFC]`).** An Actor is the continuing subject of experience and choice. A World maintains observable facts, validates requested actions and establishes their consequences. A user interface presents information; a transport carries it. Neither is itself a World.

1. **One lived history per Actor.** The Actor carries experiences, concerns and unfinished actions across conversations and time alone. Recall can be selective, but a change of listener, channel or input source must not partition memory. If security requires that the Actor itself cannot know both sides, use separate Actors.
2. **One origin, one reception.** Distinguish conversations by origin, channel and participants. Managing an Actor is not addressing it. Preserve each event's identity, time and speaker or cause. The Actor must receive each addressed message once. Batching, relaying, retrying or indexing must not create another message or change its origin. Verify acceptance and delivery separately.
3. **One foreground, two reasons to think.** Addressed speech enters the foreground without having to qualify as a noteworthy background event. Perception retains witnessed changes. Attention decides whether and when they warrant an observation, and schedules regular observations as activities progress, even in solitude. Conversation and observation enter the same Actor Session, one turn at a time. An observation is not a message from a user.
4. **The Actor decides; the World verifies.** The Actor may speak, request an action, continue an activity or remain silent. A reply belongs to the original conversation. Knowing whom to address does not grant permission to disclose, act or send. Check each permission separately. The responsible World verifies the target and current conditions, then advances authorized actions even between turns.
5. **Archive what happened.** Preserve input provenance and link each outcome to its request. A turn can finish silently. The World confirms action start and completion separately; a channel confirms a send, and a viewer confirms display. No one receipt proves the others. An unknown outcome is not permission to retry. Results can inform later perception and recall without becoming new requests.
6. **The user invokes the Teacher.** The Teacher is the assistant helping the user operate EMA, not an Actor, a World or a resident service. When present, the Teacher should be able to observe the Actor’s [private expression (OS)](../docs/reference/actor.md#任务与回复) during the turn, even without speech or a saved note. A turn need not contain text. Observation neither requires [retention](../docs/reference/memory.md#角色的私有表达) nor exposes hidden model reasoning.

**Review example.** A visitor sends “Wait for me” twice. Those are two messages even in the same channel. Retrying either delivery must not create a third. Turning up the lamp changes the scene without sending a message. If a group asks whether the Actor is free, the Actor can consider the request without revealing it to the group.

## Reading this specification

[EMA Reference](../docs/reference/README.md) explains this contract and distinguishes it from the current implementation. It does not define additional invariants. Update its [runtime guides](../docs/reference/maintain.md) alongside changes to startup, ownership, turn commits, or retirement of old paths. For cross-system changes, use the [EMA system review skill](../.agents/skills/ema-system-review/SKILL.md) to trace a user scenario to the component that confirms the outcome.

- **Algorithmic and protocol invariants live in `rfcs/`** and are **cited, not duplicated**, here. When this document and a ratified RFC disagree, the RFC wins.
- **VIL lives in the sibling repository** `../ema-specs/specs/` (relative to the repository root). Start with `main.vil` and `arch.vil`; see `life.vil` for the historical Life model and `impl-binds/index.vil` for implementation bindings. A binding does not mean a capability is enabled.
- Any **non-trivial rule not yet specified in an RFC** is explicitly marked **`[Not in RFC]`** together with its **necessity**, **enforcement mechanism**, and whether it should be promoted into a future RFC.

---

## 1. Invariants cited from RFCs

The [RFC index](../rfcs/README.md) records the status of each document. Citing a draft or a proposal under review does not ratify it or override the Actor and World contract.

| Domain                                       | Source RFC                                                            | Authoritative Invariants / Contracts                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worlds, Actors, Router & Transactional Input | [RFC-0001](../rfcs/RFC-0001-ema-worlds-and-actors.md)                 | `world-interface-purity`, `uniform-world-addressability`, `transactional-input-atomicity`, `authenticated-actor-interaction`                                      |
| Social Media Channel Primitives              | [RFC-0002](../rfcs/RFC-0002-social-media-channel.md)                  | `world-state-not-agent-memory`, `read-through-offline-reproducibility`, `anchored-temporal-perception`, `hierarchical-action-introspectability`                   |
| Training Meta-Theory & Coupled State         | [RFC-0003](../rfcs/RFC-0003-ema-training-meta-theory.md)              | `latent-os-mediation`, `teacher-forced-trajectory-grounding`, `coupled-state-vector-propagation`, `reflective-compression-evaluability`                           |
| In-Context Memory Index & Latent OS          | [RFC-0004](../rfcs/RFC-0004-in-context-memory-index-and-os.md)        | `non-mind-reading-perspective-boundary`, `explicit-latent-os-and-action-framing`, `single-source-prefix-canonicality`, `first-person-episodic-reconstructibility` |
| Script-to-Persona Training                   | [RFC-0005](../rfcs/RFC-0005-script-to-persona-memory-training.md)     | `causal-turn-bundle-isolation`, `anchor-preserving-contextual-modulation`, `anti-verbatim-quote-regularization`, `verified-monotonic-window-commit`               |
| Hierarchical Memory Compaction               | [RFC-0006](../rfcs/RFC-0006-memory-compaction.md)                     | `reflective-self-healing-before-commit`, `lossless-cold-archive-reachability`, `cursor-monotonic-idempotence`, `bounded-hot-context-footprint`                    |
| Dreaming & Background Consolidation          | [RFC-0007](../rfcs/RFC-0007-dreaming-and-background-consolidation.md) | `foreground-route-session-non-blocking`, `immutable-anchor-personality-lock`, `hindsight-target-grounding`, `dual-gate-replay-and-anchor-commit`                  |
| Data Layout, Explicit TOML Config & Sandbox  | [RFC-0008](../rfcs/RFC-0008-ema-data-and-config.md)                   | ``2.1` No implicit `process.env.*` / Panic-First fail-fast semantics; ``3.1` Workspace never stores memory or world state (dual-whitelist sandbox)                |
| Unified Memory Model & Hard Feasibility      | [RFC-0009](../rfcs/RFC-0009-memory-model.md)                          | `causal-and-blind-evaluation`, `optional-weight-deterministic-default`, `hard-boundaries-outside-soft-weights`, `implementation-agnostic-model-contract`          |

> **Draft, not a new authorization:** [RFC-0010 — Multi-Agent Coordination Protocol: One Actor, Inference Budgets and Response Latency](../rfcs/RFC-0010-shared-identity.md) proposes `one-accountable-subject`, `provenance-before-inference` `bounded-dissent` and `no-inference-barrier`. Read with G-1 and G-2.

> Note: [RFC-0008](../rfcs/RFC-0008-ema-data-and-config.md) currently documents its core rules under ``2.1` and ``3.1` rather than a formal `## Invariants` section; promoting them into named invariants in a future RFC-0008 revision is recommended.

---

## 2. Monorepo Package Topology

| Package                                                              | Role                                                                                                                                       | Dependency Direction                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [`packages/ema`](../packages/ema/package.json) (`@prism-shadow/EverMemoryArchive`) | [Application entry](../packages/ema/src/main.ts) and a separate [`ema` CLI](../packages/ema/src/cli/bin.ts) | The plugin builds in the application. Only the command ships in the npm package; no library exports. |
| [`packages/ema-world`](../packages/ema-world/src/index.ts) | World contracts including [caller identity](../packages/ema-world/src/interfaces.ts), input facts, Hub, access, actions and scene observations | Independent of Actor and plugins; browser clients use [`./scene`](../packages/ema-world/src/scene.ts) |
| [`packages/ema-cognition`](../packages/ema-cognition/src/) | [Inbox](../packages/ema-cognition/src/input-batcher.ts), [current activity](../packages/ema-cognition/src/context-perception.ts), [attention](../packages/ema-cognition/src/attention.ts), input formatting, attachments and voice processing | Receives World facts, reads [committed turns](../packages/ema-cognition/src/evidence.ts) and owns the [preview worker](../packages/ema-cognition/src/media-preview-worker.ts) |
| [`packages/ema-actor`](../packages/ema-actor/src/world.ts) | Receive messages and [observations](../packages/ema-actor/src/observation.ts) in one [session](../packages/ema-actor/src/session.ts); validate [tool calls](../packages/ema-actor/src/mcp.ts) and send [actions](../packages/ema-actor/src/actions.ts) | [The host](../packages/ema/src/actors/actor-context.ts) supplies permissions, transport and storage access |
| [`packages/ema-transcript`](../packages/ema-transcript/package.json) | [Read](../packages/ema-transcript/src/reader.ts) and [store](../packages/ema-transcript/src/store.ts) conversations, receipts and session progress | The first confirmed foreground post can establish the archive start before the turn succeeds |
| [`packages/ema-action`](../packages/ema-action/src/index.ts) | Resolve `post` and `act`, check [delivery limits](../packages/ema-action/src/delivery-store.ts) and receipts | Grants no permissions. Notebook and sticker tools have separate entries |
| [`packages/ema-action-motion`](../packages/ema-action-motion/src/index.ts) | 3D poses, expression timing and contact motion | Browser-safe; independent of Actor and model calls |
| [`packages/ema-memory`](../packages/ema-memory/src/index.ts) | [Select dialogue](../packages/ema-memory/src/turn.ts), recall, [associate](../packages/ema-memory/src/association.ts) and maintain scene archives and indexes | The [host](../packages/ema/src/actors/session-memory.ts) authorizes archive access and supplies the model connection; conversations can continue [without recall](../docs/reference/memory.md#替换角色记忆) |
| [`packages/ema-persona`](../packages/ema-persona/src/index.ts) | Persona prompts, state, synchronization and [online consolidation](../packages/ema-persona/src/dreaming/micro-dream.ts) | Uses memory helpers and Penguin model clients, not the training loop |
| [`packages/ema-training`](../packages/ema-training/src/index.ts) | Script datasets, training, evaluation and review | Uses persona and memory types; [`ema dream`](../packages/ema-training/src/dreamer.ts) is separate from online consolidation |
| [`packages/ema-core`](../packages/ema-core/src/config.ts) | Configuration source, route key, [read-only file snapshots](../packages/ema-core/src/snapshot.ts) and [terminal module type](../packages/ema-core/src/cli.ts) | Private helpers; no domain settings or plugin loading |
| [`packages/ema-budget`](../packages/ema-budget/src/index.ts) | Pricing policy, reservations and settlement | [Local time](../packages/ema-budget/src/local-clock.ts) can be used without opening a ledger |
| [`packages/ema-penguin`](../packages/ema-penguin/src/index.ts) | Penguin transport and usage, WorldHub assembly, [observation clock](../packages/ema-penguin/src/observation.ts) and [checkpoint lease](../packages/ema-penguin/src/runtime-lease.ts) | [Loads](../packages/ema-penguin/src/project.ts) and [updates](../packages/ema-penguin/src/project-write.ts) one external TOML file; each domain parses its own fields |
| [`plugins/use-ema`](../plugins/use-ema/src/index.ts) (`@penguinharness/use-ema`) | Penguin integration: project, installed contributions, authenticated HTTP, MCP, commands and skills | Starts EMA in the host process, without requiring Studio |
| `plugins/ema-studio` (`@penguinharness/ema-studio`)                 | Optional Studio workbench, UI controllers and onboarding card | Declares a one-way plugin dependency on `use-ema`; no independent Actor or World |
| `plugins/ema-world-room` (`@penguinharness/ema-world-room`)         | Room workbench, local scenes and paired visits | Contributes a launch binding to `use-ema`; does not own the dwelling |
| `plugins/ema-world-room-hd0` (`@penguinharness/ema-world-room-hd0`) | HD0 dwelling, physical actions and receipts | Contributes `hd0` to `UseEmaPlugin.worlds`; exports `/acquire` for local scene files |
| `plugins/ema-world-real` (`@penguinharness/ema-world-real`) | Read-only local time, weather and outdoor conditions | Contributes `real`; access to each field requires authorization |
| [`plugins/ema-world-vrc`](../plugins/ema-world-vrc/src/index.ts) | Local VRChat desktop controls and optional presence | User-confirmed local launch is separate from the read-only `vrc` World route |
| [`plugins/ema-world-qqbot`](../plugins/ema-world-qqbot/package.json) | QQ Bot World plugin | Owns QQ configuration, delivery and CLI commands |
| [`plugins/ema-world-bilibili`](../plugins/ema-world-bilibili/package.json) | Bilibili World plugin (CDP browser, QR login, channels, video and audio) | Imports [channel contracts](../packages/ema-world/src/channel.ts) without re-exporting them |
| [`plugins/ema-world-web`](../plugins/ema-world-web/package.json) | Web World plugin (shared browser chatrooms and SSE) | Uses World contracts directly |
| `plugins/ema-persona-*`                                             | Built-in Persona catalog plugins (`sakana`, `aoi-rei`)                                                                                     | Data + minimal registration only; zero runtime npm deps                     |
| [`plugins/ema-places-telegram`](../plugins/ema-places-telegram/README.md) | Opt-in private recommendations for the public shelf | Terminal-only `ema places telegram` command, not a Penguin World |

A residence is an optional World, not an Actor dependency. At startup [UseEma](../plugins/use-ema/src/index.ts) connects a residence only if exactly one eligible plugin provides it. With zero or multiple candidates, the Actor still observes time and connected Worlds and can act within its grants. There is no synthetic physical scene.

[HD0](../plugins/ema-world-room-hd0/README.md) is one such World. It ships code, not the author's assets. [Previewing a scene](../plugins/ema-world-room-hd0/src/acquire.ts) cannot switch a residence or grant a [paired visit](../plugins/ema-world-room/README.md#live-rooms-on-penguin-desktop). Existing pairings target the original home. [World settings](../packages/ema-world/src/settings.ts) distinguish the Room origin of private turns from their access rights.

### Current deployment and ownership

The deployment below describes where the work runs. A logical World need not have its own process. [Studio](../plugins/ema-studio/src/index.ts) registers the `ema` workbench. Its [private chat panel](../plugins/ema-studio/studio/chat.ts) addresses the selected Actor through the existing [service API](../plugins/use-ema/src/routes.ts). The optional [shared Web chatroom](../plugins/ema-world-web/src/world.ts) supports posting and subscribing independently. Its managed adapter does not automatically dispatch posts to Actors.

- **Penguin** invokes [`UseEmaPlugin.setup`](../plugins/use-ema/src/index.ts), which calls [`startEma`](../packages/ema/src/main.ts) in the same process. The application runs the [inbox](../packages/ema/src/inbox/inbox.ts), foreground sessions and memory. [ActorHost](../packages/ema/src/actors/actor-host.ts) starts one observation clock per active companion, with or without a residence. The Studio UI is a client.
- **World** is one attached child. [Its entry point](../packages/ema/src/world/world-main.ts) invokes the installed plugins' factories, including [HD0's `createWorld`](../plugins/ema-world-room-hd0/src/index.ts), and registers the instances with the sole [WorldHub](../packages/ema-world/src/world-hub.ts) via `extraWorlds`. Starting HD0 does not mount a cross-world access port. The paired Room's first environment request supplies the verified installation. The host routes calls over IPC; the World CLI starts no HTTP server.
- **Room** is a sibling of World. The [Room workbench](../plugins/ema-world-room/src/index.ts) contributes a launch binding. The [visitor program](../plugins/ema-world-room/runtime/start.mjs) is installed separately and starts on demand. Each child has its own [IPC connection to the application](../packages/ema/src/world/children.ts).

### Current scene and foreground execution

- **One writer per archive.** [ObservationClock](../packages/ema-penguin/src/observation.ts) holds the [SQLite lease](../packages/ema-penguin/src/runtime-lease.ts) for one companion. Each residence has its own physical checkpoint. With no residence the clock saves only the companion's progress. [HD0’s ResidentRuntime](../plugins/ema-world-room-hd0/resident/service.mjs) extends that clock and commits both together. [HD0World](../plugins/ema-world-room-hd0/runtime/world.mjs) advances the scene without a Room heartbeat.
- **One foreground.** [Actor’s observer](../packages/ema-actor/src/observation.ts) combines [perception](../packages/ema-cognition/src/world-attention.ts) with [attention](../packages/ema-cognition/src/attention.ts) to decide when to observe. [World and private messages](../packages/ema-actor/src/world.ts) enter the same [session](../packages/ema-actor/src/session.ts) without waiting for an observation. During the model task, [Actor](../packages/ema-actor/src/actions.ts) connects the granted targets to [TurnActions](../packages/ema-action/src/index.ts). [ActorMcp](../packages/ema-actor/src/mcp.ts) checks each call against [live Penguin records](../plugins/use-ema/src/services/penguin-tools.ts) before execution. World receipts can arrive before the task ends. Final model text is neither speech nor a command.
- **State is not sight.** A `WorldState` projection describes observable facts and available actions, not current pixels. The room can supply a fresh frame for a single authorized conversation turn (`turn-perception.ts`). Choosing a view is not evidence that the Actor saw it. Only a validated frame actually used for that observation supports a claim of current sight.
- **Memory is not sight.** If a local album is enabled, the Actor decides whether to keep a room frame it used. The copy stays on the device. Saving it does not authorize sharing it. Saved images, recollections and imagined scenes cannot establish what is visible now.

---

## 3. Non-Trivial Governance Rules Not Yet Specified in RFCs

The following rules are **not yet codified in RFC-0001..RFC-0009**. Each rule is explicitly tagged **`[Not in RFC]`** with why it is necessary, how it is enforced today, and whether it should be promoted into an RFC.

### G-1 `[Not in RFC]` One Actor across Worlds

- **Rule and rationale**: Apply [Actor and World](#actor-and-world) to conversation and autonomous activity alike. A separate decision maker can miss prior promises or repeat a completed action. [Background consolidation](../rfcs/RFC-0007-dreaming-and-background-consolidation.md) may organize evidence but must not act as the Actor.
- **Current enforcement**: Conversation and autonomous turns share a [foreground queue](../packages/ema/src/actors/chat-session.ts) and [Actor Session](../packages/ema-actor/src/session.ts). The logical session can outlive the model connection. Private camera observations stay off the persistent transport.
- **Origin and reception**: [Messages explicitly sent in Studio or Room private chat](../packages/ema/src/actors/private-chat.ts) use the [same incoming record as QQ](../packages/ema-actor/src/world.ts). A [call or an in-person remark](../docs/reference/perception.md#交谈与原位动作) is not an incoming chat message. The originating page confirms which remarks it actually displayed. The pairs `webui` / `webui:chat` and `hd0` / `hd0:room` identify sources in storage, not kinds of World. [Both clients' numbered requests](../packages/ema/src/management/chat.ts) use a stable turn ID per Actor, project and source. A retry can recover a committed reply without repeating the action. Unnumbered requests lack that protection.
- **Continuity**: [Bounded recall](../packages/ema-memory/src/cognition/recall.ts) follows the Actor, not the listener. The [foreground](../packages/ema-actor/src/session.ts) can reuse a model handle across Worlds, but not across resets or changes of Actor instance, agent, project, authored identity, model, memory provider, transport or installation grant. Turns with one-use media neither resume nor save a handle; they still belong to the same log. The audience filters in [draft RFC-0009](../rfcs/RFC-0009-memory-model.md) and P0 of [draft RFC-0010](../rfcs/RFC-0010-shared-identity.md) do not govern Actor recall.
- **Memory targets, not current guarantees**: Count from when the Actor learned each fact. For the last 72 hours, preserve the complete sequence of witnessed experiences for direct use without a relevance filter or an explicit lookup. For the last 30 days, every experience must remain associable from its cues, including later corrections, before the Actor chooses how to respond. These are overlapping guarantees on one history, not retention deadlines. An omitted event is a coverage gap even if it remains on disk. Compare each removable mechanism with the [continuous baseline](../docs/CONTINUOUS-MEMORY.md); check [current coverage](../docs/reference/memory.md#当前覆盖) separately.
- **Teacher access today**: The [workbench](../docs/reference/boot.md#入口对照) opens a separate assistant session for management. It does not yet provide live observation of the Actor’s turn. The [automatic memory evaluator](../packages/ema-persona/src/dreaming/forgetting-teacher.ts) is not the user-invoked Teacher.
- **Status**: The behavioral contract applies now. A future protocol revision may specify how to enforce it.

### G-2 `[Not in RFC]` Dual-Track Cost Budget & Multimodal Sense Authorization

- **Rule**: Runtime spend must be partitioned into **essential** spend (direct user replies, memory compaction, core cognition) and **discretionary** spend (autonomous world exploration, proactive browsing, multimodal video frame inspection and audio listening). Multimodal sense ingestion (`watch` frames, `listen` audio) requires explicit user budget authorization and must fail closed when discretionary budget is exhausted without starving essential chat or compaction.
- **Why necessary**: Autonomous world loops and multimodal media pipelines can silently accumulate significant API cost. Separating essential and discretionary ledgers prevents runaway background spending while guaranteeing the companion remains responsive and memory-consistent.
- **Status**: Candidate for a future RFC (_Dual-Track Budget & Multimodal Sense Governance_).

### G-3 `[Not in RFC]` Zero-`npm` Direct-Install Contract for All `@penguinharness/*` Plugins

- **Rule**: Every published `@penguinharness/*` package must be installable by PenguinHarness Desktop's `direct-install` path without a system `npm` binary:
  1. Zero `dependencies`, `optionalDependencies`, and `bundleDependencies`.
  2. Every entry in `peerDependencies` must be marked `"optional": true` in `peerDependenciesMeta`.
  3. Zero `preinstall`, `install`, or `postinstall` lifecycle scripts.
  4. Each plugin must ship its required runtime code and assets in its own `.tgz`: `workbenches/ema/ui/dist/app.js` and `style.css` in `ema-studio`, `dist/silk.wasm` in `use-ema`.
- **Why necessary**: PenguinHarness Desktop runs plugins inside an Electron `utilityProcess` where end users frequently lack `npm` or build toolchains. Violating any condition above causes `npmNeededBecause()` in PenguinHarness to reject direct installation and breaks out-of-the-box onboarding.
- **Enforcement**: Automated by `pnpm check:packages` ([scripts/check-packages.mjs](../scripts/check-packages.mjs)), `.github/workflows/ci.yml`, and `scripts/release.mjs`.
- **Status**: Packaging/distribution contract (keep in `specs/ARCHITECTURE.md`; promote to RFC only if plugin packaging becomes a cross-repo standard).

### G-4 `[Not in RFC]` Browser-Backed World Security & PenguinHarness Host Integration

- **Rule**: Worlds requiring a live browser (currently Bilibili) must:
  1. Prefer PenguinHarness's built-in browser service (`/api/builtin-browser`) before falling back to a local system Chrome/Edge/Chromium over Node 24 native WebSocket CDP, avoiding heavy bundled browser runtimes (e.g., Playwright).
  2. Never execute page scripts via string-spliced expression evaluation (`await (${expr})`) or `/tabs/:id/exec`; all page evaluations must use structured CDP `Runtime.callFunctionOn` with `functionDeclaration` and structured `arguments`.
  3. Respect PenguinHarness CDP refusal boundaries: never invoke `Storage.*` CDP methods, and never assume cookie CDP succeeds on `chrome`/`hub` backends (`403 cdp_refused`)—use in-page authenticated navigation checks and persist `browser_managed` auth state across daemon restarts.
- **Why necessary**: String-spliced JS evaluation creates injection and wrapper-syntax failure surfaces; `Storage.*` and `chrome`/`hub` cookie CDP calls fail with `403 cdp_refused` in production Harness hosts; and dropping Playwright is required to satisfy G-3.
- **Enforcement**: E2E regression suite in [plugins/ema-world-bilibili/tests/bilibili-browser-driver.spec.ts](../plugins/ema-world-bilibili/tests/bilibili-browser-driver.spec.ts).
- **Status**: Candidate for a future RFC (_Browser-Backed Worlds_) if additional browser worlds are added.

### G-5 `[Not in RFC]` Package Boundary Isolation & World Plugin Ownership

- **Rule**:
  1. `packages/ema` contains the application and the CLI. Neither imports the other. No package under `packages/` may depend on or statically import plugins, even for types. The [CLI build](../packages/ema/build.mjs) records `emaCli` declarations; only the [terminal loader](../packages/ema/src/cli/plugins.ts) resolves optional `./cli` entries at runtime.
  2. Import private capabilities through their declared `exports` with `workspace:*` development dependencies. Only `use-ema` may compile application sources through its [workspace mapping](../plugins/use-ema/tsconfig.json). Never import the CLI, bypass boundaries by relative paths or ship unresolved workspace imports.
  3. Platform adapters belong in `plugins/ema-world-*`. The built-in [Penguin Channel](../packages/ema-penguin/src/channel-world.ts) belongs to the Penguin integration. World plugins must not pull in persona, model, training or CLI implementations.
- **Why necessary**: An adapter can use [object lifecycle](../packages/ema-world/src/worlds/object-lifecycle.ts) without bringing in a model client, [HD0 actions](../plugins/ema-world-room-hd0/src/hd0-actions.ts) or [VRChat’s World](../plugins/ema-world-vrc/src/vrc.ts).
- **Enforcement**: [`pnpm check:governance`](../scripts/check-governance.mjs) checks the import graph, package entry points and distribution boundaries.
- **Status**: Monorepo engineering governance rule (keep in `specs/ARCHITECTURE.md`).

### G-6 `[Not in RFC]` Single-File Complexity Cap & Compiler Hygiene

- **Rule**:
  - **Hard cap for all production source files**: `<= 1000` lines (soft target `<= 600` lines). [specs/loc-ratchet.json](loc-ratchet.json) has **zero** grandfathered ceilings (`"ceilings": {}`).
  - **Zero unused locals/imports**: `noUnusedLocals: true` is enforced across all packages via `tsconfig.base.json`.
- **Why necessary**: Large monolithic files (> 1,500–3,200 lines) mix transport, routing, state machines, and policy, encouraging ad-hoc patches, duplicated abstractions, and silent regressions; compiler-enforced unused-local hygiene prevents dead code from accumulating across refactors.
- **Enforcement**: `pnpm typecheck` checks TypeScript. The [governance script](../scripts/check-governance.mjs) counts production JS/TS, CSS and HTML under `packages/` and `scripts/`. The same cap applies to Python, but currently requires manual review.
- **Status**: Engineering hygiene rule (keep in `specs/ARCHITECTURE.md`).

### G-7 `[Not in RFC]` Zero-PII & Secret Repository Red-Line

- **Rule**: Tracked files in this repository must never contain real API keys, tokens, private keys, platform session cookies (`SESSDATA`, `bili_jct`), or hardcoded non-placeholder local developer home paths. Local developer environments may optionally provide an untracked personal denylist via `.ema-privacy-denylist.local` (gitignored) or `EMA_PRIVACY_DENYLIST_FILE` for additional local pre-push scanning.
- **Why necessary**: Because EMA is a personal companion developed and tested against real user accounts and chat histories, accidental commits of real credentials or personal identifiers cause irreversible privacy exposure in public git history.
- **Enforcement**: Automated by `pnpm check:governance` ([scripts/check-governance.mjs](../scripts/check-governance.mjs)) in CI.
- **Status**: Security/privacy policy (keep in `specs/ARCHITECTURE.md`).

### G-8 `[Not in RFC]` Eval-First Behavioral Changes (No Blind Prompt Patching)

- **Rule**: Changes intended to alter companion tone, conversational pacing, proactive behavior, or memory recall quality must not be merged solely by appending ad-hoc imperative clauses to system prompts. Use a reproducible scenario in [the test suite](../packages/ema/tests/), consistent with [RFC-0005](../rfcs/RFC-0005-script-to-persona-memory-training.md) and [RFC-0009](../rfcs/RFC-0009-memory-model.md). The [behavioral harness](../packages/ema/tests/e2e/behavioral-harness.spec.ts) exercises the actual World adapters with local I/O substitutes.
- **Why necessary**: Unverified prompt patches frequently cause brittle tone artifacts (e.g., mechanical questioning habits or sycophantic drift) and conflict with trained persona/memory mechanisms.
- **Status**: Engineering review policy (reinforces RFC-0005 / RFC-0009).
