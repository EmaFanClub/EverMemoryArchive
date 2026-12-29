import { expect, it, vi } from "vitest";
import { startActor } from "../../ema/runtime/actor/managed.mjs";
import { mkdtempDisposableSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { acquireArchiveWriter, actorDigest, ensureEmaGlobalConfig, type EmaInput } from "@prism-shadow/EverMemoryArchive";
import { WorldProcess } from "../src/world-client.js";
import { RoomProcess } from "../src/children.js";
import type { CompanionRuntime } from "../src/services/companion-runtime.js";

const entry = (id: string) => ({
  worldId: id, displayName: id, contributionId: id,
  moduleUrl: new URL("./fixtures/" + id + ".mjs", import.meta.url).href,
});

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
    await world.start({ dataRoot: root.path, configPath, entries: [entry("qqbot"),entry("web")] }, host as unknown as CompanionRuntime);
    const { pid, parent } = await world.router.read<{pid: number; parent: number}>("/world/qqbot/status");
    expect(parent).toBe(process.pid);
    expect(pid).not.toBe(parent);
    expect(await world.router.read("/world/memory/fixture")).toEqual({ pid: parent });
    expect(await world.router.read("/world/qqbot/incoming")).toMatchObject({
      accepted: true, unmapped: false,
      reply: { replyText: String(pid), handledByAgent: true }, media: { updatedInPlace: true },
    });
    expect(media).toHaveBeenCalledTimes(1);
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

it("rejects concurrent World boot and drops pending calls on an unexpected exit, without retrying", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-failed-"));
  const world = new WorldProcess(), other = new WorldProcess();
  const {configPath} = ensureEmaGlobalConfig({dataRoot: root.path});
  const opts = { configPath, dataRoot: root.path };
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
  return {cwd, args, env: {ELECTRON_RUN_AS_NODE: "1"}, reality: "paired"};
}

it("shares failed Room readiness through child exit, then starts one replacement", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-room-retry-"));
  const bindRoom = vi.fn<WorldProcess["bindRoom"]>();
  const room = new RoomProcess({bindRoom});
  const start = () => room.start(roomPlan(root.path), 0);
  let during!: Promise<void>;
  bindRoom.mockImplementationOnce(child => {
    child.once("exit", () => queueMicrotask(() => { during = start(); }));
    throw Error("bind failed");
  });
  try {
    await expect(start()).rejects.toThrow("room start");
    await expect(during).rejects.toThrow("room start");
    await Promise.all([start(), start()]);
    expect(bindRoom).toHaveBeenCalledTimes(2);
  } finally { await room.dispose(); }
});

it("uses the same WorldAccess for a paired Room and the owner's real adapter", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-room-world-"));
  const world = new WorldProcess(), room = new RoomProcess(world);
  const bind = vi.spyOn(world, "bindRoom");
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  const real = { worldId: "real", displayName: "Real", contributionId: "real", installation: "test-real",
    moduleUrl: new URL("../../ema-real-world/dist/index.js", import.meta.url).href };
  try {
    await world.start({ configPath, dataRoot: root.path, entries: [entry("qqbot"), real] }, {} as never);
    expect([...world.mounted.keys()]).toEqual(["channel", "hd0", "qqbot", "real"]);
    const owner = await world.ownerRequest({ world: "real" }, new Request("http://localhost/configure", {
      method: "POST", headers: {"x-ema-reality": "owner", "content-type": "application/json"},
      body: JSON.stringify({zone: "UTC", mode: "manual", condition: "snow", temperature: 4, humidity: 65}),
    }));
    expect(owner.status).toBe(200);
    const {pid, parent} = await world.router.read<{pid: number; parent: number}>("/world/qqbot/status");
    await room.start(roomPlan(root.path), 0);
    expect(bind).toHaveBeenCalledTimes(1);
    const [[child]] = bind.mock.calls;
    expect(new Set([pid, parent, child.pid]).size).toBe(3);
    expect(parent).toBe(process.pid);
    const probe = (op = "read") => new Promise(resolve => {
      function receive(message: {frame?: unknown; parent?: number}) {
        if (!message.frame) return;
        child.off("message", receive);
        resolve(message);
      }
      child.on("message", receive);
      child.send({probe: {op, fields: ["weather"], action: "allow", world: "other"}});
    });
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {}, data: {}}});
    expect(await probe("request")).toMatchObject({frame: {permissions: {weather: "pending"}}});
    const rules = await world.access.list();
    expect(rules).toMatchObject([{world: "hd0", provider: "real", scope: "weather", state: "pending"}]);
    await world.access.decide(rules[0].id, "allow");
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {weather: "granted"},
      data: {weather: {condition: "snow", source: "manual"}}}});
    await world.access.decide(rules[0].id, "revoke");
    expect(await probe()).toEqual({parent, frame: {connected: true, permissions: {weather: "revoked"}, data: {}}});
    child.removeAllListeners("disconnect"); // Windows may report only exit.
    await room.dispose();
    expect(() => process.kill(child.pid!, 0)).toThrow();
    expect(await world.access.list()).toEqual([]);
    expect(await world.router.read("/world/qqbot/status")).toMatchObject({pid, parent});
    await world.dispose();
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { await Promise.all([room.dispose(), world.dispose()]); }
});

it("keeps independent clocks and returns one HD0 completion without a Room or actor tick", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "ema-hd0-"));
  const world = new WorldProcess();
  const { configPath } = ensureEmaGlobalConfig({ dataRoot: root.path });
  type Snapshot = {state: {habitat:{at:string}, dwelling: {current:{start:number; end:number}}}};
  const frames: object[] = [], offline = vi.fn();
  const home = join(root.path, "A");
  try {
    await world.start({ configPath, dataRoot:root.path, entries: [] }, {} as never);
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

it("routes a paired Room's first sip to the same actor without a second near or a polling job", async () => {
  using root=mkdtempDisposableSync(join(tmpdir(),"ema-attend-"));
  const world=new WorldProcess();
  const {configPath}=ensureEmaGlobalConfig({dataRoot:root.path});
  const home=join(root.path,"actor"), source=actorDigest(home);
  const directory=join(root.path,"personas","iris"), key=actorDigest(directory), privateDir=join(root.path,"spaces",key);
  mkdirSync(privateDir,{recursive:true,mode:0o700});
  const binding={directory,privateDir,project:"default_project",space:"studio:chat",source,key,persona:"iris"};
  const brain=vi.fn(async (_:any)=>({speech:""}));
  const fail=vi.fn();
  const boot=()=>startActor(home,binding,brain,()=>true,()=>{},fail,world.openScene);
  let actor: Awaited<ReturnType<typeof boot>>;
  const room=new RoomProcess(world,id=>id==="iris" ? actor : undefined);
  const bind=vi.spyOn(world,"bindRoom");
  try {
    await world.start({configPath,dataRoot:root.path,entries:[]},{} as never);
    // Reopen a resident who has independently chosen a quiet half-hour.
    const next=Math.floor(Date.now()/1000)+1800;
    const writer=acquireArchiveWriter(home,source);
    try {
      const previous=await world.openScene(home,undefined,vi.fn(),fail);
      try { writer.commit((previous.frame as {state:Record<string,unknown>}).state, {next}); }
      finally { await previous.close(); }
    } finally { writer.close(); }
    actor=await boot();
    const args=[fileURLToPath(new URL("./fixtures/actor-room.mjs",import.meta.url)),"--host","@actor"];
    const env={ELECTRON_RUN_AS_NODE:"1",EMA_ROOM_LOCAL:"1",EMA_ROOM_ACTOR:"iris"};
    await room.start({args,env,cwd:root.path},0);
    const [[child]]=bind.mock.calls;
    const send=(probe:object)=>new Promise<any>((done,reject)=>{
      function receive(packet:{frame?:unknown}) {
        if (!packet.frame) return;
        child.off("message",receive);
        clearTimeout(timer);
        done(packet.frame);
      }
      const timer=setTimeout(()=>reject(Error("no Room projection")),3000);
      child.on("message",receive);
      child.send({probe});
    });
    await vi.waitFor(async()=>expect(await send({op:"read"})).toMatchObject({status:"ready"}),{timeout:3000});
    expect(await send({op:"seated",kind:"tea",seat:"sofaInner"})).toMatchObject({ok:true});
    const here={cue:"near",ambient:true,visitor:{seat:"away",activity:"free"}};
    const near=await send({op:"near",...here});
    expect(near).toMatchObject({ok:true,witness:expect.anything()});
    expect(await send({op:"serve",skill:"drink",...here,witness:near.witness})).toMatchObject({ok:true});
    expect(brain).not.toHaveBeenCalled();
    await vi.waitFor(()=>expect(brain).toHaveBeenCalledTimes(1),{timeout:5000});
    expect(brain.mock.calls[0][0]).toMatchObject({event:"presence",facts:{company:"near",visitor:here.visitor,
      nearbyChanges:[{object:"tea",via:["delivery"]}]}});
    const frame=await send({op:"read"});
    expect(frame).toMatchObject({status:"ready",timing:{next}});
    expect(JSON.stringify(frame)).not.toMatch(/associationBook|handoffs|observed|onMind/);
    await room.dispose();
    expect((await actor.world({op:"world.view"})).ok).toBe(true);
    expect(fail).not.toHaveBeenCalled();
  } finally {await room.dispose();await actor?.close();await world.dispose();}
},15000);
