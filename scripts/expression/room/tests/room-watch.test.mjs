import test from 'node:test';
import assert from 'node:assert/strict';
import {readFrame,residentCommand,physicalFrame} from '../server/resident.mjs';
import {createTrace,stamp} from '../client/room-log.mjs';
import {together} from '../client/together.mjs';
import * as ai from '../scene/entry.mjs';

const habitat=()=>({v:1,at:'sofaWindow',hand:null,version:null,page:null,revision:1,layout:0,
  bins:{tray:[],table:[10,9,8],night:[2],sofa:[]},vase:false});
const h=habitat();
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
  const trace=createTrace(), frame=idle(), player={house:{layout:0,revision:1},library:{bins:h.bins,loans:[null,null]}};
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
test('cold open during a failed decision restores last reported seat, never grants write access',async()=>{
  const old=[globalThis.document,globalThis.addEventListener,globalThis.performance];
  const s=ai.initial();ai.liveStage(s);
  const key=Symbol.for('HD0.shared.books'), listeners={},sent=[],notes=[];
  const add=(k,f)=>{listeners[k]=f;};
  try{
    globalThis.performance={now:()=>12345};
    globalThis.document={hidden:false,querySelector:()=>({}),addEventListener:add};
    globalThis.addEventListener=add;
    const view=together(async(name,p)=>{sent.push([name,p.op]);return project(failure());},m=>notes.push(m),()=>({s,ai}));
    await new Promise(r=>setImmediate(r));view.tick();view.info();
    assert.match(notes[0],/timeout.*16:25/);
    assert.equal(s.places.roles[1].seat,'sofa');
    await globalThis[key](2,'night','sofa');
    assert.match(notes.at(-1),/暂时没动书/);
    assert.deepEqual(sent,[['resident','read']]);
    listeners.pagehide();
  }finally{
    delete globalThis[key];
    for(const [i,k] of ['document','addEventListener','performance'].entries()){
      if(old[i]===undefined)delete globalThis[k];else globalThis[k]=old[i];
    }
  }
});

const monitored=()=>({...failure(),home:{v:1,rev:9,active:null,available:[],
  state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}});
test('a fresh observed room survives a transient planner failure without upgrading the planner',()=>{
  const raw=monitored();
  raw.home.memo='private';
  assert.deepEqual(readFrame(raw).value,{status:'deferred'});
  for(const fault of ['timeout','transport','connection','stream','upstream']){
    raw.timing.fault=fault;
    const f=project(raw),room=physicalFrame(f);
    assert.equal(f.status,'deferred');assert(!f.home&&!f.habitat&&!f.activity);
    assert.deepEqual(f.reference,failure().reference);
    assert.equal(room.home.rev,9);assert.equal(room.habitat.at,'sofaWindow');
    assert.equal(room.physicalOnly,true);assert.equal(room.timing.fault,fault);
    assert(!JSON.stringify(f).includes('private'));
    assert(!physicalFrame({...f,age:32}));
  }
  const thinking=monitored();thinking.status='deciding';delete thinking.timing.fault;
  const t=project(thinking);assert.equal(t.status,'deciding');assert(physicalFrame(t).physicalOnly);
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
test('a physical-only observer can talk against the live scene but does not announce a visit or submit a book move',async()=>{
  const old=[globalThis.document,globalThis.addEventListener,globalThis.performance];
  const s=ai.initial();ai.liveStage(s);
  const key=Symbol.for('HD0.shared.books'),listeners={},sent=[],notes=[],label={};
  const add=(k,f)=>{listeners[k]=f;};
  let clock=12000;
  try{
    globalThis.performance={now:()=>clock};
    globalThis.document={hidden:false,querySelector:q=>q==='header .id small'?label:{},addEventListener:add};
    globalThis.addEventListener=add;
    const f=project(monitored());
    const view=together(async(name,p)=>{sent.push([name,p.op]);return f;},m=>notes.push(m),()=>({s,ai}),null,
      {claim(){sent.push(['unexpected visit']);return true;},busy:()=>false});
    await new Promise(r=>setImmediate(r));view.tick();
    clock+=6100;view.tick();await new Promise(r=>setImmediate(r));
    assert(view.synced(s));assert(!view.writable(s));
    assert.equal(s.house.dwelling.rev,9);assert.equal(s.places.roles[1].seat,'sofa');
    assert.match(label.textContent,/房间已同步.*自主决定超时/);
    const trace=createTrace();trace.receive(f);
    assert.match(trace.facts(s).sync,/已同步/);assert.match(trace.facts(s).health,/timeout/);
    assert.doesNotMatch(trace.facts(s).formal,/上次状态/);
    await globalThis[key](2,'night','sofa');assert.match(notes.at(-1),/暂时没动书/);
    assert(sent.length>0&&sent.every(([name,op])=>name==='resident'&&op==='read'));
    listeners.pagehide();assert(!view.synced(s));
  }finally{
    delete globalThis[key];
    for(const [i,k] of ['document','addEventListener','performance'].entries()){
      if(old[i]===undefined)delete globalThis[k];else globalThis[k]=old[i];
    }
  }
});
