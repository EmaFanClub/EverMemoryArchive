import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,liveStage,mergeHome,residentPose} from '../scene/entry.mjs';
import {together} from '../client/together.mjs';

const drain=()=>new Promise(r=>setImmediate(r));
function create(t){
  const saved=[globalThis.document,globalThis.addEventListener,globalThis.performance,globalThis[Symbol.for('HD0.shared.books')]];
  const state=initial();liveStage(state);
  const keys=['document','addEventListener','performance',Symbol.for('HD0.shared.books')];
  const hooks={},calls=[],notes=[];
  const f={time:0,s:state,calls,notes,reads:0,status:'connecting',apply:true};
  globalThis.performance={now:()=>f.time};
  globalThis.document={hidden:false,addEventListener:(k,v)=>hooks[k]=v,querySelector:()=>({})};
  globalThis.addEventListener=(k,v)=>hooks[k]=v;
  const frame={status:'ready',activity:'reading',age:2,seq:10,
    habitat:{v:1,at:'sofaWindow',hand:null,revision:11,layout:0,vase:false,bins:{table:[10,9,8],tray:[],night:[],sofa:[]},version:null,page:null}};
  const api=async (key,x)=>{
    if(key==='resident'){
      if(x.op==='disconnect')return {status:'off'};
      f.reads++;
      return f.status==='ready'?frame:{status:f.status,age:0,reference:frame};
    }
    if(x.op!=='call')return {ok:true};
    calls.push(x);
    return {ok:true,cue:x.cue,revision:x.revision,id:58,focus:'glance',remaining:4800};
  };
  const room=together(api,x=>notes.push(x),()=>({s:state,ai:{mergeHome:(...args)=>f.apply&&mergeHome(...args),residentPose}}));
  f.view=room.contact;
  f.tick=async ms=>{f.time+=ms;room.tick();await drain();};
  f.hide=()=>{document.hidden=true;hooks.visibilitychange();};
  f.show=()=>{document.hidden=false;hooks.visibilitychange();};
  t.after(()=>{
    hooks.pagehide();
    keys.forEach((key,i)=>{if(saved[i]===undefined)delete globalThis[key];else globalThis[key]=saved[i];});
  });
  return f;
}
test('cold return: only an explicit E waits; 3.2 seconds of connecting, one call with a fresh revision',async t=>{
  const f=create(t);
  await drain();await f.tick(240);
  const first=f.view.call(),second=f.view.call();
  assert(f.view.waiting);assert.match(f.notes[0],/Esc/);
  for(let i=0;i<7;i++)await f.tick(400);
  assert.equal(f.calls.length,0);
  assert(f.reads>=6&&f.reads<=9);
  f.status='ready';await f.tick(400);await f.tick(230);
  await Promise.all([first,second]);
  assert.deepEqual(f.calls,[{op:'call',cue:'voice',revision:11,confirm:true}]);
  assert.equal(f.view.waiting,false);assert.equal(f.view.calling,false);
  assert.equal(f.s.house.attention.kind,'glance');
  const reads=f.reads;await f.tick(420);assert.equal(f.reads,reads);
});

for(const mode of ['esc','hide','deadline','stage','offline','stale','deciding','blocked','deferred']){
  test('pending E never dispatches later: '+mode,async t=>{
    const f=create(t);
    await drain();await f.tick(300);
    const pending=f.view.call();
    assert(f.view.waiting);
    if(mode==='esc')assert(f.view.cancel());
    else if(mode==='hide'){f.hide();f.show();}
    else if(mode==='deadline')await f.tick(7000);
    else if(mode==='stage')f.s.house.local=true;
    else f.status=mode;
    await f.tick(550);await f.tick(250);
    assert(!f.view.waiting);
    await pending;
    f.status='ready';await f.tick(2300);await f.tick(300);
    assert.equal(f.calls.length,0);
    assert(!f.s.house.attention);
    if(mode==='deadline')assert.match(f.notes.at(-1),/7 秒内未同步/);
  });
}

test('remote pose blocked by local activity: voice only, no false animation or later replay',async t=>{
  const f=create(t);
  await drain();f.apply=false;f.status='ready';
  await f.tick(450);await f.tick(300);
  assert.equal(f.s.house.revision,-1);assert.equal(f.calls.length,0);
  await f.view.call();
  assert.deepEqual(f.calls,[{op:'call',cue:'voice',revision:11,confirm:true}]);
  assert.match(f.view.label,/不补演/);
  f.apply=true;await f.tick(400);
  assert.equal(f.s.house.revision,11);assert.equal(f.s.house.attention,undefined);
  assert.equal(f.calls.length,1);
});
