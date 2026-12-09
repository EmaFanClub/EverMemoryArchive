# Changelog

All notable changes to EverMemoryArchive (EMA) and its PenguinHarness plugins are documented here.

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
