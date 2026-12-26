// All transport is in memory; this suite runs without a resident or service.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, read, save } from "../io.mjs";
import { BASE, CLASSIC, LIST, Room, Book, fixtureBook, loadLibrary, classic, item, node,
  recent, contents, chapter, habitat } from "../hd0/reading.mjs";
import { worldCheckpoint } from "../hd0/checkpoint.mjs";
import { perception, lingering, retireShelf } from "../actor/reading-awareness.mjs";

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(),"ema-synthetic-reader-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test("legacy scalar offsets, first spread, sentence fragment, sight and exact resume", t => {
  const dir = temp(t);
  const text = "开场📖。" + "风吹过原野。".repeat(9) + "\n" + "两只小鸟。".repeat(200);
  const book = fixtureBook(text);
  const r = new Room(dir,{book});
  assert.equal(book.edition,"ced587f6e7f9ebc25858f88638a7a0f5b124be9b089e726542b31bbcef9346a8");
  assert.deepEqual(r.pages.map(p => [p.a,p.b,p.lines.length]),[[0,277,14],[277,617,17],[617,957,17],[957,1059,6]]);
  assert.deepEqual([r.spread,r.cursor.number,r.cursor.row,r.cursor.inset,r.cursor.side],[0,1,0,2,1]);
  assert.equal(r.fragment(),"开场📖。");
  assert.equal(r.agent().纸面内容,[...text].slice(0,277).join(""));
  assert.ok(!("text" in r.observe().book));
  assert.ok(!r.turn(-1) && !r.turn(true) && !r.turn(2));
  r.follow(-1);
  assert.equal(r.clock,0);
  r.follow(900);
  assert.equal(r.clock,.2);
  for (let n=0;n<1000;n++) r.follow(.2);
  assert.ok(r.end && r.can_next && r.spread === 0);
  assert.ok(r.turn(1));
  assert.deepEqual([r.cursor.a,r.cursor.b,r.cursor.number,r.cursor.row,r.cursor.side],[277,297,2,0,0]);
  assert.deepEqual(r.eyes(),[-0.11362927044444444,0.06879408333333334]);
  assert.equal(r.fragment(),"鸟。");
  assert.deepEqual(new Room(dir,{book}).cursor,r.cursor);
  assert.ok(r.turn(1) && !r.turn(1) && r.turn(-1));
  const old = {[book.edition]:{at:617,n:3,row:0,ts:1797696200000000000}};
  save(r.file,old);
  const restored = new Room(dir,{book});
  assert.deepEqual([restored.spread,restored.cursor.number,restored.cursor.row],[2,3,0]);
  assert.equal(new Room(dir,{book:fixtureBook(text+"改")}).cursor.a,0);
  assert.equal(read(r.file)[book.edition].at,617);
});

test("the local reader verifies the source, actor and physical edition; no installed fallback", t => {
  const directory = temp(t), shelf = directory;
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

test("synthetic paper keeps every row and folio; an odd final page is resumable", t => {
  const directory = temp(t);
  loadLibrary({directory});
  loadLibrary({directory});
  assert.equal(habitat.CATALOG.length,11);
  for (const {id,paper} of habitat.CATALOG) {
    const book = habitat.printed(id), pages = book.sheets;
    assert.deepEqual(pages.map(p => p.lines.map(l => l.s)),paper);
    assert.equal(pages.at(-1).b,[...book.text].length);
    assert.ok(!("paper" in book.details));
  }
  const second = habitat.printed(2);
  assert.equal(second.edition,"6b79b2e2153a00273702761e1b11767a08af1fb7b5543de6dc058d3a503a04e2");
  const paper = Array.from({length:51},(_,i) => ["书📖 "+(i+1),"第二行。"]);
  const volume = new habitat.Printed({...habitat.CATALOG[0],paper});
  const source = fixtureBook(paper.flat().join(""));
  assert.notEqual(volume.edition,source.edition);
  assert.equal(volume.text.replace(/\s/g,""),source.text.replace(/\s/g,""));
  const r = new Room(directory,{book:source});
  r.mount(volume);
  assert.equal(r.cursor.number,1);
  assert.ok(!r.turn(-1));
  let collected = r.span();
  while (r.can_next) {
    assert.ok(r.turn(1));
    collected += r.span();
  }
  assert.equal(collected,volume.text);
  assert.equal(r.cursor.number,51);
  assert.ok(!r.turn(1));
  const restarted = new Room(directory,{book:source});
  restarted.mount(volume);
  assert.deepEqual(restarted.cursor,r.cursor);
  assert.deepEqual(restarted.tick(),{n:51,line:0,end:false,shot:0,rev:3});
});

test("old shelf migration defers a held or pending volume; archived marks do not bind to new slots", t => {
  loadLibrary({directory:temp(t)});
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

test("only visible links; stale loads discarded, chapters in memory, disk holds reference and offset only", async t => {
  const dir=temp(t), calls=[];
  function get(url,options) {
    assert.deepEqual([options.method,options.credentials,options.redirect],["GET","omit","manual"]);
    assert.ok(options.signal instanceof AbortSignal);
    calls.push(url);
    const pages = {[LIST]:indexPage,[work]:toc,[address]:article("&#x1F4D6;&amp;&ldquo;雨&rdquo;<br/>"+prose)};
    assert.ok(Object.hasOwn(pages,url));
    return html(pages[url]);
  }
  const book=fixtureBook(), r = new Room(dir,{book,fetch:get});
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
  r.navigate("later");
  assert.throws(() => r.commit(rev,[node("old","",[]),null]),/页面变了/);
  const fetched = await old;
  assert.throws(() => r.commit(rev,fetched),/页面变了/);
  assert.equal(r.window().offset,5);
  r.navigate("earlier");
  await open(0);
  assert.deepEqual(r.window().links,[link]);
  await open(0);
  assert.ok(r.book instanceof Book);
  assert.equal(r.book.text,"📖&“雨”\n"+prose);
  assert.equal(r.shot,1);
  assert.ok(r.turn(1));
  const {edition}=r.book, mark = r.cursor.a;
  r.navigate("home");
  await open(1);
  await open(2);
  assert.equal(r.cursor.a,mark);
  assert.deepEqual(calls,[LIST,work,work,address]);
  assert.ok(!readFileSync(r.file,"utf8").includes("长长的走廊"));
  assert.deepEqual(read(r.file)[edition].link,link);
  const other = new Room(dir,{book,fetch:get});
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

test("local evidence validates IDs and distinguishes reorder, shift and first recognition", t => {
  loadLibrary({directory:temp(t)});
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

test("the shared rules receive only visible facts; copied passages and unoffered edits do not survive", t => {
  loadLibrary({directory:temp(t)});
  const l = {r:new Room(null,{book:fixtureBook()}),habitat:habitat.initial(),activity:"reading",lingering:{},view:{question:{book:["fixture"]}}};
  const observed = lingering.before(l,{wish:{text:l.r.span().slice(0,15)}},100);
  assert.equal(observed[3],null);
  assert.ok(!JSON.stringify(observed).includes("line one"));
  assert.equal(lingering.paper(false),false);
  assert.equal(lingering.safe("https://example.invalid"),null);
  l.lingering.w1 = {kind:"wish",text:"留意细雨",born:90};
  l.activity="resting";
  const plan={wish:{ref:"w1",drop:true}};
  assert.equal(lingering.before(l,plan,100,[])[3],null);
  assert.deepEqual(lingering.before(l,plan,100,{w1:{}})[3],["w1",null]);
  assert.deepEqual(lingering.before(l,plan,100,new Set(["w1"]))[3],["w1",null]);
  assert.equal(l.lingering.w1.seen,undefined);
});
