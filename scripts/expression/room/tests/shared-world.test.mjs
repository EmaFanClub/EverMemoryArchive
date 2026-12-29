import test from "node:test";
import assert from "node:assert/strict";
import "../../../../packages/ema/runtime/tests/memory-shared.check.mjs";
import {usage,withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import * as ai from "../scene/entry.mjs";
import {pairedActor} from "./paired-fixture.mjs";
import {household} from "../scene/household-state.mjs";
import {dispatchOrbit,expandRain} from "../scene/rain-orbit.mjs";
import {rainOptions} from "../scene/rain-policy.ts";
import {hd0Shared,hd0SkillObject} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {speechFlow,phraseTimes} from "../client/beats.mjs";
import {speaker} from "../client/duplex.mjs";
import {windowOutlook} from "../scene/outlook.mjs";
import {windowDisplay} from "../scene/window-preview.mjs";

test("the live wheel tops up her actual cup once without taking over her drink",t=>withRoom(async r=>{
  const p=await pairedActor(t,r,{objects:true});
  const read=p.session.observer.read;
  const choose=async skill=>{
    r.l.respond=async view=>{
      const result=await view.room(skill,{object:"tea"},()=>{});
      assert.equal(result.stage,"started");
      return {usage};
    };
    await r.l.decide(r.now,()=>r.now);
    assert.equal(r.l.dwelling.current.id,skill);
  };
  const finish=()=>{r.now=r.l.dwelling.current.end;r.l.advance_world(r.now,0);};
  await choose("brew");
  finish();
  await choose("drink");
  const frame=read(), {home}=frame;
  assert.deepEqual(home.cups,[0,150]);
  assert.equal(hd0SkillObject("refill").id,"tea");
  assert.deepEqual(household(home),home);
  for(const bad of [{visitor:["sleep"]},{visitor:["brew","brew"]},{cups:[150,-3]}])assert(!household({...home,...bad}));
  const s=ai.initial();
  ai.liveStage(s);
  ai.setWorldObjects(s,true);
  assert(ai.mergeHome(s,frame,ai.residentPose));
  const hit={kind:"table"},card={...rainOptions(hit,{}),hit,token:"test"};
  const first=expandRain(s,card,["tea"]);
  assert.equal(first.choices.length,4);
  assert.equal(first.choices.find(x=>x.id==="refill").scope,"world");
  const sent=[],ports={serve:x=>sent.push(x),perform:assert.fail};
  assert(dispatchOrbit(s,card,["tea"],"refill",first.token,ports));
  const [request]=sent;
  assert.deepEqual(request,{skill:"refill",revision:frame.habitat.revision,serial:home.rev});
  for(const extra of [{actor:"resident"},{client:p.client},{draft:"private"},{turn:"unrelated"}])
    assert.equal(p.link.onEvent({type:"use",id:"1",...request,...extra}),false);
  for(const extra of [{skill:"sleep"},{serial:home.rev-1},{skill:"drink"},{revision:request.revision+1}])
    assert(!(await p.page.use({...request,...extra})).ok);
  assert(!r.l.dwelling.current.topped);
  assert.deepEqual(await p.page.use(request),{ok:true,serial:home.rev+1});
  assert(r.l.dwelling.current.topped);
  assert.deepEqual(read().home.active,home.active);
  assert(!(await p.page.use(request)).ok);
  assert(ai.mergeHome(s,read(),ai.residentPose));
  assert(!dispatchOrbit(s,card,["tea"],"refill",first.token,ports));
  finish();
  assert.deepEqual(read().home.cups,[0,150]);
  s.house.local=true;
  assert(!expandRain(s,card,["tea"]).choices.some(x=>x.scope==="world"));
  assert.equal(sent.length,1);
  assert(hd0Shared.some(item=>item.id==="refill"));
  assert(!hd0Shared.some(item=>item.id==="sleep"));
}));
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
