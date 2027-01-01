import { expect, it, onTestFinished, vi } from "vitest";
import type { ChildProcess } from "node:child_process";
import { on, once } from "node:events";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { emptyMetrics } from "@prism-shadow/ema-penguin/pricing.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { PenguinServerLLMClient } from "@prism-shadow/ema-penguin/llm-client.js";
import { updateEmaWorldConfig } from "@prism-shadow/ema-penguin/project-write.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { startEma } from "@prism-shadow/EverMemoryArchive/main";
import type { RoomLaunch } from "@prism-shadow/EverMemoryArchive/world/contract";
import { WorldProcess } from "@prism-shadow/EverMemoryArchive/world/world-client";
import { pairedRoom, RoomProcess } from "@prism-shadow/EverMemoryArchive/world/children";
import { openInbox, type Inbox } from "@prism-shadow/EverMemoryArchive/inbox/inbox";
import { ActorHost } from "@prism-shadow/EverMemoryArchive/actors/actor-host";
import { createPersona } from "@prism-shadow/EverMemoryArchive/personas/persona-store";
import { noMemory } from "@prism-shadow/EverMemoryArchive/actors/session-memory";
import { getAgentStateDir } from "@prism-shadow/EverMemoryArchive/shared";
import { actorTools } from "./actor-tools.js";

const worldEntry = new URL("../dist/world-main.js", import.meta.url);
const entry = (id: string) => ({
  worldId: id, displayName: id, contributionId: id,
  moduleUrl: new URL("./fixtures/" + id + ".mjs", import.meta.url).href,
});
const homeWorld = {
  worldId: "hd0", displayName: "HD0", contributionId: "ema-world-room-hd0.world",
  moduleUrl: new URL("../../ema-world-room-hd0/dist/index.js", import.meta.url).href,
};

it("hosts two adapters in one child; dispatch, stream cancellation and ACKs go to the owner", async () => {
  const root = mkdtempDisposableSync(join(tmpdir(), "ema-child-"));
  const world = new WorldProcess();
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  const bind = vi.fn(), posted = vi.fn(), release = vi.fn(), media = vi.fn(async () => ({updatedInPlace: true}));
  const host = {
    // Re-enter the child while servicing an incoming call. No per-direction serial queue.
    async dispatchToCompanion() {
      const { pid } = await world.router.read<{pid: number}>("/world/web");
      return { personaId: "example", replyText: String(pid), handledByAgent: true };
    },
    enrichPendingMessage: media,
    perceptionFor: () => ({
      observe: ({ sender }: { sender: string }) => sender === "sender" ? { bind, supersede: vi.fn(), release } : undefined,
      available: () => true,
      prepare: async () => ({valid: () => true, posted}),
    }),
  };
  world.router.serve("/world/memory/fixture", () => ({ pid: process.pid }));
  try {
    await world.start({ entry: worldEntry, dataRoot: root.path, configPath, entries: [entry("qqbot"),entry("web")] }, host as unknown as Inbox);
    expect(world.mounted.has("hd0")).toBe(false);
    expect(world.residence).toBeUndefined();
    await expect(world.openScene(root.path, undefined, vi.fn(), vi.fn())).rejects.toThrow("residence_missing");
    const { pid, parent } = await world.router.read<{pid: number; parent: number}>("/world/qqbot/status");
    expect(parent).toBe(process.pid);
    expect(pid).not.toBe(parent);
    expect(await world.router.read("/world/memory/fixture")).toEqual({ pid: parent });
    expect(await world.router.read("/world/qqbot/incoming")).toMatchObject({
      accepted: true, unmapped: false,
      reply: { replyText: String(pid), handledByAgent: true }, media: { updatedInPlace: true },
    });
    expect(media).toHaveBeenCalledExactlyOnceWith({
      worldId: "qqbot", channelId: "group", messageId: "item", attachment: { kind: "sticker" },
    });
    const [message] = (await world.enrich("qqbot", [{} as EmaInput]))!;
    expect(bind.mock.calls[0][0]).toBe((message.metadata!.recentGroupContext as object[])[0]);
    expect(await world.router.read("/world/qqbot/ack")).toBe(true);
    expect(posted).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);

    expect(world.mounted.get("web")).toMatchObject({binding: true, setup: true, enrich: false});
    expect(await world.enrich("web", [message])).toBeUndefined();
    await world.bind("web", "example");
    expect(await world.inspect("web")).toMatchObject({defaultBinding: {personaId: "example"}});
    const request = () => new Request("http://world/world/personal/discoveries?owner=actor", {
      method: "POST", headers: {owner: "actor"}, body: JSON.stringify({owner: "actor"}),
    });
    expect((await world.router.app.request(request())).status).toBe(405);
    expect((await world.ownerRequest("actor", request())).status).toBe(404); // no authorized actor
    await world.releaseActor("example", "not-open");
    const bytes = Uint8Array.of(0, 255, 196, 128, 10);
    const response = await world.router.app.request("/world/web/bytes", {method: "POST", body: bytes});
    expect(response.status).toBe(201);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    const stream = await world.router.app.request("/world/web/events");
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: open\n\n");
    await reader.cancel();
    expect(await world.router.read("/world/web")).toMatchObject({pid, cancelled: true});
    await world.dispose();
    expect(() => process.kill(pid, 0)).toThrow();
    expect((await world.router.app.request("/world/web")).status).toBe(503);
  } finally { await world.dispose(); root.remove(); }
});

it("routes an inbound actor's act back to the bound plugin, never bypassing its grant", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-act-"));
  const dataRoot = root.path, id = "reader", world = new WorldProcess();
  vi.stubEnv("HOME", dataRoot).stubEnv("USERPROFILE", dataRoot).stubEnv("PENGUIN_API_TOKEN", "");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const cfg = ensureEmaGlobalConfig({ dataRoot });
  createPersona({ id, name: "Reader", summary: "test" }, cfg.personasDir, cfg);
  writeFileSync(join(cfg.personasDir, id, ".creation.json"), JSON.stringify({
    registered: true, instance: crypto.randomUUID(), syncResult: { personaId: id },
  }));
  const agent = getAgentStateDir(id, cfg);
  mkdirSync(agent, { recursive: true });
  writeFileSync(join(agent, "system_config.yaml"), "{}");
  updateEmaWorldConfig(cfg.configPath, w => { w.bindings = { gallery: id }; });
  writeFileSync(cfg.configPath, '\n[model.personas.reader]\nprovider="custom"\nmodel_id="offline"\n', { flag: "a" });
  const actors = new ActorHost(dataRoot, cfg, undefined,
    async (path, init) => (await world.router.app.request(path, init)).json(), noMemory);
  actors.mcpUrl = () => "http://localhost:17001/api/ema/mcp";
  const mediaScratchpad = new EmaMediaScratchpad({ dir: join(dataRoot, "scratch") });
  const runtime = openInbox({ actors, dataRoot, emaConfig: cfg, mediaScratchpad, worldClient: world });
  const moduleUrl = "data:text/javascript," + encodeURIComponent(`
    export const WORLD_ID = "gallery";
    export function createWorld({ dispatchToCompanion }) {
      const effects = [];
      return { start({ actions, router }) {
        actions.register([{id:"next", label:"Next", group:"art"}, {id:"back", label:"Back", group:"art"},
          {id:"buy", label:"Buy", group:"art", permission:{provider:"shop",scope:"buy"}}]);
        actions.bind({ observe: () => ({revision:1, availability:()=>true}),
          start: (actor, action, check) => check() && !!effects.push([actor, action]) });
        router.serve("/world/gallery/in", () => dispatchToCompanion({channelId:"hall",senderName:"guest",content:"hello"}));
        router.serve("/world/gallery/actions/message.post", ({body}) => ({
          ok:true, channelId:body.channelId, messageId:String(effects.push([body.channelId, body.message])),
        }));
        return router.serve("/world/gallery/effects", () => effects);
      }};
    }
  `);
  const receipts: unknown[] = [];
  const run = vi.spyOn(PenguinServerLLMClient.prototype, "runInPersistentSession").mockImplementation(async (prompt, opts) => {
    const sessionId = opts!.sessionId ?? crypto.randomUUID();
    const text = typeof prompt === "function" ? await prompt(sessionId) : prompt;
    opts!.beforeSubmit!(sessionId);
    opts!.onSubmitted?.();
    const { act, post } = actorTools(actors.mcp, sessionId, text);
    const first = !receipts.length;
    if (first) receipts.push(await act("gallery", "buy"), await act("gallery", "next"));
    receipts.push(await post(["hello"]), await act("gallery", "back"));
    return { sessionId, createdNewSession: !opts!.sessionId, text: "", thinking: "", toolCallsCount: first ? 4 : 2, metrics: emptyMetrics() };
  });
  try {
    await world.start({ entry: worldEntry, dataRoot, configPath: cfg.configPath, entries: [{ ...entry("gallery"), moduleUrl }] }, runtime);
    runtime.start();
    for (let i = 0; i < 2; i++) {
      await world.router.read("/world/gallery/in");
      await runtime.inputBatcher.flush();
    }
    const back = { world: "gallery", stage: "started", id: "back" };
    expect(receipts).toMatchObject([
      { stage: "rejected", reason: "permission" }, { stage: "started", id: "next" },
      { sentCount: 1 }, back, { sentCount: 1 }, back,
    ]);
    expect(await world.router.read("/world/gallery/effects")).toEqual([
      [id, "next"], ["hall", "hello"], [id, "back"], ["hall", "hello"], [id, "back"],
    ]);
  } finally {
    run.mockRestore();
    await runtime.dispose(); await actors.dispose(); await world.dispose();
    mediaScratchpad.dispose();
  }
});

it("only the selected residence receives checkpoints and can publish to its live scene", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-residence-"));
  const world = new WorldProcess();
  const port = { open: vi.fn(), watch: vi.fn() };
  const resident = vi.fn((id:string) => pairedRoom(id, { port: () => port }));
  const room = new RoomProcess(world, resident);
  const bind = vi.spyOn(world, "bindRoom");
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  // Both fixtures have a request method. Its presence does not make one a residence.
  const fixture = (id: string) => ({
    ...entry(id),
    moduleUrl: "data:text/javascript," + encodeURIComponent(`
      export const WORLD_ID = ${JSON.stringify(id)};
      export function createWorld({ publishScene }) {
        let opened = 0;
        return {
          start({ router }) {
            return router.serve("/world/" + WORLD_ID, () => ({ selected: !!publishScene, opened }));
          },
          async request(ref, command) {
            if (command.op === "close") return {};
            if (command.op === "open") {
              opened++;
              return { frame: { world: WORLD_ID, saved: command.saved } };
            }
            await publishScene(ref, { world: WORLD_ID });
            return {};
          },
        };
      }
    `),
  });
  const first = vi.fn(), second = vi.fn(), retired = vi.fn();
  try {
    await world.start({ entry: worldEntry, dataRoot: root.path, configPath, residence: "loft",
      entries: [fixture("gallery"), fixture("loft")] }, {} as never);
    expect(world.residence).toBe("loft");
    // A prior pairing cannot look up the new resident, even under the same actor id.
    const plan = roomPlan(root.path);
    await expect(room.start({ ...plan, args: [plan.args[0], "--host", "@actor"],
      env: { ...plan.env, EMA_ROOM_LOCAL: "1", EMA_ROOM_ACTOR: "A" } }, 0)).rejects.toThrow("offline");
    expect(resident).not.toHaveBeenCalled();
    // A visit-capable residence does not automatically own the old chat receipts.
    const visit = resident("A");
    expect(visit?.open).toBeTypeOf("function");
    expect(visit?.chat).toBeUndefined();
    // A remote viewer can still open, but gets a prompt negative reply, not a local grant.
    await room.start(plan, 0);
    const [[child, installation]] = bind.mock.calls;
    expect(installation).toBeUndefined();
    for (const op of ["read", "request"])
      expect(await probeRoom(child, { op, fields: ["weather"] })).toMatchObject({
        frame: { connected: false, permissions: {}, data: {} },
      });
    await expect(room.start({...plan, residence: "loft"}, 0)).rejects.toThrow("room start");
    const a = await world.openScene(join(root.path, "A"), { key: "A" }, first, retired);
    const b = await world.openScene(join(root.path, "B"), undefined, second, retired);
    expect(a.frame).toEqual({ world: "loft", saved: { key: "A" } });
    await a.send({ op: "sense", world: "gallery" });
    expect(first).toHaveBeenCalledWith({ world: "loft" });
    expect(second).not.toHaveBeenCalled();
    expect(await world.router.read("/world/gallery")).toEqual({ selected: false, opened: 0 });
    expect(await world.router.read("/world/loft")).toEqual({ selected: true, opened: 2 });
    await a.close();
    await expect(a.send({ op: "sense" })).rejects.toThrow("disconnected");
    await b.send({ op: "sense" });
    expect(second).toHaveBeenCalledOnce();
    expect(first).toHaveBeenCalledOnce();
  } finally { await Promise.all([room.dispose(), world.dispose()]); }
  expect(retired).toHaveBeenCalledOnce();
  expect(world.residence).toBeUndefined();
});

it("rejects concurrent World boot and drops pending calls on an unexpected exit, without retrying", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-failed-"));
  const world = new WorldProcess(), other = new WorldProcess();
  const {configPath} = ensureEmaGlobalConfig({dataRoot: root.path});
  const opts = { entry: worldEntry, configPath, dataRoot: root.path };
  try {
    const start = () => world.start({ ...opts, entries: [{...entry("web"), worldId:"wrong"}] }, {} as never)
      .catch((error: Error) => error.message);
    expect(await Promise.all([start(), start()])).toEqual([
      expect.stringContaining("Invalid installed World"), "World already started",
    ]);
    await other.start({ ...opts, entries: [entry("web")] }, {} as never);
    await expect(other.router.read("/world/web/exit")).rejects.toThrow(/disconnected/);
    expect(other.mounted.size).toBe(0);
    await other.releaseActor("example", "not-open");
    expect((await other.ownerRequest({ world: "web" }, new Request("http://localhost/"))).status).toBe(503);
    expect((await other.router.app.request("/world/web")).status).toBe(503);
  } finally { await Promise.all([world.dispose(), other.dispose()]); }
});

function roomPlan(cwd: string) {
  const args = [fileURLToPath(new URL("./fixtures/room.mjs", import.meta.url)), "0"];
  return {cwd, args, env: {ELECTRON_RUN_AS_NODE: "1"}, residence: homeWorld.worldId, reality: "paired"};
}

// The child can exchange IPC before replying to a probe.
async function probeRoom(child: ChildProcess, probe: object): Promise<{frame: unknown; parent?: number}> {
  const messages = on(child, "message", { close: ["exit"], signal: AbortSignal.timeout(3000) });
  child.send({probe});
  for await (const [reply] of messages) {
    if (reply.frame) return reply;
  }
  throw Error("no Room reply");
}

it("shares failed Room readiness through child exit, then starts one replacement without lending local grants", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-room-retry-"));
  const bindRoom = vi.fn<WorldProcess["bindRoom"]>();
  const resident = vi.fn(() => undefined), plan = roomPlan(root.path);
  const room = new RoomProcess({bindRoom, residence: homeWorld.worldId}, resident);
  const start = () => room.remote(plan, 0);
  let during!: Promise<void>;
  bindRoom.mockImplementationOnce(child => {
    child.once("exit", () => queueMicrotask(() => { during = start(); }));
    throw Error("bind failed");
  });
  try {
    await expect(room.remote({
      ...plan, args: [plan.args[0], "--host", "@actor"],
      env: {...plan.env, EMA_ROOM_LOCAL: "1", EMA_ROOM_ACTOR: "A"},
    }, 0)).rejects.toThrow("Room actor offline");
    expect(resident).not.toHaveBeenCalled();
    await expect(start()).rejects.toThrow("room start");
    await expect(during).rejects.toThrow("room start");
    await Promise.all([start(), start()]);
    await expect(room.start(plan, 0)).rejects.toThrow("room start");
    expect(bindRoom).toHaveBeenCalledTimes(2);
    expect(bindRoom).toHaveBeenLastCalledWith(expect.anything(), undefined, undefined);
  } finally { await room.dispose(); }
});

it("uses the same WorldAccess for a paired Room and the owner's real adapter", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-room-world-"));
  let open!: RoomLaunch;
  const release = vi.fn();
  const real = { worldId: "real", displayName: "Real", contributionId: "real", installation: "test-real",
    moduleUrl: new URL("../../ema-world-real/dist/index.js", import.meta.url).href };
  const { residence } = await import("../../ema-world-room-hd0/dist/index.js");
  const app = await startEma({
    dataRoot: root.path, worldEntry,
    installWorlds: async () => ({
      worlds: [homeWorld, entry("qqbot"), real],
      residence: { id: homeWorld.worldId, code: residence },
      rooms: [{ paired: true, bind(start) { open = start; return release; } }],
    }),
  });
  const world = app.worldClient;
  try {
    const bind = vi.spyOn(world, "bindRoom");
    expect([...world.mounted.keys()]).toEqual(["channel", "hd0", "qqbot", "real"]);
    const owner = await world.ownerRequest({ world: "real" }, new Request("http://localhost/configure", {
      method: "POST", headers: {"x-ema-reality": "owner", "content-type": "application/json"},
      body: JSON.stringify({zone: "UTC", mode: "manual", condition: "snow", temperature: 4, humidity: 65}),
    }));
    expect(owner.status).toBe(200);
    const {pid, parent} = await world.router.read<{pid: number; parent: number}>("/world/qqbot/status");
    await open(roomPlan(root.path), 0);
    expect(bind).toHaveBeenCalledTimes(1);
    const [[child]] = bind.mock.calls;
    expect(new Set([pid, parent, child.pid]).size).toBe(3);
    expect(parent).toBe(process.pid);
    const probe = (op = "read") => probeRoom(child, {op, fields: ["weather"], action: "allow", world: "other"});
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {}, data: {}}});
    expect(await probe("request")).toMatchObject({frame: {permissions: {weather: "pending"}}});
    const rules = await world.access.list();
    expect(rules).toMatchObject([{world: "hd0", provider: "real", scope: "weather", state: "pending"}]);
    await world.access.decide(rules[0].id, "allow");
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {weather: "granted"},
      data: {weather: {condition: "snow", source: "manual"}}}});
    await world.access.decide(rules[0].id, "revoke");
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {weather: "revoked"}, data: {}}});
    const closed = once(child, "exit");
    child.disconnect();
    await closed;
    expect(() => process.kill(child.pid!, 0)).toThrow();
    expect(await world.access.list()).toEqual([]);
    expect(await world.router.read("/world/qqbot/status")).toMatchObject({pid, parent});
    await app.stop();
    expect(() => process.kill(pid, 0)).toThrow();
    await expect(open(roomPlan(root.path), 0)).rejects.toThrow("room start");
  } finally { await app.stop(); }
  expect(release).toHaveBeenCalledOnce();
});

it("keeps independent clocks and returns one HD0 completion without a Room or actor tick", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-hd0-"));
  const world = new WorldProcess();
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  type Snapshot = {state: {habitat:{at:string}, dwelling: {current:{start:number; end:number}}}};
  const frames: object[] = [], offline = vi.fn();
  const home = join(root.path, "A");
  try {
    await world.start({ entry: worldEntry, configPath, dataRoot:root.path, residence: homeWorld.worldId, entries: [homeWorld] }, {} as never);
    const a = await world.openScene(home, undefined, f => frames.push(f), offline);
    await expect(world.openScene(home,undefined,()=>{},offline)).rejects.toThrow("busy");
    const b = await world.openScene(join(root.path, "B"), undefined, f => frames.push(f), offline);
    const move = {op:"perform", req:{action:"move",to:"desk",target:"desk",revision:0}, serial:0, key:3};
    expect((await a.send(move)).value).toMatchObject({
      stage:"completed", execution:{action:"move",stage:"applied",revision:1},
    });
    expect(await a.send(move)).toMatchObject({
      value:{ok:false,reason:"stale"}, frame:{events:[],state:{habitat:{at:"desk",revision:1}}},
    });
    const { value, frame } = await a.send({op:"perform", req:{action:"brew",target:"tea",revision:1}, serial:0, key:4});
    const {state} = frame as Snapshot;
    expect(value).toMatchObject({execution:{action:"brew",stage:"started",
      start:state.dwelling.current.start,until:state.dwelling.current.end}});
    expect(state.dwelling.current.end-state.dwelling.current.start).toBe(48);
    expect(state.habitat.at).toBe("desk");
    expect((await b.send({op:"sense"})).frame).toEqual(expect.objectContaining({state:(b.frame as Snapshot).state}));
    await a.close();
    await expect(a.send(move)).rejects.toThrow(/disconnected/);
    const end = Math.floor(Date.now()/1000)+2;
    Object.assign(state.dwelling.current, {start:end-48, end});
    const resumed = await world.openScene(home, state, f => frames.push(f), offline);
    await vi.waitFor(() => expect(frames).toHaveLength(1), {timeout: 4000});
    expect(frames[0]).toMatchObject({ state: { dwelling: {
      cups:[0,150], last:{id:"brew", key:4, status:"completed"},
    }}, events:[{id:"brew",key:4,start:end-48,end,at:end,status:"completed",origin:"timer"}] });
    expect((await resumed.send({op:"sense"})).frame).toMatchObject({events:[]});
    expect(frames).toHaveLength(1);
    await Promise.all([resumed.close(), b.close()]);
    expect(offline).not.toHaveBeenCalled();
  } finally { await world.dispose(); }
}, 10000);
