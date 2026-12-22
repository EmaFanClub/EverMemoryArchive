import test from "node:test";
import assert from "node:assert/strict";
import { T, withRoom } from "./presence-fixture.mjs";
import { adapter } from "./presence-adapter.mjs";
import { hd0Local } from "../../src/worlds/hd0-actions.ts";
const { LOCAL } = await import("../life/memory.mjs");
const { dispatch, company, okToSend } = await import("../life/course.mjs");
const noon=Date.parse("2026-06-18T12:00:00+08:00")/1000;

test("an ordinary clock turn can originate contact; offering the device is neither an invitation nor a send", () =>
  withRoom(async r => {
    const events=[], seen=[];
    let choice;
    r.l.channel=Object.assign(async()=>{events.push("post");return true},
      {open:async()=>{events.push("open");return true}});
    r.l.brain=adapter((q,wire,args)=>{
      assert.equal(q.event,"clock");
      assert.ok(!q.contactRequest && !wire.contactRequest && !wire.life.thought);
      if(wire.life.outside) {
        assert.ok(wire.life.opening);
        assert.match(args.uniConfig.system_prompt,/life\.media/);
        assert.doesNotMatch(args.uniConfig.system_prompt,/不要对外发布。/);
      }
      seen.push(wire.life.media?.map(m=>m.via)??[]);
      return {action:"rest",seconds:300,...choice};
    });
    const decide=async(n,fields)=>{
      choice=fields;
      await r.l.decide(r.now=noon+n);
      assert.equal(r.l.errors,0);
      return r.rows(n)[0].course;
    };
    assert.ok((await r.near(0)).ok);
    assert.ok((await r.send(1,"gone",{depart:true})).ok);
    const send={reach:{choose:"try"},via:"phone",outsideLine:"最近还好吗？"};
    await decide(300,send); // 299s
    const quiet=await decide(301);
    assert.equal(quiet.change,"none");
    assert.deepEqual(quiet.media,["phone","computer"]);
    const blocked=await decide(601,{...send,outsideLine:"这是我的私聊"});
    assert.equal(blocked.change,"unavailable");
    assert.equal(blocked.channel,"outside");
    assert.ok(!r.l.lineAttempt && !r.l.pendingLine && !r.l.lastOpportunity && !r.l.lastInvited);
    assert.equal((await decide(901,send)).change,"attempt");
    assert.deepEqual(events,[]);
    for(const n of [902,904,910,911])await dispatch(r.l,r.now=noon+n);
    assert.equal(r.rows(911)[0].course.delivery,"sent");
    assert.deepEqual(events,["open","post"]);
    await decide(1201,send);
    assert.deepEqual(seen,[[],quiet.media,quiet.media,quiet.media,[]]);
    assert.ok(!r.l.pendingLine);
    assert.doesNotMatch(JSON.stringify(r.rows(1201)),/我的私聊|最近还好吗|outsideLine/);
  },{start:noon}));

test("an independent route does not turn an unknown presence into a departure or a request",() =>
  withRoom(async r=>{
    const channel=Object.assign(()=>assert.fail("no post"),{open:()=>true});
    r.l.channel=channel;
    await r.near(0);
    await r.send(1,"gone");
    assert.equal(company(r.l,noon+600),"unknown");
    assert.ok(!okToSend(r.l,noon+600));
    await r.near(601);
    await r.send(602,"gone",{depart:true});
    const n=602+2*86400, at=noon+n;
    await r.reopen(n);
    r.l.channel=channel;
    assert.equal(company(r.l,at),"unknown");
    assert.ok(!okToSend(r.l,at));
    channel.anytime=true;
    channel.ready=()=>false;
    assert.ok(!okToSend(r.l,at) && !r.l.lineAttempt);
    channel.ready=()=>true;
    assert.ok(okToSend(r.l,at));
    assert.ok(okToSend(r.l,at+11*3600));
    r.l.brain=adapter((q,wire)=>{
      assert.ok(!wire.contactRequest && wire.life.outside);
      assert.equal(wire.life.company,"unknown");
      return {action:"rest",seconds:300,reach:{choose:"try"},via:"computer",outsideLine:"今天还好吗？"};
    });
    await r.l.decide(at);
    assert.equal(r.l.pendingLine?.via,"computer");
    assert.ok((await r.near(n+1)).ok);
    await dispatch(r.l,at+10);
    assert.equal(r.l.course.last.result,"cancelled");
    await r.reopen(n+12);
    r.l.channel=channel;
    assert.ok(!r.l.pendingLine && !okToSend(r.l,at+14));
  },{start:noon}));

test("room attention, opt-in outreach and private sight never substitute for each other", () =>
  withRoom(async r=>{
    const {attach}=await import("../life/course.mjs");
    const channel=Object.assign(()=>assert.fail("no post"),{open:()=>true,anytime:true});
    r.l.channel=channel;
    await r.near(0);
    const q=r.l.question(noon);
    attach(r.l,q,noon,7,true);
    const act={action:"rest",seconds:300};
    const decide=(extra={},choice=act)=>adapter(()=>choice)({...q,...extra});
    const local=(await decide({},{...act,reach:{kind:"share",theme:"风筝"}})).lifeUpdate.course;
    assert.ok(local.social);
    const frame={...q.courseFrame,prior:local};
    const say={...act,reach:{id:local.social.id,choose:"try"},focus:"listen",publicLine:"要一起坐会吗？"};
    const spoken=await decide({courseFrame:frame},say);
    assert.equal(spoken.lifeUpdate.audit.channel,"voice");
    assert.ok(!spoken.lifeUpdate.external);
    assert.ok(!(await decide({courseFrame:frame},{...say,via:"phone",outsideLine:"最近好吗？"})).lifeUpdate.external);
    const view={targets:["desk"],age:2,id:"a".repeat(24),marks:[]};
    const check=eyeFrame=>adapter(()=>assert.fail("projection only"),{checking:true})({...q,eyeFrame});
    const offered=await check(view);
    assert.ok(offered.visionOffered && offered.mediaCount===2);
    const seen=await check({...view,image:"data:image/jpeg;base64,"+"A".repeat(256)});
    assert.ok(seen.imageAttached && seen.mediaCount===0);
    for(const event of ["call","arrival"])assert.ok(!(await decide({event})).lifeUpdate?.external);
    assert.equal((await decide({window:true})).lifeUpdate?.audit.media,undefined);
    assert.equal(r.l.lineAttempt,0);
  },{start:noon}));

test("a same-room night decision can choose the phone without a second local utterance or a new wake",() =>
  withRoom(async r=>{
    const start=r.now, events=[];
    r.l.channel=Object.assign(()=>{events.push("ack");return true},
      {anytime:true,open:()=>{events.push("open");return true}});
    assert.ok((await r.near(0)).ok);
    r.l.brain=adapter((q,wire)=>{
      assert.equal(wire.life.company,"near");
      assert.ok(wire.life.outside && !wire.contactRequest);
      events.push("decide");
      return {action:"rest",seconds:600,via:"phone",reach:{choose:"try"},outsideLine:"好梦呀。"};
    });
    await r.l.decide(r.now=start+1);
    assert.equal(r.l.pendingLine?.via,"phone");
    const next=r.l.next;
    for(const n of [2,4,10,11])await dispatch(r.l,r.now=start+n);
    assert.equal(r.l.next,next);
    assert.deepEqual(events,["decide","open","ack"]);
    assert.ok(!r.l.contact.effect?.remark && !r.l.departed);
    assert.equal(r.rows(11)[0].course.delivery,"sent");
    assert.ok(!okToSend(r.l,start+4200)); // different date, still inside 24 hours
  },{start:noon+11*3600}));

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
