import {beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {COOLDOWN} from '../../../../packages/ema/runtime/tests/presence-fixture.mjs';
import {contactView} from '../client/contact.mjs';
const drain=()=>new Promise(resolve=>setImmediate(resolve));
// Several calls can share one test. Restore its page once, not once per fixture.
beforeEach(t=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'document');
  globalThis.document={hidden:false,querySelector:()=>null};
  t.after(()=>{
    if(before)Object.defineProperty(globalThis,'document',before);
    else delete globalThis.document;
  });
});

function fixture(){
  const s={p:{x:4,z:0},a:{x:0,z:0,yaw:0},house:{revision:3},now:0};
  const f={s,now:0,packets:[],notes:[],reads:0};
  const api=async (_,x)=>{
    f.packets.push(x.op);
    if(x.op==='shown')return {ok:!f.failAck};
    if(x.op==='call'){
      if(f.denied)return {ok:false,reason:'cooldown'};
      f.now+=3000;
      return {ok:true,cue:x.cue,revision:x.revision,id:16,focus:'listen',remaining:5400};
    }
    return {ok:true};
  };
  f.view=contactView(api,()=>({s}),()=>3,x=>f.notes.push(x),()=>f.now,()=> 'ready',async()=>{
    f.reads++;return f.history?.();
  });
  f.view.tick();
  return f;
}

test('E at +23s retains the choice and rendered ack without another packet, lease or replay',async()=>{
  const f=fixture(),v=f.view;
  await v.call();v.rendered(16);await drain();
  assert.match(v.label,/分心听你说.*画面已响应/);
  f.now=23000;f.s.now=23;v.tick();
  assert.equal(f.s.house.attention,undefined);
  await v.call();await v.call();
  assert.match(f.notes.at(-1),/上次选择：分心听你说.*画面已响应.*22 秒/);
  assert.equal(f.reads,0);
  const limit=COOLDOWN*1000;
  f.now=limit-1;assert.equal(v.cooldown.seconds,1);
  f.now=limit;v.tick();await drain();
  assert.equal(v.cooldown,null);
  assert.deepEqual(f.packets,['call','shown']);
  assert.equal(f.s.house.attention,undefined);
});

test('selection is not proof of a render; invalid ack and local stage never claim it',async()=>{
  const f=fixture();f.failAck=true;
  await f.view.call();f.view.rendered(16);await drain();
  await f.view.call();
  assert.doesNotMatch(f.notes.at(-1),/画面已响应/);
  const g=fixture();g.s.house.local=true;
  await g.view.call();g.view.rendered(16);await g.view.call();
  assert.match(g.notes.at(-1),/分心听你说.*演练画面不变/);
  assert.deepEqual(g.packets,['call']);
});

const row=()=>({id:18,start:Math.floor(Date.now()/1000)-19,trigger:'call',status:'ok',plan:{focus:'glance'},shown:null});
test('cold tab: server cooldown recovers one fresh historical receipt, not an animation',async()=>{
  const f=fixture();f.denied=true;
  f.history=()=>({rows:[{trigger:'timer'},row()]});
  await f.view.call();await drain();await f.view.call();
  assert.equal(f.reads,1);assert.deepEqual(f.packets,['call']);
  assert.match(f.notes.at(-1),/#18.*上次选择：看一眼/);
  assert.doesNotMatch(f.notes.at(-1),/画面已响应/);
  assert.equal(f.s.house.attention,undefined);
  assert(f.view.cooldown.seconds<=26&&f.view.cooldown.seconds>23);
});
test('never invent success on a failed, old, or out-of-session decision',async()=>{
  for(const fields of [{status:'failed'},{start:1},{trigger:'timer'},{plan:{focus:'invalid'}}]){
    const f=fixture();f.denied=true;
    f.history=()=>({rows:[{...row(),...fields}]});
    await f.view.call();await drain();
    assert.equal(f.view.cooldown,null);
    assert.doesNotMatch(f.notes.at(-1),/上次选择/);
    assert.equal(f.reads,1);
  }
  const f=fixture();f.denied=true;
  let release;
  f.history=()=>new Promise(resolve=>{release=resolve;});
  await f.view.call();await drain();
  f.view.clear();release({rows:[row()]});await drain();
  assert.equal(f.view.cooldown,null);
});
