# Personal WeChat integration

This project now contains a minimal HTTP-based `wechat` channel for personal WeChat bridge services.

> Personal WeChat automation is not an official WeChat open-platform feature. Use a dedicated bot account and avoid spammy behavior.

## Runtime topology

```text
Phone WeChat -> bot WeChat account -> local WeChat bridge -> EMA WebUI callback -> EMA actor -> local WeChat bridge -> Phone WeChat
```

You do **not** need to expose your home computer to the public internet. The phone talks to WeChat's servers; the local bridge keeps the bot account online on your home computer.

## Bridge HTTP contract expected by EMA

EMA sends actor replies to the bridge with:

```http
POST {baseUrl}/message/send-text
Authorization: Bearer {token}
Content-Type: application/json

{
  "to": "wxid_or_roomid",
  "type": "chat",
  "text": "reply text",
  "token": "same-token"
}
```

The bridge should return HTTP 2xx and either `{ "ok": true }` or any JSON object without `ok: false`.

The bridge should forward incoming WeChat text messages to EMA with:

```http
POST http://127.0.0.1:3000/api/v1beta1/wechat/callback
Content-Type: application/json

{
  "actorId": 1,
  "type": "chat",
  "uid": "wxid_or_roomid",
  "speakerUid": "sender_wxid",
  "speakerName": "sender display name",
  "messageId": "wechat_message_id",
  "text": "hello",
  "token": "same-token",
  "time": 1760000000000
}
```

For a private chat, `uid` is the peer `wxid`. For a group chat, use `type: "group"` and set `uid` to the room id.

## Configure EMA via API

The WebUI APIs require login cookies except for the WeChat callback. The easiest way is to open WebUI in the browser, log in, then use browser devtools or an API client that carries the same cookie.

Set bridge endpoint:

```bash
curl -X PUT http://127.0.0.1:3000/api/v1beta1/actors/1/channels/wechat \
  -H 'content-type: application/json' \
  -b 'your-webui-cookie' \
  -d '{"config":{"baseUrl":"http://127.0.0.1:2531","token":"change-me"}}'
```

Create a WeChat private conversation:

```bash
curl -X POST http://127.0.0.1:3000/api/v1beta1/actors/1/channels/wechat/conversations \
  -H 'content-type: application/json' \
  -b 'your-webui-cookie' \
  -d '{"conversation":{"type":"chat","uid":"wxid_xxx","name":"My WeChat","description":"Owner private WeChat chat","allowProactive":true}}'
```

Enable the channel:

```bash
curl -X PATCH http://127.0.0.1:3000/api/v1beta1/actors/1/channels/wechat \
  -H 'content-type: application/json' \
  -b 'your-webui-cookie' \
  -d '{"enabled":true}'
```

## Smoke test without real WeChat

Start any test HTTP server that prints requests on port `2531`, configure EMA to use it, then post a callback payload to EMA. If the actor is awake and the conversation exists, EMA should call `/message/send-text` on the bridge.

```bash
curl -X POST http://127.0.0.1:3000/api/v1beta1/wechat/callback \
  -H 'content-type: application/json' \
  -d '{"actorId":1,"type":"chat","uid":"wxid_xxx","speakerUid":"wxid_xxx","speakerName":"Me","messageId":"test-1","text":"你好","token":"change-me"}'
```

A built-in mock bridge is available for local verification:

```bash
node scripts/mock-wechat-bridge.mjs
```

It listens on `http://127.0.0.1:2531` and prints every send request from EMA. This does not log in to real WeChat; it only verifies EMA's outbound bridge call.
