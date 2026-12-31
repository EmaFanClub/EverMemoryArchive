import test from "node:test";
import assert from "node:assert/strict";
import "./resolve.mjs";
const {eyePacket} = await import("../resident/lens.mjs");
const image = "data:image/jpeg;base64," + Buffer.concat([
  Buffer.from("ffd8ffc00011080240038003","hex"),Buffer.alloc(97560),Buffer.from("ffd9","hex"),
]).toString("base64");
const mark = {id:"visitor",view:"A",box:[0,150,610,975]};

test("the conversation lens accepts one valid frame, never arbitrary data or extra marks",()=>{
  const packet=eyePacket({image,marks:[mark]});
  assert.equal(packet.part.image_url,image);
  for (const marks of [
    [{...mark,view:"C"}], [mark,{...mark,view:"D"}], [{...mark,text:"x"}],
    [{...mark,box:[0,0,4,1001]}], [mark,mark], [{...mark,id:"self"}],
    [{...mark,id:"cup0",heldBy:"visitor"}], [{...mark,heldBy:"self"}],
    [mark,{...mark,id:"cup0",heldBy:"visitor",hand:"unknown"}],
  ]) assert.ok(!eyePacket({image,marks}));
  for (const invalid of [image.slice(0,100),image.repeat(2),image+"!"])
    assert.ok(!eyePacket({image:invalid,marks:[mark]}));
});
