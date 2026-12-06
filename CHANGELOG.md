# Changelog

All notable changes to EverMemoryArchive (EMA) and its PenguinHarness plugins are documented here.

## [0.1.0] - 2026-12-06

### Packages

- `@prism-shadow/EverMemoryArchive` (`packages/ema`): core EMA library, CLI (`ema wash / train / persona`), TOML config bootstrap (`ensureEmaGlobalConfig`), optional `playwright` peer dependency, and Windows/WSL sandbox & path fixes.
- `@penguinharness/use-ema` (`packages/use-ema`): self-contained Penguin Hybrid Plugin shipping the 4-step Multi-Companion Studio (`1 设定 › 2 训练 › 3 使用 › 4 接入`), `card.onboarding = "ema"`, real EMA PNG/SVG icons, composer-footer model picker (Gemini priority: `neon > argon > gemini-3.8-flash > carbon > ...`), and the `UseEmaPlugin.personas` DI contribution slot with explicit card import (`GET /persona-cards`, `POST /persona/import`).
- `@penguinharness/ema-persona-aoi-rei` (`packages/ema-persona-aoi-rei`): built-in character card plugin for 苍星怜 (`aoi_rei`) registered via `UseEmaPlugin.personas`.
- `@penguinharness/ema-persona-sakana` (`packages/ema-persona-sakana`): built-in character card plugin for 大肥鱼 (`sakana-kawaii`, v2.2.0) registered via `UseEmaPlugin.personas`.
