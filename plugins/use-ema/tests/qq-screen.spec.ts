import { contact } from "../../ema-world-qqbot/src/contact.js";
const local=(world:string)=>world==="qqbot"?{contact}:undefined;
import { expect, it, onTestFinished, vi } from "vitest";
import { tmpdir } from "node:os";
import { routePin } from "../../ema-world-qqbot/src/pin.ts";
import { join } from "node:path";
import { managedAt } from "./actor-tools.js";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { hash } from "node:crypto";
import { startActor, type ActorPort } from "@prism-shadow/EverMemoryArchive/actors/actor-host";
import { sharedRoute } from "@prism-shadow/ema-world/contact.js";
import { actorBinding } from "@prism-shadow/EverMemoryArchive/actors/actor-binding";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput, ResponseAction } from "@prism-shadow/ema-world/interfaces.js";
import { hd0 } from "./hd0.js";
import { responseAccess } from "@prism-shadow/EverMemoryArchive/inbox/inbox-receipts";
import { readQQScreen } from "@prism-shadow/EverMemoryArchive/inbox/qq-screen";
import { contactFor } from "@prism-shadow/EverMemoryArchive/actors/shared-turn";

const id = "offline", channel = "qqbot:group:groupLink";
function config(personasDir:string) {
  return {
    personasDir,
    activities: { personas: { [id]: { world: "qqbot", channelId: channel, allowRouteDrift: false } } },
    world: { dataDir: ".", bindings: { qqbot: id }, sections: { qqbot: {
      app_id: "example", default_persona: id, observer_bot_user_id: "202",
      observer_groups: ["group"], observer_group_map: { groupLink: "group" }, observer_user_map: { official: "101" },
    } } },
  } as unknown as EmaGlobalConfig;
}

// One real managed actor and HD0 scene. Only the clock, inbound messages and QQ replies are synthetic.
async function managed(sleep=false){
  vi.useFakeTimers({now:1800000000000});
  const dir=mkdtempSync(join(tmpdir(),"ema-qq-"));
  let close:(()=>Promise<void>)|undefined;
  onTestFinished(async()=>{
    try { await close?.(); }
    finally { vi.useRealTimers(); rmSync(dir,{recursive:true,force:true}); }
  });
  const role=join(dir,id), root=join(dir,"spaces"), key=hash("sha256", role), space=join(root,key);
  const cfg=config(dir), since=Date.now()-5000, home=join(dir,"state");
  const grant={v:1,key,actor:id,project:"default_project",space:"studio:chat",source:hash("sha256", home)};
  mkdirSync(role);
  mkdirSync(home,{mode:0o700});
  mkdirSync(space,{recursive:true,mode:0o700});
  const shared=join(space,"shared-access.json");
  const route=sharedRoute(contactFor("qqbot",channel,id,cfg,{local})!);
  const pair=(at=since)=>writeFileSync(shared,JSON.stringify({...grant,route,since:at}),{mode:0o600});
  writeFileSync(join(space,"grant.json"),JSON.stringify(grant),{mode:0o600});
  pair();
  const binding=actorBinding(role,grant.project,grant.space,root)!;
  const actor=await startActor(home,{
    binding, active:()=>true, residence:hd0, idleUntil:at=>at+600,
    async observe(view) {
      if (sleep) await view.room!("sleep", {}, () => {});
      return {};
    },
    fail(reason) { throw Error(reason); },
  });
  close=actor.close;
  let current:ActorPort|undefined=actor;
  const replace=(port?:ActorPort)=>{current=port;};
  const actors={local,status:()=>({state:"online" as const}), managed:managedAt(root),
    port:(name:string)=>name===id?current:undefined};
  const access=responseAccess(()=>({personaId:id,latestCfg:cfg}),dir,actors);
  const peer:EmaInput={id:"fake-input",world:"qqbot",partId:channel,
    sender:{id:"official",name:"Fixture"},content:"花开了吗？",timestamp:Date.now()};
  const start=(phone:()=>void=()=>{})=>access.begin(id,[peer],phone);
  return {actors,actor,replace,cfg,shared,pair,since,access,peer,start,gate:access.bind("qqbot")};
}

it("reuses the live QQ device or the first World offer without requiring an actor choice",async()=>{
  const {actor,replace,gate,start}=await managed();
  const begin=Date.now()-1000,phases:string[]=[];
  let offers:{media:readonly string[];device?:object};
  // Isolate the ordering policy: the live HD0 scene itself always lists phone first.
  replace({...actor,body:()=>Object.assign({},actor.body(),offers),async world(request){
    const {via,phase}=(request as {session:{via:string;phase:string}}).session;
    const device={world:"qqbot",via,phase,begin,until:begin+33000};
    phases.push(via+":"+phase);
    offers={media:[],device};
    return {ok:true,delay:0,device};
  }});
  const held={world:"qqbot",via:"computer",phase:"posted",begin,until:begin+26000};
  for(const [media,device,expected] of [
    [["phone","computer"],undefined,"phone"],
    [["computer","phone"],undefined,"computer"],
    [["phone","computer"],held,"computer"],
    [["phone"],held,"phone"],
    [["phone","computer"],{...held,until:begin+1},"phone"],
  ] as const){
    offers={media,device};
    const turn=start();
    expect(turn.canReply).toBe(true);
    expect(turn.hint).not.toMatch(/via|phone|computer|QQ 设备|mcp__ema/);
    const action=await gate.prepare(channel,true);
    expect(gate.available(channel)&&action.valid()).toBe(true);
    expect(phases).toEqual([expected+":opening",expected+":active"]);
    await action.posted();
    expect(phases.pop()).toBe(expected+":posted");
    phases.length=0;
    turn.close();
    expect(action.valid()).toBe(false);
  }
  offers={media:["phone"]};
  const turn=start();
  await expect(gate.prepare(channel,false)).rejects.toThrow("open window");
  await expect(gate.prepare(channel,true,"computer")).rejects.toThrow("No available reply device");
  offers={media:[],device:held};
  await expect(gate.prepare(channel,true)).rejects.toThrow("No available reply device");
  turn.close();
  const busy=start();
  expect(busy.canReply).toBe(false);
  await expect(gate.prepare(channel,true)).rejects.toThrow("No available reply device");
  expect(phases).toEqual([]);
  busy.close();
});

it("requires the same active device, grant and port throughout a QQ screen read",async()=>{
  const {actor,actors,cfg,gate,start,replace,shared}=await managed();
  const begin=Date.now(),turn=start();
  const pending=gate.prepare(channel,true,"phone");
  await vi.advanceTimersByTimeAsync(1200);
  expect((await pending).valid()).toBe(true);
  const live={configured:true,gatewayState:"ready",appId:"example",defaultPersona:id};
  const page={world:"qqbot",channelId:channel,items:[]};
  const read=vi.fn(async (uri:string)=>uri.endsWith("/status")?live:page);
  const input={id,via:"phone",begin,pin:routePin(id,"example",channel,"group")};
  const screen=()=>readQQScreen(()=>cfg,input,read,actors);
  expect(await readQQScreen(()=>cfg,{...input,pin:"wrong"},read,actors)).toEqual({ok:false});
  expect(await readQQScreen(()=>cfg,input,read)).toEqual({ok:false});
  for(const port of [undefined,{...actor,source:"wrong"},{...actor,directory:"wrong"},
    {...actor,key:"wrong"},{...actor,body:()=>Object.assign({},actor.body(),{actor:"other"})}]){
    replace(port);
    expect(await screen()).toEqual({ok:false});
  }
  replace(actor);
  expect(read).not.toHaveBeenCalled();
  expect(await screen()).toEqual({ok:true,via:"phone",begin,rows:[]});
  expect(read.mock.calls.map(([path])=>path)).toEqual(["/world/qqbot/status","/world/qqbot/channels/"+encodeURIComponent(channel)+"/items?limit=30"]);
  live.appId="other";
  expect(await screen()).toEqual({ok:false});
  live.appId="example";
  read.mockImplementationOnce(async()=>{unlinkSync(shared);return live;});
  expect(await screen()).toEqual({ok:false});
  expect(read).toHaveBeenCalledTimes(4);
  turn.close();
});

it("reads the bound QQ conversation only on the acknowledged physical device",async()=>{
  const {actor,actors,cfg,shared,since,access,peer,gate,replace,pair}=await managed();
  let frame:object|null=null;
  const unwatch=actor.watch(value=>{frame=value;});
  expect(actor.body()).toMatchObject({current:{place:"sofaWindow"}});
  const phone = vi.fn();
  const mixed = access.begin(id, [peer,{...peer,sender:{id:"unbound",name:"stranger"}}], phone);
  expect(mixed.hint).toBe("");
  expect(access.begin(id,[{...peer,metadata:{targetPersona:"other"}}],phone).hint).toBe("");
  expect(access.begin(id,[{...peer,partId:"qqbot:group:elsewhere"}],phone).hint).toBe("");
  const turn = access.begin(id, [peer], phone);
  expect(turn.hint).toContain("正在休息");
  expect(turn.hint).toContain("不是镜头画面");
  expect(turn.hint).not.toMatch(/sofaWindow|沙发|Synthetic|Fixture|花开了吗/);
  expect(turn.canReply).toBe(true);
  expect(turn.hint).not.toMatch(/via|phone|computer|QQ 设备|mcp__ema/);
  const begin=Date.now(),pending=gate.prepare(channel,true,"computer");
  await vi.advanceTimersByTimeAsync(2999);
  expect(actor.body()).toMatchObject({current:{place:"sofaWindow"},
    device:{world:"qqbot",via:"computer",phase:"opening",begin}});
  await vi.advanceTimersByTimeAsync(21);
  const lease=await pending;
  expect(lease.valid()).toBe(true);
  expect(actor.body()).toMatchObject({current:{place:"desk"}});
  expect(frame).toMatchObject({home:{device:{world:"qqbot",via:"computer",phase:"active",begin}}});
  await lease.posted();
  turn.close();
  expect(lease.valid()).toBe(false);
  expect(phone).not.toHaveBeenCalled();
  const {device}=actor.body() as {device:{until:number}};
  expect(frame).toMatchObject({home:{device}});
  expect(device).toMatchObject({begin,phase:"posted"});
  unwatch();

  const own: EmaInput = { ...peer, id: "fake-ack", sender: { id: "bot:example", name: "Fixture" },
    metadata: { direction: "outbound" }, timestamp: Date.now(), content: "开了一朵。" };
  const request = { id, via: "computer" as const, begin };
  const items: EmaInput[] = [
    own, { ...own, id: "draft", metadata: { direction: "outbound", draft: true } },
    { ...peer, id: "expired", timestamp: since - 1 }, { ...peer, id: "wrong-channel", partId: channel + "-other" },
    { ...peer, id: "unbound", sender: { id: "stranger", name: "Fixture" } },
    { ...own, id: "echo", metadata: {} }, { ...peer, id: "recalled", metadata: { recalled: true } },
    peer, peer,
  ];
  const live = { configured:true, gatewayState:"ready", defaultPersona:id, appId:"example" };
  const read = vi.fn(async (uri: string) => uri.endsWith("/status") ? live : { world: "qqbot", channelId: channel, items });
  expect(await readQQScreen(()=>cfg, request, read, actors)).toEqual({
    ok: true, via: "computer", begin, rows: [
      { side: "peer", at: peer.timestamp, text: peer.content },
      { side: "self", at: own.timestamp, text: own.content },
    ],
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[1][0]).toBe("/world/qqbot/channels/" + encodeURIComponent(channel) + "/items?limit=30");
  expect(await readQQScreen(()=>cfg, { ...request, via: "phone" }, read, actors)).toEqual({ ok: false });
  expect(await readQQScreen(()=>cfg, { ...request, begin: begin - 1 }, read, actors)).toEqual({ ok: false });
  expect(await readQQScreen(()=>cfg, { ...request, channel }, read, actors)).toEqual({ ok: false });
  // A changed writer, pairing or expired device invalidates even fetched rows.
  for(const change of [()=>replace({...actor}),()=>pair(since+1),()=>unlinkSync(shared),
    ()=>vi.setSystemTime(device.until)]){
    replace(actor);
    pair();
    const itemsRead=vi.fn(async (uri:string)=>{
      if(uri.endsWith("/status"))return live;
      change();
      return {world:"qqbot",channelId:channel,items};
    });
    expect(await readQQScreen(()=>cfg,request,itemsRead,actors)).toEqual({ok:false});
    expect(itemsRead).toHaveBeenCalledTimes(2);
  }
  expect(await readQQScreen(()=>cfg,request,read,actors)).toEqual({ok:false});
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(["replace","revoke","re-pair"])("loses the device while opening: %s",async change=>{
  const {actor,start,gate,replace,shared,pair,since}=await managed();
  const turn=start();
  const pending=expect(gate.prepare(channel,true,"phone")).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(10);
  expect(actor.body()).toMatchObject({device:{phase:"opening"}});
  if(change==="replace")replace({...actor});
  else if(change==="revoke")unlinkSync(shared);
  else pair(since+1);
  await vi.advanceTimersByTimeAsync(1200);
  await pending;
  expect(actor.body()).not.toMatchObject({device:{phase:"active"}});
  turn.close();
});

it("only the current bedside pickup can acknowledge a reply",async()=>{
  const {actor,start,gate}=await managed(true);
  await vi.advanceTimersByTimeAsync(6000);
  expect(actor.body()).toMatchObject({current:{activity:"sleep"}});
  const phone=vi.fn(),turn=start(phone);
  await expect(gate.prepare(channel,true,"computer")).rejects.toThrow();
  await expect(gate.prepare(channel,false)).rejects.toThrow();
  const pickup=gate.prepare(channel,true);
  await vi.advanceTimersByTimeAsync(2349);
  expect(phone).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  const first=await pickup;
  expect(first.valid()).toBe(true);
  const second=await gate.prepare(channel,true);
  expect(phone).toHaveBeenCalledTimes(1);
  expect(first.valid()).toBe(false);
  await first.posted();
  expect(actor.body()).toMatchObject({current:{glance:{posted:0}}});
  expect(second.valid()).toBe(true);
  await second.posted();
  expect(actor.body()).toMatchObject({current:{glance:{posted:Date.now()}}});
  turn.close();
  expect(gate.available(channel)).toBe(false);
  const next=start();
  expect(next.hint).toContain("刚才的回复已发出");
  next.close();
  await vi.advanceTimersByTimeAsync(26000);
  expect(actor.body()).toMatchObject({current:{activity:"sleep"}});
});

it("releases an unfinished reply, never a newer device or an acknowledged post",async()=>{
  const {actor,start,gate}=await managed();
  const open=async (via:"phone"|"computer")=>{
    const pending=gate.prepare(channel,true,via);
    await vi.advanceTimersByTimeAsync(via==="phone"?1200:3100);
    const action:ResponseAction=await pending;
    expect(action.valid()).toBe(true);
    return action;
  };
  const first=start(), failed=await open("phone");
  await failed.cancel?.();
  expect(failed.valid()).toBe(false);
  expect(actor.body()).not.toHaveProperty("device");
  expect(actor.body()).toMatchObject({media:["phone","computer"]});
  first.close();

  const next=start();
  expect(next.canReply).toBe(true);
  const other=await open("computer");
  await failed.cancel?.();
  expect(other.valid()).toBe(true);
  await other.posted();
  await other.cancel?.();
  expect(actor.body()).toMatchObject({device:{via:"computer",phase:"posted"},media:["phone","computer"]});
  const newer=await open("phone");
  await failed.cancel?.();
  expect(newer.valid()).toBe(true);
  await newer.cancel?.();
  next.close();
});

it("releases a device when its turn expires while opening",async()=>{
  const {actor,start,gate}=await managed();
  const turn=start();
  const pending=expect(gate.prepare(channel,true)).rejects.toThrow("Device turn expired");
  await vi.advanceTimersByTimeAsync(10);
  expect(actor.body()).toMatchObject({device:{phase:"opening"},media:[]});
  turn.close();
  await vi.advanceTimersByTimeAsync(1200);
  await pending;
  expect(actor.body()).not.toHaveProperty("device");
  expect(actor.body()).toMatchObject({media:["phone","computer"]});
  expect((await actor.world({op:"world.view",action:"inspect",object:"lamp"})).frame).toMatchObject({
    id:"lamp",verbs:expect.arrayContaining(["lamp_dim"]),
  });
});

it("refreshes an abandoned device at its deadline without a Room watcher or a new request",async()=>{
  const {actor,start,gate}=await managed();
  await vi.advanceTimersByTimeAsync(7000); // past the initial attention deadline
  const turn=start();
  const pending=gate.prepare(channel,true);
  await vi.advanceTimersByTimeAsync(1200);
  const action=await pending;
  expect(action.valid()).toBe(true);
  // The host vanished without sending either a positive receipt or a cancellation.
  turn.close();
  await vi.advanceTimersByTimeAsync(31799);
  expect(actor.body()).toMatchObject({media:[],device:{phase:"active"}});
  await vi.advanceTimersByTimeAsync(1);
  expect(actor.body()).not.toHaveProperty("device");
  expect(actor.body()).toMatchObject({media:["phone","computer"]});
  const next=start();
  expect(next.canReply).toBe(true);
  next.close();
});
