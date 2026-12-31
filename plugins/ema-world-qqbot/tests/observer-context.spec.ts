import { afterEach, describe, expect, it, vi } from "vitest";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { SimpleEmaRouter, SqliteWorldStore, type EmaCtx } from "@prism-shadow/ema-world";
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

  it("forwards @-free observer group messages during the QQ reply window, skipping self-echoes and explicit @ duplicates", async () => {
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ dbPath: ":memory:", debounceMs: 5, maxWaitMs: 10 });
    const receivedBatches: any[][] = [];
    batcher.onBatch((b) => {
      receivedBatches.push([...b]);
    });
    const ctx: EmaCtx = { router, inputBatcher: batcher };
    const store = openMemoryStore();
    let nowMs = 1_760_000_000_000;
    const world = createQQBotWorld({
      config: {
        dbPath: ":memory:",
        appId: "1900000001",
        appSecret: "secret",
        transport: "passive",
        sandbox: true,
        defaultPersona: "sakana-kawaii",
        observerToken: "obs-live-flow-secret",
        observerContextMessages: 6,
        observerGroupMap: { GRP_FLOW_1: "929821850" },
      },
      store,
      now: () => nowMs,
    });
    const disp = world.start(ctx);
    try {
      // 1. User @-mentions the bot -> opens the passive reply window.
      await world.handleInboundEvent({
        eventType: "GROUP_AT_MESSAGE_CREATE",
        data: {
          id: "qq-at-1",
          content: "刚听完那首鸟之诗",
          group_openid: "GRP_FLOW_1",
          author: { member_openid: "USR_1" },
          timestamp: new Date(nowMs).toISOString(),
        },
      });
      await new Promise((r) => setTimeout(r, 25));
      expect(receivedBatches.length).toBe(1);

      // 2. 30s later, user sends follow-up WITHOUT @ -> observer forwards it seamlessly!
      nowMs += 30_000;
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        self_id: 999999,
        user_id: 1001,
        message_id: 201,
        time: Math.floor(nowMs / 1000),
        sender: { nickname: "测试用户" },
        raw_message: "22秒突然转电音那下好惊喜",
      });
      await new Promise((r) => setTimeout(r, 25));
      expect(receivedBatches.length).toBe(2);
      expect(receivedBatches[1][0].metadata?.observerFollowUp).toBe(true);
      expect(receivedBatches[1][0].content).toBe("22秒突然转电音那下好惊喜");
      expect(world.getObserverStatus().liveFlowForwardedCount).toBe(1);

      // 3. Explicit @ message or bot self-echo MUST NOT be double-forwarded
      nowMs += 5_000;
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        self_id: 999999,
        user_id: 999999,
        message_id: 202,
        time: Math.floor(nowMs / 1000),
        sender: { nickname: "Sakana" },
        raw_message: "我自己的回复回声",
      });
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        self_id: 999999,
        user_id: 1001,
        message_id: 203,
        time: Math.floor(nowMs / 1000),
        sender: { nickname: "测试用户" },
        raw_message: "[CQ:at,qq=999999] 显式艾特消息",
      });
      await new Promise((r) => setTimeout(r, 25));
      expect(receivedBatches.length).toBe(2);

      // 4. Mechanism-only forwarding: does NOT regex-deafen after farewell phrases while
      //    QQ's real 60-minute passive reply window is still open (model decides whether to speak).
      nowMs += 10_000;
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        self_id: 999999,
        user_id: 1001,
        message_id: 204,
        time: Math.floor(nowMs / 1000),
        sender: { nickname: "测试用户" },
        raw_message: "好啦先去忙了回头聊",
      });
      await new Promise((r) => setTimeout(r, 25));
      expect(receivedBatches.length).toBe(3);

      // This relay is not the QQ bot. The bot's own post can beat the REST ACK.
      world.config.observerBotUserId = "5151";
      const relay = (uid: number, id: number, raw_message: string) => world.ingestObserverPush({
        post_type: "message", message_type: "group", group_id: 929821850,
        self_id: 999999, user_id: uid, message_id: id, time: Math.floor(nowMs / 1000),
        sender: { nickname: "identical name" }, raw_message,
      });
      relay(5151, 301, "same");
      relay(1001, 302, "same");
      relay(1001, 303, "[CQ:at,qq=5151] [face] [face]");
      const [view] = await world.ensureBatchFacesEnriched([{
        id: "official", world: "qqbot", partId: "qqbot:group:GRP_FLOW_1",
        sender: { id: "member", name: "guest" }, timestamp: nowMs, content: "[face]",
      }]);
      const lines = view.metadata?.recentGroupContext as Array<{ text: string }>;
      expect(lines.filter(m => m.text === "same")).toHaveLength(1);
      expect(lines.some(m => m.text.includes("[face]"))).toBe(false);
      expect(view.content).toBe("[face]");
      expect(world.getObserverStatus().liveFlowForwardedCount).toBe(3);
      await new Promise((r) => setTimeout(r, 25));
      expect(receivedBatches.length).toBe(4);

      // Once QQ's real 60-minute passive reply window expires, observer push stops forwarding
      nowMs += 61 * 60_000;
      world.ingestObserverPush({
        post_type: "message",
        message_type: "group",
        group_id: 929821850,
        self_id: 999999,
        user_id: 1002,
        message_id: 205,
        time: Math.floor(nowMs / 1000),
        sender: { nickname: "路人" },
        raw_message: "群里随便聊聊",
      });
      await new Promise((r) => setTimeout(r, 25));
      expect(receivedBatches.length).toBe(4);
    } finally {
      disp.dispose();
      batcher.dispose();
    }
  });
});

describe("paired official / relay delivery", () => {
  async function fixture() {
    vi.useFakeTimers({toFake: ["setTimeout", "clearTimeout"]});
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    const hooks: string[] = [], batches: string[] = [];
    const delivered: [string, unknown][] = [];
    let now = 1_760_000_000_000, sequence = 0;
    const world = createQQBotWorld({
      config: { dbPath: ":memory:", appId: "fixture", transport: "passive", sandbox: true,
        observerToken: "fixture", observerContextMessages: 6, observerBotUserId: "801",
        observerGroupMap: { ROOM: "700" }, observerUserMap: { PERSON: "800" } },
      store, now: () => now, onInbound: m => {
        hooks.push(m.sender.id);
        delivered.push([m.content, m.metadata?.targetPersona]);
      },
    });
    const ctx = { router: new SimpleEmaRouter(), inputBatcher: {
      push(m: {sender: {id: string}}) { batches.push(m.sender.id); },
    } } as unknown as EmaCtx;
    const disp = world.start(ctx);
    const official = (content: string, openId = "PERSON", group = "ROOM") => world.handleInboundEvent({
      eventType: "GROUP_AT_MESSAGE_CREATE",
      data: { id: "official-" + (++sequence), group_openid: group, content,
        author: { member_openid: openId }, timestamp: new Date(now).toISOString() },
    });
    const relay = (content: string, id = 800, mid = ++sequence, group = 700) => world.ingestObserverPush({
      post_type: "message", message_type: "group", group_id: group, self_id: 888,
      user_id: id, message_id: mid, time: Math.floor(now / 1000), raw_message: content,
      sender: { nickname: "same" },
    });
    const advance = async (ms: number) => {
      now += ms;
      await vi.advanceTimersByTimeAsync(ms);
      await new Promise<void>(resolve => setImmediate(resolve));
    };
    await official("open");
    await advance(10_000);
    hooks.length = batches.length = delivered.length = 0;
    return { hooks, batches, delivered, official, relay, advance, world, store, disp, router: ctx.router };
  }

  it.each(["official", "relay"])("only a new %s input on the target channel interrupts a direct burst", async source => {
    const { official, relay, advance, world, store, disp, router } = await fixture();
    try {
      relay("already delivered");
      await advance(900);
      const burst = (messages: string[]) => router.read("/world/qqbot/actions/message.post", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId: "qqbot:group:ROOM", messages, delayMs: 0 }),
      });
      let overlapping: unknown;
      const send = vi.spyOn(world, "replyToChannel").mockImplementation(async (_, text) => {
        if (text === "one") {
          await official("different conversation", "PERSON", "SIDE");
          await official("already delivered"); // paired copy, not a fresh interruption
          relay("own echo", 801);
          relay("[CQ:at,qq=802] context only");
        } else if (text === "two") {
          overlapping = await burst(["other first", "other last"]);
        } else if (text === "other first") {
          if (source === "official") await official("wait");
          else { relay("wait"); await advance(900); }
        }
        return { mode: "passive", result: { id: text, raw: {} }, logPersisted: true };
      });
      const result = await burst(["one", "two", "three"]);
      expect(result).toMatchObject({
        interruptedByInbound: true, messageIds: ["one", "two"], remainingMessages: ["three"],
      });
      expect(overlapping).toMatchObject({
        interruptedByInbound: true, messageIds: ["other first"], remainingMessages: ["other last"],
      });
      expect(send).toHaveBeenCalledTimes(3);
    } finally { disp.dispose(); store.close(); vi.useRealTimers(); }
  });

  it("uses the live QQ binding for new observations without rerouting held input", async () => {
    const { delivered, official, relay, advance, world, store, disp } = await fixture();
    try {
      world.setDefaultPersona("A");
      world.config.observerGroupMap = { ROOM: "700", SIDE: "701" };
      world.config.personaByOpenId = { SIDE: "raw", "qqbot:group:SIDE": "fixed" };
      await official("before");
      await official("side", "PERSON", "SIDE");
      await advance(0);
      relay("held for A");
      relay("still fixed", 800, 99, 701);
      await official("hook for A");
      world.setDefaultPersona("B");
      await advance(900);
      relay("new");
      await advance(900);
      relay("held for B");
      world.setDefaultPersona(null);
      await advance(900);
      relay("unbound");
      await advance(900);
      expect(delivered).toEqual([
        ["before", "A"], ["side", "fixed"], ["still fixed", "fixed"],
        ["new", "B"], ["unbound", undefined],
      ]);
    } finally { disp.dispose(); store.close(); vi.useRealTimers(); }
  });

  it.each(["晚安", "早安"])("uses the official timestamp for unpaired echoes, regardless of an intervening %s", async text => {
    const { hooks, batches, official, relay, advance, world, store, disp } = await fixture();
    try {
      delete world.config.observerUserMap;
      await official("again");
      await advance(7000);
      relay("again"); // inside the eight-second official echo window
      relay(text);
      await advance(2000);
      relay("again"); // a new message outside that window
      await advance(0);
      expect(hooks).toEqual(["PERSON", "obs:800", "obs:800"]);
      expect(batches).toEqual(hooks);
    } finally { disp.dispose(); store.close(); vi.useRealTimers(); }
  });

  it("ends a group recap at the last input in the batch, not a later observation", async () => {
    const { official, relay, advance, world, store, disp } = await fixture();
    try {
      const first = (await official("first"))!;
      await advance(1000);
      relay("after first", 802);
      await advance(2000);
      relay("before last", 802);
      await advance(1000);
      const last = (await official("last"))!;
      await advance(1000);
      relay("future", 802);
      const recap = async (...batch: typeof first[]) => {
        const [head] = await world.ensureBatchFacesEnriched(batch);
        return (head.metadata?.recentGroupContext as { text: string }[] | undefined)?.map(m => m.text);
      };
      expect(await recap(first)).toBeUndefined();
      expect(await recap(first, last)).toEqual(["after first", "before last"]);
      expect(await recap({ ...last, world: "another" })).toBeUndefined();
      expect(await recap(first, { ...last, partId: "qqbot:group:OTHER" })).toBeUndefined();
    } finally { disp.dispose(); store.close(); vi.useRealTimers(); }
  });

  it("prefers the official envelope in either order and consumes one match per occurrence", async () => {
    const { hooks, batches, official, relay, advance, world, store, disp } = await fixture();
    try {
      expect(world.getObserverStatus().pairedFlowEnabled).toBe(true);
      relay("[face] [face]", 800, 90);
      await advance(320);
      const msg = await official("[face]");
      relay("[face] [face]", 800, 90);
      await official("yes"); relay("yes");
      relay("yes"); await official("yes");
      await advance(1500);
      expect(hooks).toEqual(["PERSON", "PERSON", "PERSON"]);
      expect(batches).toEqual(hooks);
      expect((await world.ensureBatchFacesEnriched([msg!]))[0].metadata?.recentGroupContext).toBeUndefined();
    } finally { disp.dispose(); store.close(); vi.useRealTimers(); }
  });

  it("keeps independent people and observer-only turns, ignores the bot and late twins", async () => {
    const { hooks, batches, official, relay, advance, store, disp } = await fixture();
    try {
      await official("same"); relay("same", 802); relay("same", 801);
      relay("alone"); await advance(1100);
      await official("alone");
      await advance(2200); relay("alone"); await advance(1200);
      expect(hooks).toEqual(["PERSON", "obs:802", "obs:800", "obs:800"]);
      expect(batches).toEqual(hooks);
      expect(store.getActiveReplyWindow("qqbot:group:ROOM", 1_760_000_014_500)).toBeTruthy();
    } finally { disp.dispose(); store.close(); vi.useRealTimers(); }
  });

  it("cancels held callbacks when the world is disposed", async () => {
    const { hooks, relay, advance, store, disp } = await fixture();
    try {
      relay("pending");
      disp.dispose(); await advance(1100);
      expect(hooks).toHaveLength(0);
    } finally { store.close(); vi.useRealTimers(); }
  });
});
