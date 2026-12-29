import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import "../../../../packages/ema/runtime/tests/memory-shared.check.mjs";
import {contactBridge, signalPacket, receipt} from "../server/contact.mjs";
import {houseBroker} from "../server/household.mjs";
import {household} from "../scene/household-state.mjs";
import {dispatchOrbit,expandRain} from "../scene/rain-orbit.mjs";
import {rainOptions} from "../scene/rain-policy.ts";
import {hd0Shared,hd0SkillObject} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {speechFlow,phraseTimes} from "../client/beats.mjs";
import {speaker} from "../client/duplex.mjs";
import {windowOutlook} from "../scene/outlook.mjs";
import {windowDisplay} from "../scene/window-preview.mjs";

test("live wheel uses the same tea target and lease; no visitor access to resident executor",async()=>{
  const client=randomUUID(),revision=12;
  const home={v:1,rev:4,state:[0,1,0,0,2,0],cups:[0,150],visitor:["brew","refill","lamp_off"],
    available:[],active:["drink",1797696200,1797696212],plants:Array.from({length:4},()=>[0,50])};
  assert.equal(hd0SkillObject("refill").id,"tea");
  assert.deepEqual(household(home),home);
  for(const bad of [{visitor:["sleep"]},{visitor:["brew","brew"]},{cups:[150,-3]}])assert(!household({...home,...bad}));
  const frame={status:"ready",home,habitat:{revision}};
  const s={now:5,house:{revision,receivedAt:4,objectsGranted:true,dwelling:home}};
  const hit={kind:"table"},card={...rainOptions(hit,{}),hit,token:"test"};
  const first=expandRain(s,card,["tea"]);
  assert.equal(first.choices.length,4);
  assert.equal(first.choices.find(x=>x.id==="refill").scope,"world");
  const sent=[],ports={serve:x=>sent.push(x),perform:assert.fail};
  assert(dispatchOrbit(s,card,["tea"],"refill",first.token,ports));
  const x={client,...sent[0]};
  const queue=[];
  const channel=contactBridge(null,{exchange:async p=>{queue.push(p);return {ok:true,serial:5};}});
  const observer={read:()=>frame},broker=houseBroker(observer,channel);
  const sample={cue:"near",ambient:true,visitor:{seat:"away",activity:"tea"}};
  for(const illegal of [{actor:"resident"},{skill:"sleep"},{serial:3},{skill:"drink"},{revision:13},sample]){
    assert(!(await broker.serve({...x,...illegal})).ok);
  }
  assert((await broker.serve(x)).ok);
  const packet={op:"serve",...x};
  assert.deepEqual(queue,[packet]);
  const shared=houseBroker(observer,channel,Date.now,{ambient:true});
  assert(!(await shared.serve({...x,cue:"room",ambient:true,roomActivity:"tea"})).ok);
  for(const extra of [{ambient:1},{visitor:null},{touch:"all"},{roomActivity:"tea"},
    {localV2:1},{lens:"quad-v1"},{sky:"rain"},{confirm:true},{receive:true},{witness:"invalid"}]){
    assert(!(await shared.serve({...x,...sample,...extra})).ok);
  }
  assert((await shared.serve({...x,...sample})).ok);
  assert.deepEqual(queue,[packet,{...packet,...sample}]);
  assert.equal(signalPacket(randomUUID(),packet),null);
  assert.equal(signalPacket(client,{...packet,actor:"resident"}),null);
  assert(!receipt({ok:true,serial:6},packet).ok);
  home.rev++;
  assert(!dispatchOrbit(s,card,["tea"],"refill",first.token,ports));
  assert(!(await broker.serve(x)).ok);
  channel.close();
  s.house.local=true;
  assert(!expandRain(s,card,["tea"]).choices.some(x=>x.scope==="world"));
  assert.equal(sent.length,1);
  assert.equal(hd0Shared.length,28);
});
test("audio cursor owns caption through buffering, suspension, late end and interruption",async()=>{
  let at=0, queue=[],node;
  const seen=[], progress=[];
  const flow=speechFlow({write:(_,line)=>seen.push(line),progress:f=>progress.push(f),schedule:f=>queue.push(f),cancel(){}});
  const sync=flow.start("R","第一句说慢些。下一句稍等。",false,undefined,true);
  const gain={gain:{cancelAndHoldAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}};
  const ctx={state:"running",get currentTime(){return at;},decodeAudioData:async()=>({duration:12}),
    createBufferSource:()=>node={start(){},stop(){},connect(){},disconnect(){}},createGain:()=>gain,createAnalyser:()=>gain};
  const voice=speaker({fetchAudio:async()=>new ArrayBuffer(2),context:()=>ctx,update:()=>{},visible:()=>true,clock:()=>0});
  await voice.toggle();
  assert.equal(queue.length,0);
  assert(await voice.play({id:"a",voice:true,started:0},sync));
  for(let i=0;i<40;i++)queue.shift()();
  assert.deepEqual(seen,["第一句说慢些。"]);
  at=4;queue.shift()();assert(progress.at(-1)>.4);
  at=9;queue.shift()();assert.equal(seen.at(-1),"下一句稍等。");
  flow.cut();voice.stop();node.onended();queue.shift()();
  assert.equal(seen.length,2);
  const back=flow.start("R","语音失败了。只看文字吧。",false,undefined,true);
  back.fallback();queue.shift()();assert.equal(seen.at(-1),"只看文字吧。");
  const dry=new Float32Array(10000).fill(.15);dry.fill(0,5700,6100);
  const [,split]=phraseTimes(["1234","1234"],{duration:10,sampleRate:1000,getChannelData:()=>dry});
  assert(split>5.7&&split<6.1);
});
test("a live room with no feed cannot forge rain; snow is quiet, debug still works",()=>{
  const s={house:{},realWorld:{data:{}}};
  assert.equal(windowOutlook(windowDisplay(s)).rain,false);
  s.realWorld.data={weather:{condition:"snow"}};
  const o=windowOutlook(windowDisplay(s));assert(o.snow&&!o.rain);
  s.windowPreview={weather:{condition:"storm"}};
  assert(windowOutlook(windowDisplay(s)).rain);
});
