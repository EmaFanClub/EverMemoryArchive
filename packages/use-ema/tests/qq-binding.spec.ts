import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  EmaMediaScratchpad,
  ensureEmaGlobalConfig,
  updateEmaWorldConfig,
} from "@prism-shadow/EverMemoryArchive";
import { createCompanionRuntime } from "../src/services/companion-runtime.js";
import { enqueueCompanionTurn } from "../src/services/chat-session.js";
import { createPersona } from "../src/services/persona-store.js";
import { claimedWorld } from "../src/services/world-dispatch.js";

function setup(...actors: string[]) {
  const dataRoot = mkdtempSync(join(tmpdir(), "ema-qq-binding-"));
  const emaConfig = ensureEmaGlobalConfig({ dataRoot });
  for (const id of actors) createPersona({ id, name: id, owner: "Fixture" }, emaConfig.personasDir, emaConfig);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const mediaScratchpad = new EmaMediaScratchpad({ dir: join(dataRoot, "scratchpad") });
  const open = () => createCompanionRuntime({ dataRoot, emaConfig, mediaScratchpad });
  const runtime = open();
  onTestFinished(async () => {
    await runtime.dispose();
    mediaScratchpad.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
    rmSync(dataRoot, { recursive: true, force: true });
  });
  return { runtime, emaConfig, open };
}

it("targets a late attachment to the original World and channel rather than a namesake", async () => {
  const preferredPersonaId = "actor";
  const { runtime } = setup(preferredPersonaId);
  const msg = { preferredPersonaId, messageId: "local-id", channelId: "room" };
  for (const worldId of ["one", "two"])
    await runtime.dispatchToCompanion({ ...msg, worldId, senderName: "sender", content: worldId });
  expect(await runtime.enrichPendingMessage({
    ...msg, worldId: "two", summary: "image", attachment: { kind: "image" },
  })).toEqual({ updatedInPlace: true });
  expect(runtime.inputBatcher.peekPending().map(m => [m.world, m.id, m.attachmentsCount]))
    .toEqual([["one", msg.messageId, 0], ["two", msg.messageId, 1]]);
});

it("a stale explicit QQ binding cannot put a group message in the default actor's inbox", async () => {
  const { runtime, emaConfig } = setup("default-actor", "group-actor");
  const send = (messageId: string, preferredPersonaId?: string) =>
    runtime.dispatchToCompanion({
      worldId: "qqbot",
      channelId: "qqbot:group:room-b",
      senderName: "fixture",
      content: "fixture input",
      messageId,
      preferredPersonaId,
    });
  expect(await send("unbound")).toBeNull();
  updateEmaWorldConfig(emaConfig.configPath, (world) => {
    world.bindings = { qqbot: "default-actor" };
    world.qqbot = { default_persona: "default-actor" };
  });
  expect(await send("stale-override", "deleted-actor")).toBeNull();
  expect(runtime.inputBatcher.peekPending()).toEqual([]);
  expect(runtime.inputBatcher.latestRecipient("qqbot", "qqbot:group:room-b")).toBeUndefined();
  expect(await send("empty", " ")).toMatchObject({ personaId: "default-actor" });
  expect(await send("absent")).toMatchObject({ personaId: "default-actor" });
  expect(await send("override", "group-actor")).toMatchObject({ personaId: "group-actor" });

  updateEmaWorldConfig(emaConfig.configPath, (world) => {
    world.bindings = { qqbot: "deleted-actor" };
  });
  expect(await send("stale-binding")).toBeNull();
  const pending = runtime.inputBatcher.peekPending();
  expect(pending.map(item => item.id).sort()).toEqual(["absent", "empty", "override"]);
  expect(pending.every(item => item.senderName === "fixture" && !item.senderId)).toBe(true);
});

const silent = {
  personaId: "actor", actorSessionId: "", sessionId: "",
  replyText: "", toolCallsCount: 0, handledByAgent: true as const,
};

it.each([false, true])("holds the first arrival until boot succeeds (reopened=%s)", async reopened => {
  const { runtime, open } = setup("actor");
  const inbound = vi.spyOn(claimedWorld, "inbound").mockResolvedValue(silent);
  await runtime.dispatchToCompanion({
    worldId: "qqbot", channelId: "room", preferredPersonaId: "actor", messageId: "first",
    senderName: "sender", content: "hi", metadata: { audience: "mention" },
  });
  await vi.advanceTimersByTimeAsync(3001);
  expect(inbound).not.toHaveBeenCalled();
  expect(runtime.inputBatcher.peekPending()).toMatchObject([{ id: "first" }]);
  if (reopened) await runtime.dispose();
  const ready = reopened ? open() : runtime;
  try {
    ready.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(ready.inputBatcher.hasUnanswered("qqbot", "room")).toBe(false);
    expect(inbound).toHaveBeenCalledExactlyOnceWith("actor", [expect.objectContaining({ id: "first" })],
      expect.any(String), expect.any(Object));
  } finally { if (reopened) await ready.dispose(); }
});

it.each([
  { worldId: "qqbot", channelId: "room", expected: ["inbound"] },
  { worldId: "other", channelId: "room", expected: ["defer", "inbound"] },
  { worldId: "qqbot", channelId: "other", expected: ["defer", "inbound"] },
])("checks a queued QQ defer against batched input from $worldId/$channelId", async ({ worldId, channelId, expected }) => {
  const { runtime, emaConfig } = setup("actor");
  runtime.start();
  const calls: string[] = [];
  for (const method of ["defer", "inbound"] as const) {
    vi.spyOn(claimedWorld, method).mockImplementation(async () => {
      calls.push(method);
      return silent;
    });
  }

  // Expire the timer behind a busy actor, then queue the inbound batch behind the wake.
  const { drain, pending } = await enqueueCompanionTurn("actor", async () => {
    runtime.deferManager.schedule({ world: "qqbot", channelId: "room", personaId: "actor", seconds: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    await runtime.dispatchToCompanion({
      worldId, channelId, preferredPersonaId: "actor", messageId: "in1", senderName: "sender", content: "hi",
    });
    const drain = runtime.inputBatcher.flush();
    return { drain, pending: runtime.inputBatcher.peekPending() };
  }, emaConfig.personasDir);
  await drain;
  expect(pending).toEqual([]);
  expect(calls).toEqual(expected);
});

it.each([false, true])("on reload only an unstarted arrival runs again (entered=%s)", async entered => {
  const { runtime, open } = setup("actor");
  const running = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  runtime.start();
  const inbound = vi.spyOn(claimedWorld, "inbound").mockImplementation(async () => {
    running.resolve();
    await finish.promise;
    return silent;
  });
  await runtime.dispatchToCompanion({
    worldId: "qqbot", channelId: "room", preferredPersonaId: "actor", messageId: "in1", senderName: "sender", content: "hi",
  });
  const batch = runtime.inputBatcher.flush();
  if (entered) await running.promise;
  const closing = runtime.dispose();
  finish.resolve();
  await Promise.all([batch, closing]);
  expect(inbound).toHaveBeenCalledTimes(entered ? 1 : 0);
  const next = open();
  try {
    next.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(inbound).toHaveBeenCalledTimes(1);
  } finally { await next.dispose(); }
});
