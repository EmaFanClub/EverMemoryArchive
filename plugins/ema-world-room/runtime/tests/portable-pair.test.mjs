import test from "node:test";
import assert from "node:assert/strict";
import { PerspectiveCamera, Bone } from "three";
import { protectActors } from "../client/camera.mjs";
import { appearance, fixtureRig } from "./rig-fixture.mjs";

test("an orbit foreground cut must not slice either visible head or move the camera",()=>{
  const cam=new PerspectiveCamera(49,1.4,2.3,100);
  const head=new Bone();
  head.position.set(5,0,-2);
  head.updateMatrixWorld(true);
  const pair=[{B:{}},{B:{Head:head}}];
  protectActors(cam,pair);
  assert.equal(cam.near,2.3);
  head.position.x=.8;
  head.updateMatrixWorld(true);
  protectActors(cam,pair);
  assert.ok(cam.near>1.69 && cam.near<1.73);
  assert.deepEqual(cam.position.toArray(),[0,0,0]);
  assert.deepEqual(cam.quaternion.toArray(),[0,0,0,1]);
});

function render(partner,player) {
  return fixtureRig(partner,player).rig;
}

test("no player selected: share geometry, not visibility, pose or skinning",()=>{
  const rig=render(appearance("default"));
  const [a,b]=rig.pickActors;
  const mesh=x=>x.base.children.find(m=>m.isSkinnedMesh);
  assert.equal(mesh(a).geometry,mesh(b).geometry);
  assert.notEqual(mesh(a).skeleton,mesh(b).skeleton);
  assert.notEqual(a.B.Head,b.B.Head);
  assert.ok(a.base.visible && b.base.visible);
  a.base.visible=false;
  a.B.Head.rotation.x=.25;
  assert.equal(b.base.visible,true);
  assert.equal(b.B.Head.rotation.x,0);
});
test("the player override drives its own joints and cannot change the partner",()=>{
  const [player,actor]=render(appearance("resident"),appearance("guest",.12)).pickActors;
  assert.notEqual(player.base.name,actor.base.name);
  assert.ok(Math.abs(player.B.HandR.position.length()-.12)<1e-6);
  assert.ok(Math.abs(actor.B.HandR.position.length()-.10)<1e-6);
});
test("a damaged explicit selection must not silently fall back",()=>{
  const bad=appearance("broken");
  delete bad.header.joints.HandL;
  assert.throws(()=>render(appearance("resident"),bad),/HandL/);
  assert.throws(()=>render(),/Missing humanoid/);
});
