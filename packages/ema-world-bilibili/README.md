# @penguinharness/ema-world-bilibili

Official Bilibili horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

## Capabilities

- Contributes `worldId: "bilibili"` to `UseEmaPlugin.worlds` via PenguinHarness DI.
- Mounts `/world/bilibili/*` onto EMA's shared `SharedWorldHub`, including QR login, feed browsing, live room danmaku, video comments, DMs, and multimodal video/audio sensing gated by EMA's dual-track budget ledger.
- Zero external npm dependencies: drives local Chrome / Chromium / Edge directly via Node 24 native Chrome DevTools Protocol (CDP), so it installs cleanly even on PenguinHarness Desktop environments without `npm`.

## Scope & Permissions

- Makes outbound HTTPS requests to `bilibili.com` APIs and optionally launches a local Chrome / Chromium / Edge persistent profile via native CDP for QR login, feed browsing, and multimodal video/audio sensing.
- Persists Bilibili World session state and seen-event records in SQLite under EMA's configured world data directory.
