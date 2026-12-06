# @penguinharness/ema-world-qqbot

Official Tencent QQ Bot horizontal World plugin for EverMemoryArchive (EMA), registered via `UseEmaPlugin.worlds`.

- **Zero external runtime dependencies**: uses Node 24 native `fetch`, `WebSocket`, `node:crypto` (Ed25519), and `node:sqlite`.
- **Headless / remote-server friendly**: works over SSH without a browser or UI via `ema qqbot setup | status | run | send`.
- **Dual inbound transport**:
  - `websocket` (default): connects directly to QQ Bot Gateway (`GROUP_AND_C2C_EVENT`) with no public domain required.
  - `webhook`: handles `op: 13` Ed25519 URL challenge and `op: 0` `X-Signature-Ed25519` fail-closed `401` verification at `/api/plugins/@penguinharness/use-ema/world/qqbot/webhook`.
- **Passive reply windows**: persists 60-minute `msg_id` + atomic `msg_seq` windows in `SqliteWorldStore` and guards out-of-window proactive sends.
