import test from "node:test";
import assert from "node:assert/strict";
import {speaker} from "../client/duplex.mjs";
import {bindVoice,voiceChoice} from "../client/voice-choice.mjs";

function trial() {
  const data=new Map(), calls=[], updates=[];
  const storage=()=>({getItem:k=>data.get(k), setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)});
  const choice=voiceChoice("local_a",storage);
  const ctx={state:"suspended", async resume(){this.state="running";}};
  const make=(overrides={})=>speaker({choice,clock:()=>5,visible:()=>true,context:()=>ctx,
    update:s=>updates.push(s),fetchAudio:async id=>{calls.push(id);throw Error("no audio in test");},...overrides});
  return {data,calls,updates,storage,ctx,choice,make};
}
test("consent is local, actor-scoped, opt-in and can be revoked", async()=>{
  const {storage,data,choice,make,calls}=trial();
  const first=make();first.restore();
  assert(!first.enabled && !choice.read());
  await first.toggle();
  assert(choice.read() && first.enabled);
  assert.deepEqual([...data.values()],["on"]);
  assert(!voiceChoice("local_b",storage).read());
  assert(!voiceChoice(undefined,storage).read());
  const next=make();next.restore();
  assert(next.enabled);
  await next.play({id:"before",voice:true,started:4});
  assert.deepEqual(calls,[]);
  await next.play({id:"new",voice:true,started:6});
  assert.deepEqual(calls,["new"]);
  await next.toggle();
  const muted=make();muted.restore();
  assert(!muted.enabled && !choice.read());
});
test("locked autoplay: unlock on the ordinary first interaction, never fetch missed audio",async()=>{
  const {choice,make,calls,updates}=trial();
  choice.save(true);
  const device=make();
  device.restore();
  assert(!device.enabled && updates.at(-1).wanted);
  await device.play({voice:true,id:"not-ready"});
  const activation=device.unlock();
  device.stop(); // first Enter/submit interrupts the last utterance, not the preference
  await activation;
  assert(device.enabled);
  assert.deepEqual(calls,[]);
  await device.play({voice:true,id:"next"});
  assert.deepEqual(calls,["next"]);
});
test("late unlock, cross-tab mute and an unavailable storage backend cannot re-arm voice",async()=>{
  const {choice,make,ctx,calls}=trial();
  let finish;
  ctx.resume=()=>new Promise(resolve=>{finish=()=>{ctx.state="running";resolve();};});
  choice.save(true);
  const device=make();
  const events={};
  bindVoice({addEventListener:(t,fn)=>{events[t]=fn;}},choice,device,{contains:()=>false});
  const unlock=device.unlock();
  events.storage({key:choice.key,newValue:null});
  finish();
  await unlock;
  assert(!device.enabled);
  await device.play({voice:true,id:"discarded"});
  assert.deepEqual(calls,[]);
  const broken=voiceChoice("local_a",()=>{throw Error("blocked storage");});
  assert(!broken.read());
  assert(!broken.save(true));
  let warned=false;
  const ephemeral=make({choice:broken,unsaved:()=>{warned=true;}});
  ephemeral.restore();
  assert(!ephemeral.enabled);
  await ephemeral.toggle();
  assert(ephemeral.enabled && warned && !broken.read());
});
test("rejecting audio permission does not create a remembered opt-in",async()=>{
  const {choice,ctx,make,calls}=trial();
  ctx.resume=async()=>{throw Error("not allowed");};
  const device=make();
  await device.toggle();
  assert(!choice.read() && !device.enabled);
  await device.play({voice:true,id:"no-access"});
  assert.deepEqual(calls,[]);
});
