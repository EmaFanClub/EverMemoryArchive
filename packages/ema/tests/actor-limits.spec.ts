import { describe, it, expect, vi, afterEach } from "vitest";
import { evaluateQuietPolicy } from "../src/activities/quiet-policy.js";
import type { QuietPolicyConfig, ProactiveIntent } from "../src/activities/types.js";
import { parseQQBotConfig } from "../src/config-parsers.js";
import { PenguinServerLLMClient } from "../src/cognition/llm-client.js";
import { watchTurn } from "../src/cognition/sse-stream.js";

const now = Date.parse("2026-12-13T13:24:25+08:00");
const intent: ProactiveIntent = {
  id: "a",
  activityId: "fixture",
  kind: "proactive_message",
  scope: "one",
  world: "qqbot",
  channelId: "qqbot:group:fixture",
  mood: "calm",
  title: "",
  message: "",
  diaryNote: "",
  reason: "test",
};
const testPolicy = (policy: Partial<QuietPolicyConfig>, overrides: Record<string, unknown> = {}) =>
  evaluateQuietPolicy({
    nowMs: now,
    intent,
    sentTodayCount: 8,
    lastSentAtMs: now - 60_000,
    consecutiveUnansweredCount: 3,
    lastUserInboundAtMs: null,
    policy: { mode: "enforce", timeZone: "Asia/Shanghai", ...policy },
    ...overrides,
  });

describe("Operator limits are opt-in", () => {
  it("does not add a budget to an ordinary turn or a promise", () => {
    expect(testPolicy({}).allow).toBe(true);
    expect(testPolicy({}, { intent: { ...intent, commitment: true } }).allow).toBe(true);
    expect(testPolicy({ minCooldownMinutes: 0 }).allow).toBe(true);
  });
  it("still enforces each configured policy separately", () => {
    expect(testPolicy({ dailyProactiveCap: 0 }).reason).toContain("daily_cap");
    expect(
      testPolicy({ dailyProactiveCap: 0 }, { intent: { ...intent, commitment: true } }).allow,
    ).toBe(false);
    expect(testPolicy({ minCooldownMinutes: 90 }).reason).toContain("cooldown");
    expect(testPolicy({ maxConsecutiveUnanswered: 2 }).reason).toContain("unanswered");
  });
  it("keeps rest hours and recipient isolation independent", () => {
    expect(testPolicy({}, { nowMs: Date.parse("2026-12-13T02:00:00+08:00") }).reason).toBe(
      "quiet_hours",
    );
    expect(
      testPolicy({ mode: "advisory" }, { intent: { ...intent, relatedLoopScope: "elsewhere" } })
        .action,
    ).toBe("drop");
  });
  it("distinguishes an absent, zero and invalid QQ limit", () => {
    const parse = (x: unknown) =>
      parseQQBotConfig({ proactive_daily_limit: x }, ".", "fixture")?.proactiveDailyLimit;
    expect(parse(undefined)).toBeUndefined();
    expect(parse(0)).toBe(0);
    expect(parse(5)).toBe(5);
    for (const x of [-1, "4", 1.2, NaN]) expect(() => parse(x)).toThrow(/proactive_daily_limit/);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("Actor turn inactivity, not wall time", () => {
  it("does not let a stale status poll abort a turn that has made progress", async () => {
    vi.useFakeTimers();
    const abort = new AbortController();
    let release!: (s: { status: string }) => void;
    const timer = watchTurn(abort, 100, () => new Promise((r) => (release = r)));
    timer.progress();
    await vi.advanceTimersByTimeAsync(100);
    timer.progress();
    release({ status: "idle" });
    await vi.advanceTimersByTimeAsync(1);
    expect(abort.signal.aborted).toBe(false);
    timer.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(abort.signal.aborted).toBe(false);
  });
  it("does not renew from the same frozen running status forever", async () => {
    vi.useFakeTimers();
    const abort = new AbortController();
    const poll = vi.fn(async () => ({ status: "running", lastActiveAt: "unchanged" }));
    const timer = watchTurn(abort, 180000, poll);
    timer.progress();
    await vi.advanceTimersByTimeAsync(180000);
    expect(abort.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(180000);
    expect(abort.signal.aborted).toBe(true);
    expect(poll).toHaveBeenCalledTimes(2);
    timer.stop();
  });
  it("leaves an explicit deadline absolute", async () => {
    vi.useFakeTimers();
    const abort = new AbortController();
    const timer = watchTurn(abort, 100);
    await vi.advanceTimersByTimeAsync(90);
    timer.progress();
    await vi.advanceTimersByTimeAsync(10);
    expect(abort.signal.aborted).toBe(true);
    timer.stop();
  });
  it("does not replace a persistent actor when the status service is slow or unavailable", async () => {
    const fetch = vi.fn(async () => new Response("unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    await expect(
      new PenguinServerLLMClient({ baseUrl: "http://fixture.invalid" }).runInPersistentSession(
        "test",
        { sessionId: "fixture" },
      ),
    ).rejects.toThrow("HTTP 503");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("finishes the 388-second recorded pattern with a single submission", async () => {
    vi.useFakeTimers();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const send = (data: unknown, state = false) =>
      controller.enqueue(
        new TextEncoder().encode(
          (state ? "event: server_event\n" : "") + "data: " + JSON.stringify(data) + "\n\n",
        ),
      );
    let posts = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/stream"))
        return new Response(
          new ReadableStream({
            start(c) {
              controller = c;
              send({ type: "task_state", state: "idle" }, true);
            },
          }),
        );
      if (url.endsWith("/tasks")) {
        posts++;
        send({ type: "task_state", state: "running" }, true);
        return Response.json({ ok: true });
      }
      return Response.json({ session: { status: "idle" } });
    });
    const result = new PenguinServerLLMClient({
      baseUrl: "http://fixture.invalid",
    }).runInPersistentSession("test", { sessionId: "fixture" });
    await vi.advanceTimersByTimeAsync(0);
    let last = 0;
    for (const ms of [30403, 157614, 272930, 388410]) {
      await vi.advanceTimersByTimeAsync(ms - last);
      last = ms;
      send({
        payload:
          ms === 388410
            ? { type: "text", role: "assistant", text: "done" }
            : { type: "tool_call", name: "example", arguments: "{}" },
      });
      await vi.advanceTimersByTimeAsync(0);
    }
    send({ type: "task_state", state: "idle" }, true);
    await expect(result).resolves.toMatchObject({ text: "done", toolCallsCount: 3 });
    expect(posts).toBe(1);
  });
});
