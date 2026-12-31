import {it,expect,vi} from "vitest";
import { ContextPerception } from "@prism-shadow/ema-cognition/context-perception.js";
import { SimpleEmaRouter, SqliteWorldStore, type EmaCtx } from "@prism-shadow/ema-world";
import { formatBatchToXml } from "@prism-shadow/ema-cognition/input-xml.js";
import {createQQBotWorld} from "../src/index.js";

function setup(accepted?:Promise<boolean>,nickname="fixture"){
 vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
 const store=SqliteWorldStore.open(":memory:","qqbot");
 const live:string[]=[],queued:string[]=[],stages:string[]=[],names:string[]=[];
 const notices:unknown[]=[];
 let now=1766000000000,i=1;
 const scope={world:"qqbot",channel:"qqbot:group:ROOM",actor:"fixture"},tracker=new ContextPerception();
 const world=createQQBotWorld({
  config:{dbPath:":memory:",appId:"fixture",transport:"passive",sandbox:true,observerToken:"fixture",
   observerContextMessages:2,observerBotUserId:"801",observerGroups:["700"],
   observerGroupMap:{ROOM:"700"},observerUserMap:{ONE:"800"}},
  store,now:()=>now,onInbound:m=>{live.push(m.id);names.push(m.sender.name);}
 });
 world.bindContextPerception(m=>{
  notices.push(m);
  if(accepted)return {accepted,bind(){},supersede(){stages.push("superseded");}};
  return tracker.capture(scope,stage=>stages.push(stage));
 });
 const service=world.start({router:new SimpleEmaRouter(),inputBatcher:{push(m:{id:string}){queued.push(m.id);}}} as unknown as EmaCtx);
 function relay(text:string,id=++i,user=800,group=700,auth=true){
  world.ingestObserverPush({post_type:"message",message_type:"group",group_id:group,self_id:888,user_id:user,message_id:id,
   time:Math.floor(now/1000),raw_message:text,sender:{nickname}},{authenticatedSource:auth});
 }
 const official=(content:string)=>world.handleInboundEvent({eventType:"GROUP_MESSAGE_CREATE",data:{id:"new-"+(++i),group_openid:"ROOM",
  content,author:{member_openid:"ONE"},timestamp:new Date(now).toISOString()}});
 async function advance(ms:number){now+=ms;await vi.advanceTimersByTimeAsync(ms);await new Promise<void>(r=>setImmediate(r));}
 async function read(message:any){
  const batch=await world.ensureBatchFacesEnriched([message]);
  const turn=tracker.turn(scope,true);
  const xml=formatBatchToXml(batch,{contextLine:turn.include});
  return {xml,turn};
 }
 return {world,store,live,queued,stages,notices,relay,official,advance,read,names,
  close(){service.dispose();store.close();vi.useRealTimers();}};
}

it("uses the same anonymous names in group context and live follow-ups",async()=>{
 const x=setup(undefined,"");
 try{
  x.relay("first",11,91001234);x.relay("second",12,91001235);
  const {xml}=await x.read(await x.official("now"));
  const names=Array.from(xml.matchAll(/sender="([^"]+)"/g),m=>m[1]);
  expect(new Set(names).size).toBe(2);
  expect(xml).not.toMatch(/91001234|91001235/);
  await x.advance(1200);
  x.relay("later",13,91001234);await x.advance(1200);
  expect(x.names[1]).toBe(names[0]);
 }finally{x.close();}
});

it("closed relay is a passive observation, not an input, a wake or permission; only real lines handed off are credited",async()=>{
 const x=setup();
 try{
  x.relay("old",10);x.relay("old",10);x.relay("self",11,801);
  x.relay("untrusted",12,800,700,false);x.relay("unmapped",13,800,900);
  x.relay("ignored",14,802);x.relay("prior-1",15);x.relay("prior-2",16);
  await x.advance(10000);
  expect(x.live).toEqual([]);expect(x.queued).toEqual([]);
  expect(x.notices).toEqual(Array(3).fill({channel:"qqbot:group:ROOM",sender:"obs:800",reason:"reply-unavailable"}));
  expect(x.store.getActiveReplyWindow("qqbot:group:ROOM",1766000010000)).toBeFalsy();
  const current=await x.official("new line");
  await x.advance(1200);
  const {xml,turn}=await x.read(current);
  expect(xml).not.toContain("old");
  expect(xml).toContain("prior-1");expect(xml).toContain("prior-2");
  expect(xml).toContain("new line");expect(xml).not.toContain("obs:800");
  expect(x.stages).toEqual(["observed","observed","observed"]);
  turn.submitted();turn.settled(true);
  expect(x.stages).toEqual(["observed","observed","observed","included","included","contextReturned","contextReturned"]);
  x.relay("prior-2",16);await x.advance(1500);
  expect(x.live).toHaveLength(1);expect(x.queued).toHaveLength(1);
  x.relay("normal");await x.advance(1500);
  expect(x.live).toHaveLength(2);expect(x.queued).toHaveLength(2);
  expect(x.notices).toHaveLength(3);
 }finally{x.close();}
});
it.each(["denied","rejected","accepted","official","stale","rebound"] as const)(
 "only confirmed context suppresses a real open-window retry (%s)",async outcome=>{
 const ack=Promise.withResolvers<boolean>(), x=setup(ack.promise);
 try{
  if(outcome==="rebound")x.world.setDefaultPersona("A");
  x.relay("follow",101);
  if(outcome==="denied")ack.resolve(false);
  await x.advance(10);
  expect(x.queued).toEqual([]);
  const official=await x.official(outcome==="official"?"follow":"other");
  x.relay("follow",101,800,700,false);
  await x.advance(900);
  expect(x.queued).toEqual([official.id]);
  x.relay("follow",101);x.relay("follow",101);
  await x.advance(900);
  if(outcome!=="denied")expect(x.queued).toEqual([official.id]);
  if(outcome==="stale"){await x.advance(120001);ack.resolve(false);}
  else if(outcome==="rebound"){x.world.setDefaultPersona("B");ack.resolve(false);}
  else if(outcome==="rejected")ack.reject(Error("IPC failed"));
  else if(outcome!=="denied")ack.resolve(true);
  await x.advance(1000);
  const expected=outcome==="denied"||outcome==="rejected"
    ? [official.id,expect.stringMatching(/^obs_flow_101_/)] : [official.id];
  expect(x.queued).toEqual(expected);
  expect(x.live).toEqual(expected);
  expect(x.notices).toHaveLength(1);
  expect(x.stages).toEqual(outcome==="official"?["superseded"]:[]);
 }finally{x.close();}
});
it("an observer replica arriving before the official envelope never steals a live turn",async()=>{
 const x=setup();
 try{
  x.relay("one");await x.advance(550);
  const message=await x.official("one");await x.advance(1800);
  const {xml,turn}=await x.read(message);
  turn.submitted();turn.settled(true);
  expect(x.stages).toEqual(["observed","superseded"]);
  expect(xml).not.toContain("GroupContext");
  expect(x.queued).toHaveLength(1);expect(x.live).toHaveLength(1);
 }finally{x.close();}
});
it("expired observer text is never credited and a new official input cannot replay it",async()=>{
 const x=setup();
 try{
  x.relay("expired");await x.advance(3600100);
  const {xml,turn}=await x.read(await x.official("new"));
  turn.submitted();turn.settled(true);
  expect(xml).not.toContain("expired");
  expect(x.stages).toEqual(["observed"]);
 }finally{x.close();}
});
