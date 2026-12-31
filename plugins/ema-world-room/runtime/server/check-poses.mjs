import {checkMotion} from "./check-motion.mjs";
import { roomMeshes } from "../client/room-meshes.mjs";
import { Group, Scene, Texture, MeshLambertMaterial } from "three";
import { createRoomRig, decode } from "../rig/entry.mjs";
import {liveStage,residentPose,mergeHome,homePose} from "../scene/entry.mjs";
import {houseIds} from "../scene/household-state.mjs";
import { initial, step, perform, activityCatalog } from "../scene/entry.mjs";

// Asset-backed check: exercise the actual local skeleton without a display,
// browser session, account, audio synthesis or model export.
export function checkPoses(snow, tuning, room) {
  const stage = new Group();
  const scene = new Scene();
  if(room){
    const data = room.buffer.slice(room.byteOffset,room.byteOffset+room.byteLength);
    scene.add(roomMeshes(data).all);
  }
  scene.add(stage);
  // The real wardrobe clones materials. A blank placeholder in CPU checks
  // used to let a flat substitute for the Body atlas pass unnoticed.
  const atlas = new Texture();
  const body = new MeshLambertMaterial({name:"Body", map:atlas, emissiveMap:atlas});
  body.onBeforeCompile = () => {};
  const parts = Array.isArray(snow) ? snow : decode(snow.buffer.slice(snow.byteOffset, snow.byteOffset + snow.byteLength),{Body:body});
  const rig = createRoomRig(stage, parts);
  const idle = { x: 0, z: 0 };
  const phases = {};
  for (const { id } of activityCatalog()) {
    const state = initial();
    perform(state, "life:" + id);
    let active = 0;
    for (let frame = 0; frame < 4200 && active < 210; frame++) {
      step(state, idle, tuning, 1 / 60);
      if (frame % 12 === 0) {
        rig.driveLive(state, tuning);
        for (const body of rig.rigs)
          for (const joint of ["Head", "FootL", "FootR", "HandL", "HandR"]) {
            if (!body.pos(joint).toArray().every(Number.isFinite))
              throw Error("Non-finite " + joint + " during " + id);
          }
      }
      if (["waiting", "doing"].includes(state.daily?.phase)) active++;
    }
    if (!active) throw Error("Cannot reach activity: " + id);
    phases[id] = state.daily.phase;
    perform(state, "life:end");
    for (let i = 0; i < 180; i++) {
      step(state, idle, tuning, 1 / 60);
      if (i % 18 === 0) rig.driveLive(state, tuning);
    }
  }
  // Render late joins at three offsets with the actual local rig. Never
  // start the room server or feed a decision back to the resident.
  for(const id of houseIds){
    const state=initial();
    liveStage(state);
    const start=1797696200;
    const frame={status:"ready",activity:"resting",age:0,timing:{at:start},
      habitat:{v:1,at:"desk",hand:null,revision:2,layout:0,vase:false,
        bins:{table:[10,9,8],tray:[],night:[2],sofa:[]},version:null,page:null},
      home:{v:1,night:false,rev:1,active:[id,start,start+51],available:[],
        state:[id==="meal"?1:id==="clear"?2:0,+(id==="drink"),+(id==="collect"),0,2,0],plants:[[0,87],[5,3],[80,50],[15,31]]}};
    const owner=JSON.stringify(state.p);
    if(!mergeHome(state,frame,residentPose))throw Error("No projection "+id);
    for(const t of [1.4,19,45]){
      state.now=t;
      state.house.receivedAt=t;
      state.house.recordedAt=start+t;
      const pose=homePose(state);
      if(pose.residentWork?.id!==id)throw Error("Wrong worksite "+id);
      rig.driveLive(pose,tuning);
      for(const body of rig.rigs)
        for(const joint of ["Head","FootL","FootR","HandL","HandR"])
          if(!body.pos(joint).toArray().every(Number.isFinite))throw Error("Non-finite "+joint+" in "+id);
      if(["cook","water_living","laundry","game"].includes(id)){
        // Compare the same instant twice, with real IK and the same prop.
        const actor=rig.rigs[1], joints=["HandL","HandR","FootL","FootR"];
        const before=joints.map(k=>actor.pos(k).clone());
        pose.house.speechFocus={choice:"listen",start:t-.7,until:t+2,revision:pose.house.revision};
        pose.roomVoice=.51;
        rig.driveLive(pose,tuning);
        delete pose.house.speechFocus;
        for(const [j,key] of joints.entries()){
          const drift=actor.pos(key).distanceTo(before[j]);
          if(!(drift<.001))throw Error("Speech moved "+key+" in "+id+" by "+drift);
        }
        phases.parallelSamples=(phases.parallelSamples||0)+1;
      }
      if(JSON.stringify(state.p)!==owner)throw Error("Visitor moved by "+id);
    }
  }
  // A finite ankle position can still be a frozen ankle. Exercise the live
  // projection on consecutive frames, through the final Snow IK layers.
  const alternations = [];
  // HMR must be indistinguishable from an uninterrupted walk. Use a real
  // second rig with a detached validation pose, not a synthetic clock check.
  let swapped, continuity=0;
  for (const j of [0, 1]) {
    const state = initial(), start = 1797696200;
    liveStage(state);
    const snapshot = (rev, active) => ({
      status: "ready", activity: active ? "resting" : "reading", age: 0,
      timing: { at: start + 1 },
      habitat: { v: 1, at: "desk", hand: null, revision: rev, layout: 0, vase: false,
        bins: { table: [10,9,8], tray: [], night: [2], sofa: [] }, version: null, page: null },
      home: { v: 1, rev, active, available: [], state: [0,0,0,0,2,0],
        plants: [[0,87],[5,3],[80,50],[15,31]] },
    });
    if (!mergeHome(state, snapshot(1, null), residentPose)) throw Error("No live gait fixture");
    if (j && !mergeHome(state, snapshot(2, ["cook", start, start + 54]), residentPose))
      throw Error("No resident departure");
    const body = rig.rigs[j], actor = j ? state.a : state.p;
    const input = j ? idle : { x: -1, z: 0 };
    let side = 0, swaps = 0;
    for (let tick = 0; tick < (j ? 540 : 250) && swaps < 3; tick++) {
      step(state, input, tuning, 1 / 60);
      step(state, input, tuning, 1 / 60);
      const view=homePose(state);
      rig.driveLive(view, tuning);
      if (j===0 && tick===23) {
        const stage2=new Group();
        swapped=createRoomRig(stage2,parts);
        swapped.driveLive(structuredClone(state),tuning,{preview:true});
        swapped.inheritMotion(rig);
        new Scene().add(stage2);
      }
      if (j===0 && swapped) {
        swapped.driveLive(view,tuning);
        for(const key of ["Hips","FootL","FootR","HandL","HandR"]){
          const drift=body.pos(key).distanceTo(swapped.rigs[0].pos(key));
          if (!(drift<.0001)) throw Error("Rig swap broke "+key+" by "+drift);
        }
        continuity++;
      }
      if (actor.speed < .15 || (j && state.places?.roles[1].phase !== "walk")) continue;
      const delta = body.pos("FootL").clone().sub(body.pos("FootR"));
      const split = delta.x * Math.sin(actor.yaw) + delta.z * Math.cos(actor.yaw);
      if (Math.abs(split) < .085) continue;
      if (side && side !== Math.sign(split)) swaps++;
      side = Math.sign(split);
    }
    if (swaps < 3) throw Error("Frozen live gait: actor " + j);
    alternations.push(swaps);
  }
  if(continuity<5)throw Error("Hot reload was not exercised mid-stride");
  phases.swapFrames=continuity;
  phases.liveGait = alternations;
  if (room) phases.motion = checkMotion(rig,tuning);
  for (const actor of rig.actors) {
    if (actor.motionOnly) continue;
    const {material, geometry} = actor.meshes.Body_base;
    if (material.length !== 3 || geometry.groups.length !== 3 ||
        geometry.groups.reduce((n,g)=>n+g.count,0)!==geometry.index.count)
      throw Error("Snow material coverage changed");
    for (const m of material.slice(1))
      if (m===body || m.map!==atlas || m.emissiveMap!==atlas || m.onBeforeCompile!==body.onBeforeCompile ||
          m.transparent || m.alphaTest || m.opacity!==1 || !m.depthWrite)
        throw Error("Snow body atlas or opaque coverage lost");
  }
  phases.opaqueAtlas=rig.actors.filter(a => !a.motionOnly).length;
  phases.residentSamples=houseIds.length*3;
  return phases;
}
