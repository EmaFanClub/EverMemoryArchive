import test from "node:test";
import assert from "node:assert/strict";
import {recallAssociations} from "../../../../packages/ema/src/cognition/semantic-memory.ts";
import {skyForPresence} from "../server/real-world.mjs";
import {contactBridge} from "../server/contact.mjs";

test("stored links recall from live matching cues only; no editing turn, crossover or renewal",()=>{
  const now=1797696200, scope="one";
  const cue={alias:"now",kind:"object",ref:"lamp",live:true};
  const link={id:1,motif:"候鸟归来",born:now-1,confirmed:now-1,seen:0,anchors:["weather/fog","object/lamp"],weight:1};
  const graph={v:1,seq:2,scope,links:[link,{...link,id:2,anchors:["person/a","object/desk"]}]};
  const sample={now,scope,graph,cues:[cue]};
  const read=patch=>recallAssociations({...sample,...patch}).recalled;
  assert.deepEqual(read({}).map(m=>m.depth),[1,2]);
  for(const patch of [{scope:"another"},{now:now+30*86400},{cues:[]},{cues:[{...cue,live:false}]},
     {graph:{...graph,links:[{...link,motif:"<private>"}]}}]) assert.deepEqual(read(patch),[]);
  assert.equal(graph.links[0].seen,0);
  assert.equal(graph.links[0].confirmed,now-1);
});
test("weather is a current authorized categorical observation, never a browser value, preview, or permission request",async()=>{
 const client="a".repeat(36),visitor={seat:"sofa",activity:"read"};
 const p={op:"near",cue:"near",visitor,ambient:true,revision:1,allowSky:true,sky:"rain",city:"invalid"};
 let n=0,granted=true,source="model",condition="snow";
 const broker={read:async()=>{n++;return {connected:true,permissions:{weather:granted?"granted":"revoked"},
   data:{weather:{source,condition},outdoor:{temperature:3}}}}};
 const sent=[],bridge=contactBridge(null,{exchange:async packet=>{sent.push(packet);return {ok:true};}});
 const sky=async(patch={},enabled=true)=>{
   const i=sent.length;
   await bridge.send(client,{...p,...patch},enabled?()=>skyForPresence(broker):undefined);
   return sent[i]?.sky;
 };
 for(const item of [{ambient:false},{op:"call",confirm:true},{allowSky:false},{cue:"voice"},
   {visitor:null},{visitor:{...visitor,activity:"bogus"}},{receive:true}])assert.equal(await sky(item),undefined);
 assert.equal(await sky({},false),undefined);
 assert.equal(n,0);
 assert.equal(await sky(),"snow");
 assert.deepEqual(sent.at(-1),{client,op:"near",cue:"near",visitor,revision:1,ambient:true,sky:"snow"});
 granted=false;assert.equal(await sky(),undefined);
 granted=true;source="manual";assert.equal(await sky(),undefined);
 source="model";condition="other";assert.equal(await sky(),undefined);
 assert.equal(await skyForPresence({read:async()=>{throw Error()}}),undefined);
 // A delayed lookup cannot reopen a departed visit or cancel a different page's report.
 const other="b".repeat(36),gate=Promise.withResolvers(),i=sent.length;
 const left=bridge.send(client,p,()=>gate.promise),here=bridge.send(other,p,()=>gate.promise);
 assert(!(await bridge.send(other,{...p,receive:true})).ok);
 await bridge.send(client,{op:"gone",revision:1});
 gate.resolve("fog");
 assert.deepEqual(await left,{ok:false,reason:"stale"});
 assert.ok((await here).ok);
 assert.deepEqual(sent.slice(i).map(x=>[x.client,x.op,x.sky]),[[client,"gone",undefined],[other,"near","fog"]]);
 // Waiting for weather must not erase a withdrawn permission, even if
 // the next sample restores it before the old read completes.
 const offer={...p,visitor:{seat:"sofa",activity:"free"},touch:"all"};
 const pending=Promise.withResolvers(),start=sent.length;
 await bridge.send(client,offer,async()=>"rain");
 const changed=bridge.send(client,{...offer,touch:"gentle"},()=>pending.promise);
 await bridge.send(client,offer,async()=>"snow");
 assert.deepEqual(sent.slice(start).map(x=>[x.touch,x.sky]),[["all","rain"],["gentle",undefined],["all","snow"]]);
 assert.ok((await changed).ok);
 pending.resolve("fog");
 await pending.promise;
 assert.equal(sent.length,start+3);
 let live=true;
 const reading=Promise.withResolvers();
 const expired=bridge.send(client,p,()=>reading.promise,()=>live);
 live=false;reading.resolve("fog");
 assert.deepEqual(await expired,{ok:false,reason:"stale"});
 assert.equal(sent.length,start+3);
 bridge.close();
});
