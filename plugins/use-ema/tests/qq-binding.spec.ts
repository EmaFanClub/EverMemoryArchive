import { EmaWorldQQBotPlugin } from "../../ema-world-qqbot/src/index.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import { openInbox } from "@prism-shadow/EverMemoryArchive/inbox/inbox";
import { enqueueCompanionTurn } from "@prism-shadow/EverMemoryArchive/actors/chat-session";
import { createPersona } from "@prism-shadow/EverMemoryArchive/personas/persona-store";
import { claimedWorld } from "@prism-shadow/EverMemoryArchive/inbox/world-dispatch";

function setup(...actors: string[]) {
  const dataRoot = mkdtempSync(join(tmpdir(), "ema-qq-binding-"));
  const emaConfig = ensureEmaGlobalConfig({ dataRoot });
  for (const id of actors) createPersona({ id, name: id, owner: "Fixture" }, emaConfig.personasDir, emaConfig);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const mediaScratchpad = new EmaMediaScratchpad({ dir: join(dataRoot, "scratchpad") });
  const source = new EmaWorldQQBotPlugin().world();
  const worldClient = { local: (id:string) => id==="qqbot" ? source : undefined, enrich: async () => undefined };
  const open = () => openInbox({ dataRoot, emaConfig, mediaScratchpad, worldClient });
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

function boundActor(other?: string) {
  const fixture = other ? setup("actor", other) : setup("actor");
  updateEmaWorldConfig(fixture.emaConfig.configPath, world => { world.bindings = { qqbot: "actor" }; });
  return fixture;
}

it("targets a late attachment to the original World and channel rather than a namesake", async () => {
  const preferredPersonaId = "actor";
  const { runtime } = setup(preferredPersonaId);
  const msg = { messageId: "local-id", channelId: "room" };
  for (const worldId of ["one", "two"])
    await runtime.dispatchToCompanion({ ...msg, preferredPersonaId, worldId, senderName: "sender", content: worldId });
  expect(await runtime.enrichPendingMessage({
    ...msg, worldId: "two", attachment: { kind: "image" },
  })).toEqual({ updatedInPlace: true });
  expect(runtime.inputBatcher.peekPending().map(m => [m.world, m.id, m.attachmentsCount]))
    .toEqual([["one", msg.messageId, 0], ["two", msg.messageId, 1]]);
});

it("a stale explicit QQ binding cannot put a group message in the default actor's inbox", async () => {
  const { runtime, emaConfig } = setup("default-actor", "group-actor");
  const channelId = "qqbot:group:room-b";
  const send = (messageId: string, preferredPersonaId?: string) =>
    runtime.dispatchToCompanion({
      worldId: "qqbot",
      channelId,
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
  expect(runtime.inputBatcher.latestRecipient("qqbot", channelId)).toBeUndefined();
  expect(await send("empty", " ")).toMatchObject({ personaId: "default-actor" });
  expect(await send("absent")).toMatchObject({ personaId: "default-actor" });
  updateEmaWorldConfig(emaConfig.configPath, world => {
    world.qqbot = { persona_by_openid: { [channelId]: "deleted-actor", "room-b": "group-actor" } };
  });
  const gate = runtime.perceptionFor("qqbot");
  expect(gate.available(channelId)).toBe(false);
  expect(gate.available("qqbot:group:room-a")).toBe(true);
  expect(await send("deleted-channel")).toBeNull();
  updateEmaWorldConfig(emaConfig.configPath, world => {
    world.qqbot = { default_persona: "default-actor", persona_by_openid: { "room-b": "group-actor" } };
  });
  expect(await send("override", "group-actor")).toMatchObject({ personaId: "group-actor" });

  updateEmaWorldConfig(emaConfig.configPath, (world) => {
    world.bindings = { qqbot: "deleted-actor" };
    world.qqbot = { default_persona: "default-actor" };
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

it("does not interrupt a defer or wake the actor for an image arriving after batching", async () => {
  const { runtime } = boundActor();
  const route = { worldId: "qqbot", channelId: "room" };
  const send = (messageId: string, content: string) => runtime.dispatchToCompanion({
    ...route, messageId, content, senderName: "sender",
  });
  const inbound = vi.spyOn(claimedWorld, "inbound").mockResolvedValue(silent);
  runtime.start();
  await send("first", "[抱抱]");
  await runtime.inputBatcher.flush();
  runtime.deferManager.schedule({ world: route.worldId, channelId: route.channelId, seconds: 6 });
  expect(await runtime.enrichPendingMessage({
    ...route, messageId: "first", attachment: { kind: "sticker" },
  })).toEqual({ updatedInPlace: false });
  await runtime.inputBatcher.flush();
  expect(inbound).toHaveBeenCalledOnce();
  expect(runtime.deferManager.list()).toHaveLength(1);

  await send("next", "在吗？");
  expect(runtime.deferManager.list()).toEqual([]);
  await runtime.inputBatcher.flush();
  expect(inbound.mock.calls.map(([, batch]) => batch.map(m => m.id))).toEqual([["first"], ["next"]]);
});

it.each(["waiting", "reopened"])("does not deliver queued mail to either actor after QQ rebind (%s)", async phase => {
  const { runtime, emaConfig, open } = setup("old", "next");
  const bind = (id: string) => updateEmaWorldConfig(emaConfig.configPath, world => {
    world.bindings = { qqbot: id };
    world.qqbot = { default_persona: id };
  });
  const inbound = vi.spyOn(claimedWorld, "inbound").mockResolvedValue(silent);
  bind("old");
  const mail = { worldId: "qqbot", channelId: "qqbot:group:room", senderName: "sender", content: "private",
    preferredPersonaId: "old", metadata: { targetPersona: "old", observerFollowUp: true } };
  runtime.start();
  expect(await runtime.dispatchToCompanion({ ...mail, messageId: "first" })).toMatchObject({ personaId: "old" });
  if (phase === "waiting") {
    const { drain } = await enqueueCompanionTurn("old", async () => {
      const drain = runtime.inputBatcher.flush();
      bind("next");
      return { drain };
    }, emaConfig.personasDir);
    await drain;
  } else {
    await runtime.dispose();
    bind("next");
  }
  const live = phase === "waiting" ? runtime : open();
  try {
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(inbound.mock.calls.map(([id]) => id)).toEqual([]);
    expect(await live.dispatchToCompanion({ ...mail, messageId: "cached" })).toBeNull();
    expect(live.inputBatcher.hasUnanswered(mail.worldId, mail.channelId)).toBe(false);
    await live.dispatchToCompanion({ ...mail, messageId: "fresh", preferredPersonaId: "next",
      metadata: { targetPersona: "next", observerFollowUp: true } });
    await live.inputBatcher.flush();
    expect(inbound.mock.calls.map(([id, batch]) => [id, batch.map(m => m.id)])).toEqual([["next", ["fresh"]]]);
  } finally { if (live !== runtime) await live.dispose(); }
});

it.each([false, true])("holds the first arrival until boot succeeds (reopened=%s)", async reopened => {
  const { runtime, open } = boundActor();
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
  { worldId: "other", channelId: "rebind", rebind: "next", expected: ["inbound"] },
])("checks a queued QQ defer against batched input from $worldId/$channelId", async ({ worldId, channelId, expected, rebind }) => {
  const { runtime, emaConfig } = boundActor(rebind);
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
    if (rebind) updateEmaWorldConfig(emaConfig.configPath, world => { world.bindings = { qqbot: rebind }; });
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
  const { runtime, open } = boundActor();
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
