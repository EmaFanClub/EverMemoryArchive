import test from 'node:test';
import assert from 'node:assert/strict';
import {readFrame,residentCommand,residentSource} from '../server/resident.mjs';
import {createTrace,stamp} from '../client/room-log.mjs';

const habitat=()=>({v:1,at:'sofaWindow',hand:null,version:null,page:null,revision:1,layout:0,spines:11,
  bins:{tray:[],table:[10,9,8],night:[2],sofa:[]},vase:false});
const home=()=>({v:1,rev:9,active:null,available:[],
  state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]});
const idle=()=>({status:'ready',activity:'resting',age:0,seq:20,auth:false,habitat:habitat(),home:home(),
  timing:{at:1797581950,since:1797573934,next:1797581956,untilEnd:false}});
const failure=()=>({status:'deferred',activity:'resting',habitat:habitat(),age:3,
  seq:22,auth:false,timing:{at:1797582000,since:1797573934,next:1797582300,untilEnd:false,fault:'timeout'}});
const project=x=>({...readFrame(x,true).value,age:x.age});
test('a bounded clock only for the operator, never a raw error, budget, model text or private thought',()=>{
  const f=failure();
  const ordinary=readFrame(f).value;
  assert.deepEqual(ordinary,{status:'deferred'});
  const cmd=residentCommand('test',{monitor:true}).at(-1);
  assert(!/resume\.json|memo|history|lingering|onMind|budget|sight|last_call/.test(cmd));
  f.timing.fault='private';f.timing.memo='private';f.habitat.txt='private';
  f.history=['private'];f.sight={note:'private'};f.budget='private';
  const p=project(f);
  assert(!JSON.stringify(p).includes('private'));
  assert.equal(p.status,'deferred');
  assert.equal(p.activity,'resting');
  assert.equal(p.habitat.at,'sofaWindow');
  assert.equal(p.habitat.spines,undefined);
  assert(!p.home);
  assert.equal(p.timing.seq,22);
  f.timing.next=NaN;assert(!project(f).timing);
  f.habitat.bins.sofa=[2];assert.equal(readFrame(f,true),null);
  assert.equal(stamp(1797582300),'16:25:00');
});
test('observed timeout is not an extra rest decision; countdown uses producer time and snapshot age',t=>{
  let clock=90000,push;
  const trace=createTrace(()=>clock);
  const watch=residentSource('@actor',{monitor:true,subscribe(send){push=send;return ()=>{};}});
  t.after(watch(trace.receive));
  push(idle());
  push({...idle(),seq:21,status:'deciding',timing:null});
  trace.receive({status:'stale'});
  assert(!trace.facts().schedule);
  const f=failure();
  push(f);
  clock+=5000;
  assert.match(trace.facts().health,/超时.*timeout/);
  assert.match(trace.facts().formal,/上次状态.*靠窗/);
  assert.match(trace.facts().schedule,/重试 16:25:00.*4分52秒/);
  assert(!trace.events().some(e=>e.type==='revision'));
  const fresh=idle();fresh.seq=23;fresh.habitat.revision=2;
  push(fresh);push(fresh);push(f);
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
const monitored=()=>({...failure(),home:home()});
const thinking=()=>({...idle(),status:'deciding'});
test('a fresh observed room survives a transient planner failure without upgrading the planner',()=>{
  const raw=monitored();
  raw.home.memo='private';
  assert.deepEqual(readFrame(raw).value,{status:'deferred'});
  for(const fault of ['timeout','transport','connection','stream','upstream']){
    raw.timing.fault=fault;
    const f=project(raw);
    assert.equal(f.status,'deferred');assert.equal(f.activity,'resting');
    assert.deepEqual(f.habitat,habitat());
    assert.equal(f.home.rev,9);assert.equal(f.timing.fault,fault);
    assert(!JSON.stringify(f).includes('private'));
  }
  const t=thinking();delete t.timing;
  assert.equal(project(t).status,'deciding');
  assert.deepEqual(project(t).home,home());
  assert(!readFrame(idle()).value.home,'ordinary viewers do not receive object permissions');
});
test('a pose, incomplete state, blocked planner or denied account cannot authorize use of the room',()=>{
  for(const alter of [f=>delete f.home,f=>delete f.habitat,f=>delete f.timing,f=>f.status='blocked',
    f=>f.auth=true,
    ...['auth','quota','usage','action','request','setup','format'].map(k=>f=>f.timing.fault=k)]){
    const raw=monitored();alter(raw);
    assert(!project(raw).home);
  }
  for(const alter of [f=>f.home.state[0]=9,f=>f.habitat.bins.sofa=[2],f=>f.habitat.spines=1]){
    const raw=monitored();alter(raw);
    assert.equal(readFrame(raw,true),null);
  }
  assert(!readFrame({...monitored(),status:'stale'},true));
});
