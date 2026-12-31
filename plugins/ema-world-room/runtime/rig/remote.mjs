import { Group, Mesh, Vector3 } from "three";
import { detach, localGeometry } from "./prop-parts.mjs";
import { remoteFace } from "../scene/item-surfaces.mjs";
import { remoteState } from "../scene/remote.mjs";
import { smooth, yaw, half, pitch } from "./math.mjs";

const origin = new Vector3(1.58,.382,-1.97);
const name = "HD0.tv.remote";
const fixture = Symbol.for("HD0.tv.remote.fixture");

// Split the original shell and buttons out of their material batches once
// per room. The group changes parent, not scale or identity. Reuse it even
// across a hot rig replacement, without applying a second mask to the room.
function extract(room) {
  const group = new Group();
  group.name = name;
  for (const mesh of room.children) {
    const g = mesh.geometry, p = g?.attributes.position, m = mesh.material?.name;
    if (!p || !remoteFace(m,origin.x,origin.y,origin.z)) continue;
    const inside = i => remoteFace(m,p.getX(i),p.getY(i),p.getZ(i));
    const skip = new Set(), ids = [];
    for (let i=0;i+2<p.count;i+=3) {
      if(!inside(i) || !inside(i+1) || !inside(i+2)) continue;
      ids.push(i,i+1,i+2);
      skip.add(i);
    }
    if(!ids.length)continue;
    const part = new Mesh(localGeometry(g,ids,origin),mesh.material);
    part.name = m==="M_PlasticBlack" ? "remote" : "remote.key";
    group.add(part);
    detach(g,skip);
  }
  if(!group.children.length)return null;
  group.position.copy(origin);
  room.add(group);
  group.updateWorldMatrix(true,true);
  return group;
}
export function remoteRig(stage, props) {
  const room=stage.parent?.getObjectByName("HD0");
  if(!room)return ()=>{};
  const remote=room[fixture]??=extract(room);
  if(!remote)return ()=>{};
  function park(){
    if(remote.parent!==props)return;
    room.add(remote);
    remote.position.copy(origin);
    remote.quaternion.identity();
  }
  stage.addEventListener("removed",park);
  return (s,rig)=>{
    const amount=smooth(remoteState(s).amount);
    if(!amount)return park();
    if(remote.parent!==props)props.add(remote);
    const target=rig.pos("HandR").clone().add(new Vector3(-.045,.01,0));
    remote.position.lerpVectors(origin,target,amount);
    remote.position.y+=.13*Math.sin(Math.PI*amount);
    remote.quaternion.identity().slerp(yaw(-half-.26).multiply(pitch(-.19)),amount);
  };
}
