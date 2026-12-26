import {test} from "node:test";
import assert from "node:assert/strict";
import {openWorldAccess,accessReady} from "../../../../packages/ema/src/world-media.ts";

// No room, chat protocol, profile, capability name, or device id is special.
const scene={revision:3,at:"garden",operation:"observe",free:["ear","sight"],
  media:[{id:"radio",kind:"portable",provides:["observe"],needs:["ear"],alongside:true},
    {id:"scope",kind:"station",at:"tower",provides:["observe"],needs:["sight"]},
    {id:"chalk",kind:"portable",provides:["write"],needs:[]}],
  activities:[{id:"stroll",attention:"shared"},{id:"pause",attention:"free"},{id:"dive",attention:"busy"}]};
const open=(s=scene,grant=true)=>openWorldAccess(s,grant,["stroll","pause","dive"]);
test("world-independent paths reflect attention and resources, never create agency",()=>{
  assert.deepEqual(open().view.map(v=>[v.via,v.with]),[["radio",["stroll","pause"]],["scope",["pause"]]]);
  assert.equal(open().choose("scope","pause").at,"tower");
  assert.equal(open().choose("radio","stroll").attention,"alongside");
  for(const args of [[null,"pause"],["chalk","pause"],["scope","stroll"],["scope","dive"],["radio","dive"],["radio","stroll","tower"],["radio","no"],["toString","pause"]]){
    assert.equal(open().choose(...args),undefined);
  }
  assert.deepEqual(open({...scene,free:[]}).view,[]);
  assert.deepEqual(open({...scene,media:[{...scene.media[0],at:"lost"}]}).view,[]);
  assert.deepEqual(open({...scene,media:[scene.media[0],scene.media[0]]}).view,[]);
  assert.deepEqual(open({...scene,revision:-1}).view,[]);
  assert.deepEqual(open(scene,false).view,[]);
  // The model cannot manufacture a path by editing its own view.
  const x=open();
  x.view[0].with.push("dive");x.view[0].via="invented";
  assert.equal(x.choose("invented","dive"),undefined);
  assert.equal(x.choose("radio","dive"),undefined);
});
test("only an ordered handoff for the right operation, device, revision and place is usable",()=>{
  const proof={choice:open().choose("scope","pause"),snapshot:scene,at:"tower",revision:5,openedRevision:5,taken:4,opened:5};
  assert.ok(accessReady(proof,"observe",1,6));
  for(const extra of [{taken:1},{opened:4},{opened:6},{revision:4},{at:"garden"},{choice:{...proof.choice,via:"radio"}},{snapshot:{...proof.snapshot,free:[]}}]){
    assert.ok(!accessReady({...proof,...extra},"observe",1,6));
  }
  assert.ok(!accessReady(proof,"write",1,6));
  assert.ok(!accessReady(null,"observe",1,6));
});
