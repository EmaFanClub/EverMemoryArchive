import { hash } from "node:crypto";
import { contact } from "../../ema-world-qqbot/src/contact.js";
import { sharedRoute } from "@prism-shadow/ema-world/contact.js";
const local=(world:string)=>world==="qqbot"?{contact}:undefined;
const actors={local,status:()=>({state:"unmanaged" as const}),port:()=>undefined,managed:()=>undefined};
import {it,expect,vi} from "vitest";
import {existsSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import { managedAt } from "./actor-tools.js";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {inboxReport, inboxModeFor as modeFor, recordInboxReceipt as recordReceipt} from "@prism-shadow/ema-cognition/inbox-store.js";
import { EmaMediaScratchpad } from "@prism-shadow/ema-cognition/media-scratchpad.js";
import { ensureEmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { SimpleEmaInputBatcher } from "@prism-shadow/ema-cognition/input-batcher.js";
import { addressedElsewhere } from "@prism-shadow/ema-cognition/speaker.js";
import { buildWorldAgentTurnPrompt } from "@prism-shadow/ema-cognition/world-turn.js";
import {openInbox} from "@prism-shadow/EverMemoryArchive/inbox/inbox";
import {claimedWorld} from "@prism-shadow/EverMemoryArchive/inbox/world-dispatch";
import {createInbox} from "@prism-shadow/EverMemoryArchive/inbox/inbox-receipts";

const route="qqbot:group:pair";
const target:any={personaId:"fixture", latestCfg:{
  activities:{personas:{fixture:{world:"qqbot",channelId:route,allowRouteDrift:false}}},
  world:{dataDir:".",bindings:{qqbot:"fixture"},sections:{qqbot:{app_id:"app",default_persona:"fixture",observer_groups:["group"],
    observer_group_map:{pair:"group"},observer_user_map:{official:"101"},observer_bot_user_id:"202"}}}}};
function msg(id:string,sender="official",partId=route,metadata:any={}):any{
  return {world:"qqbot",partId,sender:{id:sender,name:"test-name"},metadata,id,timestamp:1700000000000,content:"do not log this"};
}
it("one pinned conversation, two source identities; natural speech needs no @",()=>{
  const cfg=structuredClone(target);
  cfg.latestCfg.personasDir="fixture";
  const inbox=createInbox(cfg.latestCfg.personasDir,{...actors,status:()=>({state:"offline"}),managed:()=>({offline:true})});
  const basis=(input:ReturnType<typeof msg>)=>inbox.classify(input,cfg)?.basis;
  for(const sender of ["official","obs:101"]){
    expect(basis(msg("a",sender))).toBe("contact");
    expect(basis(msg("a",sender,"elsewhere"))).toBe("ordinary");
    expect(basis(msg("a",sender,route,{partyAudience:"member"}))).toBe("ordinary");
  }
  expect(basis(msg("a","outsider"))).toBe("ordinary");
  cfg.latestCfg.world.sections.qqbot.observer_user_map.second="303";
  expect(basis(msg("a"))).toBe("ordinary");
  expect(basis(msg("a","other",route,{audience:"mention"}))).toBe("direct");
  const owner=msg("a","other",route,{audience:"direct"});
  owner.sender.isOwner=true;
  expect(basis(owner)).toBe("owner");
  owner.metadata.partyAudience="companion";
  expect(basis(owner)).toBe("reply");
  owner.metadata.audience="other";
  expect(basis(owner)).toBe("ordinary");
  expect([msg("a"),owner].some(addressedElsewhere)).toBe(true);
  expect(buildWorldAgentTurnPrompt([owner])).not.toContain("双人对话");
});
it("context is not a message: trace only original included lines on an eligible matching turn",async()=>{
 const { ContextPerception } = await import("@prism-shadow/ema-cognition/context-perception.js");
 const { formatBatchToXml } = await import("@prism-shadow/ema-cognition/input-xml.js");
 const p=new ContextPerception(), scope={world:"qqbot",actor:"fixture",channel:route};
 const stages:string[]=[];
 const handle=p.capture(scope,s=>stages.push(s));
 const line={text:"specific context",sender:"example"};
 handle.bind(line);
 function use(lines:any[],eligible=true,channel=route,actor="fixture"){
   const turn=p.turn({...scope,channel,actor},eligible);
   const xml=formatBatchToXml([msg("now","official",channel,{recentGroupContext:lines})],{contextLine:turn.include});
   return {turn,xml};
 }
 for(const t of [use([line],false),use([line],true,"other"),use([line],true,route,"other")]){
   expect(t.xml).not.toContain("specific context");
   t.turn.submitted();t.turn.settled(true);
 }
 const clone=use([{...line}]),elided=use([line,...Array(15).fill({text:"same"})]);
 clone.turn.submitted();elided.turn.submitted();
 expect(elided.xml).not.toContain("specific context");
 expect(stages).toEqual(["observed"]);
 const view=use([line,line]);
 expect(view.xml).toContain("specific context");
 expect(view.xml).not.toContain("ref=");
 expect(stages).toEqual(["observed"]);
 view.turn.submitted();view.turn.submitted();view.turn.settled(true);view.turn.settled(false);
 use([line]).turn.submitted();
 expect(stages).toEqual(["observed","included","contextReturned"]);
});
it("context handles stop at revocation, preserve failed turn status, and never affect ordinary input",async()=>{
 const { ContextPerception } = await import("@prism-shadow/ema-cognition/context-perception.js");
 const { formatBatchToXml } = await import("@prism-shadow/ema-cognition/input-xml.js");
 const p=new ContextPerception(), scope={world:"qqbot",actor:"fixture",channel:route};
 const events:string[]=[];
 const x={text:"withheld"},y={text:"live line"},empty={text:"\u0000"};
 p.capture(scope,s=>events.push("x"+s),()=>false).bind(x);
 p.capture(scope,s=>events.push("y"+s)).bind(y);
 p.capture(scope,s=>events.push("z"+s)).bind(empty);
 const t=p.turn(scope,true);
 const xml=formatBatchToXml([msg("now","official",route,{recentGroupContext:[x,y,empty]})],{contextLine:t.include});
 expect(xml).not.toContain("withheld");
 expect(xml).toContain("live line");
 t.submitted();t.settled(false);
 expect(events).toEqual(["xobserved","yobserved","zobserved","yincluded","ycontextFailed"]);
});
it("a scoped contact may supply context, never an ACK; no route, text or sender retained",async()=>{
 const { ContextPerception } = await import("@prism-shadow/ema-cognition/context-perception.js");
 const {contactFor,contactTurn,encounter}=await import("@prism-shadow/EverMemoryArchive/actors/shared-turn");
 const {worldNames}=await import("@prism-shadow/ema-action");
 const {contextSink}=await import("@prism-shadow/EverMemoryArchive/inbox/inbox-receipts");
 const {mkdirSync}=await import("node:fs");
 const base=mkdtempSync(join(tmpdir(),"context-handoff-")),home=process.env.HOME,profile=process.env.USERPROFILE;
 process.env.HOME=base;process.env.USERPROFILE=base;
 try {
  const actor="fixture",who=join(base,actor),key=hash("sha256", who);
  const folder=join(base,".local/share/ema/actor-spaces",key);
  mkdirSync(who);mkdirSync(folder,{recursive:true,mode:0o700});
  const cfg={...target.latestCfg,personasDir:base};
  const binding={v:1,actor,key,project:"default_project",space:"studio:chat",source:"d".repeat(64)};
  const grant={...binding,route:sharedRoute(contactFor("qqbot",route,actor,cfg,actors)!),activities:["read"],since:Date.now()-5000,offset:480};
  const save=(name:string,data:unknown)=>writeFileSync(join(folder,name+".json"),JSON.stringify(data),{mode:0o600});
  save("grant",binding);
  const tracker=new ContextPerception(),scope={actor,world:"qqbot",channel:route};
  const sink=contextSink(scope.world,()=>({...target,latestCfg:cfg}),base,tracker,actors);
  const signal={channel:route,sender:"obs:101",reason:"reply-unavailable" as const};
  expect(sink(signal)).toBeUndefined();
  save("shared-access",grant);
  expect(sink({...signal,sender:"obs:stranger"})).toBeUndefined();
  expect(sink({...signal,channel:"unbound"})).toBeUndefined();
  sink(signal)!.supersede();
  const handle=sink(signal)!;
  const line={text:"earlier sample",sender:"alias"};
  handle.bind(line);
  const batch=[{...msg("new","official",route,{recentGroupContext:[line],observerFollowUp:true}),timestamp:Date.now()}];
  const observe=(messages=batch,at=Date.now())=>contactTurn(who,"default_project",actor,cfg,scope.world,route,at,messages,false,actors);
  const noInvitation=(contact:ReturnType<typeof observe>)=>{
    const turn=encounter.remote(contact);
    expect(turn.hint).toBe("");
    expect(worldNames(turn.worlds)).not.toContain("invitation");
  };
  // The present addressee is known without a memory provider or invitation privileges.
  save("shared-access",{...binding,route:grant.route,since:grant.since});
  const current=observe();
  const addressed=buildWorldAgentTurnPrompt(batch,Date.now(),{pairedConversation:!!current.peer,protagonistName:"小舟"});
  expect(addressed).toContain("双人对话");
  expect(addressed).toContain("小舟");
  noInvitation(current);
  const stranger={...batch[0],sender:{id:"other",name:batch[0].sender.name}};
  save("shared-access",grant);
  const unbound=contactTurn(who,"default_project",actor,undefined,scope.world,route,Date.now(),batch,false,actors);
  for(const unknown of [unbound,observe([{...batch[0],sender:{id:""}}]),observe([stranger]),
      observe([...batch,stranger]),observe(batch,batch[0].timestamp+900001)]){
    expect(unknown.peer).toBeUndefined();
    noInvitation(unknown);
  }
  const known=observe();
  expect(worldNames(encounter.remote(known).worlds)).toContain("invitation");
  const paired=!!known.peer&&!batch.some(addressedElsewhere);
  expect(paired).toBe(true);
  const ctx=tracker.turn(scope,paired);
  const prompt=buildWorldAgentTurnPrompt(batch,Date.now(),{contextLine:ctx.include,pairedConversation:paired});
  expect(prompt).toContain("earlier sample");
  expect(prompt).not.toContain("没有重新 @ 你");
  const rows=()=>{const db=new DatabaseSync(join(folder,"inbox.sqlite"),{readOnly:true});
   try{return db.prepare("SELECT * FROM inbox").all();}finally{db.close();}};
  expect(rows()).toMatchObject([{stage:"observed",posted:null,submitted:null}]);
  ctx.submitted();ctx.settled(true);
  expect(rows()).toMatchObject([{stage:"contextReturned",attempts:0,posted:null}]);
  expect(JSON.stringify(rows())).not.toMatch(/peer|secret|earlier sample|alias|qqbot|fixture/);
  save("shared-access",{...grant,route:"e".repeat(64)});
  const revoked=observe();
  expect(revoked.peer).toBeUndefined();
  noInvitation(revoked);
  expect(tracker.turn(scope,true).include(line)).toBe(false);
  expect(sink(signal)).toBeUndefined();
 } finally{
  if(home===undefined)delete process.env.HOME;else process.env.HOME=home;
  if(profile===undefined)delete process.env.USERPROFILE;else process.env.USERPROFILE=profile;
  rmSync(base,{force:true,recursive:true});
 }
});
it("no starvation, conversation order, deduplication, user-selectable scheduling",async()=>{
  for (const mode of ["prompt","balanced","arrival"] as const){
    const seen:string[]=[],log:any[]=[];
    const q=new SimpleEmaInputBatcher({dbPath:":memory:",deferredAck:true,attention:{record:x=>{log.push(x);}}});
    const ordinary={mode,actor:"fixture",basis:"ordinary"} as const;
    const direct={...ordinary,basis:"direct"} as const;
    try{
      q.onBatch(batch=>{seen.push(batch.map(m=>m.id).join("+"));});
      q.push(msg("zero","guest","other"),ordinary);
      q.push(msg("one","guest"),ordinary);q.push(msg("two"),direct);q.push(msg("two"),direct);
      for(const n of ["a","b","c","d"])q.push(msg(n,"official",n),direct);
      await q.flush();
      expect(seen).toEqual(mode==="arrival"?["zero","one+two","a","b","c","d"]:["one+two","a","b","zero","c","d"]);
      expect(log.filter(x=>x.stage==="done")).toHaveLength(7);
      expect(JSON.stringify(log)).not.toMatch(/do not log|official|other|test-name|peer/);
    } finally{q.dispose();}
  }
});
it("automatic phone pickup is recorded separately, not treated as a delivery or inherited on retry",()=>{
 const dir=mkdtempSync(join(tmpdir(),"ema-reply-"));
 try{
   const event:any={ref:"n",queued:100,actor:"demo",count:1,basis:"contact",mode:"prompt"};
   const at=(stage:string,n:number)=>recordReceipt(dir,{...event,stage,at:n});
   const get=()=>{
     const db=new DatabaseSync(join(dir,"inbox.sqlite"),{readOnly:true});
     try{return db.prepare("SELECT * FROM inbox").get();}finally{db.close();}
   };
   at("batched",110);at("submitted",120);at("phone",140);at("phone",180);at("failed",210);
   expect(get()).toMatchObject({phone:140,stage:"failed",posted:null});
   at("batched",230);at("submitted",250);
   expect(get()).toMatchObject({phone:null,posted:null,attempts:2});
 }finally{rmSync(dir,{force:true,recursive:true});}
});
it("private receipts: older than 30 days pruned, reprocessing clears stale stage, preference persists",()=>{
 const dir=mkdtempSync(join(tmpdir(),"ema-test-inbox-"));
 try{
   expect(modeFor(dir)).toBe("prompt");
   expect(existsSync(join(dir,"inbox.sqlite"))).toBe(false);
   const item:any={ref:"t",mode:"prompt",basis:"contact",actor:"demo",stage:"queued",queued:100,at:100,count:1};
   recordReceipt(dir,item);
   const now=31*86400000;
   for(const stage of ["queued","batched","submitted","failed","batched","session","submitted","returned","done"])
    recordReceipt(dir,{...item,stage,ref:"n",queued:now,at:now+1});
   const db=new DatabaseSync(join(dir,"inbox.sqlite"),{readOnly:true});
   try{
    const rows=db.prepare("SELECT * FROM inbox").all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({attempts:2,stage:"done",posted:null,submitted:now+1});
    expect(Object.keys(rows[0]!).sort()).toEqual("ref queued mode basis batched session submitted returned posted closed stage size attempts".split(" ").sort());
   }finally{db.close();}
   expect(modeFor(dir)).toBe("prompt");
   writeFileSync(join(dir,"inbox-mode.json"),JSON.stringify({mode:"balanced"}),{mode:0o600});
   expect(modeFor(dir)).toBe("balanced");
   expect(inboxReport(dir,{before:0,mode:"arrival"},now).rows).toHaveLength(1);
   expect(modeFor(dir)).toBe("arrival");
 } finally{rmSync(dir,{force:true,recursive:true});}
});

it("keeps incoming mail visible to the send gate while the actor is handling it", async () => {
  const q = new SimpleEmaInputBatcher({ dbPath: ":memory:", deferredAck: true });
  try {
    const item = msg("barrier");
    const busy = () => q.hasUnanswered(item.world, item.partId);
    let during = false;
    q.onBatch(() => { during = busy(); });
    q.push(item);
    expect(busy()).toBe(true);
    expect(q.hasUnanswered("another", item.partId)).toBe(false);
    await q.flush();
    expect(during).toBe(true);
    expect(busy()).toBe(false);
  } finally { q.dispose(); }
});

it("only a new arrival changes the last recipient and interrupts a channel defer",async()=>{
  const world="other", channelId="room";
  const dataRoot=mkdtempSync(join(tmpdir(),"ema-inbox-route-"));
  const emaConfig=ensureEmaGlobalConfig({dataRoot});
  for(const id of ["old","new"]){
    const dir=join(emaConfig.personasDir,id);
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,"persona.toml"),"");
  }
  const mediaScratchpad=new EmaMediaScratchpad({dir:join(dataRoot,"scratchpad")});
  const runtime=openInbox({dataRoot,emaConfig,mediaScratchpad});
  const send=(messageId:string,preferredPersonaId:string)=>runtime.dispatchToCompanion({
    worldId:world,channelId,preferredPersonaId,messageId,senderName:"visitor",content:"hello",
    metadata:preferredPersonaId==="new"?{audience:"mention"}:{},
  });
  const inbound=vi.spyOn(claimedWorld,"inbound").mockImplementation(async personaId=>({
    personaId,actorSessionId:"",sessionId:"",replyText:"",toolCallsCount:0,handledByAgent:true as const,
  }));
  const last=()=>runtime.inputBatcher.latestRecipient(world,channelId);
  try{
    runtime.start();
    await send("one","old");
    await send("two","new");
    expect(runtime.checkProactiveOutboundBrake({world,channelId}))
      .toEqual({allow:false,reason:"pending_inbound_on_channel"});
    const archives=()=>["old","new"].filter(id=>existsSync(join(emaConfig.personasDir,id,"activities.sqlite")));
    expect(archives()).toEqual([]);
    await runtime.inputBatcher.flush();
    expect(archives()).toEqual(["old","new"]);
    const afterDrain=last();
    runtime.deferManager.schedule({world,channelId,seconds:60});
    await send("one","old");
    expect([afterDrain,last(),runtime.deferManager.list().length]).toEqual(["new","new",1]);
    expect(runtime.inputBatcher.peekPending()).toEqual([]);
    expect(inbound).toHaveBeenCalledTimes(2);
    await send("three","old");
    expect([last(),runtime.deferManager.list().length]).toEqual(["old",0]);
  }finally{
    await runtime.dispose();
    inbound.mockRestore();
    mediaScratchpad.dispose();
    rmSync(dataRoot,{recursive:true,force:true});
  }
});

it("passive status: only a pinned one-peer route may distinguish open from closed",async()=>{
  const { SimpleEmaRouter } = await import("@prism-shadow/ema-world/router.js");
  const {replyWindow}=await import("@prism-shadow/EverMemoryArchive/inbox/inbox-receipts");
  const {mkdtempDisposableSync}=await import("node:fs");
  using home=mkdtempDisposableSync(join(tmpdir(),"ema-paired-"));
  const actor=target.personaId, directory=join(home.path,actor);
  const key=hash("sha256", directory), folder=join(home.path,key);
  mkdirSync(directory);
  mkdirSync(folder,{mode:0o700});
  const binding={v:1,key,actor,space:"studio:chat",project:"default_project",source:"e".repeat(64)};
  const cfg=structuredClone({...target.latestCfg,personasDir:home.path});
  const pin=cfg.activities.personas[actor];
  const paired=contact.route(pin.world,pin.channelId,actor,cfg)!;
  const grant={...binding,route:sharedRoute(paired),since:Date.now()-1000};
  const proof=hash("sha256", JSON.stringify([key,binding.source,grant.route,grant.since]));
  const save=(name:string,data:object)=>writeFileSync(join(folder,name+".json"),JSON.stringify(data),{mode:0o600});
  save("grant",binding);
  const port={...binding,directory};
  const owner={local,status:()=>({state:"online"}),managed:managedAt(home.path),port:()=>port} as any;
  const router=new SimpleEmaRouter();
  let active=true,online=true,changed=()=>{};
  router.serve("/world/qqbot/status",()=>({configured:online,gatewayState:"ready",defaultPersona:actor,appId:"app"}));
  router.serve("/world/qqbot/channels",()=>{
    changed();
    return {world:"qqbot",channels:[{channelId:"different",passiveReplyActive:true},{channelId:route,passiveReplyActive:active}]};
  });
  const status=(stamp=proof)=>replyWindow(actor,stamp,()=>cfg,owner,router);
  expect(await status()).toBe("unknown");
  save("shared-access",grant);
  expect(await status()).toBe("open");
  active=false;
  expect(await status()).toBe("closed");
  expect(await status("other")).toBe("unknown");
  online=false;
  expect(await status()).toBe("unknown");
  online=true;
  for (const patch of [{actor:"different"},{key:"other"},{route:"other"},{source:"other"},
                       {project:"other"},{space:"other"},{since:Date.now()+60000}]) {
    save("shared-access",{...grant,...patch});
    expect(await status()).toBe("unknown");
  }
  save("shared-access",grant);
  pin.allowRouteDrift=true;
  expect(await status()).toBe("unknown");
  pin.allowRouteDrift=false;
  const qq=cfg.world.sections.qqbot;
  qq.observer_user_map.another="303";
  expect(await status()).toBe("unknown");
  delete qq.observer_user_map.another;
  qq.observer_groups.push("other");
  expect(await status()).toBe("unknown");
  qq.observer_groups.pop();
  changed=()=>save("shared-access",{...grant,since:grant.since+1});
  expect(await status()).toBe("unknown");
});
