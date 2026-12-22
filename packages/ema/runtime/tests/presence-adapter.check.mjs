import test from "node:test";
import assert from "node:assert/strict";
import { T, withRoom } from "./presence-fixture.mjs";
import { adapter } from "./presence-adapter.mjs";
import { hd0Local } from "../../src/worlds/hd0-actions.ts";
const { LOCAL } = await import("../life/memory.mjs");

test("The local bit order remains pinned to the same finite SDK identifiers", () => {
  const order = ["sofa","bed","desk","stand","curtain_open","curtain_close","curtain_auto",
    "lamp_dim","lamp_bright","lamp_off",...["living","balcony","desk","shelf"].flatMap(
      pot => ["check","water","wipe"].map(action => action+"_"+pot))];
  assert.deepEqual(LOCAL,order);
  assert.deepEqual(hd0Local.map(x => x.id),order);
});

test("Turn adapter rejects mismatched targets and never grants skills merely from a visible visitor", () =>
  withRoom(async r => {
    const base = r.l.question(T);
    assert.ok(!base.contact && base.allowed.includes("cook"));
    const cook = target => adapter(() => ({action:"cook",seconds:180,target}))(base);
    assert.equal((await cook("plant.desk")).error,"format");
    assert.equal((await cook("stove")).plan.action,"cook");
    const state = {...base,event:"call",contact:"near",visitor:{seat:"away",activity:"free"},
      nearbySkills:["water_living"],touches:["hug"]};
    const reply = fields => adapter((q,wire,args) => {
      assert.ok(!wire.review);
      assert.match(args.messages[0].content_items[0].text,/water_living=/);
      return {action:"rest",seconds:180,focus:"listen",...fields};
    })(state);
    assert.equal((await reply({skill:"water_living",target:"plant.desk"})).error,"format");
    assert.equal((await reply({skill:"water_living",target:"plant.living"})).plan.skill,"water_living");
    assert.equal((await reply({skill:"hug"})).plan.touch,"hug");
    assert.ok(!("skill" in (await reply({skill:"game"})).plan));
    assert.ok(!("touch" in (await reply({skill:"hug",touch:"hug"})).plan));
    assert.ok(!("touch" in (await reply({skill:"hug",focus:"stay"})).plan));
  }));

test("Only a valid attached view and an unambiguous boolean can request keeping a photo", () =>
  withRoom(async r => {
    const state = {...r.l.question(T),event:"call",contact:"near"};
    const frame = {targets:["desk"],age:2,id:"a".repeat(24),marks:[],
      image:"data:image/jpeg;base64,"+"A".repeat(256)};
    const send = (eyeFrame,reply) => adapter((q,wire,args) => {
      const attached = args.messages[0].content_items.length === 2;
      assert.equal(args.uniConfig.system_prompt.includes("keepPhoto"),attached);
      assert.ok(!wire.eyeFrame && !wire.associationBook);
      return reply;
    })({...state,eyeFrame});
    const request = {action:"rest",focus:"stay",keepPhoto:true};
    assert.ok(!("keepPhoto" in await send(undefined,request)));
    assert.ok(!("keepPhoto" in await send({...frame,image:"invalid"},request)));
    const seen = await send(frame,request);
    assert.ok(seen.imageAccepted && seen.keepPhoto && seen.imageId === frame.id);
    assert.match(seen.imageProof,/^[a-f0-9]{64}$/);
    assert.ok(!("keepPhoto" in seen.plan));
    for (const raw of [{...request,keepPhoto:"true"},'{"keepPhoto":false,"action":"rest","keepPhoto":true}']) {
      const result = await send(frame,raw);
      assert.ok(result.imageAccepted && !("keepPhoto" in result));
    }
  }));

test("Real SDK projection preserves optional call and clock speech without writing either line", () =>
  withRoom(async r => {
    const {l} = r;
    await l.run_plan({action:"move",to:"sofaInner",seconds:180},T);
    const {revision} = l.habitat;
    let plan = {action:"attention",focus:"listen",hold:7,publicLine:"抬头看看云吧。"};
    l.brain = adapter(() => plan);
    const before = () => structuredClone([l.last_call,l.activity,l.next,l.habitat]);
    const snapshot = before();
    const packet = {revision,cue:"beside"};
    const receipt = await r.send(0,"call",packet,1);
    assert.equal(receipt.remark,plan.publicLine);
    assert.equal(receipt.focus,"listen");
    assert.equal(receipt.remaining,7000);
    assert.deepEqual(before(),snapshot);
    plan = {action:"read",seconds:180,to:"sofaInner",focus:"stay",publicLine:"窗外放晴了。"};
    assert.ok((await r.send(2,"near",packet)).ok);
    await l.decide(T+3,() => T+4);
    assert.equal((await r.send(5,"near",packet)).reason,"stale");
    const fresh = await r.send(5,"near",{cue:"beside"});
    assert.equal(fresh.remark,plan.publicLine);
    const turns = r.rows();
    assert.deepEqual(turns.slice(0,2).map(x => x.plan.focus),["stay","listen"]);
    assert.ok(turns.slice(0,2).every(x => x.plan.wantsSpeech));
    assert.doesNotMatch(JSON.stringify(turns),/窗外放晴|抬头看看/);
  },{reading:true}));

test("A private reflection is trimmed at the actor boundary and never offered during an arrival", () =>
  withRoom(async r => {
    const q = {...r.l.question(T),review:{events:[{id:3,action:"hug",status:"cancelled",ago:92}]}};
    const send = (state,feeling) => adapter((raw,wire) => {
      if (wire.event === "clock") assert.ok(wire.review.events.length);
      else assert.ok(!wire.review);
      return {action:"rest",seconds:180,review:{refs:[3],feeling}};
    })(state);
    const accepted = await send(q,"还想有个安静的片刻");
    assert.ok(accepted.reviewShown);
    assert.deepEqual(accepted.plan.review,{refs:[3],feeling:"还想有个安静的片刻"});
    assert.ok(!("feeling" in (await send(q,"offline-private")).plan.review));
    const visit = await send({...q,event:"arrival",contact:"arrival"},"offline-private");
    assert.ok(!visit.reviewShown && !("review" in visit.plan));
  }));
