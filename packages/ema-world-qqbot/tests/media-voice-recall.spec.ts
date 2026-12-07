import { describe, expect, it } from "vitest";
import {
  SimpleEmaInputBatcher,
  SimpleEmaRouter,
  SqliteWorldStore,
  encodePcmToSilk,
  isSilkBuffer,
  type EmaTtsSynthesizer,
  type EmaWorldRegistry,
} from "@prism-shadow/EverMemoryArchive";
import {
  QQBOT_MAX_MEDIA_BYTES,
  createQQBotRestClient,
  createQQBotWorld,
} from "../src/index.js";

function makeFakeAuth() {
  return {
    getAccessToken: async () => ({ accessToken: "fake-token", expiresAt: Date.now() + 60_000 }),
    invalidate: () => {},
  };
}

function makeTestCtx() {
  const router = new SimpleEmaRouter();
  const inputBatcher = new SimpleEmaInputBatcher({ debounceMs: 5, maxWaitMs: 10 });
  const registry: EmaWorldRegistry = {
    register: () => ({ dispose: () => {} }),
    get: () => undefined,
    list: () => [],
  };
  return { router, inputBatcher, registry };
}

function generateTestPcm24k(durationSec = 0.25): Uint8Array {
  const samples = Math.floor(24_000 * durationSec);
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 520 * i) / 24_000) * 10000), i * 2);
  }
  return new Uint8Array(buf);
}

describe("QQBot local file_data upload, TTS .silk voice bubble, concurrency & recall security", () => {
  it("uploads Base64 file_data up to exact 5 MiB, clears wire content for audio, requires platform ID, and recalls", async () => {
    const calls: Array<{ method: string; url: string; body?: any }> = [];
    const rest = createQQBotRestClient({
      auth: makeFakeAuth(),
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, url, body });
        if (url.endsWith("/files")) {
          return new Response(JSON.stringify({ file_info: "file_info_abc123" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ id: "qq-msg-999", timestamp: "2026-12-07T15:00:00Z" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    // Exact 5 MiB boundary passes validation & upload
    const exact5MiB = Buffer.alloc(QQBOT_MAX_MEDIA_BYTES, 7).toString("base64");
    const exactUpload = await rest.uploadMedia("users", "USER_OPEN_1", {
      kind: "image",
      fileName: "exact.png",
      fileDataBase64: exact5MiB,
    });
    expect(exactUpload.file_info).toBe("file_info_abc123");

    const silk = await encodePcmToSilk(generateTestPcm24k(0.2), 24_000);
    const sendRes = await rest.sendC2CMessage("USER_OPEN_1", "", null, {
      kind: "audio",
      mimeType: "audio/silk",
      fileName: "voice.silk",
      fileDataBase64: Buffer.from(silk.data).toString("base64"),
    });
    expect(sendRes.id).toBe("qq-msg-999");

    const audioUpload = calls[1];
    expect(audioUpload.body.file_type).toBe(3);
    expect(audioUpload.body.url).toBeUndefined();

    const audioSend = calls[2];
    expect(audioSend.body.msg_type).toBe(7);
    expect(audioSend.body.content).toBe("");

    await rest.recallC2CMessage("USER_OPEN_1", "qq-msg-999");
    await rest.recallGroupMessage("GROUP_OPEN_1", "qq-grp-888");
    expect(calls[3]).toMatchObject({
      method: "DELETE",
      url: expect.stringContaining("/v2/users/USER_OPEN_1/messages/qq-msg-999"),
    });
    expect(calls[4]).toMatchObject({
      method: "DELETE",
      url: expect.stringContaining("/v2/groups/GROUP_OPEN_1/messages/qq-grp-888"),
    });
  });

  it("rejects malformed/whitespace Base64, 5 MiB + 1 byte, XOR violation, and missing platform message id", async () => {
    const rest = createQQBotRestClient({
      auth: makeFakeAuth(),
      fetchImpl: async () => new Response(JSON.stringify({}), { status: 200 }),
    });

    await expect(
      rest.uploadMedia("users", "U1", { kind: "image", fileDataBase64: "not!!valid!!b64" }),
    ).rejects.toThrow(/Base64/i);

    await expect(
      rest.uploadMedia("users", "U1", { kind: "image", fileDataBase64: "AAAA\nBBBB" }),
    ).rejects.toThrow(/Base64/i);

    const fiveMiBPlus1 = Buffer.alloc(QQBOT_MAX_MEDIA_BYTES + 1, 1).toString("base64");
    await expect(
      rest.uploadMedia("users", "U1", { kind: "image", fileDataBase64: fiveMiBPlus1 }),
    ).rejects.toThrow(/5 MiB/i);

    await expect(
      rest.uploadMedia("users", "U1", {
        kind: "image",
        fileDataBase64: Buffer.from("abc").toString("base64"),
        url: "https://example.com/a.png",
      }),
    ).rejects.toThrow(/exactly one/i);

    // Send response missing platform `id` must NOT succeed!
    await expect(rest.sendC2CMessage("U1", "hello")).rejects.toThrow(/platform message id/i);
  });

  it("enforces atomic last-slot TTS reservation, passive-only audio gate, clean SQLite projection, and recall ownership", async () => {
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    const ctx = makeTestCtx();
    let msgCounter = 0;
    const sentRequests: Array<{ method: string; url: string; body?: any }> = [];
    const rest = createQQBotRestClient({
      auth: makeFakeAuth(),
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        sentRequests.push({ method, url, body });
        if (url.endsWith("/files")) {
          return new Response(JSON.stringify({ file_info: "silk_file_info_1" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        msgCounter += 1;
        return new Response(JSON.stringify({ id: `voice-msg-${msgCounter}` }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    let ttsCalls = 0;
    const fakeTts: EmaTtsSynthesizer = {
      provider: "minimax",
      isConfigured: true,
      getPublicStatus: () => ({
        configured: true,
        provider: "minimax",
        model: "speech-2.8-hd",
        voiceId: "bela_dreamin_v1",
        speed: 1.02,
        pitch: 0,
        volume: 1,
        allowOfficialTags: true,
        maxChars: 500,
        silkSupported: true,
      }),
      synthesize: async (req) => {
        ttsCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        const encoded = await encodePcmToSilk(generateTestPcm24k(0.2), 24_000);
        return {
          provider: "minimax",
          model: "speech-2.8-hd",
          voiceId: "bela_dreamin_v1",
          format: "silk",
          mimeType: "audio/silk",
          fileName: "voice.silk",
          bytes: encoded.data,
          durationMs: encoded.durationMs,
          sanitizedText: req.text.trim(),
          sampleRate: 24_000,
        };
      },
    };

    const nowMs = Date.UTC(2026, 11, 7, 10, 0, 0);
    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "102000001",
        transport: "passive",
        sandbox: false,
      },
      store,
      rest,
      ttsSynthesizer: fakeTts,
      now: () => nowMs,
    });
    const handle = world.start(ctx);

    try {
      // 1. Without an active passive reply window, even proactive: true refuses audio BEFORE TTS!
      await expect(
        world.replyToChannel("qqbot:c2c:U_NO_WINDOW", "", {
          voiceText: "不该主动发语音",
          proactive: true,
        }),
      ).rejects.toThrow(/proactive audio push is disabled/i);
      expect(ttsCalls).toBe(0);

      // 2. Seed an inbound message (gives 5 passive replies).
      await world.handleInboundEvent({
        eventType: "C2C_MESSAGE_CREATE",
        data: {
          id: "in-msg-1",
          content: "给我发条语音吧",
          timestamp: new Date(nowMs).toISOString(),
          author: { user_openid: "U_ACTIVE" },
        },
      });

      // Consume 4 of the 5 slots with short text replies so ONLY 1 passive slot remains!
      for (let i = 0; i < 4; i++) {
        await world.replyToChannel("qqbot:c2c:U_ACTIVE", `text-${i}`);
      }

      // Race TWO concurrent voice requests for the single remaining passive slot!
      const [r1, r2] = await Promise.allSettled([
        world.replyToChannel("qqbot:c2c:U_ACTIVE", "", {
          voiceText: "早安呀，今天也要开心哦",
          voiceEmotion: "happy",
        }),
        world.replyToChannel("qqbot:c2c:U_ACTIVE", "", {
          voiceText: "第二条抢槽的语音",
        }),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
      const rejected = [r1, r2].filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      // CRITICAL: ONLY ONE request entered paid TTS!
      expect(ttsCalls).toBe(1);

      const winnerVal = (fulfilled[0] as PromiseFulfilledResult<any>).value;
      const sentVoiceId = winnerVal.result.id;
      expect(winnerVal.logPersisted).toBe(true);

      const uploadCall = sentRequests.find((c) => c.url.endsWith("/files"));
      const uploadedBytes = Buffer.from(uploadCall!.body.file_data, "base64");
      expect(isSilkBuffer(new Uint8Array(uploadedBytes))).toBe(true);

      // Verify clean SQLite projection (no fileDataBase64, no unverified localPath)
      const stored = store.readRecent("qqbot:c2c:U_ACTIVE", 20);
      const outMsg = stored.find((m) => m.id === sentVoiceId);
      expect(outMsg?.content).toContain("[语音]");
      expect(outMsg?.attachments?.[0]?.fileDataBase64).toBeUndefined();
      expect(outMsg?.attachments?.[0]?.localPath).toBeUndefined();
      expect(outMsg?.attachments?.[0]?.size).toBe(uploadedBytes.byteLength);

      // 3. Recall security: refuse recalling inbound user message or unknown/cross-channel message
      await expect(world.recallMessage("qqbot:c2c:U_ACTIVE", "in-msg-1")).rejects.toThrow(
        /not an outbound message/i,
      );
      await expect(world.recallMessage("qqbot:c2c:OTHER_USER", sentVoiceId)).rejects.toThrow(
        /not an outbound message/i,
      );
      await expect(world.recallMessage("qqbot:c2c:U_ACTIVE", "../evil")).rejects.toThrow(
        /path segment/i,
      );

      // 4. Recalling own outbound voice message succeeds, tombstones it, and hides it from readRecent
      await world.recallMessage("qqbot:c2c:U_ACTIVE", sentVoiceId);
      expect(store.readRecent("qqbot:c2c:U_ACTIVE", 20).find((m) => m.id === sentVoiceId)).toBeUndefined();
      expect(
        store.readRecent("qqbot:c2c:U_ACTIVE", 20, { includeRecalled: true }).find((m) => m.id === sentVoiceId)
          ?.metadata?.recalled,
      ).toBe(true);

      // Re-recalling already-recalled message is rejected
      await expect(world.recallMessage("qqbot:c2c:U_ACTIVE", sentVoiceId)).rejects.toThrow(
        /already been recalled/i,
      );
    } finally {
      handle.dispose();
      store.close();
    }
  });
});
