import { expect, it, vi } from "vitest";
import { EmaActivityScheduler, EmaActivityStore } from "@prism-shadow/EverMemoryArchive";
import { claimedWorld, sharedConversationFlowTracker } from "../src/services/world-dispatch.js";

const { run, request, spend, update } = vi.hoisted(() => ({
  run: vi.fn(), request: vi.fn(), spend: vi.fn(), update: vi.fn(),
}));
vi.mock("../src/services/actor-context.js", () => ({
  resolveActorContext: async () => ({ safeId: "fixture", directory: "fixture", memory: {}, actions: { requestWorld: request } }),
}));
vi.mock("../src/services/actor-runner.js", () => ({ runForeground: run }));
vi.mock("../src/services/budget-ledger.js", () => ({ recordSessionBudgetSpend: spend }));
vi.mock("../src/services/trajectory-store.js", () => ({ noteTurn() {} }));
vi.mock("../src/services/chat-session.js", async importActual => ({
  ...await importActual<typeof import("../src/services/chat-session.js")>(),
  chatStore: () => ({ update }),
}));

// Each line is a separate post; a broken stream can follow any acknowledged prefix.
function replies(lines: string[], disconnect: boolean) {
  run.mockImplementationOnce(async (_, { reply }) => {
    for (const line of lines) await reply([line], () => {});
    if (disconnect) throw Error("disconnected");
    return { res: { text: "private" }, commit: () => ({ actorSession: { id: "logical" } }) };
  });
}

it.each(["silent", "blocked", "wrong-channel", "sent", "sent-before-drop"])(
  "uses only an acknowledged post for the next reply interval: %s", async channel => {
    const dropped = channel === "sent-before-drop";
    const sent = channel === "sent" || dropped;
    spend.mockClear();
    request.mockResolvedValue(channel === "blocked" ? { ok: false, blocked: true }
      : { ok: true, messageId: "out", channelId: channel === "wrong-channel" ? "elsewhere" : channel });
    replies(channel === "silent" ? [] : ["hello"], dropped);
    const inbound = claimedWorld.inbound("fixture", [{
      id: "in", world: "web", partId: channel, sender: { id: "human", name: "test" },
      timestamp: Date.now(), content: "hello",
    }], "fixture");
    if (dropped) await expect(inbound).rejects.toThrow("disconnected");
    else expect((await inbound).replyText).toBe(sent ? "hello" : "");
    if (!sent) expect.soft(spend.mock.lastCall![0].summary).not.toContain("回复");
    const next = sharedConversationFlowTracker.recordUserTurn({ world: "web", channelId: channel });
    expect(next.lastUserReplyLatencySec !== null).toBe(sent);
  },
);

it.each(["confirmed", "wrong-channel", "no-id"])("counts a dropped wake only for its own ACK: %s", async mode => {
  const matched = mode === "confirmed";
  const now = Date.parse("2026-12-13T23:59:58+08:00");
  const finished = now + 3000;
  const route = { world: "web", channelId: "club", scope: "club" };
  const store = new EmaActivityStore(":memory:");
  store.createSelfSchedule({ ...route, id: "plan", personaId: "fixture", kind: "commitment",
    note: "send the list", fireAtMs: now, nowMs: now - 60_000 });
  let sends = 0;
  const scheduler = new EmaActivityScheduler({
    store, pinnedRoute: route, now: () => sends ? finished : now, policy: { timeZone: "Asia/Shanghai", mode: "enforce" },
    runIdleWakeupInActorSession: input => claimedWorld.idle("fixture", input, "fixture"),
  });
  request.mockImplementation((_, init) => {
    if (init.method !== "POST") return {};
    sends++;
    return { ok: true, sentAtMs: now, channelId: mode === "wrong-channel" ? "elsewhere" : route.channelId,
      messageId: mode === "no-id" ? undefined : `ack-${sends}` };
  });
  replies(["first", "second"], true);
  const messages: { at: string }[] = [];
  update.mockImplementation((_, append) => append({ personaId: "fixture", messages }, () => false));
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now + sends * 1000);
  try {
    const tick = await scheduler.runTick();
    expect(sends).toBe(2);
    expect(store.listRecentActivityTicks()).toMatchObject([{ deliveryReason: "disconnected" }]);
    expect(tick.delivered).toBe(matched);
    expect(tick.evaluatedAtMs).toBe(finished);
    expect(messages.map(m => Date.parse(m.at))).toEqual(matched ? [now + 1000, now + 2000] : []);
    expect(store.listRecentProactiveDeliveries()).toMatchObject(matched
      ? [{ adapterMessageId: "ack-1", sentAtMs: now + 1000, messagePreview: "first second" }] : []);
    if (matched) expect(tick.journalEntry?.createdAtMs).toBe(finished);
    expect(store.getSelfScheduleById("plan")).toMatchObject(matched
      ? { status: "fired", firedAtMs: finished } : { status: "pending", reviewCount: 1 });
  } finally {
    clock.mockRestore();
    update.mockReset();
    await scheduler.disposeAsync();
  }
});
