const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {createVision,chooseView,settleView,viewPart} from "../src/cognition/vision.ts";
const ctx={actor:"resident",world:"garden",visible:["tree","leaf"],now:200,available:true};
test("a different world supplies its own targets; events never imply looking",()=>{
 const s=createVision();
 for(const bad of [null,undefined,{}, {action:"lookAt",target:"visitor"},{action:"observe",target:"tree"},{action:"pan"}])
   assert.equal(chooseView(s,bad,ctx),undefined);
 for(const choice of [{action:"lookAt",target:"tree"},{action:"observe"},{action:"inspect",target:"leaf"},{action:"lookAround",target:"right"}]){
   assert(!chooseView(s,choice,{...ctx,available:false}));
   let view=chooseView(s,choice,ctx);
   assert.equal(view.world,"garden");
   assert(!chooseView(s,choice,ctx));
   assert(!settleView(s,{...view},{now:500,status:"captured"}));
   assert.equal(settleView(s,view,{now:500,status:"outside"}).status,"outside");
   assert(!settleView(s,view,{now:500,status:"captured"}));
 }
});
test("expired shots cannot be used, remote URLs are not image parts",()=>{
 const s=createVision();
 assert.equal(settleView(s,chooseView(s,{action:"observe"},ctx),{now:21000,status:"captured"}).status,"expired");
 for(const url of ["https://example.invalid",null,"data:image/svg+xml,...","data:image/jpeg;base64,"+"x".repeat(91000)])
   assert(!viewPart(url));
 const image="data:image/jpeg;base64,"+"A".repeat(800);
 assert.deepEqual(viewPart(image),{type:"image_url.done",image_url:image});
});

import {visualPacket,visualDigest} from "../src/cognition/vision.ts";
const reg={owner:{kind:"person",name:"访客"},resident:{kind:"self",name:"自己"},plant:{kind:"object",name:"兰花"}};
const rgb="data:image/jpeg;base64,"+"A".repeat(125000);
const m=(view,id,fields={})=>({view,id,box:[10,100,640,780],...fields});
const pack=(marks,focus)=>visualPacket({image:rgb,marks,focus},reg);
test("focus is independent, optional and restricted by the offering world",()=>{
 const choose=(x,scope=ctx)=>chooseView(createVision(),x,scope);
 const gaze={action:"lookAt",target:"tree"};
 assert.equal(choose(gaze).focus,undefined);
 assert.equal(choose({...gaze,focus:"secret"}).focus,undefined);
 assert.equal(choose({...gaze,focus:"leaf"}).focus,"leaf");
 assert.equal(choose({action:"observe",focus:"bud"},{...ctx,details:["bud"]}).focus,"bud");
 assert.equal(choose({focus:"leaf"}),undefined);
});
test("identity across projections, optional D, body feedback, pixel input unchanged",async()=>{
 const marks=[m("B","resident"),m("A","owner"),m("B","owner"),m("C","owner"),
    m("A","plant",{heldBy:"owner",hand:"right"}),m("D","plant")];
 const p=pack(marks,"plant");
 assert.equal(p.part.image_url,rgb);assert.equal(p.metadata.entities.length,3);
 const [o,v]=p.metadata.entities;
 assert.equal(o.name,"访客");assert.deepEqual(Object.keys(o.boxes),["A","B","C"]);
 assert.equal(v.heldBy,"owner");assert.equal(v.hand,"right");
 assert.equal(p.metadata.detail,"shown");
 const digest=await visualDigest(rgb,p.text);
 assert.equal(digest.length,64);assert.notEqual(digest,await visualDigest(rgb,p.text+"!"));
 assert.notEqual(digest,await visualDigest(rgb+"B",p.text));
 assert.equal(pack(marks.slice(0,-1)).metadata.detail,"empty");
 assert.equal(pack(marks.slice(0,2),"plant").metadata.detail,"not_visible");
});
test("no omniscient context, identity spoof, malformed box or inferred D",()=>{
 for(const marks of [
    [m("B","owner")],[m("C","plant")],[m("A","resident")],[m("A","stranger")],
    [m("A","owner",{name:"wrong"})],[m("A","owner",{box:[0,3,8,3]})],
    [m("A","plant",{heldBy:"owner"})],[m("A","owner"),m("A","owner")],
    [m("A","plant"),m("D","plant")],[m("A","plant",{hand:"right"})]
 ])assert.equal(pack(marks),undefined);
 assert(!pack([m("A","owner"),m("A","plant"),m("D","plant")],"owner"));
 assert.equal(pack([]).metadata.detail,"empty");
});
