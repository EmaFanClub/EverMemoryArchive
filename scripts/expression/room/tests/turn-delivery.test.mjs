import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {deliverTurn,deliveryOutbox} from "../../../../packages/ema/src/turn-delivery.ts";
import {studioBridge} from "../server/studio.mjs";
import {conversation} from "../client/duplex.mjs";
const turn=()=>({words:"一行",id:randomUUID(),at:Date.now()});
const store=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
const fail=async()=>{throw Error("offline")};
const ports={available:()=>true,sleep:async()=>{},progress:()=>{}};
test("a silent nod completes immediately; recovery accepts the same receipt without replaying it",async()=>{
 const t=turn(),id=t.id,done={ok:true,id,say:"",motion:{skill:"nod"}};
 let reads=0,resends=0;
 const io={...ports,sendText:async()=>{resends++;},status:async()=>++reads===1?
  {...done,voice:true}:{ok:false,reason:"uncertain"}};
 assert.deepEqual(await deliverTurn(t,async()=>done,io),done);
 assert.equal(reads,0);
 assert.deepEqual(await deliverTurn(t,undefined,io),{ok:true,id,say:"",recovered:true,sceneChanged:true});
 assert.equal(reads,1);assert.equal(resends,0);
});
test("incomplete or mismatched replies are not silence",async()=>{
 const t=turn(),id=t.id;
 for(const reply of [{ok:true,id},{ok:true,id,say:null},{ok:true,id:randomUUID(),say:""},
  {ok:false,reason:"working"},{ok:false,reason:"unknown"}]){
  const r=await deliverTurn(t,async()=>reply,{...ports,status:async()=>({ok:false,reason:"uncertain"})});
  assert.deepEqual(r,{ok:false,reason:"uncertain"});
 }
});
test("link drops after commit, then status drops: extra send, speech, action and lease never replay",async()=>{
 const t=turn();let sends=0,reads=0;
 const result=await deliverTurn(t,async()=>{sends++;throw Error();},{...ports,
  status:async id=>{
   if(++reads<3)throw Error();
   if(reads===3)return {ok:false,reason:"working"};
   return {ok:true,id,say:"好",voice:true,motion:{skill:"hug"}};
  },sendText:async()=>{sends++;}});
 assert.deepEqual(result,{ok:true,id:t.id,say:"好",sceneChanged:true,recovered:true});
 assert.equal(sends,1);assert.equal(reads,4);
});
test("before dispatch loss: resend only on explicit missing, same nonce, recheck after second loss",async()=>{
 const t=turn();const seen=[];
 const r=await deliverTurn(t,fail,{...ports,
  status:async id=>seen.length?{ok:true,id,say:"好"}:{ok:false,reason:"missing"},
  sendText:async(...args)=>{seen.push(args);throw Error()}});
 assert.deepEqual(seen,[[t.words,t.id]]);assert(r.recovered);
});
test("room server forgets local negative only after missing; read payload excludes all words and capabilities",async()=>{
 const x={...turn(),client:randomUUID(),confirm:true};delete x.at;
 const events=[];
 const r=studioBridge("offline",{exchange:async(...args)=>{
  events.push(args);
  if(events.length===1)return null;
  if(events.length===2)return {state:"missing"};
  return {state:"done",say:"ok",recovered:true,motion:{skill:"hug"},voiceId:"test"};
 }});
 assert.equal((await r.send(x)).reason,"unknown");
 assert.equal((await r.send(x)).reason,"duplicate");
 assert.equal((await r.lookup(x)).reason,"invalid");
 assert.equal((await r.lookup({id:x.id,client:x.client})).reason,"missing");
 assert.deepEqual(events[1],[undefined,undefined,x.id,true]);
 assert.deepEqual(await r.send(x),{ok:true,id:x.id,say:"ok",recovered:true,sceneChanged:true});r.close();
});
test("outbox reload: queued supplement keeps its key/order; unrelated actor isolated; no drafts or world state",()=>{
 const storage=store(),a=deliveryOutbox(storage,"a"),b=deliveryOutbox(storage,"b");
 const main=turn(),next=turn();
 assert(a.save({...main,room:{motion:"hi"},generation:1}));
 assert(a.save(next,main.id));assert.equal(b.read(),undefined);
 const reload=deliveryOutbox(storage,"a");
 assert.deepEqual(reload.read(),{head:main,next});assert.equal(reload.save(turn()),false);
 reload.advance(main.id);assert.deepEqual(a.read(),{head:next});
 a.remove(main.id);assert.equal(a.read().head.id,next.id);
 a.advance(next.id);assert.equal(a.read(),undefined);
});
test("busy, unverified and malformed results never authorize a second attempt; expiry never sends old words",async()=>{
 for(const reason of ["conflict","uncertain","failed","retired","missing"]){
  let n=0,calls=0;
  const q=await deliverTurn({...turn(),at:1},undefined,{...ports,
    sendText:async()=>{calls++;},status:async()=>++n===1?{ok:false,reason:"busy"}:
       n===2?{ok:true,id:randomUUID(),say:"bad"}:{ok:false,reason}});
  assert.equal(calls,0);assert.equal(q.reason,reason==="missing"?"stale":reason);
 }
});
test("reopened chat restores exact id, saved answer then merged follow-up; no TTS",async()=>{
 const a=deliveryOutbox(store(),"a"),t=turn(),u=turn();a.save(t);a.save(u,t.id);
 const sequence=[];let voiced=0;
 const c=conversation({outbox:a,send:async(w,id,t)=>{assert(t.recovering);sequence.push(id);return {ok:true,id,say:"ok",voice:true,recovered:true};},
  play:()=>voiced++,pending(){},reply(){},interrupt(){},failed:assert.fail});
 c.resume();c.resume();await new Promise(r=>setImmediate(r));
 assert.equal(voiced,0);assert.deepEqual(sequence,[t.id,u.id]);assert(!a.read());
});