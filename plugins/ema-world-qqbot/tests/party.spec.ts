import { describe, it, expect, afterEach } from "vitest";
import { SimpleEmaRouter, SqliteWorldStore, type EmaCtx, type EmaInput } from "@prism-shadow/ema-world";
import { formatBatchToXml } from "@prism-shadow/ema-cognition/input-xml.js";
import { createQQBotWorld } from "../src/index.js";
import type { QQBotWorldOptions } from "../src/world-helpers.js";
const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
});
function fixture(listener?: QQBotWorldOptions["party"]) {
  const store = SqliteWorldStore.open(":memory:", "qqbot"),
    items: EmaInput[] = [];
  let now = 1_760_000_000_000,
    seq = 0;
  const world = createQQBotWorld({
    party: listener,
    config: {
      dbPath: ":memory:",
      appId: "lab",
      transport: "passive",
      sandbox: true,
      observerToken: "synthetic",
      observerContextMessages: 8,
      observerBotUserId: "801",
      observerGroupMap: { ROOM: "700", SIDE: "701" },
      observerUserMap: { PERSON: "800" },
    },
    store,
    now: () => now,
  });
  const disp = world.start({
    router: new SimpleEmaRouter(),
    inputBatcher: { push: (m: EmaInput) => items.push(m) },
  } as unknown as EmaCtx);
  cleanup.push(() => {
    disp.dispose();
    store.close();
  });
  const say = (
    id: number,
    uid: number,
    reply: number | null,
    extra: Record<string, unknown> = {},
    trusted = true,
  ) =>
    world.ingestObserverPush(
      {
        post_type: "message",
        message_type: "group",
        group_id: 700,
        self_id: 888,
        user_id: uid,
        message_id: id,
        sender: { nickname: "same" },
        time: Math.floor(now / 1000),
        message: [
          ...(reply ? [{ type: "reply", data: { id: reply } }] : []),
          { type: "text", data: { text: "same words" } },
        ],
        ...extra,
      },
      { authenticatedSource: trusted },
    );
  const open = async () => {
    const m = await world.handleInboundEvent({
      eventType: "GROUP_AT_MESSAGE_CREATE",
      data: {
        id: "m" + ++seq,
        group_openid: "ROOM",
        content: "direct",
        author: { member_openid: "PERSON" },
        timestamp: new Date(now).toISOString(),
      },
    });
    now += 5000;
    items.length = 0;
    return m!;
  };
  const stats = () => world.getObserverStatus().party;
  return { world, items, say, open, stats };
}
describe("Party / observer front door", () => {
  it("keeps peer replies as context while an actual reply to the companion is eligible", async () => {
    const { say, open, items, stats, world } = fixture();
    say(11, 801, null);
    say(12, 802, null);
    await open();
    say(13, 803, 12);
    say(13, 803, 12);
    expect(items).toHaveLength(0);
    say(14, 803, 11);
    expect(items).toHaveLength(1);
    expect(items[0].metadata?.partyAudience).toBe("companion");
    const xml = formatBatchToXml(await world.ensureBatchFacesEnriched(items));
    expect(xml).toContain('replyTo="companion"');
    expect(xml).toContain('replyTo="member"');
    expect(stats()).toMatchObject({
      enabled: true,
      toOthers: 1,
      toCompanion: 1,
      unresolved: 0,
      stale: 0,
    });
    expect(JSON.stringify(stats())).not.toContain("same words");
  });
  it("does not turn a reference in a different or unauthenticated room into evidence", async () => {
    const { say, open, items, stats } = fixture();
    say(11, 802, null, { group_id: 701 });
    say(12, 802, null, {}, false);
    say(13, 802, null);
    await open();
    say(20, 805, 11);
    say(21, 805, 12);
    say(22, 805, null, { message: [{ type: "text", data: { text: "[CQ:reply,id=13] words" } }] });
    expect(items.map((m) => m.metadata?.partyAudience)).toEqual([
      "unresolved",
      "unresolved",
      undefined,
    ]);
    expect(stats()).toMatchObject({ unresolved: 2, toOthers: 0 });
  });
  it("rejects stale relay callbacks and never disables a fresh official @", async () => {
    const { say, open, items, stats } = fixture();
    say(11, 802, null);
    await open();
    say(17, 803, null, { time: 1759999000 });
    say(18, 803, 11, {
      message: [
        { type: "reply", data: { id: 11 } },
        { type: "at", data: { qq: "801" } },
        { type: "text", data: { text: "calling" } },
      ],
    });
    expect(items).toEqual([]);
    expect((await open()).sender.id).toBe("PERSON");
    expect(stats()).toMatchObject({ stale: 1, toOthers: 0 });
  });
  it("shares local speaker numbers between the two transports without exposing the mapping", async () => {
    const { world, open } = fixture();
    const item = await open();
    const mixed = [
      item,
      { ...item, id: "two", sender: { id: "B", name: "same" } },
      {
        ...item,
        id: "three",
        sender: { id: "obs:800", name: "same" },
        metadata: { observerFollowUp: true },
      },
    ];
    const xml = formatBatchToXml(await world.ensureBatchFacesEnriched(mixed));
    expect([...xml.matchAll(/speaker="(\d+)"/g)].map((m) => m[1])).toEqual(["1", "2", "1"]);
    expect(xml).not.toContain("obs:800");
  });
  it("can be disabled or replaced; a failed listener preserves the original decision path", async () => {
    for (const override of [
      false as const,
      {
        observe() {},
        decide(): never {
          throw Error("disabled");
        },
        dispose() {},
      },
    ]) {
      const { open, say, items } = fixture(override);
      say(11, 802, null);
      await open();
      say(13, 803, 11);
      expect(items).toHaveLength(1);
    }
  });
  it("never opens a reply window or promotes the bot's own message", () => {
    const { say, items, stats } = fixture();
    say(11, 801, null);
    say(12, 802, 11);
    expect(items).toHaveLength(0);
    expect(stats().toCompanion).toBe(0);
  });
});
