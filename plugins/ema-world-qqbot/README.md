# `@penguinharness/ema-world-qqbot`

Official Tencent QQ Bot horizontal World plugin for [EverMemoryArchive (EMA)](https://github.com/EmaFanClub/EverMemoryArchive).

- Registers onto `UseEmaPlugin.worlds` (`worldId: "qqbot"`), backed by EMA's shared `SqliteWorldStore`.
- In **Penguin Settings → Plugins → EMA World · Official QQ Bot**, enter `appId` and `appSecret`. Optional: `sandbox`, `observerWsUrl` and `observerToken`. Reload EMA and the plugin or restart Penguin. Old TOML credentials are neither imported nor used.
- **Transport**: use `websocket`, `webhook`, or `passive` for no incoming push.
  - **WebSocket Gateway (default, zero public domain)**: connects directly to Tencent's official `/gateway` (`GROUP_AND_C2C_EVENT = 1 << 25`).
  - **HTTPS Ed25519 Webhook (optional)**: with webhook transport selected, signed callbacks go through the authenticated UseEma route `POST /api/plugins/@penguinharness/use-ema/world/qqbot/webhook` to the same adapter. There is no separate listener. A deployment must provide authenticated forwarding for this exact path, without changing signed bytes. Do not expose Penguin's API publicly.

## Check the connection and send manually

```bash
ema qqbot status --no-probe  # local companion binding only; connection unknown
ema qqbot status             # inspect the live adapter and probe the gateway
# Passive reply (after receiving a message from that user within 60 minutes):
ema qqbot send --user <user_openid> --message "Hello from EMA"
# Or explicit proactive send outside an active reply window:
ema qqbot send --user <user_openid> --message "Hello from EMA" --proactive
```
