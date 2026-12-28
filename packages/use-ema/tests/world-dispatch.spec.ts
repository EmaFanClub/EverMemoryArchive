import { expect, it, vi } from "vitest";
import { EmaActivityScheduler, EmaActivityStore } from "@prism-shadow/EverMemoryArchive";
import { claimedWorld, sharedConversationFlowTracker } from "../src/services/world-dispatch.js";

const { run, request, spend } = vi.hoisted(() => ({ run: vi.fn(), request: vi.fn(), spend: vi.fn() }));
vi.mock("../src/services/actor-context.js", () => ({
  resolveActorContext: async () => ({ safeId: "fixture", actions: { requestWorld: request } }),
}));
vi.mock("../src/services/actor-runner.js", () => ({ runForeground: run }));
vi.mock("../src/services/budget-ledger.js", () => ({ recordSessionBudgetSpend: spend }));
vi.mock("../src/services/trajectory-store.js", () => ({ noteTurn() {} }));
vi.mock("../src/services/chat-session.js", () => ({ chatStore: () => ({ update() {} }) }));

it.each(["silent", "blocked", "wrong-channel", "sent", "sent-before-drop"])(
  "uses only an acknowledged post for the next reply interval: %s", async channel => {
    const sent = channel.startsWith("sent");
    const inbound = () => claimedWorld.inbound("fixture", [{
      id: "in", world: "web", partId: channel, sender: { id: "human", name: "test" },
      timestamp: Date.now(), content: "hello",
    }], "fixture");
    request.mockResolvedValue(channel === "blocked" ? { ok: false, blocked: true }
      : { ok: true, messageId: "out", channelId: sent ? channel : "elsewhere" });
    run.mockImplementationOnce(async (_, { reply }) => {
      if (channel !== "silent") await reply(["hello"], () => {});
      if (channel === "sent-before-drop") throw Error("disconnected");
      return { res: { text: "private" }, commit: () => ({ actorSession: { id: "logical" } }) };
    });
    if (channel === "sent-before-drop") await expect(inbound()).rejects.toThrow("disconnected");
    else {
      expect((await inbound()).replyText).toBe(sent ? "hello" : "");
      if (!sent) expect.soft(spend.mock.lastCall![0].summary).not.toContain("回复");
    }
    const next = sharedConversationFlowTracker.recordUserTurn({ world: "web", channelId: channel });
    expect(next.lastUserReplyLatencySec !== null).toBe(sent);
  },
);

it.each(["confirmed", "wrong-channel", "no-id"])("counts a dropped wake only for its own ACK: %s", async mode => {
  const matched = mode === "confirmed";
  const now = Date.parse("2026-12-13T12:00:00+08:00");
  const route = { world: "web", channelId: "club", scope: "club" };
  const store = new EmaActivityStore(":memory:");
  store.createSelfSchedule({ ...route, id: "plan", personaId: "fixture", kind: "commitment",
    note: "send the list", fireAtMs: now, nowMs: now - 60_000 });
  const scheduler = new EmaActivityScheduler({
    store, pinnedRoute: route, now: () => now, policy: { timeZone: "Asia/Shanghai", mode: "enforce" },
    runIdleWakeupInActorSession: input => claimedWorld.idle("fixture", input, "fixture"),
  });
  let sends = 0;
  request.mockImplementation((_, init) => {
    if (init.method !== "POST") return {};
    sends++;
    return { ok: true, channelId: mode === "wrong-channel" ? "elsewhere" : route.channelId,
      messageId: mode === "no-id" ? undefined : `ack-${sends}` };
  });
  run.mockImplementationOnce(async (_, { reply }) => {
    await reply(["first"], () => {});
    await reply(["second"], () => {});
    throw Error("disconnected");
  });
  try {
    const tick = await scheduler.runTick();
    expect(sends).toBe(2);
    expect(store.listRecentActivityTicks()).toMatchObject([{ deliveryReason: "disconnected" }]);
    expect(tick.delivered).toBe(matched);
    expect(store.listRecentProactiveDeliveries()).toMatchObject(matched
      ? [{ adapterMessageId: "ack-1", messagePreview: "first second" }] : []);
    expect(store.getSelfScheduleById("plan")).toMatchObject(matched ? { status: "fired" } : { status: "pending", reviewCount: 1 });
  } finally {
    await scheduler.disposeAsync();
  }
});
