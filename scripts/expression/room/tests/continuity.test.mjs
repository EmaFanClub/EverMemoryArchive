import {test} from "node:test";
import assert from "node:assert/strict";
import {courseScenario} from "../../../../packages/ema/runtime/tests/presence-scenarios.mjs";
import {openLifeTurn,readCourse,activityClock,outboundOpportunity} from "../../../../packages/ema/src/cognition/life-continuity.ts";
import {postOnce,routeFor} from "../../../../packages/use-ema/life/private-route.mjs";
import {lifeFrame} from "../../../../packages/ema/runtime/life/life-frame.mjs";
import {signalPacket} from "../server/contact.mjs";
import {contactView} from "../client/contact.mjs";
import {readTrajectory} from "../server/trajectory.mjs";
import {explain} from "../client/trajectory.mjs";

const base={scope:"artist",now:105000,turn:30,options:["mix"],potential:["mix","draw"],normal:true,company:"occupied",durations:{mix:120}};
const access={at:"studio",revision:1,operation:"mail",free:["hands"],
  media:[{id:"slate",kind:"portable",needs:["hands"],provides:["mail"]}],
  activities:[{id:"mix",attention:"free"}]};
const silent={spoken:false,motion:false,outside:false};
const settle=(x,obj={},proof=silent)=>openLifeTurn(x).settle(obj,proof,()=>true);
const reach={kind:"share",theme:"鸢尾花开"};
const prior=settle(base,{reach,action:"mix",want:{name:"draw"}}).course;
const idea=(choose,id=1)=>({reach:{id,choose}});
test("unrelated world: availability does not create goals, contact or consent",()=>{
  for(const company of ["unknown","near","away","present","occupied"]){
    const {course,audit,external}=settle({...base,company},{action:"mix",seconds:3600}, {...silent,spoken:true});
    assert.equal(course.social,undefined);assert.equal(course.goal,undefined);
    assert.equal(external,false);assert.equal(audit.change,"none");
  }
  assert.equal(prior.social.source,30);assert.equal(prior.goal.name,"draw");
  assert.equal(settle({...base,prior},idea("try"),{...silent,motion:true}).audit.change,"unavailable");
  assert.equal(settle({...base,prior,want:true}).audit.goal,"blocked");
  const available={...base,prior,options:["mix","draw"]};
  assert.equal(settle(available).audit.goal,"possible");
  assert.ok(settle(available,{action:"mix"}).course.goal);
  assert.equal(settle(available,{action:"draw"}).course.goal,undefined);
  assert.equal(settle(available,{want:"drop"}).course.goal,undefined);
});
test("a personal idea can be dropped, deferred, superseded, acted upon or ignored",()=>{
 const x={...base,normal:false,turn:31,prior,company:"near"};
 assert.equal(settle(x).audit.change,"offered");
 assert.equal(settle(x,idea("wait")).audit.change,"wait");
 assert.equal(settle(x,idea("drop")).course.social,undefined);
 assert.equal(settle(x,idea("try")).audit.change,"unavailable");
 assert.equal(settle(x,idea("try",2),{...silent,motion:true}).audit.change,"offered");
 assert.equal(settle(x,idea("try"),{...silent,motion:true}).audit.channel,"motion");
 assert.equal(settle(x,idea("try"),{...silent,spoken:true}).course.last.result,"attempt");
 assert.equal(settle({...x,normal:true},{reach:{...reach,theme:"鸟巢"}}).course.social.id,2);
 assert.equal(settle(x,{reach:{...reach,theme:"鸟巢"}}).course.social.id,1);
 assert.equal(settle(x,{reach:{...reach,target:"friend"}}).course.social.id,1);
 assert.equal(readCourse("artist",base.now+21600,prior).goal,undefined);
 assert.equal(readCourse("artist",base.now+86400,prior).social,undefined);
 assert.equal(readCourse("other",base.now,prior).social,undefined);
 assert.equal(readCourse("artist",base.now-1,prior).social,undefined);
});
test("activity duration is not a command to bring forward the next decision",()=>{
 assert.deepEqual(activityClock(7200,120,null),{duration:120,delay:7200,quietFor:7080});
 assert.deepEqual(activityClock(7200,120,"finish"),{duration:120,delay:120,quietFor:0});
 assert.equal(activityClock(900,23,"finish").delay,60);
 assert.equal(settle({...base,normal:false},{action:"mix",after:"finish",seconds:7200}).audit.delay,undefined);
 assert.throws(()=>activityClock(0,120,null));
});
const route={now:base.now,localHour:9,departed:base.now-300,lastAttempt:0,dayUsed:false,unique:true,available:true,active:false,normal:true};
test("outside requires an explicit prior decision, verified departure, correct time and independent grant",()=>{
 assert.ok(outboundOpportunity(route));
 for(const change of [{normal:false},{unique:false},{available:false},{active:true},{dayUsed:true},{localHour:22},{localHour:8},
   {departed:base.now-299},{departed:0},{departed:base.now-86400},{lastAttempt:base.now-86399},{active:undefined}]){
   assert.equal(outboundOpportunity({...route,...change}),false);
 }
 const x={...base,prior,canWriteOutside:true,company:"away",access};
 const chosen={...idea("try"),action:"mix",via:"slate"};
 const proof={...silent,outside:true};
 assert.equal(settle(x,{},proof).external,false);
 assert.equal(settle(x,idea("try"),proof).external,false);
 assert.equal(settle(x,chosen,proof).external,true);
 assert.equal(settle(x,chosen,silent).external,false);
 for(const p of [{normal:false},{canWriteOutside:false},{company:"unknown"},{company:"near"},{prior:null}]){
   assert.equal(settle({...x,...p},chosen,proof).external,false);
 }
});
test("an anytime binding changes only presence and hours; limits and single-route evidence still apply",async()=>{
 const stamp=Date.parse("2026-06-18T01:15:00+08:00")/1000;
 const night={...route,now:stamp,departed:0,active:true,localHour:1,anytime:true};
 assert.ok(outboundOpportunity(night));
 for(const change of [{anytime:"true"},{anytime:false},{dayUsed:true},{unique:false},{available:false},
                      {normal:false},{localHour:24},{lastAttempt:stamp-86399}])
   assert.equal(outboundOpportunity({...night,...change}),false);
 const target={pin:"bound",channel:"private"},grant={pin:target.pin,anytime:true};
 let posts=0;
 const attempt=(g,at=stamp)=>postOnce(target,g,"晚安。",stamp,at,async body=>{
   posts++;return {ok:true,channelId:body.channelId,result:{id:"receipt"}};
 });
 for(const g of [{pin:"bound"},{...grant,anytime:"true"},{...grant,pin:"other"}])assert.ok(!await attempt(g));
 assert.ok(!await attempt(grant,stamp+30));
 assert.ok(await attempt(grant));
 assert.equal(posts,1);
});
test("outgoing text is separately authored, never a private note, excerpt, handle or topic",()=>{
 const actor={context:"句子来自私有聊天",allowsUtterance:()=>true},state={event:"clock",allowed:["mix"],habitat:{at:"studio",revision:1},lines:["我在海上吹笛子"],onMind:{text:"想吃冰淇淋"}};
 const life=(company,course)=>lifeFrame({turn:7,now:base.now,prior:course,company,route,access},state,actor,"local",[],[]);
 const saved=life("unknown").finish({reach},null,false,()=>false).course;
 const frame=life("away",saved);
 const ask=outsideLine=>frame.finish({...idea("try"),action:"mix",via:"slate",outsideLine},false,false,()=>false);
 for(const line of ["@Alice","A123","https://example.org","想吃冰淇淋呀","海上，吹笛子！","来自私有聊天","你在房间吗","鸢尾，花开","  ","我在门口","x".repeat(57)]){
   assert.equal(ask(line).external,false,line);
 }
 assert.equal(ask("最近好吗？").external,true);
 assert.equal(ask("最近好吗？").course.social,undefined);
 assert.ok(!JSON.stringify(ask("最近好吗？").audit).includes("最近"));
});
test("only one pinned group can receive a single request; an unknown acknowledgement is not success",async()=>{
 const actor="reader",channel="qqbot:group:abcdef";
 const config={world:{bindings:{qqbot:actor},qqbot:{default_persona:actor,app_id:123,observer_groups:[77],observer_group_map:{abcdef:77}}},
   activities:{personas:{reader:{world:"qqbot",channel_id:channel,allow_route_drift:false}}}};
 const live={configured:true,gatewayState:"ready",defaultPersona:actor,appId:"123",proactiveGroupPermissions:[]};
 const target=routeFor(actor,config,live);assert.equal(target.channel,channel);
 for(const override of [{defaultPersona:"other"},{gatewayState:"offline"},{appId:456},{proactiveGroupPermissions:[{channelId:channel,status:"denied"}]}]){
   assert.equal(routeFor(actor,config,{...live,...override}),undefined);
 }
 config.world.qqbot.observer_groups.push(88);
 assert.equal(routeFor(actor,config,live),undefined);
 const now=86400+3600,posted=[];
 const attempt=(t,ts=now,when=now,reply={})=>postOnce(t,{pin:target.pin},"晚上好！",ts,when,async body=>{posted.push(body);return reply;});
 for(const v of [undefined,{...target,pin:"mismatch"}])assert.equal(await attempt(v),false);
 assert.equal(await attempt(target,now,now+30),false);
 assert.equal(await attempt(target,now-1,now-1),false);
 assert.equal(posted.length,0);
 assert.equal(await attempt(target),false);assert.equal(posted.length,1);
 assert.equal(await attempt(target,now,now+1,{ok:true,channelId:channel,result:{id:"new"}}),true);
 assert.deepEqual(posted[1],{channelId:channel,content:"晚上好！",proactive:true});
});
test("co-presence has no geometry, book, weather, speech or motion rights",()=>{
 const client="f".repeat(36),p={revision:1,op:"near",cue:"room",ambient:false};
 assert.deepEqual(signalPacket(client,{...p,visitor:{seat:"desk",activity:"read"},touch:"all",localV2:2,x:7,draft:"abc"},"rain"),{client,...p});
 assert.equal(signalPacket(client,{...p,ambient:1}),null);
 assert.deepEqual(signalPacket(client,{op:"gone",revision:1,depart:"yes"}),{client,op:"gone",revision:1});
});
test("foreground only: a dwell, a busy bit and an actual caption, never a synthetic glance",async()=>{
 const restore=globalThis.document;
 try{
  globalThis.document={hidden:false,querySelector:()=>null,documentElement:{hasAttribute:()=>true}};
  const s={now:1,p:{x:0,z:0},a:{x:5,z:0,yaw:0},house:{revision:2,pair:true}};
  let t=0;const received=[],remarks=[];
  const bridge=contactView(async (_,packet)=>{
    received.push(packet);
    return packet.ambient?{ok:true,id:2,revision:2,cue:"room",focus:"stay",remaining:3000,remark:"在听吗？"}:{ok:true};
  },()=>({s,ai:{}}),()=>2,()=>{},()=>t,()=>null,null,line=>remarks.push(line),{busy:()=>false,claim:()=>false});
  const tick=async at=>{t=at;bridge.tick();await new Promise(r=>setImmediate(r));};
  await tick(0);await tick(5999);assert.equal(received.length,0);
  await tick(6010);s.house.chatPending=true;await tick(6780);
  assert.deepEqual(received[0],{op:"near",revision:2,cue:"room",ambient:false});
  s.house.chatPending=false;await tick(7420);
  assert.equal(remarks.length,1);assert.equal(remarks[0].say,"在听吗？");assert.equal(s.house.attention,undefined);
  document.hidden=true;await tick(7600);
  assert.equal(received.at(-1).op,"gone");assert.equal(received.at(-1).depart,undefined);
 }finally{globalThis.document=restore;}
});
test("real adapter with isolated test double: round-trip observations and redacted inspector",async()=>{
 const rows=await courseScenario();
 assert.ok(rows.length>=15);
 for(const raw of rows){
   const wire=readTrajectory({v:1,more:false,rows:[raw]});assert.ok(wire,"row "+raw.id);
   const row=wire.rows[0],view=explain(row);
   assert.ok(!/姐姐|聊一会|颜色|private|潮汐|outsideLine/.test(JSON.stringify([row,view])));
   if(row.course?.delivery==="sent"){
     const m=row.course.medium;
     assert.ok(m.started<m.taken&&m.taken<m.opened&&m.opened<row.course.reported);
     assert.ok(view.result.join().includes("不表示已读"));
     assert.match(view.result.join(),/到了书桌前.*在电脑上打开 QQ.*已确认发送/);
     assert.match(view.plan.join(),/选了电脑/);
     const wire=structuredClone(raw);
     wire.course.medium.note="never pass";
     assert.ok(!JSON.stringify(readTrajectory({v:1,more:false,rows:[wire]})).includes("never pass"));
   }
   if(row.course?.delivery==="cancelled")assert.ok(!view.result.join().includes("已确认发送"));
   if(row.course?.delivery==="uncertain")assert.match(view.result.join(),/拿起随身手机.*在手机上打开 QQ.*投递未确认/);
   if(row.course?.duration===48)assert.equal(row.course.delay,60);
 }
});
