import { describe, it, expect, vi, afterEach } from "vitest";
import { evaluateQuietPolicy } from "../src/activities/quiet-policy.js";
import type { QuietPolicyConfig } from "../src/activities/types.js";
import { parseQQBotConfig } from "../src/config-parsers.js";
import { PenguinServerLLMClient } from "../src/cognition/llm-client.js";
import { watchTurn } from "../src/cognition/sse-stream.js";

const now = Date.parse("2026-12-13T13:24:25+08:00");
const testPolicy = (policy: Partial<QuietPolicyConfig>, overrides: Record<string, unknown> = {}) =>
  evaluateQuietPolicy({
    nowMs: now,
    scope: "one",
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
    expect(testPolicy({}, { commitment: true }).allow).toBe(true);
    expect(testPolicy({ minCooldownMinutes: 0 }).allow).toBe(true);
  });
  it("still enforces each configured policy separately", () => {
    expect(testPolicy({ dailyProactiveCap: 0 }).reason).toContain("daily_cap");
    expect(
      testPolicy({ dailyProactiveCap: 0 }, { commitment: true }).allow,
    ).toBe(false);
    expect(testPolicy({ minCooldownMinutes: 90 }).reason).toContain("cooldown");
    expect(testPolicy({ maxConsecutiveUnanswered: 2 }).reason).toContain("unanswered");
  });
  it("keeps rest hours and recipient isolation independent", () => {
    expect(testPolicy({}, { nowMs: Date.parse("2026-12-13T02:00:00+08:00") }).reason).toBe(
      "quiet_hours",
    );
    expect(
      testPolicy({ mode: "advisory" }, { followUp: { id: "other", scope: "elsewhere" } })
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

describe("Penguin task result", () => {
  const begin = { type: "request_begin" };
  const end = { type: "request_end", status: "completed" };
  const text = { type: "text", role: "assistant", text: "answer" };
  const abort = { type: "abort", error_code: "user_abort" };
  const retry = { ...end, status: "retryable" };
  const tool = { type: "tool_call", tool_call_id: "a", name: "mcp__ema__post",
    arguments: { to: "listener", message: "draft" } };
  const ack = { type: "tool_call_output", tool_call_id: "a", status: "completed", output: JSON.stringify({
    ok: true, world: "web", channelId: "web:c", sentCount: 1, messageIds: ["sent"], sentMessages: ["hello"],
  }) };
  const turn = (records: Record<string, unknown>[]) => {
    const state = (state: string) => "event: server_event\ndata: " + JSON.stringify({ type: "task_state", state }) + "\n\n";
    const lines = [{ type: "task_begin" }, ...records, { type: "task_end" }].map((p: Record<string, unknown>) =>
      "data: " + JSON.stringify(p.origin ? p : { payload: p }) + "\n\n");
    vi.stubGlobal("fetch", async (url: string) => url.endsWith("/stream")
      ? new Response([state("idle"), state("running"), ...lines, state("idle")].join(""))
      : Response.json({ session: { status: "idle" } }));
    return new PenguinServerLLMClient({ baseUrl: "http://fixture.invalid" })
      .runInPersistentSession("test", { sessionId: "fixture" });
  };

  it("accepts silence only after the last request completed", async () => {
    await expect(turn([begin, tool, end, ack, begin, end])).resolves.toMatchObject({ text: "" });
  });
  it.each([
    [abort], [begin, text], [begin, text, { ...end, status: "aborted" }, abort], [begin, text, retry],
    [begin, tool, end, ack, { type: "compaction_begin" }, { type: "compaction_end", status: "fatal" }],
  ])("rejects incomplete root task %# even when the server returns to idle", async (...records) => {
    await expect(turn(records)).rejects.toThrow();
  });
  it("keeps the successful retry and ignores a child's abort", async () => {
    await expect(turn([begin, text, { ...retry, retry_in_ms: 0 }, begin,
      { origin: ["child"], payload: abort }, { ...text, text: "retry" }, end]))
      .resolves.toMatchObject({ text: "retry" });
  });
  it("does not turn an SSE tool output into host delivery, or a late output into model success", async () => {
    const result = await turn([begin, tool, end, ack, begin, end]);
    expect(result.toolCallsCount).toBe(1);
    expect(result).not.toHaveProperty("worldPosts");
    expect(result).not.toHaveProperty("postAttempted");
    await expect(turn([begin, tool, { ...end, status: "fatal" }, ack])).rejects.toThrow();
  });
  it("keeps task-boundary compaction out of speech, without losing its usage", async () => {
    for (const type of ["text", "partial_text"]) {
      await expect(turn([begin, text, end, { type: "compaction_begin" }, begin,
        { ...text, type, text: "summary" }, { type: "token_usage", request: { total: 22 } }, end,
        { type: "compaction_end", status: "completed" }]))
        .resolves.toMatchObject({ text: "answer", metrics: { totalTokens: 22 } });
    }
  });
});

describe("Actor turn inactivity, not wall time", () => {
  it.each(["warm","404","reject","abort","timeout","disconnect","busy","uncertain"])("joins a pending prompt before the live idle check: %s", async mode => {
    vi.useFakeTimers();
    const gate=Promise.withResolvers<string>(), stop=new AbortController();
    const events:string[]=[], session=["404","reject","disconnect","busy","uncertain"].includes(mode)?"new":"live";
    const state=(state:string)=>new TextEncoder().encode(
      "event: server_event\ndata: "+JSON.stringify({type:"task_state",state})+"\n\n");
    let stream!:ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal("fetch",async(url:string,init:RequestInit)=>{
      if(init.method==="DELETE"){events.push("delete:"+url.split("/").at(-1));return Response.json({});}
      if(url.endsWith("/live") && session==="new") return new Response("",{status:404});
      if(url.endsWith("/stream") && mode==="disconnect") return new Response("");
      if(url.endsWith("/stream")) return new Response(new ReadableStream({
        start(c){stream=c;events.push("stream");c.enqueue(state(mode==="busy"?"running":"idle"));},
        cancel(){events.push("closed");},
      }));
      if(url.endsWith("/tasks")){
        events.push("posted:"+JSON.parse(String(init.body)).input[0].text);
        if(mode==="uncertain") return new Response("",{status:503});
        stream.enqueue(state("running"));stream.enqueue(state("idle"));
      }
      return Response.json({session:{sessionId:session,status:"idle"}});
    });
    const result=new PenguinServerLLMClient({baseUrl:"http://fixture.invalid"}).runInPersistentSession(
      async id=>{events.push("prompt:"+id);return gate.promise;},
      {sessionId:"live",signal:stop.signal,timeoutMs:100,beforeSubmit:id=>events.push("before:"+id)});
    const failure=mode==="timeout"?/deadline/:mode==="reject"||mode==="abort"?/cancelled/:
      mode==="disconnect"?/closed before ready/:mode==="busy"?/busy/:mode==="uncertain"?/HTTP 503/:undefined;
    const finished=failure ? expect(result).rejects.toThrow(failure) : expect(result).resolves.toMatchObject({sessionId:session});
    await vi.advanceTimersByTimeAsync(0);
    const waiting=events.slice();
    if(mode==="abort") stop.abort(Error("cancelled"));
    else if(mode==="timeout") await vi.advanceTimersByTimeAsync(100);
    else if(mode==="reject") gate.reject(Error("cancelled"));
    else gate.resolve("with evidence");
    await finished;
    gate.resolve("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(waiting).toEqual(["prompt:"+session]);
    if(mode==="reject") expect(events.slice(1)).toEqual(["delete:new"]);
    else if(mode==="busy") expect(events.slice(1)).toEqual(["stream","closed"]);
    else if(mode==="timeout" || mode==="abort" || mode==="disconnect") expect(events).toHaveLength(1);
    else expect(events.slice(1)).toEqual(["stream","before:"+session,"posted:with evidence","closed"]);
  });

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
