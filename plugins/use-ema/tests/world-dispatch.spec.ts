import { beforeEach, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import type { PersistentSessionOptions } from "@prism-shadow/ema-penguin/sse-stream.js";
import { ActorMcp } from "@prism-shadow/ema-actor/mcp.js";
import { installMemory, noMemory } from "../src/services/session-memory.js";
import { actorTools } from "./actor-tools.js";
import { chatStore } from "../src/services/chat-session.js";
import { claimedWorld } from "../src/services/world-dispatch.js";

const { run, request, spend, finish, invitation } = vi.hoisted(() => ({
  run: vi.fn(), request: vi.fn(), spend: vi.fn(), finish: vi.fn(), invitation: vi.fn(),
}));
let directory: string;
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "ema-world-dispatch-"));
  directory = join(root, "fixture");
  mkdirSync(directory);
  spend.mockClear();
  finish.mockClear();
  return () => { vi.restoreAllMocks(); rmSync(root, { recursive: true, force: true }); };
});
vi.mock("../src/services/actor-context.js", async original => ({
  ...await original<typeof import("../src/services/actor-context.js")>(),
  resolveActorContext: async () => {
    const mcp = new ActorMcp();
    const chat = { personaId: "fixture", agentId: "fixture", title: "test", updatedAt: new Date().toISOString(), messages: [] };
    return {
      safeId: "fixture", directory, instance: "published", actors: { mcp, requestWorld: request }, chat, memory: installMemory(noMemory()),
      installation: () => undefined, mcpUrl: "offline", projectId: "test", identity: "fixture",
      encounter: { remote: () => ({ finish, worlds: { invitation } }) },
      transport: { kind: "penguin", client: {
        async runInPersistentSession(prompt: string, options: PersistentSessionOptions) {
          options.beforeSubmit?.("offline");
          options.onSubmitted?.();
          return { sessionId: "offline", ...await run(actorTools(mcp, "offline", prompt), chat) };
        },
      } },
    };
  },
}));
vi.mock("../src/services/budget-ledger.js", () => ({ recordSessionBudgetSpend: spend }));
vi.mock("../src/services/trajectory-store.js", () => ({ noteTurn() {} }));

// Each line is a separate post; a broken stream can follow any acknowledged prefix.
function replies(lines: string[], disconnect: boolean) {
  run.mockImplementationOnce(async ({ post, act }) => {
    expect(await act()).toMatchObject({ worlds: expect.arrayContaining(["invitation"]) });
    for (const line of lines) await post([line]);
    if (disconnect) throw Error("disconnected");
    return { text: "private" };
  });
}

it.each(["silent", "blocked", "wrong-channel", "wrong-world", "empty-id", "missing-id", "sent", "sent-before-drop"])(
  "records only an acknowledged post, including one before a disconnect: %s", async channel => {
    const dropped = channel === "sent-before-drop";
    const sent = channel === "sent" || dropped;
    request.mockResolvedValue(channel === "blocked" ? { ok: false, blocked: true }
      : { ok: true, messageId: channel === "empty-id" ? " " : channel === "missing-id" ? undefined : "out",
        world: channel === "wrong-world" ? "another" : "web", channelId: channel === "wrong-channel" ? "elsewhere" : channel });
    replies(channel === "silent" ? [] : sent ? ["hello", "duplicate"] : ["hello"], dropped);
    const inbound = claimedWorld.inbound("fixture", [{
      id: "in", world: "web", partId: channel, sender: { id: "human", name: "test" },
      timestamp: Date.now(), content: "hello",
    }], "fixture");
    if (dropped) await expect(inbound).rejects.toThrow("disconnected");
    else {
      expect((await inbound).replyText).toBe(sent ? "hello" : "");
      expect(finish).toHaveBeenCalledExactlyOnceWith(sent);
    }
    if (!sent) expect.soft(spend.mock.lastCall![0].summary).not.toContain("回复");
    const posts = chatStore(directory).read()?.messages.filter(m => m.role === "companion") ?? [];
    expect(posts.map(m => [m.world, m.channel, m.text])).toEqual(sent ? [["web", channel, "hello"]] : []);
  },
);

const batch = [{ world: "web", partId: "club", id: "in", content: "heard",
  sender: { id: "one", name: "reader" }, timestamp: Date.parse("2026-12-13T23:59:58+08:00") }];

it("commits each ACK before the next request, preserving interleaved device speech on disconnect", async () => {
  const store = chatStore(directory);
  const rows = () => store.read()?.messages ?? [];
  const snapshots: string[][] = [];
  const stages: string[] = [];
  const ids = ["one", "two", "two", undefined];
  run.mockImplementationOnce(async ({ post }, chat) => {
    request.mockImplementation((_, init) => {
      if (init.method === "POST") return { ok: true, channelId: "club", messageId: ids.shift() };
      snapshots.push(rows().map(m => m.text));
      if (snapshots.length === 1) store.append(chat, { id: "side", world: "web", channel: "club", role: "companion",
        speaker: "fixture", at: chat.updatedAt, text: "device" });
      return {};
    });
    await post(["first", "second"]);
    for (const text of ["duplicate", "unknown"]) await post([text]);
    throw Error("disconnected");
  });
  await expect(claimedWorld.inbound("fixture", batch, "fixture", {
    inboundStage: stage => stages.push(stage),
  })).rejects.toThrow("disconnected");
  expect(stages).toEqual(["submitted", "handoff", "posted"]);
  expect(snapshots).toEqual([["heard", "first"], ["heard", "first", "device", "second"], ["heard", "first", "device", "second"]]);
  expect(rows().map(m => m.actorTurn)).toEqual([1, 1, undefined, 4]);
  expect(rows()[0]).toMatchObject({ id: "in", senderId: "one", world: "web", channel: "club",
    at: new Date(batch[0].timestamp).toISOString() });
  expect(rows().map(m => m.actorPost)).toEqual([undefined, undefined, undefined, 1]);
  const anchor = store.head()?.actorSession;
  expect(anchor).toMatchObject({ id: expect.any(String), start: 0, seen: 0 });
  expect(anchor?.handle).toBeUndefined();
  expect(spend).not.toHaveBeenCalled();
});

it.each(["inbound", "defer"])("settles %s once before a failed commit without rewriting confirmed speech", async mode => {
  const metrics = { promptTokens: 10, responseTokens: 4, costUsd: 0.01 };
  request.mockResolvedValue({ ok: true, messageId: "out", channelId: "club" });
  const commit = vi.spyOn(ActorStore.prototype, "update").mockImplementationOnce(() => { throw Error("archive changed"); });
  run.mockImplementationOnce(async ({ post }) => {
    await post(["first"]);
    return { metrics };
  });
  const turn = mode === "inbound" ? claimedWorld.inbound("fixture", batch, "fixture") :
    claimedWorld.defer("fixture", { world: "web", channelId: "club", waitedSeconds: 60, reason: "busy" }, "fixture");
  await expect(turn).rejects.toThrow("archive changed");
  expect(spend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ metrics, instance: "published", world: "web" }));
  expect(spend).toHaveBeenCalledBefore(commit);
  expect(commit).toHaveBeenCalledOnce();
  expect(finish).not.toHaveBeenCalled();
  expect(chatStore(directory).read()?.messages.map(m => m.text)).toEqual(mode === "inbound" ? ["heard", "first"] : ["first"]);
});

it("a reset during a send cannot move its ACK to the new archive or authorize another send", async () => {
  const store = chatStore(directory), stages: string[] = [];
  const sends: string[] = [];
  request.mockImplementation((_, init) => {
    if (init.method !== "POST") return {};
    sends.push(JSON.parse(init.body).message);
    store.reset({ personaId: "fixture", agentId: "fixture", title: "new",
      updatedAt: new Date().toISOString(), messages: [], resetId: "new" });
    return { ok: true, channelId: "club", messageId: "delivered" };
  });
  const commit = vi.spyOn(ActorStore.prototype, "update");
  run.mockImplementationOnce(async ({ post }) => {
    expect(await post(["first"])).toMatchObject({ sentCount: 1, messageIds: ["delivered"] });
    await post(["next"]);
    return { metrics: { promptTokens: 1 } };
  });
  await expect(claimedWorld.inbound("fixture", batch, "fixture", {
    inboundStage: stage => stages.push(stage),
  })).rejects.toMatchObject({ code: "changed" });
  expect(stages).toEqual(["submitted", "handoff", "posted", "returned"]);
  expect(sends).toEqual(["first"]);
  expect(store.read()?.messages).toEqual([]);
  expect(spend).toHaveBeenCalledOnce();
  expect(commit).not.toHaveBeenCalled();
});

it.each(["ok", "unknown", "refused"])("only an explicit refusal can restore replay across calls: %s", async first => {
  const trace: string[] = [];
  request.mockImplementation((_, init) => {
    if (init.method !== "POST") return {};
    trace.push(JSON.parse(init.body).message);
    if (trace.at(-1) === "first" && first !== "refused") {
      return first === "ok" ? { ok: true, messageId: "one" } : { ok: true };
    }
    return { ok: false, blocked: true };
  });
  replies(["first", "second"], true);
  await expect(claimedWorld.inbound("fixture", batch, "fixture", {
    inboundStage: stage => trace.push(stage),
  })).rejects.toThrow("disconnected");
  expect(trace.shift()).toBe("submitted");
  expect(trace).toEqual(first === "refused"
    ? ["handoff", "first", "refused", "handoff", "second", "refused"]
    : ["handoff", "first", first === "ok" ? "posted" : "uncertain", "second"]);
});

it.each(["handoff", "posted"])("stops at a failed inbox marker, retaining any actual ACK: %s", async fault => {
  request.mockClear().mockResolvedValue({ ok: true, messageId: "one", channelId: "club" });
  replies(["first", "next"], false);
  await expect(claimedWorld.inbound("fixture", batch, "fixture", {
    inboundStage(stage) { if (stage === fault) throw Error("queue busy"); },
  })).rejects.toThrow("queue busy");
  expect(request).toHaveBeenCalledTimes(fault === "handoff" ? 0 : 1);
  expect(chatStore(directory).read()?.messages.map(m => m.text)).toEqual(
    fault === "handoff" ? undefined : ["heard", "first"],
  );
});
