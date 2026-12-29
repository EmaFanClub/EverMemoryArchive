import {it,expect,vi} from "vitest";
import {existsSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {inboxReport} from "../../ema/src/inbox-store.js";
import {EmaMediaScratchpad,ensureEmaGlobalConfig,SimpleEmaInputBatcher} from "@prism-shadow/EverMemoryArchive";
import {createCompanionRuntime} from "../src/services/companion-runtime.js";
import {claimedWorld} from "../src/services/world-dispatch.js";
import {conversationCue,modeFor,priorityBasis,recordReceipt} from "../src/services/inbox-receipts.js";

const route="qqbot:group:pair";
const target:any={personaId:"fixture", latestCfg:{
  activities:{personas:{fixture:{world:"qqbot",channelId:route,allowRouteDrift:false}}},
  world:{bindings:{qqbot:"fixture"},qqbot:{appId:"app",defaultPersona:"fixture",observerGroups:["group"],
    observerGroupMap:{pair:"group"},observerUserMap:{official:"peer"},observerBotUserId:"self"}}}};
function msg(id:string,sender="official",partId=route,metadata:any={}):any{
  return {world:"qqbot",partId,sender:{id:sender,name:"test-name"},metadata,id,timestamp:1700000000000,content:"do not log this"};
}
it("one pinned conversation, two source identities; natural speech needs no @",()=>{
  for(const sender of ["official","obs:peer"]){
    expect(priorityBasis(msg("a",sender),target)).toBe("contact");
    expect(priorityBasis(msg("a",sender,"elsewhere"),target)).toBe("ordinary");
    expect(priorityBasis(msg("a",sender,route,{partyAudience:"member"}),target)).toBe("ordinary");
  }
  expect(priorityBasis(msg("a","outsider"),target)).toBe("ordinary");
  const changed=structuredClone(target);
  changed.latestCfg.world.qqbot.observerUserMap.second="another";
  expect(priorityBasis(msg("a"),changed)).toBe("ordinary");
  expect(priorityBasis(msg("a","other",route,{eventType:"GROUP_AT_MESSAGE_CREATE"}),changed)).toBe("direct");
  expect(conversationCue([msg("a")],true)).toContain("双人对话");
  expect(conversationCue([msg("a")],false)).toBe("");
  expect(conversationCue([msg("a","obs:peer",route,{partyAudience:"member"})],true)).toBe("");
});
it("context is not a message: trace only original included lines on an eligible matching turn",async()=>{
 const {ContextPerception,formatBatchToXml}=await import("@prism-shadow/EverMemoryArchive");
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
 const {ContextPerception,formatBatchToXml}=await import("@prism-shadow/EverMemoryArchive");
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
 const {ContextPerception,buildWorldAgentTurnPrompt,sharedRoute,actorDigest}=await import("@prism-shadow/EverMemoryArchive");
 const {contactFor,contactTurn,encounter}=await import("../src/services/shared-turn.js");
 const {worldNames}=await import("../src/services/actor-actions.js");
 const {contextSink}=await import("../src/services/inbox-receipts.js");
 const {mkdirSync}=await import("node:fs");
 const base=mkdtempSync(join(tmpdir(),"context-handoff-")),home=process.env.HOME,profile=process.env.USERPROFILE;
 process.env.HOME=base;process.env.USERPROFILE=base;
 try {
  const actor="fixture",who=join(base,actor),key=actorDigest(who);
  const folder=join(base,".local/share/ema/actor-spaces",key);
  mkdirSync(who);mkdirSync(folder,{recursive:true,mode:0o700});
  const cfg={...target.latestCfg,personasDir:base};
  const binding={v:1,actor,key,project:"default_project",space:"studio:chat",source:"d".repeat(64)};
  const grant={...binding,route:sharedRoute(contactFor("qqbot",route,actor,cfg)!),activities:["read"],since:Date.now()-5000,offset:480};
  const save=(name:string,data:unknown)=>writeFileSync(join(folder,name+".json"),JSON.stringify(data),{mode:0o600});
  save("grant",binding);
  const tracker=new ContextPerception(),scope={actor,world:"qqbot",channel:route};
  const sink=contextSink(scope.world,()=>({...target,latestCfg:cfg}),base,tracker);
  const signal={channel:route,sender:"obs:peer",reason:"reply-unavailable" as const};
  expect(sink(signal)).toBeUndefined();
  save("shared-access",grant);
  expect(sink({...signal,sender:"obs:stranger"})).toBeUndefined();
  expect(sink({...signal,channel:"unbound"})).toBeUndefined();
  sink(signal)!.supersede();
  const handle=sink(signal)!;
  const line={text:"earlier sample",sender:"alias"};
  handle.bind(line);
  const batch=[{...msg("new","official",route,{recentGroupContext:[line],observerFollowUp:true}),timestamp:Date.now()}];
  const observe=(messages=batch,at=Date.now())=>contactTurn(who,"default_project",actor,cfg,scope.world,route,at,messages);
  const noInvitation=(contact:ReturnType<typeof observe>)=>{
    const turn=encounter.remote(contact);
    expect(turn.hint).toBe("");
    expect(worldNames(turn.worlds)).not.toContain("invitation");
  };
  // The present addressee is known without a memory provider or invitation privileges.
  save("shared-access",{...binding,route:grant.route,since:grant.since});
  const current=observe();
  expect(conversationCue(batch,!!current.peer,"小舟")).toContain("小舟");
  noInvitation(current);
  const stranger={...batch[0],sender:{id:"other",name:batch[0].sender.name}};
  save("shared-access",grant);
  const unbound=contactTurn(who,"default_project",actor,undefined,scope.world,route,Date.now(),batch);
  for(const unknown of [unbound,observe([{...batch[0],sender:{id:""}}]),observe([stranger]),
      observe([...batch,stranger]),observe(batch,batch[0].timestamp+900001)]){
    expect(unknown.peer).toBeUndefined();
    noInvitation(unknown);
  }
  const known=observe();
  expect(worldNames(encounter.remote(known).worlds)).toContain("invitation");
  const paired=!!conversationCue(batch,!!known.peer);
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
    const q=new SimpleEmaInputBatcher({dbPath:":memory:",deferredAck:true,attention:{
      classify:m=>({mode,actor:"fixture",basis:m.sender.id==="guest"?"ordinary":"direct"}),record:x=>{log.push(x);}
    }});
    try{
      q.onBatch(batch=>{seen.push(batch.map(m=>m.id).join("+"));});
      q.push(msg("zero","guest","other"));
      q.push(msg("one","guest"));q.push(msg("two"));q.push(msg("two"));
      for(const n of ["a","b","c","d"])q.push(msg(n,"official",n));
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
  const runtime=createCompanionRuntime({dataRoot,emaConfig,mediaScratchpad});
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
    expect(runtime.deliveryStores.size).toBe(0);
    await runtime.inputBatcher.flush();
    expect(runtime.deliveryStores.size).toBe(2);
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
