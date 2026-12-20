import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as T from "three";
import * as ai from "../scene/entry.mjs";
import {rainOptions, fingerprint} from "../scene/rain-policy.ts";
import {roomMeshes} from "../client/room-meshes.mjs";
import {buildShelves} from "../rig/shelves.mjs";
import {createVinyl} from "../rig/vinyl.mjs";
import {remoteState} from "../scene/remote.mjs";

const cfg=JSON.parse(readFileSync(new URL("../client/tuning.json",import.meta.url)));
function setup() {
  const s=ai.initial();ai.liveStage(s);ai.setWorldObjects(s,true);
  assert(ai.mergeHome(s,{status:"ready",activity:"resting",age:0,timing:{at:1797696200,seq:2},
    habitat:{v:1,at:"desk",hand:null,revision:3,layout:0,vase:false,
      bins:{table:[10,9,8],tray:[],night:[],sofa:[]},version:null,page:null},
    home:{v:1,rev:2,active:null,available:[],cups:[0,0],plates:[0,0],visitor:[],
      state:[0,0,0,0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}},ai.residentPose));
  const step=(n,x=0)=>{for(let i=0;i<n*30;i++)ai.step(s,{x,z:0},cfg,1/30);};
  step(1);
  return {s,step,ports:{perform:c=>ai.perform(s,c),compose:assert.fail,serve:assert.fail}};
}
function card(hit) {
  return {hit,...rainOptions(hit,{}),token:fingerprint(hit,{})};
}
test("live TV: a cushion exposes the actual TV exit, not a dead hold or chat draft",()=>{
  const {s,step,ports}=setup();
  const p=card({kind:"pillow",key:1}), old=ai.expandRain(s,p);
  ai.perform(s,"personal:tv");
  ai.perform(s,"life:press");
  step(14);
  assert.equal(remoteState(s).phase,"held");
  assert(!ai.chooseRain(s,p,[],"hold",old.token,ports));
  const page=ai.expandRain(s,p);
  assert.deepEqual(page.choices.map(a=>a.id),["end","control","tv","sofa"]);
  assert(ai.chooseRain(s,p,[],"control",page.token,ports));
  step(1);
  assert.equal(remoteState(s).phase,"rest");
  assert(ai.chooseRain(s,p,[],"end",ai.expandRain(s,p).token,ports));
  step(5);
  assert(!s.daily);
  assert.equal(s.itemLedger.active.length,0);
  assert(ai.chooseRain(s,p,[],"hold",ai.expandRain(s,p).token,ports));
  step(8);
  assert.equal(s.sofa.pads[1].at,"lap");
  step(1,1);step(4);
  assert.equal(s.sofa.pads[1].at,"home");
});

test("live web screen can be ended via its own ring without drafting an invitation",()=>{
  const {s,ports,step}=setup();
  ai.perform(s,"personal:web");
  const display=card({kind:"screen"});
  const page=ai.expandRain(s,display,["screen"]);
  assert.equal(page.choices.find(a=>a.id==="end").label,"结束上网");
  assert(ai.chooseRain(s,display,["screen"],"end",page.token,ports));
  step(5);assert(!s.daily);
});

test("HD0: record stacks open selection, cabinet never autoplays, platter and covers retain identity",
  {skip:!process.env.HD0_ITEM_ROOM},()=>{
    const data=readFileSync(process.env.HD0_ITEM_ROOM),start=4+data.readUInt32LE(0);
    const entry=JSON.parse(data.subarray(4,start).toString()).files[0];
    const {all:room}=roomMeshes(data.buffer.slice(data.byteOffset+start,data.byteOffset+start+entry.size));
    const {s}=setup(),scene=new T.Scene(),stage=new T.Group();
    room.name="HD0";scene.add(room,stage);
    const player=createVinyl(stage,room),lib=buildShelves(stage,room,s.library.spines);
    const world={room,library:lib.root,deck:player.root};
    player.update(s.vinyl,s.now);lib.update(s,[{},{}]);
    function point(eye,target,fov=52) {
      scene.updateMatrixWorld(true);
      const cam=new T.PerspectiveCamera(fov,1191/971,.013,130);
      cam.position.set(...eye);cam.lookAt(...target);cam.updateMatrixWorld();
      return ai.pointRain(s,{world,cam,stage,w:1191,h:971,x:595.5,y:485.5});
    }
    const tv=[1.32,1.08,-1.89];
    for(const [eye,target] of [[tv,[.39,.31,-1.79]],[tv,[.224,.459,-2.294]],
      [[1.18,1.03,-3.28],[.318,.21,-3.146]]]) {
      const row=point(eye,target);
      assert.deepEqual(row.hit,{kind:"deck",key:"records"});
      assert.equal(row.primary,"deck");
    }
    assert.equal(point(tv,[.42,.302,-1.63]).hit.key,"cabinet");
    assert.equal(point(tv,[.215,.564,-1.54]).hit.key,"turntable");
    assert.equal(point(tv,[.217,1.08,-2]).hit.kind,"television");
    assert.equal(point([3.98,1.67,-1.52],[4.62,.88,-.228]).hit.kind,"headphones");
    assert.equal(point([3.98,1.67,-1.52],[4.12,.995,-.31]).hit.kind,"screen");
    // Each installed test edition must remain itself when placed on top.
    for(let i=0;i<11;i++) {
      s.library.bins.table=[10,9,8].filter(id=>id!==i).concat(i);lib.update(s,[{},{}]);
      const pos=world.library.getObjectByName("shelf."+i).position;
      const cover=point([1.55,1.31,-2.27],pos.toArray());
      assert.deepEqual(cover.hit,{kind:"shelf",key:i});
      assert.equal(ai.expandRain(s,cover).choices[0].id,"read");
    }
  });

test("live shelf avoids unreachable rehearsal storage and never lends a different volume",async()=>{
 const {shelfControls}=await import("../scene/library-bar.mjs");
 const actions=["read","drawer","bin","label","vase","unstack","frame","table","candle","returnPin"];
 const active={house:{},library:{bins:{table:[0]},loans:[]}};
 const view={actions,id:1};
 assert.deepEqual(shelfControls(active,view),["drawer","frame","table","candle"]);
 assert(shelfControls(active,{actions,id:0}).includes("read"));
 active.library.loans.push(0);
 assert(!shelfControls(active,{actions,id:0}).includes("read"));
 assert.deepEqual(shelfControls({...active,rehearsal:true},view),actions);
});
