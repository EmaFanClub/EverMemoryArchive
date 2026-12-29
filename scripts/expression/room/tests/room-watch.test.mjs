import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as flush} from 'node:timers/promises';
import {readFrame,residentCommand,physicalFrame} from '../server/resident.mjs';
import {arrivals} from '../server/room-arrival.mjs';
import {createTrace,stamp} from '../client/room-log.mjs';
import {together} from '../client/together.mjs';
import * as ai from '../scene/entry.mjs';
import {contactBridge} from '../server/contact.mjs';
import {houseBroker} from '../server/household.mjs';
import {withRoom,T,attention} from '../../../../packages/ema/runtime/tests/presence-fixture.mjs';
import {watch} from '../../../../packages/ema/runtime/tests/fixture.mjs';
import {reduceFrame} from '../../../../packages/ema/runtime/hd0/frame.mjs';
import {hd0ReportRevision} from '../../../../packages/ema/src/worlds/hd0-view.ts';

const habitat=()=>({v:1,at:'sofaWindow',hand:null,version:null,page:null,revision:1,layout:0,
  bins:{tray:[],table:[10,9,8],night:[2],sofa:[]},vase:false});
const idle=()=>({status:'ready',activity:'resting',age:0,seq:20,auth:false,habitat:habitat(),
  timing:{at:1797581950,since:1797573934,next:1797581956,untilEnd:false}});
const failure=()=>({status:'deferred',activity:null,reference:{activity:'resting',habitat:habitat()},age:3,
  seq:22,auth:false,timing:{at:1797582000,since:1797573934,next:1797582300,untilEnd:false,fault:'timeout'}});
const project=x=>({...readFrame(x,true).value,age:x.age});
test('a bounded clock only for the operator, never a raw error, budget, model text or private thought',()=>{
  const f=failure();
  const ordinary=readFrame(f).value;
  assert.deepEqual(ordinary,{status:'deferred'});
  const cmd=residentCommand('test',{monitor:true}).at(-1);
  assert(!/resume\.json|memo|history|lingering|onMind|budget|sight|last_call/.test(cmd));
  f.timing.fault='private';f.timing.memo='private';f.reference.habitat.txt='private';
  f.history=['private'];f.sight={note:'private'};f.reference.budget='private';
  const p=project(f);
  assert(!JSON.stringify(p).includes('private'));
  assert.equal(p.status,'deferred');assert(!p.activity&&!p.habitat);
  assert.equal(p.timing.seq,22);
  f.timing.next=NaN;assert(!project(f).timing);
  f.reference.habitat.bins.sofa=[2];assert(!project(f).reference);
  assert.equal(stamp(1797582300),'16:25:00');
});
test('observed timeout is not an extra rest decision; countdown uses producer time and snapshot age',()=>{
  let clock=90000;
  const trace=createTrace(()=>clock);
  trace.receive(project(idle()));
  trace.receive({...project(failure()),status:'deciding',timing:null});
  trace.receive({status:'stale'});
  assert(!trace.facts().schedule);
  const f=failure();
  trace.receive(project(f));
  clock+=5000;
  assert.match(trace.facts().health,/超时.*timeout/);
  assert.match(trace.facts().formal,/上次状态.*靠窗/);
  assert.match(trace.facts().schedule,/重试 16:25:00.*4分52秒/);
  assert(!trace.events().some(e=>e.type==='revision'));
  const fresh=idle();fresh.seq=23;fresh.habitat.revision=2;
  trace.receive(project(fresh));trace.receive(project(fresh));trace.receive(project(f));
  assert.equal(trace.events().filter(e=>e.type==='revision').length,1);
  assert.equal(trace.facts().code,'ready');
});
test('shelf and reader: compare official vs staged, not a claim of awareness; stale masks positions',()=>{
  const trace=createTrace(), frame=idle(), player={house:{layout:0,revision:1},library:{bins:habitat().bins,loans:[null,null]}};
  trace.receive(project(frame));
  assert.deepEqual(trace.book(player,2),['床头柜','床头柜','不在可见范围']);
  frame.habitat.bins.night=[];frame.habitat.bins.sofa=[2];frame.habitat.layout++;
  trace.receive(project(frame));
  assert.deepEqual(trace.book(player,2),['沙发','床头柜','在可见范围']);
  player.library.loans=[2,null];assert.match(trace.facts(player).sync,/暂缓/);
  assert.equal(trace.book(player,2)[1],'你手里');
  trace.receive({status:'stale'});assert.equal(trace.book(player,2),null);
  for(let i=0;i<55;i++)trace.move('blocked',2,'night','sofa','held');
  assert.equal(trace.events().length,40);
  trace.clear();assert.equal(trace.events().length,0);
  assert(!trace.report(player,2).includes('床头柜'));
});
async function openWatch(t,frame,entry,onRemark) {
  const books=Symbol.for('HD0.shared.books'),listeners={},sent=[],notes=[],label={},contacts=[];
  const old=['document','addEventListener','performance',books].map(k=>[k,globalThis[k]]);
  t.after(()=>{
    for(const [k,v] of old) {
      if(v===undefined)delete globalThis[k];else globalThis[k]=v;
    }
  });
  const s=ai.initial();
  ai.liveStage(s);
  let clock=12000;
  const add=(k,f)=>{listeners[k]=f;};
  globalThis.performance={now:()=>clock};
  globalThis.addEventListener=add;
  globalThis.document={hidden:false,querySelector:q=>q==='header .id small'?label:{},addEventListener:add};
  const view=together(async(name,p)=>{
    sent.push([name,p.op]);
    if(name==='contact')contacts.push(p);
    if(typeof frame==='function')return frame(name,p);
    return name==='room-arrival'?{ok:true}:frame;
  },m=>notes.push(m),()=>({s,ai}),onRemark,entry);
  const tick=ms=>{clock+=ms;view.tick();};
  await flush();
  tick(0);
  const checkReadOnly=async()=>{
    assert.equal(s.places.roles[1].seat,'sofa');
    await globalThis[books](2,'night','sofa');
    assert.match(notes.at(-1),/暂时没动书/);
  };
  return {s,view,sent,notes,label,tick,checkReadOnly,contacts,close:listeners.pagehide,show:listeners.pageshow};
}
for(const [change,reports] of Object.entries({
  steady:[],draft:[false,true],unshare:['receive',true],reconnect:['gone',true],close:['depart'],
}))
test('a live decision and a delayed report: '+change,t=>withRoom(async r=>{
  const latest=watch(r.l),read=()=>project(reduceFrame(latest(),true,r.now));
  const lines=[],ack=Promise.withResolvers(),hold=Promise.withResolvers();
  let typing=false,sharing=true,delay=false;
  const bridge=contactBridge(null,{exchange:async p=>{
    const reply=await r.l.signal(p,r.now,()=>r.now);
    if((delay&&p.op==='near')||p.op==='gone'){delay=false;await ack.promise;}
    return reply;
  }});
  const {s,view,contacts,tick,close,show}=await openWatch(t,
    (name,p)=>name==='contact'?bridge.send(r.client,p):read(),{busy:()=>typing},line=>lines.push(line.say));
  const step=async ms=>{tick(ms);await flush();};
  document.documentElement={hasAttribute:x=>x==='data-life-link'||x==='data-attune'&&sharing};
  s.house.present=true;
  Object.assign(s.p,{x:1.9,z:2});
  await step(240);await step(760);
  r.l.respond=async q=>{q.submitted();await hold.promise;return attention(q,'stay',{publicLine:'还在吗？'});};
  r.now=T+2;
  const pending=r.l.decide(r.now,()=>r.now);
  try {
    await flush();await step(500);
    assert.equal(read().status,'deciding');
    assert(view.synced(s)&&!view.writable(s));
    await view.contact.call();
    const {revision,dwelling}=s.house;
    const write=await houseBroker({read},bridge).serve({client:r.client,revision,serial:dwelling.rev,skill:'lamp_dim'});
    assert.equal(write.reason,'stale');
    // The actor accepted the heartbeat. Its reply alone is still in transit.
    r.now=T+8;delay=true;await step(6500);
    assert(!delay);
    if(change==='reconnect'||change==='close'){
      close({persisted:change==='reconnect'});await flush();
      if(change==='reconnect'){
        show();s.house.present=true;await flush();await step(240);await step(900);
      }
    }else for(const active of [true,false]){
      typing=change==='draft'&&active;
      sharing=!(change==='unshare'&&active);
      await step(240);
    }
    assert.deepEqual(contacts.map(p=>p.depart?'depart':p.receive?'receive':p.ambient??p.op),[true,true,...reports]);
  }finally{ack.resolve();await flush();hold.resolve();await pending;}
  const stable=change==='steady';
  r.now=T+15;await step(6700);await step(240);
  assert.deepEqual(lines,stable?['还在吗？']:[]);
  assert.equal((await r.near(15)).remark,undefined);
  assert.equal(r.rows()[0].status,stable?'ok':'expired');
  close();bridge.close();
}));
test('cold open during a failed decision restores last reported seat, never grants write access',async t=>{
  const {view,notes,sent,checkReadOnly,close}=await openWatch(t,project(failure()));
  view.info();
  assert.match(notes[0],/timeout.*16:25/);
  await checkReadOnly();
  assert.deepEqual(sent,[['resident','read']]);
  close();
});

const monitored=()=>({...failure(),home:{v:1,rev:9,active:null,available:[],
  state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}});
test('a deliberate call during timer backoff sends only voice with the live revision',async t=>{
  const f=project(monitored());
  const {s,view,contacts,close}=await openWatch(t,f);
  const room=f.room;
  delete f.room;
  await view.contact.call(); // a reference is not a live room
  f.room=room;
  f.status='deciding';
  await view.contact.call();
  f.status='deferred';
  f.timing.fault='budget_limit';
  await view.contact.call();
  assert.deepEqual(contacts,[]);
  f.timing.fault='timeout';
  await view.contact.call();
  assert.deepEqual(contacts,[{op:'call',revision:1,cue:'voice',confirm:true}]);
  assert(!view.writable(s));
  close();
});
test('a fresh observed room survives a transient planner failure without upgrading the planner',()=>{
  const raw=monitored();
  raw.home.memo='private';
  assert.deepEqual(readFrame(raw).value,{status:'deferred'});
  for(const fault of ['timeout','transport','connection','stream','upstream']){
    raw.timing.fault=fault;
    const f=project(raw),room=physicalFrame(f);
    assert.equal(f.status,'deferred');assert(!f.home&&!f.habitat&&!f.activity);
    assert.equal(hd0ReportRevision(f),undefined);
    assert.deepEqual(f.reference,failure().reference);
    assert.equal(room.home.rev,9);assert.equal(room.habitat.at,'sofaWindow');
    assert.equal(room.physicalOnly,true);assert.equal(room.timing.fault,fault);
    assert(!JSON.stringify(f).includes('private'));
    assert(!physicalFrame({...f,age:32}));
  }
  const thinking=monitored();thinking.status='deciding';delete thinking.timing.fault;
  const t=project(thinking);assert.equal(t.status,'deciding');assert(physicalFrame(t).physicalOnly);
  assert.equal(hd0ReportRevision(t),1);
  for(const invalid of [physicalFrame(t),{...t,room:null},{...t,age:32}])
    assert.equal(hd0ReportRevision(invalid),undefined);
  const ready=project(idle());assert.equal(physicalFrame(ready),ready);
});
test('a reference, expired feed, incomplete state, blocked planner or denied account cannot become a physical room',()=>{
  for(const alter of [f=>delete f.home,f=>delete f.reference,f=>delete f.timing,f=>f.status='blocked',
    f=>f.auth=true,f=>f.home.state[0]=9,f=>f.reference.habitat.bins.sofa=[2],
    ...['auth','quota','usage','action','request','setup','format'].map(k=>f=>f.timing.fault=k)]){
    const raw=monitored();alter(raw);
    const f=project(raw);assert(!f.room);assert(!physicalFrame(f));
  }
  assert(!readFrame({...monitored(),age:32},true));assert(!readFrame({...monitored(),status:'stale'},true));
});
test('a matching seat grant survives planner backoff but not a stale or occupied actor',()=>{
  let now=0;
  const gate=arrivals(()=>now),ready=project({...idle(),home:{...monitored().home,rev:8}}),later=project(monitored());
  const req={client:'visitor',id:'invite',revision:1,room:{v:2,actions:['read_with']}};
  const accepted={ok:true,id:req.id,motion:{skill:'read_with'}};
  const receipt={client:req.client,id:req.id,kind:'read',seat:'sofaInner',revision:1};
  for(const f of [later,physicalFrame(later)]){
    gate.remember(req,accepted,f);
    assert(!gate.consume(receipt,ready));
  }
  gate.remember(req,accepted,ready);
  assert(!gate.consume({...receipt,client:'other'},later));
  assert(!gate.consume(receipt,{...later,status:'deciding'}));
  assert.equal(gate.consume(receipt,later)?.op,'seated');
  assert(!gate.consume(receipt,later));
  const changed=diff=>({...later,room:{...later.room,habitat:{...habitat(),...diff}}});
  gate.remember(req,accepted,ready);
  assert.equal(gate.consume(receipt,changed({layout:1}))?.op,'seated');
  for(const f of [project(failure()),{...later,age:32},{...later,reason:'auth'},
    changed({hand:2}),changed({at:'desk',revision:2})]){
    gate.remember(req,accepted,ready);
    assert(!gate.consume(receipt,f));
  }
  gate.remember(req,accepted,ready);
  now=56000;
  assert(!gate.consume(receipt,later));
});
const visiting={visit:true,busy:()=>false};
test('a ready observer announces a visit after a visible dwell',async t=>{
  const {s,tick,contacts,close}=await openWatch(t,project(idle()),visiting);
  tick(5900);
  await flush();
  assert(!s.house.present);
  assert.deepEqual(contacts,[]);
  tick(200);
  await flush();
  assert.equal(s.house.present,true);
  assert.deepEqual(contacts,[{op:'visit',cue:'arrival',revision:1,confirm:true}]);
  close();
});
test('a physical-only observer can talk against the live scene but does not announce a visit or submit a book move',async t=>{
  const f=project(monitored());
  const {s,view,tick,sent,label,checkReadOnly,close}=await openWatch(t,f,visiting);
  tick(6100);
  await flush();
  assert(view.synced(s));assert(!view.writable(s));
  assert.equal(s.house.dwelling.rev,9);
  assert.match(label.textContent,/房间已同步.*自主决定超时/);
  const trace=createTrace();trace.receive(f);
  const facts=trace.facts(s);
  assert.match(facts.sync,/已同步/);assert.match(facts.health,/timeout/);
  assert.doesNotMatch(facts.formal,/上次状态/);
  await checkReadOnly();
  assert(!s.house.present);
  assert(sent.length>0&&sent.every(([name,op])=>name==='resident'&&op==='read'));
  s.house.pair={id:'invite',kind:'read',phase:'joined'};
  s.house.arrival={id:'invite',kind:'read',seat:'sofaInner',revision:1};
  f.status='deciding';tick(220);
  assert(s.house.arrival);
  f.status='deferred';tick(220);
  await flush();
  assert.equal(sent.filter(([name])=>name==='room-arrival').length,1);
  assert(s.house.pair.confirmed&&!s.house.arrival);
  close();
  assert(!view.synced(s));
});
