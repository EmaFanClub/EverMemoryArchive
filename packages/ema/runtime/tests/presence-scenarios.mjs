// Integration fixtures shared with the room Inspector: decisions use the
// real adapter; the SDK stream, time, visitor and private sink are local doubles.
import assert from "node:assert/strict";
import { adapter } from "./presence-adapter.mjs";
import { withRoom } from "./presence-fixture.mjs";
const { idea } = await import("../life/course.mjs");
const { page } = await import("../life/memory.mjs");
const start = Date.parse("2026-12-18T13:19:00+08:00")/1000;

export function weaveScenario() {
  return withRoom(async r => {
    let plan, current;
    const calls = [];
    const decide = adapter((q,wire) => {
      calls.push(wire);
      return plan;
    },{actor:{context:'<ActorContext>{"dialogue":[{"visitor":"offline-private","self":"reader"}]}</ActorContext>'}});
    r.l.brain = r.brain = async q => current = await decide(q);
    const near = async (n,sky,ok=true,enabled=true) => {
      assert.equal((await r.near(n,enabled,sky ? {sky} : {})).ok,ok);
    };
    async function turn(n,sky,recalled,choice) {
      plan = {action:"rest",seconds:180,...choice};
      r.now = start+n;
      await r.l.decide(r.now);
      const wire = calls.at(-1);
      assert.ok(wire.weave && !wire.associationBook);
      assert.equal("sky" in wire.weave.cues,sky);
      assert.equal(wire.weave.recall.length,recalled);
      assert.ok(!JSON.stringify(wire.weave).includes("offline-private"));
      assert.ok(!("association" in current.plan) && !("publicLine" in current.plan));
    }

    r.l.dwelling.cups = [150,0];
    r.l.lingering = {w7:{kind:"wish",born:start-30,text:"留意傍晚的变化"}};
    await near(0,"preview",false);
    await near(0,"rain",false,false);
    await near(0,"snow");
    assert.equal(calls.length,0);
    assert.deepEqual(Object.keys(r.l.associations),[]);
    assert.ok(!r.l.question(start).associationBook);
    await turn(1,true,0,{association:{bind:["sky","peer","object:tea","wish:w7"],motif:"悄悄庆祝"},
      publicLine:"悄悄庆祝",focus:"stay"});
    assert.equal(r.l.errors,0);
    assert.equal(r.l.next,start+181);
    const entry = structuredClone(r.l.associations);
    assert.equal(entry.links.length,1);
    assert.equal(entry.links[0].weight,1);
    assert.deepEqual(entry.links[0].anchors,["weather/snow","person/companion","object/tea","memory/w7"]);
    assert.doesNotMatch(JSON.stringify(entry),/offline-private|留意傍晚的变化/);
    await r.reopen(181);
    assert.deepEqual(r.l.associations,entry);
    assert.equal(r.l.contact.sky,null);
    await near(181,"rain");
    await near(182); // Local weather permission revoked, not the earlier memory.
    assert.equal(r.l.contact.sky,null);
    await turn(183,false,1,{publicLine:"悄悄庆祝",focus:"stay"});
    assert.equal(r.l.errors,0);
    assert.equal(r.l.next,start+363);
    assert.equal(calls.length,2);
    assert.deepEqual(r.l.associations.links[0],{...entry.links[0],seen:start+183});
    const batch = r.batch(185);
    assert.equal(batch.rows[1].weave.change,"created");
    assert.equal(batch.rows[0].weave.recalled[0].id,1);
    assert.doesNotMatch(JSON.stringify(batch),/悄悄庆祝|留意傍晚的变化|offline-private|\/snow|\/companion|w7/);
    const saved = structuredClone(r.l.associations);
    await near(355,"snow");
    await turn(365,false,0,{association:{bind:["sky","object:tea"],motif:"候鸟归来"}});
    assert.equal(r.l.errors,0);
    assert.deepEqual(r.l.associations,saved);
    assert.equal(r.rows(366)[0].weave.change,"ignored");
    await near(550,"rain");
    await turn(551,true,0,{seconds:1,association:{bind:["sky","peer"],motif:"消息到了"}});
    assert.equal(r.l.errors,1);
    assert.deepEqual(r.l.associations,saved);
    assert.equal(calls.length,4);
    assert.ok(!r.rows(552)[0].weave);
    return batch;
  },{start});
}

const topics = ["晚霞的颜色","潮汐的颜色","午后小憩","早晨的云","纸上的鸟","晒过的信","纸灯笼","枕边细雨"];
const create = k => ({kind:"share",theme:topics[k]});
const attempt = id => ({id,choose:"try"});

export function courseScenario() {
  return withRoom(async r => {
    const calls = [];
    let plan;
    const decide = adapter((q,wire,args) => {
      assert.ok(!wire.courseFrame && !wire.associationBook && wire.allowed.includes(plan.action));
      if (wire.life?.outside) {
        assert.ok(wire.life.media?.length && (wire.life.thought || wire.life.opening));
        assert.match(args.uniConfig.system_prompt,/life\.media/);
        assert.doesNotMatch(args.messages[0].content_items[0].text,/courseFrame|outsideLine/);
      }
      return plan;
    });
    r.l.brain = r.brain = async q => {
      const answer = await decide(q);
      assert.ok(answer.lifeUpdate);
      calls.push(q.event);
      return answer;
    };
    async function signal(n,{op="near",idle=true,near=false,...other}={}) {
      const result = near ? await r.near(n,idle,{visitor:{seat:"sofa",activity:"sit"},localV2:1})
        : await r.send(n,op,op === "near" ? {cue:"room",ambient:idle} : other);
      assert.ok(result.ok,op+": "+result.reason);
      return result;
    }
    async function turn(n,fields) {
      plan = {action:"rest",seconds:1800,...fields};
      r.now = start+n;
      await r.l.decide(r.now);
      assert.equal(r.l.errors,0,"turn "+n);
    }
    async function pulse(n,fields,near=false,interrupt=false) {
      plan = {action:"attention",focus:"stay",...fields};
      await signal(n,{near});
      const pending=r.tick(n);
      if (interrupt) {
        while (!r.l.turn) await new Promise(resolve=>setImmediate(resolve));
        await signal(n+1,{near,idle:false});
      }
      await pending;
      return signal(n+1,{near,idle:!interrupt});
    }
    async function tick(n) {
      r.now = start+n;
      await r.l.tick(r.now,0);
    }

    for (const n of [0,7,14]) await signal(n);
    assert.equal(calls.length,0);
    await signal(15,{op:"gone"});
    assert.ok(!r.l.departed);
    await turn(20,{action:"music",seconds:1500,reach:create(0)});
    assert.equal(r.l.next,start+1520);
    assert.equal(r.l.dwelling.current.end,start+260);
    assert.equal(idea(r.l,start+22),1);
    assert.ok(!r.l.channel);
    await r.reopen(25);
    assert.equal(r.l.course.social.id,1);
    assert.ok(!r.l.contact.client);
    assert.equal(r.l.next,start+1520);

    // Busy -> idle during an ongoing activity: one choice, no automatic reply.
    for (const n of [30,37,44]) await signal(n,{idle:false});
    assert.ok(calls.length === 1 && !r.l.turn);
    await signal(45);
    const spoken = await pulse(52,{reach:attempt(1),publicLine:"有空聊一会儿吗？"});
    assert.equal(spoken.remark,"有空聊一会儿吗？");
    assert.equal(spoken.cue,"room");
    assert.ok(!r.l.course.social && r.l.course.last.result === "attempt");
    assert.equal(r.l.next,start+1520);
    assert.equal(r.l.dwelling.current.id,"music");
    await signal(54,{op:"spoken",id:spoken.id});
    assert.equal(r.l.course.last.result,"displayed");
    await signal(61); await signal(68);
    assert.equal(calls.length,2);
    await tick(260);
    assert.ok(!r.l.dwelling.current);

    await turn(1520,{reach:create(1)});
    await signal(1540);
    const waited = await pulse(1547,{reach:{id:2,choose:"wait"}});
    assert.ok(!waited.remark && r.l.course.social.id === 2);
    await r.reopen(1549);
    await signal(1800); await signal(1807);
    assert.ok(calls.length === 4 && !r.l.turn);
    await turn(3320,{reach:{id:2,choose:"drop"}});
    assert.ok(!idea(r.l,start+3320));
    await turn(5120,{reach:create(2)});
    await signal(5140);
    const obsolete = await pulse(5147,{reach:attempt(3),publicLine:"在忙吗？"},false,true);
    assert.ok(!obsolete.remark && r.l.course.social.id === 3);
    assert.equal(r.rows(5150)[0].status,"expired");
    await turn(6920,{reach:create(3)});
    await signal(6940,{near:true});
    const moved = await pulse(6947,{focus:"glance",skill:"sofa",reach:attempt(4)},true);
    assert.ok(moved.skill === "sofa" && !moved.touch && !moved.remark);
    assert.equal(r.l.next,start+8720);
    assert.equal(r.l.course.last.result,"attempt");
    await signal(6949,{op:"gone"});
    await turn(8720,{action:"brew",seconds:1200,after:"finish",reach:create(4)});
    assert.equal(r.l.next,start+8780);
    assert.equal(r.l.dwelling.current.end,start+8768);
    await tick(8768);

    // An in-memory, non-networked sink. Only an explicit, witnessed departure
    // can enable the route. Moving, opening and submitting take separate ticks.
    const posts = [], opened = [];
    const open = () => { opened.push(r.l.habitat.at); return true; };
    r.l.channel = Object.assign(async (_body,stamp,_invitation,proof) => {
      assert.equal(r.l.habitat.at,"desk");
      assert.equal(proof.choice.via,"computer");
      assert.ok(proof.taken < proof.opened);
      assert.deepEqual(opened,["desk"]);
      assert.ok(r.l.course.last.opened && r.l.course.last.phase === "submitting");
      posts.push(stamp);
      return true;
    },{open});
    const invitation = {reach:attempt(5),via:"computer",outsideLine:"早上好，今天顺利吗？"};
    await turn(8780,{seconds:600,...invitation});
    assert.ok(!r.l.pendingLine && !posts.length);
    await signal(8790); await signal(8791,{op:"gone"});
    assert.ok(!r.l.departed);
    await signal(8792,{op:"gone",depart:true});
    assert.equal(r.l.departed,start+8792);
    await turn(9380,invitation);
    assert.ok(r.l.pendingLine && !posts.length);
    assert.notEqual(r.l.habitat.at,"desk");
    await tick(9381);
    assert.ok(r.l.habitat.at !== "desk" && !opened.length && !posts.length);
    await tick(9383);
    assert.ok(r.l.habitat.at === "desk" && !opened.length && !posts.length);
    await tick(9384);
    assert.deepEqual(opened,["desk"]);
    assert.equal(posts.length,0);
    await tick(9390); await tick(9391);
    assert.ok(posts.length === 1 && r.l.course.last.result === "sent");
    await turn(11180,{reach:create(5)});
    await turn(12980,{reach:attempt(6),via:"phone",outsideLine:"今天好吗？"});
    assert.ok(!r.l.pendingLine && posts.length === 1);

    // Next day: a return before dispatch vetoes the proposal without fallback.
    r.l.departed = start+86000;
    await turn(96020,{reach:attempt(6),via:"phone",outsideLine:"现在方便说话吗？"});
    assert.ok(r.l.pendingLine);
    await tick(96021); await tick(96022);
    assert.ok(r.l.course.last.opened);
    await signal(96023);
    await tick(96030);
    assert.ok(!r.l.pendingLine && posts.length === 1 && r.l.course.last.result === "cancelled");

    // A lost receipt is not confirmation. Restart must not try again.
    await turn(97820,{reach:create(6)});
    r.l.departed = start+181900;
    const ambiguous = Object.assign(async (_body,stamp,_invitation,proof) => {
      assert.equal(proof.choice.via,"phone");
      posts.push(stamp);
      throw Error("offline timeout");
    },{open});
    r.l.channel = ambiguous;
    await turn(182500,{reach:attempt(7),via:"phone",outsideLine:"今天过得怎么样？"});
    assert.ok(r.l.pendingLine);
    await tick(182501); await tick(182502); await tick(182509);
    assert.ok(posts.length === 2 && r.l.course.last.result === "uncertain");
    await r.reopen(182510);
    r.l.channel = ambiguous;
    await tick(182511);
    assert.ok(!r.l.pendingLine && posts.length === 2 && r.l.lineAttempt === start+182509);
    const rows = [];
    for (;;) {
      const batch = page(r.l.home,start+182513,rows.at(-1)?.id ?? 0);
      rows.push(...batch.rows);
      if (!batch.more) break;
      assert.ok(batch.rows.length);
    }
    assert.equal(rows.length,calls.length);
    assert.doesNotMatch(JSON.stringify(rows),/颜色|早上好|聊一会|private|潮汐/);
    assert.ok(rows.at(-2).displayed && rows.at(-2).course.change === "attempt");
    assert.deepEqual(new Set(rows.flatMap(row => row.course?.delivery ?? [])),
      new Set(["sent","cancelled","uncertain"]));
    return rows;
  },{start});
}
