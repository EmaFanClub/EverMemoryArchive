import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {studioBridge,dispatchStudio,historyPage} from "../server/studio.mjs";
import {turnPerception} from "../../../../packages/ema/src/cognition/turn-perception.ts";
const hash=x=>createHash("sha256").update(x).digest("hex");
const message=()=>({client:randomUUID(),id:randomUUID(),words:"test",confirm:true,revision:11,lens:true,
  room:{v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"],awareness:{activity:"resting",near:"near",recent:[]}}});
test("other clients, stale turns, repeated polls or a later submission cannot claim a chat frame",async()=>{
  const {client,id}=message(),viewId="f".repeat(24);
  let live=true;
  const view=turnPerception(client,id,{select:q=>q,current:()=>live,validate:()=>({image:"fixture",marks:[]})});
  const ask=view.request({id:viewId,action:"observe"});
  const poll={client,id,op:"poll"};
  assert(!view.exchange({...poll,id:randomUUID()}).ok);
  assert(!view.exchange({...poll,client:randomUUID()}).ok);
  assert.equal(view.exchange(poll).eyes.id,viewId);
  assert(!view.exchange(poll).eyes);
  const submit={...poll,op:"submit",viewId};
  assert(!view.exchange({...submit,viewId:id}).ok);
  live=false;
  assert(!view.exchange(submit).ok);assert.equal(await ask,undefined);
  assert.equal(view.receipt({id:viewId,phase:"used",proof:hash("x")}).phase,"failed");
  assert(!view.exchange(submit).ok);
});
test("only a confirmed live Studio continuation relays the private photo choice",async()=>{
  const id="a".repeat(24),proof=hash("fixture"),image="data:image/jpeg;base64,"+"A".repeat(256);
  for(const mode of ["keep","ignore","recovered","uncertain","invalid"]){
    const m=message(),eyes={id,phase:"used",proof,keepPhoto:mode==="ignore"?"true":true};
    const studio=studioBridge("fake",{exchange:async(w,v,turn,lookup,see)=>{
      const frame=see({id,action:"observe"});
      assert.equal(studio.view({...m,op:"poll"}).eyes.id,id);
      assert(studio.view({...m,op:"submit",viewId:id,image,marks:[]}).ok);
      assert.equal((await frame).image,image);
      return {state:mode==="uncertain"?"uncertain":"done",recovered:mode==="recovered",say:"test",
        eyes:mode==="invalid"?{...eyes,id:"b".repeat(24)}:eyes};
    }});
    try{
      const frame={status:"ready",activity:"resting",habitat:{revision:11},home:{rev:3,available:[]}};
      const r=await dispatchStudio(m,{studio,observer:{read:()=>frame},objects:true,seats:{remember(){}}});
      if(mode==="keep")assert.deepEqual(r.eyes,eyes);
      else if(mode==="ignore")assert.deepEqual(r.eyes,{id,phase:"used",proof});
      else if(mode==="invalid")assert.deepEqual(r.eyes,{id,phase:"failed"});
      else if(mode==="uncertain")assert(!r.ok&&!r.eyes);
      else assert(r.recovered&&!r.eyes);
    }finally{studio.close()}
  }
});
test("the viewer never forces an exposure; no implicit second attempt, motion or recovered sight",async()=>{
 const m=message(),a={status:"ready",activity:"resting",habitat:{revision:11},home:{rev:3,available:[]}};
 let n=0;
 const studio=studioBridge("fake",{exchange:async(w,v,id,lookup,see)=>{
   if(!lookup){
     n++;assert(see);assert.equal(see({id:"b".repeat(24),action:"lookAt",target:"unknown"}),undefined);
     assert.equal(see({id:"c".repeat(24),action:"observe"}),undefined);
   }else assert(!see);
   return {state:"done",say:"test",eyes:{phase:"used",proof:"x"}};
 }});
 const res=await dispatchStudio(m,{studio,observer:{read:()=>a},objects:true,seats:{remember(){}}});
 assert(res.ok&&!res.eyes);
 const prior=await studio.lookup({id:m.id,client:m.client});assert(prior.recovered&&!prior.eyes);
 assert.equal(n,1);
});
test("history is a stable projection of committed dialogue, not private OS, a QQ mirror, or an action replay",()=>{
 const id=randomUUID(),key=hash(JSON.stringify(["studio:default_project",id]));
 const row={world:"studio",channel:"studio:chat",speaker:"x",at:"2026-12-20T15:00:00Z",role:"companion",text:"kept",os:"secret",action:"nod"};
 const messages=Array.from({length:63},(_,i)=>({...row,id:"old"+i,text:String(i)}));
 messages.push({...row,id:"other",speaker:"y"},{...row,id:"wrong",channel:"other"},{...row,id:"world",world:"qq"},
    {...row,id:"msg_u_"+key,role:"user"},{...row,id:"msg_c_"+key});
 const first=historyPage(messages,"x",[id],undefined,hash);
 assert.equal(first.rows.length,48);assert.equal(first.rows.at(-1).text,"62");
 const prev=historyPage(messages,"x",[id],first.cursor,hash);
 assert.equal(prev.rows.length,15);
 assert.equal(new Set([...prev.rows,...first.rows].map(m=>m.text)).size,63);
 assert.deepEqual(Object.keys(first.rows[0]),["role","text","at"]);
 assert(!historyPage(messages,"x",[],"wrong",hash).ok);
});
test("Room history keeps its old exclusion key and does not expose WebUI or other HD0 channels",()=>{
 const id=randomUUID(),key=hash(JSON.stringify(["studio:default_project",id]));
 const row={world:"hd0",channel:"hd0:room",role:"user",at:"2026-12-20T15:00:00Z",text:"调暗些"};
 const page=historyPage([{...row,id:"room"},{...row,id:"web",world:"webui",channel:"webui:chat"},
   {...row,id:"other",channel:"hd0:other"},{...row,id:"msg_u_"+key},{...row,id:"later"}],"x",[id],undefined,hash);
 assert.deepEqual(page.rows,[{role:"user",text:row.text,at:row.at}]);
});
test("expired frame can neither resurrect a turn nor produce a model receipt",async()=>{
 const m=message(),v=turnPerception(m.client,m.id,{current:()=>true,select:x=>x,ttl:5,validate:()=>assert.fail()});
 const req=v.request({id:"a".repeat(24),action:"observe"});
 const {eyes}=v.exchange({...m,op:"poll"});
 assert.equal(await req,undefined);
 assert(!v.exchange({...m,op:"submit",viewId:eyes.id}).ok);
 assert.equal(v.request(eyes),undefined);
});
