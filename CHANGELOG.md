# Changelog

All notable changes to EverMemoryArchive (EMA) and its PenguinHarness plugins are documented here.

## Unreleased

- **Breaking (next)**: D₀ indexes new turns only. Removed single-turn session forks, idle rotation, automatic promise extraction and direct loop/journal writes. Use actor self-scheduling for new reminders and `commitProactiveDelivery` for acknowledged sends. Saved promises still load, wake and resolve. Multi-turn replay still uses `forkSession`.

- **Breaking (next)**: import offline training tools via `./training`. Select ablation candidates and teacher explicitly. Keep counterfactual dreaming in `ema dream`, not the actor runtime. Removed the synthetic rollup prompts, unreferenced batch shortcut and opening-style votes.
- Reuse one authorized 72-hour observation across budget changes. A conversation or a life tick no longer reopens history to shorten the same turn.

- **Breaking (next)**: scheduled decisions use only `runIdleWakeupInActorSession`. Removed the activity registry, surrogate sender, synthetic tick intents and the no-op `/persona/session` route. Quiet checks take scope and explicit follow-up facts; delivery requires a route-matched receipt.
- The core entry no longer re-exports the CLI or test harness. The `ema` command and repository replay tests remain available.
- The workbench displays saved sessions and measured scores only.

## [0.1.2] - 2026-12-10

### Highlights

- **Horizontal World Plugins (`@penguinharness/ema-world-bilibili` & `@penguinharness/ema-world-web`)**: extracted Bilibili and Web Room into official horizontal World plugins registered via `UseEmaPlugin.worlds`, allowing `bilibili` and `web` contributions to cleanly override built-in fallbacks without route duplication or unused plugin-store SQLite files.
- **Zero-npm Direct Install Across All 6 Plugins**: cleared all runtime `dependencies` and marked `@prismshadow/penguin-core` as optional peer across all 6 `@penguinharness/*` packages so PenguinHarness Desktop App environments without `npm` can install every EMA plugin directly (`npmNeededBecause === []`).
- **PenguinHarness Built-in Browser Integration + Native Node 24 CDP Driver**: Bilibili World now reuses PenguinHarness's `/api/builtin-browser` (Desktop Electron browser or paired Chrome extension / remote hub relay) first, with a zero-dependency Node 24 native CDP fallback on headless servers and optional `playwright` fallback — zero `playwright` install required.
- **Bilibili Auth & Multi-Backend Robustness**: added in-page `/x/web-interface/nav` auth verification and `browser_managed` persistence across daemon restarts for Penguin `chrome`/`hub` backends where raw cookie CDP is refused (`403 cdp_refused`), fixed QR code key alignment, single-tab reuse, and in-page dynamic publish capture.
- **Packaging & Release Reliability**: bundled `dist/silk.wasm` in `@penguinharness/use-ema` for offline SILK v3 voice encode/decode, switched `.github/workflows/release.yml` to `pnpm pack` (resolving `workspace:*`), and added zero-npm + `silk.wasm` pre-flight gates in `scripts/release.mjs`.

## [0.1.1] - 2026-12-10

### Highlights

- **Official QQBot World Plugin (`@penguinharness/ema-world-qqbot`)**: horizontal World plugin registered via `UseEmaPlugin.worlds`, supporting WebSocket Gateway & HTTPS Ed25519 Webhook, voice/media handling, connection self-healing, and group proactive permission detection.
- **Conversation Flow & Multi-Moment Proactive Companionship**: organic circadian rhythm scheduler (`08:00 ± 30m` morning wake, quiet hours, event-driven open-loop follow-up, graceful decay on unanswered streaks, silent idle wakeup handling without false failures) and full-stack behavioral test harness (`EmaTestHarness`).
- **Dual-Track Budget & Multimodal Senses**: SQLite-backed Essential vs. Leisure budget ledger with media sense caching, per-category usage breakdown, and inline debounced RMB cap editing in Studio UI.
- **Modularized Studio & Strict TypeScript Frontend**: decomposed `use-ema` backend into focused service/route modules, migrated Studio frontend to strict TypeScript bundled via `tsup`, widened desktop layout, moved daily rhythm into the Persona view, and streamlined Chinese UI copy.
- **Automated Release Pipeline (`scripts/release.mjs`)**: one-command `pnpm release <version>` script that validates, bumps, tags, waits for GitHub Release tarballs, and opens the `Prism-Shadow/penguin-harness-plugins` index PR automatically.

## [0.1.0] - 2026-12-06

### Packages

- `@prism-shadow/EverMemoryArchive` (`packages/ema`): core EMA library, CLI (`ema wash / train / persona`), TOML config bootstrap (`ensureEmaGlobalConfig`), optional `playwright` peer dependency, and Windows/WSL sandbox & path fixes.
- `@penguinharness/use-ema` (`packages/use-ema`): self-contained Penguin Hybrid Plugin shipping the 4-step Multi-Companion Studio (`1 设定 › 2 训练 › 3 使用 › 4 接入`), `card.onboarding = "ema"`, real EMA PNG/SVG icons, composer-footer model picker (Gemini priority: `neon > argon > gemini-3.8-flash > carbon > ...`), and the `UseEmaPlugin.personas` DI contribution slot with explicit card import (`GET /persona-cards`, `POST /persona/import`).
- `@penguinharness/ema-persona-aoi-rei` (`packages/ema-persona-aoi-rei`): built-in character card plugin for 苍星怜 (`aoi_rei`) registered via `UseEmaPlugin.personas`.
- `@penguinharness/ema-persona-sakana` (`packages/ema-persona-sakana`): built-in character card plugin for 大肥鱼 (`sakana-kawaii`, v2.2.0) registered via `UseEmaPlugin.personas`.
