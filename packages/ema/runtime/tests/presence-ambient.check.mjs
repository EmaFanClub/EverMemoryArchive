import test from "node:test";
import assert from "node:assert/strict";
import { CLIENT, T, withRoom, usage } from "./presence-fixture.mjs";
import { watch } from "./fixture.mjs";
import { CNY, HOLD, price } from "../actor/energy.mjs";
const { cups } = await import("../hd0/dwelling.mjs");

test("A second sip after typing joins the first open observation without pushing it back or polling", t =>
  withRoom(async r => {
    const {l}=r, frame=watch(l), wake=l.next;
    t.mock.timers.enable({apis:["setTimeout"]});
    const step=t.mock.method(l,"step");
    l.start(assert.fail);
    r.connect();
    await r.enterWhileTyping(async()=>{
      assert.ok((await r.use(1,"brew")).ok);
      assert.ok((await r.use(2,"drink")).ok);
      assert.equal(l.alarm,wake);
    });
    assert.equal(l.alarm,T+2);
    // Another write before the actor runs joins the view, not a new wait.
    assert.ok((await r.use(3,"drink")).ok);
    assert.equal(l.alarm,T+3);
    const stale=await r.page.use({revision:l.habitat.revision,serial:l.dwelling.rev-1,skill:"drink"});
    assert.equal(stale.ok,false);
    assert.deepEqual(cups(l.dwelling),[50,0]);
    assert.equal(l.energy.meter(T).calls,0);
    t.mock.timers.runAll();
    assert.equal(step.mock.callCount(),1);
    await step.mock.calls[0].result;
    const [seen]=r.calls;
    assert.deepEqual(seen.nearbyChanges,[
      {object:"tea",field:"otherCupMl",before:0,after:50,peak:150,count:3},
    ]);
    assert.equal(seen.home.otherCupMl,50);
    assert.equal(l.next,wake);
    assert.equal(l.alarm,wake);
    assert.deepEqual(l.pulseSlots,[T+3]);
    assert.equal(l.dwelling.current,null);
    r.at(91);
    t.mock.timers.tick(88_000);
    assert.equal(step.mock.callCount(),1);
    assert.equal(l.energy.meter(T).calls,1);
    assert.equal(l.energy.meter(T).held,0);
    assert.equal(l.journal.key,null);
    assert.equal(r.rows().length,1);
    const [row]=r.rows();
    assert.equal(row.status,"ok");
    assert.deepEqual(row.sense.ambient,[{object:"tea",count:3}]);
    assert.ok(!JSON.stringify([row,frame(),seen]).includes(CLIENT));
    assert.doesNotMatch(JSON.stringify(row),/otherCupMl|permit|text/);
    assert.doesNotMatch(JSON.stringify([frame(),l.lease.read()]),/nearbyChanges|replyTo|permit/);
    assert.deepEqual(r.offers,[]);
  }));

test("Foreground input holds the scene; a sip during thought waits for the regular observation", () =>
  withRoom(async r=>{
    const {l}=r, wake=l.next;
    await r.tea();
    l.input("chat","queued");
    await r.tick(3);
    assert.equal(r.calls.length,0);
    l.input("chat","done");
    let last;
    l.respond=async view=>{
      last=await r.use(3,"drink");
      await r.tick(3);
      return r.observe(view);
    };
    await r.turn(3);
    assert.ok(last.ok);
    assert.equal(r.calls[0].nearbyChanges[0].after,50);
    l.respond=r.observe;
    assert.deepEqual(l.attention.next(l,r.now),{at:wake,trigger:"timer"});
    await r.turn(wake-T);
    const [sip]=r.calls[1].nearbyChanges;
    assert.deepEqual([sip.before,sip.after,sip.count],[50,0,1]);
    assert.deepEqual(l.pulseSlots,[T+3]);
  }));

for (const kind of ["one sip","one operation changes both plates","undo the lamp","far away","private"])
  test("No unsolicited interruption: "+kind, () => withRoom(async r => {
    const {l}=r;
    if (kind==="far away") r.view.at="room";
    if (kind==="private") r.view.share=false;
    r.connect();
    if (kind==="one sip") assert.ok((await r.use(0,"brew")).ok);
    const tasks={
      "one sip":["drink"],"one operation changes both plates":["cook"],
      "undo the lamp":["lamp_dim","lamp_bright"],"far away":["brew","drink"],private:["brew","drink"],
    };
    await r.enterWhileTyping(async()=>{
      for (const [i,task] of tasks[kind].entries()) assert.ok((await r.use(i+1,task)).ok,task);
    });
    await r.tick(120);
    assert.equal(l.energy.meter(T).calls,0);
    l.next=r.at(130);
    await r.turn(130);
    const [{home,nearbyChanges}]=r.calls;
    if (kind==="one sip") {
      assert.deepEqual(nearbyChanges.map(x=>[x.before,x.after,x.count]),[[150,100,1]]);
    } else if (kind==="one operation changes both plates") {
      assert.deepEqual([home.myPlate,home.otherPlate],[1,1]);
      assert.deepEqual(nearbyChanges.map(x=>x.field).sort(),["guestPlate","residentPlate"]);
    } else {
      if (kind==="undo the lamp") assert.equal(home.lamp,2);
      else assert.equal(home.otherCupMl,100);
      assert.equal(nearbyChanges,undefined);
    }
  }));

test("An already full cup is drained and freshly brewed while typing; both servings were seen", () =>
  withRoom(async r=>{
    r.connect();
    assert.ok((await r.use(0,"brew")).ok); // The original pour happened in private.
    await r.enterWhileTyping(async()=>{
      for (const n of [1,2,3]) assert.ok((await r.use(n,"drink")).ok);
      assert.deepEqual(cups(r.l.dwelling),[0,0]);
      assert.ok((await r.use(4,"brew")).ok);
      await r.tick(20);
      assert.equal(r.l.energy.meter(T).calls,0);
    });
    await r.turn(21);
    const [view]=r.calls;
    assert.equal(view.home.otherCupMl,150);
    assert.deepEqual(view.nearbyChanges.map(x=>[x.field,x.before,x.after,x.count,x.via]),[
      ["otherCupMl",150,0,3,undefined],["otherCupMl",0,150,1,undefined],
    ]);
    await r.tick(30);
    assert.equal(r.l.energy.meter(T).calls,1);
  }));

test("A long conversation does not make a half-finished cup ineligible for a real top-up", () =>
  withRoom(async r=>{
    const {l}=r;
    r.connect();
    await r.enterWhileTyping(async()=>{
      assert.ok((await r.use(0,"brew")).ok);
      assert.ok((await r.use(1,"drink")).ok);
      await r.tick(1201);
    });
    assert.equal(l.energy.meter(T).calls,0);
    r.action="refill";
    await r.turn(1202);
    const job=l.dwelling.current;
    assert.equal(job.id,"refill");
    assert.equal(cups(l.dwelling)[0],100);
    await r.tick(job.end-T);
    assert.equal(cups(l.dwelling)[0],150);
    assert.equal(r.rows()[0].execution.stage,"completed");
  }));

test("The last sip is a real change even when the cup ends empty; a promised refill is not tea", () =>
  withRoom(async r => {
    const {l}=r, wake=l.next;
    await r.tea();
    assert.ok((await r.use(4,"drink")).ok);
    r.action="refill";
    await r.turn(8);
    const [change]=r.calls[0].nearbyChanges;
    assert.deepEqual([change.before,change.after,change.peak,change.count],[0,0,150,4]);
    const job=l.dwelling.current;
    assert.equal(job.id,"refill");
    assert.deepEqual(cups(l.dwelling),[0,0]);
    const [row]=r.rows();
    assert.equal(row.execution.stage,"started");
    assert.equal(row.id,job.key);
    await r.tick(job.end-T);
    assert.deepEqual(cups(l.dwelling),[150,0]);
    assert.equal(r.rows()[0].execution.stage,"completed");
    assert.equal(r.rows().length,1);
    // Unlike a silent observation, voluntarily starting work schedules its
    // own follow-up, never before the job is due to finish.
    assert.ok(l.next>=job.end && l.next<wake);
  }));

for (const mode of ["resume","stay busy","stop sharing","leave","disconnect","walk away"])
  test("An unfinished draft is not an invitation to interrupt: "+mode, () => withRoom(async r => {
    const {l}=r;
    await r.tea();
    r.view.busy=true;
    r.page.sample();
    await r.tick(8);
    assert.equal(l.energy.meter(T).calls,0);
    if (mode==="leave") r.page.leave();
    else if (mode==="disconnect") r.disconnect();
    else {
      if (mode==="stop sharing") r.view.share=false;
      if (mode==="walk away") r.view.at="room";
      r.page.sample();
      r.view.share=true;
      r.view.at="near";
      r.view.busy=mode==="stay busy";
      r.page.sample();
    }
    await r.tick(100);
    assert.equal(r.calls.length,mode==="resume"?1:0);
    l.next=r.at(120);
    await r.turn(120);
    assert.equal(r.calls.at(-1).nearbyChanges?.[0].count,mode==="stay busy"?3:undefined);
    assert.equal(r.calls[0].nearbyChanges?.[0].count,["stay busy","resume"].includes(mode)?3:undefined);
  }));

test("Admission takes exactly its observed sips and notification, keeping both later arrivals", () =>
  withRoom(async r => {
    const {l}=r, submit=l.observe;
    await r.tea();
    l.attention.notice("qq",()=>true);
    let accepted, last;
    l.respond=view=>{ accepted=l.lease.read().pulseSlots; return r.observe(view); };
    l.observe=async view=>{
      last=await r.use(8,"drink");
      l.attention.notice("qq",()=>true);
      const answer=await submit(view);
      view.submitted();
      return answer;
    };
    await r.turn(6);
    assert.ok(last.ok);
    assert.equal(r.calls[0].nearbyChanges[0].after,50);
    assert.equal(r.calls[0].heard.qq,1);
    assert.deepEqual(accepted,[T+8]);
    l.observe=submit;
    l.next=r.at(10);
    await r.turn(10);
    const [tail]=r.calls[1].nearbyChanges;
    assert.deepEqual([tail.before,tail.after,tail.count,r.calls[1].heard.qq],[50,0,1,1]);
    assert.equal(l.energy.meter(T).calls,2);
    assert.deepEqual(l.pulseSlots,[T+8]);
  }));

for (const reason of ["replaced notice","revoked notice","foreground input","disconnect","leave","withdraw sharing"])
  test("The private model cannot receive a withdrawn observation: "+reason, () => withRoom(async r => {
    await r.tea();
    const {l}=r, submit=l.observe;
    let attempts=0, authorized=true;
    const release=l.attention.notice("qq",()=>authorized);
    l.observe=view=>{
      attempts++;
      if (reason==="replaced notice") { release(); l.attention.notice("qq",()=>true); }
      if (reason==="revoked notice") authorized=false;
      if (reason==="foreground input") l.input("chat","queued");
      if (reason==="disconnect") r.disconnect();
      if (reason==="leave") r.page.leave();
      if (reason==="withdraw sharing") { r.view.share=false; r.page.sample(); }
      return submit(view);
    };
    await r.tick(7);
    assert.equal(attempts,1);
    assert.equal(l.energy.meter(T).calls,0);
    assert.equal(l.pulseSlots.length,0);
    assert.equal(r.calls.length,0);
    assert.equal(r.rows()[0].status,"expired");
    l.observe=submit;
    l.input("chat","done");
    l.next=r.at(12);
    await r.turn(12);
    const dropped=["disconnect","leave","withdraw sharing"].includes(reason);
    assert.equal(r.calls[0].nearbyChanges?.[0].count,dropped?undefined:3);
    assert.equal(r.calls[0].heard?.qq,reason==="revoked notice"?undefined:1);
  }));

test("Moving the resident ends the old embrace, not an invitation to talk or a direct call", () =>
  withRoom(async r=>{
    const {l}=r;
    Object.assign(r.view,{at:"seat",seat:"sofaInner",actions:["hug"]});
    r.connect().enter();
    const before=l.encounter.observe();
    assert.deepEqual(before.actions,["hug"]);
    r.action="move";
    r.object="desk";
    l.respond=async view=>({...await r.observe(view),speech:"我去书桌那边。"});
    await r.turn(1);
    assert.equal(r.calls[0].visitor.seat,"sofaInner");
    assert.equal(l.habitat.at,"desk");
    assert.equal(before.isCurrent(),false);
    assert.deepEqual(before.actions,[]);

    // A late page still places both people in the same seat, even in private.
    assert.ok((await r.seat(2,"sofaInner","sit")).ok);
    for (const share of [false,true]) {
      r.view.share=share;
      r.page.sample();
      const scene=l.encounter.observe();
      assert.equal(scene.visitor,undefined);
      assert.deepEqual(scene.actions,[]);
      assert.ok(scene.addressed);
    }
    r.view.seat="sofaWindow";
    r.page.sample();
    const id=r.page.call("还在吗？");
    assert.deepEqual(l.encounter.observe().actions,["hug"]);
    assert.deepEqual(before.actions,[]);
    await r.turn(3);
    assert.equal(r.calls[1].visitor.seat,"sofaWindow");
    assert.equal(l.habitat.at,"desk");
    assert.deepEqual(r.offers.map(x=>[x.kind,x.replyTo]),[["say",undefined],["say",id]]);
  }));

test("Withdrawing sharing before acceptance keeps the direct call but removes its private scene", () =>
  withRoom(async r=>{
    const {l}=r, submit=l.observe;
    await r.tea();
    const id=r.page.call("听得见吗？");
    let attempted;
    l.observe=view=>{
      attempted=view.facts;
      r.view.share=false;
      r.page.sample();
      return submit(view);
    };
    await r.tick(7);
    assert.equal(attempted.call,"听得见吗？");
    assert.equal(attempted.nearbyChanges[0].count,3);
    assert.equal(l.energy.meter(T).calls,0);
    assert.deepEqual(r.calls,[]);
    l.observe=submit;
    l.respond=async view=>({ ...await r.observe(view),speech:"我听得到。" });
    await r.turn(8);
    const [safe]=r.calls;
    assert.equal(safe.call,"听得见吗？");
    assert.equal(safe.visitor,undefined);
    assert.equal(safe.nearbyChanges,undefined);
    assert.deepEqual(r.offers.map(x=>x.replyTo),[id]);
    assert.equal(l.energy.meter(T).calls,1);
  }));

test("A draft opened before acceptance defers the interruption, not the shared sips", () =>
  withRoom(async r=>{
    const {l}=r, submit=l.observe;
    await r.tea();
    l.observe=view=>{
      r.view.busy=true;
      r.page.sample();
      return submit(view);
    };
    await r.tick(7);
    l.observe=submit;
    await r.tick(15);
    assert.equal(l.energy.meter(T).calls,0);
    assert.equal(l.pulseSlots.length,0);
    r.view.busy=false;
    r.page.sample();
    await r.turn(16);
    assert.equal(r.calls[0].nearbyChanges[0].count,3);
    assert.equal(l.energy.meter(T).calls,1);
  }));

test("An unavailable model does not charge or spin on the same batch; a new sip can reopen it", () =>
  withRoom(async r => {
    await r.tea();
    const {l}=r, submit=l.observe;
    let attempts=0;
    l.observe=async()=>{ attempts++; throw Error("transport"); };
    await r.tick(6);
    r.page.sample();
    await r.tick(14);
    assert.equal(attempts,1);
    assert.equal(l.energy.meter(T).calls,0);
    assert.equal(l.pulseSlots.length,0);
    l.observe=submit;
    assert.ok((await r.use(20,"drink")).ok);
    await r.turn(24);
    assert.equal(r.calls[0].nearbyChanges[0].count,4);
    assert.equal(l.energy.meter(T).calls,1);
  }));

test("A scheduled observation absorbs the whole scene once; a phone adds a destination, not more facts", async () => {
  const run=phone=>withRoom(async r=>{
    const {l}=r;
    if (phone) l.channel={offers:()=>[{via:"phone",label:"用手机联系"}]};
    await r.tea();
    l.attention.notice("qq",()=>true);
    let label,scene;
    l.respond=async view=>{
      label=view.recipient?.targets[0].label;
      scene=await view.room("inspect",{},()=>{});
      return r.observe(view);
    };
    l.next=r.at(5);
    await r.turn(5);
    await r.tick(12);
    assert.equal(label,phone?"用手机联系":undefined);
    assert.equal(r.calls[0].heard.qq,1);
    assert.equal(r.calls[0].nearbyChanges[0].count,3);
    assert.equal(r.rows()[0].trigger,"timer");
    assert.equal(l.pulseSlots.length,0);
    assert.equal(l.energy.meter(T).calls,1);
    assert.ok(scene.verbs.includes("rest"));
    return [r.calls[0],scene,l.next];
  });
  assert.deepEqual(await run(true),await run(false));
});

test("No remaining allowance: a real drink still works, and no model sees the notification", () =>
  withRoom(async r => {
    const {l}=r;
    l.energy.cap=0;
    l.attention.notice("qq",()=>true);
    await r.tea();
    await r.tick(7);
    await r.tick(8);
    assert.deepEqual(cups(l.dwelling),[50,0]);
    assert.equal(r.calls.length,0);
    assert.equal(l.energy.meter(T).calls,0);
    assert.equal(l.pulseSlots.length,0);
    assert.deepEqual(r.rows().map(x=>x.status),["budget"]);
    l.energy.cap=HOLD;
    l.next=r.at(11);
    await r.turn(11);
    assert.equal(r.calls[0].heard.qq,1);
    assert.equal(r.calls[0].nearbyChanges[0].count,3);
  }));

for (const result of ["unpriced","rejected","over estimate"])
  test("Admission remains accounted after restart: "+result, () => withRoom(async r => {
    await r.tea();
    const actual={...usage,output:20000};
    r.l.respond=async()=>{
      if (result==="rejected") throw Error("offline");
      return result==="unpriced"?{}:{usage:actual};
    };
    await r.tick(7);
    await r.reopen(8);
    await r.tick(12);
    const meter=r.l.energy.meter(T), settled=result==="over estimate";
    assert.equal(meter.calls,1);
    assert.equal(meter.held,settled?0:HOLD/CNY);
    assert.equal(meter.spent,settled?price(actual)/CNY:0);
    assert.deepEqual(r.rows().map(row=>row.status),[settled?"ok":"failed"]);
    assert.deepEqual(r.l.pulseSlots,[T+7]);
  }));

test("A failed first checkpoint does not cancel work or duplicate its admission after restart", () =>
  withRoom(async r=>{
    await r.tea();
    const {l}=r, persist=l.persist;
    let failed=false;
    l.persist=(...args)=>{
      if (!failed && l.turn?.submitted) { failed=true; throw Error("temporary storage failure"); }
      return persist(...args);
    };
    await r.turn(7);
    assert.ok(failed);
    assert.equal(r.rows()[0].status,"ok");
    await r.reopen(8);
    await r.tick(20);
    assert.equal(r.l.energy.meter(T).calls,1);
    assert.deepEqual(r.l.pulseSlots,[T+7]);
    assert.equal(r.rows().length,1);
  }));

test("The resident still sees the permitted scene without a private notebook", () =>
  withRoom(async r=>{
    await r.tea();
    let observed;
    r.l.respond=view=>{ observed=view; return r.observe(view); };
    await r.turn(8);
    assert.equal(observed.facts.nearbyChanges[0].count,3);
    assert.equal(observed.facts.onMind,undefined);
    assert.equal(observed.association,undefined);
    assert.equal(r.l.energy.meter(T).calls,1);
  },{memory:null}));

test("Four admitted interruptions exhaust the rolling allowance across restart; no scene replays", () =>
  withRoom(async r => {
    r.l.next=T+7200;
    for (const [i,n] of [0,10,20,30,40].entries()) {
      if (i===0 || i===2 || i===4) {
        if (i) await r.reopen(n);
        r.connect();
        await r.enterWhileTyping();
        await r.tick(n);
        assert.equal(r.calls.length,i);
      }
      assert.ok((await r.use(n+1,i%2?"lamp_bright":"lamp_dim")).ok);
      assert.ok((await r.use(n+2,i%2?"curtain_close":"curtain_open")).ok);
      await r.tick(n+5);
      assert.equal(r.calls.length,Math.min(i+1,4));
    }
    assert.equal(r.l.energy.meter(T).calls,4);
    await r.turn(3606);
    assert.deepEqual(r.calls.at(-1).nearbyChanges.map(x=>x.object),["lamp","curtain"]);
    assert.equal(r.l.energy.meter(T).calls,5);
    assert.equal(r.l.pulseSlots.length,4);
  }));
