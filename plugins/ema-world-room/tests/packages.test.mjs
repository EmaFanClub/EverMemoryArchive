import test from "node:test";
import assert from "node:assert/strict";
import { encode,openPackage } from "../runtime/contracts/assets.mjs";
import { ownerApi } from "../workbenches/room/ui/bridge.mjs";
import { deliverTurn } from "@prism-shadow/ema-world/scene";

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
const personas="/api/plugins/@penguinharness/use-ema/personas";
const turn=id=>personas+"/one/turns/"+id;
async function roster(request) {
  const api=ownerApi("/api/projects/sample/room",(url,init)=>url===personas
    ? Response.json({personas:[{id:"one"}]}) : request(url,init));
  await api.list();
  return api;
}

test("appearance cannot select a recipient or grant room access",async()=>{
  const calls=[],turnId=crypto.randomUUID();
  const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
    calls.push([url,init]);
    return Response.json(url===personas ? {personas:[{id:"one",name:"First"},{id:"two",name:"Second"}]} :
      {version:1,turnId,state:"done",say:"test"});
  });
  assert.equal(api.select(""),null);
  assert.throws(()=>api.select("one"));
  assert.equal(calls.length,0);
  await api.list();
  assert.throws(()=>api.select("other"));
  await assert.rejects(api.select("two").turn("test"),/编号/);
  await assert.rejects(api.select("one",true).turn("test",undefined,{v:2}),/编号/);
  assert.deepEqual(await api.select("one").turn("test",undefined,{fake:"title"},turnId),{say:"test"});
  assert.equal(calls[1][0],turn(turnId)+"?stream=1");
  assert.deepEqual(JSON.parse(calls[1][1].body),{projectId:"sample",message:"test"});
  assert.equal(calls.length,2);
  await assert.rejects(api.select("two").turn("test",undefined,undefined,crypto.randomUUID()),/未确认/);
});
test("a silent gesture completes without turning a legacy action into speech",async()=>{
  const reply={version:1,state:"done",say:""}, motion={skill:"nod"};
  const api=await roster(url=>Response.json({...reply,turnId:url.split("?")[0].split("/").at(-1),motion}));
  const visitor=api.select("one",true);
  const send=message=>visitor.turn(message,undefined,{v:2},crypto.randomUUID());
  assert.deepEqual(await send("点头吧"),{say:"",motion});
  reply.action="点头";
  assert.deepEqual(await send("再来一次"),{say:"",motion});
  delete reply.say;
  await assert.rejects(send("还在吗？"),/无效回复/);
});

test("a shared scene receives one early choice on the original turn, before its silent receipt",async()=>{
  const id="a7640000-b40a-4226-b717-f072653c16d8";
  const view={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"]};
  const calls=[],frames=[];
  let stream;
  const signal=new AbortController().signal;
  const api=await roster((url,init)=>{
    calls.push({url,init});
    return new Response(new ReadableStream({start(c){stream=c}}),{headers:{"Content-Type":"application/x-ndjson"}});
  });
  const frame={ok:true,id,motion:{skill:"nod"}};
  const write=x=>stream.enqueue(new TextEncoder().encode(JSON.stringify(x)+"\n"));
  let settled=false;
  const reply=api.select("one",true).turn(" 点头 ",signal,view,id,x=>frames.push(x)).finally(()=>{settled=true});
  const [{url,init}]=calls;
  assert.equal(url,turn(id)+"?stream=1");
  assert.equal(init.method,"PUT");
  assert.equal(init.signal,signal);
  assert.equal(init.credentials,"same-origin");
  assert.equal(init.redirect,"error");
  assert.deepEqual(JSON.parse(init.body),{projectId:"sample",room:view,message:"点头"});
  write({...frame,id:"other"});
  write(frame);
  write(frame);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(frames,[frame]);
  assert.equal(settled,false);
  write({version:1,turnId:id,state:"done",say:""});
  stream.close();
  assert.deepEqual(await reply,{say:""});
  assert.equal(calls.length,1);
});

test("room receipt identity and recovery never authorize a replay or text retry",async()=>{
  const id="a7640000-b40a-4226-b717-f072653c16d8",motion={skill:"nod"};
  const view={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"]};
  const done={version:1,turnId:id,state:"done",say:"好",motion};
  const writes=[];
  let response=done;
  const api=await roster((url,init)=>{
    writes.push([init.method,url]);
    return Response.json(response);
  });
  const send=(share,scene)=>api.select("one",share).turn("你好",undefined,scene,id,()=>assert.fail("unexpected action"));
  assert.deepEqual(await send(true,view),{say:"好",motion});
  response={...done,recovered:true};
  assert.deepEqual(await send(true,view),{say:"好",recovered:true});
  for (const bad of [{turnId:"other"},{version:2},{state:"failed"},{say:null}]) {
    response={...done,...bad};
    await assert.rejects(send(true,view));
  }
  response={success:true,reply:{role:"companion",speaker:"one",text:"好"},motion};
  await assert.rejects(send(false,view));
  await assert.rejects(send(true,undefined));
  assert.deepEqual(writes,Array(8).fill(["PUT",turn(id)+"?stream=1"]));
});

test("a cut stream can recover only text for this selection and outstanding turn",async()=>{
  const turnId="a7640000-b40a-4226-b717-f072653c16d8",motion={skill:"nod"};
  const view={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"]};
  const calls=[],frames=[];
  let state="working";
  const api=await roster((url,init)=>{
    calls.push(init.method);
    if(init.method==="PUT")return new Response(JSON.stringify({ok:true,id:turnId,motion})+"\n",
      {headers:{"Content-Type":"application/x-ndjson"}});
    assert.equal(url,turn(turnId)+"?projectId=sample");
    assert.equal(init.body,undefined);
    return Response.json({version:1,turnId,state,say:"",motion,voiceId:"ignored"});
  });
  const actor=api.select("one",true);
  await assert.rejects(actor.turn("点头",undefined,view,turnId,x=>frames.push(x)));
  assert.equal((await api.select("one",true).status(turnId)).reason,"unavailable");
  assert.equal((await actor.status("other")).reason,"unavailable");
  assert.equal((await actor.status(turnId)).reason,"working");
  state="done";
  assert.deepEqual(await actor.status(turnId),{ok:true,id:turnId,say:"",recovered:true});
  assert.equal((await actor.status(turnId)).reason,"unavailable");
  assert.deepEqual(frames,[{ok:true,id:turnId,motion}]);
  assert.deepEqual(calls,["PUT","GET","GET"]);
});

test("text-only Room turns keep their receipt without sharing a scene or resending",async()=>{
  for (const [share,scene,state] of [[false,{v:2},"done"],[true,undefined,"done"],[false,undefined,"missing"]]) {
    const turnId=crypto.randomUUID(), calls=[], motion={skill:"nod"};
    const api=await roster((url,init)=>{
      calls.push([init.method,url,init.body && JSON.parse(init.body)]);
      if (init.method==="PUT") return new Response(JSON.stringify({ok:true,id:turnId,motion})+"\n",
        {headers:{"Content-Type":"application/x-ndjson"}}); // Cut before the final record.
      return Response.json({version:1,turnId,state,say:"",motion});
    });
    const actor=api.select("one",share), frames=[];
    const result=await deliverTurn({id:turnId,words:"好",at:Date.now()},
      ()=>actor.turn("好",undefined,scene,turnId,frame=>frames.push(frame)),{
        status:id=>actor.status(id),sendText:()=>assert.fail("unexpected retry"),
        available:()=>true,progress(){},async sleep(){},
      });
    assert.deepEqual(calls,[
      ["PUT",turn(turnId)+"?stream=1",{projectId:"sample",message:"好"}],
      ["GET",turn(turnId)+"?projectId=sample",undefined],
    ]);
    assert.deepEqual(frames,[]);
    assert.deepEqual(result,state==="done" ? {ok:true,id:turnId,say:"",recovered:true,sceneChanged:true}
      : {ok:false,reason:"uncertain"});
  }
});
