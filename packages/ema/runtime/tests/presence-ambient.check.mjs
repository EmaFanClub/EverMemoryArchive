import test from "node:test";
import assert from "node:assert/strict";
import { T, CLIENT, assertNoEffect, withRoom } from "./presence-fixture.mjs";
import { Perception } from "../../src/cognition/world-attention.ts";
const d = await import("../hd0/dwelling.mjs");

test("Committed observations settle as writes, not fields; reversals and gaps do not accumulate", () => {
  const w = new Perception();
  const sample=now=>w.sample(now,{actor:"iris",world:"test"},[],[]);
  const ready=now=>sample(now).at<=now, view=now=>sample(now).rows;
  const add = (before,after,now,serial,fixture="lamp") => w.add({fixture,field:"level",before,after},now,serial);
  assert.equal(add(0,0,0),false);
  add(0,1,0); add(1,0,1);
  assert.deepEqual(view(2),[]);
  add(0,1,2); add(2,0,3);
  assert.equal(view(4)[0].count,1);
  assert.ok(!ready(6));
  w.clear();
  add(0,1,5,1); add(1,2,5,1,"tea");
  assert.ok(!ready(9));
  add(1,2,10,2);
  assert.ok(!ready(11) && ready(12));
  assert.equal(view(49).length,2);
  assert.equal(view(50).length,1);
  assert.equal(view(55).length,0);
  for (let i=0;i<6;i++) add(0,1,50+i,i,"item"+i);
  assert.deepEqual(view(56).map(x => x.object),["item2","item3","item4","item5"]);
  assert.equal(view(49).length,0);
});

test("Batched cup changes wake on their own deadline within a live lease; the Inspector receives no private inputs", () =>
  withRoom(async r => {
    const {l} = r;
    await r.tea();
    l.next=T+47; // The first write expires at +46, not 45 seconds after the +5 decision.
    assert.ok(!(await r.send(3,"serve",{serial:1,skill:"drink"})).ok);
    assert.ok(!(await r.near(3,1)).ok);
    assert.deepEqual(l.question(T+3).nearbyChanges,[
      {object:"tea",field:"otherCupMl",before:0,after:50,peak:150,count:3},
    ]);
    assert.deepEqual(l.attention.status(l,T+3),{phase:"batch",objects:["tea"],count:3});
    assert.equal(l.attention.next(l,T+3).at,T+5);
    await r.tick(4);
    assert.ok(!r.calls.length && !r.rows().length);
    await r.turn(5);
    assert.equal(r.calls.length,1);
    const q = r.calls[0];
    assert.equal(q.event,"presence");
    assert.deepEqual(l.pulseSlots,[T+5]);
    assert.ok(!("allowed" in q || "offers" in q));
    for (const key of ["touches","nearbySkills","review"]) assert.ok(!(key in q));
    assert.equal(l.dwelling.current,null);
    assert.equal(l.next,T+47);
    assert.equal(l.energy.meter(T).calls,1);
    assert.ok(!l.question(T+8).nearbyChanges);
    const [row] = r.rows();
    assert.equal(row.trigger,"ambient");
    assert.equal(row.plan,null);
    assert.equal(row.status,"ok");
    assert.deepEqual(row.sense.ambient,[{object:"tea",count:3}]);
    assert.ok(!JSON.stringify(row).includes("otherCupMl"));
    assert.ok(!("nearbyChanges" in l.lease.read()));
    await r.near(12); await r.near(20);
    assert.equal(r.calls.length,1);
  }));

for (const wait of ["full hour","slow submission"])
  test("The two newer sips survive the oldest write's expiry: "+wait, () => withRoom(async r => {
    const {l}=r, submit=l.observe;
    await r.tea();
    const stay=async()=>{ await r.near(20); await r.near(40); };
    if (wait==="full hour") {
      l.pulseSlots=[T-3554,T-3001,T-2003,T-300];
      assert.deepEqual(l.attention.next(l,T+4),{at:T+46,trigger:"idle"});
      await stay();
    } else {
      l.observe=async view=>{ await stay(); r.now=T+46; return submit(view); };
      await r.tick(5);
      l.observe=submit;
      assert.equal(r.rows()[0].status,"expired");
      assert.deepEqual(l.pulseSlots,[]);
    }
    await r.turn(46);
    assert.equal(r.calls[0].nearbyChanges[0].count,2);
    assert.equal(l.energy.meter(T).calls,1);
    assert.equal(l.pulseSlots.at(-1),T+46);
  }));

test("Admission consumes the submitted writes and notices, not the same field and channel arriving in flight", () =>
  withRoom(async r => {
    const {l}=r, submit=l.observe;
    await r.tea();
    l.attention.notice("qq",T+4,()=>true);
    let admitted;
    l.respond=view=>{ admitted=l.lease.read().pulseSlots; return r.observe(view); };
    l.observe=async view=>{
      await r.serve(8,"drink");
      l.attention.notice("qq",T+8,()=>true);
      const answer=await submit(view);
      view.submitted(); // A duplicate acknowledgement cannot spend a second slot.
      return answer;
    };
    await r.turn(6);
    assert.equal(r.calls[0].heard.qq,1);
    assert.equal(r.calls[0].nearbyChanges[0].count,3);
    assert.deepEqual(admitted,[T+8]); // Durable before the response, not at turn close.
    assert.deepEqual(l.pulseSlots,[T+8]);
    const q=l.question(T+9);
    assert.equal(q.heard.qq,1);
    assert.deepEqual(q.nearbyChanges,[{object:"tea",field:"otherCupMl",before:50,after:0,peak:50,count:1}]);
  }));

test("A device only adds an option; the same observation spends only the notices it saw",async()=>{
  const sample=phone=>withRoom(async r=>{
    const {l}=r, submit=l.observe;
    if (phone) l.channel={offers:()=>[{via:"phone",label:"用手机联系"}]};
    l.attention.notice("qq",T,()=>true);
    let observed,scene,withdrawNew;
    const respond=l.respond;
    l.respond=async view=>{ scene=await view.room("inspect",{},()=>{}); return respond(view); };
    l.observe=view=>{
      observed=view;
      withdrawNew=l.attention.notice("qq",T+5,()=>true);
      return submit(view);
    };
    l.next=T+5;
    await r.turn(5);
    assert.equal(observed.facts.heard.qq,1);
    assert.equal(l.question(T+6).heard.qq,1);
    withdrawNew();
    assert.equal(l.question(T+6).heard,undefined);
    assert.equal(observed.recipient?.targets[0].label==="用手机联系",phone);
    assert.ok(scene.verbs.includes("rest"));
    return [observed.facts,scene,l.next];
  });
  assert.deepEqual(await sample(true),await sample(false));
});

test("An occupied visitor still needs a live lease when the private observation is submitted",()=>withRoom(async r=>{
  const {l}=r, submit=l.observe;
  await r.near(0,false);
  l.next=T+5;
  l.observe=async view=>{ await r.send(6,"gone"); return submit(view); };
  await r.tick(5);
  assert.equal(l.energy.meter(T).calls,0);
  assert.equal(r.rows()[0].status,"expired");
}));

for (const reason of ["replaced","revoked","expired","interrupted","gone"])
  test("An invalid observation cannot reach submission: "+reason,()=>withRoom(async r=>{
    const {l}=r, submit=l.observe;
    await r.tea();
    let authorized=true;
    const release=l.attention.notice("qq",T-38,()=>authorized);
    l.observe=async view=>{
      if (reason==="replaced") { release(); l.attention.notice("qq",T+6,()=>true); }
      if (reason==="revoked") authorized=false;
      if (reason==="expired") r.now=T+7;
      if (reason==="interrupted") l.input("inbound","queued");
      if (reason==="gone") await r.send(7,"gone");
      return submit(view);
    };
    await r.tick(6);
    assert.equal(l.energy.meter(T).calls,0);
    assert.ok(!r.calls.length && !l.pulseSlots.length);
    const q=l.question(T+7);
    assert.equal(q.heard?.qq,reason==="replaced"?1:undefined);
    assert.equal(q.nearbyChanges?.[0].count,reason==="gone"?undefined:3);
  }));

test("A transport failure before submission neither consumes the facts nor retries the same batch", () =>
  withRoom(async r => {
    await r.tea();
    const {l}=r, submit=l.observe;
    let attempts=0;
    l.observe=async()=>{ attempts++; throw Error("transport"); };
    await r.tick(6);
    await r.tick(7);
    assert.ok((await r.send(7,"house",{serial:l.dwelling.rev,skill:"lamp_dim"})).ok);
    await r.tick(9); await r.tick(11); // Lamp start and finish are not new sips.
    assert.equal(attempts,1);
    assert.equal(l.question(T+11).nearbyChanges[0].count,3);
    assert.deepEqual(l.pulseSlots,[]);
    l.observe=submit;
    await r.near(12); await r.serve(13,"drink");
    assert.deepEqual(l.attention.next(l,T+14),{at:T+15,trigger:"ambient"});
    await r.turn(15);
    assert.equal(r.calls[0].nearbyChanges[0].count,4);
  }));

test("A lone sip expires without an alarm; multiple changes from a single write cannot buy a judgment", async () => {
  await withRoom(async r => {
    await r.serve(0,"brew"); await r.near(1); await r.serve(2,"drink"); await r.tick(6);
    assert.equal(r.l.question(T+7).nearbyChanges[0].count,1);
    for (const n of [10,25,39,48]) await r.near(n);
    assert.ok(!r.calls.length && !r.l.question(T+49).nearbyChanges);
  });
  await withRoom(async r => {
    const {l} = r;
    Object.assign(l.dwelling,{cups:[0,50],tea:1});
    d.begin(l.body,"drink",T,20);
    await r.near(0); await r.serve(1,"refill"); await r.tick(5);
    assert.equal(l.question(T+5).nearbyChanges.length,2);
    assert.ok(!r.calls.length && !l.turn);
  });
});

test("A consumed cup retains its peak; the actor's optional refill is real only after completion", () =>
  withRoom(async r => {
    const {l} = r;
    await r.tea(); await r.serve(4,"drink");
    assert.equal(l.question(T+4).nearbyChanges[0].peak,150);
    r.action = "refill";
    await r.turn(7);
    const j = l.dwelling.current;
    assert.ok(j.id === "refill" && j.origin === "ambient");
    assert.deepEqual(d.cups(l.dwelling),[0,0]);
    assert.ok(l.advance_world(j.end,0));
    assert.deepEqual(d.cups(l.dwelling),[150,0]);
    assert.equal(r.rows()[0].execution.stage,"completed");
    assert.equal(l.next,T+1800);
    assert.equal(l.energy.meter(T).held,0);
  }));

test("Busy means defer, not forget. Removing the shared sense drops even an unspent fact", async () => {
  for (const consent of [true,false]) await withRoom(async r => {
    await r.tea(false);
    await r.tick(6);
    assert.equal(r.calls.length,0);
    assert.equal(r.l.question(T+6).nearbyChanges[0].count,3);
    if (!consent) await r.near(7,null);
    await r.near(9);
    await r.tick(10);
    assert.equal(r.calls.length,consent?1:0);
    assert.ok(!r.l.question(T+10).nearbyChanges);
  });
});

test("A change can reach the reader without interrupting the page or authorizing actions", async () => {
  for (const related of [false,true]) await withRoom(async r => {
    const {l}=r;
    if (related) l.lingering={w1:{kind:"wish",born:T-1,text:"读完了再看看光线",target:"lamp"}};
    await l.perform({action:"read",untilEnd:true},T);
    const next=l.next, page=l.r.cursor.number, before=l.r.clock, allowed=[];
    l.respond=async view=>{
      for (const [action,object] of [["move","desk"],["next","book.0"],["lamp_off","lamp"],["read","book.0"],["rest"]]) {
        const result=await view.room(action,object ? {object} : {},()=>{});
        if (result.stage!=="rejected") allowed.push(action);
      }
      return r.observe(view);
    };
    await r.near(1); await r.serve(2,"lamp_dim"); await r.serve(3,"curtain_open");
    await r.tick(4);
    assert.equal(r.calls.length,0);
    await r.turn(5);
    assert.deepEqual(r.calls[0].nearbyChanges.map(x=>x.via),[related?["concern"]:undefined,undefined]);
    assert.deepEqual(allowed,[]);
    assert.ok(l.until && l.r.clock>before);
    assert.equal(l.r.cursor.number,page);
    assert.equal(l.activity,"reading");
    assert.equal(l.next,next);
  },{reading:true});
});

test("An imminent scheduled turn gets nearby facts without a second debit", () =>
  withRoom(async r => {
    const {l} = r;
    await r.serve(0,"brew"); await r.near(1); await r.serve(2,"drink");
    l.next = T+7;
    r.action="rest";
    await r.near(6);
    await l.tick(T+7,1,() => T+7);
    assert.equal(r.calls.length,1);
    assert.deepEqual(l.pulseSlots,[]);
    assert.equal(r.calls[0].nearbyChanges[0].after,100);
    const [row] = r.rows();
    assert.ok(row.status === "ok" && row.trigger === "timer");
    assert.equal(l.energy.meter(T).calls,1);
  }));

for (const reason of ["sleep","gone","chat","off","mismatch","budget","imminent","undo","legacy","room"])
  test("No ambient launch: "+reason, () => withRoom(async r => {
    const {l} = r;
    if (reason === "sleep") d.begin(l.body,"sleep",T,300);
    if (reason === "imminent") l.next = T+30;
    if (reason === "budget") { l.energy.cap=0; l.attention.notice("qq",T,()=>true); }
    if (reason === "undo") {
      await r.near(0); await r.serve(1,"lamp_dim"); await r.serve(2,"lamp_bright");
    } else if (["legacy","mismatch","off","room"].includes(reason)) {
      if (reason === "room") assert.deepEqual(await r.send(0,"near",{cue:"room",ambient:true}),{ok:true});
      else await r.near(0,reason==="off"?null:true);
      if (reason === "mismatch") r.client = "b".repeat(36);
      const shared = reason === "legacy" ? null : true;
      await r.serve(1,"brew",shared); await r.serve(2,"drink",shared);
      r.client = CLIENT;
      const q=l.question(T+2);
      assert.equal(q.home.otherCupMl,100); // The action took effect, even without a witness.
      assert.equal(q.nearbyChanges,undefined);
    } else await r.tea();
    if (reason === "gone") await r.send(4,"gone");
    if (reason === "chat") await r.near(4,false);
    await r.tick(6); // Still inside the initial availability report.
    assert.ok(!r.calls.length && !l.turn && !l.pulseSlots.length);
    if (reason === "imminent") assert.ok(l.question(T+7).nearbyChanges);
    if (reason === "budget") {
      assert.equal(r.rows()[0].status,"budget");
      assert.equal(l.question(T+7).heard.qq,1);
      assert.ok(l.question(T+7).nearbyChanges);
      assert.equal(l.attention.next(l,T+7).at,l.next);
    }
  }));

for (const reason of ["gone","chat","changed","slow","invalid","restart","sleep","hands","visitor","revoked"])
  test("Stale inference settles its hold without applying a response: "+reason, () => withRoom(async r => {
    const {l} = r;
    await r.tea();
    r.action = reason === "invalid" ? "hug" : "refill";
    const gate=Promise.withResolvers(), started=Promise.withResolvers();
    l.respond=async q=>{ started.resolve(); await gate.promise; return r.observe(q); };
    const thinking=r.tick(6);
    let closing;
    try {
      await started.promise;
      assert.ok(l.turn && l.energy.meter(T).held>0);
      if (reason==="gone") await r.send(7,"gone");
      if (reason==="chat") await r.near(7,false);
      if (reason==="changed") await r.serve(7,"drink");
      if (reason==="sleep") d.begin(l.body,"sleep",T+7,240);
      if (reason==="hands") l.habitat.hand=1;
      if (reason==="revoked") l.input("urgent","queued");
      if (reason==="visitor") await r.near(9,true,{visitor:{seat:"sofa",activity:"read"}});
      if (reason==="slow") r.now=T+28;
      if (reason==="restart") closing=l.close();
    } finally { gate.resolve(); }
    await thinking;
    if (closing) { await closing; await r.reopen(8); }
    if (reason==="hands") l.habitat.hand=null;
    assert.equal(r.l.energy.meter(T).held,0);
    assert.equal(r.l.turn,null);
    assert.ok(["expired","failed"].includes(r.rows()[0].status));
    assert.notEqual(r.l.dwelling.current?.id,"refill");
    const out=await r.near(r.now-T);
    assert.ok(out.ok);
    await assertNoEffect(out,r);
  }));

test("A foreground turn settles once, without a second heartbeat or a second journal", () =>
  withRoom(async r => {
    const {l}=r;
    await r.tea();
    await r.tick(6);
    assert.equal(l.journal.key,null);
    assert.equal(l.energy.meter(T).held,0);
    assert.equal(r.rows()[0].status,"ok");
    await r.tick(8);
    await r.near(9);
    assert.equal(r.calls.length,1);
    assert.equal(l.energy.meter(T).calls,1);
  }));

test("Only priced observations release the hold, even when actual usage exceeds the estimate", async () => {
  for (const reason of ["reject","missing","over"]) await withRoom(async r => {
    await r.tea();
    r.l.respond = async () => {
      if (reason === "reject") throw Error("offline");
      if (reason === "missing") return {};
      return {usage:{cache_read:0,cache_write:0,output:20000}};
    };
    await r.tick(6);
    assert.equal(r.l.energy.meter(T).calls,1);
    assert.equal(r.rows()[0].status,reason === "over" ? "ok" : "failed");
    assert.equal(r.l.energy.meter(T).held > 0,reason !== "over");
  });
});

test("Fresh clusters after a visit use four rolling slots across restart, not a fixed cooldown", () =>
  withRoom(async r => {
    r.l.next=T+7200;
    assert.ok((await r.send(0,"visit",{cue:"arrival"})).ok);
    for (const [i,n] of [1,7,13,19,25,3600].entries()) {
      await r.near(n);
      await r.serve(n+1,i%2 ? "lamp_bright" : "lamp_dim");
      await r.serve(n+2,i%2 ? "curtain_close" : "curtain_open");
      await r.tick(n+4);
      if (i===0 || i===3) await r.reopen(n+5);
      assert.equal(r.l.pulseSlots.length,Math.min(i+1,4));
    }
    assert.equal(r.calls.length,5); // One arrival plus four ambient submissions.
    await r.turn(3605);
    assert.deepEqual(r.l.pulseSlots,[T+11,T+17,T+23,T+3605]);
    assert.equal(r.l.energy.meter(T).calls,6);
  }));

test("Only a selected change carries a recall cue, including a group merged into a timer", () =>
  withRoom(async r => {
    const {l}=r, views=[], wish="读完了再看看光线";
    l.lingering={w1:{kind:"wish",born:T-1,text:wish,target:"lamp"}};
    l.respond=view=>{ views.push(view); return r.observe(view); };
    const timer=n=>{ l.next=T+n; return r.turn(n); };

    await r.near(0); await r.serve(1,"lamp_dim"); await r.serve(1,"curtain_open");
    await r.near(2); await r.turn(3);
    await r.near(4); l.attention.notice("qq",T+4,()=>true); await timer(5);
    await r.serve(6,"lamp_bright"); await timer(7); // The concern has already been spent.
    await r.serve(8,"lamp_dim"); await r.serve(9,"lamp_off"); await timer(10);
    await r.serve(11,"lamp_dim"); await r.serve(12,"lamp_bright");
    for (const n of [21,42,57]) await r.near(n);
    await timer(58);

    const [related,repeated,single,group,expired]=views;
    assert.deepEqual(views.map(v=>v.facts.nearbyChanges?.[0].count),[1,undefined,1,2,undefined]);
    assert.ok(related.facts.onMind.some(x=>x.wish===wish));
    assert.ok(related.facts.nearbyChanges.some(x=>x.object==="curtain"));
    assert.match(related.association,/阅读灯.*2→1/);
    assert.doesNotMatch(related.association,/窗帘/);
    assert.equal(repeated.facts.heard.qq,1);
    assert.equal(single.facts.nearbyChanges[0].after,2);
    assert.match(group.association,/阅读灯.*2→0/);
    assert.deepEqual(views.map(v=>v.associationUntil),[(T+46)*1000,undefined,undefined,(T+53)*1000,undefined]);
    assert.ok(views.every(v=>!v.association?.includes(wish) && !("association" in v.facts) && !("associationUntil" in v.facts)));
    for (const view of [repeated,single,expired]) assert.equal(view.association,undefined);
  }));
