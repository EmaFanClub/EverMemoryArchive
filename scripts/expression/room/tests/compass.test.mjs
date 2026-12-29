import test from "node:test";
import assert from "node:assert/strict";
import { PerspectiveCamera, Vector3 } from "three";
import { actionsFor, nearestTarget, confirmAction, resolveAction, targets } from "../scene/action-map.mjs";
import { pointOfView } from "../client/camera.mjs";
import { perform } from "../scene/entry.mjs";
import { page } from "./page-fixture.mjs";
import { PLACE_ACTIONS } from "../scene/places.mjs";
import { dayBook } from "../scene/activities.mjs";

test("pointing does not commit: nearest visible rig wins; walls and hidden targets block",()=>{
  const hits=[{target:"fish",distance:2},{target:"me",distance:1}];
  assert.equal(nearestTarget(hits),"me");
  assert.equal(nearestTarget(hits,.77),null);
  assert.equal(nearestTarget([{target:"other",distance:.1},{target:"fish",distance:-1}]),null);
  assert.equal(nearestTarget([]),null);
});

test("controller and desktop share typed actions, not simulated keys or free text",()=>{
  const rows = Object.keys(targets);
  const labels = new Set();
  const events=[];
  const ports=Object.fromEntries(["trip","walk","panel","reading","more"].map(name=>[name,(...p)=>events.push([name,...p])]));
  for (const name of rows) {
    const items=actionsFor(name);
    assert(items.length>0&&items.length<=9);
    for (const item of items) {
      assert(!labels.has(name+":"+item.id));labels.add(name+":"+item.id);
      assert.equal(resolveAction(name,item.id),item);
      if(item.kind==="more") rows.push(item.id);
      if(item.kind==="trip") {
        if(item.cue.startsWith("life:"))assert(Object.hasOwn(dayBook,item.cue.slice(5)));
        else assert(Object.hasOwn(PLACE_ACTIONS,item.cue));
      }
      assert(confirmAction(name,item.id,ports));
    }
  }
  assert.equal(confirmAction("room","hug",ports),false);
  assert.equal(confirmAction("__proto__","constructor",ports),false);
  assert.equal(confirmAction("fish","studio-chat",ports),false);
  assert.equal(events.length,labels.size);
  assert.deepEqual(events.filter(([k])=>k==="walk"),[["walk",0],["walk",1],["walk",2]]);
  assert(events.some(([kind,name,x])=>kind==="panel"&&name==="home"&&x==="tea"));
});

test("choosing my sofa starts a visit; the other role is not pulled into rehearsal",t=>{
  const p=page(t),{s}=p;
  p.watch();
  assert.deepEqual(p.wire,[]);
  const guest=structuredClone(s.a);
  confirmAction("me","sofa",{trip:cmd=>perform(s,cmd)});
  assert(!s.house.local);
  p.view.frame();
  assert.equal(p.latest.type,"view");
  assert(p.latest.chat);
  assert.deepEqual(s.a,guest);
  confirmAction("pair","sofa",{trip:cmd=>perform(s,cmd)});
  assert(!s.house.local);
  assert.deepEqual(s.a,guest);
});

test("visitor optics: menus, resident seats, activities and reading never steer the three views",t=>{
  const name=s=>Symbol.for("HD0."+s);
  const old=new Map();
  function set(k,v){if(!old.has(k))old.set(k,globalThis[k]);globalThis[k]=v;}
  t.after(()=>{for(const [k,v] of old){if(v==null)delete globalThis[k];else globalThis[k]=v;}});
  set("innerWidth",1280);set("innerHeight",720);
  const cam=new PerspectiveCamera(49,1280/720,.02,90);
  for(const mode of [0,1,2]){
    const view={stable:true,mode,fov:72,pan:new Vector3(.1,0,0),pos:new Vector3(2,1,-3)};
    const frame=(first=false,x=3.47)=>{
      pointOfView(cam,view,new Vector3(x,.59,-3.17),1.08,.46,2.86,1/60,first,()=>100);
      return [cam.position.toArray(),cam.quaternion.toArray(),cam.projectionMatrix.toArray()];
    };
    set(name("objects.view"),false);
    const base=frame(true);
    for (const [id,data] of [["personal",1],["seats",{j:1}],["daily",{id:"sleep",k:1}],
      ["paper",{age:9,wide:true}],["climate",{unit:true}],["meal",{cut:true}],["plants",{}]]){
      set(name(id+".view"),data);
      assert.deepEqual(frame(),base);
    }
    set(name("objects.view"),"shelf:sofa");
    if(!mode)assert.notDeepEqual(frame(),base);else assert.deepEqual(frame(),base);
    set(name("objects.view"),false);
    assert.deepEqual(frame(),base);
    const next=frame(false,4.47);
    assert(next[1].every((v,i)=>Math.abs(v-base[1][i])<1e-12));
    if(mode===2) assert.deepEqual(next[0],base[0]);
    else assert(next[0][0]>base[0][0]&&next[0][0]-base[0][0]<.3);
  }
});