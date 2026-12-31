# @penguinharness/ema-world-web

Official Web Chatroom horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

## Capabilities

- Contributes `worldId: "web"` to `UseEmaPlugin.worlds` via PenguinHarness DI.
- Mounts `/world/web/*` in the single World child’s `SharedWorldHub`, providing local shared web chatrooms and multi-companion room sessions backed by SQLite.

## Scope & Permissions

- Persists web room messages and session metadata locally in SQLite under EMA's configured world data directory.
- No external network requests or extra runtime dependencies.
