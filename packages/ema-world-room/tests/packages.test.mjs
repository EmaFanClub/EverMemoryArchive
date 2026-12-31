import test from "node:test";
import assert from "node:assert/strict";
import { encode,openPackage } from "../../../scripts/expression/room/contracts/assets.mjs";
import { ownerApi } from "../workbenches/room/ui/bridge.mjs";
import { deliverTurn } from "../../ema/src/turn-delivery.ts";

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
  const calls=[],turnId=crypto.randomUUID();
  const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
    calls.push([url,init]);
    return Response.json(init.method ? {version:1,turnId,state:"done",say:"test"} :
      {personas:[{id:"one",name:"First"},{id:"two",name:"Second"}]});
  });
  assert.equal(api.select(""),null);
  assert.throws(()=>api.select("one"));
  assert.equal(calls.length,0);
  await api.list();
  assert.throws(()=>api.select("other"));
  await assert.rejects(api.select("two").turn("test"),/编号/);
  await assert.rejects(api.select("one",true).turn("test",undefined,{v:2}),/编号/);
  assert.deepEqual(await api.select("one").turn("test",undefined,{fake:"title"},turnId),{say:"test"});
  assert.equal(calls[1][0],"/api/plugins/@penguinharness/use-ema/persona/chat/receipt?stream=1");
  assert.deepEqual(JSON.parse(calls[1][1].body),{id:"one",projectId:"sample",turnId,op:"send",message:"test"});
  assert.equal(calls.length,2);
  await assert.rejects(api.select("two").turn("test",undefined,undefined,crypto.randomUUID()),/未确认/);
});
test("a silent gesture completes without turning a legacy action into speech",async()=>{
  const reply={version:1,state:"done",say:""}, motion={skill:"nod"};
  const api=ownerApi("/api/projects/sample/room",async(_,init)=>Response.json(
    init.method ? {...reply,turnId:JSON.parse(init.body).turnId,motion} : {personas:[{id:"one",name:"First"}]}));
  await api.list();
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
  const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
    if(!init.method)return Response.json({personas:[{id:"one"}]});
    calls.push({url,init});
    return new Response(new ReadableStream({start(c){stream=c}}),{headers:{"Content-Type":"application/x-ndjson"}});
  });
  await api.list();
  const frame={ok:true,id,motion:{skill:"nod"}};
  const write=x=>stream.enqueue(new TextEncoder().encode(JSON.stringify(x)+"\n"));
  let settled=false;
  const reply=api.select("one",true).turn(" 点头 ",signal,view,id,x=>frames.push(x)).finally(()=>{settled=true});
  const [{url,init}]=calls;
  assert.equal(url,"/api/plugins/@penguinharness/use-ema/persona/chat/receipt?stream=1");
  assert.equal(init.signal,signal);
  assert.equal(init.credentials,"same-origin");
  assert.equal(init.redirect,"error");
  assert.deepEqual(JSON.parse(init.body),{id:"one",projectId:"sample",turnId:id,op:"send",room:view,message:"点头"});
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
  const posts=[];
  let response=done;
  const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
    if(!init.method)return Response.json({personas:[{id:"one"}]});
    posts.push(url);
    return Response.json(response);
  });
  await api.list();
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
  assert.equal(posts.length,8);
  assert.ok(posts.every(url=>url.endsWith("/persona/chat/receipt?stream=1")));
});

test("a cut stream can recover only text for this selection and outstanding turn",async()=>{
  const turnId="a7640000-b40a-4226-b717-f072653c16d8",motion={skill:"nod"};
  const view={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"]};
  const calls=[],frames=[];
  let state="working";
  const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
    if(!init.method)return Response.json({personas:[{id:"one"}]});
    const body=JSON.parse(init.body);
    calls.push(body.op);
    if(body.op==="send")return new Response(JSON.stringify({ok:true,id:turnId,motion})+"\n",
      {headers:{"Content-Type":"application/x-ndjson"}});
    assert.ok(url.endsWith("/persona/chat/receipt"));
    assert.deepEqual(body,{id:"one",projectId:"sample",turnId,op:"status"});
    return Response.json({version:1,turnId,state,say:"",motion,voiceId:"ignored"});
  });
  await api.list();
  const actor=api.select("one",true);
  await assert.rejects(actor.turn("点头",undefined,view,turnId,x=>frames.push(x)));
  assert.equal((await api.select("one",true).status(turnId)).reason,"unavailable");
  assert.equal((await actor.status("other")).reason,"unavailable");
  assert.equal((await actor.status(turnId)).reason,"working");
  state="done";
  assert.deepEqual(await actor.status(turnId),{ok:true,id:turnId,say:"",recovered:true});
  assert.equal((await actor.status(turnId)).reason,"unavailable");
  assert.deepEqual(frames,[{ok:true,id:turnId,motion}]);
  assert.deepEqual(calls,["send","status","status"]);
});

test("text-only Room turns keep their receipt without sharing a scene or resending",async()=>{
  for (const [share,scene,state] of [[false,{v:2},"done"],[true,undefined,"done"],[false,undefined,"missing"]]) {
    const turnId=crypto.randomUUID(), calls=[], motion={skill:"nod"};
    const api=ownerApi("/api/projects/sample/room",async(url,init)=>{
      if (!init.method) return Response.json({personas:[{id:"one"}]});
      const body=JSON.parse(init.body);
      calls.push(body);
      if (body.op==="send") return new Response(JSON.stringify({ok:true,id:turnId,motion})+"\n",
        {headers:{"Content-Type":"application/x-ndjson"}}); // Cut before the final record.
      return Response.json({version:1,turnId,state,say:"",motion});
    });
    await api.list();
    const actor=api.select("one",share), frames=[];
    const result=await deliverTurn({id:turnId,words:"好",at:Date.now()},
      ()=>actor.turn("好",undefined,scene,turnId,frame=>frames.push(frame)),{
        status:id=>actor.status(id),sendText:()=>assert.fail("unexpected retry"),
        available:()=>true,progress(){},async sleep(){},
      });
    assert.deepEqual(calls,[
      {id:"one",projectId:"sample",turnId,op:"send",message:"好"},
      {id:"one",projectId:"sample",turnId,op:"status"},
    ]);
    assert.deepEqual(frames,[]);
    assert.deepEqual(result,state==="done" ? {ok:true,id:turnId,say:"",recovered:true,sceneChanged:true}
      : {ok:false,reason:"uncertain"});
  }
});
