import test from "node:test";
import assert from "node:assert/strict";
import { encode,openPackage } from "../workbenches/room/ui/packages.mjs";
import { ownerApi } from "../workbenches/room/ui/bridge.mjs";

function room() {
  const json=new TextEncoder().encode(JSON.stringify({
    models:60,objects:[{fixture:"floor",name:"floor",start:0,count:24}],
  }));
  const bin=new Uint8Array(4+4*Math.ceil(json.length/4)+96);
  new DataView(bin.buffer).setUint32(0,json.length,true);
  bin.set(json,4);
  return new Map([["room.bin",bin]]);
}
const scene=files=>encode("room","hd0-v1","studio",files);

test("packages are versioned, typed and byte-exact",async()=>{
  const blob=await scene(room());
  const parsed=await openPackage(blob,"room");
  assert.equal(parsed.adapter,"hd0-v1");
  assert.deepEqual(new Uint8Array(parsed.data),room().get("room.bin"));
  const corrupt=new Uint8Array(await blob.arrayBuffer());
  corrupt[corrupt.length-1]^=1;
  for (const bad of [new Blob([corrupt]),blob.slice(0,-1),new Blob([blob,"hidden"])])
    await assert.rejects(openPackage(bad,"room"));
  await assert.rejects(openPackage(blob,"avatar"));
});
test("no URLs, extra files, active adapters or unlisted geometry",async()=>{
  for(const key of ["../","http://localhost/a","module.js","tex/"+"0".repeat(32),"model.bin"]){
    await assert.rejects(scene(room().set(key,new Uint8Array([1]))));
  }
  await assert.rejects(encode("room","../script.js","id",room()));
  await assert.rejects(encode("room","hd0-v1","invalid/path",room()));
  await assert.rejects(encode("avatar","ema.partner.v1","id",new Map([["model.bin",room().get("room.bin")]])));
});
test("appearance cannot select a recipient or grant room access",async()=>{
  const calls=[];
  const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
    calls.push([url,init]);
    return Response.json(init.method ? {success:true,reply:{role:"companion",speaker:"one",text:"test"}} :
      {personas:[{id:"one",name:"First"},{id:"two",name:"Second"}]});
  });
  assert.equal(api.select(""),null);
  assert.throws(()=>api.select("one"));
  assert.equal(calls.length,0);
  await api.list();
  assert.throws(()=>api.select("other"));
  assert.deepEqual(await api.select("one").turn("test",undefined,{fake:"title"}),{say:"test"});
  assert.equal(calls[1][0],"/api/plugins/@penguinharness/use-ema/persona/chat");
  assert.deepEqual(JSON.parse(calls[1][1].body),{id:"one",projectId:"sample",message:"test"});
  assert.equal(calls.length,2);
  await assert.rejects(api.select("two").turn("test"));
});
test("a silent gesture completes without turning a legacy action into speech",async()=>{
  const reply={role:"companion",speaker:"one",text:""}, motion={skill:"nod"};
  const api=ownerApi("/api/projects/sample/room",async(_,init)=>Response.json(
    init.method ? {success:true,reply,motion} : {personas:[{id:"one",name:"First"}]}));
  await api.list();
  const visitor=api.select("one",true);
  assert.deepEqual(await visitor.turn("点头吧",undefined,{v:2}),{say:"",motion});
  reply.action="点头";
  assert.deepEqual(await visitor.turn("再来一次",undefined,{v:2}),{say:"",motion});
  delete reply.text;
  await assert.rejects(visitor.turn("还在吗？"),/无效回复/);
});
