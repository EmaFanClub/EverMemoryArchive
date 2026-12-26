import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fixture } from "./fixture.mjs";
import { hd0Local } from "../../src/worlds/hd0-actions.ts";
import { outsideText, privateChannel, postOnce, routeFor } from "../../../use-ema/src/services/qq-delivery.mjs";
const { LOCAL, page }=await import("../actor/memory.mjs");
const noon=Date.parse("2026-06-18T12:00:00+08:00")/1000;
test("ordinary conversation survives the final post boundary; routes, numbers and secrets do not", async()=>{
  const target={channel:"fixture",pin:"bound"},posted=[];
  for(const [expected,lines] of [
    [true,["有空聊天吗？","今天天气真好，想听歌吗？","一起听这首吧 🎶♪","2页","读了2页，想聊聊～"]],
    [false,["A123","联系我 １２３ ４５６","验证码：35","@Alice","我在门口","私聊原文","微信号","example.com","https://test.invalid","换\n行","   "]]
  ])for(const text of lines){
    assert.equal(outsideText(text),expected,text);
    assert.equal(await postOnce(target,target,text,noon,noon,async body=>{
      posted.push(body.content);return {ok:true,channelId:target.channel,result:{id:"ack"}};
    }),expected,text);
  }
  assert.equal(posted.length,5);
});

test("The local bit order remains pinned to the same finite SDK identifiers", () => {
  const order = ["sofa","bed","desk","stand","curtain_open","curtain_close","curtain_auto",
    "lamp_dim","lamp_bright","lamp_off",...["living","balcony","desk","shelf"].flatMap(
      pot => ["check","water","wipe"].map(action => action+"_"+pot))];
  assert.deepEqual(LOCAL,order);
  assert.deepEqual(hd0Local.map(x => x.id),order);
});

const channelId="qqbot:group:fixture",id="reader";
const cfg={world:{bindings:{qqbot:id},qqbot:{app_id:"42",default_persona:id,
  observer_groups:["77"],observer_group_map:{fixture:"77"}}},
  activities:{personas:{reader:{world:"qqbot",channel_id:channelId,allow_route_drift:false,initiative:"outgoing"}}}};
const live={configured:true,gatewayState:"ready",defaultPersona:id,appId:"42",proactiveGroupPermissions:[]};

for (const phase of ["opening","submitting"]) test("old "+phase+" checkpoint is evidence, never a send queue",async()=>{
  let calls=0, now=noon;
  const observe=()=>{calls++;throw Error("no work expected")};
  const clock=()=>now;
  let actor=await fixture({now,clock,observe});
  const {home,store,scope}=actor;
  actor.next=now+600;
  actor.journal.begin(actor,now);
  const key=actor.journal.key;
  actor.journal.openDevice({via:"phone",started:now});
  actor.journal.finish(actor,now,"ok");
  await actor.close();
  const read=()=>JSON.parse(readFileSync(store,"utf8"));
  const old={...read(),courseTurn:key,course:{scope,last:{via:"phone",result:"attempt",phase},
    social:{born:now,theme:"还想着下次见面"}}};
  delete old.outbound;
  writeFileSync(store,JSON.stringify(old));
  actor=await fixture({home,now:++now,clock,observe});
  try {
    await actor.tick(++now);
    assert.equal(actor.delivery,null);
    assert.equal(calls,0);
    assert.equal(page(home,now).rows[0].outbound.delivery,phase==="submitting"?"uncertain":"cancelled");
    assert.equal(read().course,undefined);
    assert.equal(read().courseTurn,undefined);
    assert.equal(Object.values(read().lingering)[0].text,"还想着下次见面");
  } finally { await actor.close(); }
});

for(const scenario of ["phone","computer","revoked","already-posted","task-lost","silent","no-choice","no-grant","bad-id","restart","lost-ack","blocked","busy","during-observation","already-answered","during-open","before-post"]){
  test("only a committed device request and its own ACK count: "+scenario,async t=>{
    let now=noon,posts=0,acks=0,calls=0,checks=0;
    function incoming() {
      l.input("fresh","queued");
      l.input("fresh","done");
    }
    const clock=()=>now;
    t.mock.method(Date,"now",()=>now*1000);
    const via=scenario==="computer"?"computer":"phone";
    let grant=scenario==="no-grant"?null:{actor:id,pin:routeFor(id,cfg,live).pin,anytime:true};
    const speech="想和你去看看潮汐。";
    const route=privateChannel(id,()=>grant,()=>cfg,async (method,path,body)=>{
      if (method==="GET") {
        checks++;
        if (scenario==="during-open" && checks===1 || scenario==="before-post" && checks===2) incoming();
        return live;
      }
      posts++;
      assert.equal(path,"actions/message.post");
      assert.deepEqual(body,{channelId,content:speech,proactive:true});
      if (scenario==="lost-ack") throw Error("dropped");
      if (scenario==="blocked") return {blocked:true,ok:false};
      return {ok:true,channelId,result:{id:"receipt"}};
    },()=>()=>acks++);
    const observe=async ({event,offers,outgoing,facts,act})=>{
      calls++;
      if (scenario==="during-observation") incoming();
      assert.equal(event,"clock");
      if (scenario==="no-grant") {
        assert.ok(!offers.some(o=>o.id.startsWith("qq.")));
        assert.ok(!outgoing && facts);
      } else {
        assert.ok(outgoing && !facts);
        assert.ok(offers.some(o=>o.id==="qq."+via));
      }
      const choice=scenario==="bad-id"?"qq.other":"qq."+via;
      if (!["no-choice","no-grant"].includes(scenario)) await act(choice,scenario==="silent"?"":speech);
      if (scenario==="task-lost") throw Error("SSE lost before commit");
      return {speech,postAttempted:scenario==="already-posted",usage:{cache_read:0,cache_write:80,output:9}};
    };
    let l=await fixture({now,clock,observe});
    const state=()=>JSON.parse(readFileSync(l.store,"utf8"));
    try {
      l.channel=route;
      await l.decide(now);
      assert.equal(posts,0);
      assert.ok(!JSON.stringify(state()).includes(speech));
      assert.ok(!JSON.stringify(l.view).includes(speech));
      if (scenario==="during-observation") {
        assert.equal(l.delivery,null);
        assert.equal(l.errors,0);
        assert.ok(l.next>now);
        assert.equal(page(l.home,now).rows[0].status,"expired");
        return;
      }
      if (["silent","no-choice","bad-id","no-grant","already-posted","task-lost"].includes(scenario)) {
        assert.equal(state().outbound,null);
        assert.ok(!l.delivery);
        assert.ok(!l.lineAttempt);
        return;
      }
      assert.ok(l.delivery);
      assert.equal(l.view.display.home.device.phase,"opening");
      await l.tick(now+=1);
      assert.equal(l.view.display.home.device.phase,"opening");
      await l.tick(now+=2);
      assert.equal(l.view.display.home.device.phase,"active");
      if (scenario==="computer") assert.equal(l.habitat.at,"desk");
      await l.tick(++now);
      assert.equal(posts,0);
      if (scenario==="revoked") grant=null;
      if (scenario==="busy") l.input("fresh","queued");
      if (scenario==="already-answered") incoming();
      if (scenario==="restart") {
        const {home}=l;
        await l.close();
        l=await fixture({home,clock,now,observe});
        l.channel=route;
      }
      await l.tick(++now);
      // A cancelled draft or an observed post cannot block the next reply.
      assert.ok(l.view.media.includes("phone"));
      if (scenario==="already-answered" || scenario==="during-open" || scenario==="before-post")
        assert.equal(l.view.display.home.device,undefined);
      await l.tick(now+=45);
      const success=["phone","computer"].includes(scenario);
      const submitted=success||scenario==="lost-ack"||scenario==="blocked";
      assert.equal(posts,Number(submitted));
      assert.equal(acks,Number(success));
      assert.equal(calls,1);
      assert.equal(!!l.lineAttempt,success||scenario==="lost-ack");
      assert.equal(state().outbound,null);
      const [row]=page(l.home,now).rows;
      assert.equal(row.outbound.delivery,success?"sent":scenario==="lost-ack"?"uncertain":"cancelled");
      assert.ok(row.outbound.started<row.outbound.taken);
      if (scenario!=="during-open") assert.ok(row.outbound.taken<row.outbound.opened);
      assert.ok(!JSON.stringify(row).includes(speech));
      assert.equal(l.delivery,null);
    } finally {await l.close();}
  });
}
