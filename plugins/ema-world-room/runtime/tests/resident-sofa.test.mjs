import assert from 'node:assert/strict';
import { Group, Scene, Quaternion, Vector3 } from 'three';
import { createSofa } from '../rig/sofa.mjs';
import { residentPose, tickResident } from '../scene/entry.mjs';
const scene=new Scene(), room=new Group(), stage=new Group();
room.name='HD0';scene.add(room,stage);
const rig=createSofa(stage);
function drive(activity,mode){
 const s=residentPose({status:'ready',activity});
 assert.equal(s.vinyl,undefined);
 let reads=0;
 if (mode) {
  s.activities.actors[1].listening=mode!=='muted';
  s.vinyl={phase:mode==='muted'?'playing':mode,get seconds(){reads++;return 4.7;}};
 }
 const make=()=>({q:new Quaternion(),head:new Quaternion(),spine:new Quaternion(),hip:new Vector3(),arms:[{p:new Vector3()},{p:new Vector3()}],feet:[{p:new Vector3()},{p:new Vector3()}]});
 for(let i=0;i<24;i++){
  tickResident(s,1/24);
  const pair=[make(),make()];rig.pose(s,pair);
  assert(pair[1].head.toArray().every(Number.isFinite));assert(pair[1].spine.toArray().every(Number.isFinite));
 }
 assert.equal(reads,mode==='playing'?24:0);
 assert(stage.getObjectByName('HD0.sofa'));
 console.log(activity,mode??'no record player','24 frames; player clock reads',reads);
}
for(const a of ['resting','reading','browsing'])drive(a);
for(const m of ['playing','idle','muted'])drive('resting',m);
