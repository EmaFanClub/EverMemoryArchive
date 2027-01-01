# @penguinharness/ema-world-bilibili

Official Bilibili horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

## Connection and capabilities

- In **Penguin Settings → Plugins → EMA World · Bilibili**, enter live room IDs (`rooms`), BV numbers (`videoTargets`) and DM recipient UIDs (`dmTargets`), one per line. Leave all lists empty to disable polling. Reload EMA and the plugin or restart Penguin. Sign in separately using the QR code in Studio.
- Mounts `/world/bilibili/*` in the single World child’s `SharedWorldHub`, including QR login, feed browsing, live room danmaku, video comments, DMs, and multimodal video/audio sensing gated by EMA's dual-track budget ledger.
- Zero external npm dependencies (installs cleanly on PenguinHarness Desktop without `npm`): reuses PenguinHarness's built-in browser / paired Chrome extension (`/api/builtin-browser` from `@penguinharness/browser-automation`) first, with zero-dep local Chrome/Edge CDP as headless fallback.

## Scope & Permissions

- Makes outbound HTTPS requests to `bilibili.com` APIs and drives either PenguinHarness's built-in browser / paired Chrome extension (`/api/builtin-browser`) or a local Chrome / Chromium / Edge persistent profile via native CDP for QR login, feed browsing, and multimodal video/audio sensing.
- Persists Bilibili World session state and seen-event records in SQLite under EMA's configured world data directory.
