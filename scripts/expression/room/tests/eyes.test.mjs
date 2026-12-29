import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {attention,withRoom} from "../../../../packages/ema/runtime/tests/presence-fixture.mjs";
import {contactBridge} from "../server/contact.mjs";
import {studioBridge} from "../server/studio.mjs";

test("a visit, heartbeat and gaze can never request a camera frame",()=>withRoom(async r=>{
  const sent=[];
  const bridge=contactBridge(null,{exchange:packet=>{
    sent.push(packet);
    return r.l.signal(packet,r.now);
  }});
  r.l.respond=view=>attention(view,"glance");
  const revision=r.l.habitat.revision,visitor={seat:"away",activity:"free"};
  try {
    for(const request of [
      {op:"visit",cue:"arrival",confirm:true},
      {op:"near",cue:"near",visitor,ambient:true},
      {op:"call",cue:"near",visitor,confirm:true},
    ]){
      // Old pages may advertise a lens. Their attention and physical evidence
      // still work, but the actor port never receives the legacy capability.
      const reply=await bridge.send(r.client,{...request,revision,lens:"quad-v1"});
      assert.equal(reply.ok,true,request.op);
      if(request.op==="near")assert.match(reply.witness,/^[a-f0-9]{32}$/);
      else assert.equal(reply.focus,"glance");
      assert(!("eyes" in reply));
      const packet=sent.at(-1);
      assert.equal(packet.op,request.op);
      assert(!("lens" in packet));
      for(const lens of [true,"quad-v1"])
        assert.equal((await r.l.signal({...packet,lens},r.now)).reason,"invalid");
    }
    const frame={op:"eye",client:r.client,id:"f".repeat(24),image:"data:image/jpeg;base64,"+"A".repeat(200),marks:[]};
    assert.equal((await bridge.send(r.client,frame)).reason,"invalid");
    assert.equal((await r.l.signal(frame,r.now)).reason,"invalid");
    assert.equal(sent.length,3);
  } finally {bridge.close();}
}));

test("only the issuing Studio turn may submit one frame, including a rejected frame",async()=>{
  const image="data:image/jpeg;base64,"+"A".repeat(200);
  const mark={id:"visitor",view:"A",box:[1,75,993,888]};
  for(const invalid of [
    {image:"https://example.invalid",marks:[]},
    {image,marks:[{...mark,caption:"private"}]},
    {image,marks:[{...mark,id:"desk",view:"D"}]},
  ]){
    const client=randomUUID(),id=randomUUID(),viewId="a".repeat(24);
    let received;
    const studio=studioBridge(null,{exchange:async(_words,_room,_id,_lookup,see)=>{
      received=await see({id:viewId,action:"observe",focus:"visitor"});
      return {state:"done",say:"ok",eyes:{id:viewId,phase:"used",proof:"f".repeat(64),keepPhoto:true}};
    }});
    try {
      const room={v:2,activity:"free",seat:"away",fish:"desk",phase:"solo",actions:["nod"]};
      const reply=studio.send({client,id,room,words:"test",confirm:true},()=>true);
      const poll={client,id,op:"poll"};
      assert.equal(studio.view(poll).eyes.id,viewId);
      assert.equal(studio.view(poll).eyes,undefined);
      const submit={client,id,op:"submit",viewId,image,marks:[mark]};
      assert.equal(studio.view({...submit,client:randomUUID()}).ok,false);
      assert.equal(studio.view({...submit,id:randomUUID()}).ok,false);
      assert.equal(studio.view({...submit,...invalid}).ok,true);
      assert.equal(studio.view(submit).ok,false);
      assert.deepEqual((await reply).eyes,{id:viewId,phase:"failed"});
      assert.equal(received,undefined);
    } finally {studio.close();}
  }
});
