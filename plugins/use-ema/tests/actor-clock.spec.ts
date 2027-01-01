import { contact } from "../../ema-world-qqbot/src/contact.js";
const local=(world:string)=>world==="qqbot"?{contact}:undefined;
import { contextSink, createInbox } from "@prism-shadow/EverMemoryArchive/inbox/inbox-receipts";
import { contactFor } from "@prism-shadow/EverMemoryArchive/actors/shared-turn";
import { sharedRoute } from "@prism-shadow/ema-world/contact.js";
import { openTextWorld } from "@prism-shadow/EverMemoryArchive/actors/text-world";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { managedAt } from "./actor-tools.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hash } from "node:crypto";
import type { ActorBinding } from "@prism-shadow/ema-penguin/observation.js";
import { acquireRuntimeLease, readRuntimeCheckpoint } from "@prism-shadow/ema-penguin/runtime-lease.js";
import { startActor, type ActorPort } from "@prism-shadow/EverMemoryArchive/actors/actor-host";
import { actorFrame } from "@prism-shadow/ema-memory";
import { actorCurrent, ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import { HD0World } from "../../ema-world-room-hd0/runtime/world.mjs";
import { hd0, openScene, readEpisodes } from "./hd0.js";

const now = 1800000000;
let home: string, binding: ActorBinding;
let stop: (() => Promise<void>) | undefined;
let port: ActorPort, status: {attention:string; nextAt:number};
function frame() {
  const at = Date.now();
  return actorFrame(binding, at, undefined, undefined, undefined, {
    recorded: readEpisodes(home, binding, at),
  });
}
const decision = vi.fn(async (v:any) => {
  if((await v.room("inspect",{object:"tea"},()=>{})).verbs.includes("brew")) {
    expect(await v.room("brew",{},()=>{})).toMatchObject({stage:"started"});
    expect(port.body()).toMatchObject({current:{activity:"brew"}});
  }
  return {speech:""};
});
async function boot(decide: (view:any)=>Promise<object> = decision, seconds=600) {
  const actor = await startActor(home, {
    binding, observe: decide, active: () => true, report: update => {status=update;},
    fail(reason) { throw Error(reason); }, residence: hd0, idleUntil: now => now + seconds,
  });
  port=actor;
  stop=actor.close;
  return actor;
}
beforeEach(() => {
  vi.useFakeTimers({ now: now * 1000 });
  decision.mockClear();
  home = mkdtempSync(join(tmpdir(), "actor-clock-"));
  binding = { privateDir: home, directory: home, source: hash("sha256", home), persona: "iris",
    key: hash("sha256", home), space: "studio:chat", project: "default_project" };
});
afterEach(async () => {
  await stop?.();
  stop = undefined;
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});

it("a rejected stale command cannot consume the preceding physical receipt; a broken listener retires just its scene", async () => {
  const frames:unknown[]=[];
  const world=new HD0World(async (id,frame)=>{
    if (frame && id===2) throw Error("writer unavailable");
    frames.push([id,frame]);
  });
  const brew={op:"perform",req:{action:"brew",revision:0},serial:0,key:1,seconds:600};
  try {
    await world.request(1,{op:"open",home});
    await world.request(1,brew);
    vi.setSystemTime((now+49)*1000);
    const finished = {
      id:"brew",key:1,start:now,end:now+48,at:now+48,status:"completed",origin:"timer",
    };
    // An ordinary refusal returns the preceding completion with its frame.
    expect(await world.request(1,brew)).toMatchObject({value:{ok:false,reason:"stale"},frame:{events:[finished]}});
    expect(frames).toEqual([]);
    // A throwing command has no response frame: publish the completion once.
    await world.request(3,{op:"open",home:join(home,"three")});
    await world.request(3,brew);
    vi.setSystemTime((now+98)*1000);
    await expect(world.request(3,{op:"unknown"})).rejects.toThrow("unknown HD0 operation");
    expect(frames).toMatchObject([[3,{events:[{...finished,start:now+49,end:now+97,at:now+97}]}]]);
    await world.request(2,{op:"open",home:join(home,"two")});
    await world.request(2,brew);
    await vi.advanceTimersByTimeAsync(49000);
    expect(frames[1]).toEqual([2,null]);
    await expect(world.request(2,{op:"sense"})).rejects.toThrow(/disconnected/);
    expect((await world.request(1,{op:"sense"})).frame).toMatchObject({events:[]});
    expect(frames).toHaveLength(2);
  } finally { world.dispose(); }
});

it("resuming a finished lease yields one receipt and no extra decision before the next alarm", async () => {
  await boot();
  await vi.advanceTimersByTimeAsync(6000);
  expect(port.body()).toMatchObject({current:{activity:"brew"}});
  expect(frame().recorded).toBeUndefined();
  await stop!();
  await boot();
  await vi.advanceTimersByTimeAsync(47000);
  await stop!();
  expect(readRuntimeCheckpoint(home)).toMatchObject({dwelling:{cups:[0,150]}});
  const resumed = await boot();
  await vi.advanceTimersByTimeAsync(11000);
  expect(frame().recorded?.events.map(e => e.action)).toEqual(["brew"]);
  expect(actorCurrent(binding, Date.now(), resumed.body())?.place).toBe("table");
  expect(decision).toHaveBeenCalledTimes(1);
  expect(status.nextAt).toBe(now + 65);
  await vi.advanceTimersByTimeAsync(2000);
  expect(decision).toHaveBeenCalledTimes(2);
  await stop!();
  expect(readRuntimeCheckpoint(home)).toMatchObject({dwelling:{current:null}});
});

it("keeps one actor clock and the original notebook across a change of residence",()=>{
  function sql(command: string) {
    const db = new DatabaseSync(join(home, "writer.sqlite"));
    try { db.exec(command); } finally { db.close(); }
  }
  const scene={habitat:{at:"desk"},bookmarks:{novel:{at:32}}};
  const visit=(name:string|null,run:(writer:ReturnType<typeof acquireRuntimeLease>)=>void)=>{
    const writer=acquireRuntimeLease(home, undefined, name);
    try { run(writer); } finally { writer.close(); }
  };
  visit("hd0",w=>w.commit(scene,{next:1,memo:"old note"}));
  sql("CREATE TRIGGER no_world BEFORE UPDATE OF world ON checkpoint BEGIN SELECT RAISE(ABORT,'world touched'); END;");
  visit(null,w=>{
    expect(w.read()).toEqual({next:1,pending:false,errors:0});
    w.commit(undefined,{next:2,pending:true,memory:"rain"});
  });
  sql("DROP TRIGGER no_world");
  visit("garden",w=>{
    expect(w.world).toBeUndefined();
    expect(w.read()).toEqual({next:2,pending:true,errors:0,memory:"rain"});
    w.commit({pot:{water:4}},{next:3,memory:"sun"},{memo:"garden note"});
  });
  visit("hd0",w=>{
    expect(w.world).toEqual(scene);
    expect(w.read()).toMatchObject({next:3,memory:"sun",memo:"old note"});
    w.commit({...scene,habitat:{at:"shelf"}},{next:4},{});
  });
  expect(readRuntimeCheckpoint(home, undefined, "garden")).toMatchObject({next:4,pot:{water:4},memo:"garden note"});
});

it("does not reuse a receipt id from a previously managed writer or reset a missing checkpoint", async () => {
  const scene = await openScene(home, undefined, vi.fn(), vi.fn());
  const {habitat, dwelling} = (scene.frame as {state:{habitat:object; dwelling:object}}).state;
  await scene.close();
  const job = { id: "brew", start: now - 60, end: now - 12, key: 3 };
  const writer = join(home, "writer.sqlite");
  writeFileSync(writer, "", { mode: 0o600 });
  writeFileSync(join(home, "resume.json"), JSON.stringify({
    habitat:{...habitat, revision:2}, dwelling:{...dwelling, current:job},
    next:now+900, pending:false, activity:"resting", history:[], errors:0,
  }), { mode:0o600 });
  const legacy = join(home, "continuous-life.json");
  writeFileSync(legacy, JSON.stringify({ v: 1, actor: "iris", space: binding.space,
    source: binding.source, asOf: now * 1000, truncated: false, events: [
      { id: "life:2", world: "life", startedAt: (now - 100) * 1000, at: (now - 90) * 1000,
        action: "move", outcome: "completed", participant: "self" },
    ] }), { mode: 0o600 });
  await boot();
  await stop!();
  stop = undefined;
  rmSync(legacy, {force:true});
  const receipts = () => frame().recorded?.events.map(e => e.id);
  expect(receipts()).toEqual(["life:2", "hd0:3"]);
  unlinkSync(writer);
  await expect(boot()).rejects.toThrow("storage");
  expect(receipts()).toEqual(["life:2", "hd0:3"]);
  expect(decision).not.toHaveBeenCalled();
});

it("rejects a late answer even after a new owner takes over; an interrupted turn is not replayed", async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof decision>>>();
  await boot(async v => {
    const answer=await pending.promise;
    expect(await v.room("brew",{},()=>{})).toMatchObject({stage:"rejected",reason:"expired"});
    return answer;
  });
  await vi.advanceTimersByTimeAsync(5000);
  expect(status.attention).toBe("deciding");
  const closing = stop!();
  await expect(boot()).rejects.toThrow("busy");
  pending.resolve({speech:""});
  await closing;
  expect(readRuntimeCheckpoint(home)?.pending).toBe(true);
  await boot();
  await vi.advanceTimersByTimeAsync(299000);
  expect(decision).not.toHaveBeenCalled();
  await stop!();
  expect(frame().recorded).toBeUndefined();
  expect(readRuntimeCheckpoint(home)).toMatchObject({dwelling:{current:null},next:now+305});
});

it("holds a due quiet turn behind an inbound message and consumes only live cues", async () => {
  const calls:any[]=[];
  const directory=join(home,"iris"), spaces=join(home,"spaces"), key=hash("sha256", directory);
  const privateDir=join(spaces,key);
  mkdirSync(directory);
  mkdirSync(privateDir,{recursive:true,mode:0o700});
  binding={...binding,key,directory,privateDir};
  const grant={v:1,actor:"iris",key,project:binding.project,space:binding.space,source:binding.source};
  const save=(name:string,obj:object)=>writeFileSync(join(privateDir,name+".json"),JSON.stringify(obj),{mode:0o600});
  save("grant",grant);
  const channel="qqbot:group:pair", world="qqbot";
  const latestCfg:any={personasDir:home,activities:{personas:{iris:{world,channelId:channel,allowRouteDrift:false}}},
    world:{dataDir:".",bindings:{qqbot:"iris"},sections:{qqbot:{app_id:"app",default_persona:"iris",observer_groups:["group"],
      observer_group_map:{pair:"group"},observer_user_map:{official:"101"},observer_bot_user_id:"202"}}}};
  const resolve=()=>({personaId:"iris",latestCfg});
  const actor=await boot(async (q:any)=>{
    calls.push(q);
    q.submitted();
    await q.room("rest",{},()=>{});
    return {speech:""};
  },60);
  const actors={local,status:()=>({state:"online" as const}),managed:managedAt(spaces),port:()=>actor};
  const sink=contextSink(world,resolve,home,new ContextPerception(),actors);
  const signal={channel,sender:"obs:101",reason:"reply-unavailable" as const};
  expect(sink(signal)).toBeUndefined();
  const route=sharedRoute(contactFor(world,channel,"iris",latestCfg,actors)!);
  save("shared-access",{...grant,route,since:Date.now()-5000});
  expect(sink({...signal,sender:"obs:stranger"})).toBeUndefined();
  expect(sink(signal)).toBeDefined(); // becomes ineligible when the person is re-bound below
  save("shared-access",{...grant,route,since:Date.now()-1000});
  sink(signal)!.supersede();
  sink(signal)!.release!();
  expect(sink(signal)).toBeDefined();
  const inbox=createInbox(home,actors);
  const stage=(stage:"queued"|"submitted"|"done")=>inbox.record({stage,ref:"in",at:Date.now(),
    actor:"iris",basis:"contact",mode:"prompt",queued:now*1000,count:1});
  stage("queued");
  await vi.advanceTimersByTimeAsync(5100);
  stage("submitted");
  await vi.advanceTimersByTimeAsync(500);
  expect(calls).toHaveLength(0);
  stage("done");
  await vi.advanceTimersByTimeAsync(2);
  expect(calls[0]?.facts.heard).toEqual({qqbot:1});
  expect(JSON.stringify(calls[0])).not.toMatch(/obs:101|qqbot:group:pair|official/);
  expect(calls[0].recipient).toBeUndefined();
  await vi.advanceTimersByTimeAsync(status.nextAt*1000-Date.now()+1);
  expect(calls).toHaveLength(2);
  expect(calls[1].facts.heard).toBeUndefined();
  await stop!();
  expect(JSON.stringify(readRuntimeCheckpoint(home))).not.toContain("heard");
});

it.each([false,true])("a text turn acts once in the same HD0 archive without a visit (lost ACK: %s)", async lost => {
  const privateDir=join(home,"spaces",binding.key);
  mkdirSync(privateDir,{recursive:true,mode:0o700});
  binding={...binding,privateDir};
  const actor=await boot();
  // A text session cannot spend a visitor's object permission.
  expect(await actor.world({op:"use",skill:"brew",revision:0,serial:0})).toEqual({ok:false,reason:"unbound"});
  expect(await actor.world({op:"world.view",action:"brew"})).toMatchObject({ok:false,reason:"invalid"});
  const text=await openTextWorld(home,binding.project,"msg-1",()=>actor);
  expect(text?.frame).not.toHaveProperty("offers");
  const send=actor.world;
  const calls=vi.spyOn(actor,"world");
  if(lost) calls.mockImplementationOnce(async request=>{await send(request); throw Error("lost ACK");});
  const first=await text?.room("brew",{object:"tea"},()=>{});
  expect(first).toMatchObject(lost ? {stage:"failed",reason:"unconfirmed"} : {id:"brew.tea",stage:"started"});
  expect(await text?.room("brew",{},()=>{})).toMatchObject({stage:"rejected"});
  expect(text?.receipt).toEqual(first);
  expect(calls).toHaveBeenCalledOnce();
  expect(actor.body()).toMatchObject({current:{activity:"brew"}});
  await vi.advanceTimersByTimeAsync(47000);
  expect(actor.body()).toMatchObject({current:{activity:"brew"}});
  expect(decision).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1002);
  await stop!();
  expect(readRuntimeCheckpoint(home)).toMatchObject({dwelling:{cups:[0,150]}});
  expect(decision).toHaveBeenCalledTimes(1);
});

it.each([
  { name: "allows successive World commands inside one task without replaying an earlier operation", lost: false },
  { name: "a lost response after a World acknowledgement does not undo or reissue it", lost: true },
])("$name", async ({ lost }) => {
  const stages: string[] = [];
  const decide = vi.fn(async (view: any) => {
    if (!lost) {
      const moved = { id: "move.desk", stage: "completed" };
      expect(await view.room("move",{object:"desk"},()=>{})).toEqual(moved);
      expect(port.body()).toMatchObject({current:{place:"desk"}});
      const current = await view.room("inspect",{object:"tea"},()=>{});
      expect(current.receipt).toEqual(moved);
      expect(current.verbs).toContain("brew");
      expect(await view.room("move",{object:"desk"},()=>{})).toMatchObject({ stage: "rejected" });
    }
    const receipt = await view.room("brew",{},()=>{});
    stages.push(receipt.stage);
    if (lost) throw Error("lost SSE");
    expect(receipt).toEqual({ id: "brew", stage: "started" });
    expect(port.body()).toMatchObject({current:{activity:"brew"}});
    return { speech: "" };
  });
  await boot(decide);
  await vi.advanceTimersByTimeAsync(6000);
  expect(decide).toHaveBeenCalledOnce();
  expect(stages).toEqual(["started"]);
  expect(port.body()).toMatchObject({current:{activity:"brew"}});
  await vi.advanceTimersByTimeAsync(48000);
  await stop!();
  expect(readRuntimeCheckpoint(home)).toMatchObject({outcome:"brew",errors:0,dwelling:{cups:[0,150]}});
  expect(frame().recorded?.events.map(e => e.action)).toEqual(lost ? ["brew"] : ["move", "brew"]);
  expect(decide).toHaveBeenCalledOnce();
  expect(stages).toEqual(["started"]);
});
