import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sample,T,usage,withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {watch} from "../../../../packages/ema/runtime/tests/fixture.mjs";
import {reduceFrame} from "../../../../packages/ema/runtime/hd0/frame.mjs";
import {contactBridge,signalPacket} from '../server/contact.mjs';
import {houseBroker} from '../server/household.mjs';
import {readTrajectory} from '../server/trajectory.mjs';
import {explain} from '../client/trajectory.mjs';
import {pulseHint} from '../client/room-watch.mjs';
import {readPulse} from '../scene/household-state.mjs';
import {contactView} from '../client/contact.mjs';

const id='a'.repeat(36);
const visitor={seat:'sofa',activity:'free'};
const near={op:'near',revision:2,cue:'beside',visitor};
test('ambient permission is neither implicit nor delegated to a chat or object payload',()=>{
  assert.deepEqual(signalPacket(id,{...near,ambient:true,words:'ignored'}),{...near,client:id,ambient:true});
  for(const x of [{...near,visitor:null,ambient:true},{...near,ambient:1},near,
    {...near,op:'call',confirm:true,ambient:true}])assert.equal(signalPacket(id,x)?.ambient,undefined);
  assert.equal(signalPacket(id,{...near,ambient:false}).ambient,false);
  const direct={...near,receive:true};
  assert.deepEqual(signalPacket(id,{...direct,allowSky:true,sky:'rain'}),{...direct,client:id});
  for(const extra of [{ambient:true},{ambient:false},{cue:'room'},{op:'call',confirm:true},{visitor:null},{witness:'a'.repeat(32)}])
    assert.equal(signalPacket(id,{...direct,...extra}),null);
  const valid={phase:'batch',count:2,objects:['tea']};
  assert.deepEqual(readPulse({...valid,words:'ignored'}),valid);
  assert.equal(readPulse({...valid,objects:['unknown']}),undefined);
  assert.match(pulseHint(valid),/2 次变化.*未调用/);
  assert.match(pulseHint({...valid,phase:'thinking'}),/不代表已注意/);
});

test('only the current visitor’s two witnessed sips reach the actor; typing vetoes an interruption',t=>withRoom(async r=>{
  const saved=globalThis.document,frame=watch(r.l),revision=r.l.habitat.revision;
  const bridge=contactBridge(null,{exchange:p=>r.l.signal(p,r.now,()=>r.now)});
  t.after(()=>{bridge.close();globalThis.document=saved;});
  const flags=new Set(['data-attune']);
  globalThis.document={hidden:false,documentElement:{hasAttribute:x=>flags.has(x)},querySelector:()=>null};
  const desk=houseBroker({read:()=>reduceFrame(frame(),true,r.now)},bridge,Date.now,{ambient:true});
  const s={now:0,p:{x:1.9,z:2},a:{x:2.25,z:2,yaw:-Math.PI/2},house:{present:true,revision}};
  const seen={seat:'away',activity:'free'};
  const sent=[];
  const cv=contactView((_,p)=>{sent.push(p);return bridge.send(r.client,p);},
    ()=>({s,ai:{surroundings:()=>seen}}),()=>revision,()=>{},()=>s.now*1000);
  async function advance(n){s.now=n;r.now=T+n;cv.tick();await new Promise(resolve=>setImmediate(resolve));}
  const use=(skill,client,proof)=>desk.serve({client,revision,serial:r.l.dwelling.rev,skill,...proof});
  await advance(0);
  s.now=1;
  assert.equal(cv.witness(s),undefined);
  const publishing=advance(1);
  assert.equal(cv.witness(s),undefined);
  await publishing;
  const original=cv.witness(s);
  assert.match(original.witness,/^[0-9a-f]{32}$/);
  assert.deepEqual(original,{cue:'near',visitor:seen,ambient:true,witness:original.witness});
  assert.ok((await use('brew',r.client)).ok);
  assert.ok((await use('drink','b'.repeat(36),original)).ok);
  assert.equal(r.l.question(r.now).nearbyChanges,undefined);
  // No heartbeat: a write can report a draft but cannot renew permission when it clears.
  for(const typing of [true,false]){
    s.house.chatPending=typing;
    assert.ok((await use('drink',r.client,cv.witness(s))).ok);
  }
  const [sips]=r.l.question(r.now).nearbyChanges;
  assert.deepEqual([sips.object,sips.before,sips.after,sips.count],['tea',100,0,2]);
  await r.tick(4);
  assert.equal(r.calls.length,0);
  s.night={slots:[{id:'sleep',phase:'doing'},null]};
  await advance(5);assert.equal(cv.witness(s).ambient,false);
  s.night=null;await advance(6);assert.equal(cv.witness(s).ambient,true);
  await r.turn(7);
  assert.deepEqual(r.calls[0].nearbyChanges,[sips]);
  assert(!JSON.stringify([r.calls,r.rows()]).includes(original.witness));
  flags.delete('data-attune');
  assert.equal(cv.witness(s),undefined);
  await advance(8);
  const direct={op:'near',revision,cue:'near',visitor:seen};
  assert.deepEqual(sent.at(-1),{...direct,receive:true});
  let company;
  r.l.respond=({facts})=>{company=facts.company;return {usage};};
  await r.l.decide(r.now);
  assert.equal(company,'unknown');
  s.house.chatPending=true;await advance(9);
  assert.deepEqual(sent.at(-1),direct);
  s.house.chatPending=false;flags.add('data-attune');await advance(10);
  assert.notEqual(cv.witness(s).witness,original.witness);
  assert.ok((await use('lamp_dim',r.client,original)).ok);
  assert.equal(r.l.question(r.now).nearbyChanges,undefined);
  document.hidden=true;await advance(11);
  assert.equal(r.l.question(r.now).contact,undefined);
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
