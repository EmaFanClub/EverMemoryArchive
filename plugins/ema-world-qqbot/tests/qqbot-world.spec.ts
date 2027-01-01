import crypto from "node:crypto";
import { qqBotConfig, resolveQQBotAppSecret } from "../src/config.js";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { SimpleEmaRouter, SqliteWorldStore, type EmaCtx, type EmaInput } from "@prism-shadow/ema-world";
import { ensureEmaGlobalConfig, loadEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { updateEmaActivitiesPersonaSection } from "@prism-shadow/ema-penguin/project-write.js";
import {
  createQQBotRestClient,
  createQQBotTokenManager,
  createQQBotWorld,
  decodeQQFaceTags,
  deriveQQBotEd25519KeyPair,
  QQBotGatewayClient,
  QQBOT_INTENT_GROUP_AND_C2C,
  QQBOT_OFFICIAL_FACE_LIMIT_WARNING,
  resolveQQBotTargetPersona,
  runQQBotCli,
  signQQBotWebhookChallenge,
  verifyQQBotWebhookSignature,
  type QQBotEventEnvelope,
  type QQBotWebSocketLike,
} from "../src/index.js";

describe("@penguinharness/ema-world-qqbot", () => {
  const stores: SqliteWorldStore[] = [];

  afterEach(() => {
    while (stores.length > 0) {
      stores.pop()!.close();
    }
  });

  function openMemoryStore(): SqliteWorldStore {
    const s = SqliteWorldStore.open(":memory:", "qqbot");
    stores.push(s);
    return s;
  }

  it("caches OAuth2 access_token with single-flight deduplication and refreshes after invalidate()", async () => {
    let calls = 0;
    let nowMs = 1_000_000;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ access_token: `tok-${calls}`, expires_in: 7200 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const mgr = createQQBotTokenManager({
      appId: "1020001",
      appSecret: "super-secret-value",
      fetchImpl: mockFetch,
      now: () => nowMs,
    });

    const [t1, t2] = await Promise.all([mgr.getAccessToken(), mgr.getAccessToken()]);
    expect(calls).toBe(1);
    expect(t1.accessToken).toBe("tok-1");
    expect(t2.accessToken).toBe("tok-1");

    // Invalidate triggers refresh
    mgr.invalidate();
    const t3 = await mgr.getAccessToken();
    expect(calls).toBe(2);
    expect(t3.accessToken).toBe("tok-2");

    // Advance within refresh skew window (expires_in - 60s)
    nowMs += 7150 * 1000;
    const t4 = await mgr.getAccessToken();
    expect(calls).toBe(3);
    expect(t4.accessToken).toBe("tok-3");
  });

  it("signs op:13 webhook challenge and verifies Ed25519 signatures fail-closed", () => {
    const secret = "my-qqbot-app-secret";
    const challenge = signQQBotWebhookChallenge(secret, "1700000000", "plain-token-abc");
    expect(challenge.plain_token).toBe("plain-token-abc");
    expect(challenge.signature).toMatch(/^[0-9a-f]{128}$/);

    // Verify op:0 signature
    const rawBody = JSON.stringify({ op: 0, t: "C2C_MESSAGE_CREATE", d: { id: "m1" } });
    const ts = "1700000001";
    const { privateKey } = deriveQQBotEd25519KeyPair(secret);
    const sigHex = crypto.sign(null, Buffer.from(`${ts}${rawBody}`, "utf8"), privateKey).toString("hex");

    expect(verifyQQBotWebhookSignature(secret, ts, rawBody, sigHex, { nowMs: 1_700_000_001_000 })).toBe(true);
    expect(verifyQQBotWebhookSignature(secret, ts, `${rawBody} `, sigHex, { nowMs: 1_700_000_001_000 })).toBe(false);
    expect(verifyQQBotWebhookSignature(secret, ts, rawBody, "00".repeat(64), { nowMs: 1_700_000_001_000 })).toBe(false);
    expect(verifyQQBotWebhookSignature(secret, ts, rawBody, undefined, { nowMs: 1_700_000_001_000 })).toBe(false);
    // Stale replay (> 300s skew) must be rejected
    expect(verifyQQBotWebhookSignature(secret, ts, rawBody, sigHex, { nowMs: 1_700_001_000_000 })).toBe(false);
  });

  it("handles C2C & Group @ inbound events, passive msg_id/msg_seq windows, media upload, and proactive guard", async () => {
    const store = openMemoryStore();
    let nowMs = 1_700_000_000_000;
    const postedCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

    const mockFetch: typeof fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("getAppAccessToken")) {
        return new Response(JSON.stringify({ access_token: "live-tok", expires_in: 7200 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      postedCalls.push({ url: u, body: parsedBody });
      if (u.endsWith("/files")) {
        return new Response(JSON.stringify({ file_info: "uploaded-file-info-1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ id: `sent-${postedCalls.length}`, timestamp: nowMs }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const auth = createQQBotTokenManager({
      appId: "1020001",
      appSecret: "test-secret",
      fetchImpl: mockFetch,
      now: () => nowMs,
    });
    const rest = createQQBotRestClient({ auth, fetchImpl: mockFetch });
    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1020001",
        appSecret: "test-secret",
        transport: "passive",
        sandbox: false,
        aliases: { "user-open-1": "小明", "group-open-1": "EMA同好会" },
        proactiveDailyLimit: 1,
      },
      store,
      auth,
      rest,
      now: () => nowMs,
    });

    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:", debounceMs: 5, maxWaitMs: 20 });
    const received: EmaInput[] = [];
    batcher.onBatch((batch) => {
      received.push(...batch);
    });
    const ctx: EmaCtx = {
      router,
      inputBatcher: batcher,
    };
    const handle = world.start(ctx);

    // 1. Group @ inbound event with image attachment
    const input = await world.handleInboundEvent({
      eventType: "GROUP_AT_MESSAGE_CREATE",
      data: {
        id: "msg-group-1",
        group_openid: "group-open-1",
        content: " 鱼鱼晚上好 ",
        timestamp: "2026-12-06T12:00:00Z",
        author: { member_openid: "user-open-1" },
        attachments: [
          { content_type: "image/png", filename: "sky.png", url: "https://cdn.example/sky.png", size: 1234 },
        ],
      },
    });
    expect(input?.partId).toBe("qqbot:group:group-open-1");
    expect(input?.metadata?.audience).toBe("mention");
    expect(input?.sender.name).toBe("小明");
    expect(input?.attachments?.[0]).toMatchObject({ kind: "image", fileName: "sky.png" });

    // 2. Two passive replies get atomic msg_seq = 1, then msg_seq = 2 (second with media upload)
    const r1 = await world.replyToChannel("qqbot:group:group-open-1", "晚上好呀");
    expect(r1.mode).toBe("passive");
    expect(postedCalls[0].url).toContain("/v2/groups/group-open-1/messages");
    expect(postedCalls[0].body).toMatchObject({
      content: "晚上好呀",
      msg_type: 0,
      msg_id: "msg-group-1",
      msg_seq: 1,
    });

    const r2 = await world.replyToChannel("qqbot:group:group-open-1", "看这张图", {
      attachment: { kind: "image", url: "https://cdn.example/reply.png" },
    });
    expect(r2.mode).toBe("passive");
    expect(postedCalls[1].url).toContain("/v2/groups/group-open-1/files");
    expect(postedCalls[2].body).toMatchObject({
      msg_type: 7,
      media: { file_info: "uploaded-file-info-1" },
      msg_id: "msg-group-1",
      msg_seq: 2,
    });

    // 3. Duplicate or older delayed events never reopen or rewind passive reply windows
    const dupRes = await world.handleInboundEvent({
      eventType: "GROUP_AT_MESSAGE_CREATE",
      data: {
        id: "msg-group-1",
        group_openid: "group-open-1",
        content: "duplicate delivery",
        timestamp: "2026-12-06T12:00:00Z",
        author: { member_openid: "user-open-1" },
      },
    });
    expect(dupRes).not.toBeNull();
    // Next passive reply is still seq=3 (not reset to 1!)
    const rSeq3 = await world.replyToChannel("qqbot:group:group-open-1", "第3条被动回复");
    expect(rSeq3.mode).toBe("passive");
    expect(postedCalls[postedCalls.length - 1].body).toMatchObject({ msg_seq: 3 });

    // Exhaust remaining passive allowance (seq 4 & 5); 6th reply must require proactive: true
    const first = postedCalls.length + 1;
    const messages = ["第4条\n第二行", "第5条"];
    const burst = await router.read("/world/qqbot/actions/message.post", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: "qqbot:group:group-open-1", messages, delayMs: 0 }),
    });
    expect(burst).toMatchObject({ sentCount: 2, sentMessages: messages,
      messageIds: [`sent-${first}`, `sent-${first + 1}`], messageId: `sent-${first + 1}` });
    expect(postedCalls.slice(-2).map(call => call.body.content)).toEqual(messages);
    await expect(world.replyToChannel("qqbot:group:group-open-1", "第6条超被动上限")).rejects.toThrow(
      /No active 60-minute passive reply window/,
    );

    // 4. Persistent proactive quota is enforced across separate world instances (e.g. one-shot CLI sends)
    //    and HTTP action requires strict literal proactive === true
    const badProactiveRes = await router.app.fetch(
      new Request("http://localhost/world/qqbot/actions/message.post", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channelId: "qqbot:group:group-open-1",
          message: "falsy string",
          proactive: "false",
        }),
      }),
    );
    expect(badProactiveRes.status).toBe(500);
    expect(await badProactiveRes.json()).toMatchObject({ok:false,blocked:true});

    const r3 = await world.replyToChannel("qqbot:group:group-open-1", "主动问候", { proactive: true });
    expect(r3.mode).toBe("proactive");

    const secondWorldInstance = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1020001",
        appSecret: "test-secret",
        transport: "passive",
        sandbox: false,
        proactiveDailyLimit: 1,
      },
      store,
      auth,
      rest,
      now: () => nowMs,
    });
    await expect(
      secondWorldInstance.replyToChannel("qqbot:group:group-open-1", "跨进程超配额", {
        proactive: true,
      }),
    ).rejects.toThrow(/Proactive daily quota/);

    // 5. Webhook handler enforces strict op:13 domain separation, rejects bad sig with 401, and ACKs { op: 12, d: 0 }
    const forgedChallenge = await world.handleWebhookRequest(
      new Headers({ "content-type": "application/json" }),
      JSON.stringify({ op: 13, d: { plain_token: '{"op":0,"t":"C2C_MESSAGE_CREATE"}', event_ts: "1700000000" } }),
    );
    expect(forgedChallenge.status).toBe(400);

    const challengeRes = await world.handleWebhookRequest(
      new Headers({ "content-type": "application/json" }),
      JSON.stringify({ op: 13, d: { plain_token: "pt-1", event_ts: "1700000000" } }),
    );
    expect(challengeRes.status).toBe(200);
    const challengeJson = (await challengeRes.json()) as { plain_token: string; signature: string };
    expect(challengeJson.plain_token).toBe("pt-1");
    expect(challengeJson.signature).toMatch(/^[0-9a-f]{128}$/);

    const badSigRes = await world.handleWebhookRequest(
      new Headers({
        "content-type": "application/json",
        "x-signature-ed25519": "00".repeat(64),
        "x-signature-timestamp": "1700000005",
      }),
      JSON.stringify({
        op: 0,
        t: "C2C_MESSAGE_CREATE",
        d: { id: "msg-bad", content: "hi", author: { user_openid: "u2" } },
      }),
    );
    expect(badSigRes.status).toBe(401);

    // Valid signed webhook op:0 succeeds with exact { op: 12, d: 0 } ACK and persists C2C message
    const c2cPayload = Buffer.from(
      JSON.stringify({
        op: 0,
        t: "C2C_MESSAGE_CREATE",
        d: { id: "msg-c2c-1", content: "单聊测试", author: { user_openid: "user-open-2" } },
      }),
      "utf8",
    );
    const ts = "1700000009";
    const { privateKey } = deriveQQBotEd25519KeyPair("test-secret");
    const validSig = crypto
      .sign(null, Buffer.concat([Buffer.from(ts, "utf8"), c2cPayload]), privateKey)
      .toString("hex");
    const goodSigRes = await world.handleWebhookRequest(
      new Headers({
        "content-type": "application/json",
        "x-signature-ed25519": validSig,
        "x-signature-timestamp": ts,
      }),
      c2cPayload,
    );
    expect(goodSigRes.status).toBe(200);
    expect(await goodSigRes.json()).toEqual({ op: 12, d: 0 });
    expect(store.readRecent("qqbot:c2c:user-open-2", 10)).toHaveLength(1);

    handle.dispose();
  });

  it("opens the selected device before a reply and reads the same acknowledged messages", async () => {
    const store=openMemoryStore(), router=new SimpleEmaRouter();
    const now=Date.now(),channelId="qqbot:group:offline";
    const order:string[]=[];
    let available=false, missingId=false;
    const mock:typeof fetch=async url=>{
      if(String(url).includes("getAppAccessToken"))return Response.json({access_token:"fixture",expires_in:7200});
      order.push("transport");
      return Response.json({id:missingId?undefined:"ack",timestamp:now});
    };
    const config={dbPath:":memory:",appId:"fixture",appSecret:"fixture",transport:"passive" as const,sandbox:false};
    const auth=createQQBotTokenManager({...config,fetchImpl:mock});
    const world=createQQBotWorld({config,store,auth,rest:createQQBotRestClient({auth,fetchImpl:mock}),now:()=>now});
    const inputBatcher=new SimpleEmaInputBatcher({dbPath:":memory:",debounceMs:5,maxWaitMs:20});
    const handle=world.start({router,inputBatcher} as unknown as EmaCtx);
    try{
      await world.handleInboundEvent({eventType:"GROUP_AT_MESSAGE_CREATE",data:{
        id:"inbound",group_openid:"offline",author:{member_openid:"peer"},
        content:"在吗？",timestamp:new Date(now-1000).toISOString()}});
      world.bindResponseGate(()=>available,async (channel,passive,via)=>{
        expect(channel).toBe(channelId);
        expect(passive).toBe(true);
        order.push("open:"+via);
        return {valid:()=>via==="phone",posted:async ()=>{
          order.push(store.readRecent(channel,1)[0]!.id);
          available=false;
        }};
      });
      const post=(via:string,messages=["在。"])=>router.app.request("/world/qqbot/actions/message.post",{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({channelId,messages,delayMs:0,via})});
      expect((await post("other")).status).toBe(400);
      expect(await (await post("phone")).json()).toMatchObject({ok:false,blocked:true});
      available=true;
      expect(await (await post("computer")).json()).toMatchObject({ok:false,blocked:true});
      expect(order).toEqual(["open:computer"]);
      const burst=await (await post("phone",["在。","第二句"])).json();
      expect(burst).toMatchObject({ok:true,partial:true,sentMessages:["在。"],messageIds:["ack"]});
      expect(burst).not.toHaveProperty("blocked");
      const page=await router.read<{items:EmaInput[]}>("/world/qqbot/channels/"+encodeURIComponent(channelId)+"/items?limit=30");
      expect(order).toEqual(["open:computer","open:phone","transport","ack"]);
      expect(page.items.map(m=>m.id)).toEqual(["inbound","ack"]);
      expect(page.items[1]).toMatchObject({world:"qqbot",partId:channelId,sender:{id:"bot:fixture"},metadata:{direction:"outbound"}});
      available=true;
      missingId=true;
      const unconfirmed=await post("phone");
      expect(unconfirmed.status).toBe(500);
      expect(await unconfirmed.json().catch(()=>({}))).not.toHaveProperty("blocked");
      world.bindResponseGate(()=>true,async()=>{throw Error("Device turn expired");});
      const expired=await post("phone");
      expect(await expired.json()).toMatchObject({ok:false,blocked:true,error:"Device turn expired"});
      expect(order.slice(4)).toEqual(["open:phone","transport"]);
    }finally{handle.dispose();}
  });

  it("routes target persona deterministically and fails closed when ambiguous", () => {
    expect(
      resolveQQBotTargetPersona({ defaultPersona: "sakana-kawaii" }, "qqbot:c2c:u1", [
        "aoi_rei",
        "sakana-kawaii",
      ]),
    ).toBe("sakana-kawaii");

    expect(
      resolveQQBotTargetPersona(
        { defaultPersona: "sakana-kawaii", personaByOpenId: { g1: "aoi_rei" } },
        "qqbot:group:g1",
        ["aoi_rei", "sakana-kawaii"],
      ),
    ).toBe("aoi_rei");

    expect(resolveQQBotTargetPersona({}, "qqbot:c2c:u1", ["aoi_rei"])).toBe("aoi_rei");

    expect(() =>
      resolveQQBotTargetPersona({}, "qqbot:c2c:u1", ["aoi_rei", "sakana-kawaii"]),
    ).toThrow(/Multiple personas exist/);
  });

  it("supports live probeConnection (including friendly IP whitelist diagnostics) and hot reconfigure", async () => {
    const store = openMemoryStore();
    const failFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ code: 11298, message: "ip 203.0.113.42 not in whitelist" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    const okFetch: typeof fetch = async (url) => {
      if (String(url).includes("getAppAccessToken")) {
        return new Response(JSON.stringify({ access_token: "ok-tok", expires_in: 7200 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ url: "wss://api.sgroup.qq.com/websocket" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const failAuth = createQQBotTokenManager({
      appId: "1020001",
      appSecret: "sec-1",
      fetchImpl: failFetch,
    });
    const failRest = createQQBotRestClient({ auth: failAuth, fetchImpl: failFetch });
    const worldFail = createQQBotWorld({
      config: { dbPath: ":memory:", appId: "1020001", appSecret: "sec-1", transport: "passive", sandbox: false },
      store,
      auth: failAuth,
      rest: failRest,
    });
    const failed = await worldFail.probeConnection();
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("AppID 或 AppSecret");

    const okAuth = createQQBotTokenManager({
      appId: "1020001",
      appSecret: "sec-1",
      fetchImpl: okFetch,
    });
    const okRest = createQQBotRestClient({ auth: okAuth, fetchImpl: okFetch });
    const worldOk = createQQBotWorld({
      config: { dbPath: ":memory:", appId: "1020001", appSecret: "sec-1", transport: "passive", sandbox: false },
      store,
      auth: okAuth,
      rest: okRest,
    });
    const passed = await worldOk.probeConnection();
    expect(passed).toEqual({ ok: true, gatewayUrl: "wss://api.sgroup.qq.com/websocket" });

    worldOk.reconfigure({ appId: "1020002", defaultPersona: "aoi_rei", transport: "passive" });
    expect(worldOk.getStatus()).toMatchObject({
      appId: "1020002",
      defaultPersona: "aoi_rei",
      transport: "passive",
    });
  });

  it("drives WebSocket Gateway op:10 Hello -> op:2 Identify (1<<25) -> op:0 Dispatch", async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    const receivedEvents: QQBotEventEnvelope[] = [];
    let fakeSocket: (QQBotWebSocketLike & { emitMessage: (obj: unknown) => void }) | null = null;

    const mockFetch: typeof fetch = async (url) => {
      const u = String(url);
      if (u.includes("getAppAccessToken")) {
        return new Response(JSON.stringify({ access_token: "gw-tok", expires_in: 7200 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ url: "wss://api.sgroup.qq.com/websocket" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const auth = createQQBotTokenManager({
      appId: "1020001",
      appSecret: "gw-secret",
      fetchImpl: mockFetch,
    });
    const rest = createQQBotRestClient({ auth, fetchImpl: mockFetch });

    const gateway = new QQBotGatewayClient({
      auth,
      rest,
      onEvent: (env) => {
        receivedEvents.push(env);
      },
      webSocketFactory: () => {
        const listeners = new Map<string, Array<(ev: any) => void>>();
        const sock: QQBotWebSocketLike & { emitMessage: (obj: unknown) => void } = {
          readyState: 1,
          send(data: string) {
            sentPayloads.push(JSON.parse(data));
          },
          close() {
            this.readyState = 3;
          },
          addEventListener(type: string, listener: (ev: any) => void) {
            const list = listeners.get(type) ?? [];
            list.push(listener);
            listeners.set(type, list);
          },
          emitMessage(obj: unknown) {
            for (const fn of listeners.get("message") ?? []) {
              fn({ data: JSON.stringify(obj) });
            }
          },
        };
        fakeSocket = sock;
        return sock;
      },
    });

    await gateway.connect();
    expect(fakeSocket).not.toBeNull();

    fakeSocket!.emitMessage({ op: 10, d: { heartbeat_interval: 60_000 } });
    // Identify is async because it fetches access token
    await new Promise((r) => setTimeout(r, 15));
    expect(sentPayloads[0]).toMatchObject({
      op: 2,
      d: {
        token: "QQBot gw-tok",
        intents: QQBOT_INTENT_GROUP_AND_C2C,
      },
    });

    fakeSocket!.emitMessage({
      op: 0,
      s: 1,
      t: "READY",
      d: { session_id: "sess-123" },
    });
    fakeSocket!.emitMessage({
      op: 0,
      s: 2,
      t: "GROUP_AT_MESSAGE_CREATE",
      id: "evt-2",
      d: { id: "m-2", group_openid: "g-1", content: "hi", author: { member_openid: "u-1" } },
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(gateway.state).toBe("ready");
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0].eventType).toBe("GROUP_AT_MESSAGE_CREATE");
    gateway.close();
    expect(gateway.state).toBe("closed");
  });

  it("decodes QQ <faceType=...> inline tags and preserves image attachment dimensions", async () => {
    expect(
      decodeQQFaceTags('<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ=="> 怎么没喊我'),
    ).toBe("[呆] 怎么没喊我");
    expect(decodeQQFaceTags('<faceType=1,faceId="178",ext="invalid-base64">')).toBe("[QQ表情#178]");

    const store = SqliteWorldStore.open(":memory:", "qqbot");
    stores.push(store);
    const received: EmaInput[] = [];
    const world = createQQBotWorld({
      config: { dbPath: ":memory:", appId: "102", appSecret: "sec", transport: "passive" },
      store,
      onInbound: (inp) => {
        received.push(inp);
      },
    });
    const parsed = await world.handleInboundEvent({
      eventType: "C2C_MESSAGE_CREATE",
      data: {
        id: "msg-face-img-1",
        content: '<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">',
        author: { user_openid: "u-open-1" },
        attachments: [
          {
            content_type: "image/jpeg",
            url: "//multimedia.nt.qq.com.cn/download?id=123",
            filename: "sticker.jpg",
            size: 12345,
            width: 512,
            height: 512,
          },
        ],
      },
    });

    expect(parsed?.content).toBe("[呆]");
    expect(parsed?.attachments).toHaveLength(1);
    expect(parsed?.attachments?.[0]).toMatchObject({
      kind: "image",
      url: "https://multimedia.nt.qq.com.cn/download?id=123",
      mimeType: "image/jpeg",
      width: 512,
      height: 512,
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(received).toHaveLength(1);
  });

  it("supports push-only SnowLuma/OneBot observer faces, afterMessageId query, reactive faceType=4 enrichment, and official-limit warnings", async () => {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    stores.push(store);
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:", debounceMs: 5000 });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      // 1. Without observer configured: status warns clearly about Tencent official protocol limit
      const unconfiguredWorld = createQQBotWorld({
        config: { dbPath: ":memory:", appId: "102", appSecret: "sec", transport: "passive" },
        store,
      });
      const statusBefore = unconfiguredWorld.getStatus() as {
        observer: { active: boolean; configured: boolean; warning: string | null };
        warnings: string[];
      };
      expect(statusBefore.observer.active).toBe(false);
      expect(statusBefore.observer.warning).toBe(QQBOT_OFFICIAL_FACE_LIMIT_WARNING);
      expect(statusBefore.warnings).toContain(QQBOT_OFFICIAL_FACE_LIMIT_WARNING);

      const anchorMsg = await unconfiguredWorld.handleInboundEvent({
        eventType: "C2C_MESSAGE_CREATE",
        data: {
          id: "msg-anchor-1",
          content: "刚才怎么没喊我",
          timestamp: "2026-12-07T02:54:30+08:00",
          author: { user_openid: "u-open-1" },
        },
      });
      expect(anchorMsg?.id).toBe("msg-anchor-1");

      // faceType=4 without observer attaches faceEnrichmentWarning
      const missedFace = await unconfiguredWorld.handleInboundEvent({
        eventType: "C2C_MESSAGE_CREATE",
        data: {
          id: "msg-face-no-obs",
          content: '<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">',
          timestamp: "2026-12-07T02:54:35+08:00",
          author: { user_openid: "u-open-1" },
        },
      });
      expect(missedFace?.content).toBe("[呆]");
      expect(missedFace?.attachments).toBeUndefined();
      expect(missedFace?.metadata?.faceEnrichmentWarning).toBe(QQBOT_OFFICIAL_FACE_LIMIT_WARNING);

      // 2. With observerToken mounted on router: verifies Bearer auth, ingests SnowLuma OneBot 11 push,
      // queries faces after anchorMessageId, and reactively enriches faceType=4 with gxh.vip.qq.com URL
      const world = createQQBotWorld({
        config: {
          dbPath: ":memory:",
          appId: "102",
          appSecret: "sec",
          transport: "passive",
          observerToken: "snowluma-secret-123",
        },
        store,
      });
      const disp = world.start({ router, inputBatcher: batcher } as unknown as EmaCtx);

      // Unauthorized push rejected with 401
      const unauthRes = await router.app.request("/world/qqbot/observer/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ summary: "[呆]", emoji_id: "bfe267541b157c979d28e4a335091626" }),
      });
      expect(unauthRes.status).toBe(401);

      // Authorized SnowLuma OneBot 11 message_sent push signed with X-Signature: sha1=<hmac>
      const faceTsSec = Math.floor(Date.parse("2026-12-07T02:54:40+08:00") / 1000);
      const pushBodyStr = JSON.stringify({
        post_type: "message_sent",
        message_type: "private",
        time: faceTsSec,
        user_id: "1113181943",
        message_id: 9001,
        message: [
          {
            type: "mface",
            data: {
              emoji_package_id: 10020,
              emoji_id: "bfe267541b157c979d28e4a335091626",
              summary: "[呆]",
            },
          },
        ],
      });
      const hmacSig =
        "sha1=" +
        crypto.createHmac("sha1", "snowluma-secret-123").update(pushBodyStr, "utf8").digest("hex");
      const pushRes = await router.app.request("/world/qqbot/observer/push", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature": hmacSig,
        },
        body: pushBodyStr,
      });
      expect(pushRes.status).toBe(200);
      const pushJson = (await pushRes.json()) as {
        ok: boolean;
        accepted: number;
        observer: { active: boolean; warning: string | null };
      };
      expect(pushJson.ok).toBe(true);
      expect(pushJson.accepted).toBe(1);
      expect(pushJson.observer.active).toBe(true);
      expect(pushJson.observer.warning).toBeNull();

      // Query faces after anchorMessageId -> returns the pushed [呆] face with gxh.vip.qq.com URL
      const queryRes = await router.app.request(
        "/world/qqbot/observer/faces?afterMessageId=msg-anchor-1",
      );
      expect(queryRes.status).toBe(200);
      const queryJson = (await queryRes.json()) as {
        anchorMessageId: string;
        faces: Array<{ summary: string; url: string; packageId?: string; emojiId?: string }>;
      };
      expect(queryJson.anchorMessageId).toBe("msg-anchor-1");
      expect(queryJson.faces).toHaveLength(1);
      expect(queryJson.faces[0]).toMatchObject({
        summary: "[呆]",
        url: "https://gxh.vip.qq.com/club/item/parcel/item/bf/bfe267541b157c979d28e4a335091626/200x200.png",
        packageId: "10020",
        emojiId: "bfe267541b157c979d28e4a335091626",
      });

      // Unknown afterMessageId returns 404
      const missingRes = await router.app.request(
        "/world/qqbot/observer/faces?afterMessageId=nonexistent-id",
      );
      expect(missingRes.status).toBe(404);

      // Official QQ Bot receives <faceType=4> [呆] at 02:54:41 -> automatically enriched with sticker URL!
      const enriched = await world.handleInboundEvent({
        eventType: "C2C_MESSAGE_CREATE",
        data: {
          id: "msg-face-enriched-1",
          content: '<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">',
          timestamp: "2026-12-07T02:54:41+08:00",
          author: { user_openid: "u-open-1" },
        },
      });
      expect(enriched?.content).toBe("[呆]");
      expect(enriched?.metadata?.audience).toBe("direct");
      expect(enriched?.attachments).toHaveLength(1);
      expect(enriched?.attachments?.[0]).toMatchObject({
        kind: "sticker",
        url: "https://gxh.vip.qq.com/club/item/parcel/item/bf/bfe267541b157c979d28e4a335091626/200x200.png",
        platformRef: "mface:10020:bfe267541b157c979d28e4a335091626",
      });

      // Official QQ Bot receives GROUP_MESSAGE_CREATE (non-@ full group message) with <faceType=4> [呆]
      const enrichedGroup = await world.handleInboundEvent({
        eventType: "GROUP_MESSAGE_CREATE",
        data: {
          id: "msg-group-full-face-1",
          group_openid: "group-open-9298",
          content: '<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">',
          timestamp: "2026-12-07T02:54:42+08:00",
          author: { member_openid: "u-open-1" },
        },
      });
      expect(enrichedGroup?.partId).toBe("qqbot:group:group-open-9298");
      expect(enrichedGroup?.metadata?.audience).toBeUndefined();
      expect(enrichedGroup?.content).toBe("[呆]");
      expect(enrichedGroup?.attachments).toHaveLength(1);
      expect(enrichedGroup?.attachments?.[0]).toMatchObject({
        kind: "sticker",
        url: "https://gxh.vip.qq.com/club/item/parcel/item/bf/bfe267541b157c979d28e4a335091626/200x200.png",
      });

      // 3. Pure Push late arrival (zero timeout!): Official QQ Bot arrives FIRST, SnowLuma pushes 2s LATER
      const lateMatches: Array<{ messageId: string; url?: string }> = [];
      const lateBatcher = new SimpleEmaInputBatcher({ dbPath: ":memory:", debounceMs: 5000 });
      const lateWorld = createQQBotWorld({
        config: {
          dbPath: ":memory:",
          appId: "102",
          appSecret: "sec",
          transport: "passive",
          observerToken: "snowluma-secret-123",
        },
        store,
        onObserverFaceLateMatch: (m) => {
          expect(Object.keys(m).sort()).toEqual(["attachment", "channelId", "messageId"]);
          lateMatches.push({ messageId: m.messageId, url: m.attachment.url });
          lateBatcher.attachToPending(
            { world: "qqbot", partId: m.channelId, id: m.messageId },
            [m.attachment],
          );
        },
      });
      const lateRouter = new SimpleEmaRouter();
      const lateDisp = lateWorld.start({
        router: lateRouter,
        inputBatcher: lateBatcher,
      } as unknown as EmaCtx);

      // Official QQ Bot arrives at 03:00:00 (0ms wait, enters lateBatcher pending queue without attachments)
      const hugExt = Buffer.from(JSON.stringify({ text: "[抱抱]" })).toString("base64");
      const firstIn = await lateWorld.handleInboundEvent({
        eventType: "GROUP_MESSAGE_CREATE",
        data: {
          id: "msg-late-push-1",
          group_openid: "group-open-9298",
          content: `<faceType=4,faceId="",ext="${hugExt}">`,
          timestamp: "2026-12-07T03:00:00+08:00",
          author: { member_openid: "u-open-1" },
        },
      });
      expect(firstIn?.content).toBe("[抱抱]");
      expect(firstIn?.attachments).toBeUndefined();

      // SnowLuma pushes the real GIF 2 seconds later -> patches the pending InputBatcher row in-place!
      lateWorld.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        time: Math.floor(Date.parse("2026-12-07T03:00:02+08:00") / 1000),
        group_id: "929821850",
        user_id: "1113181943",
        message: [
          {
            type: "image",
            data: {
              summary: "[抱抱]",
              url: "https://gxh.vip.qq.com/club/item/parcel/item/8a/8aa49b0d8f536c3060d457e429cb1b1c/raw300.gif",
            },
          },
        ],
      });
      expect(lateMatches).toEqual([
        {
          messageId: "msg-late-push-1",
          url: "https://gxh.vip.qq.com/club/item/parcel/item/8a/8aa49b0d8f536c3060d457e429cb1b1c/raw300.gif",
        },
      ]);
      const flushedLate = await lateBatcher.flush();
      expect(flushedLate).toHaveLength(1);
      expect(flushedLate[0].attachments).toHaveLength(1);
      expect(flushedLate[0].attachments?.[0].url).toBe(
        "https://gxh.vip.qq.com/club/item/parcel/item/8a/8aa49b0d8f536c3060d457e429cb1b1c/raw300.gif",
      );

      lateDisp.dispose();
      lateBatcher.dispose();
      disp.dispose();
    } finally {
      warnSpy.mockRestore();
      batcher.dispose();
    }
  });

  it("supports real bidirectional Reverse WebSocket (/world/qqbot/observer/ws) with active get_group_msg_history RPC enrichment", async () => {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    stores.push(store);
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:", debounceMs: 5000 });
    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "102",
        appSecret: "sec",
        transport: "passive",
        observerToken: "ws-secret-999",
        observerGroups: ["929821850"],
      },
      store,
    });
    const disp = world.start({ router, inputBatcher: batcher } as unknown as EmaCtx);

    const srv = http.createServer((_req, res) => {
      res.statusCode = 404;
      res.end();
    });
    srv.on("upgrade", (req, socket, head) => {
      world.handleObserverWsUpgrade(req, socket, head);
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const port = (srv.address() as { port: number }).port;

    const receivedRpcActions: string[] = [];
    const clientWs = new WebSocket(
      `ws://127.0.0.1:${port}/world/qqbot/observer/ws?access_token=ws-secret-999`,
    );

    try {
      await new Promise<void>((resolve, reject) => {
        clientWs.addEventListener("open", () => resolve());
        clientWs.addEventListener("error", (e) => reject(e));
      });

      // Mock SnowLuma answering get_group_msg_history over the exact same Reverse WebSocket
      const faceTsSec = Math.floor(Date.parse("2026-12-07T04:00:00+08:00") / 1000);
      clientWs.addEventListener("message", (evt) => {
        const req = JSON.parse(String(evt.data)) as {
          action?: string;
          params?: Record<string, unknown>;
          echo?: string;
        };
        if (req.action) receivedRpcActions.push(req.action);
        if (req.action === "get_group_msg_history" && req.echo) {
          clientWs.send(
            JSON.stringify({
              status: "ok",
              retcode: 0,
              echo: req.echo,
              data: {
                messages: [
                  {
                    time: faceTsSec,
                    message_id: 77701,
                    group_id: 929821850,
                    user_id: 1113181943,
                    message: [
                      {
                        type: "image",
                        data: {
                          summary: "[呆]",
                          url: "https://gxh.vip.qq.com/club/item/parcel/item/8a/8aa49b0d8f536c3060d457e429cb1b1c/raw300.gif",
                        },
                      },
                    ],
                  },
                ],
              },
            }),
          );
        }
      });

      expect(world.getObserverStatus().ws.connected).toBe(true);
      expect(world.getObserverStatus().ws.mode).toBe("reverse-ws");
      expect(world.getObserverStatus().active).toBe(true);
      expect(world.getObserverStatus().warning).toBeNull();

      // Official QQ Bot receives <faceType=4> [呆] with NO prior push cached locally
      const inbound = await world.handleInboundEvent({
        eventType: "GROUP_MESSAGE_CREATE",
        data: {
          id: "msg-ws-rpc-1",
          group_openid: "group-open-9298",
          content: '<faceType=4,faceId="",ext="eyJ0ZXh0IjoiW+WRhl0ifQ==">',
          timestamp: "2026-12-07T04:00:01+08:00",
          author: { member_openid: "u-open-1" },
        },
      });
      expect(inbound?.attachments).toBeUndefined();

      // Pre-dispatch enrichment actively calls get_group_msg_history over WebSocket and attaches the GIF!
      const enrichedBatch = await world.ensureBatchFacesEnriched([inbound!]);
      expect(receivedRpcActions).toContain("get_group_msg_history");
      expect(enrichedBatch[0].attachments).toHaveLength(1);
      expect(enrichedBatch[0].attachments?.[0]).toMatchObject({
        kind: "sticker",
        url: "https://gxh.vip.qq.com/club/item/parcel/item/8a/8aa49b0d8f536c3060d457e429cb1b1c/raw300.gif",
      });
    } finally {
      clientWs.close();
      srv.close();
      disp.dispose();
      batcher.dispose();
    }
  });

  it("uses the installed World instead of opening a competing gateway, database or actor session", async () => {
    const root = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "ema-qq-client-"));
    const cfg = ensureEmaGlobalConfig({ dataRoot: root.path });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const target = new URL(url);
      expect(target.origin).toBe("http://localhost:12345");
      const route = target.pathname.replace("/api/plugins/@penguinharness/use-ema", "");
      requests.push(route);
      if (route === "/world/routes") return Response.json({routes: []});
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({channelId:"qqbot:group:fixture", message:"test", proactive:false});
      return Response.json({ok:true, messageId:"fixture"});
    });
    try {
      const args = ["--config", cfg.configPath];
      await expect(runQQBotCli("run", args)).rejects.toThrow("UseEma starts");
      await expect(runQQBotCli("send", [...args, "--group", "fixture", "-m", "test"])).rejects.toThrow("World offline");
      expect(requests).toEqual([]);
      fs.writeFileSync(path.join(root.path, "server.lock"), JSON.stringify({port:12345}));
      await runQQBotCli("send", [...args, "--group", "fixture", "-m", "test"]);
      expect(requests).toEqual(["/world/routes", "/world/qqbot/actions/message.post"]);
      expect(fs.existsSync(qqBotConfig(cfg).dbPath)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      output.mockRestore();
      root.remove();
    }
  });

  it("supports headless SSH setup and status --no-probe without ever printing appSecret", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-qqbot-cli-"));
    const { configPath } = ensureEmaGlobalConfig({ dataRoot: tmpDir });
    const secretFile = path.join(tmpDir, "qqbot.secret");
    const secretValue = "ultra-secret-token-never-print-999";
    fs.writeFileSync(secretFile, `${secretValue}\n`, { mode: 0o600 });

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a) => {
      logs.push(a.map(String).join(" "));
    });

    try {
      await runQQBotCli("setup", [
        "--config",
        configPath,
        "--app-id",
        "102999999",
        "--app-secret-file",
        secretFile,
        "--transport",
        "websocket",
        "--persona",
        "aoi_rei",
      ]);

      const setupOut = JSON.parse(logs.pop()!);
      expect(setupOut).toMatchObject({
        ok: true,
        appId: "102999999",
        secretMode: "file",
        transport: "websocket",
        defaultPersona: "aoi_rei",
      });
      expect(JSON.stringify(setupOut)).not.toContain(secretValue);

      await runQQBotCli("status", ["--config", configPath, "--no-probe"]);
      const statusOut = JSON.parse(logs.pop()!);
      expect(statusOut).toMatchObject({
        configured: true,
        appId: "102999999",
        hasSecret: true,
        secretSource: "file",
        transport: "websocket",
        defaultPersona: "aoi_rei",
        probed: false,
      });
      expect(JSON.stringify(statusOut)).not.toContain(secretValue);

      // Inline secret mode sets 0600 permissions on POSIX
      const inlineConfigPath = path.join(tmpDir, "inline-config.toml");
      await runQQBotCli("setup", [
        "--config",
        inlineConfigPath,
        "--app-id",
        "102888888",
        "--app-secret",
        secretValue,
      ]);
      const inlineOut = logs.pop()!;
      expect(inlineOut).not.toContain(secretValue);
      if (process.platform !== "win32") {
        const mode = fs.statSync(inlineConfigPath).mode & 0o777;
        expect(mode).toBe(0o600);
      }
    } finally {
      spy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("QQ settings", () => {
  const settings = (qqbot: Record<string, unknown>) => qqBotConfig({
    configPath: "fixture", world: {dataDir: ".", sections: {qqbot}},
  });

  it("distinguishes an absent, zero and invalid QQ limit", () => {
    const parse = (x: unknown) =>
      settings({ proactive_daily_limit: x })?.proactiveDailyLimit;
    expect(parse(undefined)).toBeUndefined();
    expect(parse(0)).toBe(0);
    expect(parse(5)).toBe(5);
    for (const x of [-1, "4", 1.2, NaN]) expect(() => parse(x)).toThrow(/proactive_daily_limit/);
  });

  it("uses the explicit observed bot identity, not a name, app ID or inferred account", () => {
    const parse = (x: unknown) =>
      settings({ observer_bot_user_id: x })?.observerBotUserId;
    expect(parse(undefined)).toBeUndefined();
    expect(parse(" 12345 ")).toBe("12345");
    for (const x of ["", "display name", 123]) expect(() => parse(x)).toThrow(/observer_bot_user_id/);
  });

  it("requires one-to-one human links distinct from the observer bot identity", () => {
    const parse = (links: unknown) =>
      settings({ observer_bot_user_id: "901", observer_user_map: links });
    expect(parse({ a: "123", b: "456" })?.observerUserMap).toEqual({ a: "123", b: "456" });
    for (const x of [{ a: 123 }, { a: "901" }, { a: "123", b: "123" }, { a: "nickname" }, []]) {
      expect(() => parse(x)).toThrow(/observer_user_map/);
    }
  });

  it("resolveQQBotAppSecret blocks symlinks and oversized secret files", () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "ema-qq-secret-"));
    const tmpDir = temp.path;
    const secretFile = path.join(tmpDir, "qq.secret");
    fs.writeFileSync(secretFile, "valid-secret-value\n", "utf8");
    expect(resolveQQBotAppSecret({ appSecretFile: secretFile })).toBe("valid-secret-value");

    const symSecret = path.join(tmpDir, "qq-link.secret");
    fs.symlinkSync(secretFile, symSecret);
    expect(() => resolveQQBotAppSecret({ appSecretFile: symSecret })).toThrow(/symlink/i);

    const bigSecret = path.join(tmpDir, "qq-big.secret");
    fs.writeFileSync(bigSecret, "x".repeat(5000), "utf8");
    expect(() => resolveQQBotAppSecret({ appSecretFile: bigSecret })).toThrow(/exceeds maximum/i);
  });

  it("rejects malformed qqbot channel_id prefixes when this World reads its settings", () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "ema-qq-channel-"));
    const cfg = ensureEmaGlobalConfig({dataRoot: temp.path});
    // Malformed qqbot channel_id missing 'qqbot:' prefix must panic fail-fast
    updateEmaActivitiesPersonaSection(cfg.configPath, "sakana-kawaii", () => ({
      world: "qqbot",
      channel_id: "group:MISSING_PREFIX",
    }));
    expect(() => qqBotConfig(loadEmaGlobalConfig(cfg.configPath))).toThrow(/must start with 'qqbot:c2c:' or 'qqbot:group:'/);

    // Valid qqbot:group: prefix loads cleanly
    updateEmaActivitiesPersonaSection(cfg.configPath, "sakana-kawaii", () => ({
      world: "qqbot",
      channel_id: "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
    }));
    const validReloaded = loadEmaGlobalConfig(cfg.configPath);
    expect(() => qqBotConfig(validReloaded)).not.toThrow();
    expect(validReloaded.activities?.personas["sakana-kawaii"]?.channelId).toBe(
      "qqbot:group:GROUP_OPENID_EXAMPLE_0001",
    );
  });
});
