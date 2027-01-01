import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fixture, fixtureHome, save } from "./fixture.mjs";
import { withRoom } from "./presence-fixture.mjs";
import { pageFor, visitorView } from "./presence-page.mjs";
import { pairedActor } from "../../ema-world-room/runtime/tests/paired-fixture.mjs";
import { digest } from "../resident/io.ts";
import { outsideText, privateChannel, postOnce, routeFor } from "../../ema-world-qqbot/src/delivery.ts";
const { Journal, page }=await import("../resident/journal.mjs");
const noon=Date.parse("2026-06-18T12:00:00+08:00")/1000;
test("ordinary conversation survives the final post boundary; routes, numbers and secrets do not", async()=>{
  const target={channel:"fixture",pin:"bound"},posted=[];
  const long="今天收拾书架时又翻到那本一起读过的书，书签还夹在你说最好玩的那一页。我想等你忙完，再和你聊聊那一段后来发生了什么。";
  const allowed=["嗯","🎶",long,"有空聊天吗？","今天天气真好，想听歌吗？","一起听这首吧 🎶♪","2页","读了2页，想聊聊～",
    "我想在家看电影。","附近的房间里传来琴声。","在 QQ 上聊聊吗？","我想私聊。","我在门口","忘记密码了。"];
  for(const [expected,lines] of [
    [true,allowed],
    [false,["A123","联系我 １２３ ４５６","验证码：35","@Alice","密码是秘密","密钥 abc","微信号 alice",
      "家里的地址是杏花园","松林街１２号","私聊原文是风铃","账 号 ａｌｉｃｅ","订单号 AB",
      "example.com","https://test.invalid","换\n行","   ","","　\u00a0","\u200b",long+"验证码：35"]]
  ])for(const text of lines){
    assert.equal(outsideText(text),expected,text);
    assert.deepEqual(await postOnce(target,target,text,noon,noon,async body=>{
      posted.push(body.content);return {ok:true,channelId:target.channel,result:{id:"ack"}};
    }),expected?{status:"sent",id:"ack"}:{status:"cancelled"},text);
  }
  assert.deepEqual(posted,allowed);
});

const channelId="qqbot:group:fixture",id="reader",appId="42";
const cfg={world:{bindings:{qqbot:id},qqbot:{observer_groups:["77"],observer_group_map:{fixture:"77"}}},
  activities:{personas:{reader:{world:"qqbot",channel_id:channelId,allow_route_drift:false,initiative:"outgoing"}}}};
const live={configured:true,gatewayState:"ready",defaultPersona:id,appId,proactiveGroupPermissions:[]};
const pin=routeFor(appId,id,cfg,live).pin;
const usage={cache_read:0,cache_write:80,output:9};
const receipt={ok:true,channelId,result:{id:"receipt"}};

test("a device ACK must explicitly confirm one message in the original channel",async()=>{
  const target=routeFor(appId,id,cfg,live);
  for(const bad of [{channelId:undefined},{blocked:true},{uncertain:true},{success:false},
    {messageIds:["a","b"],sentCount:2},{messageIds:["a","b"],sentCount:1}]){
    const send=async()=>({...receipt,...bad});
    assert.deepEqual(await postOnce(target,target,"午安",noon,noon,send),{status:"uncertain"});
  }
});

test("a grant and an outgoing preference are distinct from a live device opportunity",async t=>{
  const profile=structuredClone(cfg);
  delete profile.activities.personas.reader.initiative;
  const grant={actor:id,pin};
  const channel=privateChannel(appId,id,()=>grant,()=>profile,assert.fail);
  assert.equal(channel.audience().outgoing,false);
  assert.equal(privateChannel(appId,id,()=>null,()=>cfg,assert.fail),null);
  let now=noon;
  const l=await fixture({now,clock:()=>now});
  try {
    l.channel=channel;
    const offered=at=>channel.offers(l,at).map(o=>{
      assert.match(o.label,/（限一条）：$/);
      return o.via;
    });
    assert.deepEqual(offered(noon),[]);
    const state={l,get now(){return now;},view:{...visitorView(),place:{kind:"same"}}};
    const guest=await pairedActor(t,state,{lifeLink:true,objects:true});
    await guest.update();
    await guest.disconnect();
    now+=600;
    assert.deepEqual(offered(now),[],"disconnect is not a confirmed departure");
    const privatePage=await pairedActor(t,state,{lifeLink:false,objects:true});
    await privatePage.update();
    await privatePage.leave();
    assert.deepEqual(offered(now+300),[],"private activity cannot authorize QQ");
    await privatePage.disconnect();
    const back=await pairedActor(t,state,{lifeLink:true,objects:true});
    await back.update();
    const left=++now,both=["phone","computer"];
    await back.leave();
    assert.deepEqual(offered(left+299),[]);
    assert.deepEqual(offered(left+300),both);
    assert.deepEqual(offered(noon+10*3600),[]); // 22:00 UTC+8
    assert.deepEqual(offered(noon+21*3600),both); // 09:00 next day
    assert.deepEqual(offered(left+86400),[]);
    l.lineAttempt=left+300-86399;
    assert.deepEqual(offered(left+300),[]);
    assert.deepEqual(offered(left+301),both);
    assert.equal(routeFor(appId,id,cfg,{...live,proactiveGroupPermissions:[{channelId,status:"denied"}]}),undefined);
  } finally {await l.close();}
});

test("answering a call does not lift busy for QQ, even after a long silence",()=>withRoom(async r=>{
  const offers=[];
  r.l.channel=privateChannel(appId,id,()=>({actor:id,pin,anytime:true}),()=>cfg,assert.fail);
  r.l.respond=({recipient})=>{ offers.push(!!recipient); return {speech:"我在。",usage}; };
  Object.assign(r.view,{busy:true,listening:false});
  r.connect().update();
  r.page.call("在吗？");
  await r.tick(1);
  await r.l.decide(r.at(2));
  await r.l.decide(r.at(900));
  assert.deepEqual(offers,[false,false,false]);
  r.view.busy=false;
  r.page.update();
  await r.l.decide(r.at(901));
  assert.deepEqual(offers,[false,false,false,true]);
  assert.deepEqual(r.page.offers.map(o=>[o.kind,o.text]),[["say","我在。"]]);
},{start:noon}));

for (const phase of ["opening","submitting"]) test("old "+phase+" checkpoint is evidence, never a send queue",async t=>{
  let now=noon;
  const observe=t.mock.fn(()=>{throw Error("no work expected")});
  const clock=()=>now;
  const home=fixtureHome(),journal=new Journal(home,now);
  const old={next:now+600,activity:"resting",habitat:{at:"desk",revision:1,hand:null}};
  journal.begin(old,now);
  const courseTurn=journal.key;
  journal.openDevice({via:"phone",started:now});
  journal.finish(old,now,"ok");
  save(join(home,"resume.json"),{next:old.next,courseTurn,course:{scope:digest(home),
    last:{via:"phone",result:"attempt",phase},social:{born:now,theme:"还想着下次见面"}}});
  const resident=await fixture({home,now:++now,clock,observe});
  try {
    await resident.tick(++now);
    assert.equal(resident.delivery,null);
    assert.equal(observe.mock.callCount(),0);
    assert.equal(page(home,now).rows[0].outbound.delivery,phase==="submitting"?"uncertain":"cancelled");
    const restored=resident.lease.read();
    assert.equal(restored.course,undefined);
    assert.equal(restored.courseTurn,undefined);
    assert.equal(Object.values(restored.lingering)[0].text,"还想着下次见面");
  } finally { await resident.close(); }
});

for (const [expected,cases] of Object.entries({
  sent:["phone","both","withdrawn-caption","failed-caption","computer","second-selection","archive-failure"],
  uncertain:["lost-ack","wrong-channel","wrong-world","empty-id"],
  cancelled:["revoked","restart","blocked","busy","already-answered","during-open","before-post",
    "lost-proof","expired","late-sense","occupied","route-drift"],
  retired:["during-observation","after-selection","grant-lost-at-commit"],
  noDraft:["silent","no-choice","bad-id","no-grant","task-lost"],
})) {
  for(const scenario of cases) test("only a committed device request and its own ACK count: "+scenario,async t=>{
    let now=noon,posts=0,checks=0;
    const acks=[];
    function incoming() {
      l.input("fresh","queued");
      l.input("fresh","done");
    }
    const clock=()=>now;
    t.mock.method(Date,"now",()=>now*1000);
    const via=scenario==="computer"?"computer":"phone";
    const profile=structuredClone(cfg),secret="只在心里记下的雨声";
    let grant=scenario==="no-grant"?null:{actor:id,pin,anytime:true};
    const present=["phone","both","withdrawn-caption","failed-caption"].includes(scenario), local="我先回一条消息。";
    let guest;
    const speech=scenario==="phone"?"我想在家看电影。":"想和你去看看潮汐。";
    const route=privateChannel(appId,id,()=>grant,()=>profile,async (path,init,owner)=>{
      assert.equal(owner,undefined);
      if (init.method==="GET") {
        assert.equal(path,"/world/qqbot/status");
        checks++;
        if (scenario==="during-open" && checks===1 || scenario==="before-post" && checks===2) incoming();
        // A previously observed proof cannot outlive a change in the World
        // while the gateway is returning its final status.
        if (scenario==="lost-proof" && checks===2) l.habitat.revision++;
        if (scenario==="expired" && checks===2) now=noon+30;
        if (scenario==="occupied" && checks===2)
          pageFor(l,{view:{...visitorView(),place:{kind:"same"},busy:true}}).update();
        return live;
      }
      posts++;
      assert.equal(path,"/world/qqbot/actions/message.post");
      assert.equal(init.method,"POST");
      assert.deepEqual(JSON.parse(init.body),{channelId,content:speech,proactive:true});
      if (scenario==="lost-ack") throw Error("dropped");
      if (scenario==="blocked") return {blocked:true,ok:false};
      if (scenario==="wrong-channel") return {...receipt,channelId:"other"};
      if (scenario==="wrong-world") return {...receipt,world:"other"};
      if (scenario==="computer") return {ok:true,channelId,world:"qqbot",messageIds:["receipt"],sentCount:1};
      if (scenario==="empty-id") return {...receipt,result:{id:" "}};
      return receipt;
    },()=>{
      if (scenario==="route-drift") profile.activities.personas.reader.allow_route_drift=true;
      return (ok,at,receipt)=>{
        acks.push(receipt);
        if (scenario==="archive-failure") throw Error("disk");
      };
    });
    const observe=t.mock.fn(async view=>{
      const {event,facts,room}=view;
      if (scenario==="phone") assert.deepEqual(facts.review.events,[{action:"lamp_dim",status:"completed",ago:0}]);
      assert.equal(event,present?"arrival":"clock");
      assert.ok(facts.habitat);
      const target=view.recipient?.targets.find(t=>t.label.includes(via==="phone"?"手机":"电脑"));
      const post=text=>target.post([text],()=>{});
      assert.equal(!!target,scenario!=="no-grant");
      assert.ok(!("offers" in view));
      if (scenario==="bad-id") {
        assert.equal((await room("qq.phone",{},()=>{})).stage,"rejected");
      } else if (scenario==="during-observation") {
        const before=await room("inspect",{},()=>{});
        incoming();
        assert.deepEqual(post(speech),{stage:"rejected",reason:"unavailable"});
        assert.deepEqual(await room("inspect",{},()=>{}),before);
      } else if (present) {
        assert.ok((await room("inspect",{object:"visitor"},()=>{})).verbs.includes("glance"));
        assert.ok(facts.onMind.some(x=>x.wish===secret));
        if (scenario==="both") {
          // The lamp changed after the offer. It expires the household view,
          // not the original phone opportunity or its eventual device proof.
          assert.ok((await guest.use({skill:"lamp_dim",
            revision:l.habitat.revision,serial:l.dwelling.rev})).ok);
          assert.deepEqual(await room("inspect",{},()=>{}),{stage:"rejected",reason:"expired"});
        }
        assert.deepEqual(post("密钥 abc"),{stage:"rejected",reason:"message"});
        assert.ok(route.accepts(secret));
        assert.deepEqual(post(secret),{stage:"rejected",reason:"message"});
        if (scenario==="phone") {
          assert.deepEqual(target.post([speech,speech],()=>{}),{stage:"rejected",reason:"message"});
          assert.throws(()=>target.post([speech],()=>{throw Error("expired");}),/expired/);
          assert.equal(l.turn.pending,undefined);
        }
        assert.deepEqual(post(speech),{stage:"queued"});
      } else if (!["no-choice","no-grant"].includes(scenario)) post(scenario==="silent"?"":speech);
      if (scenario==="after-selection") incoming();
      if (scenario==="grant-lost-at-commit") grant=null;
      if (scenario==="task-lost") throw Error("SSE lost before commit");
      if (scenario==="second-selection") assert.equal(post(speech).stage,"rejected");
      if (scenario==="withdrawn-caption") {
        guest.view.listening=false;
        guest.update();
        guest.view.listening=true;
        guest.update();
      }
      return {speech:present && scenario!=="phone"?local:"",usage};
    });
    let l;
    t.after(()=>l?.close());
    async function open() {
      await l?.close();
      l=await fixture({home:l?.home,now,clock,observe});
      l.channel=route;
    }
    await open();
    if (scenario==="phone") {
      await l.perform({action:"lamp_dim"},now);
      assert.ok(l.advance_world(now=l.dwelling.current.end,0));
    }
    if (present) {
      l.lingering={w1:{kind:"wish",born:noon-1,text:secret}};
      guest=pageFor(l,{present:()=>scenario!=="failed-caption"});
      guest.view.actions=["glance"];
      guest.update();
    }
    await l.decide(now,clock);
    assert.equal(posts,0);
    if (present) {
      await guest.flush();
      const rendered=scenario==="both" || scenario==="failed-caption";
      assert.deepEqual(guest.offers.map(o=>[o.kind,o.text]),rendered?[["say",local]]:[]);
      assert.ok(!JSON.stringify(guest.offers).includes(speech));
    }
    if (scenario!=="task-lost") assert.equal(l.errors,0);
    assert.ok(!JSON.stringify(l.lease.read()).includes(speech));
    assert.ok(!JSON.stringify(l.view).includes(speech));
    if (expected==="retired") {
      assert.equal(l.delivery,null);
      assert.ok(l.next>now);
      assert.equal(page(l.home,now).rows[0].status,scenario==="during-observation"?"ok":"expired");
      return;
    }
    if (expected==="noDraft") {
      assert.equal(l.lease.read().outbound,null);
      assert.ok(!l.delivery);
      assert.ok(!l.lineAttempt);
      return;
    }
    assert.ok(l.delivery);
    for(const [elapsed,phase] of [[0,"opening"],[1,"opening"],[2,"active"]]) {
      if (elapsed) await l.tick(now+=elapsed);
      assert.equal(l.view.display.home.device.phase,phase);
    }
    if (scenario==="computer") assert.equal(l.habitat.at,"desk");
    await l.tick(++now);
    assert.equal(posts,0);
    if (scenario==="revoked") grant=null;
    if (scenario==="busy") l.input("fresh","queued");
    if (scenario==="already-answered") incoming();
    if (scenario==="restart") await open();
    if (scenario==="late-sense") {
      const send=l.scene.send;
      t.mock.method(l.scene,"send",async(input,at)=>{
        const reply=await send(input,at);
        now=noon+31;
        return reply;
      },{times:1});
    }
    await l.tick(++now);
    if (scenario==="late-sense") assert.equal(checks,1);
    // A cancelled draft or an observed post cannot block the next reply.
    assert.ok(l.view.media.includes("phone"));
    if (scenario==="already-answered" || scenario==="during-open" || scenario==="before-post")
      assert.equal(l.view.display.home.device,undefined);
    if (scenario==="archive-failure") await open();
    await l.tick(now+=45);
    const attempted=expected==="sent" || expected==="uncertain";
    assert.equal(posts,Number(attempted || scenario==="blocked"));
    assert.deepEqual(acks,expected==="sent"?["receipt"]:[]);
    assert.equal(observe.mock.callCount(),1);
    assert.equal(!!l.lineAttempt,attempted);
    assert.equal(l.lease.read().outbound,null);
    const [row]=page(l.home,now).rows;
    if (present) {
      assert.equal(row.displayed,scenario==="both"?noon:undefined);
      assert.equal(row.shown,undefined);
    }
    assert.equal(row.outbound.delivery,expected);
    assert.ok(row.outbound.started<row.outbound.taken);
    if (scenario!=="during-open") assert.ok(row.outbound.taken<row.outbound.opened);
    assert.ok(!JSON.stringify(row).includes(speech));
    assert.ok(!JSON.stringify(row).includes(secret));
    assert.equal(l.delivery,null);
    if (scenario==="phone") {
      const reviews=[];
      l.respond=({facts})=>{reviews.push(facts.review);return {usage};};
      await l.tick(now=l.next);
      assert.deepEqual(reviews,[undefined]);
      assert.equal(posts,1);
    }
  });
}

test("the first eligible retry after backoff can still choose a QQ device",async()=>{
  let now=noon;
  const offers=[];
  const l=await fixture({now,clock:()=>now,observe:({recipient})=>{
    offers.push(recipient?.targets.length??0);
    if (offers.length===1) return {error:"stream"};
    recipient?.targets[0].post(["午安"],()=>{});
    return {usage};
  }});
  try {
    l.channel=privateChannel(appId,id,()=>({actor:id,pin,anytime:true}),()=>cfg,assert.fail);
    await l.decide(now);
    await l.tick(now=noon+299);
    assert.deepEqual(offers,[2]);
    await l.tick(++now);
    assert.deepEqual(offers,[2,2]);
    assert.ok(l.delivery);
  } finally {await l.close();}
});
