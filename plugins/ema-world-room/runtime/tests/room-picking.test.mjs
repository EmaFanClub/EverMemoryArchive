import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as T from "three";
import * as ai from "../scene/entry.mjs";
import {roomMeshes} from "../client/room-meshes.mjs";
import {orbitRoom} from "../client/dollhouse.mjs";
import {createSofa} from "../rig/sofa.mjs";
import {buildShelves} from "../rig/shelves.mjs";
import {createVanity} from "../rig/vanity.mjs";
import {waterStation} from "../rig/dispenser.mjs";
import {fixtures} from "../rig/house-lights.mjs";
import {createPlantRig} from "../rig/plants.mjs";

const vec=(...a)=>new T.Vector3(...a);
function lens(at,to){
  const cam=new T.PerspectiveCamera(55,1180/738,.013,1600);
  cam.position.set(...at);cam.lookAt(...to);cam.updateMatrixWorld();return cam;
}
function setup(room=new T.Group()){
  const scene=new T.Scene(),stage=new T.Group(),world={room};
  room.name="HD0";scene.add(room,stage);
  const s=ai.initial();ai.liveStage(s);ai.setWorldObjects(s,true);
  assert(ai.mergeHome(s,{status:"ready",activity:"resting",age:0,timing:{at:1797696200,seq:2},
    habitat:{v:1,at:"desk",hand:null,revision:3,layout:0,vase:false,bins:{table:[10,9,8],tray:[],night:[],sofa:[2]},version:null,page:null},
    home:{v:1,rev:2,active:null,available:[],cups:[0,0],plates:[0,0],visitor:["check_shelf","lamp_dim"],
      state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}},ai.residentPose));
  function point(cam,xyz){
    scene.updateMatrixWorld(true);
    const p=vec(...xyz).project(cam);
    assert(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1,"fixture off camera");
    return ai.pointRain(s,{cam,stage,world,actors:[],w:1180,h:738,x:(1+p.x)*590,y:(1-p.y)*369});
  }
  return {s,world,stage,point};
}
function box(parent,name,x=0,z=-2){
  const o=new T.Mesh(new T.BoxGeometry(.12,.1,.05),new T.MeshBasicMaterial());
  o.name=name;o.position.set(x,.7,z);parent.add(o);return o;
}
function choose(s,card,id,ports){
  const m=ai.expandRain(s,card);
  assert.equal(new Set(m.choices.map(c=>c.id)).size,4);
  return ai.chooseRain(s,card,[],id,m.token,ports);
}
test("held props and transparent glass are picked at render depth, never behind an occluder",()=>{
  const {point,stage,world}=setup();
  const cam=lens([0,.7,11],[0,.7,-2]),pos=[0,.7,-2];
  const daily=new T.Group();daily.name="HD0.daily";stage.add(daily);
  const prop=box(daily,"HD0.hand.phone");
  const wall=box(world.room,"wall",0,-1);
  assert.equal(point(cam,pos),undefined);
  wall.visible=false;
  assert.deepEqual(point(cam,pos).hit,{kind:"phone"});
  for(const key of ["desk","table"]){
    prop.name="HD0.hand.coffee."+key;
    assert.deepEqual(point(cam,pos).hit,{kind:"coffee",key});
  }
  daily.visible=false;
  const glass=world.cup=box(stage,"HD0.cup");
  glass.material.transparent=true;glass.material.opacity=.24;
  assert.equal(point(cam,pos).hit.kind,"cup");
  wall.visible=true;assert.equal(point(cam,pos),undefined);
  wall.visible=false;glass.visible=false;assert.equal(point(cam,pos),undefined);
});
test("oblique near clip ignores only geometry already sliced away by the lens",()=>{
  const {point,stage,world}=setup(),cam=lens([0,.7,0],[0,.7,-2]);
  const daily=new T.Group();daily.name="HD0.daily";stage.add(daily);
  box(daily,"HD0.hand.phone",1.2,-2);
  box(world.room,"wall",.564,-.94);
  assert.equal(point(cam,[1.2,.7,-2]),undefined);
  cam.near=1;cam.updateProjectionMatrix();
  assert.equal(point(cam,[1.2,.7,-2]).hit.kind,"phone");
});
test("sofa pillows expose the exact pad from the first ring; don't put down the other one",()=>{
  const {point,s,stage}=setup(),cam=lens([0,.7,7],[0,.7,-2]);
  const group=new T.Group();group.name="HD0.sofa";stage.add(group);
  const mesh=box(group,"seam"),calls=[],ports={perform:c=>calls.push(c)};
  for(const key of [0,1]){
    mesh.userData.sofa=key;
    const card=point(cam,[0,.7,-2]);
    assert.equal(card.hit.key,key);
    assert(choose(s,card,"hold",ports));
    assert(choose(s,card,"back",ports));
    assert(!choose(s,card,"put",ports));
    s.sofa.pads[key].who=0;
    assert(choose(s,card,"put",ports));
    s.sofa.pads[key].who=-1;
  }
  assert.deepEqual(calls,["sofa:lap:0:0","sofa:back:0:0","sofa:put:0","sofa:lap:0:1","sofa:back:0:1","sofa:put:0"]);
});
test("cover click never reads another volume: preserve ID zero, stack order and stale guard",t=>{
  const {point,s,stage}=setup(),cam=lens([0,.7,7],[0,.7,-2]);
  const group=new T.Group();group.name="HD0.shelves";stage.add(group);
  const mesh=box(group,"cover"),access=Symbol.for("HD0.shared.books"),old=globalThis[access],writes=[];
  globalThis[access]=Object.assign((...a)=>writes.push(a),{writable:page=>page===s});
  t.after(()=>{globalThis[access]=old});
  mesh.userData.shelf=0;
  const card=point(cam,[0,.7,-2]);
  assert(card.wheel);
  assert(choose(s,card,"toTable",{}));
  assert.deepEqual(writes,[[0,"shelf","table"]]);
  mesh.userData.shelf=9;
  assert(!choose(s,point(cam,[0,.7,-2]),"read",{}));
  mesh.userData.shelf=8;
  const top=point(cam,[0,.7,-2]),menu=ai.expandRain(s,top);
  s.library.bins.table.push(0);
  assert(!ai.chooseRain(s,top,[],"read",menu.token,{}));
  mesh.userData.shelf=0;
  assert(choose(s,point(cam,[0,.7,-2]),"read",{perform:c=>ai.perform(s,c)}));
  // Selection reserves the exact ID, but the cover stays put until arrival.
  assert.equal(s.activities.actors[0].book,null);
  assert.equal(s.activities.flow.memo.summary.volume,0);
  const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
  for(let i=0;i<1200&&s.activities.flow;i++) ai.step(s,{x:0,z:0},cfg,1/30);
  assert.equal(s.activities.flow,null);
  assert.equal(s.activities.actors[0].book.id,0);
  assert.equal(s.library.loans[0],0);
});
test("original room camera: cushions, real and decorative books, phone and mug edges across three distances",
  {skip:!process.env.HD0_ITEM_ROOM},t=>{
    const data=readFileSync(process.env.HD0_ITEM_ROOM),start=4+data.readUInt32LE(0);
    const entry=JSON.parse(data.subarray(4,start).toString()).files[0];
    assert.equal(entry.name,"room.bin");
    const {all:room}=roomMeshes(data.buffer.slice(data.byteOffset+start,data.byteOffset+start+entry.size));
    const {point,world,s,stage}=setup(room),view=ai.homePose(s);
    const plants=Symbol.for("HD0.plants.mesh"),old=globalThis[plants];
    t.after(()=>{globalThis[plants]=old});
    createPlantRig(stage)(view,[{},{}]);createVanity(stage).pose(view,[{},{}]);
    waterStation(stage);fixtures(stage.parent,room,stage)([true,true]);
    const lib=buildShelves(stage,room,s.library.spines);world.library=lib.root;
    lib.update(s,[{},{}]);createSofa(stage).pose(s,[{},{}]);world.sofa=stage.getObjectByName("HD0.sofa");
    const checks=[
      ["pillow",0,2.739,.6,-1.55],["pillow",1,2.739,.6,-2.4999],
      ["bedPillow",null,4.75,.59,-3.98],["bedPillow",null,4.34,.61,-4.21],
      ["decorBook",null,3.546,.458,-4.131],
      ["shelf",8,1.4143,.448,-2.206],["shelf",0,.289,.515,-3.196],["shelf",2,2.38,.437,-2.104],
      ["phone",null,3.78,.429,-4.11],["phone",null,3.808,.428,-4.113],
      ["coffee","table",1.37,.454,-1.76],["coffee","table",1.37,.448,-1.719],
      ["coffee","desk",3.55,.8,-.56],["coffee","desk",3.551,.817,-.599],
    ];
    for(const zoom of [0,4.5,6.8]){
      const middle=[3.55,.62,-3.425],cam=lens(middle,[0,0,0]);
      if(zoom){
        orbitRoom(cam,{room},null,vec(.1,.999,.025).normalize(),zoom,.033,true);
        cam.lookAt(...middle);cam.updateProjectionMatrix();cam.updateMatrixWorld();
      }
      for(const [kind,key,x,y,z] of checks){
        const eye=x<1.1?[1.5,1,z]:kind==="pillow"?[1.34,1.23,z+.19]:
          z>-.9?[3.97,1.2,-1.72]:[x-.68,y+.99,z+.25];
        const pos=[x,y,z],card=point(zoom ? cam : lens(eye,pos),pos);
        assert.deepEqual([card?.hit.kind,card?.hit.key??null],[kind,key],zoom+"/"+kind+"/"+key);
        assert(card.wheel);
      }
      if(zoom===6.8){
        for(const [kind,pos] of [["basin",[.406,.97,-4.766]],["dispenser",[3.256,.78,-6.016]],
            ["light",[2.75,1.39,-.55]],["home",[.273,1.44,-3.575]],["home",[.12,2.31,-3.52]]])
          assert.equal(point(cam,pos)?.hit.kind,kind);
      }
    }
  });

import {prepareHandset,visitorHandRig} from "../rig/hand-items.mjs";
import {createVinyl} from "../rig/vinyl.mjs";
test("one phone, two mugs: mounted hardware never revives their old surfaces across orbit and removal",
 {skip:!process.env.HD0_ITEM_ROOM},()=>{
  const data=readFileSync(process.env.HD0_ITEM_ROOM),start=4+data.readUInt32LE(0);
  const entry=JSON.parse(data.subarray(4,start).toString()).files[0];
  const {all:room}=roomMeshes(data.buffer.slice(data.byteOffset+start,data.byteOffset+start+entry.size));
  const {stage}=setup(room),props=new T.Group();
  const scene=stage.parent;
  stage.add(props);
  prepareHandset(stage);
  createVinyl(stage,room);
  const grip=visitorHandRig(stage,props),rig={pos:()=>vec(3,1,-2)};
  const cam=lens([3,1,-2],[3,0,-2]),view={room,pan:vec()};
  const ray=new T.Raycaster();
  const cupAt=(x,y,z)=>{
    scene.updateMatrixWorld(true);
    ray.set(vec(x,y,z),vec(0,-1,0));
    return ray.intersectObject(room,true)[0]?.object?.material?.name;
  };
  for(const [hand,x,y,z,mat] of [["phone",3.78,.52,-4.11,"M_BlackGlass"],["desk",3.55,.89,-.56,"M_Coffee"],["table",1.37,.54,-1.76,"M_Coffee"]]){
    assert.equal(cupAt(x,y,z),mat);
    orbitRoom(cam,view,null,vec(.1,.99,.1).normalize(),6.8,.033,true);
    grip({now:5,itemTrip:{hand,claim:{phase:"use",since:4}},p:{yaw:0}},rig);
    orbitRoom(cam,view,null,vec(.5,.2,.9).normalize(),1.5,.033,true);
    assert.equal(props.children.length,1);
    assert.equal(cupAt(x,y,z),hand==="phone"?"M_OakDark":"M_Cork");
    if(hand==="table")scene.remove(stage);else grip({},rig);
    assert.equal(props.children.length,0);
    assert.equal(cupAt(x,y,z),mat);
  }
});
