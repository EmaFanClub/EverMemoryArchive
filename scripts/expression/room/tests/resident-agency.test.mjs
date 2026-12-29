import test from 'node:test';
import assert from 'node:assert/strict';
import { residentPose, tickResident, followResident, initial } from '../scene/entry.mjs';
import { editions } from '../scene/editions.mjs';
import { readFrame, residentReader } from '../server/resident.mjs';
import { describe } from '../client/resident-feed.mjs';
import { placeLabel } from '../scene/resident-state.mjs';

const places=Object.keys(placeLabel);
function frame(at,revision=1,hand=0,activity='resting') {
  return {status:'ready',activity,age:2,seq:9,auth:false,
    habitat:{v:1,at,hand,revision,version:editions[hand]?.version??null,page:hand==null?null:1,
      bins:{table:[10,9,8],tray:[],night:[]},vase:false}};
}
test('only a live viewer can declare presence; late bodies cannot undo a withdrawal',async()=>{
  let now=0;
  const r=residentReader(null,{monitor:true,clock:()=>now,subscribe:receive=>{receive(frame('desk'));}});
  const client='page';
  const send=(viewer,order,op='near')=>r.contact({client,viewer,order,op});
  try{
    const {viewer}=await r.follow(client,-1);
    assert.equal(r.read('another page').status,'stale');
    const first=send(viewer,1);
    assert.equal(first.frame().status,'ready');
    const gap=send(viewer,3);
    assert.equal(gap.gap,true);
    assert.equal(first.frame().status,'stale');
    assert.ok(first.live());
    assert.equal(send(viewer,2),undefined);
    const nextReport=send(viewer,4);
    assert.equal(nextReport.gap,true);
    nextReport.cleared();
    assert.equal(send(viewer,5).gap,false);
    assert.equal(r.read(client,'disconnect',{viewer,order:3}).status,'stale');
    assert.equal(r.read(client,'disconnect',{viewer,order:6}).status,'off');
    assert.equal(first.live(),false);
    assert.equal(r.read(client).status,'stale');
    assert.ok(send(viewer,6,'gone'));
    for(const op of ['near','call','visit'])assert.equal(send(viewer,4,op),undefined);
    const next=r.read(client,'read').viewer;
    assert.notEqual(next,viewer);
    assert.equal(send(next,7).gap,true);
    assert.equal(send(viewer,7,'gone'),undefined);
    assert.equal(r.read(client,'disconnect',{viewer,order:7}).status,'stale');
    now=29000;
    assert.equal(r.read(client).status,'ready');
    now=38000;
    assert.equal(send(next,8),undefined);
  }finally{r.close();}
});
test('the reader accepts only structured objects, not titles, snapshots or text',()=>{
  const f=frame("shelf");
  f.habitat.text="PRIVATE";
  const obs=readFrame(f);assert(obs);assert(!JSON.stringify(obs).includes("PRIVATE"));
  for(const extra of [{at:'nowhere'},{hand:12},{page:-10},{bins:{night:[0],table:[],tray:[]}},{hand:false},{revision:NaN}]){
    assert.equal(readFrame({...f,habitat:{...f.habitat,...extra}}),null);
  }
  const drift=frame('bed',4,0,'reading');drift.habitat.version++;
  assert.equal(residentPose(drift),null);
  assert(!describe(drift).activity);
  assert.equal(residentPose({...f,status:"deferred"}),null);
});
test('reading is a location-independent task and holding is not reading',()=>{
  const q=frame('shelf',2,0);
  assert.equal(residentPose(q).activities.actors[1].book.open,0);
  assert(describe(q).title.includes('雨停以前'));
  for(const at of ['bed','sofaInner','sofaWindow','desk']){
    const f=frame(at,3,2,'reading');
    f.habitat.page=3;
    const s=residentPose(f);
    assert.equal(s.activities.actors[1].book.open,1);
    assert.equal(s.activities.actors[1].book.title,editions[2].title);
    assert.deepEqual(s.activities.actors[1].book.lines,editions[2].paper.slice(2,4));
    assert.equal(s.library.loans[1],2);
    assert(describe(f).detail.includes(placeLabel[at]));
    assert.deepEqual(s.p,initial().p);
  }
  const s=residentPose(frame('bed',1));assert.equal(followResident(s,frame('shelf',4)),false);
  assert.equal(followResident(s,frame('desk',1)),false);
});
test('every ordered pair of places traverses a real route without replay, local state or a second actor',()=>{
  let calls=0;
  globalThis.localStorage={getItem(){calls++},setItem(){calls++}};
  const bad=[];
  try{
    for(const src of places)for(const dst of places)if(src!==dst){
      const s=residentPose(frame(src)), before=structuredClone(s.p);
      const goal=residentPose(frame(dst,2)), target=[goal.a.x,goal.a.z];
      assert(followResident(s,frame(dst,2)));
      let speed=0,motion=0;
      for(let i=0;i<24*29&&s.trip;i++){
        const x=s.a.x,z=s.a.z;
        tickResident(s,1/24);
        speed=Math.max(speed,24*Math.hypot(s.a.x-x,s.a.z-z));
        if(s.a.speed>.05)motion++;
      }
      assert.deepEqual(s.p,before);
      if(s.here!==dst||speed>2.4||motion===0||s.now>=28||Math.hypot(s.a.x-target[0],s.a.z-target[1])>.005)
        bad.push([src,dst,+s.now.toFixed(2),+speed.toFixed(2),motion]);
    }
    assert.deepEqual(bad,[]);
    assert.equal(calls,0);
  } finally {delete globalThis.localStorage;}
});

test("only a confirmed change of hands drives a transfer; restoring an observation is quiet",()=>{
  const s=residentPose(frame("shelf",0,null));
  assert(followResident(s,frame("shelf",1,2)));
  assert.equal(s.activities.flow.phase,"lifting");
  assert.equal(s.activities.flow.site,"shelf");
  for(let i=0;i<36;i++)tickResident(s,1/24);
  assert(!s.trip);assert.equal(s.activities.actors[1].book.id,2);
  assert(followResident(s,frame("shelf",2,null)));
  assert.equal(s.activities.flow.phase,"lowering");
  for(let i=0;i<36;i++)tickResident(s,1/24);
  assert.equal(s.activities.actors[1].book,undefined);
  assert.equal(residentPose(frame("shelf",2,null)).activities.flow,undefined);
});
