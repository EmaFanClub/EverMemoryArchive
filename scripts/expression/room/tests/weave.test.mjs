import test from "node:test";
import assert from "node:assert/strict";
import {recallAssociations} from "../../../../packages/ema/src/cognition/semantic-memory.ts";
import {skyForPresence} from "../server/real-world.mjs";
import {signalPacket} from "../server/contact.mjs";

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
 const sky=(patch={},enabled=true)=>skyForPresence(broker,{...p,...patch},enabled);
 for(const item of [{ambient:false},{op:"call"},{allowSky:false},{cue:"voice"},{visitor:null}])assert.equal(await sky(item),undefined);
 assert.equal(await sky({},false),undefined);
 assert.equal(n,0);
 assert(!("sky" in signalPacket(client,p)));
 assert.deepEqual(signalPacket(client,p,await sky()),{client,op:"near",cue:"near",visitor,revision:1,ambient:true,sky:"snow"});
 granted=false;assert.equal(await sky(),undefined);
 granted=true;source="manual";assert.equal(await sky(),undefined);
 source="model";condition="other";assert.equal(await sky(),undefined);
 assert.equal(await skyForPresence({read:async()=>{throw Error()}},p,true),undefined);
});
