import { afterEach, describe, expect, it } from "vitest";
import {
  SimpleEmaInputBatcher,
  SimpleEmaRouter,
  SqliteWorldStore,
  type EmaCtx,
} from "@prism-shadow/EverMemoryArchive";
import {
  ObserverGroupContextBuffer,
  createQQBotWorld,
  extractObserverGroupMessageFromPushPayload,
} from "../src/index.js";

describe("SnowLuma / OneBot Observer Group Context Buffer & Strict Fail-Closed Isolation", () => {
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

  it("extracts readable text from OneBot segments & CQ strings while rejecting self-echoes and oversized IDs", () => {
    const nowMs = 1_765_000_000_000;
    const segMsg = extractObserverGroupMessageFromPushPayload(
      {
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        user_id: 123456,
        self_id: 999999,
        message_id: 7001,
        time: Math.floor(nowMs / 1000),
        sender: { card: "测试用户", nickname: "TestUser" },
        message: [
          { type: "text", data: { text: "今晚想吃火锅" } },
          { type: "mface", data: { summary: "[馋]" } },
        ],
      },
      nowMs,
    );
    expect(segMsg).not.toBeNull();
    expect(segMsg!.groupId).toBe("929821850");
    expect(segMsg!.senderName).toBe("测试用户");
    expect(segMsg!.text).toBe("今晚想吃火锅 [馋]");
    expect(segMsg!.receivedAt).toBe(nowMs);

    const cqMsg = extractObserverGroupMessageFromPushPayload(
      {
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        user_id: 222222,
        self_id: 999999,
        message_id: 7002,
        time: Math.floor(nowMs / 1000) + 10,
        sender: { nickname: "群友B" },
        raw_message: "我也想去[CQ:image,url=https://example.com/a.png]",
      },
      nowMs,
    );
    expect(cqMsg?.text).toBe("我也想去[图片]");

    // Oversized group_id rejected
    expect(
      extractObserverGroupMessageFromPushPayload({
        post_type: "message",
        message_type: "group",
        group_id: "9".repeat(80),
        user_id: 123,
        raw_message: "hi",
      }),
    ).toBeNull();

    // Self-echo & message_sent must be ignored
    expect(
      extractObserverGroupMessageFromPushPayload({
        post_type: "message_sent",
        group_id: 929821850,
        user_id: 999999,
        raw_message: "bot echo",
      }),
    ).toBeNull();
    expect(
      extractObserverGroupMessageFromPushPayload({
        post_type: "message",
        group_id: 929821850,
        user_id: 999999,
        self_id: 999999,
        raw_message: "bot self",
      }),
    ).toBeNull();
  });

  it("enforces ring cap, deduplication, receipt-time TTL against spoofed future timestamps, and trigger suppression", () => {
    const buf = new ObserverGroupContextBuffer({ maxPerGroup: 3, ttlMs: 60_000 });
    const t0 = 1_000_000;
    // Hostile future eventTime (+10 hours) must be clamped and still expire by receivedAt + ttlMs!
    expect(
      buf.record(
        {
          groupId: "G1",
          messageId: "m1",
          userId: "u1",
          senderName: "A",
          text: "msg1",
          eventTime: t0 + 10 * 60 * 60 * 1000,
          receivedAt: t0,
        },
        t0,
      ),
    ).toBe(true);
    // Duplicate messageId ignored
    expect(
      buf.record(
        { groupId: "G1", messageId: "m1", userId: "u1", senderName: "A", text: "msg1", eventTime: t0, receivedAt: t0 },
        t0,
      ),
    ).toBe(false);
    // After TTL elapses since receivedAt, even the future-skewed row MUST expire
    expect(buf.getRecent({ groupId: "G1", nowMs: t0 + 120_000 })).toEqual([]);

    const t1 = t0 + 200_000;
    buf.record({ groupId: "G1", messageId: "m2", userId: "u2", senderName: "B", text: "msg2", eventTime: t1, receivedAt: t1 }, t1);
    buf.record({ groupId: "G1", messageId: "m3", userId: "u1", senderName: "A", text: "msg3", eventTime: t1 + 1000, receivedAt: t1 + 1000 }, t1 + 1000);
    buf.record({ groupId: "G1", messageId: "m4", userId: "u2", senderName: "B", text: "@Sakana 听见了吗", eventTime: t1 + 2000, receivedAt: t1 + 2000 }, t1 + 2000);

    const recent = buf.getRecent({
      groupId: "G1",
      limit: 6,
      beforeMs: t1 + 3000,
      nowMs: t1 + 3000,
      excludeText: "听见了吗",
    });
    expect(recent.map((m) => m.messageId)).toEqual(["m2", "m3"]);
  });

  it("denies unauthenticated/unmapped observer context capture, exposes no raw context HTTP route, keeps SQLite clean, and attaches mapped context ephemerally at dispatch", async () => {
    const nowMs = 1_765_000_100_000;
    const store = openMemoryStore();
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:" });
    const ctx: EmaCtx = { router, inputBatcher: batcher };

    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1020001",
        appSecret: "secret",
        transport: "passive",
        sandbox: false,
        // Opt-in disabled by default (observerContextMessages unset / 0, no observerGroupMap)
      },
      store,
      now: () => nowMs,
    });
    const disp = world.start(ctx);

    try {
      // 1. Raw observer/context route MUST NOT exist on the world router (P0 fix)
      const res404 = await router.app.fetch(new Request("http://localhost/world/qqbot/observer/context"));
      expect(res404.status).toBe(404);

      // 2. Public status must NOT expose raw group IDs
      const obsStatus0 = world.getObserverStatus();
      expect(obsStatus0.contextEnabled).toBe(false);
      expect(JSON.stringify(obsStatus0)).not.toContain("929821850");

      // 3. Unmapped / opt-out push captures ZERO context and attaches NOTHING (strict fail-closed)
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        user_id: 1001,
        message_id: 1,
        time: Math.floor((nowMs - 20_000) / 1000),
        sender: { nickname: "测试用户" },
        raw_message: "未开启映射时不应被捕获",
      });
      const inUnmapped = await world.handleInboundEvent({
        eventType: "GROUP_AT_MESSAGE_CREATE",
        data: {
          id: "qq-msg-unmapped",
          content: "鱼鱼在吗",
          group_openid: "GRP_OPEN_1",
          author: { member_openid: "USR_1" },
          timestamp: new Date(nowMs).toISOString(),
        },
      });
      expect(inUnmapped).not.toBeNull();
      const dispatchedUnmapped = await world.ensureBatchFacesEnriched([inUnmapped!]);
      expect(dispatchedUnmapped[0].metadata?.recentGroupContext).toBeUndefined();

      // 4. Enable opt-in + explicit observerGroupMap + authenticated observerToken
      world.config.observerToken = "obs-secret-token";
      world.config.observerContextMessages = 6;
      world.config.observerGroupMap = { GRP_OPEN_1: "929821850" };

      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        user_id: 1001,
        message_id: 10,
        time: Math.floor((nowMs - 15_000) / 1000),
        sender: { nickname: "测试用户" },
        raw_message: "今天写了好多代码",
      });
      // Unmapped group 888888888 must be dropped at intake (allowlist enforcement)
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 888888888,
        user_id: 2001,
        message_id: 11,
        time: Math.floor((nowMs - 10_000) / 1000),
        sender: { nickname: "陌生群友" },
        raw_message: "另一个群的私密话题",
      });
      expect(world.getObserverStatus().contextBufferedMessagesCount).toBe(1);

      // Inbound persistence in SQLite MUST NOT contain transient recentGroupContext
      const inMapped = await world.handleInboundEvent({
        eventType: "GROUP_AT_MESSAGE_CREATE",
        data: {
          id: "qq-msg-mapped",
          content: "鱼鱼你说对不对",
          group_openid: "GRP_OPEN_1",
          author: { member_openid: "USR_1" },
          timestamp: new Date(nowMs + 1000).toISOString(),
        },
      });
      expect(inMapped!.metadata?.recentGroupContext).toBeUndefined();
      const persisted = store.getChannelMessageById("qqbot:group:GRP_OPEN_1", "qq-msg-mapped");
      expect(persisted?.metadata?.recentGroupContext).toBeUndefined();

      // Ephemeral dispatch enrichment attaches ONLY the mapped group's context
      const dispatchedMapped = await world.ensureBatchFacesEnriched([inMapped!]);
      const attached = dispatchedMapped[0].metadata?.recentGroupContext as Array<{ sender: string; text: string }>;
      expect(attached).toHaveLength(1);
      expect(attached[0].text).toBe("今天写了好多代码");
      expect(JSON.stringify(attached)).not.toContain("另一个群的私密话题");

      // Setting observerContextMessages = 0 clears the buffer immediately
      world.config.observerContextMessages = 0;
      const dispatchedZero = await world.ensureBatchFacesEnriched([inMapped!]);
      expect(dispatchedZero[0].metadata?.recentGroupContext).toBeUndefined();
      expect(world.getObserverStatus().contextBufferedMessagesCount).toBe(0);
    } finally {
      disp.dispose();
      batcher.dispose();
    }
  });
});
