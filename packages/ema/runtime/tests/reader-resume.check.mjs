import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";
import { read, save } from "../life/io.mjs";
import { BASE, chapter, fixtureBook, habitat, node } from "../life/reading.mjs";

const now=1797573934;
const offline=()=>{ throw Error("offline"); };
const cursor=l=>[l.r.book.edition,l.r.cursor.a,l.r.clock,l.r.end];
const saved=l=>{
  const {edition,at,clock,end}=read(l.store);
  return [edition,at,clock,end];
};
function session(t) {
  let l;
  t.after(()=>l?.close());
  return async options=>{
    await l?.close();
    l=await fixture({home:l?.home,now,fetch:offline,...options});
    return l;
  };
}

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
  a.r.mark();
  const expected=cursor(a);
  await a.close();
  for (const get of [offline,page("改版。")]) {
    const b=await open({fetch:get});
    assert.ok(b.lost && !b.actions(now).includes("read"));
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
  const original=read(a.store), marks=read(a.r.file);
  delete marks[expected[0]];
  for (const change of ["same","version","midline","newer"]) {
    const snapshot=structuredClone(original), m=snapshot.habitat.marks[2];
    if (change==="version") m.version++;
    if (change==="midline") m.at++;
    const newer=a.r.lines[4].a;
    if (change==="newer") marks[expected[0]]={at:newer};
    save(a.r.file,marks);
    save(a.store,snapshot);
    const b=await open();
    assert.deepEqual(cursor(b),change==="same"?expected:[expected[0],change==="newer"?newer:0,0,false]);
    await b.close();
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
  await a.run_plan({action:"put",seconds:60},now);
  await a.run_plan({action:"take",index:2,seconds:60},now);
  await a.run_plan({action:"put",seconds:60},now);
  await a.close();
  save(a.r.file,{});
  const b=await open();
  await b.run_plan({action:"take",index:1,seconds:60},now);
  assert.deepEqual(cursor(b),expected);
});

test("a pending restart cancels the old page-end alarm but keeps the later deadline",async t=>{
  const book=fixtureBook("最后一行。");
  const open=session(t), a=await open({book});
  await a.run_plan({action:"read",untilEnd:true},now);
  a.last_call=now-240;
  a.r.clock=a.r.duration-.1;
  await a.close();
  const original=read(a.store);
  for (const delay of [0,600]) {
    save(a.store,{...original,pending:true,next:now+delay});
    const b=await open({book});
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
  const old=read(a.store);
  delete old.pending;
  old.next=now;
  save(a.store,old);
  const b=await open();
  assert.equal(b.next,now+2);
  await b.close();
  for (const pending of [null,0,"false",{}]) {
    save(a.store,{...old,pending});
    await assert.rejects(open(),/bad checkpoint/);
  }
});

test("a missing local edition mark recovers from an exact line, never a changed edition",async t=>{
  const open=session(t), a=await open();
  assert.ok(a.r.turn(1));
  a.r.line=2;
  a.r.clock=.26;
  const expected=cursor(a);
  await a.close();
  const snapshot=read(a.store);
  for (const variant of ["same","newer","wrong","middle"]) {
    const state=structuredClone(snapshot);
    const later=a.r.lines[3].a;
    if (variant==="wrong") state.edition="a".repeat(64);
    if (variant==="middle") state.at++;
    save(a.r.file,variant==="newer"?{[expected[0]]:{at:later}}:{});
    save(a.store,state);
    const b=await open();
    assert.deepEqual(cursor(b),variant==="same"?expected:[expected[0],variant==="newer"?later:0,0,false]);
    await b.close();
  }
});
