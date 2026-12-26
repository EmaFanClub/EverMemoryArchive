# EverMemoryArchive Architecture & Governance Specification

This document is the top-level architectural map and engineering governance contract for the `EverMemoryArchive` monorepo.

For the **current implementation**, see [EMA Reference](../docs/reference/README.md). Update its [runtime guides](../docs/reference/maintain.md) alongside changes to startup, ownership, turn commits, or retirement of old paths. The reference describes code, not new invariants.

- **Algorithmic and protocol invariants live in `rfcs/`** and are **cited, not duplicated**, here. When this document and a ratified RFC disagree, the RFC wins.
- **VIL lives in the sibling repository** `../ema-specs/specs/` (relative to the repository root). Start with `main.vil` and `arch.vil`; see `life.vil` for the historical Life model and `impl-binds/index.vil` for implementation bindings. A binding does not mean a capability is enabled.
- Any **non-trivial rule not yet specified in an RFC** is explicitly marked **`[Not in RFC]`** together with its **necessity**, **enforcement mechanism**, and whether it should be promoted into a future RFC.

---

## 1. Authoritative Invariants (Cited from RFCs)

All core EMA cognitive, memory, training, world, and runtime invariants are defined in [`rfcs/`](../rfcs/README.md):

| Domain                                       | Source RFC                                                            | Authoritative Invariants / Contracts                                                                                                                              |
| -------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worlds, Actors, Router & Transactional Input | [RFC-0001](../rfcs/RFC-0001-ema-worlds-and-actors.md)                 | `world-interface-purity`, `uniform-world-addressability`, `transactional-input-atomicity`, `authenticated-actor-interaction`                                      |
| Social Media Channel Primitives              | [RFC-0002](../rfcs/RFC-0002-social-media-channel.md)                  | `world-state-not-agent-memory`, `read-through-offline-reproducibility`, `anchored-temporal-perception`, `hierarchical-action-introspectability`                   |
| Training Meta-Theory & Coupled State         | [RFC-0003](../rfcs/RFC-0003-ema-training-meta-theory.md)              | `latent-os-mediation`, `teacher-forced-trajectory-grounding`, `coupled-state-vector-propagation`, `reflective-compression-evaluability`                           |
| In-Context Memory Index & Latent OS          | [RFC-0004](../rfcs/RFC-0004-in-context-memory-index-and-os.md)        | `non-mind-reading-perspective-boundary`, `explicit-latent-os-and-action-framing`, `single-source-prefix-canonicality`, `first-person-episodic-reconstructibility` |
| Script-to-Persona Training                   | [RFC-0005](../rfcs/RFC-0005-script-to-persona-memory-training.md)     | `causal-turn-bundle-isolation`, `anchor-preserving-contextual-modulation`, `anti-verbatim-quote-regularization`, `verified-monotonic-window-commit`               |
| Hierarchical Memory Compaction               | [RFC-0006](../rfcs/RFC-0006-memory-compaction.md)                     | `reflective-self-healing-before-commit`, `lossless-cold-archive-reachability`, `cursor-monotonic-idempotence`, `bounded-hot-context-footprint`                    |
| Dreaming & Background Consolidation          | [RFC-0007](../rfcs/RFC-0007-dreaming-and-background-consolidation.md) | `foreground-route-session-non-blocking`, `immutable-anchor-personality-lock`, `hindsight-target-grounding`, `dual-gate-replay-and-anchor-commit`                  |
| Data Layout, Explicit TOML Config & Sandbox  | [RFC-0008](../rfcs/RFC-0008-ema-data-and-config.md)                   | `§2.1` No implicit `process.env.*` / Panic-First fail-fast semantics; `§3.1` Workspace never stores memory or world state (dual-whitelist sandbox)                |
| Unified Memory Model & Hard Feasibility      | [RFC-0009](../rfcs/RFC-0009-memory-model.md)                          | `causal-and-blind-evaluation`, `optional-weight-deterministic-default`, `hard-boundaries-outside-soft-weights`, `implementation-agnostic-model-contract`          |

> **Draft, not a new authorization:** [RFC-0010 — Multi-Agent Coordination Protocol: One Actor, Inference Budgets and Response Latency](../rfcs/RFC-0010-shared-identity.md) proposes `one-accountable-subject`, `provenance-before-inference` `bounded-dissent` and `no-inference-barrier`. Read with G-1 and G-2.

> Note: [RFC-0008](../rfcs/RFC-0008-ema-data-and-config.md) currently documents its core rules under `§2.1` and `§3.1` rather than a formal `## Invariants` section; promoting them into named invariants in a future RFC-0008 revision is recommended.

---

## 2. Monorepo Package Topology

| Package                                                              | Role                                                                                                                                       | Dependency Direction                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `packages/ema` (`@prism-shadow/EverMemoryArchive`)                   | Core cognitive engine, memory/compaction/dreaming, training & eval harness, World SDK (`EmaWorld`, `SharedWorldHub`, `SqliteWorldStore`), CLI | Must **never** depend on any `@penguinharness/*` package                    |
| `packages/use-ema` (`@penguinharness/use-ema`)                       | PenguinHarness host plugin, HTTP routes, Studio Workbench UI, onboarding & backup services                                                 | Bundles core runtime + UI assets; integrates worlds via `EmaWorld` contract |
| `packages/ema-world-qqbot` (`@penguinharness/ema-world-qqbot`)       | QQ Bot World plugin                                                                                                             | Depends on core SDK only; zero runtime npm deps                             |
| `packages/ema-world-bilibili` (`@penguinharness/ema-world-bilibili`) | Bilibili World plugin (native CDP browser, QR login, channels, multimodal video/audio sense)                                    | Depends on core SDK only; zero runtime npm deps                             |
| `packages/ema-world-web` (`@penguinharness/ema-world-web`)           | Web Room World plugin (shared browser chatrooms & SSE)                                                                          | Depends on core SDK only; zero runtime npm deps                             |
| `packages/ema-persona-*`                                             | Built-in Persona catalog plugins (`sakana`, `aoi-rei`)                                                                                     | Data + minimal registration only; zero runtime npm deps                     |

### Runtime ownership: three mains

- **Penguin** loads the `use-ema` plugin to host EMA. The actor's perception, attention, Actor Session and memory run in the host process, as does Studio.
- **World** is one attached child. It owns the only WorldHub, the built-in HD0 simulation, all installed adapters and WorldAccess. The plugin routes calls over IPC; no HTTP server is started by the World CLI.
- **Room** is an attached child started on demand for a paired device. The Room workbench contributes a launch binding, not a fourth process. The plugin holds both IPC channels in Penguin; each child stops when its channel disconnects.

### Continuous perception, attention & World state

- **One writer per archive.** [ActorRuntime](../packages/ema/runtime/actor/service.mjs) owns the SQLite lease in the Penguin host process. [HD0World](../packages/ema/runtime/hd0/world.mjs) owns the only mutable scene. It validates actions, advances physical work and publishes receipts without needing a Room heartbeat. The host commits the world checkpoint and actor progress together. Closing the viewer does not stop the actor.
- **One foreground.** [Perception](../packages/ema/src/cognition/world-attention.ts) merges visible changes. [Attention](../packages/ema/runtime/actor/attention.mjs) schedules an opportunity based on evidence, current concerns, activity and foreground input. It never selects a response. [runObservation](../packages/use-ema/src/services/actor-runner.ts) enters the same serialized Actor Session as dialogue without inventing a user message. Penguin owns task execution and tool approval. Studio and observations expose [scene commands](../packages/use-ema/src/services/actor-actions.ts) for the actual task lifetime. Natural text is never parsed into commands. Silence and leaving work alone are valid. The World owns targets, duration and completion, the channel owns authorization and receipts. There is no second clock or model protocol for managed actors.
- **One lived history per Actor.** `[Not in RFC]` The same Actor must not be given a different history to recall just because the listener, channel or input source changes. If security requires strict isolation, use separate Actors. Identify whom the Actor is addressing independently of permission to disclose information, execute actions or deliver messages. See G-1 for the current implementation gap.
- **State is not sight.** A `WorldState` projection describes observable facts and available actions, not current pixels. The room can supply a fresh frame for a single authorized conversation turn (`turn-perception.ts`). Choosing a view is not evidence that the Actor saw it. Only a validated frame actually used for that observation supports a claim of current sight.
- **Memory is not sight.** If a local album is enabled, the Actor decides whether to keep a room frame it used. The copy stays on the device. Saving it does not authorize sharing it. Saved images, recollections and imagined scenes cannot establish what is visible now.

---

## 3. Non-Trivial Governance Rules Not Yet Specified in RFCs

The following rules are **not yet codified in RFC-0001..RFC-0009**. Each rule is explicitly tagged **`[Not in RFC]`** with why it is necessary, how it is enforced today, and whether it should be promoted into an RFC.

### G-1 `[Not in RFC]` Foreground Autonomous Activities Must Run Through the Actor's Router Session

- **Rule**: Any autonomous daytime activity that produces companion thoughts, world impressions, or proactive outreach (e.g., browsing social feeds, picking music, following up on a user promise) must execute inside the Actor's unified Router Session / cognition pipeline—not in disconnected one-off LLM calls with ad-hoc inline system prompts. Background compaction and dreaming remain isolated ephemeral workers per [RFC-0007](../rfcs/RFC-0007-dreaming-and-background-consolidation.md) (`foreground-route-session-non-blocking`).
- **Why necessary**: Disconnected "shadow" LLM sessions lose `AGENTS.md` prefix continuity, drift out-of-character, lose committed utterances and execution receipts, and ignore active conversational promises made in chat (for example, failing to honor a user's recent preference change during autonomous browsing).
- **Current implementation**: Studio, Room, World and autonomous turns enter the same [foreground queue](../packages/use-ema/src/services/chat-session.ts) and [Actor Session](../packages/ema/src/cognition/actor-session.ts). The stable session key is `actorSession.id` in `chat-session.json`, not a model service ID. The runtime replaces the cached transport when the audience, grant, identity, model or host changes or the server session is lost. Private camera observations stay off the persistent transport.
- **Continuity gap**: The runtime still [filters recall by audience](../packages/ema/src/cognition/actor-memory.ts), so a shared session ID does not yet guarantee [continuity of experience](../docs/reference/actor.md). The recipient filter in P0 of [draft RFC-0010](../rfcs/RFC-0010-shared-identity.md) describes the earlier projection design, not a requirement for Actor recall.
- **Evidence**: A World draft is not speech. The foreground and scheduled D₀ share the committed World inputs and acknowledged messages, including delayed device receipts. Room activity retains its own local evidence. Live memories enter the current observation, not the global persona prefix.
- **Status**: Candidate for a future RFC (_Autonomous Activities & Proactive Rhythm_) or an amendment to RFC-0001 / RFC-0007.

### G-2 `[Not in RFC]` Dual-Track Cost Budget & Multimodal Sense Authorization

- **Rule**: Runtime spend must be partitioned into **essential** spend (direct user replies, memory compaction, core cognition) and **discretionary** spend (autonomous world exploration, proactive browsing, multimodal video frame inspection and audio listening). Multimodal sense ingestion (`watch` frames, `listen` audio) requires explicit user budget authorization and must fail closed when discretionary budget is exhausted without starving essential chat or compaction.
- **Why necessary**: Autonomous world loops and multimodal media pipelines can silently accumulate significant API cost. Separating essential and discretionary ledgers prevents runaway background spending while guaranteeing the companion remains responsive and memory-consistent.
- **Status**: Candidate for a future RFC (_Dual-Track Budget & Multimodal Sense Governance_).

### G-3 `[Not in RFC]` Zero-`npm` Direct-Install Contract for All `@penguinharness/*` Plugins

- **Rule**: Every published `@penguinharness/*` package must be installable by PenguinHarness Desktop's `direct-install` path without a system `npm` binary:
  1. Zero `dependencies`, `optionalDependencies`, and `bundleDependencies`.
  2. Every entry in `peerDependencies` must be marked `"optional": true` in `peerDependenciesMeta`.
  3. Zero `preinstall`, `install`, or `postinstall` lifecycle scripts.
  4. All runtime code and required assets (e.g., `workbenches/ema/ui/dist/app.js`, `workbenches/ema/ui/dist/style.css`, and `dist/silk.wasm` in `use-ema`) must be pre-bundled into the published `.tgz` tarball.
- **Why necessary**: PenguinHarness Desktop runs plugins inside an Electron `utilityProcess` where end users frequently lack `npm` or build toolchains. Violating any condition above causes `npmNeededBecause()` in PenguinHarness to reject direct installation and breaks out-of-the-box onboarding.
- **Enforcement**: Automated by `pnpm check:packages` ([scripts/check-packages.mjs](../scripts/check-packages.mjs)), `.github/workflows/ci.yml`, and `scripts/release.mjs`.
- **Status**: Packaging/distribution contract (keep in `specs/ARCHITECTURE.md`; promote to RFC only if plugin packaging becomes a cross-repo standard).

### G-4 `[Not in RFC]` Browser-Backed World Security & PenguinHarness Host Integration

- **Rule**: Worlds requiring a live browser (currently Bilibili) must:
  1. Prefer PenguinHarness's built-in browser service (`/api/builtin-browser`) before falling back to a local system Chrome/Edge/Chromium over Node 24 native WebSocket CDP, avoiding heavy bundled browser runtimes (e.g., Playwright).
  2. Never execute page scripts via string-spliced expression evaluation (`await (${expr})`) or `/tabs/:id/exec`; all page evaluations must use structured CDP `Runtime.callFunctionOn` with `functionDeclaration` and structured `arguments`.
  3. Respect PenguinHarness CDP refusal boundaries: never invoke `Storage.*` CDP methods, and never assume cookie CDP succeeds on `chrome`/`hub` backends (`403 cdp_refused`)—use in-page authenticated navigation checks and persist `browser_managed` auth state across daemon restarts.
- **Why necessary**: String-spliced JS evaluation creates injection and wrapper-syntax failure surfaces; `Storage.*` and `chrome`/`hub` cookie CDP calls fail with `403 cdp_refused` in production Harness hosts; and dropping Playwright is required to satisfy G-3.
- **Enforcement**: E2E regression suite in [packages/ema-world-bilibili/tests/bilibili-browser-driver.spec.ts](../packages/ema-world-bilibili/tests/bilibili-browser-driver.spec.ts).
- **Status**: Candidate for a future RFC (_Browser-Backed Worlds_) if additional browser worlds are added.

### G-5 `[Not in RFC]` Package Boundary Isolation & World Plugin Ownership

- **Rule**:
  1. `packages/ema` must **never** statically import from or depend on any `@penguinharness/*` package. Plugins depend on core, not the reverse. Only `packages/ema/src/cli.ts` may dynamically resolve optional CLI plugins. The WorldHub does not discover or start its own server.
  2. Concrete platform World implementations must live in dedicated `packages/ema-world-*` packages (`ema-world-qqbot`, `ema-world-bilibili`, `ema-world-web`), not in `packages/ema/src/worlds/`.
  3. World plugins must import from `@prism-shadow/EverMemoryArchive/world-sdk` (never the root barrel) so bundled zero-npm plugin tarballs do not duplicate core training, dreaming, or CLI code.
- **Why necessary**: Keeping concrete platform Worlds inside `packages/ema` bloats `@penguinharness/use-ema` and couples core releases to platform-specific fixes; conversely, importing the root barrel into bundled zero-npm world plugins duplicates > 1 MB of unused core runtime per plugin.
- **Current layout**: `src/worlds/` contains SDK primitives, Party, object lifecycle and HD0 action and vision bindings. It also contains `vrc.ts`, a concrete World exported by `world-sdk.ts`. This is an existing boundary violation, not a precedent for new Worlds.
- **Enforcement**: `pnpm check:governance` checks TypeScript imports and the transitive module graph and rejects subdirectories under `packages/ema/src/worlds/`. It does not classify individual files there by responsibility.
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

- **Rule**: Changes intended to alter companion tone, conversational pacing, proactive behavior, or memory recall quality must not be merged solely by appending ad-hoc imperative clauses to system prompts. Behavioral changes should be backed by a reproducible test/eval scenario in `packages/ema/src/testing/` or `packages/ema/tests/` consistent with [RFC-0005](../rfcs/RFC-0005-script-to-persona-memory-training.md) and [RFC-0009](../rfcs/RFC-0009-memory-model.md).
- **Why necessary**: Unverified prompt patches frequently cause brittle tone artifacts (e.g., mechanical questioning habits or sycophantic drift) and conflict with trained persona/memory mechanisms.
- **Status**: Engineering review policy (reinforces RFC-0005 / RFC-0009).
