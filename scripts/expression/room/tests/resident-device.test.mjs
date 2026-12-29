import test from "node:test";
import assert from "node:assert/strict";
import { reduceFrame } from "../../../../packages/ema/runtime/hd0/frame.mjs";
import { studioBridge } from "../server/studio.mjs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { randomUUID } from "node:crypto";
import { Group, Quaternion, Vector3 } from "three";
import { residentIdentity, residentNode } from "../server/identity.mjs";
import { readFrame, residentCommand } from "../server/resident.mjs";
import { initial, liveStage, mergeHome, residentPose, homePose } from "../scene/entry.mjs";
import { household, residentDevice } from "../scene/household-state.mjs";
import { createActivities } from "../rig/activities.mjs";
import { showResidentHandset } from "../rig/hand-items.mjs";

const at=1797696200, begin=(at-5)*1000;
const phone={world:"qqbot",via:"phone",phase:"active",begin,until:begin+20000};
function frame(device,seq=3,place="sofaInner",activity="reading"){
  const home={v:1,rev:1,active:null,available:[],device,
    state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]};
  return {status:"ready",activity,seq,auth:false,age:0,timing:{seq,at,since:at-8,next:at+99},
    habitat:{v:1,at:place,hand:null,revision:2,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},home};
}
function room(f){
  const s=initial();liveStage(s);
  assert(mergeHome(s,f,residentPose));
  return s;
}
const {dayPose}=createActivities({});
const body=()=>({hip:new Vector3(),q:new Quaternion(),head:new Quaternion(),spine:new Quaternion(),
  arms:[{p:new Vector3()},{p:new Vector3()}]});

test("the local feed reducer and UI allow only a bounded, content-free device",()=>{
  const bad=[{text:"hidden"},{account:"hidden"},{phase:"read"},{via:"desk"},{world:"other"},
    {begin:-1},{begin:1.5},{until:begin},{until:begin+120001}];
  const frames=[frame(phone),...bad.map(p=>frame({...phone,...p}))];
  assert.equal(readFrame(frames[0]).value.home,undefined);
  assert.deepEqual(readFrame(frames[0],true).value.home.device,phone);
  for(const f of frames.slice(1))assert.equal(household(f.home).device,undefined);
  for (const active of [false,true]) {
    const cmd=residentNode(active);
    assert.equal(cmd.includes("books.sock"),active);
    assert(!cmd.includes("systemctl"));
    assert(cmd.includes("EMA_EXPECTED_SERVICE="+residentIdentity.service+" "));
    assert.match(cmd,/node-v24\.\*\/bin/);
    assert.match(cmd,/\$HOME\/\.local\/bin:\$HOME\/\.penguin\/data\/bin:\$PATH/);
  }
  const command=residentCommand("fixture",{monitor:true}).at(-1);
  assert.match(command,/node --no-warnings -e /);
  assert(!/feed\.mjs|now\.json/.test(command));
  const rows=frames.map(f=>reduceFrame({...f,schema:1,status:"active",planner:{mode:"ready"},
    at,since:at-8,next_at:at+99},true,at).home);
  const raw=JSON.stringify(rows);
  assert.deepEqual(rows[0].device,phone);
  assert(rows.slice(1).every(w=>w.device===undefined));
  assert(!raw.includes("hidden"));
});

test("same-revision open, finish and removal use owner time, not the arrival clock",()=>{
  const s=room(frame(undefined,1));
  const merge=(d,seq)=>mergeHome(s,frame(d,seq),residentPose);
  merge({...phone,phase:"opening"},2);
  assert.equal(residentDevice(s).phase,"opening");
  merge(phone,3);
  assert.equal(homePose(s).residentDevice.time,5);
  s.now+=2;
  merge({...phone,phase:"posted"},4);
  assert.equal(homePose(s).residentDevice.phase,"posted");
  assert.equal(homePose(s).residentDevice.time,7);
  merge(undefined,5);merge(phone,3);
  assert.equal(residentDevice(s),undefined);
  assert.equal(homePose(s).residentDevice,undefined);
  const late=room(frame({...phone,until:at*1000}));
  assert.equal(homePose(late).residentDevice,undefined);
  const old=room(frame({...phone,until:begin+120000}));
  old.now+=33;
  assert.equal(residentDevice(old),undefined);
  const almost=room({...frame({...phone,until:begin+120000}),age:31});
  assert(residentDevice(almost));
  almost.now+=1;
  assert.equal(residentDevice(almost),undefined);
});

test("a sofa reader rests the existing book, then resumes with unchanged visitor, page and hands",()=>{
  const s=room(frame(phone));
  const before=structuredClone([s.p,s.a,s.activities,s.library,s.places]);
  const v=homePose(s);
  assert.equal(v.activities.actors[1].bookRest.k,1);
  assert.equal(v.activities.actors[1].book,s.activities.actors[1].book);
  const visitor=dayPose(body(),v,0),resident=dayPose(body(),v,1);
  assert.deepEqual(visitor,body());
  assert(resident.arms.every(a=>a.p.length()>.1));
  const mesh=new Group();
  showResidentHandset(mesh,{pos:n=>resident.arms[n==="HandL"?0:1].p},resident.q,v.residentDevice);
  assert(mesh.visible&&mesh.position.toArray().every(Number.isFinite));
  s.now+=15;
  assert.equal(homePose(s).residentDevice,undefined);
  assert.equal(homePose(s).activities.actors[1].bookRest,undefined);
  assert.deepEqual([s.p,s.a,s.activities,s.library,s.places],before);
});

test("computer borrows only the resident desk pose; no seat, visit, browser or shared action",()=>{
  const computer={...phone,via:"computer"};
  const s=room(frame(computer,1,"desk","resting")),v=homePose(s);
  assert.equal(v.residentDevice.via,"computer");
  assert.equal(v.daily,undefined);
  assert.equal(v.night,undefined);
  assert.deepEqual(dayPose(body(),v,0),body());
  assert(!dayPose(body(),v,1).head.equals(body().head));
  s.now+=2; // Keyboard beat at 5s, mouse beat at 7s.
  assert(dayPose(body(),homePose(s),1).arms[1].p.x>3);
  assert.equal(homePose(room(frame(computer))).residentDevice,undefined);
  s.house.local=true;
  assert.equal(residentDevice(s),undefined);
});

test("the existing bedtime handset wins; no second grip or override of a busy activity",()=>{
  const f=frame(phone,1,"bed","resting");
  f.home.active=["sleep",at-60,at+90];
  f.home.glance=[begin,phone.until,0];
  const v=homePose(room(f));
  assert.equal(v.residentDevice,undefined);
  assert.equal(v.night.slots[1].glance.lift,1);
  f.home.active=["cook",at-5,at+26];
  assert.equal(homePose(room(f)).residentDevice,undefined);
});

test("one phone or one inert desktop card, then neither; no cast or browser",t=>{
  // A synthetic Three.js stage and recording paint context, no web page,
  // camera, live renderer, accounts or model assets.
  const view=Symbol.for("HD0.daily.view");
  t.after(()=>{delete globalThis.document;delete globalThis[view];});
  globalThis.document={createElement(name){
    assert.equal(name,"canvas");
    const text=[];
    const context=new Proxy({fillText:value=>text.push(value),createLinearGradient:()=>({addColorStop(){}})},
      {get:(target,key)=>target[key]??(()=>{})});
    return {text,getContext:()=>context};
  }};
  const stage=new Group(),rig={pos:()=>new Vector3()};
  const {dayScene}=createActivities({stage,rigs:[rig,rig],actors:[{},{}],getController:()=>null});
  const render=f=>dayScene(homePose(room(f)),body(),body());
  render(frame(phone));
  const prop=stage.getObjectByName("bedside-phone"),screen=stage.getObjectByName("daily.desk");
  assert(prop.visible&&!screen.visible);
  render(frame({...phone,via:"computer"},4,"desk","resting"));
  assert(!prop.visible&&screen.visible);
  assert.deepEqual(screen.material.map.image.text,["QQ"]);
  assert.equal(globalThis[view],null);
  render(frame(phone,5));
  assert.equal(stage.getObjectsByProperty("name","bedside-phone").length,1);
  assert(prop.visible&&!screen.visible);
  const wash={id:"wash",phase:"doing",time:4,k:1,wash:{local:4}};
  const dry=homePose(room(frame(undefined,6)));
  dayScene({...dry,night:{slots:[null,wash],focus:1}},body(),body());
  const pad=stage.getObjectByName("vanity-pad");
  assert(pad.visible&&prop.visible&&Math.abs(prop.position.y-pad.position.y-.016)<1e-5);
  assert.equal(stage.getObjectsByProperty("name","bedside-phone").length,1);
  render(frame(undefined,6));
  assert(!pad.visible);
  assert(!prop.visible&&!screen.visible);
});

test("only a foreground device tuple crosses the read-only studio pipe",async()=>{
  const sent=[];
  const bridge=studioBridge("offline",{launch:()=>{
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});
    child.stdin.once("data",bytes=>{
      const req=JSON.parse(bytes);
      sent.push(req);
      const row={side:"peer",at:begin,text:"fixture",id:"not-for-display"};
      child.stdout.write(JSON.stringify({ok:true,begin,via:req.via,rows:[row],account:"not-for-display"}));
      queueMicrotask(()=>child.emit("close",0));
    });
    return child;
  }});
  const q={client:randomUUID(),via:"phone",begin};
  for(const bad of [{channel:"other"},{via:"tv"},{words:"send"},{op:"send"}])
    assert.deepEqual(await bridge.screen({...q,...bad}),{ok:false});
  assert.deepEqual(await bridge.screen(q),{ok:true,via:q.via,begin,rows:[{side:"peer",at:begin,text:"fixture"}]});
  bridge.close();
  assert.deepEqual(await bridge.screen(q),{ok:false});
  assert.deepEqual(sent,[{op:"qq-screen",via:"phone",begin}]);
});
