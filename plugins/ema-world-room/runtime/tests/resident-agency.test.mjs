import test from 'node:test';
import assert from 'node:assert/strict';
import { residentPose, tickResident, followResident, initial } from '../scene/entry.mjs';
import { editions } from '../scene/editions.mjs';
import { readFrame, residentSource } from '../server/resident.mjs';
import { describe } from '../client/resident-feed.mjs';
import { placeLabel } from '../scene/resident-state.mjs';

const places=Object.keys(placeLabel);
function frame(at,revision=1,hand=0,activity='resting') {
  return {status:'ready',activity,age:2,seq:9,auth:false,
    habitat:{v:1,at,hand,revision,version:editions[hand]?.version??null,page:hand==null?null:1,
      bins:{table:[10,9,8],tray:[],night:[]},vase:false}};
}
test('quiet reading stays live until the source closes; a new source owns its own sequence',t=>{
  let now=0;
  t.mock.method(performance,'now',()=>now);
  let current={...frame('desk',1,2,'reading'),age:7200}, released=0;
  const streams=[], seen=[], snapshots=[];
  const watch=residentSource('@actor',{subscribe(push){
    streams.push(push);
    push(current);
    return ()=>released++;
  }});
  assert.equal(streams.length,0);
  const stop=watch((f,read)=>{seen.push(f);if(read)snapshots.push(read);});
  assert.equal(describe(seen[0]).activity,'reading');
  assert.equal(seen[0].age,7200);
  const [push]=streams;
  now+=3600000;
  push(frame('bed'));
  push({...frame('shelf'),seq:8});
  assert.equal(snapshots[0]().age,10800);
  push({...frame('bed'),seq:10});
  assert.equal(snapshots[0](),null);
  push(null);
  assert.equal(snapshots[1](),null);
  stop();stop();
  assert.equal(released,1);
  current={...frame('sofaInner'),seq:0};
  const leave=watch(f=>seen.push(f));
  push({...frame('shelf'),seq:11});
  push(null);
  leave();leave();
  streams[1](null);
  assert.deepEqual(seen.map(f=>f?.habitat.at??null),['desk','bed',null,'sofaInner']);
  assert.equal(released,2);
});
test('a source already closed at subscription releases its handle once',()=>{
  let released=0;
  const seen=[];
  const watch=residentSource('@actor',{subscribe(push){
    push(null);push(frame('desk'));
    return ()=>released++;
  }});
  const stop=watch(f=>seen.push(f));
  assert.equal(released,1);
  stop();
  assert.deepEqual(seen,[null]);
  assert.equal(released,1);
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
  const paused={...f,status:"deferred"};
  assert.equal(residentPose(readFrame(paused).value),null);
  const visible=readFrame(paused,true).value;
  assert.equal(residentPose(visible).here,"shelf");
  assert(!visible.home);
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
