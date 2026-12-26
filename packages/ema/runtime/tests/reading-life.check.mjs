// Exercise the actual service, including disk recovery, with synthetic content,
// an explicit clock and no network, credentials, model or message transport.
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture.mjs";
import { adapter } from "./presence-adapter.mjs";
import { HOLD, CNY } from "../actor/energy.mjs";
import { read } from "../io.mjs";
import { lingering } from "../actor/reading-awareness.mjs";
import { habitat, node, item, BASE, LIST } from "../hd0/reading.mjs";

const forbid = () => assert.fail("unexpected external call");
const usage = {cache_write:500,cache_read:20,output:18};
const position = l => [l.r.book.edition,l.r.cursor.a,l.r.clock,l.r.end];
const state = l => [position(l),l.habitat,l.activity,l.next,l.sight,l.history,l.lingering,l.memo];
async function visit(run,options={}) {
  const v = {
    now:1797573934,
    view() { return this.l.question(this.now); },
    changes() { return this.view().habitat.changes; },
    mind() { return this.view().onMind; },
    finish() {
      const {r} = this.l;
      while (r.can_next) assert.ok(r.turn(1));
      r.line=r.lines.length-1;
      r.end=true;
      r.mark();
      this.l.persist();
      this.l.emit(this.now);
    },
    async step(action,extra={},decide=false) {
      const l=this.l, before=this.view();
      const plan={action,seconds:180,revision:before.habitat.revision,...extra};
      assert.ok(before.allowed.includes(action),action+" not offered");
      this.now++;
      if (decide) {
        l.brain=q => {
          assert.deepEqual(q.habitat,before.habitat);
          return {plan,usage};
        };
        await l.decide(this.now,clock);
        assert.deepEqual(l.health(),{mode:"ready",fault:null});
      } else {
        await l.run_plan(plan,this.now);
        l.persist();
        l.emit(this.now);
      }
      habitat.validate(l.habitat);
      const out = read(l.out);
      assert.equal(out.habitat.revision,before.habitat.revision+1);
      assert.equal(out.next_at,this.now+180);
      assert.equal(l.outcome,action);
      return this.view().habitat;
    },
    async deny(action,extra={}) {
      const saved=structuredClone([state(this.l),this.view()]);
      await assert.rejects(this.l.run_plan({action,seconds:180,...extra},this.now));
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
      await this.l.close();
      this.l=await open(home);
      if (check) assert.deepEqual(state(this.l),before);
    },
    async move(dest,source="night",book=2) {
      const {revision,layout}=this.l.habitat;
      const packet={revision,layout,source,dest,book};
      await this.l.move_book(packet,this.now);
      return packet;
    },
    async reject(packet) {
      const previous=structuredClone(state(this.l));
      await assert.rejects(() => this.l.move_book(packet,this.now));
      assert.deepEqual(state(this.l),previous);
    }
  };
  const clock=()=>v.now;
  const open=home=>fixture({home,now:v.now,clock,bili:forbid,fetch:forbid,brain:forbid,...options});
  v.l=await open();
  try { return await run(v); }
  finally { await v.l.close(); }
}

test("a completed book authorizes no next page or new title; one simulated rest keeps its own timer", () => visit(async v => {
  v.finish();
  const q=v.view();
  assert.ok(q.habitat.lastPageRead && !q.allowed.includes("next") && !q.habitat.near.length);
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
  assert.ok(v.l.activity!=="reading" && !v.view().lines.length && !v.view().allowed.includes("next"));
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
  assert.ok(v.view().habitat.lastPageRead && !v.view().allowed.includes("next"));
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
  for (const plan of [{action:"rest"},{action:"next",untilEnd:false},{action:"next",untilEnd:true,seconds:0},
    {action:"read",untilEnd:1},{action:"read",untilEnd:true,seconds:null}])
    await assert.rejects(v.l.run_plan(plan,v.now));
  assert.equal(v.l.r.cursor.number,1);
  await v.l.run_plan({action:"next",untilEnd:true},v.now);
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
    await v.reject(packet);
    await v.reject({...packet,layout:1,source:dest,book:true});
    await v.reject({...packet,layout:1,source:dest,path:"extra"});
    await v.reboot();
    assert.deepEqual(v.view(),q);
    await v.step("move",{to:"night"});
    assert.deepEqual(v.changes(),[{kind:"missing",id:2,zone:"night",title:habitat.CATALOG[2].title}]);
    assert.ok(!v.view().habitat.near.length && !v.view().allowed.includes("take"));
    samples.push(structuredClone(v.view()));
    v.l.emit(v.now);
    await v.reboot();
    assert.deepEqual(v.view(),samples.at(-1));
    const snap=read(v.l.out);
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
      await v.reject({layout:1,revision:v.l.habitat.revision,source:"hand",book:2,dest:"night"});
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
  v.l.brain=()=>({error:"timeout"});
  await v.l.decide(v.now,()=>v.now);
  assert.equal(v.changes()[0].kind,"missing");
  await v.step("rest");
  assert.deepEqual(v.changes(),[]);
  await v.move("night","sofa");
  assert.equal(v.changes()[0].kind,"familiar");
  for (const [book,dest] of [[8,"night"],[10,"sofa"]])
    await v.reject({layout:4,revision:v.l.habitat.revision,source:"table",book,dest});
}));

test("a cue can be ignored, revisited after restart, changed, and released without being published", () => visit(async v => {
  await v.step("move",{to:"shelf"});
  await v.step("rest",{wish:{text:"有点惦记那班船",book:1}});
  const original=v.mind(), [key]=Object.keys(original);
  assert.equal(original[key].book,1);
  assert.ok(!JSON.stringify(read(v.l.out)).includes("有点惦记"));
  assert.ok(JSON.stringify(read(v.l.store)).includes("有点惦记"));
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
  await v.step("rest",{wish:{ref:key,text:"反而更好奇那片海",book:2}});
  const ref=Object.keys(v.mind())[0];
  assert.equal(v.mind()[ref].book,2);
  assert.ok(!JSON.stringify(read(v.l.store)).includes("惦记那班船"));
  await v.step("rest",{wish:{ref,drop:true}});
  await v.reboot();
  await v.step("move",{to:"table"});
  await v.step("move",{to:"shelf"});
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

test("dropping or redirecting an interruption does not delete the bookmark or recreate the cue", async () => {
  for (const mode of ["current","explicit","changed","later"]) await visit(async v => {
    const wish={book:0,text:"还想读一会儿"};
    await v.focus(0,["explicit","changed"].includes(mode)?{wish}:{});
    const [ref]=Object.keys(v.mind());
    if (mode==="later") {
      await v.step("rest");
      await v.step("rest",{wish:{ref:Object.keys(v.mind())[0],drop:true}});
    } else if (mode==="changed") await v.step("rest",{wish:{ref,place:"desk",text:"想去整理一下桌面"}});
    else await v.step("rest",{wish:{drop:true,...(ref?{ref}:{})}});
    assert.ok(!Object.values(v.l.lingering).some(x=>x.book===0));
    await v.leave();
    await v.reboot();
    assert.ok(v.l.habitat.marks[0].at>0);
    await v.step("move",{to:"shelf"});
    await v.step("move",{to:"night"});
    assert.ok(!Object.values(v.mind()).some(x=>x.book===0));
  });
});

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
  assert.deepEqual(v.view().allowed,v.l.actions(v.now));
  await v.step("rest",{wish:{ref,text:"不可见的新目标",book:10}});
  assert.equal(v.l.lingering[ref].book,6);
  assert.deepEqual(v.mind(),{});
  await v.step("rest",{wish:{ref,drop:true}});
  const m=structuredClone(v.l.lingering);
  m[ref].version++;
  for (const invalid of [m,{[ref]:[]},[]]) assert.deepEqual(lingering.live(invalid,v.now),{});
}));

test("failed browser action and failed decision cannot commit speculative wish edits", () => visit(async v => {
  await v.step("rest",{wish:{text:"晚一点想看看窗外的灯"}});
  const [ref]=Object.keys(v.mind()), saved=structuredClone(v.l.lingering);
  for (const response of [{plan:{action:"bili",seconds:90,wish:{ref,drop:true}},usage},{error:"timeout"}]) {
    v.l.brain=()=>response;
    await v.l.decide(v.now,()=>v.now);
    assert.ok(v.l.errors>0 && ref in v.mind());
    assert.deepEqual(v.l.lingering,saved);
  }
},{bili:()=>{throw Error("simulated offline");}}));

test("recall is bounded, not a queue: no extra call, action or wake, and no replay after absence", () => visit(async v => {
  const allowed=v.view().allowed;
  for (const text of ["看看来信","听听雨声","坐在沙发","再翻翻书"]) await v.step("rest",{wish:{text}},true);
  assert.equal(Object.keys(v.l.lingering).length,3);
  assert.equal(Object.keys(v.mind()).length,1);
  assert.deepEqual(v.view().allowed,allowed);
  const next=v.l.next;
  v.l.brain=forbid;
  for (let i=0;i<100;i++) await v.l.tick(v.now+1,.01,()=>v.now+1);
  assert.equal(v.l.energy.meter(v.now).calls,4);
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
    assert.ok(!v.view().allowed.includes("read") && !v.view().allowed.includes("next"));
    assert.equal(v.view().habitat.currentSource,null);
    assert.equal(v.view().habitat.hasNext,false);
    assert.equal(v.view().habitat.lastPageRead,false);
    assert.equal(v.l.activity,"resting");
    assert.deepEqual(v.view().lines,[]);
    v.l.persist();
    assert.equal(read(v.l.store).edition,edition);
    assert.equal(read(v.l.store).link.url,url);
    assert.ok(!JSON.stringify(read(v.l.store)).includes(paragraph));
    changed=false;
    await v.reboot(false);
    assert.equal(v.l.r.book.edition,edition);
    assert.equal(v.l.r.cursor.a,at);
  },{fetch});
});

test("headless read, memo, timer, restart, then browse and inspect; expired login keeps the last desk", () => visit(async v => {
  const choose=(action,seconds,extra={})=>()=>({plan:{action,seconds,...extra},usage});
  v.l.brain=choose("read",400,{untilEnd:true,line:0,note:"我在听雨。"});
  await v.l.decide(v.now);
  assert.equal(v.l.memo.text,"我在听雨。");
  assert.equal(v.l.next,v.now+400);
  await v.tick(12);
  assert.ok(v.l.r.cursor.row>0 && v.l.activity==="reading");
  const budget=v.l.energy.meter(v.now);
  assert.equal(budget.calls,1);
  assert.ok(budget.spent>0);
  await v.reboot();
  assert.deepEqual(v.l.energy.meter(v.now),budget);
  assert.equal(v.l.memo.text,"我在听雨。");
  const due=async brain=>{
    v.l.brain=brain;
    v.now=v.l.next;
    await v.l.tick(v.now,1);
  };
  await due(choose("next",147));
  assert.equal(v.l.r.cursor.number,2);
  assert.equal(v.l.memo,null);
  await due(choose("bili",147));
  await due(choose("open",147,{index:0}));
  await due(choose("rest",905));
  assert.match(v.l.history.at(-2).what,/^查看视频资料/);
  assert.equal(v.l.next,v.now+905);
  const tab=structuredClone(v.l.r.tab);
  v.l.r.bili=()=>{throw Object.assign(Error("expired"),{code:"auth"});};
  v.l.brain=choose("bili",147);
  v.now+=3601;
  await v.l.tick(v.now,1);
  assert.deepEqual(v.l.r.tab,tab);
  assert.equal(v.l.bili,"expired");
  assert.ok(!v.l.actions(v.now).includes("bili"));
  await due(()=>({error:"timeout"}));
  assert.equal(v.l.energy.meter(v.now).held,HOLD/CNY);
  await due(choose("comment",147));
  assert.equal(v.l.outcome,"deferred");
  assert.deepEqual(v.l.r.tab,tab);
},{bili:link=>link.op==="bili" ? node("测试","ema://browse",[item("测试视频","模拟作者","inspect")]) :
  node("测试视频","ema://fixture",[item("资料","未播放","text")])}));

test("the adapter names only visible books; spine zero, target, seat and revision survive a real decision", () => visit(async v => {
  let plan, answer;
  const decide=adapter((q,wire,args)=>{
    const text=args.messages[0].content_items[0].text;
    assert.ok(wire.allowed.includes(plan.action));
    assert.ok(!("associationBook" in wire || "courseFrame" in wire || "events" in wire));
    assert.ok(text.includes("HD0 此刻可选："));
    if (plan.action==="take") {
      assert.ok(wire.habitat.near.some(b=>b.id===0 && b.canTake));
      assert.ok(text.includes('<X id="book.0">实体书</X>（index=0）'));
    }
    if (wire.habitat.hand===0) assert.ok(text.includes('手中：<X id="book.0">实体书</X>'));
    if (wire.habitat.at==="sofaInner" && wire.current==="reading")
      assert.ok(text.includes('你在<X id="sofa">沙发</X>内侧，正在看书。'));
    return plan;
  });
  v.l.brain=async q=>answer=await decide(q);
  const act=async choice=>{
    plan={seconds:180,...choice};
    const revision=v.l.habitat.revision;
    await v.l.decide(v.now);
    assert.equal(v.l.health().mode,"ready");
    assert.equal(v.l.outcome,choice.action);
    assert.equal(answer.plan.revision,revision);
    assert.deepEqual(answer.included,["dialogue"]);
    v.now=v.l.next;
  };
  await act({action:"move",to:"shelf"});
  await act({action:"take",index:0,target:"book.0"});
  await act({action:"read",to:"desk"});
  await act({action:"move",to:"sofaInner"});
  assert.equal(v.l.activity,"reading");
  await act({action:"rest",wish:{book:0,text:"有点惦记那场雨"}});
  const ref=Object.keys(v.mind())[0];
  assert.equal(v.mind()[ref].book,0);
  await act({action:"rest",wish:{ref,text:"想换去床边坐坐",place:"bed"}});
  const next=Object.keys(v.mind())[0];
  assert.equal(v.mind()[next].place,"bed");
  await act({action:"rest",wish:{ref:next,drop:true}});
  assert.deepEqual(v.l.lingering,{});
  assert.equal(v.l.habitat.hand,0);
  assert.equal(v.l.habitat.at,"sofaInner");
  assert.equal(v.l.energy.meter(v.now).calls,7);
}));

test("a memo and review reference one experience; pressure fits one supplement without replaying it", () => visit(async v => {
  const state={...v.view(),lines:["a"],items:[],notice:""};
  const context='<ActorContext>{"experience":[{"kind":"reflection","at":3000,"text":"offline-feeling"}]}</ActorContext>clock';
  const actor={context,reflectionRef:(at,text)=>at===3000 && text==="offline-feeling" ? "experience[0]" : undefined};
  const dry=adapter(forbid,{actor,checking:true});
  const first=await dry(state);
  for (const slack of [700,120]) {
    const packet={...state,notice:"p".repeat(16384-first.requestBytes-slack)};
    const before=await dry(packet);
    let projections=0;
    const projected=adapter(forbid,{checking:true,actor:{...actor,supplement(room) {
      projections++;
      if (room>=641) return {context:"e".repeat(640)+"\n"+context,included:["dialogue","continuous"]};
    }}});
    const after=await projected(packet);
    assert.equal(projections,1);
    assert.deepEqual(before.included,["dialogue"]);
    assert.deepEqual(after.included,["dialogue","continuous"]);
    assert.equal(after.requestBytes,before.requestBytes+641);
    assert.ok(after.requestBytes<=16384);
  }
  const choose=adapter((_,wire,args)=>{
    assert.equal(wire.previous.textRef,"experience[0]");
    assert.equal(wire.review.previous.feelingRef,"experience[0]");
    assert.equal(wire.review.previous.id,9);
    assert.equal(args.messages[0].content_items[0].text.split("offline-feeling").length,2);
    return {action:"rest",seconds:180,review:{refs:[3],feeling:"offline-private"}};
  },{actor});
  const result=await choose({...state,previous:{at:3,text:"offline-feeling"},
    review:{events:[{id:3,action:"read",status:"applied",ago:92}],
      previous:{id:9,at:3,ago:50,feeling:"offline-feeling"}}});
  assert.equal(result.reviewShown,true);
  assert.deepEqual(result.plan.review.refs,[3]);
  assert.ok(!("feeling" in result.plan.review));
}));
