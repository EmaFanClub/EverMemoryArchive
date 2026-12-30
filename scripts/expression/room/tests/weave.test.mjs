import test from "node:test";
import assert from "node:assert/strict";
import {recallAssociations} from "../../../../packages/ema/src/cognition/semantic-memory.ts";
import {skyForEncounter} from "../server/real-world.mjs";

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
test("the weather port reads one authorized model category, not a preview or a permission request",async()=>{
  let connected=true, granted=true, source="model", condition="snow";
  const port={
    request:assert.fail,
    read:async()=>({connected,permissions:{weather:granted?"granted":"revoked"},
      data:{weather:{source,condition,city:"private"},outdoor:{temperature:3}}}),
  };
  assert.equal(await skyForEncounter(port),"snow");
  connected=false;
  assert.equal(await skyForEncounter(port),undefined);
  connected=true;
  granted=false;
  assert.equal(await skyForEncounter(port),undefined);
  granted=true;
  source="manual";
  assert.equal(await skyForEncounter(port),undefined);
  source="model";
  condition="other";
  assert.equal(await skyForEncounter(port),undefined);
  assert.equal(await skyForEncounter({read:async()=>{throw Error("unavailable")}}),undefined);
});
