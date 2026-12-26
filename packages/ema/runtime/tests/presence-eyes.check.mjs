import test from "node:test";
import assert from "node:assert/strict";
import { adapter } from "./presence-adapter.mjs";
import { createEyes, offer } from "../actor/eyes.mjs";
const { Contact } = await import("../actor/contact.mjs");

const client = "a".repeat(36);
const image = "data:image/jpeg;base64," + Buffer.concat([
  Buffer.from("ffd8ffc00011080240038003","hex"),Buffer.alloc(97560),Buffer.from("ffd9","hex"),
]).toString("base64");
const mark = {id:"visitor",view:"A",box:[0,150,610,975]};
const choice = {action:"lookAt",target:"visitor"};

function room() {
  const port = createEyes(true), c = new Contact(port);
  const l = {contact:c, habitat:{at:"desk",revision:1,hand:null}, dwelling:{current:null}};
  Object.assign(c,{lens:true,client,cue:"near",until:500,place:"desk"});
  const q = {contact:"near"};
  const decide = (t,eyeChoice) => {
    const frame = port.offer(l,q,t);
    port.resolve(l,q,{eyeChoice},t+1);
    return frame;
  };
  const view = t => port.publicView(l,client,t);
  const message = id => ({op:"eye",client,id,image,marks:[mark]});
  return {port,c,l,q,decide,view,message};
}

test("Actor grant, exact JPEG shape, scoped visual marks and one-shot private consumption", () => {
  const {port,c,l,q,decide,view,message} = room();
  assert.equal(offer(l,q,2),q,"checkout has no camera grant");
  decide(3,null);
  decide(5,{action:"inspect",target:"chat"});
  assert.equal(view(7),null);
  decide(8,choice);
  assert.equal(port.publicView(l,"other",9),null);
  const first = view(9);
  assert.equal(first.phase,"chosen");
  assert.equal(port.offer(l,q,9),q);
  const msg = message(first.id);
  for (const marks of [
    [{...mark,view:"C"}], [mark,{...mark,view:"D"}], [{...mark,text:"x"}],
    [{...mark,box:[0,0,4,1001]}], [mark,mark], [{...mark,id:"self"}],
    [{...mark,id:"cup0",heldBy:"visitor"}], [{...mark,heldBy:"self"}],
    [mark,{...mark,id:"cup0",heldBy:"visitor",hand:"unknown"}],
  ]) assert.equal(port.deliver(l,{...msg,marks},10).ok,false);
  for (const patch of [{client:"b"},{id:"other"},{image:image.slice(0,100)},
      {image:image.repeat(2)},{image:image+"!"},{chat:""},{op:"near"}])
    assert.equal(port.deliver(l,{...msg,...patch},10).ok,false);
  assert.ok(port.deliver(l,msg,10).ok);
  assert.ok(!port.deliver(l,msg,11).ok);
  assert.ok(!("image" in view(11)) && !("marks" in view(11)));
  const frame = port.offer(l,q,12).eyeFrame;
  assert.deepEqual(frame.marks,[mark]);
  assert.equal(frame.image,image);
  assert.equal(frame.focus,null);
  assert.ok(!("image" in c.eye) && !("eyeFrame" in q));
  const proof = "b".repeat(64);
  port.resolve(l,q,{imageId:first.id,imageProof:proof,imageAccepted:true,keepPhoto:true,
    eyeChoice:{...choice,focus:"visitor"}},13);
  const second = view(13);
  assert.deepEqual(second.previous,{id:first.id,phase:"used",proof,keepPhoto:true});
  assert.equal(second.focus,"visitor");
  assert.ok(!("keepPhoto" in second));
  assert.ok(port.deliver(l,{...message(second.id),marks:[mark,{...mark,view:"D"}]},14).ok);
  assert.ok(!("image" in port.offer(l,q,134).eyeFrame));
  assert.equal(c.eye.phase,"expired");
  decide(155,choice);
  c.session = {};
  assert.equal(view(157),null);
  for (const id of ["sleep","shower"]) {
    decide(166,choice);
    l.dwelling.current = {id};
    assert.equal(view(168),null);
    assert.equal(port.offer(l,q,168),q);
    l.dwelling.current = null;
  }
  decide(172,choice);
  assert.equal(view(194).phase,"expired");
  assert.equal(port.offer(l,q,501),q);
});

test("A live view can follow a same-client cue change, never revocation or departure", async () => {
  const {port,c,l,q,decide,view,message} = room();
  const packet = {op:"near",client,revision:1,cue:"room",ambient:true};
  const req = {...packet,lens:"quad-v1"};
  const beat = async (x,t) => assert.ok((await c.signal(l,x,t)).ok);
  await beat(req,900);
  decide(900,choice);
  const key = c.eye.id;
  assert.ok(port.deliver(l,message(key),903).ok);
  await beat({op:"near",lens:"quad-v1",client,revision:1,cue:"near"},904);
  const frame = port.offer(l,q,906);
  assert.equal(frame.eyeFrame.image,image);
  assert.equal(view(906).id,key);
  const brain = adapter((_,wire,args) => {
    assert.ok(!wire.eyeFrame);
    const [text,part] = args.messages[0].content_items;
    assert.ok(!text.text.includes("base64"));
    assert.equal(part.image_url,image);
    return {action:"attention",focus:"stay",keepPhoto:true};
  });
  const answer = await brain({...frame,event:"presence",allowed:["attention"],habitat:l.habitat});
  assert.equal(answer.imageAccepted,true);
  assert.match(answer.imageProof,/^[a-f0-9]{64}$/);
  port.resolve(l,q,answer,906);
  assert.equal(view(906).keepPhoto,true);
  await beat(packet,907);
  assert.equal(port.offer(l,q,908),q);
  assert.equal(c.eye,null);
  await beat(req,910);
  decide(911,choice);
  await beat({op:"gone",client,revision:1},915);
  assert.ok(!c.eye && !c.lens);
});

test("No claimed use without an exact proof, and a skipped packet is not a receipt", () => {
  for (const skipped of [false,true]) {
    const {port,l,q,decide,view,message} = room();
    decide(1,choice);
    const {id} = view(2);
    assert.ok(port.deliver(l,message(id),3).ok);
    port.offer(l,q,4);
    port.resolve(l,q,{imageId:id,imageAccepted:true,imageProof:"invalid",keepPhoto:true,
      ...(skipped && {imageSkipped:id})},5);
    assert.equal(view(5).phase,skipped ? "skipped" : "spent");
    assert.ok(!view(5).keepPhoto && !view(5).proof);
    assert.ok(!port.offer(l,q,6).eyeFrame.image);
  }
});
