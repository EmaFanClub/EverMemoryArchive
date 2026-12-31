import test from "node:test";
import assert from "node:assert/strict";
import { T, usage, withRoom } from "./presence-fixture.mjs";
import { watch } from "./fixture.mjs";
const { cups } = await import("../runtime/dwelling.mjs");

test("A slow page action cannot outlive leave, close its replacement or choose its route", t =>
  withRoom(async ({l}) => {
    const sent=[], closed=[], work=[];
    t.mock.method(l,"interact",()=>{
      const action=Promise.withResolvers();
      work.push(action);
      return action.promise;
    });
    const open=client=>l.open({client,send:x=>sent.push(x),close:reason=>closed.push([client,reason])});
    const use={type:"use",id:"1",skill:"brew",serial:l.dwelling.rev,revision:l.habitat.revision};
    const first=open("first"), slow=first.onEvent(use);
    first.onEvent({type:"leave"});
    work[0].resolve({ok:true,serial:1});
    await slow;
    assert.deepEqual(sent,[]);
    const stale=first.onEvent(use), second=open("second");
    work[1].reject(Error("old"));
    await stale;
    assert.deepEqual(closed,[["first","replaced"]]);
    second.onEvent({...use,client:"first"});
    open("third").onEvent({...use,op:"activate"});
    assert.equal(work.length,2);
    assert.deepEqual(closed.slice(1),[["second",undefined],["third",undefined]]);
    const failed=open("last").onEvent(use);
    work[2].reject(Error("failed"));
    await failed;
    assert.deepEqual(closed.at(-1),["last",undefined]);
  }));

// Stop at an actual model/tool boundary, not at a guessed transport latency.
// Assertions run outside respond(): a rejected model call is a valid product
// outcome and must not accidentally swallow a failed test.
async function whileThinking(r,n,decide,interrupt) {
  const entered=Promise.withResolvers(), resume=Promise.withResolvers();
  const {l}=r;
  l.respond=view=>decide(view,async value=>{ entered.resolve({value}); await resume.promise; });
  const turn=r.tick(n);
  try {
    const started=await Promise.race([entered.promise,turn]);
    assert.ok(started,"the model actually reached the pause");
    assert.ok(l.energy.meter(r.now).held>0);
    await interrupt(started.value);
  } finally {
    resume.resolve();
    await turn;
    l.respond=r.observe;
  }
}

test("A visitor's write during a slow call advances the real book once, not again on the next tick", () =>
  withRoom(async r=>{
    const {l}=r, wake=l.next, frame=watch(l), seq=frame().seq, before=l.r.clock;
    r.view.actions=["listen"];
    const page=r.connect();
    page.update();
    page.call("能听到吗？");
    await whileThinking(r,0,async(view,pause)=>{
      await pause(await view.room("listen",{object:"visitor"},()=>{}));
      return {usage};
    },async choice=>{
      assert.equal(choice.stage,"queued");
      assert.ok((await r.use(.5,"lamp_dim")).ok);
      assert.ok(l.r.clock>before);
      assert.ok(frame().seq>seq);
      assert.equal(frame().activity,"reading");
      await r.tick(.5);
      assert.equal(l.energy.meter(T).calls,1);
    });
    const after=l.r.clock;
    await r.tick(.5);
    assert.equal(l.r.clock,after);
    assert.ok(Math.abs(after-before-.5)<.08);
    assert.equal(l.next,wake);
    assert.equal(l.energy.meter(T).calls,1);
    assert.equal(l.energy.meter(T).held,0);
    assert.equal(r.rows().length,1);
  },{reading:true}));

for (const change of ["lamp_dim","drink","withdraw and restore","change seat"])
  test("A late nod needs the original visitor permission, not the household counter: "+change, () =>
    withRoom(async r=>{
      r.view.actions=["nod"];
      const page=r.connect();
      if (change==="drink") assert.ok((await r.seat(0,"sofaInner","tea")).ok);
      page.update();
      page.call("这边。");
      const physical=change==="lamp_dim" || change==="drink";
      let lamp;
      await whileThinking(r,1,async(view,pause)=>{
        await pause(view.event);
        if (physical) lamp=await view.room("lamp_off",{object:"lamp"},()=>{});
        await view.room("nod",{object:"visitor"},()=>{});
        return {usage};
      },async event=>{
        assert.equal(event,"call");
        if (physical) assert.ok((await r.use(2,change)).ok);
        else {
          if (change==="change seat") Object.assign(r.view,{place:{kind:"adjacent",seat:"sofaInner"}});
          else { r.view.actions=[]; page.update(); r.view.actions=["nod"]; }
          page.update();
        }
      });
      if (physical) assert.deepEqual(lamp,{stage:"rejected",reason:"expired"});
      assert.deepEqual(r.page.offers.map(x=>x.action??x.kind),physical?["nod"]:[]);
      assert.equal(r.l.dwelling.current,null);
    }));

test("A cooking job can finish during a call; its receipt survives a late choice from the old kitchen", () =>
  withRoom(async r=>{
    const {l}=r;
    r.action="cook";
    l.next=r.at(0);
    await r.turn(0);
    const {end,key}=l.dwelling.current;
    r.connect().call("晚饭准备好了吗？");
    let late;
    await whileThinking(r,1,async(view,pause)=>{
      await pause(view.event);
      late=await view.room("meal",{},()=>{});
      return {usage};
    },event=>{
      assert.equal(event,"call");
      assert.ok(l.advance_world(r.at(end-T),end-T-1));
    });
    assert.equal(late.stage,"rejected");
    assert.equal(l.dwelling.current,null);
    const job=r.rows().find(x=>x.id===key);
    assert.equal(job.execution.stage,"completed");
    assert.equal(l.dwelling.last.status,"completed");
    assert.equal(l.energy.meter(T).calls,2);
    assert.deepEqual(r.page.offers,[]);
  }));

for (const replacement of ["same page","another page","same page reconnected"])
  test("A delayed answer cannot use the next call: "+replacement, () =>
    withRoom(async r=>{
      const {l}=r;
      r.connect().call("最初的呼唤");
      const previous=r.page.offers;
      await whileThinking(r,1,async(view,pause)=>{
        await pause(view.facts.call);
        return {usage,speech:"只回答第一位。"};
      },async text=>{
        assert.equal(text,"最初的呼唤");
        if (replacement==="another page") r.connect();
        if (replacement==="same page reconnected") { r.page.disconnect(); r.connect(); }
        r.page.call("后来的一声呼唤");
        await r.tick(2);
        assert.equal(l.energy.meter(T).calls,1);
      });
      assert.deepEqual(previous,[]);
      assert.deepEqual(r.page.offers,[]);
      let current;
      l.respond=view=>{ current=view.facts.call; return {usage,speech:"这次听到了。"}; };
      await r.tick(3);
      assert.equal(current,"后来的一声呼唤");
      assert.deepEqual(r.page.offers.map(x=>x.text),["这次听到了。"]);
      assert.equal(l.energy.meter(T).calls,2);
    }));

for (const [change,expected] of [
  ["none",["glance","say"]],["stand and return",["say"]],["withdraw gesture",["say"]],
  ["withdraw speech",["glance"]],["draft",[]],["leave and return",[]],["switch page",[]],
]) test("Only continuously welcome effects can start: "+change, () => withRoom(async r=>{
  r.view.actions=["glance"];
  const seated={place:{kind:"adjacent",seat:"sofaInner"}};
  if (change==="stand and return") Object.assign(r.view,seated);
  r.connect().update();
  const original=r.page.offers, update=fields=>{ Object.assign(r.view,fields); r.page.update(); };
  await whileThinking(r,1,async(view,pause)=>{
    await pause(await view.room("glance",{object:"visitor"},()=>{}));
    return {usage,speech:"这里还有一个位子。"};
  },choice=>{
    assert.equal(choice.stage,"queued");
    if (change==="stand and return") {
      update({place:{kind:"same"},actions:[]});
      update({...seated,actions:["glance"]});
    }
    if (change==="withdraw gesture") { update({actions:[]}); update({actions:["glance"]}); }
    if (change==="withdraw speech") { update({listening:false}); update({listening:true}); }
    if (change==="draft") { update({busy:true}); update({busy:false}); }
    if (change==="leave and return") { r.page.leave(); r.page.update(); }
    if (change==="switch page") r.connect().update();
    r.at(95);
  });
  assert.deepEqual(original.map(x=>x.action??x.kind),expected);
  if (change==="switch page") assert.deepEqual(r.page.offers,[]);
  const [row]=r.rows();
  assert.equal(!!row.displayed,expected.includes("say"));
  assert.equal(!!row.shown,expected.includes("glance"));
  assert.equal(r.l.energy.meter(T).held,0);
  assert.equal(r.l.energy.meter(T).calls,1);
}));

for (const change of ["seat","busy","stop sharing","leave","disconnect","another page"])
  test("The home has already applied a sip when the visitor changes the shared scene: "+change, () =>
    withRoom(async r=>{
      const {l}=r;
      r.connect();
      assert.ok((await r.seat(0,"sofaInner","tea")).ok);
      await r.enterWhileTyping();
      const send=l.scene.send.bind(l.scene);
      let applied=false;
      l.scene.send=async(input,at)=>{
        const receipt=await send(input,at);
        if (input.op==="use" && receipt.value.ok) {
          applied=true;
          if (change==="seat") Object.assign(r.view,{place:{kind:"adjacent",seat:"sofaWindow"}});
          if (change==="busy") r.view.busy=true;
          if (change==="stop sharing") { r.view.sharing=false; r.page.update(); r.view.sharing=true; }
          if (change==="leave") { r.page.leave(); r.page.update(); }
          if (change==="disconnect") { r.page.disconnect(); r.connect().update(); }
          if (change==="another page") r.connect().update();
          r.page.update();
        }
        return receipt;
      };
      const reply=await r.use(2,"drink");
      await r.page.flush();
      assert.ok(applied);
      if (["busy","seat","stop sharing"].includes(change)) assert.ok(reply.ok);
      assert.deepEqual(cups(l.dwelling),[100,150]);
      l.next=r.at(4);
      await r.turn(4);
      const [seen]=r.calls;
      assert.equal(seen.home.otherCupMl,100);
      if (["seat","busy"].includes(change)) {
        assert.deepEqual(seen.nearbyChanges[0].via,["delivery"]);
        assert.equal(seen.nearbyChanges[0].count,1);
      } else assert.equal(seen.nearbyChanges,undefined);
    }));

for (const change of ["drink again","foreground","revoke","leave","disconnect","restart"])
  test("A new World command cannot borrow a lost observation: "+change, () => withRoom(async r=>{
    const {l}=r;
    await r.tea();
    let command, closing;
    await whileThinking(r,7,async(view,pause)=>{
      await pause(view.facts.nearbyChanges[0].after);
      command=await view.room("refill",{},()=>{});
      return {usage};
    },async amount=>{
      assert.equal(amount,50);
      if (change==="drink again") assert.ok((await r.use(8,"drink")).ok);
      if (change==="foreground") l.input("urgent","queued");
      if (change==="revoke") { r.view.sharing=false; r.page.update(); }
      if (change==="leave") r.page.leave();
      if (change==="disconnect") r.page.disconnect();
      if (change==="restart") closing=l.close();
    });
    if (closing) { await closing; await r.reopen(10); }
    assert.equal(command.stage,"rejected");
    assert.equal(r.l.dwelling.current,null);
    assert.equal(cups(r.l.dwelling)[0],change==="drink again"?0:50);
    assert.equal(r.l.energy.meter(T).calls,1);
    assert.equal(r.l.energy.meter(T).held,0);
    assert.deepEqual(r.page.offers,[]);
  }));

for (const change of ["none","draft","switch page","foreground","leave"])
  test("A refill already accepted by the World belongs to the original journal row: "+change, () =>
    withRoom(async r=>{
      const {l}=r;
      await r.tea();
      const original=r.page.offers;
      await whileThinking(r,7,async(view,pause)=>{
        await pause(await view.room("refill",{},()=>{}));
        return {usage,speech:"再给你添一点。"};
      },receipt=>{
        assert.equal(receipt.stage,"started");
        assert.equal(cups(l.dwelling)[0],50);
        assert.equal(r.rows()[0].execution.stage,"started");
        if (change==="draft") { r.view.busy=true; r.page.update(); }
        if (change==="switch page") r.connect().update();
        if (change==="foreground") l.input("chat","queued");
        if (change==="leave") r.page.leave();
      });
      if (change==="foreground") l.input("chat","done");
      const job=l.dwelling.current;
      assert.equal(job.id,"refill");
      assert.equal(job.key,r.rows()[0].id);
      assert.deepEqual(original.map(x=>x.text),change==="none"?["再给你添一点。"]:[]);
      if (change==="switch page") assert.deepEqual(r.page.offers,[]);
      assert.equal(l.energy.meter(T).calls,1);
      await r.tick(job.end-T);
      assert.equal(cups(l.dwelling)[0],150);
      assert.equal(r.rows().find(x=>x.id===job.key).execution.stage,"completed");
      assert.equal(l.energy.meter(T).held,0);
    }));

for (const occasion of ["arrival","call","scheduled","change"])
  test("A lamp chosen during "+occasion+" is operated once in HD0, never mirrored as a page command", () =>
    withRoom(async r=>{
      const {l}=r;
      if (occasion==="change") await r.tea();
      else r.connect().update();
      if (occasion==="call") r.page.call("这边有点亮。");
      if (occasion==="scheduled") l.next=T+7;
      let wrong, chosen, details;
      l.respond=async view=>{
        details=await view.room("inspect",{object:"lamp"},()=>{});
        wrong=await view.room("lamp_dim",{object:"visitor"},()=>{});
        chosen=await view.room("lamp_dim",{object:"lamp"},()=>{});
        return {usage};
      };
      await r.tick(7);
      assert.ok(details.verbs.includes("lamp_dim"));
      assert.equal(wrong.stage,"rejected");
      assert.equal(chosen.stage,"started");
      assert.equal(l.dwelling.lamp,2);
      assert.equal(l.dwelling.current.id,"lamp_dim");
      await r.tick(l.dwelling.current.end-T);
      assert.equal(l.dwelling.lamp,1);
      assert.deepEqual(r.page.offers,[]);
      assert.deepEqual(r.rows().map(x=>x.execution.stage),["completed"]);
      assert.equal(l.energy.meter(T).calls,1);
    }));

for (const choice of ["continue","next","cook"])
  test("Light and curtains change mid-page; only a chosen, physically possible turn advances the book: "+choice, () =>
    withRoom(async r=>{
      const {l}=r;
      await l.perform({action:"read",untilEnd:true},T);
      const before=l.r.clock, page=l.r.cursor.number, wake=l.next;
      r.connect();
      await r.enterWhileTyping(async()=>{
        assert.ok((await r.use(1,"lamp_dim")).ok);
        assert.ok((await r.use(2,"curtain_open")).ok);
      });
      let changes, result, controls;
      l.respond=async view=>{
        changes=view.facts.nearbyChanges;
        if (choice==="continue") {
          controls=[];
          for (const object of ["lamp","curtain","stove"])
            controls.push((await view.room("inspect",{object},()=>{})).verbs);
        } else result=await view.room(choice,{},()=>{});
        return {usage};
      };
      await r.tick(6);
      assert.deepEqual(changes.map(x=>x.object),["lamp","curtain"]);
      if (choice==="continue") {
        assert.ok(controls[0].includes("lamp_bright"));
        assert.ok(controls[1].includes("curtain_close"));
        assert.ok(!controls[2].includes("cook"));
      }
      assert.ok(l.until);
      assert.equal(l.activity,"reading");
      assert.equal(l.habitat.hand,0);
      assert.equal(l.dwelling.current,null);
      if (choice==="next") {
        assert.equal(result.stage,"started");
        assert.ok(l.r.cursor.number>page);
      } else {
        if (choice==="cook") assert.equal(result.stage,"rejected");
        assert.equal(l.r.cursor.number,page);
        assert.ok(l.r.clock>before);
        assert.equal(l.next,wake);
      }
      assert.equal(l.energy.meter(T).calls,1);
    },{reading:true}));
