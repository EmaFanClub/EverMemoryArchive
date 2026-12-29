import test from "node:test";
import assert from "node:assert/strict";
import { T, gift, withRoom, usage } from "./presence-fixture.mjs";
const { plates, cups } = await import("../hd0/dwelling.mjs");
const { evidence } = await import("../actor/association.mjs");

async function cancel(r,n) {
  const {l}=r;
  const result=await l.interact({op:"activate",skill:"break_activity",
    serial:l.dwelling.rev,revision:l.habitat.revision},r.at(n));
  assert.ok(result.ok);
  assert.equal(l.dwelling.last.status,"cancelled");
}

for (const [choice,change,reason] of [
  ["lamp_dim","lamp_bright","concern"],
  ["refill","drink","delivery"],
]) test("An ordinary choice changes the meaning of a later visitor's action: "+choice, () =>
  withRoom(async r=>{
    const {l}=r, views=[], note="我想知道对方会不会喜欢这样。";
    r.connect();
    if (choice==="refill") {
      assert.ok((await r.use(0,"brew")).ok);
      assert.ok((await r.use(1,"drink")).ok);
    }
    l.respond=async view=>{
      views.push(view);
      if (views.length===1) {
        await view.room(choice,{},()=>{});
        return {usage,note};
      }
      return {usage};
    };
    l.next=r.at(2);
    await r.tick(2);
    assert.equal(l.dwelling.current.id,choice);
    if (choice==="refill") assert.deepEqual(cups(l.dwelling),[100,0]);
    const end=l.dwelling.current.end-T;
    await r.tick(end);
    assert.equal(l.dwelling.last.status,"completed");
    assert.equal(l.dwelling.current,null);
    const wake=l.next;
    await r.enterWhileTyping();
    assert.ok((await r.use(end+1,change)).ok);
    await r.tick(end+1);
    assert.equal(views.length,2);
    const [fact]=views[1].facts.nearbyChanges;
    assert.ok(fact.via.includes(reason));
    assert.ok(views[1].facts.onMind.some(x=>x.wish===note));
    assert.equal(l.next,wake);
    assert.equal(l.dwelling.current,null);
    assert.equal(r.rows()[0].plan,null);
    assert.ok(!JSON.stringify([r.rows(),r.offers]).includes(note));
  }));

test("A saved gift produces a single Inspector explanation, without an internal receipt or private cue", async () => {
  const {rows}=await gift();
  assert.deepEqual(rows.map(x=>x.sense.ambient),[[{object:"tea",count:1,via:["delivery"]}]]);
  assert.doesNotMatch(JSON.stringify(rows),/handoff|association|otherCupMl/);
});

test("Drinking from the other cup is not a second gift; neither is another sip after a reboot", () =>
  withRoom(async r=>{
    const {l}=r;
    r.connect();
    assert.ok((await r.seat(0,"sofaInner","tea")).ok);
    await l.perform({action:"drink"},r.at(1));
    const end=l.dwelling.current.end-T;
    await r.tick(end);
    await r.enterWhileTyping();
    assert.ok((await r.use(end+1,"drink")).ok);
    assert.ok((await r.use(end+2,"refill")).ok);
    let cue;
    l.respond=view=>{ cue=view.association; return r.observe(view); };
    await r.turn(end+6);
    assert.deepEqual(r.calls[0].nearbyChanges.map(x=>[x.field,x.via]),
      [["otherCupMl",["delivery"]],["myCupMl",undefined]]);
    assert.match(cue,/对方杯中/);
    assert.doesNotMatch(cue,/自己杯中/);
    await r.reopen(end+7);
    r.l.next=T+end+100;
    r.at(end+8);
    r.connect();
    await r.enterWhileTyping();
    assert.ok((await r.use(end+9,"drink")).ok);
    await r.tick(end+15);
    assert.equal(r.calls.length,1);
    await r.turn(end+100);
    const [sip]=r.calls[1].nearbyChanges;
    assert.equal(sip.via,undefined);
    assert.deepEqual([sip.before,sip.after],[100,50]);
  }));

for (const serving of ["tea","dishes"]) for (const wait of ["before","after"])
  test("A saved "+serving+" handoff survives a long wait "+wait+" the first taste", () => withRoom(async r=>{
    const tea=serving==="tea";
    if (tea) {
      r.connect();
      assert.ok((await r.seat(0,"sofaInner","tea")).ok);
    } else {
      await r.l.perform({action:"cook"},T);
      await r.tick(r.l.dwelling.current.end-T);
      assert.deepEqual(plates(r.l.dwelling),[1,1]);
    }
    r.l.next=T+90000;
    // Waiting to consume the gift can span a restart. Waiting to talk about
    // an already seen sip requires a continuous shared scene, not a replay.
    await r.reopen(wait==="before"?86400:100);
    r.connect();
    await r.enterWhileTyping(async()=>{
      const n=r.now-T;
      assert.ok((await r.use(n+1,tea?"drink":"meal")).ok);
      await r.tick(86401);
      assert.equal(r.l.energy.meter(r.now).calls,0);
    });
    await r.turn(86401);
    const [seen]=r.calls;
    assert.deepEqual(seen.nearbyChanges.map(x=>[x.object,x.field,x.via]),
      [[serving,tea?"otherCupMl":"guestPlate",["delivery"]]]);
    const [row]=r.rows();
    assert.equal(row.trigger,"ambient");
    assert.deepEqual(row.sense.ambient,[{object:serving,count:1,via:["delivery"]}]);
  }));

for (const withdraw of [false,true])
  test("A second brew never inherits the gift; sharing interrupted: "+withdraw, () => withRoom(async r=>{
    r.connect();
    assert.ok((await r.seat(0,"sofaInner","tea")).ok);
    await r.enterWhileTyping(async()=>{
      for (const n of [1,2,3]) assert.ok((await r.use(n,"drink")).ok);
      if (withdraw) { r.view.share=false; r.page.sample(); }
      assert.ok((await r.use(4,"brew")).ok);
      if (withdraw) { r.view.share=true; r.page.sample(); }
    });
    await r.tick(9);
    if (withdraw) assert.deepEqual(r.calls,[]);
    else {
      assert.deepEqual(r.calls[0].nearbyChanges.map(x=>[x.before,x.after,x.via]),
        [[150,0,["delivery"]],[0,150,undefined]]);
      assert.deepEqual(r.rows()[0].sense.ambient,
        [{object:"tea",count:3,via:["delivery"]},{object:"tea",count:1}]);
    }
    assert.ok((await r.use(10,"drink")).ok);
    await r.tick(15);
    assert.equal(r.calls.length,withdraw?0:1);
    r.l.next=T+20;
    await r.turn(20);
    assert.deepEqual(r.calls.at(-1).nearbyChanges.map(x=>[x.before,x.after,x.count,x.via]),
      [[150,100,1,undefined]]);
  }));

for (const why of ["own tea","cancelled refill","already tasted privately","new serving","asleep","visitor busy","gone"])
  test("One sip does not prompt a response: "+why, () => withRoom(async r=>{
    const {l}=r;
    r.connect();
    if (why==="own tea" || why==="cancelled refill") assert.ok((await r.use(0,"brew")).ok);
    else assert.ok((await r.seat(0,"sofaInner","tea")).ok);
    if (why==="cancelled refill") {
      assert.ok((await r.use(1,"drink")).ok);
      await l.perform({action:"refill"},r.at(2));
      await cancel(r,3);
    }
    if (why==="already tasted privately") assert.ok((await r.use(1,"drink")).ok);
    if (why==="new serving") {
      for (const n of [1,2,3]) assert.ok((await r.use(n,"drink")).ok);
      assert.ok((await r.use(4,"brew")).ok);
    }
    if (why==="asleep") await l.perform({action:"sleep"},r.at(1));
    const n=6;
    l.next=T+n+120;
    r.at(n);
    await r.enterWhileTyping();
    const [before]=cups(l.dwelling);
    assert.ok((await r.use(n+1,"drink")).ok);
    if (why==="visitor busy") { r.view.busy=true; r.page.sample(); }
    if (why==="gone") r.page.leave();
    await r.tick(n+5);
    assert.equal(cups(l.dwelling)[0],before-50);
    assert.equal(l.energy.meter(r.now).calls,0);
    assert.equal(r.calls.length,0);
    assert.deepEqual(r.offers,[]);
  }));

for (const mode of ["related","released","unrelated","text only","previous day","unknown object"])
  test("The same sentence needs a live object reference, not a keyword: "+mode, () => withRoom(async r=>{
    const wish={text:"我还惦记那盏灯"};
    if (mode!=="text only") wish.target=({"unrelated":"curtain","unknown object":"unlisted"})[mode]??"lamp";
    await r.l.perform({action:"rest",wish},T);
    if (mode==="released") {
      const [id]=Object.keys(r.l.lingering);
      assert.ok(id);
      delete r.l.lingering[id];
    }
    const start=mode==="previous day"?90000:4;
    await r.reopen(start);
    r.l.next=T+start+900;
    r.connect();
    await r.enterWhileTyping();
    assert.ok((await r.use(start+1,"lamp_dim")).ok);
    await r.tick(start+6);
    assert.equal(r.calls.length,mode==="related"?1:0);
    if (mode==="related") {
      assert.deepEqual(r.calls[0].nearbyChanges[0].via,["concern"]);
      assert.ok(r.calls[0].onMind.some(x=>x.target==="lamp" && x.wish===wish.text));
      assert.ok(!JSON.stringify(r.rows()).includes(wish.text));
      await r.reopen(12);
      r.connect();
      await r.enterWhileTyping();
      assert.ok((await r.use(15,"lamp_bright")).ok);
      await r.tick(21);
      assert.equal(r.calls.length,1);
    }
  }));

for (const outcome of ["completed","cancelled","released","uncited","expired"])
  test("A remembered experience must actually have happened: "+outcome, () => withRoom(async r=>{
    const {l}=r;
    r.action="curtain_close";
    l.next=r.at(0);
    await r.turn(0);
    const end=l.dwelling.current.end-T;
    if (outcome==="cancelled") await cancel(r,1);
    else await r.tick(end);
    const note="那天屋里的影子让我印象很深。";
    let review;
    l.respond=view=>{ review=view.facts.review; return {usage,note:outcome==="uncited"?undefined:note}; };
    l.next=r.at(end+2);
    await r.tick(end+2);
    assert.equal(review.events[0].status,outcome==="cancelled"?"cancelled":"completed");
    if (outcome==="released") {
      assert.ok(l.retrospect.memories.some(x=>x.feeling===note));
      l.retrospect.memories=[];
    }
    let start=end+3;
    if (outcome==="expired") {
      const source=evidence(l).find(x=>x.kind==="experience" && x.target==="curtain");
      assert.ok(source?.until>r.now);
      start=source.until-T;
    }
    await r.reopen(start);
    r.l.next=T+start+900;
    r.action=undefined;
    r.connect();
    await r.enterWhileTyping();
    assert.ok((await r.use(start+1,"curtain_open")).ok);
    await r.tick(start+6);
    assert.equal(r.calls.length,outcome==="completed"?2:1);
    if (outcome==="completed") assert.deepEqual(r.rows()[0].sense.ambient[0].via,["experience"]);
    assert.ok(!JSON.stringify([r.rows(),r.offers]).includes(note));
  }));

test("A selected change narrows private recall; an ordinary group stays together even in a scheduled turn", () =>
  withRoom(async r=>{
    const {l}=r, views=[], wish="读完了再看看光线";
    await l.perform({action:"rest",wish:{text:wish,target:"lamp"}},T);
    l.respond=view=>{ views.push(view); return r.observe(view); };
    r.connect();
    await r.enterWhileTyping();
    assert.ok((await r.use(1,"lamp_dim")).ok);
    assert.ok((await r.use(2,"curtain_open")).ok);
    await r.turn(6);
    l.attention.notice("qq",()=>true);
    l.next=r.at(8);
    await r.turn(8);
    assert.ok((await r.use(9,"lamp_bright")).ok);
    l.next=r.at(10);
    await r.turn(10);
    assert.ok((await r.use(11,"lamp_dim")).ok);
    assert.ok((await r.use(12,"lamp_off")).ok);
    l.next=r.at(13);
    await r.turn(13);
    const [related,notice,single,group]=views;
    assert.deepEqual(related.facts.nearbyChanges.map(x=>x.object),["lamp","curtain"]);
    assert.match(related.association,/阅读灯.*2→1/);
    assert.doesNotMatch(related.association,/窗帘/);
    assert.equal(notice.facts.heard.qq,1);
    assert.equal(notice.association,undefined);
    assert.equal(single.association,undefined);
    assert.match(group.association,/阅读灯.*2→0/);
    assert.ok(views.every(view=>!view.association?.includes(wish) && !("association" in view.facts)));
  }));

for (const order of ["resident first","guest first","at the same time"])
  test("Two portions stay independent as people eat and clear: "+order, () => withRoom(async r=>{
    r.connect();
    await r.l.perform({action:"cook"},T);
    assert.equal((await r.use(2,"meal")).ok,false);
    const dinner=r.l.dwelling.current.end-T;
    await r.tick(dinner);
    assert.deepEqual(plates(r.l.dwelling),[1,1]);
    if (order==="guest first") assert.ok((await r.use(dinner+1,"meal")).ok);
    await r.l.perform({action:"meal"},r.at(dinner+2));
    const done=r.l.dwelling.current.end-T;
    if (order==="at the same time") assert.ok((await r.use(dinner+3,"meal")).ok);
    await r.tick(done);
    let n=done+1;
    if (order==="resident first") {
      await r.l.perform({action:"clear"},r.at(n));
      n=r.l.dwelling.current.end-T;
      await r.tick(n);
      await r.reopen(++n);
      assert.deepEqual(plates(r.l.dwelling),[1,0]);
      r.connect();
      await r.enterWhileTyping();
      assert.ok((await r.use(++n,"meal")).ok);
      n+=5;
      await r.turn(n);
      assert.deepEqual(r.calls[0].nearbyChanges[0].via,["delivery"]);
    }
    assert.equal(plates(r.l.dwelling)[0],2);
    assert.ok(!plates(r.l.dwelling).includes(1));
    assert.equal((await r.use(++n,"meal")).ok,false);
    assert.ok((await r.use(++n,"clear")).ok);
    assert.deepEqual(plates(r.l.dwelling),[0,0]);
    assert.ok((await r.use(++n,"cook")).ok);
  }));
