# @penguinharness/ema-world-web

Official Web Chatroom horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

## Capabilities

- Set `initialSessions` in **Penguin Settings → Plugins → EMA World · Web Room**, one room ID per line (default: `default`). Reload EMA and the plugin or restart Penguin. This does not choose a destination for `ema world post`; supply the channel or reply target explicitly.
- Mounts `/world/web/*` in the single World child’s `SharedWorldHub`, providing local shared web chatrooms and multi-companion room sessions backed by SQLite.

## Scope & Permissions

- Persists web room messages and session metadata locally in SQLite under EMA's configured world data directory.
- No external network requests or extra runtime dependencies.
