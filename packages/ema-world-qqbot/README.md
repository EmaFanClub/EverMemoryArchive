# `@penguinharness/ema-world-qqbot`

Official Tencent QQ Bot horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

- Registers onto `UseEmaPlugin.worlds` (`worldId: "qqbot"`), backed by EMA's shared `SqliteWorldStore`.
- **Headless / Remote-Server First** (`ema qqbot` / `ema-qqbot`): zero UI, zero browser, zero external runtime dependencies (Node 24 native `fetch`, `WebSocket`, `node:crypto` Ed25519, `node:sqlite`).
- **Dual Inbound Transport**:
  - **WebSocket Gateway (default, zero public domain)**: connects directly to Tencent's official `/gateway` (`GROUP_AND_C2C_EVENT = 1 << 25`).
  - **HTTPS Ed25519 Webhook (optional)**: run the dedicated standalone listener `ema qqbot run --transport webhook --webhook-host 127.0.0.1 --webhook-port 18080` behind an HTTPS reverse proxy (Caddy/Nginx) forwarding `POST /world/qqbot/webhook` (hosted `UseEmaPlugin` routes remain protected behind Penguin user authentication).

## Headless Quickstart (SSH)

```bash
ema qqbot setup --app-id <AppID> --app-secret-file ~/.config/qqbot.secret --persona aoi_rei
ema qqbot status
ema qqbot run --session <penguin-session-id>
# Passive reply (after receiving a message from that user within 60 minutes):
ema qqbot send --user <user_openid> --message "Hello from EMA"
# Or explicit proactive send outside an active reply window:
ema qqbot send --user <user_openid> --message "Hello from EMA" --proactive
```
