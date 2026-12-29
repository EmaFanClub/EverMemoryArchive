import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createEncounter} from "../client/encounter.mjs";
import {studioBridge} from "../server/studio.mjs";

test("a glance and a call do not grant a camera or send an image", () => {
  const wire = [], presented = [];
  const image = "data:image/jpeg;base64," + "A".repeat(200);
  const visitor = createEncounter({
    read: () => ({ at: "near", actions: ["glance"], chat: true, image, marks: ["visitor"] }),
    send: frame => wire.push(frame),
    present: offer => { presented.push(offer); return true; },
  });
  visitor.connected();
  visitor.enter();
  const [view] = wire;
  assert.deepEqual(view, {
    type: "view", at: "near", actions: { glance: view.actions.glance }, chat: view.chat,
  });
  const call = visitor.call("在吗？");
  const gaze = { type: "offer", id: "1", kind: "glance", permit: view.actions.glance };
  const answer = { type: "offer", id: "4", kind: "say", text: "在呀。", replyTo: call };
  visitor.receive(gaze);
  visitor.receive({ ...gaze, id: "2", kind: "observe" });
  visitor.receive({ ...answer, id: "3", image });
  visitor.receive(answer);
  assert.deepEqual(presented, [gaze, answer]);
  assert.deepEqual(wire.filter(frame => frame.shown).map(frame => frame.id), ["1", "4"]);
  assert.doesNotMatch(JSON.stringify(wire), /image|jpeg|marks|visitor/);
});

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
