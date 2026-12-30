import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sample} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {sense} from "../../../../packages/ema/runtime/actor/journal.mjs";
import {Perception} from "../../../../packages/ema/src/cognition/world-attention.ts";
import {pulseFields,pulseObjects,pulseSteps} from "../../../../packages/ema/src/worlds/hd0-view.ts";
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
