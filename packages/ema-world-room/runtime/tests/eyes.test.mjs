import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {studioBridge} from "../server/studio.mjs";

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
