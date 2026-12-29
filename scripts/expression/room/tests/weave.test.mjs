import test from "node:test";
import assert from "node:assert/strict";
import {recallAssociations} from "../../../../packages/ema/src/cognition/semantic-memory.ts";
import {skyForEncounter} from "../server/real-world.mjs";
import {pair} from "./paired-fixture.mjs";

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

test("only a nearby, available visitor sharing weather triggers a lookup; the browser cannot supply it",async t=>{
  let reads=0;
  const sky=async()=>{reads++;return "snow";};
  const p=await pair(t,{sky,lifeLink:true});
  Object.assign(p.view,{at:"room",activity:"read",weather:true,city:"private",draft:"private"});
  p.page.enter();
  await p.flush();
  assert.equal(p.actor.observe().visitor.activity,"read");
  const change=async patch=>{
    Object.assign(p.view,patch);
    p.page.sample();
    await p.flush();
    return p.actor.observe().visitor;
  };
  await change({at:"near",busy:true});
  await change({busy:false,share:false});
  await change({share:true,weather:false});
  await change({weather:"rain"});
  assert.equal(p.link.onEvent({type:"view",at:"near",share:"A",weather:"rain"}),false);
  assert.equal(p.link.onEvent({type:"weather",share:"A",weather:"rain"}),false);
  assert.equal(reads,0);
  const before=p.events.length;
  assert.deepEqual(await change({weather:true}),
    {at:"near",activity:"read",weather:"snow"});
  assert.equal(p.events.length,before+1); // A supplement is not a second observation.
  assert.equal(reads,1);
  assert.doesNotMatch(JSON.stringify(p.events),/private|rain/);
  const disabled=await pair(t,{sky,ambient:false});
  disabled.view.weather=true;
  disabled.page.enter();
  await disabled.flush();
  assert.equal(disabled.actor.observe().visitor,undefined);
  assert.equal(reads,1);
});

for (const change of ["withdraw and restore","busy","leave","disconnect","replacement","moved away","resident moved"]) {
  test("delayed weather cannot revive the previous view: "+change,async t=>{
    const gate=Promise.withResolvers();
    let calls=0;
    const p=await pair(t,{sky:()=>++calls===1?gate.promise:"snow"});
    function chatOnly() {
      const {visitor,actions,addressed}=p.actor.observe();
      assert.equal(visitor,undefined);
      assert.deepEqual(actions,[]);
      assert.equal(addressed,true);
    }
    Object.assign(p.view,{activity:"read",weather:true});
    if (change==="resident moved") p.view.actions=["glance"];
    p.page.enter();
    await p.flush();
    assert.equal(calls,1);
    assert.equal(p.actor.observe().visitor.weather,undefined);
    if (change==="withdraw and restore") {
      p.view.share=false;
      p.page.sample();
      assert(!p.actor.observe().visitor);
      p.view.share=true;
      p.page.sample();
    } else if(change==="busy") {
      p.view.busy=true;
      p.page.sample();
      assert(p.actor.observe().visitor.busy);
    } else if(change==="resident moved") {
      // The resident moved first; the page has not sampled a new view yet.
      assert.deepEqual(p.actor.observe().actions,["glance"]);
      p.actor.invalidate();
      chatOnly();
    } else if(change==="leave") p.page.leave();
    else if(change==="disconnect") await p.disconnect();
    else if(change==="replacement") {
      const next=await p.replace();
      Object.assign(next.view,{activity:"read",weather:true});
      next.page.enter();
      await next.flush();
      assert(!p.page.online);
    } else { p.view.at="room"; p.page.sample(); }
    await p.flush();
    const before=p.events.length;
    gate.resolve("fog");
    await p.flush();
    if (change==="resident moved") {
      assert(p.page.online);
      chatOnly();
    }
    assert.equal(p.events.length,before);
    assert.equal(p.actor.observe()?.visitor?.weather,
      ["withdraw and restore","replacement"].includes(change)?"snow":undefined);
    assert.equal(p.events.filter(e=>e.arrived).length,1);
  });
}
