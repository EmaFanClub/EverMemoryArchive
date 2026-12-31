import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {actorDigest} from "@prism-shadow/ema-actor/cognition/actor-session.js";
import {actorBinding} from "@prism-shadow/ema-actor/cognition/actor-turn.js";
import {sharedRoute} from "@prism-shadow/ema-actor/contact.js";
import {sharedRecall,sharedWorldTurn,sharedPrivateTurn,sharedHint} from "@prism-shadow/ema-actor/cognition/shared-moments.js";
import {actorFrame,actorProjection} from "../src/cognition/projection.js";
const world={world:"garden",channel:"plot",account:"npc",people:["guest","same-guest"]};
const t=Date.UTC(2026,11,19,9);
type Window=ReturnType<typeof sharedWorldTurn>;
const live=()=>{};
const draw=(w:Window,check=live)=>w?.invitation("offer",{activity:"draw",when:"tonight"},check);
const response=(w:Window,ref=1,state="accepted")=>w?.invitation("answer",{ref,state},live);
function offer(w:Window,posted:boolean,at:number){
 draw(w);
 return w?.finish(posted,at);
}
function answer(w:Window,reply:string,at:number){
 response(w,1,reply);
 return w?.finish(false,at);
}
function fixture(){
 const root=mkdtempSync(join(tmpdir(),"ema-moment-")),dir=join(root,"actor");
 mkdirSync(dir);
 const key=actorDigest(dir),state=join(root,key);
 mkdirSync(state,{mode:0o700});
 const save=(k:string,v:unknown)=>writeFileSync(join(state,k+".json"),JSON.stringify(v),{mode:0o600});
 const g={key,space:"private",actor:"actor",project:"p",v:1,source:"f".repeat(64)};
 save("grant",g);
 const grant={...g,since:t,offset:480,route:sharedRoute(world),activities:["draw","swim"]};
 save("shared-access",grant);
 const b=actorBinding(dir,"p","private",root)!;
 const input=(at:number,id=String(at),sender="guest")=>({at,inputs:[{at,sender,id,content:"来信秘密花园"}]});
 const turn=(at:number,id?:string,sender?:string)=>sharedWorldTurn(b,world,input(at,id,sender));
 const reply=(i:number,label:string)=>answer(turn(t+i),label,t+i);
 return {state,save,b,grant,input,turn,reply,read:(now=t+500)=>sharedRecall(b,now),close:()=>rmSync(root,{recursive:true,force:true})};
}
it("a received answer is distinct from an actual offer; before/during/past are observations",()=>{
 const f=fixture();
 try{
  expect(offer(f.turn(t),false,t)).toBe(false);
  expect(f.reply(1,"accepted")).toBe(false);
  expect(offer(f.turn(t+2),true,t+2)).toBe(true);
  expect(f.read()[0]?.state).toBe("offered");
  expect(f.reply(3,"accepted")).toBe(true);
  expect(response(f.turn(t+4))).toBeUndefined();
  expect(f.read()[0]).toMatchObject({from:"garden",activity:"draw",state:"accepted",period:"before",before:"offered"});
  expect(f.read(t+3600000)[0]?.period).toBe("during");
  expect(f.read(t+9*3600000)[0]?.period).toBe("past");
  expect(f.read(t+8*86400000)).toHaveLength(0);
  for(const e of ["message","arrival","call","clock","presence"] as const){
    const p=actorProjection(actorFrame(f.b,t+3600000),e);
    expect(p.context).toContain("accepted");
    expect(p.context).not.toContain("来信秘密花园");
    expect(p.shared?.[0]?.state).toBe("accepted");
    expect(p.included).toContain("shared");
  }
  expect(f.reply(4,"deferred")).toBe(true);
  expect(f.reply(5,"declined")).toBe(true);
  expect(f.reply(6,"accepted")).toBe(false);
  expect(f.read()[0]?.state).toBe("declined");
  const saved=readFileSync(join(f.state,"shared-moments.json"),"utf8");
  expect(saved).not.toMatch(/来信|guest|npc|plot|secret|trigger|task|wake|jobs/);
 }finally{f.close();}
});
it("old receipts, stranger, actor/channel drift, invented choices, mixed turns and revocation do not bind",()=>{
 const f=fixture();
 try{
  expect(f.turn(t-1)).toBeUndefined();
  expect(f.turn(t,undefined,"unknown")).toBeUndefined();
  for(const patch of [{channel:"another"},{account:"other"},{people:["wrong"]}]){
   expect(sharedWorldTurn(f.b,{...world,...patch},f.input(t))).toBeUndefined();
  }
  const mixed={at:t,inputs:[...f.input(t).inputs,...f.input(t,"bad","someone").inputs]};
  expect(sharedWorldTurn(f.b,world,mixed)).toBeUndefined();
  expect(offer(f.turn(t),true,t)).toBe(true);
  expect(response(sharedWorldTurn(f.b,world,{at:t+2,inputs:[]}))).toBeUndefined();
  expect(response(f.turn(t,"concurrent"))).toBeUndefined();
  expect(response(f.turn(t+4,"0"),4)).toBeUndefined();
  expect(f.reply(4,"different")).toBe(false);
  const slow=f.turn(t+5);
  expect(f.reply(7,"unclear")).toBe(true);
  expect(answer(slow,"accepted",t+8)).toBe(false);
  expect(answer(f.turn(t+10,String(t+7)),"accepted",t+10)).toBe(false);
  expect(f.reply(11,"accepted")).toBe(true);
  const stale=f.turn(t+12);
  unlinkSync(join(f.state,"shared-access.json"));
  expect(f.read()).toEqual([]);
  expect(answer(stale,"declined",t+13)).toBe(false);
  f.save("shared-access",{...f.grant,since:t+14});
  expect(f.read()).toEqual([]);
 }finally{f.close();}
});
it("private corrections do not travel back to the source; no other person's rights are inherited",()=>{
 const f=fixture();
 try{
  expect(offer(f.turn(t),true,t)).toBe(true);
  f.reply(1,"accepted");
  const local=sharedPrivateTurn(f.b,f.input(t+2,"mine","player"));
  expect(draw(local)).toBeUndefined();
  expect(answer(local,"deferred",t+3)).toBe(true);
  expect(f.read()[0]?.state).toBe("deferred");
  expect(f.turn(t+5)?.rows).toHaveLength(0);
  expect(sharedHint(f.turn(t+5),"world")).not.toContain("deferred");
  expect(answer(sharedPrivateTurn(f.b,f.input(t+6,"me","player")),"different",t+6)).toBe(true);
  expect(f.read()).toEqual([]);
 }finally{f.close();}
});
it("only a real task call and an acknowledged invitation produce a shared memory",()=>{
 const f=fixture();
 try{
  const a=f.turn(t)!,b=f.turn(t+1)!;
  expect(sharedHint(a,"world")).not.toMatch(/<Shared:|penguin|invite offer/);
  expect(a).not.toHaveProperty("invite");
  expect(a).not.toHaveProperty("commit");
  expect(a).not.toHaveProperty("choices");
  expect(a.invitation(undefined,{},live)?.actions).toEqual({offer:{
    activity:["draw","swim"],when:{soon:"一会儿",today:"今天",tonight:"今晚",tomorrow:"明天",tomorrowNight:"明晚",later:"改天"}
  }});
  expect(response(a)).toBeUndefined();
  expect(a.invitation("offer",{activity:"draw",when:"never"},live)).toBeUndefined();
  expect(a.invitation("offer",{activity:"draw",when:"today",to:"another"},live)).toBeUndefined();
  expect(()=>draw(a,()=>{throw Error("expired");})).toThrow("expired");
  expect(draw(a)).toEqual({stage:"queued"});
  expect(a.invitation("offer",{activity:"draw",when:"tomorrow"},live)).toBeUndefined();
  expect(b.finish(true,t+1)).toBe(false);
  expect(draw(b)).toBeUndefined();
  expect(a.finish(false,t+2)).toBe(false);
  const c=f.turn(t+3)!;
  expect(offer(c,true,t+3)).toBe(true);
  expect(c.finish(true,t+4)).toBe(false);
  const d=f.turn(t+5)!;
  expect(response(d,99)).toBeUndefined();
  expect(response(d)).toEqual({stage:"queued"});
  expect(d.finish(false,t+5)).toBe(true);
 }finally{f.close();}
});
it("binds the chosen activity and time once even when the grant repeats an activity",()=>{
 const f=fixture();
 try{
  f.save("shared-access",{...f.grant,activities:["swim","swim"]});
  const w=f.turn(t)!;
  expect(w.invitation(undefined,{},live)).toMatchObject({actions:{offer:{activity:["swim"]}}});
  expect(draw(w)).toBeUndefined();
  expect(w.invitation("offer",{activity:"swim",when:"tomorrowNight"},live)).toEqual({stage:"queued"});
  expect(w.finish(true,t)).toBe(true);
  expect(f.read()[0]).toMatchObject({activity:"swim",when:"tomorrowNight",state:"offered"});
 }finally{f.close();}
});
it("retires only the invitation whose withdrawal was actually delivered",()=>{
 const f=fixture();
 try{
  expect(offer(f.turn(t),true,t)).toBe(true);
  expect(offer(f.turn(t+1),true,t+1)).toBe(true);
  for(const [i,posted] of [[2,false],[3,true]] as const){
   const w=f.turn(t+i)!;
   expect(w.invitation("withdraw",{ref:99},live)).toBeUndefined();
   expect(w.invitation("withdraw",{ref:1},live)).toEqual({stage:"queued"});
   expect(w.finish(posted,t+i)).toBe(posted);
   expect(f.read().find(row=>row.ref===1)?.state).toBe(posted?"withdrawn":"offered");
   expect(f.read().find(row=>row.ref===2)?.state).toBe("offered");
  }
 }finally{f.close();}
});
