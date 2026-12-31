import * as T from "three";
import { gripProfile, gripRotation } from "./grip.ts";
import type { Character } from "../contracts/rig.ts";
import type { ActorPose } from "../contracts/pose.ts";

// Slots, not persona names, own the animation. A pack never supplies script,
// a service, scene targets, or world permissions.
type Block = [number, number];
interface Part {
  name: string;
  position: Block;
  normal: Block;
  color: Block;
  joint: Block;
  weights: Block;
  tri: Block;
  shapes: Record<string, Block>;
}
interface Header {
  format: string;
  actor: string;
  bones: string[];
  joints: Record<string,{p:number[];r:number[];parent:string|null}>;
  meshes: Part[];
}
export interface PartnerPack {
  header: Header;
  parts: {name:string;geometry:T.BufferGeometry;material:T.Material}[];
}

// A chair leaves room for hanging fabric, a mattress does not. Bake a
// second additive correction once, relative to the pack's seated shape.
// It is selected from leg extension, never from an actor or room ID.
function supportedLap(g:T.BufferGeometry,header:Header){
  const shapes=g.morphAttributes.position;
  if(!shapes)return;
  const seat=shapes.find(a=>a.name==="seated");
  if(!seat||!g.morphTargetsRelative||shapes.some(a=>a.name==="supportedLap"))return;
  const panels=header.bones.map(name=>/^Rei\.(Front|Back)\./.test(name));
  if(!panels.some(Boolean))return;
  const pos=g.attributes.position,joint=g.attributes.skinIndex,weight=g.attributes.skinWeight;
  const extra=new Float32Array(pos.count*3);
  const [cx,cy,cz]=header.joints.Hips.p;
  const smooth=T.MathUtils.smoothstep;
  for(let i=0;i<pos.count;i++){
    let panel=0;
    for(let k=0;k<4;k++)if(panels[joint.getComponent(i,k)])panel+=weight.getComponent(i,k);
    if(panel===0)continue;
    const x=Math.abs(pos.getX(i)+seat.getX(i)-cx);
    const y=pos.getY(i)+seat.getY(i)-cy;
    const z=pos.getZ(i)+seat.getZ(i)-cz;
    const front=smooth(z,.071,.17)*(1-smooth(x,.072,.155));
    const lap=front*(1-.42*smooth(z,.211,.31));
    // Keep a smooth bend over the knee, and turn the falling hem
    // forward over the shins, rather than folding it into the bed.
    const floor=-.05+.115*lap;
    const rise=floor+Math.log1p(Math.exp(Math.min(50,36*(y+.052*lap-floor))))/36;
    const k=smooth(panel,0,.15);
    extra[3*i+1]=k*Math.max(0,rise-y);
    extra[3*i+2]=k*(.35*front*Math.max(0,.033-y)-.42*Math.max(0,-.032-y)*(1-smooth(z,-.105,0)));
  }
  shapes.push(Object.assign(new T.BufferAttribute(extra,3),{name:"supportedLap"}));
}
export function decodePartner(data: ArrayBuffer, actor: string): PartnerPack {
  const bytes = new DataView(data).getUint32(0,true);
  if (!bytes || bytes>262144 || bytes>data.byteLength-4) throw Error("Bad appearance header");
  const header:Header = JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,bytes)));
  if (header.actor!==actor || header.format!=="ema.partner.v1" || !Array.isArray(header.bones)
    || new Set(header.bones).size!==header.bones.length || header.bones.length>256
    || header.meshes.length<1 || header.meshes.length>16) throw Error("Appearance binding");
  for (const k of [...header.bones,"Head","Hips","Chest","HandR","HandL"]) {
    const j = header.joints[k];
    if (!j || j.p.length!==3 || j.r.length!==4 || ![...j.p,...j.r].every(Number.isFinite))
      throw Error("Appearance joint");
  }
  const start=4+4*Math.ceil(bytes/4);
  const addr=(b:Block)=>{
    if(b.length!==2 || !b.every(x=>Number.isSafeInteger(x)&&x>=0) || b[0]%4) throw Error("Appearance block");
    return start+b[0];
  };
  const floats=(b:Block)=>new T.BufferAttribute(new Float32Array(data,addr(b),b[1]),3);
  return {header,parts:header.meshes.map(p=>{
    const g=new T.BufferGeometry();
    const pos=floats(p.position);
    g.setAttribute("position",pos);
    g.setAttribute("normal",new T.BufferAttribute(new Int16Array(data,addr(p.normal),p.normal[1]),3,true));
    const color=new Uint8Array(data,addr(p.color),p.color[1]);
    const lut = Float32Array.from({length:256},(_,i)=>(i/255)**2.2);
    g.setAttribute("color",new T.BufferAttribute(Float32Array.from(color,x=>lut[x]),3));
    const joints=new Uint8Array(data,addr(p.joint),p.joint[1]);
    if(joints.some(j=>j>=header.bones.length)) throw Error("Appearance bone");
    g.setAttribute("skinIndex",new T.BufferAttribute(joints,4));
    g.setAttribute("skinWeight",new T.BufferAttribute(new Uint16Array(data,addr(p.weights),p.weights[1]),4,true));
    const tri=new Uint32Array(data,addr(p.tri),p.tri[1]);
    if(!pos.count || !Number.isInteger(pos.count) || tri.length%3 || tri.some(x=>x>=pos.count)
      || Object.values(g.attributes).some(a=>a.count!==pos.count)) throw Error("Appearance mesh");
    g.setIndex(new T.BufferAttribute(tri,1));
    if(Object.keys(p.shapes).length){
      g.morphTargetsRelative=true;
      g.morphAttributes.position=Object.entries(p.shapes).map(([name,block])=>{
        const a=floats(block);
        if(a.count!==pos.count)throw Error("Appearance expression");
        a.name=name;
        return a;
      });
      supportedLap(g,header);
    }
    // Preserve the artist's baked pigment. Blend the same vertex colour into a
    // weak diffuse layer so neither the face nor hair blacks out in night scenes.
    const material = new T.MeshLambertMaterial({
      vertexColors:true, side:T.DoubleSide, color:0x88869a,
      emissive:0xe5dfeb, toneMapped:false, name:"Partner / "+p.name
    });
    material.onBeforeCompile=(shader)=>{
      shader.fragmentShader=shader.fragmentShader.replace("#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.rgb;");
    };
    return {name:p.name,geometry:g,material};
  })};
}

export async function loadPartner({partner,resident}:DOMStringMap){
  if(!partner) return;
  if(!resident || !/^[a-f0-9]{64}$/.test(partner))throw Error("Appearance missing identity");
  const response=await fetch("partner.bin",{cache:"no-store",redirect:"error"});
  if(!response.ok) throw Error("Appearance unavailable");
  const data=await response.arrayBuffer();
  const hash=await crypto.subtle.digest("SHA-256",data);
  if(Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")!==partner)
    throw Error("Appearance changed, please reload");
  return decodePartner(data,resident);
}

const vec=()=>new T.Vector3();
const quat=()=>new T.Quaternion();
const xAxis=new T.Vector3(1,0,0);
const yAxis=new T.Vector3(0,1,0);

// Feed the final, contact-corrected skeleton into a second, independent bind
// palette. Shared assets are immutable; all per-frame state belongs to this rig.
export function attachPartner(stage:T.Group, reference:Character, pack:PartnerPack, phase=1.773) {
  const {header,parts}=pack;
  const root=new T.Group();
  root.name="HD0 / "+header.actor;
  const bind=new Map<string,T.Quaternion>();
  const pose=new Map<string,{q:T.Quaternion;p:T.Vector3}>();
  reference.base.updateMatrixWorld(true);
  for(const [k,b] of Object.entries(reference.B))if(b){
    bind.set(k,b.getWorldQuaternion(quat()).invert());
    pose.set(k,{p:vec(),q:quat()});
  }
  const position=(name:string)=>vec().fromArray(header.joints[name].p);
  const nodes=header.bones.map(name=>{
    const bone=new T.Bone();bone.name=name;
    const pivot=position(name);
    bone.position.copy(pivot);
    root.add(bone);
    const side=name.endsWith("L")?"L":"R";
    const finger=/^(Thumb|Ring|Little|Index|Middle)/.test(name);
    const skirt=/^Rei\.(Front|Back)\./.test(name);
    const hair=name.startsWith("Rei.")&&!skirt;
    const target=hair?"Head":skirt?"Hips":finger?"Hand"+side:name;
    if(!pose.has(target))throw Error("Missing motion joint: "+target);
    const src=position(target);
    const correct=quat().fromArray(header.joints[target].r).normalize();
    const digit = /^(Thumb|Index)/.exec(name)?.[1];
    const base = digit && header.joints[digit+"Proximal"+side] ? position(digit+"Proximal"+side) : null;
    return {bone,pivot,name,side,hair,skirt,target,src,correct,digit,base};
  });
  root.updateMatrixWorld(true);
  const skeleton=new T.Skeleton(nodes.map(n=>n.bone));
  const meshes=parts.map(({geometry,material,name})=>{
    const m=new T.SkinnedMesh(geometry,material);
    m.name="Partner / "+name;
    m.frustumCulled=false;
    m.bind(skeleton,new T.Matrix4());
    root.add(m);
    return m;
  });
  const grips = ["L","R"].map(side => gripProfile(side,meshes,
    k => header.joints[k] ? position(k) : undefined,
    quat().fromArray(header.joints["Hand"+side].r).normalize()));
  const face=meshes.find(m=>m.morphTargetDictionary?.blink!==undefined);
  const outfit=meshes.find(m=>m.morphTargetDictionary?.seated!==undefined);
  function morph(key:string,value:number){
    const i=face?.morphTargetDictionary?.[key];
    if(i!==undefined && face?.morphTargetInfluences)face.morphTargetInfluences[i]=value;
  }
  const sample=(k:string)=>pose.get(k)!;
  const rotation=new T.Matrix4();
  const temp=vec(),dir=vec(),spin=quat();
  stage.add(root);
  reference.base.visible=false;
  const sync=(f:ActorPose,time:number)=>{
    reference.base.updateMatrixWorld(true);
    for(const [key,s] of pose){
      const b=reference.B[key]!;
      s.p.setFromMatrixPosition(b.matrixWorld);
      s.q.setFromRotationMatrix(rotation.extractRotation(b.matrixWorld)).multiply(bind.get(key)!);
    }
    const hip=sample("Hips"),chest=sample("Chest");
    const bend=quat().copy(hip.q).invert();
    const lift=(side:string)=>{
      const u=sample("UpperLeg"+side);
      const ankle=sample("LowerLeg"+side);
      dir.copy(ankle.p).sub(u.p).normalize().applyQuaternion(bend);
      return T.MathUtils.clamp(Math.atan2(dir.z,Math.max(.001,-dir.y)),0,1.62);
    };
    const left=lift("L"),right=lift("R");
    const seated=Math.min(left,right);
    const amount=T.MathUtils.smoothstep(seated,.30,1.22);
    const extension=(side:string)=>{
      const foot=pose.get("Foot"+side);
      return foot ? dir.copy(foot.p).sub(hip.p).applyQuaternion(bend).z : 0;
    };
    const longSeat=amount*T.MathUtils.smoothstep(Math.min(extension("L"),extension("R")),.275,.36);
    if(outfit?.morphTargetInfluences){
      const dict=outfit.morphTargetDictionary!;
      outfit.morphTargetInfluences[dict.seated]=amount;
      if(dict.supportedLap!==undefined)outfit.morphTargetInfluences[dict.supportedLap]=longSeat;
    }
    for(const n of nodes){
      const {name,bone,src,correct,pivot,target,side}=n;
      const joint=sample(target),q=bone.quaternion,p=bone.position;
      q.copy(joint.q).multiply(correct);
      p.copy(joint.p);
      if(n.hair){
        const fall=/Mantle|Outer|Inner/.test(name);
        const layer=Number(name.slice(-1));
        if(fall)q.slerp(chest.q,.22*layer);
        const sway=(.009+Math.min(.047,(f.motion??0)*.035))*Math.sin(time*1.9-layer*.62);
        q.multiply(spin.setFromAxisAngle(yAxis,sway));
      }else if(n.skirt){
        const stride=side==="L"?left:right;
        const front=name.includes("Front");
        // Lift the front as the thigh rises. Keep the rear hem out from under
        // the seat. Do not bind the whole skirt to one knee.
        const fold=front ? .31*stride*(1-amount):0;
        q.multiply(spin.setFromAxisAngle(xAxis,-fold));
      }else if(/^(UpperArm|LowerArm)/.test(name)){
        const next=sample((name.startsWith("Upper")?"LowerArm":"Hand")+side);
        // Preserve twist from the wrist solver while fitting the authored A pose.
        const child=header.joints[(name.startsWith("Upper")?"LowerArm":"Hand")+side];
        const axis=dir.fromArray(child.p).sub(src).applyQuaternion(q).normalize();
        q.premultiply(spin.setFromUnitVectors(axis,temp.copy(next.p).sub(joint.p).normalize()));
      }
      // V1 has a flat palette. Rotate every descendant around the
      // proximal joint in the corrected wrist frame, preserving bind length.
      const arm = f.arms[side==="L"?0:1];
      if (n.base && n.digit && arm.grip) {
        p.add(temp.copy(n.base).sub(src).applyQuaternion(q));
        const bend = gripRotation(arm,side,n.digit);
        q.copy(joint.q).multiply(bend).multiply(correct);
        p.add(temp.copy(pivot).sub(n.base).applyQuaternion(q));
      } else p.add(temp.copy(pivot).sub(src).applyQuaternion(q));
      if(longSeat&&n.hair&&name.endsWith(".3")){
        p.add(temp.set(0,.085*longSeat,-.053*longSeat).applyQuaternion(hip.q));
      }
    }
    const blink=Math.pow(Math.max(0,Math.sin((time+phase)*1.78+.21*Math.sin(time))),164);
    morph("blink",Math.max(f.sleep??0,blink));
    morph("voice",Math.min(1,(f.voice??0)*(.65+.32*Math.sin(time*20))));
    morph("smile",f.smile??0);
    morph("look",T.MathUtils.clamp(f.eye??0,-1,1));
    morph("low",T.MathUtils.clamp(f.low??0,-1,1));
    root.updateMatrixWorld(true);
  };
  return {root,meshes,skeleton,sync,grips};
}
