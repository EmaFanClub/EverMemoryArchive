import { expect, it } from "vitest";
import { runActorSession, type ActorConnection, type ActorSession } from "../src/session.js";

const line = (text: string): { text: string; actorTurn?: number } => ({ text });
const archive = () => ({ personaId: "a", agentId: "a", messages: [line("legacy")], actorSession: undefined as ActorSession | undefined });
type Log = ReturnType<typeof archive>;
type Connection = ActorConnection<Log, {sessionId:string; text:string}>;

function run(log: Log, overrides: Partial<Connection> = {}) {
  const connection: Connection = {
    transport: "penguin", project: "home", identity: "actor:model", input: { prompt: "now" },
    checkGrant() {},
    store: { update(_, change) {
      const next = structuredClone(log);
      const outcome = change(next);
      if (outcome === "conflict") throw Error("changed");
      if (outcome !== "unchanged") Object.assign(log, next);
      return log;
    } },
    prepare: () => ({ project: () => ({ context: "" }) }),
    async run(prompt, options) {
      const sessionId = options.sessionId ?? "one";
      const text = await prompt(sessionId);
      options.beforeSubmit(sessionId);
      options.onSubmitted();
      return { sessionId, text };
    },
    ...overrides,
  };
  return runActorSession(structuredClone(log), connection);
}

it("accounts for actual writes, not interleaved receipts or the log tail", async () => {
  const log = archive();
  const receipts: NonNullable<Connection["input"]["receipts"]> = { confirmed: [] };
  await run(log, { input: { prompt: "now", receipts }, async run(prompt, options) {
    const text = await prompt("one");
    options.beforeSubmit("one");
    log.messages.push(...["device", "incoming", "reply", "device", "second reply", "after"].map(line));
    receipts.confirmed.push({ start: 2, end: 4 }, { start: 5, end: 6 });
    return { sessionId: "one", text };
  } });
  expect(log.actorSession).toMatchObject({ start: 1, seen: 6, late: [1, 2, 4, 5] });
  await run(log, { prepare: () => ({ project: () => ({ context: "device and after", presented: [4, 6] }) }) });
  expect(log.actorSession).toMatchObject({ seen: 7, late: [1, 2] });
});

it("prepares for the actual replacement handle and keeps gaps, not the old handle's private markers", async () => {
  const log = archive();
  await run(log, {
    input: { prompt: "now", privateTurn: true, finish: () => [line("private"), line("answer")] },
    prepare: () => ({ project: () => ({ context: "episodes", episodeKey: "old", recalled: [0] }) }),
  });
  const id = log.actorSession!.id;
  log.messages.push(line("pending"), line("shown"));
  const { res } = await run(log, {
    prepare: () => ({ project: active => ({
      context: active ? "recent" : "episodes", episodeKey: active?.episodes, presented: [4],
    }) }),
    async run(prompt, options) {
      expect(options.sessionId).toBe("one");
      const text = await prompt("new");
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
    prepare: () => ({ project: () => ({ context: "" }), failed: () => order.push("failed") }),
    actions: { references: [], open(id) { order.push(id); return async () => { order.push("closed"); }; } },
    async run(prompt, options) {
      await prompt("one");
      options.beforeSubmit("one");
      expect(log.actorSession?.handle).toBeUndefined();
      throw Error("response lost");
    },
  })).rejects.toThrow("response lost");
  expect(order).toEqual(["one", "closed", "failed"]);
  await run(log, { prepare(active, bound) {
    expect(active).toBeUndefined();
    expect(bound?.id).toBe(log.actorSession?.id);
    return { project: () => ({ context: "" }) };
  } });
});

it("rejects cross-binding reuse and never lends a one-use turn to the next listener", async () => {
  const log = archive();
  await run(log);
  const id = log.actorSession!.id;
  for (const change of [{identity:"new"}, {grant:"changed"}, {project:"another"}, {transport:"host" as const}]) {
    await expect(run(log, { ...change, prepare(active, bound) {
      expect(active ?? bound).toBeUndefined();
      throw Error("offline");
    } })).rejects.toThrow("offline");
  }
  log.messages.push(line("not yet submitted"));
  await run(log, { input: { prompt: "now", transient: true, finish: () => [line("confirmed")] }, prepare(active, bound) {
    expect(active ?? bound).toBeUndefined();
    return { project: () => ({ context: "image", episodeKey: "one-off" }) };
  } });
  expect(log.actorSession).toMatchObject({ id, seen: 3, late: [1, 2] });
  expect(log.actorSession?.handle ?? log.actorSession?.episodes).toBeUndefined();
  await run(log, { prepare: () => ({ project: () => ({ context: "pending", presented: [1] }) }) });
  expect(log.actorSession).toMatchObject({ id, handle: "one", seen: 3 });
  expect(log.actorSession?.late).toBeUndefined();
});
