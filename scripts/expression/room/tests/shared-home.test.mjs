import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {initial,step,perform,liveStage,mergeHome,residentPose,moveItem} from '../scene/entry.mjs';
import {sofaSnapshot,personalSnapshot,lifecycleSnapshot} from '../scene/entry.mjs';
import {personalIntent} from '../scene/personal.mjs';
import {shelfSnapshot} from '../scene/library.mjs';
import {editions} from '../scene/editions.mjs';
import {readFrame,bookWriter} from '../server/resident.mjs';

const cfg=JSON.parse(readFileSync(new URL('../client/tuning.json',import.meta.url)));
function frame(){
  return {status:'ready',activity:'resting',age:1,seq:100,auth:false,
    habitat:{v:1,at:'sofaWindow',hand:null,revision:1,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null}};
}
function room(){
  const s=initial(), f=frame();
  liveStage(s);
  const sync=()=>mergeHome(s,readFrame(f)?.value,residentPose);
  const advance=(n,x=0,z=0)=>{
    for(let i=0;i<n;i++){step(s,{x,z},cfg,1/60);if(!(i%60))sync();}
  };
  assert(sync());
  return {s,f,sync,advance};
}
test('full interactive home: walk, call her from sofa, no heartbeat teleport',t=>{
  globalThis.location = { hash:'#debug' }; t.after(()=>{delete globalThis.location;});
  const {s,f,sync,advance}=room();
  assert.equal(s.places.roles[1].seat,'sofa');
  const x=s.p.x,z=s.p.z,seat=s.a.z;
  advance(70,-1,-1);
  assert(Math.hypot(s.p.x-x,s.p.z-z)>.4);
  assert.equal(s.house.local,false);
  assert.equal(s.a.z,seat);
  perform(s,'come');advance(1120);
  assert(s.house.local);
  assert(Math.hypot(s.p.x-s.a.x,s.p.z-s.a.z)<1.3);
  assert(Math.abs(s.a.z-seat)>.8);
  const pair=[s.p.x,s.p.z,s.a.x,s.a.z];
  f.habitat.at='desk';f.habitat.revision++;
  assert(sync());
  assert.deepEqual([s.p.x,s.p.z,s.a.x,s.a.z],pair);
  assert.equal(f.habitat.layout,0);
});
test('one shared book, no exposure of the owner hand or stale replay',()=>{
  const {s,f,sync,advance}=room();
  perform(s,'folio:select:2');advance(8);
  assert.equal(s.house.local,false);
  const h=f.habitat;
  assert(shelfSnapshot(s).actions.includes('sofa'));
  h.layout++;h.bins.sofa.push(h.bins.night.pop());
  assert(sync());assert.equal(shelfSnapshot(s).location,'sofa');
  assert(!shelfSnapshot(s).actions.includes('sofa'));
  h.layout--;assert(!sync());h.layout++;
  h.bins.night=[2];assert.equal(readFrame(f),null);h.bins.night=[];
  h.revision++;h.hand=h.bins.sofa.pop();h.page=1;h.version=editions[2].version;
  f.activity='reading';
  assert(sync());
  assert.equal(s.library.loans[1],2);
  assert(!shelfSnapshot(s).actions.includes('night'));
  h.page=3;assert(sync());assert.equal(s.activities.actors[1].book.page,1);
  const prior=structuredClone(s.house);
  f.status='stale';assert(!sync());assert.deepEqual(s.house,prior);
});
test('the player can sit with her; layout updates do not evict the player',()=>{
  const {s,f,sync,advance}=room();
  perform(s,'mySofa');advance(1800);
  assert.deepEqual(s.places.roles.map(q=>q.seat),['sofa','sofa']);
  assert.notEqual(s.places.roles[0].slot,s.places.roles[1].slot);
  const before=structuredClone(s.p);
  f.habitat.bins.sofa=[f.habitat.bins.night.pop()];f.habitat.layout++;
  assert(sync());assert.deepEqual(s.p,before);
});
test('visitor command uses only the selected book, stale or held moves start no process',async()=>{
  let calls=0;const packets=[];
  function launch(cmd,args,opts){
    calls++;
    assert.equal(opts.shell,false);
    const p=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stdin:new PassThrough()});
    let body='';
    p.stdin.on('data',b=>{body+=b;}).on('end',()=>{
      packets.push(JSON.parse(body));p.stdout.end('{"ok":true,"layout":1}\n');p.emit('close',0);
    });
    return p;
  }
  const write=bookWriter('local-test',{launch});
  const request={book:2,source:'night',dest:'sofa',revision:1,layout:0};
  const f=frame();
  assert.equal((await write(request,{status:'stale'})).ok,false);
  for(const bad of [{source:'shelf'},{revision:4},{layout:3},{book:44},{dest:'hand'}])
    assert(!(await write({...request,...bad},f)).ok);
  f.habitat.hand=2;assert(!(await write(request,f)).ok);f.habitat.hand=null;
  assert.equal(calls,0);
  const job=write({...request,extra:'discard me'},f);
  assert.equal((await write(request,f)).reason,'busy');
  assert.deepEqual(await job,{ok:true,layout:1});
  assert.equal(calls,1);assert.deepEqual(packets,[request]);
  const local=bookWriter('@actor',{launch,exchange:async msg=>{packets.push(msg);return {ok:true,layout:1}}});
  assert.deepEqual(await local({...request,extra:'discard me'},f),{ok:true,layout:1});
  assert.equal(calls,1);assert.deepEqual(packets,[request,request]);
});

test('visitor view: entering, calling and seeing status never publish; only one explicit move',async()=>{
  const {s,f,advance}=room();
  const sent=[],labels=[],listeners={};
  const {together}=await import('../client/together.mjs');
  const key=Symbol.for('HD0.shared.books');
  const add=(name,callback)=>{listeners[name]=callback;};
  const api=async (key,packet)=>{
    if(key==='resident')return f;
    sent.push({key,packet});
    return {ok:true,layout:1};
  };
  const saved=[globalThis.document,globalThis.addEventListener,globalThis[key]];
  try {
    globalThis.document={hidden:false,querySelector:()=>({}),addEventListener:add};
    globalThis.addEventListener=add;
    const controller=together(api,t=>labels.push(t),()=>({s,ai:{mergeHome,residentPose,moveItem}}));
    await new Promise(resolve=>setImmediate(resolve));
    controller.tick();
    perform(s,'come');
    controller.info();
    assert.deepEqual(sent,[]);
    await globalThis[key](2,'table','sofa');
    assert.deepEqual(sent,[]);
    await globalThis[key](2,'night','sofa');
    await globalThis[key](2,'night','sofa');
    assert.deepEqual(sent,[]);
    assert.equal(s.itemTrip?.claim.phase,'approach');
    for(let i=0;!sent.length&&i<25;i++)advance(60);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(sent,[{key:'book-move',packet:{op:'place',confirm:true,
      move:{book:2,source:'night',dest:'sofa',layout:0,revision:1}}}]);
    assert.deepEqual(s.library.bins.night,[2]);
    listeners.pagehide();
    assert.equal(sent.length,1);
  } finally {
    for(const [i,k] of ['document','addEventListener',key].entries()){
      if(saved[i]===undefined)delete globalThis[k];else globalThis[k]=saved[i];
    }
  }
});

test('a screen-only reader has a pose, not a volume, page controls or a bookmark',t=>{
  globalThis.location = { hash:'#debug' }; t.after(()=>{delete globalThis.location;});
  for (const at of ['desk','sofaWindow','sofaInner','bed']) {
    const {s,f,sync,advance}=room();
    f.habitat.at=at; f.habitat.revision++;
    f.activity='reading'; assert(sync());
    advance(90);
    const before=structuredClone(s.library.marks);
    const locations=structuredClone(s.library.bins);
    const read=s.activities.actors[1];
    assert.equal(read.task,'read');
    assert.ok(read.book?.open>0);
    for (const panel of [sofaSnapshot,personalSnapshot]) {
      const p=panel(s).people[1];
      assert.equal(p.reader,true);
      assert.deepEqual([p.index,p.page,p.count,p.pin,p.lines],[undefined,undefined,0,null,undefined]);
    }
    assert.equal(lifecycleSnapshot(s,1).canPause,false);
    for (const command of ['next','pin','ribbon','prev']) {
      personalIntent(s,'activity:'+command+':1',()=>assert.fail('not a movement'));
      assert.ok(!read.book.newLines);
    }
    // A pre-fix hot state can contain an invalid turn with fallback edition 0.
    Object.assign(read.book,{newLines:[[],[]],next:1,fold:0.999});
    advance(20);
    assert.ok(!read.book.newLines);
    assert.equal(read.book.page,0);
    assert.deepEqual(s.library.marks,before);
    assert.equal(s.library.loans[1],null);
    perform(s,'activity:task:1:idle');advance(60);
    assert.ok(!read.book);
    assert.deepEqual(s.library.bins,locations);
    assert.deepEqual(s.library.marks,before);
  }
});
test('the same seat can alternate a private reader and physical volume zero',()=>{
  const {s,f,sync,advance}=room();
  const h=f.habitat;
  h.revision++;h.at='desk';f.activity='reading';assert(sync());
  assert.equal(sofaSnapshot(s).people[1].reader,true);
  h.revision++;h.layout++;h.hand=0;h.page=1;h.version=editions[0].version;
  assert(sync());advance(70);
  const paper=personalSnapshot(s).people[1];
  assert.equal(paper.reader,false);assert.equal(paper.index,0);assert.ok(paper.count>1);
  personalIntent(s,'activity:pin:1',()=>{});
  personalIntent(s,'activity:next:1',()=>{});advance(90);
  assert.equal(sofaSnapshot(s).people[1].page,1);
  assert.equal(s.library.marks[0].pin,0);
  h.revision++;h.layout++;h.hand=h.page=h.version=null;assert(sync());
  assert.equal(personalSnapshot(s).people[1].pin,null);
  assert.equal(sofaSnapshot(s).people[1].reader,true);
  assert.equal(s.library.marks[0].pin,0);
});
