import {test} from 'node:test';
import assert from 'node:assert/strict';
import {T,sample,withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {watch} from "../../../../packages/ema/runtime/tests/fixture.mjs";
import {sense} from "../../../../packages/ema/runtime/actor/journal.mjs";
import {Perception} from "../../../../packages/ema/src/cognition/world-attention.ts";
import {pulseFields,pulseObjects,pulseSteps} from "../../../../packages/ema/src/worlds/hd0-view.ts";
import {pairedActor} from './paired-fixture.mjs';
import {readTrajectory} from '../server/trajectory.mjs';
import {explain} from '../client/trajectory.mjs';
import {pulseHint} from '../client/room-watch.mjs';
import {readPulse} from '../scene/household-state.mjs';

test('the inspector reports changes, never a conclusion or private content',()=>{
  const valid={phase:'batch',count:2,objects:['tea']};
  assert.deepEqual(readPulse({...valid,words:'ignored'}),valid);
  assert.deepEqual(readPulse({...valid,objects:['tea','tea']}),valid);
  assert.equal(readPulse({...valid,objects:['unknown']}),undefined);
  assert.match(pulseHint(valid),/2 次变化.*未调用/);
  assert.match(pulseHint({...valid,phase:'thinking'}),/不代表已注意/);
});

test('the public indicator and journal fit one full observation, not an unbounded list',async()=>{
  const p=new Perception();
  for(let i=0;i<=pulseFields;i++)for(let n=0;n<=pulseSteps;n++)
    p.add({fixture:pulseObjects[i%pulseObjects.length],field:String(i),before:n,after:n+1});
  const rows=p.pulse();
  assert.equal(rows.length,pulseFields);
  assert.ok(rows.every(x=>x.count===pulseSteps));
  const pulse={phase:'batch',count:rows.reduce((n,x)=>n+x.count,0),objects:[...new Set(rows.map(x=>x.object))]};
  assert.deepEqual(readPulse(pulse),pulse);
  assert.equal(readPulse({...pulse,count:pulse.count+1}),undefined);
  const batch=await sample();
  const {ambient}=sense({habitat:{},nearbyChanges:rows});
  batch.rows[0].sense.ambient=ambient;
  assert.deepEqual(readTrajectory(batch).rows[0].sense.ambient,rows);
  ambient.push(rows[0]);
  assert.equal(readTrajectory(batch),null);
  ambient.pop();
  ambient[0].count++;
  assert.equal(readTrajectory(batch),null);
});

test('six servings while typing are one observation; only fresh changes can reopen it',()=>withRoom(async r=>{
  const {l}=r, frame=watch(l), wake=l.next;
  r.connect();
  let n=0;
  await r.enterWhileTyping(async()=>{
    for(let i=0;i<6;i++)for(const skill of ['brew','drink','drink','drink'])
      assert.ok((await r.use(++n,skill)).ok);
    assert.deepEqual(readPulse(frame().home.pulse),{phase:'batch',count:24,objects:['tea']});
    assert.equal(r.calls.length,0);
  });
  await r.turn(n);
  assert.deepEqual(r.calls[0].nearbyChanges,Array(6).fill(
    {object:'tea',field:'otherCupMl',before:0,after:0,peak:150,count:4}));
  assert.deepEqual(readTrajectory(r.batch()).rows[0].sense.ambient,Array(6).fill({object:'tea',count:4}));
  await r.tick(n);
  assert.equal(r.calls.length,1);
  assert.deepEqual(l.pulseSlots,[T+n]);
  assert.deepEqual(l.attention.next(l,r.now),{at:wake,trigger:'timer'});
  assert.ok((await r.use(++n,'lamp_dim')).ok);
  assert.ok((await r.use(++n,'curtain_open')).ok);
  await r.turn(n);
  assert.deepEqual(r.calls[1].nearbyChanges.map(x=>x.object),['lamp','curtain']);
  assert.equal(l.next,wake);
}));

test('only the two shared sips reach the actor, even when typing and taking the next seat',t=>withRoom(async r=>{
  Object.assign(r.view,{busy:true,share:false,draft:"private"});
  const {page,session,view}=await pairedActor(t,r,{objects:true});
  const read=session.observer.read;
  const use=async(n,skill)=>{
    r.at(n);
    const {habitat,home}=read();
    assert.deepEqual(await page.use({skill,revision:habitat.revision,serial:home.rev}),
      {ok:true,serial:home.rev+1});
    return read().home.cups;
  };
  // The first two changes are real, but neither is a shared observation.
  assert.deepEqual(await use(0,"brew"),[150,0]);
  page.enter();
  assert.deepEqual(await use(1,"drink"),[100,0]);
  assert.equal(r.l.question(r.now).nearbyChanges,undefined);
  view.share=true;
  assert.deepEqual(await use(2,"drink"),[50,0]);
  assert.equal(read().habitat.at,"sofaWindow");
  Object.assign(view,{at:"seat",seat:"sofaInner",activity:"read"});
  assert.deepEqual(await use(3,"drink"),[0,0]);
  await r.tick(5);
  assert.deepEqual(read().home.pulse,{phase:"batch",count:2,objects:["tea"]});
  assert.equal(r.calls.length,0,"being seen does not authorize an interruption");
  view.busy=false;
  page.sample();
  await r.turn(7);
  assert.deepEqual(r.calls[0].nearbyChanges,[
    {object:"tea",field:"otherCupMl",before:100,after:0,peak:100,count:2},
  ]);
  assert.deepEqual(r.calls[0].visitor,{at:"seat",seat:"sofaInner",activity:"read"});
  assert.doesNotMatch(JSON.stringify([r.calls,r.rows()]),/private/);
  assert.equal(r.l.question(r.now).nearbyChanges,undefined);
}));

test('withdrawing sharing during a light change does not undo the switch or permit a late sighting',t=>withRoom(async r=>{
  r.view.busy=true;
  const {page,session,view}=await pairedActor(t,r,{objects:true});
  const read=session.observer.read;
  const change=skill=>{
    const {habitat,home}=read();
    return page.use({skill,revision:habitat.revision,serial:home.rev});
  };
  page.enter();
  const pending=change("lamp_dim");
  view.share=false;
  page.sample();
  view.share=true;
  page.sample();
  assert((await pending).ok);
  assert.equal(read().home.state[4],1);
  assert.equal(r.l.question(r.now).nearbyChanges,undefined);
  assert((await change("lamp_off")).ok);
  assert.equal(read().home.state[4],0);
  assert.deepEqual(r.l.question(r.now).nearbyChanges,[
    {object:"lamp",field:"level",before:1,after:0,peak:1,count:1},
  ]);
  view.at="room";
  page.sample();
  assert((await change("lamp_bright")).ok);
  assert.equal(read().home.state[4],2);
  assert.equal(r.l.question(r.now).nearbyChanges,undefined);
  assert.equal(r.calls.length,0);
}));

test("device receipts have no second decision, draft or destination",async()=>{
  const batch=await sample();
  const row=batch.rows[0], started=row.start;
  row.outbound={via:"phone",started,taken:started+2,opened:started+3,reported:started+4,
    delivery:"uncertain",text:"private",token:"ticket",channel:"route"};
  const safe=readTrajectory(batch).rows[0];
  assert.deepEqual(safe.outbound,{via:"phone",started,taken:started+2,opened:started+3,
    reported:started+4,delivery:"uncertain"});
  assert.match(explain(safe).result.join(""),/拿起随身手机.*打开 QQ.*未确认，不重发/);
  row.outbound.delivery="sent";
  assert.match(explain(readTrajectory(batch).rows[0]).result.join(""),/已确认发送，不表示已读/);
});

test('real writer to inspector: only object id/count, no private input or fabricated response',async()=>{
  const batch=await sample();
  // The turn finished without a tool request or speech. Silence is not a stay decision.
  assert.equal(batch.rows[0].plan,null);
  batch.rows[0].sense.ambient[0].text='ignored';
  const row=readTrajectory(batch)?.rows[0];
  assert.equal(row?.trigger,'ambient');
  assert.equal(row.status,'ok');
  assert.equal(row.plan,null);
  assert.equal(row.shown,undefined);
  assert.equal(row.displayed,undefined);
  assert.deepEqual(row.sense.ambient,[{object:'tea',count:3}]);
  const v=explain(row);
  assert.match(v.sense.join(''),/3 次变化合并带入/);
  assert.deepEqual(v.attention,['未确认是否转移注意力。']);
  batch.rows[0].sense.ambient[0].object='private';
  assert.equal(readTrajectory(batch),null);
});
