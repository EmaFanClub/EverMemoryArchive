import { expect, it, vi } from "vitest";
import { TurnActions, type Worlds } from "@prism-shadow/ema-action";
import { ActorMcp } from "../src/mcp.js";
import type { ActorStoreChat, ActorStoreMessage } from "@prism-shadow/ema-transcript/reader.js";
import { runActorSession, type ActorConnection } from "../src/session.js";

const line = (text: string): ActorStoreMessage => ({ id: text, role: "user", speaker: "player", text, at: "2026-01-01T00:00:00Z" });
const archive = (): ActorStoreChat => ({ personaId: "a", agentId: "a", title: "log", updatedAt: "", messages: [line("legacy")] });
type Log = ReturnType<typeof archive>;
type Connection = ActorConnection<{sessionId:string; text:string}>;

function run(log: Log, overrides: Partial<Connection> = {}, input: Parameters<typeof runActorSession>[2] = { prompt: "now" }) {
  const connection: Connection = {
    transport: "penguin", project: "home", identity: "actor:model",
    perception: { now: Date.now(), batch: [] }, turn: { validate() {} },
    checkGrant() {},
    store: { head: () => log, append() { throw Error("unexpected post"); }, update(_, change) {
      const next = structuredClone(log);
      const outcome = change(next);
      if (outcome === "conflict") throw Error("changed");
      if (outcome !== "unchanged") Object.assign(log, next);
      return log;
    } },
    memory: { context: "", forSession: () => ({ context: "" }) },
    async run(prompt, options) {
      const sessionId = options.sessionId ?? "one";
      const text = typeof prompt === "string" ? prompt : await prompt(sessionId);
      options.beforeSubmit(sessionId);
      options.onSubmitted();
      return { sessionId, text };
    },
    ...overrides,
  };
  return runActorSession(structuredClone(log), connection, input);
}

it("accounts for actual writes, not interleaved receipts or the log tail", async () => {
  const log = archive();
  const positions: number[] = [];
  await run(log, { async run(prompt, options) {
    const text = typeof prompt === "string" ? prompt : await prompt("one");
    options.beforeSubmit("one");
    log.messages.push(...["device", "incoming", "reply", "device", "second reply", "after"].map(line));
    positions.push(2, 3, 5);
    return { sessionId: "one", text };
  } }, { prompt: "now", reply: { positions, remaining: () => [] } });
  expect(log.actorSession).toMatchObject({ start: 1, seen: 6, late: [1, 2, 4, 5] });
  await run(log, { memory: { context: "", forSession: () => ({ context: "device and after", presented: [4, 6] }) } });
  expect(log.actorSession).toMatchObject({ seen: 7, late: [1, 2] });
});

it("prepares for the actual replacement handle and keeps gaps, not the old handle's private markers", async () => {
  const log = archive();
  await run(log, {
    memory: { context: "episodes", forSession: () => ({ context: "episodes", episodeKey: "old", recalled: [0] }) },
  }, { prompt:"now", privateTurn:true, reply:{ remaining: () => [line("private"), line("answer")] } });
  const id = log.actorSession!.id;
  log.messages.push(line("pending"), line("shown"));
  const { res } = await run(log, {
    memory: { context: "episodes", forSession: active => ({
      context: active ? "recent" : "episodes", episodeKey: active?.episodes, presented: [4],
    }) },
    async run(prompt, options) {
      expect(options.sessionId).toBe("one");
      const text = typeof prompt === "string" ? prompt : await prompt("new");
      options.beforeSubmit("new");
      return { sessionId: "new", text };
    },
  });
  expect(res.text).toBe("episodes\nnow");
  expect(log.actorSession).toMatchObject({ id, handle: "new", seen: 5, late: [3, 4] });
  expect(log.actorSession?.privateFrom ?? log.actorSession?.episodes ?? log.actorSession?.recalled).toBeUndefined();
});

it("withdraws the reused handle before sending and drains its actions even on failure", async () => {
  const log = archive();
  await run(log);
  const order: string[] = [];
  await expect(run(log, {
    memory: { context: "", forSession: () => ({ context: "" }), failed: () => order.push("failed") },
    actions: { validate() {}, now: Date.now(), mcp: {
      open(id) { order.push(id); return async () => { order.push("closed"); }; },
    } },
    async run(prompt, options) {
      if (typeof prompt !== "string") await prompt("one");
      options.beforeSubmit("one");
      expect(log.actorSession?.handle).toBeUndefined();
      throw Error("response lost");
    },
  })).rejects.toThrow("response lost");
  expect(order).toEqual(["one", "closed", "failed"]);
  expect(log.actorSession?.handle).toBeUndefined();
  const previous = log.actorSession!.id;
  await run(log);
  expect(log.actorSession).toMatchObject({ id: previous, handle: "one" });
});

it("rejects cross-binding reuse and never lends a one-use turn to the next listener", async () => {
  const log = archive();
  await run(log);
  const id = log.actorSession!.id;
  for (const change of [{identity:"new"}, {grant:"changed"}, {project:"another"}, {transport:"host" as const}]) {
    await expect(run(log, { ...change, async run(_, {sessionId}) {
      expect(sessionId).toBeUndefined();
      throw Error("offline");
    } })).rejects.toThrow("offline");
  }
  log.messages.push(line("not yet submitted"));
  await run(log, { turn: { transient: true, validate() {} }, memory: {
    context: "image", forSession(active) {
      expect(active).toBeUndefined();
      return { context: "image", episodeKey: "one-off" };
    },
  } }, { prompt:"now", reply:{ remaining: () => [line("confirmed")] } });
  expect(log.actorSession).toMatchObject({ id, seen: 3, late: [1, 2] });
  expect(log.actorSession?.handle ?? log.actorSession?.episodes).toBeUndefined();
  await run(log, { memory: { context: "", forSession: () => ({ context: "pending", presented: [1] }) } });
  expect(log.actorSession).toMatchObject({ id, handle: "one", seen: 3 });
  expect(log.actorSession?.late).toBeUndefined();
});

it("binds identical actions to each turn, even with the same running call id", async () => {
  const mcp = new ActorMcp();
  const open = (id: string, here: string) => mcp.open(id, {
    turn: new TurnActions({ worlds: { room: () => id } }, () => here), validate() {},
  });
  const input = (here: string) => ({ here, world: "room", action: "look", args: { at: "desk" } });
  const a = open("A", "first"), b = open("B", "second");
  const name = "mcp__ema__act";
  const call = (here: string) => mcp.call("act", input(here), id => [{
    name, toolCallId: "same", arguments: JSON.stringify(input(id === "A" ? "first" : "second")),
  }]);
  expect(() => open("C", "first")).toThrow();
  expect(await Promise.all([call("second"), call("first")])).toEqual(["B", "A"]);
  await expect(call("second")).rejects.toThrow();
  await a();
  const next = open("A", "next");
  await expect(call("first")).rejects.toThrow();
  await expect(call("next")).rejects.toThrow();
  await Promise.all([next(), b()]);
});

it("exposes only current own worlds and rechecks a queued dispatch", async () => {
  const mcp = new ActorMcp();
  const run = vi.fn(() => ({ actions: ["look"] }));
  const worlds: Worlds = Object.assign(Object.create({ inherited: run }), { room: run, off: undefined });
  const close = mcp.open("A", { turn: new TurnActions({ worlds }, () => "current"), validate() {} });
  const call = (world?: string, action?: string) => {
    const input = { here: "current", ...(world && { world }), ...(action && { action }) };
    const running = { name: "mcp__ema__act", toolCallId: crypto.randomUUID(), arguments: JSON.stringify(input) };
    return mcp.call("act", input, () => [running]);
  };
  expect(await call()).toEqual({ worlds: ["room"] });
  for (const name of ["inherited", "off", "constructor", "__proto__"])
    await expect(call(name)).rejects.toThrow();
  expect(await call("room")).toEqual({ actions: ["look"] });
  expect(run).toHaveBeenCalledExactlyOnceWith(undefined, {}, expect.any(Function));
  const pending = call("room", "look");
  worlds.room = vi.fn();
  await expect(pending).rejects.toThrow();
  expect(run).toHaveBeenCalledOnce();
  expect(worlds.room).not.toHaveBeenCalled();
  await close();
});
