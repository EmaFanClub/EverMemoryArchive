import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {actorDigest,actorBinding,actorFrame,actorProjection,sharedRoute,sharedRecall,sharedWorldTurn,
  sharedPrivateTurn,sharedHint} from "../src/cognition/actor-turn.js";
const world={world:"garden",channel:"plot",account:"npc",people:["guest","same-guest"]};
const t=Date.UTC(2026,11,19,9);
type Window=ReturnType<typeof sharedWorldTurn>;
const live=()=>{};
const draw=(w:Window)=>w?.choices.find(c=>c.label==="记录已发出的邀请：draw");
const response=(w:Window,ref=1)=>w?.choices.find(c=>c.label.startsWith("记录对方")&&c.label.endsWith("（#"+ref+"）"));
function offer(w:Window,posted:boolean,at:number){
 draw(w)?.run(live,"今晚");
 return w?.finish(posted,at);
}
function answer(w:Window,focus:string,at:number){
 response(w)?.run(live,focus);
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
 const reply=(i:number,focus:string)=>answer(turn(t+i),focus,t+i);
 return {state,save,b,grant,input,turn,reply,read:(now=t+500)=>sharedRecall(b,now),close:()=>rmSync(root,{recursive:true,force:true})};
}
it("a received answer is distinct from an actual offer; before/during/past are observations",()=>{
 const f=fixture();
 try{
  expect(offer(f.turn(t),false,t)).toBe(false);
  expect(f.reply(1,"明确答应")).toBe(false);
  expect(offer(f.turn(t+2),true,t+2)).toBe(true);
  expect(f.read()[0]?.state).toBe("offered");
  expect(f.reply(3,"明确答应")).toBe(true);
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
  expect(f.reply(4,"改天再说")).toBe(true);
  expect(f.reply(5,"明确拒绝")).toBe(true);
  expect(f.reply(6,"明确答应")).toBe(false);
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
  expect(f.reply(4,"并非本人")).toBe(false);
  const slow=f.turn(t+5);
  expect(f.reply(7,"回应未明")).toBe(true);
  expect(answer(slow,"明确答应",t+8)).toBe(false);
  expect(answer(f.turn(t+10,String(t+7)),"明确答应",t+10)).toBe(false);
  expect(f.reply(11,"明确答应")).toBe(true);
  const stale=f.turn(t+12);
  unlinkSync(join(f.state,"shared-access.json"));
  expect(f.read()).toEqual([]);
  expect(answer(stale,"明确拒绝",t+13)).toBe(false);
  f.save("shared-access",{...f.grant,since:t+14});
  expect(f.read()).toEqual([]);
 }finally{f.close();}
});
it("private corrections do not travel back to the source; no other person's rights are inherited",()=>{
 const f=fixture();
 try{
  expect(offer(f.turn(t),true,t)).toBe(true);
  f.reply(1,"明确答应");
  const local=sharedPrivateTurn(f.b,f.input(t+2,"mine","player"));
  expect(draw(local)).toBeUndefined();
  expect(answer(local,"改天再说",t+3)).toBe(true);
  expect(f.read()[0]?.state).toBe("deferred");
  expect(f.turn(t+5)?.rows).toHaveLength(0);
  expect(sharedHint(f.turn(t+5),"world")).not.toContain("deferred");
  expect(answer(sharedPrivateTurn(f.b,f.input(t+6,"me","player")),"并非本人",t+6)).toBe(true);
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
  expect(a.choices).toHaveLength(2);
  const pick=draw(a)!;
  expect(pick.focus).toContain("今晚");
  expect(pick.run(live)).toBeUndefined();
  expect(pick.run(live,"secret")).toBeUndefined();
  expect(()=>pick.run(()=>{throw Error("expired");},"今晚")).toThrow("expired");
  expect(pick.run(live,"今晚")).toEqual({stage:"queued"});
  expect(pick.run(live,"明天")).toBeUndefined();
  expect(b.finish(true,t+1)).toBe(false);
  expect(draw(b)?.run(live,"今晚")).toBeUndefined();
  expect(a.finish(false,t+2)).toBe(false);
  const c=f.turn(t+3)!;
  expect(offer(c,true,t+3)).toBe(true);
  expect(c.finish(true,t+4)).toBe(false);
  const d=f.turn(t+5)!;
  expect(response(d,99)).toBeUndefined();
  expect(response(d)?.run(live,"明确答应")).toEqual({stage:"queued"});
  expect(d.finish(false,t+5)).toBe(true);
 }finally{f.close();}
});
it("retires only the invitation whose withdrawal was actually delivered",()=>{
 const f=fixture();
 try{
  expect(offer(f.turn(t),true,t)).toBe(true);
  expect(offer(f.turn(t+1),true,t+1)).toBe(true);
  for(const [i,posted] of [[2,false],[3,true]] as const){
   const w=f.turn(t+i)!;
   const withdraw=w.choices.find(c=>c.label.startsWith("记录我已撤回")&&c.label.endsWith("（#1）"))!;
   expect(withdraw.run(live,"今晚")).toBeUndefined();
   expect(withdraw.run(live)).toEqual({stage:"queued"});
   expect(w.finish(posted,t+i)).toBe(posted);
   expect(f.read().find(row=>row.ref===1)?.state).toBe(posted?"withdrawn":"offered");
   expect(f.read().find(row=>row.ref===2)?.state).toBe("offered");
  }
 }finally{f.close();}
});
