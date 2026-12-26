import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sample} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {signalPacket} from '../server/contact.mjs';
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
  const valid={phase:'batch',count:2,objects:['tea']};
  assert.deepEqual(readPulse({...valid,words:'ignored'}),valid);
  assert.equal(readPulse({...valid,objects:['unknown']}),undefined);
  assert.match(pulseHint(valid),/2 次变化.*未调用/);
  assert.match(pulseHint({...valid,phase:'thinking'}),/不代表已注意/);
});

test('spatial samples coalesce visits to a cup, yield to typing, and stop on hide',async()=>{
  const saved=globalThis.document,sent=[];
  let ms=0;
  try{
    globalThis.document={hidden:false,documentElement:{hasAttribute:x=>x==='data-attune'},querySelector:()=>null};
    const s={p:{x:0,z:0},a:{x:.3,z:0},now:0,house:{present:true,revision:2},
      places:{roles:[0,1].map(slot=>({slot,seat:'sofa',down:1,phase:'idle'}))}};
    const cv=contactView(async(k,p)=>{sent.push(p);return {ok:true};},
      ()=>({s,ai:{surroundings:()=>visitor}}),()=>2,()=>{},()=>ms);
    async function advance(n){ms=n;s.now=ms/1000;cv.tick();await new Promise(resolve=>setImmediate(resolve));}
    await advance(0);await advance(800);
    assert.deepEqual(sent,[{...near,ambient:true}]);
    s.house.sampleAfter=3250;await advance(1500);
    s.house.sampleAfter=3850;await advance(3300);
    assert.equal(sent.length,1);
    await advance(3900);assert.equal(sent.length,2);
    s.house.dwelling={pulse:{phase:'thinking'}};
    await advance(4200);assert.equal(sent.length,2);
    s.house.chatPending=true;await advance(4460);
    assert.equal(sent.at(-1).ambient,false);
    s.house.chatPending=false;s.night={slots:[{id:'sleep',phase:'doing'},null]};
    await advance(5600);assert.equal(sent.at(-1).ambient,false);
    s.night=null;await advance(6210);assert.equal(sent.at(-1).ambient,true);
    globalThis.document.hidden=true;await advance(6400);await advance(26000);
    assert.deepEqual(sent.map(x=>x.op),['near','near','near','near','near','gone']);
  }finally{globalThis.document=saved;}
});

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
