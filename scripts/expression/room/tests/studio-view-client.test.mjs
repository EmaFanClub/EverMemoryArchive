import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { visualPacket,visualDigest } from "../../../../packages/ema/src/cognition/vision.ts";
import { roomEntities } from "../../../../packages/ema/src/worlds/hd0-vision.ts";

// Minimal Inspector DOM. No real page, renderer, service, credentials or model.
class Element {
  children=[];dataset={};style={};classList={add(){},remove(){}};
  setAttribute(){}
  append(...nodes){this.children.push(...nodes);}
  prepend(node){this.children.unshift(node);}
  replaceChildren(){this.children=[];}
  find(cls){return this.children.find(node=>node.className===cls);}
}
const shot={image:"data:image/jpeg;base64,"+"A".repeat(200),
  marks:[{id:"visitor",view:"A",box:[4,4,480,960]}]};
const packet=visualPacket({...shot,focus:"visitor"},roomEntities);
const proof=await visualDigest(shot.image,packet.text);

const oldDocument=globalThis.document;
globalThis.document=Object.assign(new EventTarget(),{hidden:false,createElement:()=>new Element()});
const {provideLens,studioTurn,interruptStudioView,residentView,receiveSight,showSight}=
  await import("../client/resident-view.mjs");
const panel=new Element(),close=showSight(panel);
const hide=()=>{document.hidden=true;document.dispatchEvent(new Event("visibilitychange"));};
afterEach(()=>{hide();document.hidden=false;});
after(()=>{close();if(oldDocument)globalThis.document=oldDocument;else delete globalThis.document;});

test("life arriving between a user turn and its gaze must not consume the camera",async()=>{
  const e=setup(),turn=e.start();
  const other={...e.choice,id:"2".repeat(24),target:"desk"};
  receiveSight(e.s,other);
  await e.chosen();e.render();e.finish();await turn;
  assert.equal(e.captures,1);
  assert.equal(e.calls.filter(x=>x.name==="eye").length,0);
  assert.equal(e.calls.at(-1).data.viewId,e.choice.id);
  assert(e.calls.at(-1).data.image);
  receiveSight(e.s,other);e.render();
  assert.equal(e.captures,2);
  assert.equal(e.calls.at(-1).name,"eye");
  assert.equal(e.calls.at(-1).data.id,other.id);
});
function setup(){
  const payload={id:randomUUID(),words:"test",confirm:true,revision:7};
  const s={house:{revision:7},now:0};
  const choice={id:randomUUID().replaceAll("-","").slice(0,24),phase:"chosen",
    action:"lookAt",target:"visitor",focus:"visitor"};
  const calls=[],poll=Promise.withResolvers(),chat=Promise.withResolvers();
  const env={s,choice,payload,calls,live:true,captures:0};
  provideLens(()=>true);
  const api=async(name,data,signal)=>{
    calls.push({name,data,signal});
    if(name==="studio-chat")return chat.promise;
    if(data.op==="poll"){
      poll.resolve();
      if(env.delay)await env.delay.promise;
      return {ok:true,eyes:choice};
    }
    return {ok:true};
  };
  env.start=()=>studioTurn(api,payload,s,()=>env.live);
  env.chosen=async()=>{await poll.promise;await flush();};
  env.render=(frame=shot)=>{
    s.now+=1;
    residentView({s},()=>true,(_,view)=>{
      env.captures++;env.focus=view.focus;return frame;
    },api);
  };
  env.finish=(eyes={id:choice.id,phase:"used",proof})=>
    chat.resolve({ok:true,id:payload.id,say:"reply",eyes});
  return env;
}

for(const verdict of ["matched","mismatch","rejected"]){
  test("one chosen chat frame, Inspector receipt: "+verdict,async t=>{
    const e=setup(),turn=e.start();
    assert.deepEqual(e.calls[0].data,{...e.payload,lens:true});
    assert.equal(e.captures,0);
    await e.chosen();
    assert.deepEqual(e.calls[1].data,{op:"poll",id:e.payload.id});
    e.render();e.render();
    assert.equal(e.captures,1);
    assert.equal(e.focus,e.choice.focus);
    assert.deepEqual(e.calls.map(x=>x.name),["studio-chat","studio-view","studio-view"]);
    assert.deepEqual(e.calls[2].data,{op:"submit",id:e.payload.id,viewId:e.choice.id,...shot});
    e.finish({id:e.choice.id,phase:verdict==="rejected"?"failed":"used",
      proof:verdict==="mismatch"?"0".repeat(64):proof});
    assert.equal((await turn).say,"reply");
    const state=()=>panel.find("vl-info").find("vl-receipt").dataset.phase;
    // The reply can arrive before the local frame comparison finishes.
    await t.waitFor(()=>assert.notEqual(state(),"used"),{timeout:3000,interval:5});
    assert.equal(state(),verdict);
    const tabs=()=>panel.find("vl-bar").find("tr-range").children;
    tabs()[1].onclick();
    assert.equal(panel.find("vl-stage").children[0].src,shot.image);
    assert.equal(panel.find("vl-stage").children.length,5);
    tabs()[0].onclick();
    assert.equal(panel.find("vl-stage").children.length,1);
    assert.equal(e.calls.length,3);
    hide();
    assert(!panel.find("vl-stage"));
  });
}

for(const mode of ["interrupt","stale","private","hidden","invalid","late"]){
  test("no pixels after "+mode+"; original chat still completes",async()=>{
    const e=setup();
    if(mode==="invalid")e.choice.focus="unregistered";
    if(mode==="late")e.delay=Promise.withResolvers();
    const turn=e.start();
    await e.chosen();
    if(mode==="stale")e.live=false;
    if(mode==="hidden")hide();
    if(mode==="interrupt"||mode==="late")interruptStudioView();
    if(mode==="late"){e.delay.resolve();await flush();assert(e.calls[1].signal.aborted);}
    e.render({reason:"private"});
    assert.equal(e.captures,mode==="private"?1:0);
    assert.equal(e.calls.length,mode==="late"?2:3);
    if(mode!=="late")assert.deepEqual(e.calls[2].data,
      {op:"submit",id:e.payload.id,viewId:e.choice.id});
    assert(!e.s.house.gaze);
    e.finish({phase:"failed",id:e.choice.id});
    assert.equal((await turn).say,"reply");
  });
}

test("existing life ticket is not consumed by chat; hidden chat is text only",async()=>{
  const e=setup();
  receiveSight(e.s,e.choice);
  const turn=e.start();
  assert(e.calls[0].data.lens);
  e.choice.id="1".repeat(24);
  await new Promise(r=>setTimeout(r,270));
  assert.equal(e.calls.length,1);
  e.render();
  await e.chosen();
  e.render();e.finish();await turn;
  assert.equal(e.captures,2);
  assert.deepEqual(e.calls.map(x=>x.name),["studio-chat","eye","studio-view","studio-view"]);
  assert.notEqual(e.calls[1].data.id,e.calls[3].data.viewId);
  const offline=setup();
  hide();
  const text=offline.start();
  offline.finish();await text;
  assert.deepEqual(offline.calls.map(x=>x.data),[offline.payload]);
});
