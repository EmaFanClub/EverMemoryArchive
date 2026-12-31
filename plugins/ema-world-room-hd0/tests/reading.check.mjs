// All transport is in memory; this suite runs without a resident or service.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { digest, read, save } from "@prism-shadow/EverMemoryArchive/actor";
import { BASE, CLASSIC, LIST, Room, Book, fixtureBook, loadLibrary, classic, item, node,
  recent, contents, chapter, habitat } from "../runtime/reading.mjs";
import { worldCheckpoint } from "../runtime/checkpoint.mjs";
import { fixtureHome } from "./fixture.mjs";
import { perception, lingering, retireShelf } from "../resident/reading-awareness.mjs";


const {Scene}=await import("../runtime/scene.mjs");
const now=1797573934;
test("legacy scalar offsets, private page text and exact resume", async () => {
  const dir = fixtureHome();
  const text = "开场📖。" + "风吹过原野。".repeat(9) + "\n" + "两只小鸟。".repeat(200);
  const book = fixtureBook(text);
  const scene=await Scene.open(dir,now,null,{book,fetch:null}), {r}=scene;
  assert.equal(book.edition,"ced587f6e7f9ebc25858f88638a7a0f5b124be9b089e726542b31bbcef9346a8");
  assert.deepEqual(r.pages.map(p => [p.a,p.b,p.lines.length]),[[0,277,14],[277,617,17],[617,957,17],[957,1059,6]]);
  assert.deepEqual([r.spread,r.cursor.number,r.cursor.row,r.cursor.inset,r.cursor.side],[0,1,0,2,1]);
  const {reader,display}=scene.frame(now);
  assert.equal(reader.spanText,[...text].slice(0,277).join(""));
  assert.ok(!("text" in reader.book));
  assert.doesNotMatch(JSON.stringify(display),/开场📖|风吹过原野|两只小鸟/);
  assert.ok(!r.turn(-1) && !r.turn(true) && !r.turn(2));
  r.follow(-1);
  assert.equal(r.clock,0);
  r.follow(900);
  assert.equal(r.clock,.2);
  for (let n=0;n<1000;n++) r.follow(.2);
  assert.ok(r.end && r.can_next && r.spread === 0);
  assert.ok(r.turn(1));
  assert.deepEqual([r.cursor.a,r.cursor.b,r.cursor.number,r.cursor.row,r.cursor.side],[277,297,2,0,0]);
  assert.equal(reader.spread,0);
  assert.equal(scene.frame(now).reader.spread,2);
  const checkpoint=structuredClone(scene.checkpoint());
  const reopen=(state,source=book)=>Scene.open(dir,now,structuredClone(state),{book:source,fetch:null});
  assert.deepEqual((await reopen(checkpoint)).r.cursor,r.cursor);
  assert.ok(r.turn(1) && !r.turn(1) && r.turn(-1));
  assert.ok(!existsSync(join(dir,"reader")));
  mkdirSync(join(dir,"reader"));
  const file=join(dir,"reader","marks.json");
  const old = {[book.edition]:{at:617,n:3,row:0,ts:1797696200000000000}};
  save(file,old);
  delete checkpoint.bookmarks;
  // A missing installed shelf must not replace the reader's edition with
  // the empty book used for new homes, even if the catalog key is gone.
  await assert.rejects(Scene.open(dir,now,structuredClone(checkpoint)),/room edition mismatch/);
  const restored = await reopen(checkpoint);
  assert.deepEqual([restored.r.spread,restored.r.cursor.number,restored.r.cursor.row],[2,3,0]);
  assert.equal((await reopen(checkpoint,fixtureBook(text+"改"))).r.cursor.a,0);
  assert.deepEqual(read(file),old);
  const migrated=restored.checkpoint();
  writeFileSync(file,"invalid");
  assert.equal((await reopen(migrated)).r.cursor.a,617);
});

test("the local reader verifies the source, actor and physical edition; no installed fallback", () => {
  const directory = fixtureHome(), shelf = directory;
  const options = {directory,shelf,installed:true,actor:"sample"};
  const source = "甲\n乙";
  writeFileSync(join(shelf,"40823.txt"),"甲\r\n乙");
  save(join(shelf,"edition.json"),{url:CLASSIC,digest:digest(source)});
  const b = classic(shelf);
  assert.equal(b.text,source);
  assert.throws(() => loadLibrary(options),/incompatible/);
  writeFileSync(join(directory,"installed-resident"),"sample");
  assert.throws(() => loadLibrary({directory,shelf}),/incompatible/);
  const entry = {id:0,version:4110935817,title:b.title,author:b.author,source:b.source,url:b.url,
    digest:digest(source),blurb:"庐隐 · 短篇小说 · 可阅文学",paper:Array.from({length:51},()=>["甲"])};
  save(join(directory,"installed-library.json"),{schema:1,actor:"sample",entries:[entry]});
  assert.throws(() => loadLibrary({...options,actor:"wrong"}),/incompatible/);
  assert.throws(() => loadLibrary(options),/unverified/);
  writeFileSync(join(shelf,"40823.txt"),"tamper");
  assert.throws(() => classic(shelf),/书本与版本不符/);
  assert.throws(() => loadLibrary(options),/书本与版本不符/);
});

test("synthetic paper keeps every row and folio; an odd final page is resumable", () => {
  const directory = fixtureHome();
  loadLibrary({directory});
  loadLibrary({directory});
  assert.equal(habitat.CATALOG.length,11);
  for (const {id,paper} of habitat.CATALOG) {
    const book = habitat.printed(id), pages = book.sheets;
    assert.deepEqual(pages.map(p => p.lines.map(l => l.s)),paper);
    assert.equal(pages.at(-1).b,[...book.text].length);
  }
  const second = habitat.printed(2);
  assert.equal(second.edition,"6b79b2e2153a00273702761e1b11767a08af1fb7b5543de6dc058d3a503a04e2");
  const paper = Array.from({length:51},(_,i) => ["书📖 "+(i+1),"第二行。"]);
  const volume = new habitat.Printed({...habitat.CATALOG[0],paper});
  const source = fixtureBook(paper.flat().join(""));
  assert.notEqual(volume.edition,source.edition);
  assert.equal(volume.text.replace(/\s/g,""),source.text.replace(/\s/g,""));
  const catalog=[{...habitat.CATALOG[0],paper}];
  const r = new Room({book:source});
  const l={r,catalog,habitat:{...habitat.initial(),hand:0,mounted:0}};
  habitat.mount(l,0);
  assert.equal(r.cursor.number,1);
  assert.ok(!r.turn(-1));
  let collected = r.spanText;
  while (r.can_next) {
    assert.ok(r.turn(1));
    collected += r.spanText;
  }
  assert.equal(collected,volume.text);
  assert.equal(r.cursor.number,51);
  assert.ok(!r.turn(1));
  habitat.mark(l);
  assert.deepEqual(r.bookmarks,{[source.edition]:{at:0}});
  const restarted = new Room({book:source});
  habitat.mount({...l,r:restarted},0);
  assert.deepEqual(restarted.cursor,r.cursor);
  assert.equal(restarted.end,false);
});

test("old shelf migration defers a held or pending volume; archived marks do not bind to new slots", () => {
  loadLibrary({directory:fixtureHome()});
  const stale = {version:2723055388,page:3,at:122,done:true}, key = 4110935817;
  const snapshot = {habitat:{...habitat.initial(),hand:0,mounted:0,marks:{0:stale}},memo:"previous",
    history:[{what:"old"}],next:1000,sight:{recognized:[0,8]},
    lingering:{w1:{kind:"wish",text:"想想旧日的雨",book:0,version:stale.version}},
    retrospect:{events:[{book:0,action:"read"}]}};
  for (const [hand,pending] of [[0,false],[null,true]]) {
    snapshot.habitat.hand=hand;
    snapshot.pending=pending;
    const before=structuredClone(snapshot);
    assert.throws(() => habitat.reconcile(snapshot,key),/deferred/);
    assert.deepEqual(snapshot,before);
  }
  snapshot.pending=false;
  delete snapshot.habitat.layout;
  delete snapshot.habitat.bins.sofa;
  const physical=worldCheckpoint(snapshot);
  for (const k of ["next","memo","sight","lingering","retrospect"]) assert(!Object.hasOwn(physical,k));
  assert.equal(habitat.reconcile(physical,key),true);
  assert.equal(snapshot.memo,"previous");
  retireShelf(snapshot);
  const h=snapshot.habitat;
  assert.equal(habitat.reconcile(snapshot,key),false);
  assert.deepEqual(h.retiredMarks,{0:stale});
  assert.deepEqual(h.marks,{});
  assert.ok(h.mounted === null && h.readerParked && !snapshot.memo);
  assert.equal(habitat.has_book({habitat:h,r:{book:fixtureBook()}}),false);
  assert.deepEqual(h.bins,{sofa:[],tray:[],night:[],table:[]});
  assert.deepEqual([h.catalog,h.revision,h.layout,snapshot.next],[key,1,1,1000]);
  assert.deepEqual(snapshot.sight,{});
  assert.deepEqual(snapshot.history,[{what:"old"}]);
  assert.deepEqual(snapshot.lingering.w1,{kind:"wish",text:"想想旧日的雨"});
  assert.deepEqual(snapshot.retrospect.events,[{retiredBook:0,action:"read"}]);
  assert.throws(() => habitat.reconcile(snapshot,key+1),/deferred/);
  const old = habitat.initial();
  delete old.layout;
  delete old.bins.sofa;
  habitat.upgrade(old);
  habitat.validate(old);
  for (const patch of [{layout:true},{at:"constructor"},{hand:0},{bins:{...old.bins,night:[8]}},
    {bins:{...old.bins,extra:[]}},{bins:{...old.bins,night:[1,2]}}])
    assert.throws(() => habitat.validate({...old,...patch}));
});

const html = (body,status=200,type="text/html; charset=UTF-8") => new Response(body,{status,headers:{"content-type":type}});
const work = BASE+"/novel/88", address = BASE+"/novel/view-chapter?id=7";
const indexPage = '<a href="/novel/88">绿色的原野…</a></td><td><a href="/a">作者</a>'.repeat(53);
const toc = '<title>绿色的原野与海 - 百合会</title><a href="/novel/view-chapter?id=7">第一章</a>';
const article = body => '<title>第一章 - 百合会</title><div id="txt" class="x"><div class="panel-body"><p>'+body+'</p></div></div>';
const prose = "长长的走廊。".repeat(100);
const link = item("第一章","作者","chapter",address,{work:"绿色的原野…"});
test("legacy chapter editions survive equivalent named, numeric and literal text", async () => {
  const load=body=>chapter(link,()=>html(article(body+prose)));
  const encoded=await load("caf&eacute; &Alpha; &#128; &nparsl; ");
  const plain=await load("café Α € ⫽⃥ ");
  assert.equal(encoded.edition,plain.edition);
});

test("the newest ten links follow reading order without discarding older positions", async () => {
  const dir=fixtureHome(), origin=fixtureBook(), opts={book:origin,fetch:null};
  const scene=await Scene.open(dir,now,null,opts);
  const chapters=Array.from({length:12},(_,i)=>{
    const url=BASE+"/novel/view-chapter?id="+(i+1);
    return [new Book("Sample","Author","Chapter","offline",url,prose),{...link,url}];
  });
  for (const pair of chapters) {
    scene.r.mount(...pair);
    assert.ok(scene.r.turn(1));
  }
  scene.r.mount(...chapters[1]);
  scene.r.mount(origin);
  const {r}=await Scene.open(dir,now,structuredClone(scene.checkpoint()),opts);
  r.home();
  assert.deepEqual(r.tab.links.filter(x=>x.op==="resume").map(x=>x.url),
    [1,11,10,9,8,7,6,5,4,3].map(i=>chapters[i][1].url));
  r.mount(...chapters[0]);
  assert.equal(r.cursor.number,2);
  assert.ok(!existsSync(join(dir,"reader")));
});

test("only visible links; stale loads discarded, chapter checkpoints hold reference and offset only", async () => {
  const dir=fixtureHome(), calls=[];
  function get(url,options) {
    assert.deepEqual([options.method,options.credentials,options.redirect],["GET","omit","manual"]);
    assert.ok(options.signal instanceof AbortSignal);
    calls.push(url);
    const pages = {[LIST]:indexPage,[work]:toc,[address]:article("&#x1F4D6;&amp;&ldquo;雨&rdquo;<br/>"+prose)};
    assert.ok(Object.hasOwn(pages,url));
    return html(pages[url]);
  }
  const book=fixtureBook(), scene=await Scene.open(dir,now,null,{book,fetch:get}), {r}=scene;
  const open = async i => {
    const rev=r.rev;
    r.commit(rev,await r.fetch_link(rev,i));
  };
  assert.deepEqual(calls,[]);
  await open(0);
  assert.equal(r.window().count,50);
  assert.equal(r.window().links.length,5);
  for (const i of [true,-1,5,1.5]) await assert.rejects(r.fetch_link(r.rev,i),/旧页面/);
  const rev = r.rev, old = r.fetch_link(rev,0);
  r.later();
  assert.throws(() => r.commit(rev,[node("old","",[]),null]),/页面变了/);
  const fetched = await old;
  assert.throws(() => r.commit(rev,fetched),/页面变了/);
  assert.equal(r.window().offset,5);
  await open(0);
  assert.deepEqual(r.window().links,[link]);
  await open(0);
  assert.ok(r.book instanceof Book);
  assert.equal(r.book.text,"📖&“雨”\n"+prose);
  assert.equal(r.cursor.number,1);
  assert.ok(r.turn(1));
  const {edition}=r.book, mark = r.cursor.a;
  r.home();
  await open(1);
  await open(2);
  assert.equal(r.cursor.a,mark);
  assert.deepEqual(calls,[LIST,work,work,address]);
  await open(1);
  const state=scene.checkpoint();
  assert.ok(!JSON.stringify(state).includes("长长的走廊"));
  assert.deepEqual(state.bookmarks[edition],{at:mark,n:2,link});
  const {r:other}=await Scene.open(dir,now,structuredClone(state),{book,fetch:get});
  other.commit(other.rev,await other.fetch_link(other.rev,2));
  assert.equal(other.cursor.a,mark);
  assert.equal(calls.length,5);
  assert.equal(other.book.edition,edition);
});

test("bad URLs never reach transport; no redirect, paywall, login, active HTML, huge body or access retry", async () => {
  const forbid = () => assert.fail("transport not permitted");
  for (const url of [null,LIST,CLASSIC,work,address+"&x=1",address+"#x",address+"/",address+"000000000000",address+"\n"])
    await assert.rejects(chapter({...link,url},forbid),/不在/);
  await assert.rejects(contents({...link,url:address},forbid),/不在/);
  await assert.rejects(contents({...link,url:work},() => html(toc)),/书名/);
  for (const body of ["需先登录","需先<b>登录</b>","付费阅读","解锁章节","<script>","<iFrame>","<style>","<img>","<svg>","<form>"])
    await assert.rejects(chapter(link,()=>html(article(body+prose))),/原站/);
  for (const body of ["短文","文".repeat(60001)])
    await assert.rejects(chapter(link,()=>html(article(body))),/无法确认/);
  for (const response of [html(toc,302),html(toc,403),html(toc,200,"application/json"),
    html("x".repeat(1_000_001)),html(Uint8Array.from([255]))]) {
    let calls = 0;
    await assert.rejects(recent(() => { calls++; return response; }));
    assert.equal(calls,1);
  }
  let denied = 0;
  await assert.rejects(recent(() => {
    denied++;
    return html(new ReadableStream({cancel(){ throw new DOMException("cleanup","TimeoutError"); }}),403);
  }),/页面不可用/);
  assert.equal(denied,1);
  let requests = 0;
  const rows = await recent(() => {
    if (++requests === 1) throw Error("network",{cause:{code:"ECONNRESET"}});
    return html(indexPage);
  });
  assert.equal(requests,2);
  assert.equal(rows.length,50);
});

test("local evidence validates IDs and distinguishes reorder, shift and first recognition", () => {
  loadLibrary({directory:fixtureHome()});
  const known=perception.clean({shelf:{shelf:[0,1],tray:[1]},sofa:{sofa:[true]},table:{table:[9,8]},
    night:{night:[7],owner:"unknown"},recognized:[3,4,4,0,true,"1",-1,11]});
  assert.deepEqual(known,{table:{table:[9,8]},recognized:[0,3,4]});
  assert.deepEqual(perception.compare(known,["table",{table:[8,9,2]}]),
    [{kind:"added",id:2,zone:"table"},{kind:"reordered",zone:"table"}]);
  assert.deepEqual(perception.compare(known,["night",{night:[3]}]),[{kind:"familiar",id:3,zone:"night"}]);
  assert.deepEqual(perception.compare(known,["night",{night:[1]}]),[]);
  perception.remember(known,["shelf",{shelf:[6],tray:[]}]);
  assert.deepEqual(perception.compare(known,["shelf",{shelf:[],tray:[6]}]),[{kind:"shifted",id:6,zone:"tray"}]);
  assert.deepEqual(known.recognized,[0,3,4,6]);
  assert.equal(perception.snapshot({...habitat.initial(),at:"desk"}),null);
});

test("the shared rules receive only visible facts; copied passages and unoffered edits do not survive", () => {
  loadLibrary({directory:fixtureHome()});
  const l = {r:new Room({book:fixtureBook()}),habitat:habitat.initial(),activity:"reading",lingering:{},view:{question:{book:["fixture"]}}};
  const observed = lingering.before(l,{text:l.r.spanText.slice(0,15)},100);
  assert.equal(observed.concern,null);
  assert.ok(!JSON.stringify(observed).includes("line one"));
  assert.equal(lingering.paper(false),false);
  assert.equal(lingering.safe("https://example.invalid"),null);
  l.lingering.w1 = {kind:"wish",text:"留意细雨",born:90};
  l.activity="resting";
  const attempt=lingering.before(l,{ref:"w1",drop:true},100,{w1:{}});
  assert.equal(attempt.concern,null);
  assert.equal(attempt.memory.w1.text,"留意细雨");
  assert.equal(l.lingering.w1.seen,undefined);
});
