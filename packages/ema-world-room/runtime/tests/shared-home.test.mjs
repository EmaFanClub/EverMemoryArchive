import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as ai from '../scene/entry.mjs';
import {personalIntent} from '../scene/personal.mjs';
import {shelfSnapshot} from '../scene/library.mjs';
import {editions} from '../scene/editions.mjs';
import {readFrame} from '../server/resident.mjs';

const cfg=JSON.parse(readFileSync(new URL('../client/tuning.json',import.meta.url)));
const {initial,step,perform,liveStage,mergeHome,residentPose,sofaSnapshot,personalSnapshot,lifecycleSnapshot}=ai;
function frame(){
  return {status:'ready',activity:'resting',age:1,seq:100,auth:false,
    timing:{at:1797581950,since:1797573934,next:1797581956,untilEnd:false},
    home:{v:1,rev:9,active:null,available:[],cups:[0,0],visitor:[],
      state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]},
    habitat:{v:1,at:'sofaWindow',hand:null,revision:1,layout:0,spines:editions.length,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null}};
}
function room(){
  const s=initial(), f=frame();
  liveStage(s);
  const sync=()=>mergeHome(s,readFrame(f)?.value,residentPose);
  const advance=(n,x=0,z=0)=>{
    for(let i=0;i<n;i++)step(s,{x,z},cfg,1/60);
  };
  assert(sync());
  return {s,f,sync,advance};
}
test('a new public position cannot teleport either person during a local rehearsal',t=>{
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
