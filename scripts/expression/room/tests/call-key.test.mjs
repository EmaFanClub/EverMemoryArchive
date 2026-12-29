import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,liveStage,perform} from '../scene/entry.mjs';
import {contactView,proximity} from '../client/contact.mjs';
import {receipt,signalPacket} from '../server/contact.mjs';

function fixture(t){
  const prev=globalThis.document;
  globalThis.document={hidden:false,querySelector:()=>null};
  t.after(()=>{if(prev)globalThis.document=prev;else delete globalThis.document;});
  const s=initial();liveStage(s);
  // Deliberately set up a convincing, but entirely local, adjacent seat.
  s.p={...s.p,x:1,z:4.5};s.a={...s.a,x:1,z:4.3,yaw:Math.PI};
  s.places={roles:[0,1].map(slot=>({slot,seat:'sofa',phase:'idle',down:1}))};
  assert.equal(proximity(s),'beside');
  const f={s,rev:8,time:10000,sent:[],messages:[],choice:'listen'};
  s.house.revision=8;
  const send=async(name,x)=>{
    assert.equal(name,'contact');
    f.sent.push(x);
    if(f.respond)return f.respond(x);
    if(x.op!=='call')return {ok:true};
    return {ok:true,id:42,focus:f.choice,cue:x.cue,revision:x.revision,remaining:3300};
  };
  f.view=contactView(send,()=>({s}),()=>f.rev,x=>f.messages.push(x),()=>f.time);
  f.tick=()=>{f.time+=1000;f.view.tick();};
  return f;
}
const drain=()=>new Promise(r=>setImmediate(r));

test('staged desk / shared reading: no passive call, E reaches the real revision without claiming the staged seats',async t=>{
  const f=fixture(t),{view,s}=f;
  globalThis.location = { hash:"#debug" }; t.after(()=>{delete globalThis.location;});
  // The room director marks herDesk as a local pair action.
  const desk=initial();liveStage(desk);perform(desk,'herDesk');
  assert.equal(desk.house.local,true);
  s.house.local=desk.house.local;
  s.house.present=true;
  f.rev=13; // local projection held back by a loan
  f.tick();f.tick();f.tick();
  assert.deepEqual(f.sent,[]);
  const before=structuredClone({a:s.a,p:s.p,places:s.places,house:s.house});
  await Promise.all([view.call(),view.call()]);
  const expected={op:'call',revision:13,confirm:true,cue:'voice'};
  assert.deepEqual(f.sent,[expected]);
  const client='12345678-1234-1234-1234-123456789012';
  assert.deepEqual(signalPacket(client,f.sent[0]),{op:'call',revision:13,cue:'voice',client});
  assert.match(view.label,/轨迹 #42.*分心听你说.*演练画面不变/);
  view.rendered(42);f.tick();f.tick();await drain();
  assert.deepEqual(f.sent,[expected]);
  assert.deepEqual({a:s.a,p:s.p,places:s.places,house:s.house},before);
  assert.equal(s.house.attention,undefined);
  assert.equal(view.label,f.messages.at(-1));
});

for(const late of ['near','gone'])
test('E after a pair action waits for the withdrawal and ignores stale gestures; late '+late,async t=>{
  const f=fixture(t),{view,s}=f;
  s.house.present=true;
  const replies={near:Promise.withResolvers(),gone:Promise.withResolvers()};
  // A stay receipt leaves the camera alone; it says nothing about her next activity.
  f.respond=x=>x.op==='call'?receipt({ok:true,id:73,revision:x.revision,focus:'stay',cue:x.cue,remaining:8000},x):
    replies[x.op].promise;
  f.tick();f.tick();
  assert.deepEqual(f.sent.map(x=>x.op),['near']);
  s.house.local=true;
  const decision=view.call();
  assert.equal(view.calling,true);
  const answer=()=>replies.near.resolve({ok:true,id:72,revision:8,focus:'glance',cue:'beside',remaining:3000});
  if(late==='gone')answer();
  await drain();
  assert.deepEqual(f.sent.map(x=>x.op),['near','gone']);
  assert.equal(s.house.attention,undefined);
  replies.gone.resolve({ok:true});await decision;
  if(late==='near'){answer();await drain();}
  assert.equal(s.house.attention,undefined);
  view.rendered(73);await drain();
  assert.deepEqual(f.sent.map(x=>x.op),['near','gone','call']);
  assert.equal(f.sent.at(-1).cue,'voice');
  assert.match(view.label,/^轨迹 #73 .*未要求转头 · 演练画面不变$/);
  assert.doesNotMatch(view.label,/继续手头的事|继续专注|看一眼|已响应/);
  assert.equal(view.calling,false);
});

test('no call on hidden, scripted, or disconnected scenes, no queued send after reconnect',async t=>{
  const f=fixture(t),{view,s}=f;
  s.house.local=true;
  document.hidden=true;await view.call();document.hidden=false;
  s.rehearsal={};await view.call();delete s.rehearsal;
  for(const rev of [-1,null,undefined]){f.rev=rev;await view.call();}
  f.rev=0;f.tick();f.tick();await drain();
  assert.deepEqual(f.sent,[]);
  f.respond=()=>({ok:false,reason:'cooldown'});
  await view.call();f.tick();f.tick();await drain();
  assert.match(f.messages.at(-1),/刚叫过/);
  assert.deepEqual(f.sent,[{op:'call',revision:0,confirm:true,cue:'voice'}]);
});

test('an accepted call never creates a false rendered receipt if a local animation starts while waiting',async t=>{
  const f=fixture(t),{view,s}=f;
  let finish;
  f.respond=x=>x.op==='call'?new Promise(resolve=>{finish=resolve;}):{ok:true};
  f.tick();
  const result=view.call();
  s.house.local=true;f.tick();
  finish({ok:true,id:8,revision:8,focus:'glance',cue:'beside',remaining:5800});
  await result;
  view.rendered(8);f.tick();await drain();
  assert.equal(s.house.attention,undefined);
  assert.match(f.messages.at(-1),/轨迹 #8.*看一眼.*演练画面不变/);
  assert.equal(f.sent.filter(x=>x.op==='shown').length,0);
});
