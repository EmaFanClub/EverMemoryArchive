import {deliverTurn} from "../../../../packages/ema/src/turn-delivery.ts";
import {withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {watch} from "../../../../packages/ema/runtime/tests/fixture.mjs";
import {reduceFrame} from "../../../../packages/ema/runtime/hd0/frame.mjs";
import {archive} from "../../../../packages/ema/runtime/actor/review-store.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { conversation, readStudioReply } from "../client/duplex.mjs";
import { studioBridge, dispatchStudio, studioResponse } from "../server/studio.mjs";
import { studioGrants } from "../server/studio-grants.mjs";
import { readFrame } from "../server/resident.mjs";
import { roomGesture } from "../rig/room-gesture.mjs";
import { Q } from "../rig/math.mjs";
import * as ai from "../scene/entry.mjs";
import { paint, tick as advance, until } from "./room-fixture.mjs";
import { pairedActor } from "./paired-fixture.mjs";
import { page } from "./page-fixture.mjs";

const boot=readFileSync(new URL("../client/boot.mjs",import.meta.url),"utf8");
const source=boot.slice(boot.indexOf("const turns = new Map();"),boot.indexOf("async function submit()"));
const flush=()=>new Promise(callback=>setImmediate(callback));
const words="鱼鱼，抱抱我";

async function bedside(r){
  for(const to of ["desk","bed"]) await r.l.perform({action:"move",to},r.now);
}

// Same pose and revision, but only the monitored projection grants a live home.
const {bed,watchOnly,cooking}=await withRoom(async r=>{
  await bedside(r);
  const latest=watch(r.l);
  const project=monitor=>{
    const {value,age}=readFrame(reduceFrame(latest(),monitor,r.now),monitor);
    return {...value,age};
  };
  const bed=project(true),watchOnly=project(false);
  await r.l.perform({action:"cook"},r.now);
  await r.tick(15);
  return {bed,watchOnly,cooking:project(true)};
});

function fixture(decision="hug",{session,frame=bed}={}){
  const s=ai.initial(),client=session?.client??randomUUID();
  const f=session?session.observer.read():structuredClone(frame);
  ai.liveStage(s);ai.setAffection(s,true);
  const tick=n=>advance(s,n*30);
  const v={s,f,tick,ready:false,observed:f,notices:[],posts:[],received:[],badges:[],lines:[],bubble:{}};
  const noop=()=>{};
  const studio=studioBridge("fixture",{
    exchange:async (text,room)=>{
      v.received.push(room);
      if(v.late)v.observed={status:"connecting"};
      return {say:"模拟回复。",...(decision?{motion:{skill:decision}}:{})};
    }
  });
  const ports={studio,affection:true,grants:studioGrants(),observer:{read:()=>v.observed},...session};
  const args={mount:null,studioTurn:(api,payload)=>api("studio-chat",payload),interruptStudioView:()=>{},bar:{back:noop,invite:assert.fail},residentLabel:"鱼鱼",hd0Labels:{hug:"拥抱",tilt:"歪头",nod:"点头"},s,conversation,active:{ai},msg:{value:words,focus:noop},sharedRoom:{synced:()=>v.ready,contact:{stream:randomUUID()}},
    deliverTurn:(turn,first,ports)=>deliverTurn(turn,first,{...ports,sleep:flush}),
    api:async (name,x,signal,onMotion)=>{
      if(name==="studio-receipt")return ports.studio.lookup({...x,client});
      assert.equal(name,"studio-chat");
      v.posts.push(x);
      if(v.request)return v.request({...x,client},onMotion);
      return dispatchStudio({...x,client},ports);
    },
    outdated:false,chat:{hidden:false},output:{epoch:0,stop:noop,play:assert.fail},$:selector=>selector==="#say p"?v.bubble:{},
    document:{documentElement:{dataset:{}},hidden:false,createElement:()=>{const badge={remove:noop};v.badges.push(badge);return badge;}},
    log:(_,text)=>{v.lines.push(text);return {append:noop,remove:noop};},notice:t=>v.notices.push(t),resetSize:noop,clamp:x=>x,now:()=>s.now};
  const send=Function(...Object.keys(args),"let dialogue,lastSpeech;{"+source+
    ";return submitStudio;")(...Object.values(args));
  return Object.assign(v,{send,ports,args,client,
    sync(){assert(ai.mergeHome(s,f,ai.residentPose));tick(1);v.ready=true;}
  });
}

const receipts=r=>archive(r.l.home,r.now).receipts??[];

test("one synchronized Studio choice reaches physical contact and releases",t=>withRoom(async r=>{
  t.mock.method(Date,"now",()=>(r.now+3600)*1000);
  await bedside(r);
  const opened=t.mock.method(r.l,"open");
  const p=await pairedActor(t,r,{affection:true,reportOutcomes:true});
  p.page.enter();
  // Hold the actual broker output in order, not the browser's presentation.
  const link=await opened.mock.calls[0].result,wire=[];
  const delay=t.mock.method(link,"onEvent",frame=>wire.push(frame));
  const v=fixture("hug",p);
  const report=t.mock.fn(p.page.outcome);
  v.args.document.documentElement.hasAttribute=name=>name==="data-outcomes";
  v.args.sharedRoom.contact.outcome=report;
  v.sync();
  v.send();v.send();
  await flush();
  assert.equal(v.posts.length,1);
  assert.equal(v.posts[0].revision,2);
  assert(v.received[0].actions.includes("hug"));
  until(v.s,()=>v.s.house.affection?.contact);
  await p.flush();
  assert.equal(report.mock.callCount(),0);
  assert.deepEqual(receipts(r),[]);
  assert.equal(paint(v.s).touch,v.s.house.affection);
  v.tick(12);
  await p.flush();
  assert(!v.s.house.affection);
  assert.equal(report.mock.callCount(),1);
  p.page.outcome(v.posts[0].id,"cancelled");
  p.page.leave();
  assert.deepEqual(wire.map(frame=>frame.type),["record","leave"]);
  assert.deepEqual(receipts(r),[]);
  const [record,leave]=wire;
  assert(!Object.hasOwn(record,"at"));
  delay.mock.restore();
  const at=r.at(181);
  await link.onEvent(record);
  await link.onEvent(leave);
  const first=receipts(r);
  assert.deepEqual(first.map(x=>[x.action,x.status,x.at]),[["hug","completed",at]]);
  r.at(182);
  await link.onEvent(record);
  assert.deepEqual(receipts(r),first);
  await r.reopen(183);
  assert.deepEqual(receipts(r),first);
  assert.equal(v.received.length,1);
}));

for(const reportOutcomes of [false,true])test("decline revokes the seat; a new button admits it once, recording="+reportOutcomes,t=>withRoom(async r=>{
  const p=await pairedActor(t,r,{objects:true,reportOutcomes});
  const v=fixture("read_with",p), {s,args,tick}=v, offers=[],sent=[];
  args.document.documentElement.hasAttribute=name=>reportOutcomes&&name==="data-outcomes";
  args.sharedRoom.contact.outcome=(...parts)=>{sent.push(parts);return p.page.outcome(...parts);};
  args.hd0Labels.read_with="邀请共读";
  args.bar.invite=(_,label,choices)=>offers.push({label,choices});
  const enter=async text=>{args.msg.value=text;v.send();await flush();};
  v.sync();
  ai.perform(s,"mySofa");tick(22);
  await enter("我想在沙发上看书。");
  const me=s.activities.actors[0];
  assert(!me.book&&!offers.length);
  ai.perform(s,"activity:task:0:read");tick(23);
  const book=me.book;
  await enter("一起看吗？");
  assert.equal(offers[0].label,"邀请共读");
  const first=offers[0].choices;
  assert.deepEqual(first.map(([text])=>text),["一起","先不了"]);
  assert.equal(first[1][1](),"已谢绝");
  const {id,revision}=v.posts[1], seat=s.places.roles[0].slot?"sofaWindow":"sofaInner";
  await p.flush();
  if(!reportOutcomes)assert.deepEqual(sent,[[id,"cancelled"]]);
  assert.deepEqual(receipts(r).map(x=>x.status),reportOutcomes?["cancelled"]:[]);
  assert(!(await p.page.seat({id,revision,seat,kind:"read"})).ok);
  await enter("现在来吗？");
  assert.equal(first[0][1](),"邀请已结束");
  assert(!s.house.pair && !s.house.arrival);
  const accept=offers[1].choices[0][1];
  assert.equal(accept(),"已接受");
  assert.equal(accept(),"邀请已结束");
  tick(24);
  assert.equal(v.posts.length,3);
  assert.equal(v.lines.length,6);
  assert.equal(s.house.arrival.id,v.posts[2].id);
  assert.equal(s.house.pair.phase,"joined");
  await p.flush();
  assert.deepEqual(receipts(r).map(x=>x.status).sort(),reportOutcomes?["cancelled","completed"]:[]);
  if(!reportOutcomes)assert.deepEqual(sent,[[id,"cancelled"]]);
  assert((await p.page.seat(s.house.arrival)).ok);
  ai.perform(s,"release");tick(1);
  assert(!s.house.local && !s.house.pair && book && me.book===book);
}));

test("before synchronization a submitted line is just text; a later frame cannot schedule the gesture",async()=>{
  for(const text of [words,"刚刚在看什么？"]){
    const v=fixture();
    v.args.msg.value=text;
    v.send();
    await flush();
    assert.equal(v.posts.length,1);
    assert.equal(v.posts[0].words,text);
    assert(!("room" in v.posts[0]) && !("revision" in v.posts[0]));
    assert.deepEqual(v.lines,[text,"模拟回复。"]);
    assert.equal(v.args.msg.value,"");
    v.args.msg.value="新草稿";
    v.sync();v.tick(12);await flush();
    assert(!v.s.house.affection && !v.s.hug);
    assert.equal(v.args.msg.value,"新草稿");
    assert.equal(v.posts.length,1);
  }
});

test("turning off sharing sends only words; a new Studio message can attach the room without a standing visit",async t=>{
  const v=fixture("nod");
  v.sync();
  const p=page(t,{s:v.s,flags:["data-together","data-studio-chat"]});
  v.args.sharedRoom.contact=p.view;
  p.watch();
  ai.perform(v.s,"mySofa");v.tick(22);
  ai.perform(v.s,"activity:task:0:read");v.tick(23);
  p.view.frame();
  assert.equal(ai.surroundings(v.s).activity,"read");
  p.toggle("共享现场");
  v.args.msg.value="问你一句。";
  v.send();await flush();
  const [plain]=v.posts;
  assert.deepEqual(plain,{id:plain.id,words:"问你一句。",confirm:true});
  assert(!v.received[0] && !v.s.house.beat);
  assert.deepEqual(v.lines,["问你一句。","模拟回复。"]);
  assert.deepEqual(p.wire,[]);
  assert(p.view.call());
  assert.deepEqual(p.wire.map(x=>x.type),["call"]);
  p.toggle("共享现场");
  assert.equal(v.posts.length,1);
  v.args.msg.value="现在呢？";
  v.send();await flush();
  assert.equal(v.posts.length,2);
  assert.equal(v.posts[1].room.activity,"read");
  assert.equal(v.received[1].activity,"read");
  assert.equal(v.s.house.beat.kind,"nod");
  assert.deepEqual(p.wire.map(x=>x.type),["call"]);
});

test("a rejected chat submission still stops the physical approach immediately",async()=>{
  const v=fixture();
  v.sync();v.send();await flush();
  assert(v.s.house.affection);
  const draft="请停下"+"。".repeat(480);
  v.args.msg.value=draft;
  v.send();
  assert(v.s.house.touchStopped);
  assert.equal(v.args.msg.value,draft);
  v.tick(4);await flush();
  assert(!v.s.house.affection && !v.s.hug);
  assert.equal(v.posts.length,1);
});
test("old shell, lost revision and stale server feed never fall back to text-only contact",async()=>{
  const v=fixture("hug",{frame:watchOnly});
  const reply=await dispatchStudio({client:v.client,id:randomUUID(),words,confirm:true,revision:2,room:{v:2}},v.ports);
  assert.deepEqual(reply,{ok:false,reason:"invalid"});
  v.sync();
  assert.equal(watchOnly.habitat.revision,bed.habitat.revision);
  assert(!watchOnly.home && bed.home);
  for(const frame of [watchOnly,{status:"connecting"},{...bed,habitat:{...bed.habitat,revision:3}}]){
    v.observed=frame;v.send();await flush();
    assert.equal(v.args.msg.value,words);
    assert.equal(v.received.length,0);
    assert.match(v.notices.at(-1),/未发送/);
  }
});
test("speech alone, a decline, or late acceptance cannot initiate contact",async()=>{
  for(const mode of ["","decline","late"]){
    const v=fixture(mode==="late"?"hug":mode);
    v.sync();v.late=mode==="late";
    v.send();await flush();
    assert.equal(v.received.length,1);
    assert(v.received[0].actions.includes("hug"));
    assert(!v.s.house.affection);
    assert.match(v.badges[0].textContent,/未选动作|现场已变化/);
  }
});
test("a replacement connection can show the reply but cannot run its predecessor's gesture",async()=>{
  const v=await gated(),call=v.calls[0];
  assert(call.room.actions.includes("tilt"));
  v.args.sharedRoom.contact.stream=randomUUID();
  call.emit({skill:"tilt"});
  await flush();
  assert(!v.s.house.beat);
  call.finish({state:"done",say:"我还在。",motion:{skill:"tilt"}});
  await flush();
  assert.deepEqual(v.lines,[prompt,"我还在。"]);
  assert(!v.s.house.beat);
  assert.equal(v.posts.length,1);
});

test("typed Studio turn keeps live work, and late synchronization never replays a gesture",async()=>{
  for(const situation of ["busy","changed","inflight","between"]){
    const v=fixture("",{frame:cooking});
    v.ports.objects=true;
    v.ports.studio=studioBridge("fixture",{exchange:async (text,room)=>{
      v.received.push(room);
      if(situation==="inflight")v.observed={status:"connecting"};
      return {say:"测试。",motion:{focus:"listen",skill:"nod"}};
    }});
    v.sync();
    v.args.msg.value="我在这儿。";
    v.args.sharedRoom.contact.near="beside";
    if(situation==="changed")v.observed={...v.f,habitat:{...v.f.habitat,revision:v.f.habitat.revision+1}};
    if(situation==="between")v.ready=false;
    const t=ai.homePose(v.s).residentWork.t;
    v.send();await flush();v.tick(1);
    assert.equal(v.received.length,1);
    assert.equal(v.posts.length,1);
    assert(ai.homePose(v.s).residentWork.t>t+.9);
    assert.equal(ai.homePose(v.s).residentWork.id,"cook");
    if(situation==="busy"){
      assert.deepEqual(v.received[0].awareness,{activity:"working",near:"beside"});
      assert.equal(v.s.house.speechFocus.choice,"listen");
      assert.equal(v.s.house.beat.kind,"nod");
    }else{
      if(situation!=="inflight")assert(!v.received[0]);
      assert(!v.s.house.speechFocus&&!v.s.house.beat);
    }
  }
});

// The exchange cannot finish until the test releases it. Connect the real
// Room response writer to its client reader, replacing only the socket.
const prompt="怜，《玻璃海》开录了。";
async function gated(ports={}){
  const v=fixture(""),calls=[],lookups=[];
  Object.assign(v.ports,ports);
  v.ports.studio=studioBridge("fixture",{exchange:async (text,room,id,lookup,see,emit)=>{
    if(lookup){
      lookups.push(id);
      if(v.missing)return {state:"missing"};
      return {state:"done",say:"可以了。",motion:{skill:"nod"}};
    }
    const {promise,resolve}=Promise.withResolvers();
    calls.push({room,id,emit,finish:resolve});
    return promise;
  }});
  v.request=async (x,onMotion)=>{
    const ready=Promise.withResolvers();
    let writer;
    const body=new ReadableStream({start(c){writer=c;}});
    const res={
      writeHead(status,headers){ready.resolve(new Response(body,{status,headers}));},
      write(line){writer.enqueue(new TextEncoder().encode(line));},
      end(line){this.write(line);this.writableEnded=true;writer.close();}
    };
    v.disconnect=()=>{
      const error=new Error("connection lost");
      res.destroyed=true;writer.error(error);ready.reject(error);
    };
    studioResponse(x,v.ports,{headers:{accept:onMotion&&"application/x-ndjson"}},res).catch(ready.reject);
    return readStudioReply(await ready.promise,x.id,onMotion);
  };
  v.sync();v.args.msg.value=prompt;v.send();await flush();
  return Object.assign(v,{calls,lookups});
}

test("an accepted motion moves the rig before the caption; final, silence, failure and recovery never replay it",async()=>{
  for(const mode of ["caption","refocus","silent","failed","disconnect","missing"]){
    const v=await gated(),call=v.calls[0],h=v.s.house;
    if(mode==="caption")v.tick(120);
    call.emit(mode==="refocus"?{skill:"tilt",focus:"glance"}:{skill:"tilt"});await flush();
    const beat=h.beat;
    assert.equal(beat?.kind,"tilt",mode);
    if(mode==="refocus")assert.equal(h.speechFocus?.choice,"glance");
    v.tick(1/30);
    const head=Q();roomGesture(v.s,{},{head});
    assert(head.z<0,mode);
    v.tick(8/30);
    const held=Q();roomGesture(v.s,{},{head:held});
    assert(held.z<head.z,mode);
    assert(h.chatPending);
    assert.deepEqual(v.lines,[prompt]);
    assert.equal(v.bubble.textContent,undefined);
    const dropped=mode==="disconnect"||mode==="missing";
    v.missing=mode==="missing";
    if(dropped)v.disconnect();
    const say=mode==="silent"?"":"可以了。";
    call.finish(mode==="failed"?{state:"failed"}:{state:"done",say,motion:{skill:"tilt",focus:"listen"}});
    await flush();await flush();
    assert.equal(h.chatPending,false,mode);
    assert.strictEqual(h.beat,beat,mode);
    assert.equal(v.posts.length,1);
    assert.equal(v.calls.length,1);
    assert.deepEqual(v.lookups,dropped?[call.id]:[]);
    const spoken=mode==="caption"||mode==="refocus"||mode==="disconnect";
    assert.deepEqual(v.lines,spoken?[prompt,say]:[prompt]);
    assert.equal(v.bubble.textContent,spoken?say:undefined);
    if(mode==="failed")assert.match(v.notices.at(-1),/未收到回复/);
    if(mode==="caption"||mode==="refocus")assert.equal(h.speechFocus?.choice,"listen");
    if(dropped){
      assert(!h.speechFocus);
      assert.match(v.badges[0].textContent,/歪头/);
    }
    if(v.missing)assert.match(v.notices.at(-1),/无法确认.*未重发/);
  }
});

test("an early choice still needs a live, visible and authorized scene",async()=>{
  for(const mode of ["server","hidden","permission"]){
    const v=await gated({affection:mode!=="permission"}),call=v.calls[0],h=v.s.house;
    if(mode==="server")v.observed={status:"connecting"};
    if(mode==="hidden")v.args.document.hidden=true;
    if(mode==="permission")assert(!call.room.actions.includes("hug"));
    const motion={skill:mode==="permission"?"hug":"tilt"};
    call.emit(motion);await flush();
    assert(!h.beat&&!h.affection,mode);
    call.finish({state:"done",say:"收到。",motion});await flush();
    assert(!h.beat&&!h.affection,mode);
    assert.deepEqual(v.lines,[prompt,"收到。"]);
  }
});

test("one grant per delivered action, never another via a caption, closed response or replay",async()=>{
  for(const mode of ["early","final","closed"]){
    const dropped=mode==="closed",grants=studioGrants({reportOutcomes:true});
    const v=await gated({grants});
    const call=v.calls[0],motion={skill:"tilt"};
    const result={type:"result",turn:call.id,status:"cancelled"};
    if(dropped)v.disconnect();
    if(mode!=="final")assert.equal(call.emit(motion),!dropped);
    assert(!grants.consume({...result,turn:randomUUID()}));
    if(mode==="early")assert.equal(grants.consume(result)?.action,"tilt");
    call.finish({state:"done",say:"可以了。",motion});
    await flush();await flush();
    assert.equal(call.emit({skill:"nod"}),false);
    assert.equal(grants.consume(result)?.action,mode==="final"?"tilt":undefined);
    assert(!grants.consume(result));
    assert.equal(v.s.house.beat?.kind,dropped?undefined:"tilt");
    assert.deepEqual(v.lookups,dropped?[call.id]:[]);
    assert.deepEqual(v.lines,[prompt,"可以了。"]);
  }
});

test("a queued turn invalidates the first motion; a stop cancels the second before its late caption",async()=>{
  const v=await gated(),first=v.calls[0],h=v.s.house;
  v.args.msg.value="换个角度。";v.send();await flush();
  assert.equal(v.calls.length,1);
  first.emit({skill:"tilt"});await flush();
  assert(!h.beat);
  first.finish({state:"done",say:"好。"});await flush();
  const second=v.calls[1];
  assert.notEqual(first.id,second.id);
  assert.equal(v.bubble.textContent,undefined);
  second.emit({skill:"nod"});await flush();
  assert.equal(h.beat?.kind,"nod");
  v.args.msg.value="停";v.send();v.tick(.4);
  assert(!h.beat);
  second.finish({state:"done",say:"这一句。",motion:{skill:"nod",focus:"listen"}});await flush();
  assert(!h.beat&&!h.speechFocus);
  v.calls[2].finish({state:"done",say:"停下了。"});await flush();
  assert.deepEqual(v.lines,[prompt,"换个角度。","好。","停","这一句。","停下了。"]);
  assert.equal(v.bubble.textContent,"停下了。");
  assert(!h.beat&&!h.chatPending);
});
