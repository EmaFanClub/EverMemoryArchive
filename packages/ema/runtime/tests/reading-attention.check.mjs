// Exercise the actual service, including disk recovery, with local content,
// an explicit clock and no network, credentials, model or message transport.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixture, watch } from "./fixture.mjs";
import { pageFor } from "./presence-page.mjs";
import { HOLD, CNY } from "../actor/energy.mjs";
import { lingering } from "../actor/reading-awareness.mjs";
import { Book, habitat, node, item, BASE, LIST } from "../hd0/reading.mjs";
const { page } = await import("../actor/journal.mjs");
const {can,resolve}=await import("../hd0/activity.mjs");
const {inspect}=await import("../hd0/home.mjs");

const forbid = () => assert.fail("unexpected external call");
const usage = {cache_write:500,cache_read:20,output:18};
const position = l => [l.r.book.edition,l.r.cursor.a,l.r.clock,l.r.end];
const state = l => [position(l),l.habitat,l.activity,l.next,l.sight,l.history,l.lingering,l.memo];
async function visit(run,options={}) {
  const v = {
    now:1797573934,
    view() { return this.l.question(this.now); },
    can(action,params={}) { return can(this.l.body,{action,...params},this.now); },
    inspect(object) { return inspect(this.l.body,this.now,{action:"inspect",object}); },
    changes() { return this.view().habitat.changes; },
    mind() { return this.view().onMind; },
    finish() {
      const {r} = this.l;
      while (r.can_next) assert.ok(r.turn(1));
      r.line=r.lines.length-1;
      r.end=true;
      this.l.persist();
      this.l.emit(this.now);
    },
    async step(action,extra={},decide=false) {
      const l=this.l, before=this.view();
      const plan={action,seconds:180,revision:before.habitat.revision,...extra};
      assert.ok(this.can(action,extra),action+" not reachable");
      this.now++;
      if (decide) {
        l.respond=async q => {
          assert.deepEqual(q.facts.habitat,before.habitat);
          await q.room(action,{},()=>{});
          return {usage};
        };
        await l.decide(this.now,clock);
        assert.deepEqual(l.health(),{mode:"ready",fault:null});
      } else {
        await l.perform(plan,this.now);
        l.persist();
        l.emit(this.now);
      }
      habitat.validate(l.habitat);
      const out = this.frame();
      assert.equal(out.habitat.revision,before.habitat.revision+1);
      assert.equal(out.next_at,this.now+180);
      assert.equal(l.outcome,action);
      return this.view().habitat;
    },
    async deny(action,extra={}) {
      const saved=structuredClone([state(this.l),this.view()]);
      await assert.rejects(this.l.perform({action,seconds:180,...extra},this.now));
      assert.deepEqual([state(this.l),this.view()],saved);
    },
    async tick(n) {
      for (let i=0;i<n;i++) await this.l.tick(++this.now,1,clock);
    },
    async focus(index=0,extra={}) {
      await this.step("move",{to:"shelf"});
      await this.step("take",{index});
      await this.step("read",{to:"bed",...extra});
      await this.tick(9);
      assert.ok(this.l.r.cursor.a>0);
    },
    async leave() {
      await this.step("move",{to:"night"});
      await this.step("put");
      assert.deepEqual(this.changes(),[]);
    },
    async reboot(check=true) {
      const {home}=this.l, before=structuredClone(state(this.l));
      this.guest?.disconnect();
      this.guest=undefined;
      await this.l.close();
      this.l=await open(home);
      this.frame=watch(this.l);
      if (check) assert.deepEqual(state(this.l),before);
    },
    place(move) {
      this.guest??=pageFor(this.l);
      return this.guest.page.use({move});
    },
    async move(dest,source="night",book=2) {
      const {revision,layout}=this.frame().habitat;
      const move={revision,layout,source,dest,book};
      assert.deepEqual(await this.place(move),{ok:true,layout:layout+1});
      assert.equal(this.frame().habitat.layout,layout+1);
      return move;
    },
    async reject(move,reason) {
      const previous=structuredClone(state(this.l));
      assert.deepEqual(await this.place(move),{ok:false,reason});
      assert.deepEqual(state(this.l),previous);
    }
  };
  const clock=()=>v.now;
  const open=home=>fixture({home,now:v.now,clock,bili:forbid,fetch:forbid,observe:forbid,idleUntil:t=>t+180,...options});
  v.l=await open();
  v.frame=watch(v.l);
  try { return await run(v); }
  finally { v.guest?.disconnect(); await v.l.close(); }
}

test("a completed book authorizes no next page or new title; one simulated rest keeps its own timer", () => visit(async v => {
  v.finish();
  const q=v.view();
  assert.ok(q.habitat.lastPageRead && !v.can("next") && !q.habitat.near.length);
  for (const [action,args] of [["take",{index:0}],["move",{to:"wall"}],["read",{to:"shelf"}],
    ["move",{to:"shelf",revision:9}],["next"],["post"]]) await v.deny(action,args);
  const h=await v.step("rest",{},true);
  await v.reboot();
  assert.ok(h.lastPageRead && h.at==="sofaWindow" && v.l.activity==="resting");
  assert.equal(v.l.energy.meter(v.now).calls,1);
  assert.deepEqual(v.mind(),{});
}));

test("physical B → bed → desk → nightstand → A → table → restart: B resumes exact line and clock", () => visit(async v => {
  const shelf=await v.step("move",{to:"shelf"});
  assert.deepEqual(shelf.near.filter(b=>b.canTake).map(b=>b.id),[0,1,2]);
  for (const index of [3,true,-1,6,8]) await v.deny("take",{index});
  await v.deny("take",{index:0,revision:0});
  await v.step("take",{index:2});
  assert.ok(v.l.activity!=="reading" && !v.view().lines.length && !v.can("next"));
  await v.deny("take",{index:1});
  await v.deny("read");
  await v.deny("next",{to:"desk"});
  await v.deny("move",{to:"shelf"});
  await v.deny("open",{index:0});
  await v.step("read",{to:"bed",line:0,note:"这不是已读的感想"});
  assert.ok(v.l.memo===null && v.view().lines.length);
  await v.tick(8);
  const pos=position(v.l);
  assert.ok(pos[1]>0 && pos[2]>0 && !pos[3]);
  await v.step("move",{to:"desk"});
  assert.equal(v.l.activity,"reading");
  assert.deepEqual(position(v.l),pos);
  await v.leave();
  assert.deepEqual([v.view().lines,v.view().book],[[],null]);
  await v.deny("read",{to:"desk"});
  assert.ok(!(await v.step("move",{to:"shelf"})).near.some(b=>b.id===2));
  await v.step("take",{index:0});
  await v.step("read",{to:"sofaInner"});
  await v.step("move",{to:"night"});
  await v.deny("put");
  await v.step("move",{to:"table"});
  await v.step("put");
  await v.reboot();
  await v.step("move",{to:"night"});
  await v.step("take",{index:2});
  assert.deepEqual(position(v.l),pos);
  await v.step("read",{to:"sofaWindow"});
  await v.step("next");
  assert.equal(v.l.r.cursor.number,3);
  v.finish();
  await v.reboot();
  assert.ok(v.view().habitat.lastPageRead && !v.can("next"));
  await v.step("move",{to:"shelf"});
  assert.ok((await v.step("put")).near.find(b=>b.id===2).lastPageRead);
  await v.step("move",{to:"desk"});
  await v.step("reader");
  assert.equal(v.l.habitat.mounted,null);
  assert.equal(v.l.r.book,v.l.r.origin);
  assert.equal(v.l.energy.meter(v.now).calls,0);
}));

test("upper shelf, covered stack, vase and tray capacity limit a one-handed reader", () => visit(async v => {
  await v.step("move",{to:"shelf"});
  await v.step("lower",{index:7});
  await v.step("lower",{index:6});
  await v.deny("take",{index:7});
  await v.step("moveVase");
  await v.deny("take",{index:4});
  await v.step("take",{index:3});
  await v.step("put");
  await v.step("take",{index:4});
  await v.deny("put");
  assert.deepEqual(v.l.habitat.bins.tray,[7,6,3]);
  await v.reboot();
}));

test("only authorized next turns a spread; untilEnd stops the clock, not another automatic turn", () => visit(async v => {
  await v.focus();
  assert.ok(v.inspect("book.0").verbs.includes("next"));
  const next=resolve(v.view(),"next","book.0");
  assert.equal(next.untilEnd,true);
  assert.equal(v.l.r.cursor.number,1);
  await v.l.perform(next,v.now);
  assert.ok(v.l.until && v.l.next>=v.now+60);
  for (let n=0;!v.l.r.end && n<80;n++) await v.tick(1);
  assert.ok(v.l.r.end && v.l.r.can_next && !v.l.until);
  assert.equal(v.l.r.spread,3);
  assert.equal(v.l.energy.meter(v.now).calls,0);
  assert.ok(v.l.next>v.now);
}));

test("three unseen destinations have identical input; only local observation recognizes a missing book", async () => {
  const samples=[];
  for (const dest of ["sofa","table","tray"]) await visit(async v => {
    await v.focus(2);
    await v.leave();
    await v.step("move",{to:"desk"});
    const q=structuredClone(v.view());
    const before=structuredClone(state(v.l).slice(2));
    const marks=structuredClone(v.l.habitat.marks);
    const packet=await v.move(dest);
    assert.deepEqual(state(v.l).slice(2),before);
    assert.deepEqual(v.l.habitat.marks,marks);
    assert.deepEqual(v.view(),q);
    await v.reject(packet,"stale");
    const back={...packet,layout:packet.layout+1,source:dest,dest:"night"};
    await v.reject({...back,revision:back.revision-1},"stale");
    await v.reject({...back,source:"shelf"},"moved");
    // The page only copies placement fields. World must also reject a
    // malformed command arriving below that boundary, not apply its prefix.
    for(const extra of [{book:true},{path:"extra"}])
      assert.deepEqual(await v.l.interact({op:"use",move:{...back,...extra}},v.now),{ok:false,reason:"invalid"});
    assert.deepEqual(v.l.habitat.bins[dest].slice(-1),[2]);
    await v.reboot();
    assert.deepEqual(v.view(),q);
    await v.step("move",{to:"night"});
    assert.deepEqual(v.changes(),[{kind:"missing",id:2,zone:"night",title:habitat.CATALOG[2].title}]);
    assert.ok(!v.view().habitat.near.length && !v.can("take",{index:2}) && !v.inspect("book.2"));
    samples.push(structuredClone(v.view()));
    v.l.emit(v.now);
    await v.reboot();
    assert.deepEqual(v.view(),samples.at(-1));
    const snap=v.frame();
    assert.ok(!("changes" in snap.habitat) && !["sight","onMind","changes"].some(k=>k in snap));
    await v.step("rest");
    assert.equal(v.l.habitat.at,"night");
    assert.deepEqual(v.changes(),[]);
    assert.ok(!Object.values(v.l.lingering).some(x=>x.kind==="wish"));
    await v.step("move",{to:"sofaInner"});
    if (dest==="sofa") {
      assert.deepEqual(v.changes(),[{kind:"familiar",id:2,zone:"sofa"}]);
      await v.step("take",{index:2});
      assert.equal(v.l.r.cursor.a,marks[2].at);
      assert.deepEqual(v.changes(),[]);
      await v.reject({...back,revision:v.l.habitat.revision},"moved");
      await v.step("put");
      assert.deepEqual(v.l.habitat.bins.sofa,[2]);
      assert.deepEqual(v.changes(),[]);
    } else assert.deepEqual([v.changes(),v.view().habitat.near],[[],[]]);
    assert.equal(v.l.energy.meter(v.now).calls,0);
  });
  assert.deepEqual(samples[0],samples[1]);
  assert.deepEqual(samples[1],samples[2]);
});

test("return before sight is invisible; failed decision does not acknowledge; stale, full, covered moves fail", () => visit(async v => {
  await v.focus(2);
  await v.leave();
  await v.step("move",{to:"desk"});
  await v.move("sofa");
  await v.move("night","sofa");
  await v.step("move",{to:"night"});
  assert.deepEqual(v.changes(),[]);
  await v.move("sofa");
  v.l.respond=()=>({error:"timeout"});
  await v.l.decide(v.now,()=>v.now);
  assert.equal(v.changes()[0].kind,"missing");
  await v.step("rest");
  assert.deepEqual(v.changes(),[]);
  await v.move("night","sofa");
  assert.equal(v.changes()[0].kind,"familiar");
  for (const [book,dest,reason] of [[8,"night","full"],[10,"sofa","covered"]])
    await v.reject({layout:4,revision:v.l.habitat.revision,source:"table",book,dest},reason);
}));

test("while she considers a book, the visitor can move it; her later reach checks the real shelf", () => visit(async v => {
  await v.step("move",{to:"shelf"});
  const {revision,layout}=v.frame().habitat;
  const move={revision,layout,book:2,source:"shelf",dest:"night"};
  let offered, placed, reached;
  v.l.respond=async ({facts,room})=>{
    offered=facts.habitat.near.find(book=>book.id===2);
    placed=await v.place(move);
    reached=await room("take",{object:"book.2"},()=>{});
    return {usage};
  };
  await v.l.decide(++v.now,()=>v.now);
  assert.ok(offered.canTake);
  assert.deepEqual(placed,{ok:true,layout:layout+1});
  assert.equal(reached.stage,"rejected");
  assert.equal(v.l.habitat.hand,null);
  assert.deepEqual(v.l.habitat.bins.night,[2]);
  await v.reboot();
  await v.step("move",{to:"night"});
  await v.step("take",{index:2});
  assert.equal(v.l.habitat.hand,2);
}));

test("a cue can be ignored, revisited after restart, and expire without being published", () => visit(async v => {
  await v.step("move",{to:"shelf"});
  await v.step("rest",{wish:{text:"有点惦记那班船",book:1}});
  const original=v.mind(), [key]=Object.keys(original);
  assert.equal(original[key].book,1);
  assert.ok(!JSON.stringify(v.frame()).includes("有点惦记"));
  assert.ok(JSON.stringify(v.l.lease.read()).includes("有点惦记"));
  const saved=structuredClone(v.l.lingering);
  for (let i=0;i<15;i++) {
    assert.deepEqual(v.mind(),original);
    assert.deepEqual(v.l.lingering,saved);
  }
  await v.step("take",{index:0});
  assert.deepEqual(v.mind(),{});
  await v.step("read",{to:"bed"});
  assert.deepEqual(v.mind(),{});
  await v.step("move",{to:"desk"});
  await v.leave();
  await v.step("move",{to:"sofaWindow"});
  await v.reboot();
  assert.deepEqual(v.mind(),{});
  await v.step("move",{to:"shelf"});
  assert.deepEqual(v.mind(),original);
  await v.step("rest");
  assert.deepEqual(v.mind(),{});
  assert.equal(v.l.lingering[key].text,"有点惦记那班船");
  v.now+=86400;
  assert.deepEqual(v.mind(),{});
}));

test("reading interruptions are facts, not wishes; no trace without progress or at the last line", () => visit(async v => {
  await v.focus();
  await v.step("move",{to:"desk"});
  assert.deepEqual(v.mind(),{});
  const pos=position(v.l);
  await v.leave();
  await v.step("move",{to:"shelf"});
  await v.step("take",{index:1});
  await v.step("read",{to:"sofaInner"});
  await v.step("move",{to:"table"});
  await v.step("put");
  await v.reboot();
  assert.deepEqual(v.mind(),{});
  await v.step("move",{to:"night"});
  const [hint]=Object.values(v.mind());
  assert.equal(hint.paused,"reading");
  assert.equal(hint.book,0);
  assert.equal(hint.place,"night");
  assert.ok(!("wish" in hint || "lines" in hint || "edition" in hint));
  await v.step("take",{index:0});
  await v.step("read",{to:"sofaWindow"});
  assert.deepEqual(position(v.l),pos);
  assert.deepEqual(v.l.lingering,{});
  v.finish();
  await v.step("rest");
  assert.deepEqual(v.l.lingering,{});
}));

test("the first action resumes the recalled book even if the same turn ends at rest", () => visit(async v => {
  await v.focus();
  await v.step("rest");
  v.l.respond=async ({room})=>{
    await room("read",{},()=>{});
    await room("rest",{},()=>{});
    return {usage};
  };
  await v.l.decide(++v.now);
  const [last,first]=page(v.l.home,v.now).rows;
  assert.deepEqual([first.execution.action,last.execution.action,last.turn],["read","rest",first.id]);
  assert.deepEqual(first.recall.map(r=>[r.kind,r.follow]),[["reading","resumed"]]);
}));

test("a second action at a new place cannot consume a wish absent from the observation", () => visit(async v => {
  const wish={text:"还想去书桌那里坐坐",place:"desk"};
  await v.step("rest",{wish});
  v.now+=14400; // No longer a recent thought; only the desk can bring it back.
  const observations=[];
  v.l.respond=async ({room,facts})=>{
    observations.push(facts.onMind.map(x=>x.wish));
    if (observations.length===1) {
      await room("move",{object:"desk"},()=>{});
      await room("rest",{},()=>{});
    }
    return {usage};
  };
  await v.l.decide(v.now);
  const [last,first]=page(v.l.home,v.now).rows;
  assert.deepEqual([first.execution.action,last.execution.action,v.l.habitat.at],["move","rest","desk"]);
  assert.ok(!Object.values(v.l.lingering).some(x=>x.seen));
  assert.deepEqual(last.recall,[]);
  await v.l.decide(++v.now);
  assert.deepEqual(observations,[[],[wish.text]]);
}));

test("expiring an interruption leaves the bookmark intact after restart", () => visit(async v => {
  await v.focus(0);
  await v.step("rest");
  await v.leave();
  await v.reboot();
  assert.ok(v.l.habitat.marks[0].at>0);
  v.now+=43200;
  assert.deepEqual(v.mind(),{});
  await v.step("move",{to:"shelf"});
  await v.step("move",{to:"night"});
  assert.ok(!Object.values(v.mind()).some(x=>x.book===0));
  assert.ok(v.l.habitat.marks[0].at>0);
}));

test("desk reminder contains no card, account data or watching inference; hard expiry applies", () => visit(async v => {
  await v.step("bili",{},true);
  await v.step("move",{to:"bed"});
  assert.deepEqual(v.mind(),{});
  assert.ok(!JSON.stringify(v.l.lingering).includes("私有页面"));
  await v.reboot();
  await v.step("move",{to:"desk"});
  assert.deepEqual(Object.values(v.mind()),[{paused:"desk",place:"desk"}]);
  await v.step("rest");
  assert.deepEqual(v.mind(),{});
  assert.deepEqual(lingering.live(v.l.lingering,v.now+lingering.TRACE_SPAN),{});
},{bili:()=>node("私有页面","ema://test",[item("模拟卡片","作者","inspect","",{bvid:"BV0000000000"})])}));

test("unseen, malformed, stale, or unavailable targets cannot gain permission or consume a cue", () => visit(async v => {
  for (const wish of [[], "wish",{book:false,text:"看看书"},{book:1,text:"远处的书"},
    {text:"书架",place:"attic"},{text:"一".repeat(43)},{text:"https://test.invalid"},
    {text:"想试试",action:"move"},{text:"开门",ref:[]},{text:"落雪",ref:"w1"},{text:"有点事",seconds:100},{text:"书\n桌"}]) {
    await v.step("rest",{wish});
    assert.deepEqual(v.mind(),{});
    assert.deepEqual(v.l.lingering,{});
    assert.equal(v.l.habitat.at,"sofaWindow");
  }
  await v.step("move",{to:"shelf"});
  await v.step("rest",{wish:{text:"也许会喜欢北窗来信",book:6}});
  const [ref]=Object.keys(v.mind()), saved=structuredClone(v.l.lingering);
  await v.deny("take",{index:6,wish:{ref,drop:true}});
  await v.deny("move",{to:"desk",revision:0,wish:{ref,drop:true}});
  assert.deepEqual(v.l.lingering,saved);
  assert.equal(v.can("move",{to:"desk"}),true);
  await v.step("rest",{wish:{ref,text:"不可见的新目标",book:10}});
  assert.equal(v.l.lingering[ref].book,6);
  assert.deepEqual(v.mind(),{});
  await v.step("rest",{wish:{ref,drop:true}});
  const m=structuredClone(v.l.lingering);
  m[ref].version++;
  for (const invalid of [m,{[ref]:[]},[]]) assert.deepEqual(lingering.live(invalid,v.now),{});
}));

test("failed browser action and failed decision cannot consume a private observation", () => visit(async v => {
  await v.step("rest",{wish:{text:"晚一点想看看窗外的灯"}});
  const [ref]=Object.keys(v.mind()), saved=structuredClone(v.l.lingering);
  let receipt;
  for (const [response,errors] of [
    [async q=>{receipt=await q.room("bili",{},()=>{});return {usage,note:"试试看"};},0],
    [()=>({error:"timeout"}),1]]) {
    v.l.respond=response;
    await v.l.decide(v.now,()=>v.now);
    assert.deepEqual(receipt,{id:"bili",stage:"failed"});
    assert.equal(v.l.errors,errors);
    assert.ok(ref in v.mind());
    assert.deepEqual(v.l.lingering,saved);
  }
},{bili:()=>{throw Error("simulated offline");}}));

test("recall is bounded, not a queue: no extra call, action or wake, and no replay after absence", () => visit(async v => {
  const surroundings=v.inspect();
  for (const text of ["看看来信","听听雨声","坐在沙发","再翻翻书"]) await v.step("rest",{wish:{text}});
  assert.equal(Object.keys(v.l.lingering).length,3);
  assert.equal(Object.keys(v.mind()).length,1);
  assert.deepEqual(v.inspect(),surroundings);
  const next=v.l.next;
  v.l.respond=forbid;
  for (let i=0;i<100;i++) await v.l.tick(v.now+1,.01,()=>v.now+1);
  assert.equal(v.l.energy.meter(v.now).calls,0);
  assert.equal(v.l.next,next);
  assert.equal(v.l.activity,"resting");
  await v.step("rest");
  assert.deepEqual(v.mind(),{});
  await v.step("move",{to:"shelf"});
  await v.step("take",{index:0});
  await v.step("read",{to:"desk"});
  assert.deepEqual(v.mind(),{});
  await v.step("rest");
  assert.equal(Object.keys(v.mind()).length,3);
  await v.step("rest");
  assert.deepEqual(v.mind(),{});
  v.now+=lingering.WISH_SPAN;
  assert.deepEqual(v.mind(),{});
  await v.reboot(false);
  assert.deepEqual(v.l.lingering,{});
  assert.equal(v.l.next,v.now+2);
  assert.equal(v.l.habitat.hand,0);
}));

test("returning to a place does not extend an old thought's lifetime", () => visit(async v => {
  await v.step("rest",{wish:{text:"还想去书桌那里坐坐",place:"desk"}});
  await v.step("rest");
  assert.deepEqual(v.mind(),{});
  await v.step("move",{to:"desk"});
  assert.equal(Object.values(v.mind())[0].place,"desk");
  assert.deepEqual(v.l.question(v.now+lingering.WISH_SPAN).onMind,{});
}));

test("remote chapter recovery verifies the edition; failure retains the reference without pretending to read", async () => {
  const title = "模拟条目", paragraph = "虚构的书本。".repeat(210);
  const url=BASE+"/novel/view-chapter?id=5";
  let changed=false;
  const fetch=async address => {
    const pages = {
      [LIST]:'<a href="/novel/9">'+title+'</a></td><td><a href="/author">示例</a>',
      [BASE+"/novel/9"]:'<title>'+title+'</title><a href="/novel/view-chapter?id=5">测试章</a>',
      [url]:'<title>测试章</title><div id="txt" class="x"><div class="panel-body"><p>'+paragraph+(changed?"改":"")+'</p></div>'
    };
    assert.ok(Object.hasOwn(pages,address));
    return new Response(pages[address],{headers:{"content-type":"text/html"}});
  };
  await visit(async v => {
    assert.equal(v.l.r.fetch,fetch);
    await v.step("shelf");
    await v.step("open",{index:0});
    await v.step("open",{index:0});
    assert.equal(v.l.activity,"reading");
    assert.equal(v.l.r.book.title,title);
    await v.step("next");
    const {edition}=v.l.r.book, at=v.l.r.cursor.a;
    await v.reboot();
    assert.equal(v.l.r.cursor.a,at);
    changed=true;
    await v.reboot(false);
    assert.ok(!v.can("read") && !v.can("next"));
    assert.equal(v.view().habitat.currentSource,null);
    assert.equal(v.view().habitat.hasNext,false);
    assert.equal(v.view().habitat.lastPageRead,false);
    assert.equal(v.l.activity,"resting");
    assert.deepEqual(v.view().lines,[]);
    v.l.persist();
    const saved=v.l.lease.read();
    assert.equal(saved.edition,edition);
    assert.equal(saved.link.url,url);
    assert.ok(!JSON.stringify(saved).includes(paragraph));
    changed=false;
    await v.reboot(false);
    assert.equal(v.l.r.book.edition,edition);
    assert.equal(v.l.r.cursor.a,at);
  },{fetch});
});

test("alone, the resident can discover a local text, read and turn it without a Room or a message",async()=>{
  const text=readFileSync(new URL("../../../../LICENSE",import.meta.url),"utf8").replaceAll("\r\n","\n");
  const book=new Book("Apache License","Apache Software Foundation","2.0","本地文档","ema://docs/license",text);
  const observed=[],choices=[];
  let now=1797573934;
  const l=await fixture({now,clock:()=>now,book,fetch:forbid,bili:forbid,async observe(view){
    const {facts,room,event,addressed}=view;
    observed.push({event,addressed,facts});
    const {objects}=await room("inspect",{},()=>{});
    const item=objects.find(o=>o.label===book.title);
    const reader=await room("inspect",{object:item.id},()=>{});
    if (observed.length<=2) {
      const action=observed.length===1?"read":"next";
      if (reader.verbs.includes(action)) choices.push(await room(action,{object:reader.id},()=>{}));
    }
    return {usage}; // Nothing is spoken, including the last observation.
  }});
  try {
    await l.tick(now=l.next);
    assert.equal(l.activity,"reading");
    const due=l.next;
    for (let i=0;i<10;i++) await l.tick(++now);
    assert.equal(observed.length,1);
    assert.ok(l.r.cursor.row>0);
    assert.equal(l.next,due);
    await l.tick(now=due);
    assert.equal(l.r.cursor.number,2);
    await l.tick(now=l.next);
    assert.deepEqual(choices,[{id:"read",stage:"started"},{id:"next",stage:"started"}]);
    assert.deepEqual(observed.map(v=>[v.event,v.addressed,v.facts.position[0]]),
      [["clock",false,1],["clock",false,1],["clock",false,2]]);
    for (const {facts} of observed) {
      assert.equal(facts.visitor,undefined);
      assert.equal(facts.call,undefined);
      assert.equal(facts.nearbyChanges,undefined);
      assert.deepEqual(facts.book,[book.title,book.section]);
    }
    const compact=s=>s.replace(/\s/g,"");
    const read=observed.map(({facts})=>compact(facts.lines.join("")));
    assert.equal(read[0],read[1]);
    assert.ok(read[0] && read[2] && read[0]!==read[2]);
    assert.ok(compact(text).startsWith(read[0]+read[2]));
    assert.ok(!JSON.stringify(observed).includes("END OF TERMS AND CONDITIONS"));
    assert.deepEqual(page(l.home,now).rows.map(row=>row.execution?.action),[undefined,"next","read"]);
  } finally { await l.close(); }
});

test("headless read, memo, timer, restart, then browse and inspect; expired login keeps the last desk", () => visit(async v => {
  const choose=(action,note,args={})=>async q=>{
    const result=await q.room(action,args,()=>{});
    return result.stage==="rejected" ? {error:"action",usage} : {note,usage};
  };
  v.l.respond=choose("read","我在听雨。");
  await v.l.decide(v.now);
  assert.equal(v.l.memo.text,"我在听雨。");
  assert.ok(v.l.until && v.l.next>=v.now+60);
  await v.tick(12);
  assert.ok(v.l.r.cursor.row>0 && v.l.activity==="reading");
  const budget=v.l.energy.meter(v.now);
  assert.equal(budget.calls,1);
  assert.ok(budget.spent>0);
  await v.reboot();
  assert.deepEqual(v.l.energy.meter(v.now),budget);
  assert.equal(v.l.memo.text,"我在听雨。");
  const due=async brain=>{
    v.l.respond=brain;
    v.now=v.l.next;
    await v.l.tick(v.now,1);
  };
  await due(choose("next"));
  assert.equal(v.l.r.cursor.number,2);
  assert.equal(v.l.memo,null);
  await due(choose("bili"));
  await due(choose("open",undefined,{object:"link.0"}));
  await due(choose("rest"));
  assert.match(v.l.history.at(-2).what,/^查看视频资料/);
  assert.equal(v.l.next,v.now+180);
  const tab=structuredClone(v.l.r.tab);
  v.l.r.bili=()=>{throw Object.assign(Error("expired"),{code:"auth"});};
  v.l.respond=choose("bili");
  v.now+=3601;
  await v.l.tick(v.now,1);
  assert.deepEqual(v.l.r.tab,tab);
  assert.equal(v.l.bili,"expired");
  assert.ok(!v.inspect("computer").verbs.includes("bili"));
  await due(()=>({error:"timeout"}));
  assert.equal(v.l.energy.meter(v.now).held,HOLD/CNY);
  await due(choose("comment"));
  assert.equal(v.l.outcome,"deferred");
  assert.deepEqual(v.l.r.tab,tab);
},{bili:link=>link.op==="bili" ? node("测试","ema://browse",[item("测试视频","模拟作者","inspect")]) :
  node("测试视频","ema://fixture",[item("资料","未播放","text")])}));

test("the World binds spine zero, seat and revision; an Actor never supplies executable arguments", () => visit(async v => {
  const l=v.l;
  let last;
  const step=async (action,object)=>{
    l.respond=async q=>{
      assert.ok(!("offers" in q) && !("allowed" in l.turn.q));
      last=await q.room("inspect",{object:"book.0"},()=>{});
      const result=await q.room(action,{object},()=>{});
      return result.stage==="rejected" ? {error:"action",usage} : {usage};
    };
    v.now=l.next;
    await l.decide(v.now);
  };
  await step("move","shelf");
  assert.equal(l.habitat.at,"shelf");
  assert.equal(last.stage,"rejected");
  await step("take","book.0");
  assert.deepEqual(last.verbs,["take"]);
  assert.equal(l.habitat.hand,0);
  await step("read","bed");
  assert.equal(l.activity,"reading");
  assert.equal(l.habitat.at,"bed");
  const old=l.habitat.revision;
  await step("take","book.1");
  assert.equal(l.habitat.hand,0);
  assert.equal(l.habitat.revision,old);
  assert.equal(l.fault,"action");
  assert.equal(l.energy.meter(v.now).calls,4);
}));
