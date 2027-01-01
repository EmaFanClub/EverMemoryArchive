import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { T, usage, withRoom } from "./presence-fixture.mjs";
import { watch } from "./fixture.mjs";
import { midnight } from "../resident/energy.ts";
import { item, node } from "../runtime/reading.mjs";
import { pairedActor } from "../../ema-world-room/runtime/tests/paired-fixture.mjs";
const continuity = await import("../resident/continuity.mjs");

const reader = run => withRoom(run,{reading:true});
const visitor = (v,action) => v.room(action,{object:"visitor"},()=>{});
const reading = l => [l.activity,l.habitat.at,l.habitat.hand,l.r.cursor.number,l.until,l.next];

test("Watching is not visiting. Returning announces the activity but not a draft or page number", () =>
  withRoom(async r => {
    const {l}=r;
    const page=r.connect();
    await r.tick(0);
    assert.deepEqual(r.rows(),[]);
    page.update();
    await r.turn(1);
    Object.assign(r.view,{activity:"read",draft:"do not send",page:8});
    page.update();
    await r.tick(2);
    assert.equal(r.calls.length,1);
    page.leave();
    page.update();
    // A refused admission spends the invitation, not the facts of this visit.
    assert.ok((await r.use(3,"brew")).ok);
    const cap=l.energy.cap;
    l.energy.cap=0;
    await r.tick(4);
    assert.equal(r.rows()[0].status,"budget");
    l.energy.cap=cap;
    page.update();
    assert.equal(l.observer.next(r.at(5)).at,l.next);
    l.next=r.at(6);
    await r.turn(6);
    assert.deepEqual(r.calls.map(x=>x.event),["arrival","arrival"]);
    assert.equal(r.calls[1].nearbyChanges[0].object,"tea");
    assert.equal(r.calls[1].visitor.activity,"read");
    assert.doesNotMatch(JSON.stringify([r.calls[1].visitor,r.rows(),l.lease.read()]),/do not send/);
    assert.equal(r.calls[1].visitor.page,undefined);
  }));

test("Answering a call keeps the book open and the page private", () =>
  reader(async r => {
    const {l}=r, before=reading(l), excerpt=l.question(T).lines[0], frame=watch(l);
    const page=r.connect();
    page.update();
    page.call("在读什么？");
    const speech="这一章挺有意思。";
    l.respond=view=>{
      assert.throws(()=>view.speech.post([speech],()=>{ throw Error("expired"); }),/expired/);
      assert.deepEqual(view.speech.post([speech,speech],()=>{}),{stage:"rejected",reason:"message"});
      assert.deepEqual(view.speech.post([speech],()=>{}),{stage:"queued"});
      assert.deepEqual(view.speech.post(["再说一句。"],()=>{}),{stage:"rejected",reason:"message"});
      assert.deepEqual(page.offers,[]);
      return {usage,note:"不公开的想法"};
    };
    await r.tick(0);
    assert.deepEqual(page.offers.map(x=>x.text),[speech]);
    assert.deepEqual(reading(l),before);
    await r.tick(2);
    assert.ok(l.r.clock>0);
    const published=JSON.stringify([r.rows(),frame()]);
    for (const value of [speech,"在读什么？","不公开的想法",excerpt])
      assert.ok(!published.includes(value),value);
  }));

for (const occupied of ["phone","cook","sleep"])
  test("A visitor can get a nod without taking over the resident's hands: "+occupied, () =>
    withRoom(async r=>{
      const {l}=r;
      if (occupied==="phone") {
        for (const [phase,n] of [["opening",0],["active",2]]) {
          const selection={via:"phone",phase,token:"a".repeat(64),route:"b".repeat(64),since:1};
          assert.ok((await l.interact({op:"medium",selection},r.at(n))).ok);
        }
      } else {
        r.action=occupied;
        l.next=r.at(0);
        await r.turn(0);
        assert.equal(l.dwelling.current.id,occupied);
      }
      r.view.actions=["nod"];
      r.connect().update();
      r.page.call("看这边。");
      l.respond=async view=>{
        await visitor(view,"nod");
        return {usage};
      };
      await r.tick(3);
      assert.deepEqual(r.page.offers.map(x=>x.action),occupied==="sleep"?[]:["nod"]);
      if (occupied==="phone") assert.equal(l.view.display.home.device.phase,"active");
      else assert.equal(l.dwelling.current.id,occupied);
    }));

test("An explicit call from a spectator grants one reply, not an open microphone or a view of the caller", () =>
  withRoom(async r => {
    const {l}=r, views=[];
    const page=r.connect();
    await r.tick(0);
    assert.equal(l.energy.meter(T).calls,0);
    l.respond=view=>{
      views.push([view.event,view.addressed,view.facts.visitor,view.facts.call]);
      return {usage,speech:"我听到了。"};
    };
    page.call("在吗？");
    await r.tick(1);
    assert.deepEqual(r.page.offers.map(x=>x.text),["我听到了。"]);
    l.next=r.at(80);
    await r.tick(80);
    assert.deepEqual(views,[["call",true,undefined,"在吗？"],["clock",false,undefined,undefined]]);
    assert.equal(r.page.offers.length,1);
    assert.equal(l.energy.meter(T).calls,2);
  }));

for (const [share,chat] of [[false,false],[true,false],[false,true],[true,true]])
  test("Object sharing and conversation are independent: share="+share+", chat="+chat, () =>
    withRoom(async r => {
      const {l}=r;
      Object.assign(r.view,{sharing:share,listening:chat});
      r.connect();
      await r.enterWhileTyping(async()=>assert.ok((await r.use(1,"brew")).ok));
      let seen;
      l.respond=view=>{ seen=view; return {usage,speech:"要坐一会儿吗？"}; };
      l.next=r.at(2);
      await r.tick(2);
      assert.equal(!!seen.facts.visitor,share);
      assert.equal(seen.facts.nearbyChanges?.[0].object,share?"tea":undefined);
      assert.equal(seen.addressed,chat);
      assert.equal(!!seen.speech,chat);
      assert.deepEqual(r.page.offers.map(x=>x.text),chat?["要坐一会儿吗？"]:[]);
      assert.equal(!!r.rows()[0].displayed,chat);
      assert.equal(l.energy.meter(T).calls,1);
    }));

for (const [allow,record] of [[true,true],[true,false],[false,true]])
  test("The real Room gates an embrace independently of speech and its journal: "+[allow,record], t =>
    withRoom(async r => {
      const {l}=r;
      Object.assign(r.view,{listening:false,actions:["hug","glance"]});
      const p=await pairedActor(t,r,{affection:allow,reportOutcomes:record});
      await p.update();
      let menu, choice;
      l.respond=async view=>{
        menu=await visitor(view,"inspect");
        choice=await visitor(view,"hug");
        return {usage,speech:"这一句没有获得许可。"};
      };
      await r.tick(1);
      await p.flush();
      assert.equal(menu.verbs.includes("hug"),allow);
      assert.equal(choice.stage,allow?"queued":"rejected");
      assert.deepEqual(p.offers.map(x=>x.action??x.kind),allow?["hug"]:[]);
      const [row]=r.rows();
      assert.equal(!!row.shown,allow&&record);
      assert.equal(row.displayed,undefined);
      assert.equal(row.execution,undefined);
      assert.equal(l.dwelling.current,null);
    }));

test("Only the renderer knows what it showed. Its separate gaze and caption results settle once", () =>
  withRoom(async r => {
    const {l}=r, gate=Promise.withResolvers();
    r.view.actions=["glance"];
    r.connect({present:offer=>offer.kind==="say"?gate.promise:false}).update();
    l.respond=async view=>{
      await visitor(view,"glance");
      return {usage,speech:"刚才那一页还在。"};
    };
    await r.tick(1);
    const displayed=()=>continuity.body(l,r.now).events.filter(e=>e.kind==="displayed");
    const [gaze,line]=r.page.offers;
    assert.deepEqual([gaze.action,line.kind],["glance","say"]);
    assert.deepEqual(displayed(),[]);
    assert.ok(r.rows()[0].notShown);
    assert.equal(r.rows()[0].displayed,undefined);
    r.at(120);
    gate.resolve(true);
    await r.page.flush();
    assert.deepEqual(displayed().map(e=>e.text),[line.text]);
    const [row]=r.rows();
    assert.equal(row.displayed,T+120);
    assert.ok(row.notShown && !row.shown && !row.notDisplayed);
    assert.ok(!readFileSync(l.journal.file).includes(Buffer.from(line.text)));
    await r.reopen(121);
    assert.deepEqual(continuity.body(r.l,r.now).events.filter(e=>e.kind==="displayed").map(e=>e.text),[line.text]);
  },{bound:true}));

test("A private reading note, a page excerpt, a copied call or unsafe text cannot become a caption", () =>
  reader(async r => {
    const {l}=r, frame=watch(l), secret="这件事先留给我自己";
    const excerpt=l.question(T).lines[0];
    const bad=[secret,"唔"+secret+"呀",excerpt,"刚才读到哪里了","www.invalid","（独白）",
      "测试".repeat(55),"<break>","  (aside)","hello\nworld","https:","999999","１２３４５６","a\u200db",null,123];
    const page=r.connect();
    let text, count=0;
    l.respond=()=>{ count++; return {usage,speech:text,note:secret}; };
    for (const sample of [...bad,"  早  ","🌊".repeat(108)]) {
      text=sample;
      page.call("刚才读到哪里了？");
      await r.tick(count);
    }
    assert.equal(count,bad.length+2);
    assert.deepEqual(r.page.offers.map(x=>x.text),["早","🌊".repeat(108)]);
    assert.doesNotMatch(JSON.stringify([frame(),r.rows(),l.lease.read()]),/这件事先留给我自己|刚才读到哪里了/);
    const bytes=readFileSync(l.journal.file);
    for (const value of [secret,excerpt,"刚才读到哪里了"]) assert.ok(!bytes.includes(Buffer.from(value)));
  }));

for (const source of ["book note","wish","desk","notebook"])
  test("A private "+source+" can inform a reply but cannot be quoted into this room", () => {
    const secret="那片海岸曾经有一座钟楼";
    const memory=source==="notebook"?()=>({observe:()=>[secret]}):undefined;
    return withRoom(async r=>{
      const {l}=r;
      if (source==="book note") await l.perform({action:"read",os:secret},T);
      if (source==="wish") await l.perform({action:"rest",wish:{text:secret,target:"lamp"}},T);
      if (source==="desk") {
        l.r.fetch=assert.fail;
        l.r.tab=node("离线书架","ema://desk",[item(secret,"本地","inspect")]);
        await l.perform({action:"move",to:"desk"},T);
      }
      const frame=watch(l);
      r.connect().update();
      let observed;
      l.respond=view=>{
        observed=view.facts;
        return {usage,speech:"我想起"+secret.slice(0,9)+"。"};
      };
      await r.tick(1);
      const field=({"book note":"previous",wish:"onMind",desk:"items",notebook:"memories"})[source];
      assert.ok(JSON.stringify(observed[field]).includes(secret));
      assert.deepEqual(r.page.offers,[]);
      assert.ok(!JSON.stringify([frame(),r.rows()]).includes(secret));
      assert.equal(r.rows()[0].displayed,undefined);
    },{reading:source==="book note",memory});
  });

test("Only actual captions enter bounded private continuity, not a rejected line, a draft or a projection", () =>
  withRoom(async r => {
    const {l}=r, frame=watch(l);
    r.view.draft="private-sentinel";
    const page=r.connect({present:offer=>offer.text!=="未能展示。"});
    const lines=["早上好。","先坐这里。","水还温着。","窗边安静。","要看书吗？","未能展示。"];
    for (const [i,speech] of lines.entries()) {
      l.respond=()=>({usage,speech});
      page.call("听得见吗？");
      await r.tick(i+1);
    }
    l.memo={text:"记得这次拜访。",at:T};
    const body=continuity.body(l,r.now);
    assert.deepEqual(body.events.filter(e=>e.kind==="reflection").map(e=>e.text),["记得这次拜访。"]);
    assert.deepEqual(body.events.filter(e=>e.kind==="displayed").map(e=>e.text),lines.slice(1,5));
    assert.doesNotMatch(JSON.stringify(body),/未能展示|private-sentinel|听得见吗/);
    assert.doesNotMatch(JSON.stringify([frame(),r.rows()]),/水还温着|private-sentinel|听得见吗/);
    assert.ok(r.rows()[0].notDisplayed);
    assert.deepEqual(continuity.body(l,r.now+86401).events,[]);
  },{bound:true}));

test("The World refuses to move a reader who is holding a book", () =>
  reader(async r=>{
    const before=reading(r.l);
    r.connect();
    assert.equal((await r.seat(0,"sofaInner","read")).reason,"busy");
    assert.deepEqual(reading(r.l),before);
    assert.equal(r.l.energy.meter(T).calls,0);
    assert.deepEqual(r.rows(),[]);
  }));

test("A manual call during a transient failure is not an automatic retry or an override of a budget fence", async () => {
  for (const limited of [false,true]) await withRoom(async r=>{
    const {l}=r;
    if (limited) l.energy.cap=0;
    l.respond=()=>({usage,error:"transport"});
    l.next=r.at(0);
    await r.tick(0);
    const backoff=[l.errors,l.fault,l.next];
    assert.equal(l.fault,limited?"budget_limit":"transport");
    l.respond=()=>({usage,speech:"我听见了。"});
    const page=r.connect();
    page.update();
    await r.tick(1);
    assert.equal(r.page.offers.length,0);
    page.call("在吗？");
    await r.tick(2);
    assert.equal(l.energy.meter(T).calls,limited?0:2);
    assert.deepEqual(r.page.offers.map(x=>x.text),limited?[]:["我听见了。"]);
    assert.deepEqual([l.errors,l.fault,l.next],backoff);
  });
});

test("A failed response and the midnight reserve fence do not replace the ordinary reading alarm", async () => {
  await reader(async r=>{
    const {l}=r, wake=l.next;
    const page=r.connect();
    l.respond=()=>({usage,error:"action"});
    page.call("在读哪一本？");
    await r.tick(0);
    assert.equal(r.rows()[0].status,"failed");
    assert.equal(l.next,wake);
    assert.equal(l.observer.health().mode,"ready");
    assert.equal(l.energy.meter(T).calls,1);
    assert.deepEqual(r.page.offers,[]);
  });
  await withRoom(async r=>{
    const wake=r.l.next;
    r.connect().call("还醒着吗？");
    await r.tick(0);
    assert.equal(r.rows()[0].status,"budget");
    assert.equal(r.l.next,wake);
    assert.equal(r.l.energy.meter(r.now).calls,0);
    assert.deepEqual(r.page.offers,[]);
  },{start:midnight(T)-10});
});
