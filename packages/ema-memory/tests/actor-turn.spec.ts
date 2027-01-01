import { it, expect, afterEach } from "vitest";
import { hash } from "node:crypto";
import { openSync,closeSync,mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { ActorStore } from "@prism-shadow/ema-transcript/store.js";
import { ActorStoreError, historyWindow, type ActorMessage } from "@prism-shadow/ema-transcript/reader.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { echoesPrivate } from "@prism-shadow/ema-action/private-quote.js";
import { actorCurrent, type ActorEvent, type Episode } from "@prism-shadow/ema-cognition/context-perception.js";
import { privateOrigin } from "@prism-shadow/ema-world/settings.js";
import { actorFrame, actorProjection, type ActorFrame } from "../src/cognition/projection.js";
import { recallMemory, sceneWindow } from "../src/cognition/recall.js";
import { prepareEpisodes } from "../src/cognition/continuous-memory.js";
import { actorEvidence, committedActorTurns, scanDialogue, type DialogueItem } from "@prism-shadow/ema-cognition/evidence.js";
import { DEFAULT_ACTOR_CONTEXT_BYTES, actorDialogue, actorHistory, dialogueRow, evidence, memoryScope, sizeOf, suffix } from "../src/cognition/dialogue.js";
import { memoryCue, microDream, prepareMicroDream, recollect } from "../src/cognition/memory-association.js";
import { runActorSession, type ActorSession } from "@prism-shadow/ema-actor";

const now = 1790000000000, at = new Date(now).toISOString(), space = "studio:chat";
const actor = "sample", project = "p", source = hash("sha256", "mock");
const visitor = {role:"user", world:"studio", channel:space, speaker:"player", senderId:"player", at, text:"琴谱呢"};
const self = {role:"companion", speaker:actor, at, text:"留了书签", os:"excluded", action:"excluded"};
const chat = {personaId:actor, messages:[visitor,self]};
const homes:string[] = [];
afterEach(()=>{ for(const h of homes.splice(0))rmSync(h,{recursive:true,force:true}); });
function fixture(legacy=true){
  const root=mkdtempSync(join(tmpdir(),"ema-fixture-")); homes.push(root);
  const dir=join(root,actor);
  mkdirSync(dir);
  const save=(path:string,content:unknown)=>writeFileSync(path,JSON.stringify(content),{mode:0o600});
  if (legacy) save(join(dir,"chat-session.json"),chat);
  save(join(dir,"cognitive-state.json"),{memoryIndex:[
    {scope:space,sceneId:"s",summary:"午后"},
    {sceneId:"mixed",summary:"excluded"},{scope:"qq",sceneId:"q",summary:"excluded"}]});
  const body={v:1,actor,space,source,at:now,current:{place:"sofa",activity:"reading",page:3,lines:"excluded"},
    wish:"excluded", events:["activity","reflection","displayed","pending"].map(kind=>({kind,at:now,text:kind==="pending"?"excluded":"句子"+kind}))};
  const bind=()=>({directory:dir,persona:actor,space,source});
  const read=(time=now,input:unknown=body,grant=bind(),recorded?:ActorFrame["recorded"])=>{
    const experience:Episode[]=[];
    const current=actorCurrent(grant,time,input,experience);
    return actorFrame(grant,time,new ActorStore(dir).read(),undefined,undefined,{current,experience,recorded});
  };
  return {dir,bind,body,read};
}
function lampReceipt(){
  const scope={actor,space,source};
  return prepareEpisodes([{
    ...scope,id:"hd0:1",world:"hd0",startedAt:now-4000,at:now,
    action:"lamp_dim",outcome:"completed",participant:"self",
  }],scope,now);
}
it("a visit, a call and an incoming message never select another actor or erase context",()=>{
  const frame=fixture().read();
  const events:ActorEvent[]=["message","arrival","clock","presence","call"];
  const views=events.map(e=>actorProjection(frame,e).context);
  expect(new Set(views).size).toBe(1);
  expect(frame.dialogue).toHaveLength(1);
  expect(frame.experience).toHaveLength(3);
  const view=actorProjection(frame,"clock");
  expect(view.included).toEqual(["dialogue","scene","activity","reflection","displayed"]);
  expect(echoesPrivate("留了书签",view.privateWords)).toBe(true);
  expect(echoesPrivate("夜色真好",view.privateWords)).toBe(false);
  expect(frame.current?.page).toBe(3);
  expect(frame.scenes).toEqual([{scene:"s",summary:"午后"}]);
  expect(views.join("")).not.toContain("excluded");
});
it("pairs each supplied category list with its own full or recent prompt",()=>{
  const {bind,body,read}=fixture(),recorded=lampReceipt();
  const binding=bind();
  const observe=(time=now,grant=binding)=>
    actorProjection(read(time,body,grant,recorded),"clock");
  const recent=actorProjection(read(),"clock");
  const full=observe();
  expect(full.context).toContain("lamp_dim");
  expect(observe(now+1).context).not.toContain("lamp_dim");
  expect(observe(now,{...binding,source:hash("sha256", "other")}).context).not.toContain("lamp_dim");
  expect(full.included).toEqual([...recent.included,"continuous"]);
  expect(full.recentContext).toBe(recent.context);
  expect(full.recentIncluded).toEqual(recent.included);
});
it("fits a selection to the same cold draft without rendering the unused prompt or slicing receipts twice",()=>{
  const log=lampReceipt(), text="小舟 <雨> & 灯";
  let slices=0, reads=0;
  const recorded={...log,slice(limit:number){ ++slices; return log.slice(limit); }};
  const tail={at:now,world:"qqbot",self:"",get visitor(){ ++reads; return text; }};
  const frame={actor,space,dialogue:[tail],experience:[],scenes:[],recorded};
  const plan={now,picks:[{index:3,item:{at:now-86400000,visitor:"东廊还伞",self:"已确认"}}]};
  const draft=actorProjection(frame,"message",4096);
  expect(reads).toBe(1); // Accounting only: the solver has not chosen a prompt.
  const selected=draft.withRecall(plan);
  expect(selected.recalled).toEqual([3]);
  expect(selected.context).toContain("东廊还伞");
  expect(selected.context).toContain("lamp_dim");
  expect(selected.episodeKey).toBe(draft.episodeKey);
  expect(slices).toBe(1);
  const before=reads;
  expect(selected.context).toContain(selected.recentContext!);
  expect(reads).toBe(before);
  expect(draft.context).not.toContain("东廊还伞");
  const fresh=actorProjection({...frame,recorded:log},"message",4096,plan);
  expect(selected.context).toBe(fresh.context);
  expect(selected.privateWords).toEqual(fresh.privateWords);
});
it("lends spare bytes only to missing picks without replacing accepted lines",()=>{
  const frame={actor,dialogue:[{at:now,visitor:"等我去看车",self:"好"}],scenes:[],experience:[]};
  const budget=Buffer.byteLength(actorProjection(frame,"message").context)+1000;
  const draft=actorProjection(frame,"message",budget);
  const pick=(index:number,size:number)=>({index,item:{at:now-3+index,visitor:"x".repeat(size),self:""}});
  const plan={now,picks:[pick(2,8800),pick(1,840),pick(0,210)],supplement:[pick(3,300)]};
  expect(draft.withRecall(plan).recalled).toEqual([1]);
  const extra=draft.withRecall(plan,8*1024);
  expect(extra.recalled).toEqual([0,1]);
  expect(extra.context).toContain("等我去看车");
});
it("recalls explicit facts and closed epochs without importing a mixed summary or inner speech",()=>{
  const {dir,bind}=fixture();
  writeFileSync(join(dir,"cognitive-state.json"),JSON.stringify({
    memoryIndex:[
      {scope:space,sceneId:"early",summary:"rolled",rolledUpIntoEpochId:"book"},
      {scope:space,sceneId:"a",summary:"那次下雨",keyFacts:["约好还伞"],rolledUpIntoEpochId:"mixed"},
      {scope:"elsewhere",sceneId:"b",summary:"excluded",rolledUpIntoEpochId:"mixed"},
      {scope:space,sceneId:"orphan",summary:"excluded",rolledUpIntoEpochId:"missing"},
      {scope:space,sceneId:"wrong",summary:"excluded",rolledUpIntoEpochId:"book"},
      {scope:space,sceneId:"now",summary:"见面",keyFacts:["说好下次叫她阿南"],innerOSArc:"excluded"},
    ],
    l1MemoryIndex:[
      {epochId:"book",sourceSceneIds:["early"],summary:"一起看书",consolidatedKeyFacts:["蓝色书签"]},
      {epochId:"mixed",sourceSceneIds:["a","b","wrong"],summary:"excluded",consolidatedKeyFacts:["excluded"]},
      {epochId:"unknown",sourceSceneIds:["missing"],summary:"excluded"},
    ],
  }));
  const memory=actorProjection(actorFrame(bind(),now),"clock").context;
  expect(memory).toContain("说好下次叫她阿南");
  expect(memory).toContain("蓝色书签");
  expect(memory).toContain("约好还伞");
  expect(memory).not.toMatch(/excluded|rolled/);
});
it("rejects stale state and other projections",()=>{
  const {body,read}=fixture();
  const stale=read(now+121000);
  expect(stale.current).toBeUndefined();
  expect(stale.experience).toHaveLength(3);
  expect(read(now+86401000).experience).toHaveLength(0);
  for(const swap of [{actor:"other"},{space:"group"},{source:"wrong"},{at:now+60000}]){
    expect(read(now,{...body,...swap}).experience).toHaveLength(0);
  }
});
it("bounds a fact-heavy scene without discarding its summary or editing the archive",()=>{
  const {dir,bind}=fixture();
  const file=join(dir,"cognitive-state.json");
  const raw=JSON.stringify({memoryIndex:[{scope:space,sceneId:"many",summary:"那天读书",keyFacts:
    Array.from({length:60},(_,i)=>i+" "+ "长句".repeat(75))}]});
  writeFileSync(file,raw);
  const {scenes}=actorFrame(bind(),now);
  expect(Buffer.byteLength(JSON.stringify(scenes))).toBeLessThanOrEqual(4096);
  expect(scenes[0]?.summary).toBe("那天读书");
  expect(scenes[0]?.keyFacts?.[0]).toMatch(/^0 /);
  expect(readFileSync(file,"utf8")).toBe(raw);
});
it("no orphan, external, injected action, incomplete or cross-player dialogue",()=>{
  for (const [u,a] of [[{world:"qq"},{}],[{senderId:"other"},{}],[{channel:"qq"},{}],[{},{world:"qq"}],[{},{speaker:"other"}],[{},{at:"bad"}]]){
    expect(actorHistory({...chat,messages:[{...visitor,...u},{...self,...a}]},actor,now)).toEqual([]);
  }
  expect(actorHistory({...chat,messages:[self,visitor]},actor,now)).toEqual([]);
  expect(actorHistory(chat,"other",now)).toEqual([]);
});
it("keeps the visitor's words on a committed silent turn, never an orphan, another turn or private OS",()=>{
  const {bind}=fixture(), user={...visitor,actorTurn:1};
  const silent={...self,actorTurn:1,world:"studio",channel:space,text:""};
  const frame=actorFrame(bind(),now,{personaId:actor,messages:[user,silent]});
  expect(frame.dialogue).toEqual([{at:now,visitor:visitor.text,self:""}]);
  const view=actorProjection(frame,"clock");
  expect(view.context).toContain(visitor.text);
  expect(view.context).not.toContain("excluded");
  for (const messages of [[user],[visitor,{...self,text:""}],[user,{...silent,actorTurn:2}],
      [user,{...silent,channel:"qq"}],[user,{...silent,text:undefined}]]) {
    expect(actorHistory({personaId:actor,messages},actor,now)).toEqual([]);
  }
});
it("keeps the source of each committed local pair without reclassifying Studio or sending private turns to World D0",()=>{
  const {bind,dir}=fixture(), store=new ActorStore(dir);
  const room={world:"hd0",channel:"hd0:room"}, web={world:"webui",channel:"webui:chat"};
  const messages:ActorMessage[]=[];
  for(const route of [{world:"studio",channel:space},web,room]){
    expect(privateOrigin(route.world,route.channel)).toBe(route.world);
    expect(memoryScope(route.world,route.channel)).toBe(space);
    const actorTurn=messages.length+1;
    messages.push({...visitor,role:"user",...route,text:route.world,actorTurn},
      {...self,role:"companion",...route,text:route===room?"":"好",actorTurn});
  }
  const log={personaId:actor,messages,actorSession:{id:"session",start:0,seen:6,binding:"bound",transport:"host" as const}};
  const prior=actorFrame(bind(),now,log);
  expect(prior.dialogue).toEqual([{at:now,visitor:"studio",self:"好"},{at:now,visitor:"webui",self:"好",origin:"webui"},
    {at:now,visitor:"hd0",self:"",origin:"hd0"}]);
  writeFileSync(join(dir,"chat-session.json"),JSON.stringify(log));
  expect(committedActorTurns(store,{}).turns).toEqual([]);
  messages.push({...visitor,role:"user",world:"qqbot",channel:"qqbot:group:example",text:"要一起读吗？",actorTurn:7});
  writeFileSync(join(dir,"chat-session.json"),JSON.stringify(log));
  expect(committedActorTurns(store,{}).turns).toMatchObject([{turnIndex:7,inputText:"要一起读吗？",actionText:""}]);
  expect(existsSync(store.file)).toBe(false);
  expect(privateOrigin(room.world,web.channel)).toBeUndefined();
  expect(actorHistory({personaId:actor,messages:[{...visitor,...room,actorTurn:1},{...self,...web,actorTurn:1}]},actor,now)).toEqual([]);
  expect(actorHistory({personaId:actor,messages:[{...visitor,...room},{...self,...room}]},actor,now)).toEqual([]);
  expect(actorProjection(prior,"clock").context).not.toContain("excluded");
});
it("carries real words across worlds once, without exposing raw route ids, private notes, another actor or drafts",()=>{
  const recent=new Date(Date.now()-1000).toISOString();
  const here={world:"hd0",channel:"hd0:room"}, there={world:"qqbot",channel:"qqbot:group:hidden-route"};
  const user={...visitor,role:"user" as const,...here,at:recent}, reply={...self,role:"companion" as const,...here,at:recent};
  const messages:ActorMessage[]=[
    {...user,text:"把灯调暗",actorTurn:1},{...reply,text:"",actorTurn:1},
    {...user,...there,text:"书读到哪里了？",actorTurn:3,senderId:"hidden-id",senderName:"a".repeat(32)},
    {...reply,...there,text:"我再读一页",actorTurn:3},
    {...reply,...there,text:"发出后才计入"},
    {...reply,...there,text:"excluded",speaker:"another"},
    {...user,...there,text:"excluded",channel:"ambiguous"},
    {...reply,...there,text:"excluded",at:"invalid"},
    {...reply,channel:"webui:chat",text:"excluded",actorTurn:9},
    {...reply,text:"excluded"},
  ];
  const lines=actorDialogue(actor,messages,here);
  expect(lines.map(l=>l.text)).toEqual(["把灯调暗","书读到哪里了？","我再读一页","发出后才计入"]);
  expect(lines.map(l=>l.elsewhere)).toEqual([false,true,true,true]);
  const recalled=recallMemory(fixture(false).dir,{personaId:actor,agentId:actor,title:"",updatedAt:recent,
    messages:messages.map((m,i)=>({...m,id:"m"+i}))},"读到哪里");
  expect(lines[1].senderName).toMatch(/^访客·[0-9a-f]{8}$/);
  expect(recalled).toContain("QQ "+lines[1].senderName+" 收到的原话");
  expect(JSON.stringify(lines)+recalled).not.toMatch(/excluded|hidden-|receipt|a{32}/);
  expect(actorHistory({personaId:actor,messages},actor,Date.now(),here).at(-1)).toMatchObject({
    world:"qqbot", visitor:"", self:"发出后才计入", elsewhere:true,
  });
});
it("predicts positions only, then restores intact earlier words and corrections in order",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:hidden-route"};
  const old=new Date(now-28*86400000).toISOString(), atEdge=new Date(now-72*3600000).toISOString();
  const previous="原来计划到南站集合，"+"沿河走。".repeat(30)+"还有一句不能漏掉。";
  const log={personaId:actor,messages:[
    {...visitor,at:old,text:previous},{...self,at:old,text:"那到时候见"},
    {...visitor,...here,at:old,text:"改在北站。",actorTurn:3,senderName:"小春"},
    {...self,...here,at:old,text:"foreign",speaker:"another"},
    {...visitor,...here,at:new Date(now+20000).toISOString(),text:"future"},
    {...visitor,...here,at:atEdge,text:"要出门啦。"},
  ]};
  const predict=async (_:string,index:string,cue:string)=>{
    expect(cue).toBe("集合地点？");
    expect(index).toContain("改在北站");
    expect(index).toContain("还有一句不能漏掉");
    expect(index).not.toMatch(/foreign|future|excluded|hidden-route/);
    expect(index.split("\n").map(line=>JSON.parse(line)[0])).toEqual([1,2,null]);
    expect(index).toContain("要出门");
    return '[2,1,2,3,4,5,0,-1,"杜撰的话",{}]';
  };
  const dream=await microDream(log,actor,now,here,"集合地点？",predict,1);
  expect(dream?.picks.map(p=>p.index)).toEqual([2,1]);
  const frame={actor,dialogue:actorHistory(log,actor,now,here).slice(-1),experience:[],scenes:[]};
  const view=actorProjection(frame,"message",8200,dream);
  expect(view.context).toMatch(/南站.*不能漏掉.*到时候见.*小春.*改在北站.*要出门/s);
  expect(view.context).not.toMatch(/杜撰|excluded|hidden-route/);
  expect(view.recalled).toEqual([1,2]);
  expect(view.presented).toEqual([0,1,2,5]);
  expect(echoesPrivate("那到时候见",view.privateWords)).toBe(true);
  const active={id:"live",start:0,binding:"bound",transport:"penguin" as const,seen:6,recalled:view.recalled};
  const warm=actorProjection({...frame,dialogue:[]},"message",8200,dream,active);
  expect(warm.context).not.toMatch(/南站|北站|要出门/);
  expect(warm.included).not.toContain("recalled");
  const noTail={...frame,dialogue:[]};
  const onePick={...dream!,picks:dream!.picks.slice(0,1)};
  const deltaSize=Buffer.byteLength(actorProjection(noTail,"message",8200,onePick).context);
  expect(actorProjection(noTail,"message",deltaSize,onePick).recalled).toEqual([2]);
  expect(actorProjection(noTail,"message",deltaSize-1,onePick).recalled).toEqual([]);
  const late={...active,recalled:[1],late:[2,3] as [number,number]};
  const delta=actorProjection({...frame,dialogue:actorHistory(log,actor,now,here,late)},"message",8200,dream,late);
  expect(delta.context.split("北站")).toHaveLength(2);
  expect(delta.presented).toEqual([2]);
  expect(delta.included).toEqual(["dialogue"]);
  const short=actorProjection(frame,"message",Buffer.byteLength(view.context)-1,dream);
  expect(short.context).not.toMatch(/南站|到时候见/);
  expect(short.context).toMatch(/改在北站.*要出门/);
  expect(short.recalled).toEqual([2]);
  const skip=async ():Promise<string>=>{throw Error("unexpected request")};
  expect(await microDream(log,actor,now,here," ",skip,1)).toBeUndefined();
  expect(await microDream(log,"someone-else",now,here,"x",skip,1)).toBeUndefined();
  expect(await microDream(log,actor,now,here,"x",skip,3)).toBeUndefined();
  expect(await microDream(log,actor,now,here,"x",async()=>"invented",1)).toBeUndefined();
});

it("hands ranked positions to the next turn without protecting the entire month",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"};
  const day=86400000, next=now+9000;
  const messages=Array.from({length:20},(_,i)=>({...visitor,...here,actorTurn:i+1,
    at:new Date(i===19?now:now-8*day+i*1000).toISOString(),
    text:i===0?"陶工把蓝盒交给了弥月。":i===2?"要找的那位是陶工。":i===19?"说起蓝盒。":
      "路上看到一排树，风吹动了叶子。"}));
  const log={personaId:actor,messages};
  const frame={actor,dialogue:actorHistory(log,actor,now,here),experience:[],scenes:[]};
  const limit=Buffer.byteLength(actorProjection(frame,"message",1024).context);
  const direct=actorProjection(frame,"message",limit);
  expect(direct.context).not.toContain("陶工");
  const plan=await microDream(log,actor,now,here,"说起蓝盒。",async()=>"[0,2]",direct.visible);
  const positions=plan!.picks.map(p=>p.index);
  const hand=recollect(log,actor,next,here,positions,direct.visible);
  const view=actorProjection(frame,"message",limit,hand);
  expect(view.recalled).toEqual([0,2]);
  expect(hand?.picks.map(p=>p.index)).toEqual(positions);
  expect(view.context).toMatch(/弥月.*要找的那位.*说起蓝盒/s);
  expect(recollect(log,actor,next,here,positions,messages.length)).toBeUndefined();
});

it("keeps earlier picks known on a warm handle while their directory still covers them",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"};
  const log={personaId:actor,messages:["甲","乙","丙"].map((text,i)=>({...visitor,...here,actorTurn:i+1,text}))};
  const active={id:"live",start:0,binding:"bound",transport:"penguin" as const,seen:3,recalled:[] as readonly number[]};
  const frame={actor,dialogue:[],experience:[],scenes:[]};
  const sent:boolean[]=[];
  for(const index of [0,2,0]){
    const plan=await microDream(log,actor,now,here,"接着说。",async()=>JSON.stringify([index]),0);
    const hand=recollect(log,actor,now,here,plan!.picks.map(p=>p.index),0);
    const view=actorProjection(frame,"message",1024,hand,active);
    sent.push(view.included.includes("recalled"));
    active.recalled=view.recalled;
  }
  expect(sent).toEqual([true,true,false]);
});

it("does not resend a known position when switching rooms moves the directory edge",async()=>{
  const actor="a", limit=32*1024, target={transport:"penguin" as const,project,identity:actor};
  const room=(key:string)=>({world:"qqbot",channel:"qqbot:group:"+key});
  const line=(i:number,text:string,key:string,time:number)=>({...room(key),role:"user",speaker:"player",
    senderName:"Q",text,actorTurn:i+1,at:new Date(time).toISOString()});
  const messages=Array.from({length:380},(_,i)=>line(i,"编号"+i+"x".repeat(120),"A",now-8*86400000));
  const log={personaId:actor,agentId:actor,messages,actorSession:undefined as ActorSession|undefined};
  const start=await runActorSession(log,target,async()=>({sessionId:"live"}));
  start.commit(log);
  const id=log.actorSession!.id, sent:boolean[]=[];
  for(const k of ["A","B","A"]){
    const here=room(k), index=k==="A"?65:67;
    messages.push(line(messages.length,"下一句",k,now));
    const frame={actor,dialogue:actorHistory(log,actor,now,here,undefined,limit),experience:[],scenes:[]};
    const {visible}=actorProjection(frame,"message",limit);
    const plan=await microDream(log,actor,now,here,"下一句",async()=>JSON.stringify([index]),visible);
    expect(plan?.picks.map(p=>p.index)).toEqual([index]);
    const turn=await runActorSession(log,target,async session=>{
      const hand=recollect(log,actor,now,here,[index],visible);
      const active=session.current("live");
      expect(active).toMatchObject({id,handle:"live"});
      const delta={...frame,dialogue:actorHistory(log,actor,now,here,active,limit)};
      const view=actorProjection(delta,"message",limit,hand,active);
      sent.push(view.included.includes("recalled"));
      return {sessionId:"live",view};
    });
    turn.commit(log,[],turn.result.view);
  }
  expect(sent).toEqual([true,true,false]);
});

it("retires only the oldest remembered positions of a full handle",()=>{
  const active={id:"live",start:0,binding:"bound",transport:"penguin" as const,seen:2049,
    recalled:Array.from({length:2048},(_,i)=>i)};
  const item={at:now,visitor:"新带入的一句",self:""};
  const dream={now,picks:[{index:2048,item}]};
  const view=actorProjection({actor,dialogue:[],experience:[],scenes:[]},"message",1024,dream,active);
  expect(view.recalled).toEqual(active.recalled.slice(1).concat(2048));
});

it("rechecks the current audience, month boundary and eligible records without a reader",()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"}, day=86400000;
  const log={personaId:actor,messages:[
    {...visitor,...here,actorTurn:1,at:new Date(now-30*day).toISOString(),text:"北站。"},
    {...visitor,...here,actorTurn:2,at:new Date(now-8*day).toISOString(),text:"出发了。".repeat(10)},
    {...visitor,...here,actorTurn:3,at:new Date(now+60000).toISOString(),text:"future"},
    {...visitor,actorTurn:4,text:"orphan"},
  ]};
  const positions=[2,3,0,0,1];
  expect(recollect(log,"other",now,here,positions,1)).toBeUndefined();
  const edge=recollect(log,actor,now,here,positions,1);
  const frame={actor,dialogue:actorHistory(log,actor,now,here).slice(-1),scenes:[],experience:[]};
  const limit=Buffer.byteLength(actorProjection(frame,"message").context);
  expect(actorProjection(frame,"message",limit,edge).recalled).toEqual([0]);
  expect(edge?.picks.map(p=>p.index)).toEqual([0]);
  expect(edge?.picks[0].item.elsewhere).toBeUndefined();
  const later=recollect(log,actor,now+1,{...here,channel:"qqbot:group:other"},positions,1);
  expect(actorProjection(frame,"message",limit,later).recalled).toEqual([]);
  expect(later?.picks[0].item).toMatchObject({visitor:"北站。",elsewhere:true});
});

it("omits only complete cues by position, preserving namesakes, receipts and the clipped tail",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"};
  const messages=["下一句？","下一句？","下一句？","确认了。","长".repeat(1100),"再等等。"].map((text,i)=>({
    ...visitor,...here,text,senderName:i===1?"乙":"甲",actorTurn:i+1,
    ...(i===3?{role:"companion",speaker:actor}:{})
  }));
  const cue=memoryCue([2,4,5].map(index=>({index,text:"甲："+messages[index].text})));
  expect([...cue.positions]).toEqual([2,5]);
  const rows:string[][]=[];
  await microDream({personaId:actor,messages},actor,now,here,cue,async(_,index)=>{
    for(const row of index.split("\n")) rows.push(JSON.parse(row));
    return "[]";
  },5);
  expect(rows.map(r=>[r[0],r[2],r[3],r[4]])).toEqual([
    [0,"甲","下一句？",undefined],[null,"乙","下一句？",undefined],
    [null,"","", "确认了。"],[null,"甲",messages[4].text,undefined],
  ]);
  const full={index:2,text:"字".repeat(1024)};
  expect(memoryCue([full]).positions.has(2)).toBe(true);
  expect([...memoryCue([full,{index:3,text:"末句"}]).positions]).toEqual([3]);
  const unicode={index:2,text:"😀".repeat(1023)+"？"};
  expect(memoryCue([unicode])).toEqual({text:unicode.text,positions:new Set([2])});
});

it("retains the last incoming line before and after commit even behind a long message or before a long reply",()=>{
  const batch=["甲：门厅见。","甲："+"绘".repeat(1100),"甲：到底在哪扇门？"].map((text,i)=>({index:i+1,text}));
  const reply={index:4,text:"我："+"答".repeat(2000)};
  const cue=memoryCue(batch);
  expect(cue.text).toBe(batch[0].text+" 甲："+"绘".repeat(1004)+"… "+batch[2].text);
  expect([...cue.positions]).toEqual([1,3]);
  expect(memoryCue([...batch,reply],4)).toEqual(cue);
  const exact={index:3,text:"😀".repeat(1023)+"？"};
  expect(memoryCue([exact,reply],4)).toEqual({text:exact.text,positions:new Set([3])});
  const long={index:3,text:"甲："+"😀".repeat(1300)+"门？"};
  expect(memoryCue([long,reply],4)).toEqual({
    text:"甲："+"😀".repeat(510)+"…" + "😀".repeat(509)+"门？",positions:new Set(),
  });
});

it("reclaims duplicate background bytes for candidates without losing an eligible row",async()=>{
  const time=Date.parse("2026-12-01T12:00:00Z"), limit=31783, here={world:"qqbot",channel:"qqbot:group:fiction"};
  const messages=Array.from({length:400},(_,i)=>({...here,role:"user",speaker:"player",senderName:"值日生",actorTurn:i+1,
    at:new Date(time-(i<165?40:2)*86400000+i*60000).toISOString(),
    text:"记录"+String(i+1).padStart(3,"0")+"：巡馆的人记下窗框和走廊的颜色，墙上贴着按季节轮换的展览日历。"}));
  const log={personaId:actor,messages}, dialogue=actorHistory(log,actor,time,here,undefined,limit);
  const {visible}=actorProjection({actor,space,dialogue,scenes:[],experience:[]},"message",limit);
  const batch=messages.slice(-5).map((m,i)=>({index:395+i,text:m.senderName+"："+m.text}));
  const menus:number[][]=[], background:string[][]=[], repeated:number[]=[];
  for(const cue of [batch.map(line=>line.text).join("\n"),memoryCue(batch)]){
    await microDream(log,actor,time,here,cue,async(_,index,text)=>{
      expect(text).toBe(batch.map(line=>line.text).join(" "));
      expect(Buffer.byteLength(index)).toBeLessThanOrEqual(16*1024);
      const rows=index.split("\n").map(line=>JSON.parse(line));
      menus.push(rows.filter(r=>r[0]!==null).map(r=>r[0]));
      background.push(rows.filter(r=>r[0]===null).map(r=>r[3]));
      repeated.push(rows.filter(r=>r[0]===null && batch.some(line=>line.text===r[2]+"："+r[3])).length);
      return "[]";
    },visible,"older");
  }
  expect(repeated).toEqual([5,0]);
  for (const [i,n] of [55,60].entries()) {
    expect(menus[i].slice(-n)).toEqual(Array.from({length:n},(_,j)=>154-n+j));
    expect(background[i]).toEqual(messages.slice(346,i?395:400).map(m=>m.text));
  }
  expect(menus.map(m=>m.length)).toEqual([70,75]);
  expect(menus[1].slice(-menus[0].length)).toEqual(menus[0]);
});

it("offers a distant clue with its denial and correction, without selecting on the actor's behalf",async()=>{
  const here={world:"qqbot",channel:"qqbot:book"}, past=now-40*86400000;
  const messages=Array.from({length:520},(_,i)=>({...visitor,...here,actorTurn:i+1,senderName:"Kai",
    at:new Date(past+i*60000).toISOString(),text:"展览日志"+i+"，"+ "今日已闭馆。".repeat(6)}));
  messages[0].text="同名的两个人原定东门见。";
  messages[0].at=new Date(past-86400000).toISOString();
  messages[1].text="The Juniper brooch 不是另一位 Kai 的。";
  messages[2].text="更正：在西桥交接。";
  messages[2].channel="qqbot:craft";
  Object.assign(messages[3],{text:"Juniper brooch 未来",at:new Date(now+60000).toISOString()});
  Object.assign(messages[4],{text:"Juniper brooch 错角色",role:"companion",speaker:"other"});
  const log={personaId:actor,messages}, cue="有人提起了 JUNIPER brooch。";
  const frame={actor,dialogue:actorHistory(log,actor,now,here),experience:[],scenes:[]};
  const direct=actorProjection(frame,"message");
  const plan=prepareMicroDream(log,actor,now,here,cue,direct.visible,"older")!;
  let menu="";
  expect(await plan(async(_,index)=>{menu=index;return "[]";})).toEqual([]);
  expect(menu).not.toMatch(/未来|错角色|qqbot:craft/);
  expect(Buffer.byteLength(menu)).toBeLessThanOrEqual(16384);
  const rows=menu.split("\n").map(r=>JSON.parse(r));
  expect(rows.slice(0,3)).toEqual(messages.slice(0,3).map((m,i)=>
    [i,m.at.slice(0,16)+"Z "+(i===2?"别处:":"")+"qqbot","Kai",m.text]));
  expect(rows.slice(3).some(r=>r[1].length===5)).toBe(true);
  expect(direct.context).not.toContain("Juniper");
  const ids=await plan(async()=>"[2,1,0,3,4]");
  expect(ids).toEqual([2,1,0]);
  const choice=recollect(log,actor,now,here,ids,direct.visible);
  expect(actorProjection(frame,"message",undefined,choice).context).toMatch(/同名.*Juniper.*不是.*更正/s);
});

it("uses only displayed incoming words for the same monthly and older search, not names, labels or receipts",async()=>{
  const here={world:"qqbot",channel:"qqbot:book"}, speaker="甲   乙：EvergreenHill", body="青瓷小鹿";
  const incoming={index:0,speaker,body,text:body+" [图片]"};
  const cue=memoryCue([incoming,{index:1,text:"我：今天的纪念展临时闭馆。"}],1);
  expect(cue.text).toBe("甲 乙：EvergreenHill：青瓷小鹿 [图片] 我：今天的纪念展临时闭馆。");
  expect(cue.focus).toBe(body);
  const long="首"+"😀".repeat(700)+"藏在中间"+"字".repeat(700)+"尾";
  const clipped=memoryCue([{index:0,speaker,text:long,body:long}]);
  expect(clipped.focus).not.toMatch(/EvergreenHill|藏在中间/);
  expect(clipped.focus).toMatch(/^首.*尾$/u);
  for (const age of [4,40]) {
    const messages=Array.from({length:520},(_,i)=>({...visitor,...here,actorTurn:i+1,
      at:new Date(now-age*86400000+i*1000).toISOString(),text:"展览日志"+i+"。".repeat(35)}));
    messages[0].text="青瓷小鹿已交给她。";
    messages[70].text="EvergreenHill 在纪念展闭馆时拍了图片。";
    const log={personaId:actor,messages};
    const input=age===4 ? {...memoryCue([incoming]),positions:new Set<number>()} : cue;
    const plan=prepareMicroDream(log,actor,now,here,input,200,age===4?"month":"older");
    expect(await plan?.(async()=>"[0,70]")).toEqual([0]);
  }
});

it("keeps the old request phase across late dates, oversized records and sparse ranges",async()=>{
  const here={world:"qqbot",channel:"qqbot:book"}, old=new Date(now-40*86400000).toISOString();
  const messages=Array.from({length:350},(_,i)=>({...visitor,...here,actorTurn:i+1,at:old,text:"记录"+i+"。".repeat(28)}));
  const log={personaId:actor,messages};
  messages[0]={...messages[0],text:"晚到",at};
  expect(prepareMicroDream(log,actor,now,here,"晚到",0,"month")).toBeUndefined();
  const plan=prepareMicroDream(log,actor,now,here,"晚到",0,"older");
  expect(await plan?.(async()=>"[0]")).toEqual([0]);
  const huge={personaId:actor,messages:[{...messages[0],text:"长".repeat(5700)}]};
  expect(prepareMicroDream(huge,actor,now,here,"长",0)).toBeUndefined();
  const sparse=Array.from({length:3000},()=>({}));
  Object.defineProperty(sparse,0,{get(){throw Error("outside search window");}});
  sparse.push(...messages.map((m,i)=>({...m,actorTurn:3001+i})));
  expect(prepareMicroDream({personaId:actor,messages:sparse},actor,now,here,"记录",0)).toBeDefined();
});

it("shares one authorized snapshot across history, selection and verbatim recall",async()=>{
  const {dir}=fixture(false), here={world:"qqbot",channel:"qqbot:book"};
  let reads=0;
  const log={personaId:actor,agentId:actor,title:"",updatedAt:at,messages:[
    {...visitor,...here,id:"a",role:"user" as const,actorTurn:1,get text(){ ++reads; return "蓝  舟"; }},
  ]};
  const source=actorEvidence(log,actor,now,here);
  const [line]=actorHistory(source,actor,now,here);
  expect(line.visitor).toBe("蓝 舟");
  const dream=await microDream(source,actor,now,here,"蓝舟",async()=>"[0]",0);
  expect(dream?.picks[0].item).toBe(line);
  expect(recallMemory(dir,source,"蓝舟")).toContain("「蓝  舟」");
  expect(reads).toBe(1);
  expect(actorHistory(source,"another",now,here)).toEqual([]);
  expect(actorHistory(source,actor,now-1001,here)).toEqual([]);
  log.messages.push({...log.messages[0],id:"b",actorTurn:2,text:"更正"});
  expect(recallMemory(dir,source,"更正")).toBe("没有找到相关经历。");
  expect(actorHistory(log,actor,now,here)).toHaveLength(2);
});

it("rechecks only selected old positions after counting the valid visible suffix",()=>{
  const here={world:"qqbot",channel:"qqbot:book"};
  const messages=Array.from({length:10000},(_,i)=>({...visitor,...here,actorTurn:i+1,
    get text(){
      if (i!==3 && i!==9998) throw Error("unselected history was read");
      return String(i);
    },
  }));
  messages[9999].at=new Date(now+2000).toISOString();
  const source=actorEvidence({personaId:actor,messages},actor,now,here);
  const selected=recollect(source,actor,now,here,[9999,9998,3,3],1);
  expect(selected?.picks.map(p=>[p.index,p.item.visitor])).toEqual([[3,"3"]]);
});

it("bounds a lookback without forging a cut pair or accepting a replayed batch",()=>{
  const here={world:"qqbot",channel:"qqbot:book"};
  const log={personaId:actor,messages:[visitor,self,{...visitor,...here,actorTurn:3},{...self,...here,actorTurn:3}]};
  const source=actorEvidence(log,actor,now,here);
  const indices=(first:number,end:number)=>[...source.lines(undefined,{first,end})].map(r=>r.i);
  expect(indices(0,4)).toEqual([3,2,1]);
  expect(indices(1,3)).toEqual([2]);
  expect(indices(3,4)).toEqual([]);
  expect(indices(0,1)).toEqual([]);
  const large={...visitor,text:"长".repeat(100000)};
  Object.defineProperty(large,"at",{get(){throw Error("over budget before parsing");}});
  const oversized=actorEvidence({personaId:actor,messages:[large,self]},actor,now,here);
  expect([...oversized.lines(undefined,{first:0,end:2,bytes:256*1024,perRow:1})]).toEqual([]);
});

it("keeps a private exchange whole unless both messages are present in the cue",async()=>{
  const log={personaId:actor,messages:[visitor,self,visitor,self]};
  const lines=[{index:2,text:"问："+visitor.text},{index:3,text:"我："+self.text}];
  const seen:unknown[]=[];
  for(const cue of [memoryCue(lines.slice(1)),memoryCue(lines),lines.map(x=>x.text).join("\n")]){
    await microDream(log,actor,now,undefined,cue,async(_,index)=>{
      seen.push(index.split("\n").map(r=>JSON.parse(r)[0]));
      return "[]";
    },1);
  }
  expect(seen).toEqual([[1,null],[1],[1,null]]);
});

it("prepares only a bounded eligible menu and ranks it without rereading the chat",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"};
  const messages=["收录甲","收录乙","我刚听到的"].map((text,i)=>({...visitor,...here,text,actorTurn:i+1}));
  const log={personaId:actor,messages}, cue="正在讨论的展览。";
  expect(prepareMicroDream(log,actor,now,here,cue,3)).toBeUndefined();
  expect(prepareMicroDream(log,actor,now,here,cue,1,"older")).toBeUndefined();
  const seen:string[][]=[];
  const read=async(...args:string[])=>{
    seen.push(args);
    return '[1,2,1,"0",99,0]';
  };
  const plan=prepareMicroDream(log,actor,now,here,cue,1);
  expect(seen).toEqual([]);
  const direct=await microDream(log,actor,now,here,cue,read,1);
  messages.length=0;
  expect(await plan?.(read)).toEqual([1,0]);
  expect(direct?.picks.map(p=>p.index)).toEqual([1,0]);
  expect(seen[1]).toEqual(seen[0]);
});

it("routes only selectable month gaps to the foreground, not visible or oversized records",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"}, day=86400000;
  const line=(age:number,text:string)=>({...visitor,...here,at:new Date(now-age).toISOString(),text});
  const check=async(age:number,text:string)=>{
    const log={personaId:actor,messages:[line(40*day,"远处"),line(age,text),line(0,"现在")]};
    const calls:string[]=[];
    for(const phase of ["month","older"] as const){
      await microDream(log,actor,now,here,"线索",async()=>{
        calls.push(phase);
        return "[]";
      },1,phase);
    }
    return calls;
  };
  expect(await check(30*day,"月内")).toEqual(["month"]);
  expect(await check(30*day+1,"月外")).toEqual(["older"]);
  expect(await check(day,"字".repeat(6000))).toEqual(["older"]);
});

it("protects the direct month when only an older position is picked, even across turns",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"}, day=86400000;
  const messages=[40,15,8,0].map((age,i)=>({...visitor,...here,actorTurn:i+1,
    at:new Date(now-age*day).toISOString(),text:["远处","月内","这段仍在眼前".repeat(20),"今天"][i]}));
  const log={personaId:actor,messages};
  const frame={actor,dialogue:actorHistory(log,actor,now,here).slice(-2),scenes:[],experience:[]};
  const direct=actorProjection(frame,"message"), limit=Buffer.byteLength(direct.context);
  for(const i of [0,1]){
    const plan=await microDream(log,actor,now,here,"线索",async()=>JSON.stringify([i]),2,"month");
    const next=recollect(log,actor,now,here,[i],2);
    for(const choice of [plan,next]){
      expect(choice?.picks.map(p=>p.index)).toEqual([i]);
      const view=actorProjection(frame,"message",limit,choice);
      expect(view.recalled).toEqual(i ? [1] : []);
      if (!i) expect(view.context).toBe(direct.context);
      else expect(view.context).toMatch(/月内.*今天/);
    }
  }
});

it("does not let an older pick borrow a monthly pick's priority in either order",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"};
  const messages=[40,29,28,27].map((age,i)=>({...visitor,...here,actorTurn:i+1,
    at:new Date(now-age*86400000).toISOString(),text:age+"天前的记录"+"字".repeat(30)}));
  const log={personaId:actor,messages}, all=actorHistory(log,actor,now,here);
  const frame={actor,dialogue:all.slice(-2),scenes:[],experience:[]};
  const direct=actorProjection(frame,"message"), limit=Buffer.byteLength(direct.context);
  const one=Buffer.byteLength(actorProjection({...frame,dialogue:[all[1]]},"message").context);
  const active={id:"live",start:0,binding:"bound",transport:"penguin" as const,seen:2};
  for(const ids of [[0,1],[1,0]]){
    const plan=await microDream(log,actor,now,here,"线索",async()=>JSON.stringify(ids),2);
    for(const choice of [plan,recollect(log,actor,now,here,ids,2)]){
      const cold=actorProjection(frame,"message",limit,choice);
      expect(cold.recalled).toEqual([1]);
      expect(cold.context).toMatch(/29天前.*27天前/);
      expect(actorProjection(frame,"message",limit,choice,active).context).toBe(direct.context);
      expect(actorProjection({...frame,dialogue:[]}, "message",one,choice,active).recalled).toEqual([1]);
    }
  }
});

it("fits prior associations only after this question without trading away any evidence",()=>{
  const here={world:"qqbot",channel:"qqbot:group:book"};
  const messages=[40,24,7,0].map((age,i)=>({...visitor,...here,actorTurn:i+1,
    at:new Date(now-age*86400000).toISOString(),text:["最初的约定","早先预选的更正<&>","仍在场的记录".repeat(12),"刚来的回执"][i]}));
  const log={personaId:actor,messages}, all=actorHistory(log,actor,now,here);
  const frame={actor,dialogue:all.slice(2),scenes:[],experience:[]};
  const question=recollect(log,actor,now,here,[0],2)!;
  const dream={...question,supplement:recollect(log,actor,now,here,[1,0],2)!.picks};
  const full=actorProjection({...frame,dialogue:all},"message").context;
  const limit=Buffer.byteLength(full);
  const live={id:"live",start:0,binding:"bound",transport:"penguin" as const,seen:4,late:[2,4] as [number,number]};
  for(const session of [undefined,live]){
    const fit=actorProjection(frame,"message",limit,dream,session);
    expect(fit.context).toBe(full);
    expect(fit.recalled).toEqual([0,1]);
    const tight=actorProjection(frame,"message",limit-1,dream,session);
    expect(tight.recalled).toEqual([0]);
    expect(tight.context).toBe(actorProjection(frame,"message",limit-1,question,session).context);
  }
});

it("charges shared dialogue headers once and restores them when a pick splits a run",()=>{
  const old=now-5*86400000;
  const a={at:old,world:"qqbot",visitor:"集合<&>",self:""};
  const b={...a,at:old+60000,visitor:"改期"};
  const recent={...a,at:now,visitor:"今天呢"};
  const frame={actor,dialogue:[recent],experience:[],scenes:[]};
  const dream={now,picks:[{index:2,item:b},{index:0,item:a}]};
  const exact=actorProjection({...frame,dialogue:[a,b,recent]},"message").context;
  const limit=Buffer.byteLength(exact);
  expect(actorProjection(frame,"message",limit,dream).context).toBe(exact);
  expect(actorProjection(frame,"message",limit-1,dream).recalled).toEqual([2]);
  const middle={...a,at:old+30000,world:"web",visitor:"收到"};
  const split={...dream,picks:[...dream.picks,{index:1,item:middle}]};
  const full=actorProjection({...frame,dialogue:[a,middle,b,recent]},"message").context;
  expect(actorProjection(frame,"message",Buffer.byteLength(full),split).context).toBe(full);
  expect(actorProjection(frame,"message",Buffer.byteLength(full)-1,split).context).toBe(exact);
});

it("uses complete records within the directory budget instead of cutting their last clauses",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:example"};
  const at=new Date(now-4*86400000).toISOString();
  const messages=Array.from({length:160},(_,i)=>({...visitor,...here,actorTurn:i+1,at,
    text:"摘录"+i+"<&>".repeat(50)+"原文的结尾"}));
  const dream=await microDream({personaId:actor,messages},actor,now,here,"哪条记录？",async(_,index)=>{
    expect(Buffer.byteLength(index)).toBeLessThanOrEqual(16384);
    expect(index).toContain("摘录159");
    expect(index).not.toContain("摘录0<");
    for(const line of index.split("\n"))expect(JSON.parse(line)[3]).toMatch(/原文的结尾$/);
    return "[159]";
  },0);
  expect(dream?.picks[0].item.visitor).toBe(messages.at(-1)!.text);
});

it("uses the supplied room; associations supplement the ordinary timeline rather than replacing it",async()=>{
  const here={world:"qqbot",channel:"qqbot:group:sample"};
  const messages=Array.from({length:144},(_,i)=>({...visitor,...here,actorTurn:i+1,
    at:new Date(now-(i<134?9:1)*86400000+i*1000).toISOString(),
    text:i===0?"上次去书店留下了蓝伞":i===125?"还有一本散文集":i===143?"明天经过老书店":
      "下班路上拍了第"+i+"张河岸的照片，阳光很好，今天也走了很远。"}));
  const log={personaId:actor,messages};
  const frame={actor,dialogue:actorHistory(log,actor,now,here),experience:[],scenes:[]};
  const ask=(visible:number,read:Parameters<typeof microDream>[5])=>microDream(log,actor,now,here,"去书店带什么？",read,visible);
  const direct=actorProjection(frame,"message",23015);
  expect(direct.visible).toBe(messages.length);
  expect(Buffer.byteLength(direct.context)).toBeGreaterThan(8200);
  expect(await ask(direct.visible,async()=>{throw Error("no missing rows")})).toBeUndefined();
  const small=actorProjection(frame,"message",8200);
  expect(small.context).not.toContain("蓝伞");
  expect(small.context).toContain("散文集");
  const empty=await ask(small.visible,async()=>"[]");
  expect(actorProjection(frame,"message",8200,empty).context).toBe(small.context);
  const choice=await ask(small.visible,async(_,index)=>{
    expect(index).toContain("蓝伞");
    expect(index).toContain("老书店");
    expect(index).not.toContain("散文集");
    return "[125,0,0,143,null]";
  });
  const view=actorProjection(frame,"message",8200,choice);
  expect(view.context).toMatch(/蓝伞.*散文集.*老书店/s);
  expect(view.recalled).toEqual([0]);
  expect(view.context.split("散文集")).toHaveLength(2);
  expect(Buffer.byteLength(view.context)).toBeLessThanOrEqual(8200);
  const tooBig={...choice!,picks:[{index:0,item:{at:now-9*86400000,visitor:"长".repeat(4000),self:""}}]};
  expect(actorProjection(frame,"message",8200,tooBig).context).toBe(small.context);
});

it("restores one ordered history without counting pairs or lines, or replaying a closed turn",()=>{
  const {dir,bind}=fixture(), messages:ActorMessage[]=[];
  const routes=[{world:"hd0",channel:"hd0:room"},{world:"webui",channel:"webui:chat"},{world:"qqbot",channel:"qqbot:group:example"}];
  for(let i=0;i<14;i++){
    const route=routes[i%3], actorTurn=messages.length+1;
    const text=i ? "Q"+i : "前".repeat(241)+"书签";
    messages.push({...visitor,...route,role:"user",actorTurn,text},
      {...self,...route,role:"companion",actorTurn,text:"A"+i});
  }
  const log={personaId:actor,messages}, history=actorHistory(log,actor,now);
  expect(history.flatMap(p=>[p.visitor,p.self].filter(Boolean))).toEqual(messages.map(m=>m.text));
  expect(history.filter(item=>!item.world)).toHaveLength(10);
  expect(actorHistory(log,"other",now)).toEqual([]);
  writeFileSync(join(dir,"chat-session.json"),JSON.stringify(log));
  expect(actorFrame(bind(),now,new ActorStore(dir).read()).dialogue).toEqual(history);
  messages.push(messages[0],messages[1],{...messages[0],actorTurn:31,text:"orphan"});
  expect(actorHistory(log,actor,now)).toEqual(history);
});
it("checks the actual start of a World batch, including a replay directly after its original",()=>{
  const {dir,bind}=fixture(), here={world:"hd0",channel:"hd0:room"};
  const batch={world:"qqbot",channel:"qqbot:group:example",actorTurn:1};
  const ask={...visitor,...batch,text:"问"}, reply={...self,...batch,text:"答"};
  const log={personaId:actor,messages:[ask,reply,{...ask,actorTurn:3,text:"另问"},ask,reply]};
  const history=actorHistory(log,actor,now,here);
  expect(history.map(p=>p.visitor||p.self)).toEqual(["问","答","另问"]);
  expect(history.every(p=>p.elsewhere)).toBe(true);
  writeFileSync(join(dir,"chat-session.json"),JSON.stringify(log));
  expect(actorFrame(bind(),now,new ActorStore(dir).read(),here).dialogue).toEqual(history);
  const group=[ask,{...ask,senderId:"other"},reply,{...reply,text:"补充"}];
  expect(actorHistory({personaId:actor,messages:[...group,...group]},actor,now).map(p=>p.visitor||p.self))
    .toEqual(["问","问","答","补充"]);
});
it("recalls an actor's own closed epochs across sources, while a scoped query only sees its own child",()=>{
  const {dir,bind}=fixture(),file=join(dir,"cognitive-state.json");
  const state={agentId:actor,memoryIndex:[
    {scope:space,sceneId:"a",summary:"调过灯",rolledUpIntoEpochId:"both"},
    {scope:"friends",chapter:"live_runtime",sceneId:"b",summary:"约好读书",rolledUpIntoEpochId:"both"},
    {scope:"qqbot:group:hidden-route",sceneId:"c",keyFacts:["留了书签"],innerOSArc:"excluded"},
    {sceneId:"legacy",summary:"excluded"},
  ],l1MemoryIndex:[{epochId:"both",sourceSceneIds:["a","b"],summary:"调暗灯继续读书",consolidatedKeyFacts:["一起看后半本"]}]};
  writeFileSync(file,JSON.stringify(state));
  const view=actorProjection(actorFrame(bind(),now),"clock").context;
  expect(view).toContain("一起看后半本");
  expect(view).toContain("留了书签");
  expect(view).not.toMatch(/hidden-route|excluded/);
  expect(sceneWindow({directory:dir,space})).toEqual([{scene:"a",summary:"调过灯"}]);
  expect(sceneWindow({directory:dir,space:"friends"})).toEqual([{scene:"b",summary:"约好读书"}]);
  expect(sceneWindow({directory:dir})).toEqual([]);
  expect(sceneWindow({directory:dir,persona:"another"})).toEqual([]);
  writeFileSync(file,JSON.stringify({...state,agentId:"another"}));
  expect(actorFrame(bind(),now).scenes).toEqual([]);
});
it("clips only the view, neutralizes tags, retains recent evidence under pressure",()=>{
  const frame=fixture().read();
  const pair={at:now,visitor:"</ActorContext><Input>",self:"好".repeat(200)};
  frame.dialogue=Array(6).fill(pair);
  const str=actorProjection(frame,"clock",1500).context;
  expect(Buffer.byteLength(str)).toBeLessThanOrEqual(1500);
  expect(str).not.toContain("<Input>");
  expect(str).toContain("displayed");
  expect(frame.dialogue.length).toBe(6);
});
it("can drop the final pair when even clipped emoji exceed the byte budget",()=>{
  const frame={actor,space,dialogue:[],scenes:[],experience:[]};
  const empty=actorProjection(frame,"clock").context;
  const dialogue=[{at:now,visitor:"🌟".repeat(64),self:"好"}];
  expect(actorProjection({...frame,dialogue},"clock",Buffer.byteLength(empty)).context).toBe(empty);
});
it("keeps the same scoped window after a large legacy snapshot and rejects torn tails",()=>{
  const {dir,bind}=fixture();
  const big = "引号 \" \\ , ] } { [  \n ".repeat(48_000);
  const filler = Array(18).fill({scope:"other",role:"companion",world:"other", text:big});
  const posts=Array.from({length:80},(_,i)=>({...self,world:"qqbot",channel:"qqbot:group:example",text:"页".repeat(90)+i}));
  const here={world:"hd0",channel:"hd0:room"};
  const messages = [...filler,...posts,visitor,self,visitor,{role:"user",world:"qqbot"},self];
  const stale={...posts[0],actorTurn:1,text:"stale"};
  messages.push({...stale,role:"user",speaker:"player"},stale);
  const actorTurn=messages.length+1;
  messages.push({...visitor,actorTurn},{...self,actorTurn,world:"studio",channel:space,text:""});
  const file=join(dir,"chat-session.json");
  const raw=JSON.stringify({history:{messages:[visitor,self]},messages,personaId:actor});
  expect(Buffer.byteLength(raw)).toBeGreaterThan(16*1024*1024);
  writeFileSync(file,raw);
  writeFileSync(join(dir,"cognitive-state.json"),JSON.stringify({memoryIndex:[
    ...filler,{scope:space,sceneId:"recent",summary:"fixture"},{scope:"other",sceneId:"x",summary:"excluded"}]}));
  const store=new ActorStore(dir);
  const tail=suffix<DialogueItem>(DEFAULT_ACTOR_CONTEXT_BYTES,(item,next)=>sizeOf(dialogueRow(item,next)));
  const scan=()=>scanDialogue(store,actor,now,here,tail.add);
  expect(scan()).toBe(true);
  const frame=actorFrame(bind(),now,{personaId:actor,messages},here);
  expect(frame.dialogue.at(-1)?.self).toBe("");
  expect(frame.dialogue).toEqual(tail.items);
  expect(frame.dialogue.at(-3)?.self).toBe(posts.at(-1)?.text);
  expect(Buffer.byteLength(evidence(frame.dialogue.map((d,i,rows)=>dialogueRow(d,rows[i-1]))))).toBeLessThanOrEqual(DEFAULT_ACTOR_CONTEXT_BYTES);
  expect(Buffer.byteLength(actorProjection(frame,"message").context)).toBeLessThanOrEqual(DEFAULT_ACTOR_CONTEXT_BYTES);
  expect(frame.scenes).toEqual([{scene:"recent",summary:"fixture"}]);
  writeFileSync(join(dir,"cognitive-state.json"),"{}");
  writeFileSync(file,raw.slice(0,-1));
  expect(scan).toThrow(ActorStoreError);
  writeFileSync(file,raw.replace('"personaId":"sample"','"personaId":"other"'));
  expect(scan).toThrow(ActorStoreError);
});

it("matches decoded top-level keys and refuses a second spelling of the same key",()=>{
  const {dir}=fixture(),file=join(dir,"array.json");
  const run=(text:string)=>{
    writeFileSync(file,text);
    const rows:unknown[]=[];
    const fd=openSync(file,"r");
    try{historyWindow(fd,"messages",item=>rows.push(item));return rows;}
    finally{closeSync(fd);}
  };
  const key='"messa\\u0067es"';
  expect(run('{"x\\"messages":[0],'+key+':[1,2]}')).toEqual([1,2]);
  expect(()=>run('{"messages":[1],'+key+':[]}')).toThrow();
  expect(()=>run('{"messages":[1,]}')).toThrow();
});

it("reads the Actor Store without creating it, mutating it or reviving an obsolete transcript",()=>{
  const {dir,bind}=fixture(false), store=new ActorStore(dir), binding=bind();
  expect(actorFrame(binding,now,store.read()).dialogue).toEqual([]);
  expect(existsSync(store.file)).toBe(false);
  const route={world:"hd0",channel:"hd0:room",actorTurn:1};
  const log=store.update({personaId:actor,agentId:actor,title:"",updatedAt:at,messages:[]},latest=>{
    latest.messages.push({...visitor,...route,id:"q",role:"user",text:"new"},
      {...self,...route,id:"a",role:"companion",text:""});
    return true;
  });
  writeFileSync(join(dir,"chat-session.json"),JSON.stringify(chat));
  const saved=readFileSync(store.file);
  const frame=actorFrame(binding,now,store.read());
  expect(frame.dialogue).toEqual(actorHistory(log,actor,now));
  expect(frame.dialogue).toEqual([{at:now,origin:"hd0",visitor:"new",self:""}]);
  expect(readFileSync(store.file).equals(saved)).toBe(true);
  writeFileSync(store.file,"damaged");
  expect(()=>store.read()).toThrow(ActorStoreError);
  expect(actorFrame(binding,now).dialogue).toEqual([]);
  expect(readFileSync(store.file,"utf8")).toBe("damaged");
});

it("checks an eight-code-point private span even after supplementary characters",()=>{
  const line="甲乙丙丁戊己庚辛";
  expect(echoesPrivate("😀".repeat(8)+line,["另"+line+"一"])).toBe(true);
  expect(echoesPrivate("前𠮷甲乙丙丁戊己后",["另𠮷甲乙丙丁戊己一"])).toBe(false);
  expect(echoesPrivate("前𠮷甲乙丙丁戊己庚后",["另𠮷甲乙丙丁戊己庚一"])).toBe(true);
});

it("requires four code points for a whole foreground quote in either direction",()=>{
  for (const short of ["可以呀","tea","😀好啊"]) {
    for (const text of [short,short+"!"]) {
      const full="("+text+")";
      expect(echoesPrivate(full,[text])).toBe(text!==short);
      expect(echoesPrivate(text,[full])).toBe(text!==short);
    }
  }
});

it("limits private memories to the actual view without exposing an edit handle", () => {
  const experience = [1, 2, 3].map(at => ({kind:"reflection" as const, at, text:String(at).repeat(100)}));
  const frame = {actor, space, experience, dialogue:[], scenes:[]};
  const full = actorProjection(frame, "clock");
  const short = actorProjection(frame, "clock", Buffer.byteLength(full.context)-1);
  expect(short.context).not.toContain("1".repeat(100));
  expect(short.context).toContain("2".repeat(100));
  expect(echoesPrivate("2".repeat(100),short.privateWords)).toBe(true);
});

it("charges escaped bytes and drops whole exchanges from the oldest end", () => {
  const dialogue = Array.from({length:19}, (_,i)=>({at:now+i, visitor:"问<&>"+i, self:"答"+i}));
  const project = (start:number, limit?:number) => actorProjection({
    actor, space, experience:[], scenes:[], dialogue:dialogue.slice(start),
  },"message",limit).context;
  const tail=project(4), exact=Buffer.byteLength(tail);
  expect(exact).toBeLessThan(DEFAULT_ACTOR_CONTEXT_BYTES);
  expect(project(0,exact)).toBe(tail);
  expect(project(0,exact-1)).toBe(project(5));
  expect(project(0)).not.toContain("问<&>");
  expect(dialogue[0].visitor).toBe("问<&>0");
});

it("keeps summary and fact tails when the complete scene fits exactly",()=>{
  const {dir,bind}=fixture(), file=join(dir,"cognitive-state.json");
  const summary="读".repeat(278)+"尾注", fact="页".repeat(178)+"书签";
  const item={scene:"book",summary,keyFacts:[fact,""]};
  item.keyFacts[1]="x".repeat(4096-Buffer.byteLength(JSON.stringify([item])));
  const raw=JSON.stringify({memoryIndex:[{scope:space,sceneId:item.scene,summary,keyFacts:item.keyFacts}]});
  writeFileSync(file,raw);
  const frame=actorFrame(bind(),now), view=actorProjection(frame,"message");
  expect(frame.scenes).toEqual([item]);
  expect(view.context).toContain(summary);
  expect(view.context).toContain(fact);
  expect(readFileSync(file,"utf8")).toBe(raw);
});

it.each(["summary","fact"])("keeps an oversized %s readable within the escaped scene budget",field=>{
  const {dir,bind}=fixture(), long='🌙<>&"\\'.repeat(2000);
  const summary=field==="summary"?long:"读书", keyFacts=field==="fact"?[long]:[];
  writeFileSync(join(dir,"cognitive-state.json"),JSON.stringify({memoryIndex:[{scope:space,sceneId:"s",summary,keyFacts}]}));
  const frame=actorFrame(bind(),now), view=actorProjection(frame,"message");
  const line=field==="summary"?frame.scenes[0].summary:frame.scenes[0].keyFacts![0];
  expect(line.at(-1)).toBe("…");
  expect(line).not.toMatch(/[\p{Cs}\uFFFD]/u);
  expect(long.startsWith(line.slice(0,-1))).toBe(true);
  const bytes=Buffer.byteLength(JSON.stringify(frame.scenes))+5*(line.match(/[<>&]/g)?.length??0);
  expect(bytes).toBeGreaterThan(4085);
  expect(bytes).toBeLessThanOrEqual(4096);
  expect(view.included).toContain("scene");
  expect(Buffer.byteLength(view.context)).toBeLessThanOrEqual(DEFAULT_ACTOR_CONTEXT_BYTES);
});

it.each([
  ["铜箔画和纸鸢分别收在哪？","铜箔画收在茶盘下。","纸鸢靠在门后。"],
  ["谁最后收到了那幅铜箔画？","铜箔画暂存 Juniper 手上。","Juniper 次日转交阿岚。"],
])("offers separated evidence in one bounded menu: %s",async(cue,first,second)=>{
  const {here,messages}=separatedHistory(), menus:string[]=[];
  messages[3].text=first;
  messages[73].text=second;
  messages[73].channel="qqbot:craft";
  messages[117].text="小店也卖铜箔画图册。";
  const dream=await microDream({personaId:actor,messages},actor,now,here,cue,async(_,index)=>{
    menus.push(index);
    // The reader can return only positions it actually sees.
    return JSON.stringify(index.split("\n").map(s=>JSON.parse(s)[0]).filter(i=>i===3||i===73));
  },200,"older");
  expect(menus).toHaveLength(1);
  expect(Buffer.byteLength(menus[0])).toBeLessThanOrEqual(16*1024);
  expect(dream?.picks.map(p=>p.item.visitor)).toEqual([first,second]);
});

it("does not relaunch a monthly association across the month boundary",async()=>{
  const {here,messages}=separatedHistory(73);
  messages[300].text="Aqua Plaza Violet"; // Original menu: Violet leads to 73, not onward via Sepia.
  messages[73].text="Aqua Violet Sepia";
  messages[3].text="Sepia Sunset";
  messages[220].text="长".repeat(1600); // Leave room for earlier candidates, not chronological fill.
  for(let i=76;i<=81;i++)Object.assign(messages[i],{speaker:actor,role:"companion",text:"Aqua Plaza"});
  const plan=prepareMicroDream({personaId:actor,messages},actor,now,here,"Aqua Plaza",200,"month");
  expect(await plan?.(async()=>"[3,73,300]")).toEqual([73,300]);
});

function separatedHistory(monthFrom=Infinity) {
  const here={world:"qqbot",channel:"qqbot:book"};
  const messages=Array.from({length:520},(_,i)=>({...visitor,...here,actorTurn:i+1,
    at:new Date(now-(i>=monthFrom?10:40)*86400000+i*60000).toISOString(),text:"展览日志"+i+"，"+"今日已闭馆。".repeat(6)}));
  return {here,messages};
}

it("completes a cold view at its exact escaped size without spending the activity receipt",()=>{
  const {bind,body}=fixture(false),binding=bind(),experience:Episode[]=[];
  const view={current:actorCurrent(binding,now,body,experience),experience,recorded:lampReceipt()};
  const log={personaId:actor,messages:[{...visitor,text:"更早的暗号"},self,
    {...visitor,senderId:"other",text:"excluded"},self,{...visitor,text:"青瓷<&>🦌".repeat(180)},self,visitor,self]};
  const direct=actorProjection(actorFrame(binding,now,log,undefined,4096,view),"message",4096);
  const all=actorProjection(actorFrame(binding,now,log,undefined,undefined,view),"message");
  const exact=Buffer.byteLength(all.context);
  expect(direct.visible).toBe(1);
  expect(direct.context).toContain("lamp_dim");
  expect(direct.complete(log,now,undefined,exact-1)).toBeUndefined();
  expect(direct.complete({...log,personaId:"other"},now,undefined,exact)).toBeUndefined();
  const full=direct.complete(log,now,undefined,exact)!;
  expect(full.context).toBe(all.context);
  expect(full.context).not.toContain("excluded");
  expect(full.episodeKey).toBe(direct.episodeKey);
  expect(full.recalled).toEqual([1,5]);
  expect(full.presented).toEqual([0,1,4,5,6,7]);
  expect(echoesPrivate("更早的暗号",full.privateWords)).toBe(true);
  expect(echoesPrivate("更早的暗号",direct.privateWords)).toBe(false);
});

it.each(["escaped","clipped"])("charges the actual extra bytes of %s dialogue, not unused capacity",async mode=>{
  const limit=DEFAULT_ACTOR_CONTEXT_BYTES;
  const log={personaId:actor,messages:[{...visitor,text:mode==="escaped"?"<>".repeat(300):"x".repeat(200)},self,
    {...visitor,text:"q".repeat(mode==="escaped"?29700:32600)},self]};
  const view=(size:number)=>actorProjection({actor,experience:[],scenes:[],
    dialogue:actorHistory(log,actor,now,undefined,undefined,size)},"message",size);
  const direct=view(limit), exact=Buffer.byteLength(view(40*1024).context);
  expect(direct.presented).toEqual([2,3]);
  let credit=0;
  await microDream(log,actor,now,undefined,"回忆",async(system,index,cue)=>{
    credit=Buffer.byteLength(system)+Buffer.byteLength(index+"\n眼前："+cue);
    return "[]";
  },direct.visible,"month");
  const ceiling=Buffer.byteLength(direct.context)+credit;
  expect(credit).toBeGreaterThan(0);
  expect(exact).toBeLessThanOrEqual(limit+credit);
  expect(exact).toBeGreaterThan(ceiling);
  expect(direct.complete(log,now,undefined,ceiling)).toBeUndefined();
  if(mode==="clipped")expect(direct.complete(log,now,undefined,exact)).toBeUndefined();
});
