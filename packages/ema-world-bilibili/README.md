# @penguinharness/ema-world-bilibili

Official Bilibili horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

## Capabilities

- Contributes `worldId: "bilibili"` to `UseEmaPlugin.worlds` via PenguinHarness DI.
- Mounts `/world/bilibili/*` onto EMA's shared `SharedWorldHub`, including QR login, feed browsing, live room danmaku, video comments, DMs, and multimodal video/audio sensing gated by EMA's dual-track budget ledger.
- Carries the `playwright` dependency so `@penguinharness/use-ema` stays lightweight when Bilibili is not needed.

## Scope & Permissions

- Makes outbound HTTPS requests to `bilibili.com` APIs and optionally launches a local Chromium persistent profile via Playwright for QR login and web fallback.
- Persists Bilibili World session state and seen-event records in SQLite under EMA's configured world data directory.
