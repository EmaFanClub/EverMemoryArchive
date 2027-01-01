import { beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { ActorHost } from "@prism-shadow/EverMemoryArchive/actors/actor-host";
import { noMemory } from "@prism-shadow/EverMemoryArchive/actors/session-memory";
import { chatStore } from "@prism-shadow/EverMemoryArchive/actors/chat-session";
import { openBudgetLedger } from "@prism-shadow/EverMemoryArchive/budget-ledger";
import { createPersona } from "@prism-shadow/EverMemoryArchive/personas/persona-store";
import { getAgentStateDir } from "@prism-shadow/EverMemoryArchive/shared";
import { claimedWorld } from "@prism-shadow/EverMemoryArchive/inbox/world-dispatch";
import { actorTools } from "./actor-tools.js";

const run = vi.fn(), request = vi.fn();
let directory: string, dir: string, options: NonNullable<Parameters<typeof claimedWorld.inbound>[3]>;
beforeEach(() => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ema-world-dispatch-")));
  const cfg = ensureEmaGlobalConfig({ dataRoot: root });
  dir = cfg.personasDir;
  directory = join(dir, "fixture");
  createPersona({ id: "fixture", name: "Fixture", owner: "Reader" }, dir, cfg);
  writeFileSync(join(getAgentStateDir("fixture", cfg), "system_config.yaml"), "{}");
  const actors = new ActorHost(root, cfg, undefined, request.mockReset(), noMemory);
  actors.mcpUrl = () => "http://127.0.0.1:7210/api/ema/mcp";
  options = { globalCfg: cfg, runtime: { dataRoot: root, actors }, provider: "fixture", modelId: "offline" };
  vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession").mockImplementation(async (prompt, opts) => {
    const text = typeof prompt === "string" ? prompt : await prompt("offline");
    opts?.beforeSubmit?.("offline");
    opts?.onSubmitted?.();
    return { sessionId: "offline", ...await run(actorTools(actors.mcp, "offline", text)) };
  });
  return async () => {
    vi.restoreAllMocks();
    await actors.dispose();
    rmSync(root, { recursive: true, force: true });
  };
});

// Each line is a separate post; a broken stream can follow any acknowledged prefix.
function replies(lines: string[], disconnect: boolean) {
  run.mockImplementationOnce(async ({ post }) => {
    for (const line of lines) await post([line]);
    if (disconnect) throw Error("disconnected");
    return { text: "private" };
  });
}

it.each(["wrong-channel", "wrong-world", "empty-id", "missing-id"])(
  "does not record a mismatched ACK: %s", async channel => {
    request.mockResolvedValue({ ok: true, messageId: channel === "empty-id" ? " " : channel === "missing-id" ? undefined : "out",
      world: channel === "wrong-world" ? "another" : "web", channelId: channel === "wrong-channel" ? "elsewhere" : channel });
    replies(["hello"], false);
    const result = await claimedWorld.inbound("fixture", [{
      id: "in", world: "web", partId: channel, sender: { id: "human", name: "test" },
      timestamp: Date.now(), content: "hello",
    }], dir, options);
    expect(result.replyText).toBe("");
    expect(chatStore(directory).read()?.messages.map(m => m.role)).toEqual(["user"]);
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
  run.mockImplementationOnce(async ({ post }) => {
    request.mockImplementation((_, init) => {
      if (init.method === "POST") return { ok: true, channelId: "club", messageId: ids.shift() };
      snapshots.push(rows().map(m => m.text));
      const chat = store.read()!;
      if (snapshots.length === 1) store.append(chat, { id: "side", world: "web", channel: "club", role: "companion",
        speaker: "fixture", at: chat.updatedAt, text: "device" });
      return {};
    });
    await post(["first", "second"]);
    for (const text of ["duplicate", "unknown"]) await post([text]);
    throw Error("disconnected");
  });
  await expect(claimedWorld.inbound("fixture", batch, dir, {
    ...options,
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
  using ledger = openBudgetLedger("fixture", dir)!;
  expect(ledger.listRecentEntries()).toEqual([]);
});

it.each(["inbound", "defer"])("settles %s once before a failed commit without rewriting confirmed speech", async mode => {
  const metrics = { promptTokens: 10, responseTokens: 4, costUsd: 0.01 };
  request.mockResolvedValue({ ok: true, messageId: "out", channelId: "club" });
  using ledger = openBudgetLedger("fixture", dir)!;
  const commit = vi.spyOn(ActorStore.prototype, "update").mockImplementationOnce(() => {
    expect(ledger.listRecentEntries()).toMatchObject([{ ...metrics, world: "web" }]);
    throw Error("archive changed");
  });
  run.mockImplementationOnce(async ({ post }) => {
    await post(["first"]);
    return { metrics };
  });
  const turn = mode === "inbound" ? claimedWorld.inbound("fixture", batch, dir, options) :
    claimedWorld.defer("fixture", { world: "web", channelId: "club", waitedSeconds: 60, reason: "busy" }, dir, options);
  await expect(turn).rejects.toThrow("archive changed");
  expect(ledger.listRecentEntries()).toHaveLength(1);
  expect(commit).toHaveBeenCalledOnce();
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
  await expect(claimedWorld.inbound("fixture", batch, dir, {
    ...options,
    inboundStage: stage => stages.push(stage),
  })).rejects.toMatchObject({ code: "changed" });
  expect(stages).toEqual(["submitted", "handoff", "posted", "returned"]);
  expect(sends).toEqual(["first"]);
  expect(store.read()?.messages).toEqual([]);
  using ledger = openBudgetLedger("fixture", dir)!;
  expect(ledger.listRecentEntries()).toMatchObject([{ promptTokens: 1 }]);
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
  await expect(claimedWorld.inbound("fixture", batch, dir, {
    ...options,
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
  await expect(claimedWorld.inbound("fixture", batch, dir, {
    ...options,
    inboundStage(stage) { if (stage === fault) throw Error("queue busy"); },
  })).rejects.toThrow("queue busy");
  expect(request).toHaveBeenCalledTimes(fault === "handoff" ? 0 : 1);
  expect(chatStore(directory).read()?.messages.map(m => m.text)).toEqual(
    fault === "handoff" ? undefined : ["heard", "first"],
  );
});
