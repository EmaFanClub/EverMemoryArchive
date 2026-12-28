import {deliverTurn} from "../../../../packages/ema/src/turn-delivery.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { conversation, readStudioReply } from "../client/duplex.mjs";
import { studioBridge, dispatchStudio, studioResponse } from "../server/studio.mjs";
import { arrivals } from "../server/room-arrival.mjs";
import { roomGesture } from "../rig/room-gesture.mjs";
import { Q } from "../rig/math.mjs";
import * as ai from "../scene/entry.mjs";

const boot=readFileSync(new URL("../client/boot.mjs",import.meta.url),"utf8");
const source=boot.slice(boot.indexOf("const turns = new Map();"),boot.indexOf("async function submit()"));
const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
const flush=()=>new Promise(callback=>setImmediate(callback));
const words="鱼鱼，抱抱我";
function fixture(decision="hug"){
  const s=ai.initial(),client=randomUUID(),f={
    status:"ready",activity:"resting",age:0,seq:1,
    habitat:{v:1,at:"bed",hand:null,revision:2,layout:0,vase:false,bins:{sofa:[],table:[10,9,8],tray:[],night:[2]},version:null,page:null},
  };
  ai.liveStage(s);ai.setAffection(s,true);
  const tick=n=>{for(let i=0;i<n*30;i++)ai.step(s,{x:0,z:0},cfg,1/30);};
  const v={now:0,s,f,tick,ready:false,observed:f,notices:[],posts:[],received:[],badges:[],timers:[],lines:[],bubble:{}};
  const noop=()=>{};
  const studio=studioBridge("fixture",{
    exchange:async (text,room)=>{
      v.received.push(room);
      if(v.late)v.observed={status:"connecting"};
      return {say:"模拟回复。",...(decision?{motion:{skill:decision}}:{})};
    }
  });
  const ports={studio,affection:true,seats:arrivals(),observer:{read:()=>v.observed}};
  const args={mount:{},studioTurn:(api,payload)=>api("studio-chat",payload),interruptStudioView:()=>{},bar:{back:noop,invite:assert.fail},residentLabel:"鱼鱼",hd0Labels:{hug:"拥抱",tilt:"歪头",nod:"点头"},s,conversation,active:{ai},msg:{value:words,focus:noop},sharedRoom:{synced:()=>v.ready},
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
    log:(_,text)=>{v.lines.push(text);return {append:noop,remove:noop};},notice:t=>v.notices.push(t),resetSize:noop,clamp:x=>x,now:()=>s.now,
    setTimeout:cb=>v.timers.push(cb),performance:{now:()=>v.now}};
  const control=Function(...Object.keys(args),"let dialogue,lastSpeech,waitingInvite;{"+source+
    ";return {send:submitStudio,cancel:()=>waitingInvite?.cancel()};")(...Object.values(args));
  return Object.assign(v,control,{ports,args,client,
    sync(){assert(ai.mergeHome(s,f,ai.residentPose));tick(1);v.ready=true;},
    async poll(ms){v.now+=ms;for(const cb of v.timers.splice(0))cb();await flush();}
  });
}

test("cold submit: wait, one invitation with a revision, structured acceptance reaches contact and releases",async()=>{
  const v=fixture();
  v.send();v.send();await v.poll(2700);
  assert.equal(v.posts.length,0);
  assert.equal(v.args.msg.value,words);
  v.sync();await v.poll(300);
  assert.equal(v.posts.length,1);
  assert.equal(v.posts[0].revision,2);
  assert(v.received[0].actions.includes("hug"));
  let touched=false;
  for(let i=0;i<30*55;i++){v.tick(1/30);touched ||= !!v.s.house.affection?.contact;}
  assert(touched&&!v.s.house.affection);
  assert.equal(v.received.length,1);
});
test("editing, hiding, moving, cancelling, timeout or entering rehearsal cannot send a delayed invite",async()=>{
  for(const mode of ["edit","hide","move","cancel","timeout","stage","close"]){
    const v=fixture();
    v.send();
    if(mode==="edit")v.args.msg.value="换句话说";
    if(mode==="hide")v.args.document.hidden=true;
    if(mode==="move")ai.softenSpeech(v.s);
    if(mode==="cancel")v.cancel();
    if(mode==="close")v.args.chat.hidden=true;
    v.sync();
    if(mode==="stage")v.s.house.local=true;
    await v.poll(mode==="timeout"?9010:100);
    await v.poll(20000);
    assert.equal(v.received.length,0,mode);
    assert(v.args.msg.value,mode);
  }
});
test("old shell, lost revision and stale server feed never fall back to text-only contact",async()=>{
  const v=fixture();
  const reply=await dispatchStudio({client:v.client,id:randomUUID(),words,confirm:true,revision:1,room:{v:2}},v.ports);
  assert.deepEqual(reply,{ok:false,reason:"unsynced"});
  v.sync();
  for(const frame of [{status:"connecting"},{...v.f,habitat:{...v.f.habitat,revision:3}}]){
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
test("ordinary chat waits for the same observation, not words",async()=>{
  const v=fixture("");
  v.args.msg.value="刚刚在看什么？";v.send();await flush();
  assert.equal(v.received.length,0);assert.equal(v.timers.length,1);
});

test("typed Studio turn keeps live work, and late synchronization never replays a gesture",async()=>{
  for(const situation of ["busy","changed","inflight","between"]){
    const v=fixture(""), epoch=1797696200;
    Object.assign(v.f,{timing:{at:epoch+15,since:epoch,next:epoch+500,untilEnd:false},
      home:{v:1,rev:2,active:["cook",epoch,epoch+54],available:[],
        state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}});
    v.ports.objects=true;
    v.ports.studio=studioBridge("fixture",{exchange:async (text,room)=>{
      v.received.push(room);
      if(situation==="inflight")v.observed={status:"connecting"};
      return {say:"测试。",motion:{focus:"listen",skill:"nod"}};
    }});
    v.sync();
    v.args.msg.value="我在这儿。";
    if(situation==="changed")v.observed={...v.f,habitat:{...v.f.habitat,revision:3}};
    if(situation==="between")v.ready=false;
    const t=ai.homePose(v.s).residentWork.t;
    v.send();await flush();v.tick(1);
    assert.equal(v.received.length,1);
    assert.equal(v.posts.length,1);
    assert(ai.homePose(v.s).residentWork.t>t+.9);
    assert.equal(ai.homePose(v.s).residentWork.id,"cook");
    if(situation==="busy"){
      assert.equal(v.received[0].awareness.activity,"working");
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
  const v=fixture(""),calls=[],lookups=[],epoch=1797696200;
  Object.assign(v.f,{timing:{at:epoch+15,since:epoch,next:epoch+500,untilEnd:false},
    home:{v:1,rev:2,active:null,available:[],state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}});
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

test("an early choice still needs an authorized, live and unexpired scene",async()=>{
  for(const mode of ["server","hidden","expired","permission"]){
    const v=await gated({affection:mode!=="permission"}),call=v.calls[0],h=v.s.house;
    if(mode==="server")v.observed={status:"connecting"};
    if(mode==="hidden")v.args.document.hidden=true;
    if(mode==="expired")v.tick(61);
    if(mode==="permission")assert(!call.room.actions.includes("hug"));
    const motion={skill:mode==="permission"?"hug":"tilt"};
    call.emit(motion);await flush();
    assert(!h.beat&&!h.affection,mode);
    call.finish({state:"done",say:"收到。",motion});await flush();
    assert(!h.beat&&!h.affection,mode);
    assert.deepEqual(v.lines,[prompt,"收到。"]);
  }
});

test("a closed response cannot grant an early or terminal action, even via a retained emitter",async()=>{
  for(const dropped of [false,true]){
    const grants=[];
    const record=kind=>({remember:()=>grants.push(kind)});
    const v=await gated({seats:record("seat"),household:record("house"),outcomes:record("outcome")});
    const call=v.calls[0],motion={skill:"tilt"};
    if(dropped){
      v.disconnect();
      assert.equal(call.emit(motion),false);
    }
    call.finish({state:"done",say:"可以了。",motion});
    await flush();await flush();
    assert.equal(call.emit({skill:"nod"}),false);
    assert.deepEqual(grants,dropped?[]:["seat","house","outcome"]);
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
