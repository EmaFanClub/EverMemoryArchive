import {Group, Mesh, PlaneGeometry, MeshBasicMaterial, CanvasTexture, SRGBColorSpace} from "three";
import {detach,localGeometry} from "./prop-parts.mjs";
import {fixtureItem} from "../scene/item-surfaces.mjs";
import {V,yaw,bank,pitch,around,ease,pulse,arm,blend} from "./math.mjs";
import {reach,bend} from "./service.mjs";

const origins={phone:V(3.78,.425,-4.11),desk:V(3.55,.771,-.56),table:V(1.37,.425,-1.76)};
const fixtures=Symbol.for("HD0.hand.fixtures");
const marker=key=>"HD0.hand."+(key==="phone"?key:"coffee."+key);

// Reuse the same triangles and materials. The coasters stay on the tables.
function extract(room,key){
  const center=origins[key],group=new Group(),point=V();
  group.name=marker(key);
  for(const object of room.children){
    const g=object.geometry,p=g?.attributes.position;
    if(!p||!/^M_(Coffee|Ceramic|Stoneware|Aluminium|BlackGlass)$/.test(object.material?.name))continue;
    const inside=i=>{
      point.fromBufferAttribute(p,i);
      const hit=fixtureItem({object,point});
      return key==="phone"?hit?.kind==="phone":hit?.kind==="coffee"&&hit.key===key;
    };
    const skip=new Set(),ids=[];
    for(let i=0;i+2<p.count;i+=3){
      if(!inside(i)||!inside(i+1)||!inside(i+2))continue;
      ids.push(i,i+1,i+2);skip.add(i);
    }
    if(!ids.length)continue;
    group.add(new Mesh(localGeometry(g,ids,center),object.material));
    detach(g,skip);
  }
  if(!group.children.length)return null;
  group.position.copy(center);room.add(group);group.updateWorldMatrix(true,true);
  return group;
}
function poseState(s){
  const trip=s.itemTrip,key=trip?.hand;
  if(!Object.hasOwn(origins,key))return null;
  const c=trip.claim,t=s.now-c.since;
  if(c.phase==="approach")return null;
  const phone=key==="phone",u=c.phase==="use"?1:c.phase==="place"?1-t/1.16:t/1.16;
  return {key,phone,extend:ease(0,.39,u),lift:ease(.36,1,u),
    sip:!phone&&c.phase==="use"?pulse(.1,.86,1.36,2.16,t):0};
}
// Solve in the device plane. +Y faces the reader, +Z runs from the
// lower edge to the top. The authored glass graphic has the opposite top.
const screenTilt=-1.035;
const palmHalf=.047,gripDepth=-.031;
function cradle(f,center,amount,lift){
  const plane=f.q.clone().multiply(pitch(screenTilt*lift));
  for(const i of [0,1]){
    const side=i?-1:1;
    const contact=around(center,plane,side*palmHalf,0,gripDepth);
    const hand=arm(plane,side,contact,-side*.81,-.54,.23,
      V(side*.9,-.1,-.85),V(side*.6,-.95,0),.25);
    hand.basis=f.q;
    hand.pole=V(side*.89,-.72,-.52).applyQuaternion(f.q);
    f.arms[i]=blend(f.arms[i],hand,amount);
  }
}
// The resident's handset is the same one used at the bedside. Borrow the
// grip, never the visitor's item or the controller that picks it up.
export function residentHandPose(f,device){
  const lift=ease(0,1,device.k);
  const tap=device.phase==="active"?.005*Math.sin(8*device.time):0;
  // The right hand starts at the pocket, then the left joins the grip.
  // Reverse this same trajectory on stow; don't summon a phone at eye level.
  const draw=ease(.23,.91,device.k);
  const grip=around(f.hip,f.q,-.085*(1-draw),.032+.133*draw+tap,.075+.13*draw);
  const spare=f.arms[0];
  cradle(f,grip,ease(0,.26,device.k),draw);
  f.arms[0]=blend(spare,f.arms[0],ease(.41,.94,device.k));
  f.head.multiply(pitch(.28*lift));
  return f;
}
export function showResidentHandset(mesh,rig,q,device){
  const k=ease(.19,.40,device.k);
  mesh.visible=k>0;
  if(!mesh.visible)return;
  const plane=q.clone().multiply(pitch(screenTilt*ease(.23,.91,device.k)));
  const joined=ease(.41,.94,device.k);
  const wrists=rig.pos("HandR").clone().lerp(rig.pos("HandL"),joined*.5);
  mesh.position.copy(around(wrists,plane,palmHalf*(1-joined),-.018,-gripDepth+.0076));
  mesh.quaternion.copy(plane).multiply(pitch(Math.PI/2)).multiply(yaw(Math.PI));
  mesh.scale.setScalar(k);
}
export function visitorHandPose(f,s){
  const prop=poseState(s);
  if(!prop)return f;
  const {key,phone,lift,extend,sip}=prop;
  const lean=extend*(1-lift);
  bend(f,lean,key==="desk"?.047:.092);
  const pos=phone?around(f.hip,f.q,0,.163,.205):
    around(f.hip,f.q,-.095+.035*sip,.095+.114*sip,.187-.034*sip);
  const grip=origins[key].clone().lerp(pos,lift);
  grip.y+=.046*Math.sin(Math.PI*lift);
  if(phone)cradle(f,grip,extend,lift);
  else reach(f,1,grip,extend,.68);
  f.head.multiply(pitch(extend*(phone?.28:.16)-.22*sip));
  return f;
}

// Clock only: never consumes a message or causes an outgoing action.
function clock(group){
  const canvas=document.createElement("canvas");
  canvas.width=180;canvas.height=320;
  const ctx=canvas.getContext("2d"),map=new CanvasTexture(canvas);
  map.colorSpace=SRGBColorSpace;
  const screen=new Mesh(new PlaneGeometry(.069,.135),new MeshBasicMaterial({map}));
  screen.rotation.x=-Math.PI/2;screen.position.y=.0047;group.add(screen);
  let stamp;
  return lift=>{
    screen.visible=lift>.16;
    if(!screen.visible)return;
    const now=new Date().toTimeString().slice(0,5);
    if(now===stamp)return;
    stamp=now;
    const grad=ctx.createLinearGradient(0,0,90,320);
    grad.addColorStop(0,"#123557");grad.addColorStop(1,"#946da4");
    ctx.fillStyle=grad;ctx.fillRect(0,0,180,320);
    ctx.textAlign="center";ctx.fillStyle="#fff";ctx.font="48px sans-serif";
    ctx.fillText(now,90,119);ctx.fillRect(61,300,58,3);map.needsUpdate=true;
  };
}
// Cut the handset out before the first dollhouse wall index is saved.
// Otherwise switching back to orbit resurrects the old glass rectangle.
export function prepareHandset(stage){
  if(!stage)return; // The headless pose sampler has no Three.js scene.
  const mount=()=>{
    const room=stage.parent?.getObjectByName("HD0");
    if(!room)return;
    const parts=room[fixtures]??={};
    if(parts.phone)return;
    const mesh=extract(room,"phone");
    if(mesh)parts.phone={mesh};
  };
  if(stage.parent)mount();
  else stage.addEventListener("added",mount);
}
export function visitorHandRig(stage,props){
  const room=stage.parent?.getObjectByName("HD0");
  if(!room)return ()=>{};
  const parts=room[fixtures]??={};
  function park(){
    for(const [key,part] of Object.entries(parts)){
      const {mesh,display}=part;
      if(mesh.parent!==props)continue;
      display?.(0);room.add(mesh);mesh.position.copy(origins[key]);mesh.quaternion.identity();
      mesh.updateWorldMatrix(true,true);
    }
  }
  stage.addEventListener("removed",park);
  let last;
  return (s,rig)=>{
    const prop=poseState(s);
    if(last!==prop?.key){park();last=prop?.key}
    if(!prop)return;
    const {key,phone,lift,sip}=prop;
    if(!parts[key]){
      const mesh=extract(room,key);
      if(!mesh)return;
      parts[key]={mesh};
    }
    if(phone&&typeof document!=="undefined")parts[key].display??=clock(parts[key].mesh);
    const {mesh,display}=parts[key];
    if(mesh.parent!==props)props.add(mesh);
    const rot=yaw(s.p.yaw);
    if(phone){
      const plane=rot.multiply(pitch(screenTilt*lift));
      // Derive the contact after shoulder and elbow limits, not from the avatar root.
      const left=rig.pos("HandL"),right=rig.pos("HandR");
      const span=left.clone().sub(right).applyQuaternion(plane.clone().invert());
      if(span.x>.025)plane.multiply(bank(Math.max(-.12,Math.min(.12,Math.atan2(span.y,span.x)))));
      const wrists=right.clone().lerp(left,.5);
      const center=around(wrists,plane,0,-.018,-gripDepth+.0076);
      mesh.position.lerpVectors(origins[key],center,ease(0,.20,lift));
      mesh.quaternion.identity().slerp(plane.multiply(yaw(Math.PI)),ease(0,.25,lift));
    }else{
      const target=around(rig.pos("HandR"),rot,.036,.005,0);
      mesh.position.lerpVectors(origins[key],target,lift);
      mesh.quaternion.identity().slerp(rot.multiply(pitch(-.55*sip)),lift);
    }
    display?.(lift);
  };
}
