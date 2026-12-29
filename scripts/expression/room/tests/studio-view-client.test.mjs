import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { visualPacket,visualDigest } from "../../../../packages/ema/src/cognition/vision.ts";
import { describeExposure,offerConversationSight,sightTool } from "../../../../packages/ema/src/cognition/conversation-sight.ts";
import { dispatchStudio,studioBridge } from "../server/studio.mjs";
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
  marks:[{id:"visitor",view:"A",box:[4,4,480,960]},{id:"visitor",view:"D",box:[60,90,975,910]}]};
const packet=visualPacket({...shot,focus:"visitor"},roomEntities);
const proof=await visualDigest(shot.image,packet.text);

const oldDocument=globalThis.document;
globalThis.document=Object.assign(new EventTarget(),{hidden:false,createElement:()=>new Element()});
const {provideLens,studioTurn,interruptStudioView,residentView,showSight}=
  await import("../client/resident-view.mjs");
const panel=new Element(),close=showSight(panel);
const hide=()=>{document.hidden=true;document.dispatchEvent(new Event("visibilitychange"));};
afterEach(()=>{hide();document.hidden=false;});
after(()=>{close();if(oldDocument)globalThis.document=oldDocument;else delete globalThis.document;});

test("a live Studio turn can choose one view and verify its private receipt",async t=>{
  const id=randomUUID(),client=randomUUID(),viewId="a".repeat(24);
  const room={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"],
    awareness:{activity:"resting",near:"near",recent:[]}};
  const frame={status:"ready",activity:"resting",habitat:{revision:7},home:{rev:3,available:[]}};
  const s={house:{revision:7},now:0},poll=Promise.withResolvers(),calls=[];
  let observed,parts;
  // Exercise the real voluntary choice, validation and proof. Only the host
  // transport and visual description provider are in-memory substitutes.
  const studio=studioBridge(null,{exchange:async(_words,_room,_turn,_lookup,see)=>{
    const tool=sightTool(offerConversationSight({
      id:viewId,current:()=>true,targets:["visitor"],details:["visitor"],
      async inspect(aim){
        const raw=await see({...aim,id:viewId});
        const input=raw&&visualPacket({...raw,focus:aim.focus},roomEntities);
        if(input)return describeExposure({
          hold:()=>1,settle(){},digest:visualDigest,
          async *run(_system,input,done){
            parts=input;
            yield {event_type:"content",content_items:[{type:"text.done",text:"fixture"}]};
            done("completed",{});
            yield {event_type:"stop",finish_reason:"stop"};
          },
        },input,aim);
      }
    }));
    observed=await tool.world("lookAt",{target:"visitor",focus:"visitor"},()=>{});
    return {state:"done",say:"reply",eyes:{...tool.receipt,...shot,keepPhoto:"true"}};
  }});
  t.after(()=>studio.close());
  const api=async(name,data)=>{
    calls.push(name);
    if(name==="studio-chat")return dispatchStudio({client,...data},
      {studio,observer:{read:()=>frame},objects:true,seats:{remember(){}}});
    const reply=studio.view({client,...data});
    if(data.op==="poll")poll.resolve(reply);
    return reply;
  };
  provideLens(()=>true);
  const turn=studioTurn(api,{id,words:"test",confirm:true,revision:7,room},s,()=>true);
  assert.equal((await Promise.race([poll.promise,turn])).eyes?.phase,"chosen");
  await flush();
  let captures=0;
  s.now=1;
  for(let i=0;i<2;i++)residentView({s},()=>true,()=>{captures++;return shot;});
  const reply=await turn;
  assert.equal(captures,1);
  assert.deepEqual(calls,["studio-chat","studio-view","studio-view"]);
  assert.deepEqual(parts[1],packet.part);
  assert.equal(observed.stage,"observed");
  assert.deepEqual(reply,{ok:true,id,say:"reply",eyes:{id:viewId,phase:"used",proof}});
  await t.waitFor(()=>assert.equal(panel.find("vl-info").find("vl-receipt").dataset.phase,"matched"));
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
    });
  };
  env.finish=(eyes={id:choice.id,phase:"used",proof})=>
    chat.resolve({ok:true,id:payload.id,say:"reply",eyes});
  return env;
}

for(const verdict of ["matched","mismatch","rejected","unconfirmed"]){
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
    e.finish({id:verdict==="unconfirmed"?"b".repeat(24):e.choice.id,phase:verdict==="rejected"?"failed":"used",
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

for(const mode of ["interrupt","stale","private","hidden","invalid","late","expired","revoked"]){
  test("no pixels after "+mode+"; original chat still completes",async()=>{
    const e=setup();
    if(mode==="invalid")e.choice.focus="unregistered";
    if(mode==="late")e.delay=Promise.withResolvers();
    const turn=e.start();
    await e.chosen();
    if(mode==="stale")e.live=false;
    if(mode==="expired")e.s.now+=2;
    if(mode==="revoked")provideLens(()=>false);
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

test("an interruption inside capture discards the pixels and ends the view once",async()=>{
  const e=setup(),turn=e.start();
  await e.chosen();
  e.s.now=1;
  residentView({s:e.s},()=>true,()=>{interruptStudioView();return shot;});
  e.finish(null);await turn;
  assert.equal(e.calls.length,3);
  assert.deepEqual(e.calls[2].data,{op:"submit",id:e.payload.id,viewId:e.choice.id});
  assert(!panel.find("vl-stage"));
  assert.equal(panel.find("vl-info").find("vl-receipt").dataset.phase,"cancelled");
});

test("a replayed view ID cannot open the camera on a later chat turn",async()=>{
  const first=setup(),turn=first.start();
  await first.chosen();first.render();first.finish();await turn;
  assert.equal(first.captures,1);
  const other=setup();
  other.choice.id=first.choice.id;
  const replay=other.start();
  await other.chosen();other.render();other.finish(null);await replay;
  assert.equal(other.captures,0);
  assert.deepEqual(other.calls[2].data,{op:"submit",id:other.payload.id,viewId:first.choice.id});
});

for(const mode of ["hidden","ungranted","stale"]){
  test("text only when "+mode+" at turn start",async()=>{
    const e=setup();
    if(mode==="hidden")hide();
    if(mode==="ungranted")provideLens(()=>false);
    if(mode==="stale")e.live=false;
    const turn=e.start();
    e.render();e.finish(null);await turn;
    assert.deepEqual(e.calls.map(x=>x.name),["studio-chat"]);
    assert.deepEqual(e.calls[0].data,e.payload);
    assert.equal(e.captures,0);
  });
}
