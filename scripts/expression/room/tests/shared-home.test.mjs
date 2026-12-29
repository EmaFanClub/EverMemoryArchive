import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setImmediate as flush} from 'node:timers/promises';
import * as ai from '../scene/entry.mjs';
import {rainOptions,fingerprint} from '../scene/rain-policy.ts';
import {personalIntent} from '../scene/personal.mjs';
import {shelfSnapshot} from '../scene/library.mjs';
import {shelfControls} from '../scene/library-bar.mjs';
import {editions} from '../scene/editions.mjs';
import {readFrame} from '../server/resident.mjs';
import {together} from '../client/together.mjs';
import {browser,channel} from './page-fixture.mjs';
import {tick,until} from './room-fixture.mjs';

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
function bookPage(t){
  const {document,window}=browser(t,['data-together']), find=document.querySelector;
  document.querySelector=q=>find(q)??{};
  const {links,connect,wire}=channel(), notes=[];
  const key=Symbol.for('HD0.shared.books'), saved=globalThis[key];
  t.after(()=>{if(saved===undefined)delete globalThis[key];else globalThis[key]=saved;});
  const s=initial();
  liveStage(s);
  const view=together(assert.fail,text=>notes.push(text),()=>({s,ai}),undefined,
    {client:randomUUID(),connect});
  const show=f=>{
    links.at(-1).observe({...readFrame(f,true).value,age:f.age});
    view.tick();
  };
  links[0].connected();
  show(frame());
  tick(s,30);
  return {s,view,notes,show,links,wire,window,place:globalThis[key]};
}

test('the shelf and the book wheel expose shared moves only on a writable page',t=>{
  const {s,view,show,links,wire}=bookPage(t);
  perform(s,'folio:select:2');
  tick(s,8);
  const hit={kind:'shelf',key:2}, card={hit,...rainOptions(hit,{}),token:fingerprint(hit,{})};
  function available(expected){
    const entry=shelfSnapshot(s);
    assert(entry.actions.includes('sofa'));
    assert.equal(shelfControls(s,entry).includes('sofa'),expected);
    assert.equal(ai.expandRain(s,card,['bedside']).choices.some(o=>o.scope==='shared'),expected);
    assert.equal(ai.expandRain(s,card).choices.some(o=>o.id==='toTable'),expected);
  }
  available(false);
  view.frame();
  available(true);
  const picture=frame();
  delete picture.habitat.spines;
  show(picture);
  available(false);
  show(frame());
  available(true);
  links[0].replaced();
  available(false);
  assert.deepEqual(wire,[]);
});

test('only a confirmed placement of the selected book writes; a replaced page can watch but not move it back',async t=>{
  const {s,view,show,links:[link],wire,window,place}=bookPage(t);
  view.info();
  assert(view.synced(s)&&!view.writable(s));
  place(2,'night','sofa');
  assert(!s.itemTrip,'a subscription is not a drawn page');
  view.frame();
  assert(view.writable(s));
  for(const args of [[2,'table','sofa'],[44,'shelf','night'],[2,'night','hand'],[10,'table','sofa'],[8,'table','night']]){
    place(...args);
    assert(!s.itemTrip,args.join('/'));
  }
  const hit={kind:'shelf',key:2}, card={hit,...rainOptions(hit,{}),token:fingerprint(hit,{})};
  const path=['bedside'], menu=ai.expandRain(s,card,path);
  assert(menu.choices.some(c=>c.id==='sofa'&&c.scope==='shared'));
  assert(!ai.chooseRain(s,card,path,'sofa','expired',{}));
  assert(!s.itemTrip);
  assert(ai.chooseRain(s,card,path,'sofa',menu.token,{}));
  place(2,'night','sofa');
  assert.equal(s.itemTrip?.claim.phase,'approach');
  until(s,()=>s.itemTrip?.claim.phase==='place',60,view.frame);
  assert.deepEqual(wire,[],'looking at the book and carrying it do not write');
  until(s,()=>wire.length,10,view.frame);
  const [{id}]=wire;
  assert(id);
  assert.deepEqual(wire,[{type:'use',id,move:{book:2,source:'night',dest:'sofa',layout:0,revision:1}}]);
  link.receive({type:'used',id:String(Number(id)+1),ok:true,layout:1});
  await flush();
  assert.equal(s.itemTrip.claim.phase,'commit');
  link.receive({type:'used',id,ok:true,layout:1});
  await flush();
  assert(s.itemTrip.awaitFeed,'the receipt is not a new public shelf');
  assert.deepEqual(s.library.bins.night,[2]);
  link.replaced();
  const next=frame();
  next.habitat.layout++;
  next.habitat.bins.sofa.push(next.habitat.bins.night.pop());
  show(next);
  view.frame();
  until(s,()=>!s.itemTrip);
  assert.deepEqual(s.library.bins.sofa,[2]);
  assert(view.synced(s)&&!view.writable(s));
  place(2,'sofa','night');
  assert(!s.itemTrip);
  window.dispatchEvent(new Event('pagehide'));
  assert(!view.synced(s));
  assert.equal(wire.length,1);
});

test('a newer hand claim cancels the walk, and a held book cannot be placed again',t=>{
  const {s,view,show,wire,place}=bookPage(t);
  view.frame();
  place(2,'night','sofa');
  until(s,()=>s.itemTrip?.claim.phase==='carry');
  const next=frame(), h=next.habitat;
  h.revision++;
  h.hand=h.bins.night.pop();
  h.version=editions[h.hand].version;
  h.page=1;
  show(next);
  until(s,()=>!s.itemTrip,60,()=>{view.tick();view.frame();});
  view.tick();
  assert.equal(s.library.loans[1],2);
  place(2,'night','sofa');
  assert(!s.itemTrip);
  assert.deepEqual(wire,[]);
});

for(const lost of ['other object','disconnected']){
  test('an unconfirmed placement is never retried: '+lost,async t=>{
    const {s,view,notes,links,wire,show,place}=bookPage(t);
    view.frame();
    place(2,'night','sofa');
    until(s,()=>wire.length,60,view.frame);
    const [{id}]=wire;
    if(lost==='other object'){
      links[0].receive({type:'used',id,ok:true,serial:1});
      await flush();
      assert(!s.itemTrip?.awaitFeed);
    }
    links[0].close();
    await flush();
    view.retry();
    links[1].connected();
    show(frame());
    view.frame();
    links[0].receive({type:'used',id,ok:true,layout:1});
    await flush();
    tick(s,30*25);
    assert(!s.itemTrip);
    assert(!notes.includes('已放好'));
    assert.deepEqual(s.library.bins.night,[2]);
    assert.equal(wire.length,1);
  });
}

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
