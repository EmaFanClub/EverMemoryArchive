import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync,unlinkSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {actorDigest,actorBinding,actorFrame,actorProjection,sharedRoute,sharedRecall,sharedWorldTurn,
  sharedPrivateTurn,sharedHint} from "../src/cognition/actor-turn.js";
const world={world:"garden",channel:"plot",account:"npc",people:["guest","same-guest"]};
const t=Date.UTC(2026,11,19,9);
const invite={move:"offer",activity:"draw",when:"tonight"};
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
 const reply=(i:number,move:string,ref=1)=>turn(t+i)?.commit({move,ref},false,t+i);
 return {state,save,b,grant,input,turn,reply,read:(now=t+500)=>sharedRecall(b,now),close:()=>rmSync(root,{recursive:true,force:true})};
}
it("a received answer is distinct from an actual offer; before/during/past are observations",()=>{
 const f=fixture();
 try{
  expect(f.turn(t)?.commit(invite,false,t)).toBe(false);
  expect(f.reply(1,"accept")).toBe(false);
  expect(f.turn(t+2)?.commit(invite,true,t+2)).toBe(true);
  expect(f.read()[0]?.state).toBe("offered");
  expect(f.reply(3,"accept")).toBe(true);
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
  expect(f.reply(4,"later")).toBe(true);
  expect(f.reply(5,"pass")).toBe(true);
  expect(f.reply(6,"accept")).toBe(false);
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
  expect(f.turn(t)?.commit({...invite,secret:"data"},true,t)).toBe(false);
  expect(f.turn(t)?.commit({...invite,activity:"secret"},true,t)).toBe(false);
  expect(f.turn(t)?.commit(invite,true,t)).toBe(true);
  expect(sharedWorldTurn(f.b,world,{at:t+2,inputs:[]})?.commit({move:"accept",ref:1},false,t+3)).toBe(false);
  expect(f.turn(t+4,"0")?.commit({move:"accept",ref:4},false,t+6)).toBe(false);
  const slow=f.turn(t+5);
  expect(f.reply(7,"unclear")).toBe(true);
  expect(slow?.commit({move:"accept",ref:1},false,t+8)).toBe(false);
  expect(f.turn(t+10,String(t+7))?.commit({move:"accept",ref:1},false,t+10)).toBe(false);
  expect(f.reply(11,"accept")).toBe(true);
  const stale=f.turn(t+12);
  unlinkSync(join(f.state,"shared-access.json"));
  expect(f.read()).toEqual([]);
  expect(stale?.commit({move:"pass",ref:1},false,t+13)).toBe(false);
  f.save("shared-access",{...f.grant,since:t+14});
  expect(f.read()).toEqual([]);
 }finally{f.close();}
});
it("private corrections do not travel back to the source; no other person's rights are inherited",()=>{
 const f=fixture();
 try{
  expect(f.turn(t)?.commit(invite,true,t)).toBe(true);
  f.reply(1,"accept");
  const local=sharedPrivateTurn(f.b,f.input(t+2,"mine","player"));
  expect(local?.commit({move:"later",ref:1},false,t+3)).toBe(true);
  expect(f.read()[0]?.state).toBe("deferred");
  expect(f.turn(t+5)?.rows).toHaveLength(0);
  expect(sharedHint(f.turn(t+5),"world")).not.toContain("deferred");
  expect(sharedPrivateTurn(f.b,f.input(t+6,"me","player"))?.commit({move:"different",ref:1},false,t+6)).toBe(true);
  expect(f.read()).toEqual([]);
 }finally{f.close();}
});
it("only a real task call and an acknowledged invitation produce a shared memory",()=>{
 const f=fixture();
 try{
  const a=f.turn(t)!,b=f.turn(t+1)!;
  expect(sharedHint(a,"world")).not.toContain("<Shared:");
  expect(a.invite("offer","missing","tonight")).toBeUndefined();
  expect(a.invite("offer",invite.activity,invite.when)).toEqual({stage:"queued"});
  expect(a.invite("offer",invite.activity,invite.when)).toBeUndefined();
  expect(b.finish(true,t+1)).toBe(false);
  expect(a.finish(false,t+2)).toBe(false);
  const c=f.turn(t+3)!;
  c.invite("offer",invite.activity,invite.when);
  expect(c.finish(true,t+3)).toBe(true);
  expect(c.finish(true,t+4)).toBe(false);
  const d=f.turn(t+5)!;
  expect(d.invite("accept","99")).toBeUndefined();
  expect(d.invite("accept","1")).toEqual({stage:"queued"});
  expect(d.finish(false,t+5)).toBe(true);
 }finally{f.close();}
});
