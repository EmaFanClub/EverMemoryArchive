import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Scene, Group, PerspectiveCamera, Vector3 } from "three";
import { roomMeshes } from "../client/room-meshes.mjs";
import { pointOfView } from "../client/camera.mjs";
import { createLaundry } from "../rig/laundry.mjs";
import { stationAt } from "../scene/rain-stations.ts";
import * as ai from "../scene/entry.mjs";

const cfg = JSON.parse(readFileSync(new URL("../client/tuning.json", import.meta.url)));
const path = ["things", "living", "linen", "shirt"];
function visit() {
  const s = ai.initial(), requests = [];
  ai.liveStage(s);
  ai.setWorldObjects(s, true);
  assert(ai.mergeHome(s, {
    status:"ready", activity:"resting", age:0, timing:{at:1797696200, seq:2},
    habitat:{v:1, at:"sofaWindow", hand:null, revision:3, layout:0, vase:false,
      bins:{table:[10,9,8], tray:[], night:[2], sofa:[]}, version:null, page:null},
    home:{v:1, rev:2, active:null, available:[], cups:[0,0], plates:[0,0], visitor:["laundry"],
      state:[0,0,0,0,2,0], plants:[[0,87],[5,3],[80,50],[15,31]]},
  }, ai.residentPose));
  const ports = { perform:cmd=>ai.perform(s,cmd), serve:req=>requests.push(req), compose:assert.fail };
  ai.bindVisit(s, ports);
  const step = (x=0) => ai.step(s, {x,z:0}, cfg, 1/30);
  const until = done => {
    for (let i=0; i<12000; ++i) {
      if (done()) return;
      step();
    }
    assert.fail(JSON.stringify([s.laundry?.job,s.laundryNote]));
  };
  step();
  const choose = (id, card=ai.pointRain(s), trail=path) => {
    const page = ai.expandRain(s,card,trail);
    assert.equal(new Set(page.choices.map(a=>a.id)).size,4);
    assert(ai.chooseRain(s,card,trail,id,page.token,ports), JSON.stringify(page.choices));
  };
  return { s, requests, step, until, choose };
}

test("normal live wheel washes, dries, folds and returns the shirt independently of the writer", () => {
  const {s, requests, choose, until} = visit();
  const before = structuredClone(s.house.dwelling), seat = s.places.roles[1].seat;
  choose("wash");
  const {shirt, towel} = s.laundry.items, stages = new Set();
  until(() => {
    const job = s.laundry.job;
    if (!job) return true;
    assert.equal(job.id,"shirt");
    assert.equal(job.maker,0);
    assert.equal(job.held, shirt.at === "hand");
    stages.add(job.phase);
    return false;
  });
  assert.equal([...stages].join("/"), "walk/lift/sink/scrub/wring/carry/lower/clip/raise/away");
  assert.equal(shirt.at,"line");
  assert.equal(shirt.washedBy,0);
  assert.equal(shirt.hungBy,0);
  assert(shirt.wet > 0);
  choose("drying");
  assert(!s.laundry.job);
  choose("air");
  until(()=>shirt.wet===0);
  assert(!s.laundry.job);
  choose("collect");
  until(()=>s.laundry.job?.phase==="fold");
  until(()=>!s.laundry.job);
  assert.equal(shirt.returnedBy,0);
  assert.equal(shirt.at,"home");
  assert.equal(towel.at,"home");
  assert.equal(towel.washedBy,null);
  assert.deepEqual(requests,[]);
  assert.deepEqual(s.house.dwelling,before);
  assert.equal(s.places.roles[1].seat,seat);
  assert.equal(s.house.local,false);
});

test("only the white towel uses the shared rack; unsupported, forged and actor-1 cues never do", () => {
  const {s,requests,choose} = visit();
  for (const cue of ["laundry:wash:1:shirt","laundry:wash:0:towel:extra","laundry:wash:0:shoe",
    "laundry:collect:1:towel","laundry:use:0:shirt"]) ai.perform(s,cue);
  assert(!s.laundry?.job);
  assert.deepEqual(requests,[]);
  choose("laundry",ai.pointRain(s),["things","living","linen","towel"]);
  ai.perform(s,"laundry:wash:0:towel");
  assert.deepEqual(requests,Array(2).fill({skill:"laundry",revision:3,serial:2}));
  s.house.objectsGranted=false;
  ai.perform(s,"laundry:wash:0:towel");
  assert.equal(requests.length,2);
  assert(!s.laundry?.job);
});

test("WASD and stop both return the interrupted shirt without claiming a wash", () => {
  for (const wasd of [true,false]) {
    const {s,step,until,choose} = visit();
    choose("wash");
    until(()=>s.laundry.job?.tap);
    if (wasd) step(1);
    else choose("stop");
    until(()=>!s.laundry.job);
    assert(s.laundry.last.cancelled);
    assert.equal(s.laundry.items.shirt.at,"home");
    assert.equal(s.laundry.items.shirt.washedBy,null);
  }
});

test("wardrobe faces never offer laundry; the shirt inspection and rail cameras include the garment", t => {
  for (const y of [.17,.92,1.72,2.15])
    assert.equal(stationAt({x:1.4,y,z:-3.78},"M_Wood"), undefined);
  const key = Symbol.for("HD0.objects.view");
  t.after(()=>{delete globalThis[key];delete globalThis.innerWidth;delete globalThis.innerHeight;});
  globalThis.innerWidth=1191; globalThis.innerHeight=971;
  const cam=new PerspectiveCamera(49,1191/971,.013,130);
  for (const [id,at] of [["shirt",[1.5,.52,-4.576]],["line",[6.765,1.68,-1.11]],["line",[6.765,1.68,-2.59]]]) {
    globalThis[key]="shelf:linen-"+id;
    pointOfView(cam,{stable:true,mode:0,pan:new Vector3()},new Vector3(2,.59,-3),.47,.41,2.42,1/60,true,()=>100);
    const p = new Vector3(...at).project(cam);
    assert(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<1);
  }
});

test("original HD0 triangles distinguish the wardrobe, shared towel, shirt, clips and wash basin",
  { skip: !process.env.HD0_ITEM_ROOM }, t=>{
    const data=readFileSync(process.env.HD0_ITEM_ROOM), start=4+data.readUInt32LE(0);
    const entry=JSON.parse(data.subarray(4,start).toString()).files[0];
    assert.equal(entry.name,"room.bin");
    const {all:room}=roomMeshes(data.buffer.slice(data.byteOffset+start,data.byteOffset+start+entry.size));
    const scene=new Scene(), stage=new Group(), {s,choose,until}=visit();
    room.name="HD0";
    scene.add(room,stage);
    const draw=createLaundry(stage);
    t.after(()=>{delete globalThis[Symbol.for("HD0.laundry.mesh")];delete globalThis[Symbol.for("HD0.laundry.view")];});
    function pick(eye, target) {
      draw(ai.homePose(s),[]);
      scene.updateMatrixWorld(true);
      const cam=new PerspectiveCamera(49,1191/971,.013,130);
      cam.position.set(...eye);cam.lookAt(...target);cam.updateMatrixWorld();
      return ai.pointRain(s,{cam,stage,world:{room},w:1191,h:971,x:595.5,y:485.5});
    }
    assert.equal(pick([1.4,.92,-2.88],[1.4,.92,-3.78]),undefined);
    const basin=pick([.98,.84,-5.05],[.39,.75,-5.008]);
    assert.equal(basin.hit.kind,"basin");
    assert(ai.expandRain(s,basin,["linen","shirt"]).choices.some(x=>x.id==="wash"));
    assert.equal(pick([1.712,.8,-5.566],[1.5,1.04,-4.556]).hit.key,"laundry:towel");
    const rail=[6,1.02,-1.86];
    assert.equal(pick(rail,[6.78,2.075,-1.385]).hit.key,"laundry:line");
    const shirt=pick([1.712,.655,-5.566],[1.5,.52,-4.576]);
    assert.equal(shirt.hit.key,"laundry:shirt");
    choose("wash",shirt,[]);
    until(()=>!s.laundry.job);
    const hung=pick(rail,[6.765,1.68,-1.11]);
    assert.equal(hung.hit.key,"laundry:shirt");
    assert.equal(ai.expandRain(s,hung).choices[0].id,"drying");
    assert.notEqual(pick([1.712,.655,-5.566],[1.5,.52,-4.576])?.hit.key,"laundry:shirt");
  });
