// No private meshes needed. Assert contact and orientation as well as state.
import test from "node:test";
import assert from "node:assert/strict";
import {Scene, Group, BoxGeometry, Mesh, MeshBasicMaterial, Vector3 as V} from "three";
import {prepareHandset,visitorHandRig} from "../rig/hand-items.mjs";
import {bedSeat} from "../rig/bed-seat.mjs";
import {berths} from "../scene/bed-layout.mjs";
import {hdHeight} from "../scene/floor.mjs";

test("the real handset follows both wrists, top up, and parks once on release",()=>{
  const stage=new Group(),room=new Group(),props=new Group();
  room.name="HD0";new Scene().add(room,stage);stage.add(props);
  const glass=new MeshBasicMaterial();glass.name="M_BlackGlass";
  const start=new V(3.78,.425,-4.11);
  room.add(new Mesh(new BoxGeometry(.066,.007,.130).toNonIndexed().translate(...start.toArray()),glass));
  prepareHandset(stage);
  const draw=visitorHandRig(stage,props),mid=new V(3.73,.62,-3.91);
  for(const yaw of [0,.4,-1,Math.PI]){
    const axis=new V(0,1,0);
    const pos=k=>mid.clone().add(new V(.073,.007,0).multiplyScalar(k==="HandL"?1:-1).applyAxisAngle(axis,yaw));
    draw({now:5,itemTrip:{hand:"phone",claim:{phase:"use",since:4}},p:{yaw}},{pos});
    const phone=props.getObjectByName("HD0.hand.phone");
    const up=new V(0,0,-1).applyQuaternion(phone.quaternion);
    const normal=axis.clone().applyQuaternion(phone.quaternion);
    assert(up.y>.8);assert(normal.dot(new V(0,0,-1).applyAxisAngle(axis,yaw))>.8);
    const l=phone.worldToLocal(pos("HandL")),r=phone.worldToLocal(pos("HandR"));
    assert(l.x*r.x<0&&Math.abs(l.y-r.y)<.001&&mid.distanceTo(phone.position)<.05);
    draw({},{pos});
    assert.equal(phone.parent,room);assert(phone.position.equals(start));
    assert.equal(room.getObjectsByProperty("name","HD0.hand.phone").length,1);
  }
});
test("on both bed supports ankles clear the mattress throughout the idle cycle",()=>{
  for(const [i,{seat}] of berths.entries())for(let t=0;t<5;t+=.25){
    const [x,z]=seat.pos;
    const f=bedSeat({arms:[{},{}],feet:[{},{}]},{x,z,yaw:seat.face},1,t,i);
    assert(f.hip.y-hdHeight(x,z)>.06);
    for(const {p} of f.feet){
      assert(p.y>=hdHeight(p.x,-p.z)+.05);
      assert(p.z-f.hip.z>.375);
    }
  }
});
