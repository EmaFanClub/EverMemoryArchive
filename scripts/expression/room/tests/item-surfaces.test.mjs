import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "three";
import * as ai from "../scene/entry.mjs";
import { createMeal } from "../rig/meal.mjs";
import { createTea } from "../rig/tea.mjs";
import { remoteRig } from "../rig/remote.mjs";
import { remoteState } from "../scene/remote.mjs";
import { roomMeshes } from "../client/room-meshes.mjs";
import { acquireItem } from "../../../../packages/ema/src/worlds/object-lifecycle.ts";

const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
const tick=(s,n,input={x:0,z:0})=>{for(let i=0;i<n;i++)ai.step(s,input,cfg,1/30)};
const table=[[1.48,1.63,-2.07],[1.79,.4,-2.05],61];
const desk=[[3.98,1.67,-1.52],[4.10,.77,-.34],55];
const bedside=[[3.26,1.12,-3.41],[3.68,.47,-4.138],38];
function camera([at,to,deg]) {
  const cam=new T.PerspectiveCamera(deg,1180/738,.01,10);
  cam.position.set(...at);cam.lookAt(...to);cam.updateMatrixWorld();return cam;
}
const box=(parent,material,center,size)=>{
  const mat=new T.MeshBasicMaterial();mat.name=material;
  const mesh=new T.Mesh(new T.BoxGeometry(...size).toNonIndexed().translate(...center),mat);
  parent.add(mesh);return mesh;
};
function setup({room=new T.Group(),plates=[1,2],visitor=["meal","clear"],tea=false}={}){
  const scene=new T.Scene(),stage=new T.Group();room.name="HD0";scene.add(room,stage);
  const s=ai.initial();ai.liveStage(s);ai.setWorldObjects(s,true);
  const state=plates.includes(1)?1:plates.includes(2)?2:0;
  const frame={
    status:"ready",activity:"resting",age:0,timing:{at:1797696200,seq:2},
    habitat:{v:1,at:"desk",hand:null,revision:3,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
    home:{v:1,rev:2,active:null,available:[],glance:null,cups:tea?[80,85]:[0,0],plates,visitor,
      state:[state,+tea,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]},
  };
  assert(ai.mergeHome(s,frame,ai.residentPose));
  const view=ai.homePose(s);
  createMeal(stage).pose(view,[{},{}]);
  if(tea)createTea(stage).pose(view,[{},{}]);
  function pick(x,y,v=table){
    scene.updateMatrixWorld(true);
    return ai.pointRain(s,{world:{room},actors:[],cam:camera(v),stage,w:1180,h:738,x,y});
  }
  return {s,stage,scene,room,pick,frame};
}
function first(s,card,ports){
  const menu=ai.expandRain(s,card);
  assert.equal(new Set(menu.choices.map(x=>x.id)).size,4);
  const id=menu.choices[0].id;
  assert(ai.chooseRain(s,card,[],id,menu.token,ports));
  return id;
}
test("rice, spoon, tray, crumbs and bowl keep the right portion, with and without tea",()=>{
  for(const tea of [false,true]){
    const {s,pick,room,frame}=setup({tea}), served=[];
    for(const [x,y,slot] of [[858,149,0],[839,126,0],[869,188,0],[312,194,1],[277,182,1]]){
      const card=pick(x,y);
      assert.deepEqual(card.hit,{kind:"dish",slot});
      const skill=slot?"clear":"meal";
      assert.equal(first(s,card,{serve:p=>served.push(p)}),skill);
      assert.deepEqual(served.at(-1),{skill,slot,revision:3,serial:2});
    }
    s.now+=600;
    const stale=pick(858,149), menu=ai.expandRain(s,stale);
    assert.equal(menu.choices[0].id,"meal");
    frame.home.rev++;
    frame.home.visitor=["clear"];
    frame.timing.seq++;
    frame.timing.at+=600;
    assert(ai.mergeHome(s,frame,ai.residentPose));
    assert(!ai.chooseRain(s,stale,[],"meal",menu.token,{}));
    assert.equal(first(s,pick(858,149),{}),"portion");
    assert.equal(ai.expandRain(s,pick(312,194)).choices[0].id,"clear");
    assert.equal(served.length,5);
    box(room,"Wall",[1.8,1.08,-1.79],[1,.05,1]);
    assert.notEqual(pick(858,149)?.hit.kind,"dish");
  }
});
test("her food and unavailable dishes are not an implicit claim on either portion",()=>{
  for(const visitor of [[],["meal","clear"]]){
    const {s,pick}=setup({plates:[1,1],visitor});
    assert.equal(first(s,pick(277,182),{}),"portion");
    assert.match(s.house.pairNote.text,/她的饭/);
    if(!visitor.length)assert.equal(first(s,pick(858,149),{}),"portion");
  }
});
test("ordinary TV does not take the handset; one explicit claim, manual return and WASD",()=>{
  const {s,stage,room,scene,pick}=setup();
  const shell=box(room,"M_PlasticBlack",[1.58,.382,-1.97],[.047,.016,.158]);
  const props=new T.Group();props.name="HD0.daily";stage.add(props);
  const rig={pos:()=>new T.Vector3(2,.88,-2.4)};
  const render=remoteRig(stage,props), draw=()=>render(s,rig);
  const ports={perform:c=>ai.perform(s,c)};
  assert.equal(pick(638,471).hit.kind,"remote");
  assert.equal(shell.geometry.index.count,0);
  ai.perform(s,"personal:tv");tick(s,800);draw();
  assert.equal(s.daily.phase,"waiting");
  assert.equal(remoteState(s).phase,"rest");
  const card=pick(638,471), menu=ai.expandRain(s,card);
  first(s,card,ports);
  assert(!ai.chooseRain(s,card,[],"control",menu.token,ports));
  tick(s,25);draw();
  assert.equal(remoteState(s).phase,"held");
  assert.equal(s.itemLedger.active.length,1);
  assert.equal(s.itemLedger.active[0].phase,"use");
  assert.equal(acquireItem(s.itemLedger,{actor:"visitor",item:"book.0",hands:["right"],origin:"table",verb:"take",version:0},s.now),null);
  assert.notEqual(pick(638,471)?.hit.kind,"remote");
  const group=scene.getObjectByName("HD0.tv.remote");
  assert.equal(group.parent,props);
  const pt=group.getWorldPosition(new T.Vector3()).project(camera(table));
  const held=pick((pt.x+1)*590,(1-pt.y)*369);
  assert.equal(held.hit.kind,"remote");
  first(s,held,ports);tick(s,23);draw();
  assert.equal(s.daily.id,"tv");
  assert.equal(s.itemLedger.active.length,0);
  assert.equal(group.parent,room);
  first(s,pick(638,471),ports);tick(s,25);draw();
  scene.remove(stage);
  assert.equal(group.parent,room);
  scene.add(stage);
  const remounted=remoteRig(stage,props);
  remounted(structuredClone(s),rig);
  assert.equal(group.parent,props);
  assert.equal(scene.getObjectsByProperty("name","HD0.tv.remote").length,1);
  tick(s,50,{x:1,z:0});draw();
  assert.equal(remoteState(s).phase,"rest");
  assert.equal(s.itemLedger.active.length,0);
  assert.equal(group.parent,room);
  assert.equal(pick(638,471).hit.kind,"remote");
});
test("remote from table approaches sofa first and cancelling the trip frees its reservation",()=>{
  const {s,room,pick}=setup();
  box(room,"M_PlasticBlack",[1.58,.382,-1.97],[.047,.016,.158]);
  first(s,pick(638,471),{perform:c=>ai.perform(s,c)});
  assert.equal(s.daily.phase,"going");
  assert.equal(s.itemLedger.active[0].phase,"approach");
  assert.equal(remoteState(s).owner,-1);
  ai.perform(s,"life:end");tick(s,2);
  assert.equal(remoteState(s).phase,"rest");
  assert.equal(s.itemLedger.active.length,0);
});
test("bedside phone and coffee dispatch the visitor action, never a resident communication",()=>{
  const {s,room,pick}=setup();
  box(room,"M_BlackGlass",[3.78,.425,-4.11],[.07,.008,.14]);
  box(room,"M_Coffee",[1.37,.453,-1.76],[.06,.002,.06]);
  assert.equal(first(s,pick(683,384,bedside),{}),"handset");
  assert.equal(s.itemTrip.claim.item,"phone:visitor");
  ai.endItem(s);
  assert.equal(first(s,pick(765,579),{}),"mug");
  assert.equal(s.itemTrip.claim.item,"coffee:table");
});
// Optional local art validation, using only room.bin (no textures, accounts or VR runtime).
test("HD0 asset surfaces: two cameras plus bedside, power and casing, centre and 7px neighbours",
  {skip:!process.env.HD0_ITEM_ROOM},()=>{
    const data=readFileSync(process.env.HD0_ITEM_ROOM), start=4+data.readUInt32LE(0);
    const entry=JSON.parse(data.subarray(4,start).toString()).files[0];
    assert.equal(entry.name,"room.bin");
    const {all:room}=roomMeshes(data.buffer.slice(data.byteOffset+start,data.byteOffset+start+entry.size));
    const {pick,stage}=setup({room,tea:true});
    const points=[[table,638,471,"remote"],[table,606,482,"remote"],[table,765,579,"coffee"],
      [desk,347,282,"headphones"],[desk,885,447,"coffee"],[desk,562,462,"screen"],
      [desk,719,460,"screen"],[desk,286,429,"notebook"],[desk,273,433,"notebook"],
      [bedside,683,384,"phone"],[table,858,149,"dish"],[table,312,194,"dish"],
      [table,277,182,"dish"],[table,869,188,"dish"]];
    for(const [view,x,y,kind] of points)
      for(const [dx,dy] of [[0,0],[7,0],[-7,0],[0,7],[0,-7]])
        assert.equal(pick(x+dx,y+dy,view)?.hit.kind,kind,[x+dx,y+dy,kind].join("/"));
    remoteRig(stage,new T.Group());
    const remote=room.getObjectByName("HD0.tv.remote");
    assert.equal(remote.children.reduce((n,o)=>n+o.geometry.attributes.position.count/3,0),644);
    assert.equal(pick(606,482).hit.kind,"remote");
  });
