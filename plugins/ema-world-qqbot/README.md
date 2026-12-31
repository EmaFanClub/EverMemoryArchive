# `@penguinharness/ema-world-qqbot`

Official Tencent QQ Bot horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

- Registers onto `UseEmaPlugin.worlds` (`worldId: "qqbot"`), backed by EMA's shared `SqliteWorldStore`.
- **Headless / Remote-Server First** (`ema qqbot` / `ema-qqbot`): zero UI, zero browser, zero external runtime dependencies (Node 24 native `fetch`, `WebSocket`, `node:crypto` Ed25519, `node:sqlite`).
- **Dual Inbound Transport**:
  - **WebSocket Gateway (default, zero public domain)**: connects directly to Tencent's official `/gateway` (`GROUP_AND_C2C_EVENT = 1 << 25`).
  - **HTTPS Ed25519 Webhook (optional)**: with webhook transport selected, signed callbacks go through the authenticated UseEma route `POST /api/plugins/@penguinharness/use-ema/world/qqbot/webhook` to the same adapter. There is no separate listener. A deployment must provide authenticated forwarding for this exact path, without changing signed bytes. Do not expose Penguin's API publicly.

## Headless Quickstart (SSH)

```bash
ema qqbot setup --app-id <AppID> --app-secret-file ~/.config/qqbot.secret --persona aoi_rei
ema qqbot status --no-probe  # local configuration only
# Start or reload UseEma in Penguin to apply the saved configuration.
ema qqbot status             # inspect the live adapter and probe the gateway
# Passive reply (after receiving a message from that user within 60 minutes):
ema qqbot send --user <user_openid> --message "Hello from EMA"
# Or explicit proactive send outside an active reply window:
ema qqbot send --user <user_openid> --message "Hello from EMA" --proactive
```
