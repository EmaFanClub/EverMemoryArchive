import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fixture, fixtureHome } from "./fixture.mjs";
import { readArchiveCheckpoint } from "../../src/archive-writer.ts";
import { read, save } from "../io.mjs";
import { BASE, chapter, fixtureBook, habitat, node } from "../hd0/reading.mjs";

const {can}=await import("../hd0/activity.mjs");
const now=1797573934;
const offline=()=>{ throw Error("offline"); };
const cursor=l=>[l.r.book.edition,l.r.cursor.a,l.r.clock,l.r.end];
const saved=l=>{
  const {edition,at,clock,end}=readArchiveCheckpoint(l.home);
  return [edition,at,clock,end];
};
function legacy(state,marks) {
  const home=fixtureHome();
  save(join(home,"resume.json"),state);
  if (marks) {
    mkdirSync(join(home,"reader"));
    save(join(home,"reader","marks.json"),marks);
  }
  return home;
}
function session(t) {
  let l;
  t.after(()=>l?.close());
  return async options=>{
    await l?.close();
    l=await fixture({home:l?.home,now,fetch:offline,...options});
    return l;
  };
}

test("a migrated shelf and exact public chapter resume only in the bound scene",async t=>{
  const {Scene}=await import("../hd0/scene.mjs");
  const dir=mkdtempSync(join(tmpdir(),"ema-reader-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const link={op:"chapter",url:BASE+"/novel/view-chapter?id=5",work:"样书",by:"作者",label:"测试章"};
  const html=text=>new Response('<title>测试章</title><div id="txt" class="x"><div class="panel-body"><p>'+
    text.repeat(500)+'</p></div>',{headers:{"content-type":"text/html"}});
  const get=()=>html("书页。"), book=fixtureBook(), key=4110935817;
  const library={key,book,catalog:[{id:0,title:"在架",version:key,paper:[["纸页"]]}]};
  const a=await Scene.open(dir,now,null,{book,fetch:null});
  a.r.mount(await chapter(link,get),link);
  assert.ok(a.r.turn(1));
  a.r.clock=.2;
  a.activity="reading";
  const state=a.checkpoint();
  Object.assign(state.habitat,{catalog:key,at:"shelf"});
  const original=habitat.CATALOG;
  const fetch=t.mock.fn(get);
  const restore=()=>Scene.open(dir,now,structuredClone(state),{book,library,fetch});
  const b=await restore();
  assert.equal(b.activity,"reading");
  assert.deepEqual(cursor(b),cursor(a));
  assert.deepEqual(b.question(now).habitat.near.map(x=>x.title),["在架"]);
  assert.equal(habitat.CATALOG,original);
  assert.ok(can(b,{action:"shelf"},now));
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(fetch.mock.calls[0].arguments[0],link.url);
  const {layout,revision,spines}=b.frame(now).display.habitat;
  assert.equal(spines,1);
  const lower=book=>b.execute({op:"use",req:{move:{book,source:"shelf",dest:"tray",revision,layout}}},now);
  assert.deepEqual(await lower(1),{ok:false,reason:"invalid"});
  assert.deepEqual(await lower(0),{ok:true,layout:layout+1});
  assert.deepEqual(b.habitat.bins.tray,[0]);
  assert.deepEqual(cursor(b),cursor(a));
  await b.execute({op:"perform",req:{action:"take",index:0,revision},serial:b.dwelling.rev},now);
  assert.equal(b.frame(now).display.habitat.version,key);
  const paper=await Scene.open(dir,now,b.checkpoint(),{book,library,fetch});
  assert.equal(paper.r.book.title,"在架");
  assert.equal(fetch.mock.callCount(),1);
  fetch.mock.mockImplementation(()=>html("已变。"));
  const lost=await restore();
  assert.equal(lost.activity,"resting");
  const {edition,at,clock,end}=lost.checkpoint();
  assert.deepEqual([edition,at,clock,end],cursor(a));
  assert.deepEqual(lost.lost,link);
  assert.equal(fetch.mock.callCount(),2);
  await assert.rejects(Scene.open(join(dir,"other"),now,state),/shelf change/);
  assert.equal(fetch.mock.callCount(),2);

  // On the first migration the old reader can be ahead of the World.
  // A failed fetch must neither erase that line nor assume it is valid yet.
  const prior=structuredClone(state);
  delete prior.bookmarks;
  const later=a.r.lines[3].a;
  const home=legacy(prior,{[edition]:{at:later,n:2,link}});
  const paused=await Scene.open(home,now,prior,{book,library,fetch:offline});
  const parked=paused.checkpoint();
  assert.deepEqual(parked.bookmarks[edition],{at:later,n:2,link});
  save(join(home,"reader","marks.json"),{});
  const resumed=await Scene.open(home,now,parked,{book,library,fetch:get});
  assert.deepEqual(cursor(resumed),[edition,later,0,false]);
});

test("an unreachable or changed chapter keeps its own line, clock and page end across restarts",async t=>{
  const link={op:"chapter",url:BASE+"/novel/view-chapter?id=5",work:"样书",by:"作者",label:"测试章"};
  const page=text=>()=>new Response('<title>测试章</title><div id="txt" class="x"><div class="panel-body"><p>'+
    text.repeat(500)+'</p></div>',{headers:{"content-type":"text/html"}});
  const fetch=page("书页。");
  const open=session(t), a=await open();
  a.habitat.at="desk";
  a.r.tab=node("目录","fixture",[link]);
  a.r.mount(await chapter(link,fetch),link);
  assert.ok(a.r.turn(1));
  a.r.line=a.r.lines.length-1;
  a.r.clock=a.r.duration;
  a.r.end=true;
  const expected=cursor(a);
  await a.close();
  for (const get of [offline,page("改版。")]) {
    const b=await open({fetch:get});
    assert.ok(b.lost && !can(b.body,{action:"read"},now));
    b.persist();
    await b.close();
    assert.deepEqual(saved(b),expected);
  }
  const c=await open({fetch});
  assert.ok(!c.lost);
  assert.deepEqual(cursor(c),expected);
});

test("missing paper reader marks fall back only to the same edition and an exact line",async t=>{
  const open=session(t), a=await open();
  a.habitat.hand=a.habitat.mounted=2;
  a.r.mount(habitat.printed(2));
  assert.ok(a.r.turn(1));
  a.r.line=3;
  a.r.clock=.64;
  const expected=cursor(a);
  await a.close();
  const original=readArchiveCheckpoint(a.home);
  assert.ok(!existsSync(join(a.home,"reader")));
  assert.ok(!Object.hasOwn(original.bookmarks,expected[0]));
  delete original.bookmarks;
  for (const change of ["same","version","midline","newer"]) {
    const snapshot=structuredClone(original), m=snapshot.habitat.marks[2];
    if (change==="version") m.version++;
    if (change==="midline") m.at++;
    const newer=a.r.lines[4].a;
    const marks=change==="newer"?{[expected[0]]:{at:newer}}:{};
    const home=legacy(snapshot,marks);
    const b=await open({home});
    assert.deepEqual(cursor(b),change==="same"?expected:[expected[0],change==="newer"?newer:0,0,false]);
    await b.close();
    assert.deepEqual(read(join(home,"reader","marks.json")),marks);
    assert.equal(readArchiveCheckpoint(home).habitat.marks[2].at,b.r.cursor.a);
  }
});

test("a book put away before shutdown recovers its paper mark when taken later",async t=>{
  const open=session(t), a=await open();
  a.habitat.hand=a.habitat.mounted=1;
  a.habitat.at="shelf";
  a.r.mount(habitat.printed(1));
  assert.ok(a.r.turn(1));
  a.r.clock=.75;
  const expected=cursor(a);
  await a.perform({action:"put",seconds:60},now);
  await a.perform({action:"take",index:2,seconds:60},now);
  await a.perform({action:"put",seconds:60},now);
  await a.close();
  assert.ok(!existsSync(join(a.home,"reader")));
  const b=await open();
  await b.perform({action:"take",index:1,seconds:60},now);
  assert.deepEqual(cursor(b),expected);
});

test("a short page across restart waits a minute from opening, not from the earlier decision",async t=>{
  const open=session(t), idle=[], usage={cache_write:500,cache_read:20,output:18};
  const options={book:fixtureBook("最后一行。"),idleUntil:at=>{idle.push(at);return at+600;}};
  let at;
  const a=await open({...options,observe:async view=>{
    at+=11;
    await view.room("read",{},()=>{});
    return {usage};
  }});
  at=a.next;
  await a.tick(at,1,()=>at);
  assert.ok(a.until && a.since===at);
  const b=await open({...options,now:at+1,observe:()=>({usage})});
  await b.tick(at+4,1);
  assert.ok(b.r.end && !b.until);
  assert.equal(b.next,at+60);
  await b.tick(at+59,1);
  assert.equal(b.energy.meter(at).calls,1);
  await b.tick(at+60,1);
  assert.equal(b.energy.meter(at).calls,2);
  assert.deepEqual(idle,[at+60]);
  assert.equal(b.next,at+660);
});

test("a pending restart cancels the old page-end alarm but keeps the later deadline",async t=>{
  const book=fixtureBook("最后一行。");
  const open=session(t), a=await open({book});
  await a.perform({action:"read",untilEnd:true},now);
  a.r.clock=a.r.duration-.1;
  await a.close();
  const original=readArchiveCheckpoint(a.home);
  for (const delay of [0,600]) {
    const home=legacy({...original,pending:true,next:now+delay});
    const b=await open({book,home});
    await b.tick(now+1,1);
    assert.ok(b.r.end && !b.until);
    assert.equal(b.next,now+Math.max(300,delay));
    await b.tick(now+299,1);
    assert.equal(b.energy.meter(now).calls,0);
    await b.close();
  }
});

test("only an absent legacy pending flag defaults to false",async t=>{
  const open=session(t), a=await open();
  await a.close();
  const old=readArchiveCheckpoint(a.home);
  delete old.pending;
  old.next=now;
  const b=await open({home:legacy(old)});
  assert.equal(b.next,now+2);
  await b.close();
  for (const pending of [null,0,"false",{}]) {
    await assert.rejects(open({home:legacy({...old,pending})}),/bad checkpoint/);
  }
});

test("a missing local edition mark recovers from an exact line, never a changed edition",async t=>{
  const open=session(t), a=await open();
  assert.ok(a.r.turn(1));
  a.r.line=2;
  a.r.clock=.26;
  const expected=cursor(a);
  await a.close();
  const snapshot=readArchiveCheckpoint(a.home);
  delete snapshot.bookmarks;
  await assert.rejects(open({home:legacy(snapshot,{[expected[0]]:{at:expected[1]+1}})}),/invalid bookmark/);
  for (const variant of ["same","newer","wrong","middle"]) {
    const state=structuredClone(snapshot);
    const later=a.r.lines[3].a;
    if (variant==="wrong") state.edition="a".repeat(64);
    if (variant==="middle") state.at++;
    const home=legacy(state,variant==="newer"?{[expected[0]]:{at:later}}:{});
    const b=await open({home});
    assert.deepEqual(cursor(b),variant==="same"?expected:[expected[0],variant==="newer"?later:0,0,false]);
    await b.close();
  }
});
