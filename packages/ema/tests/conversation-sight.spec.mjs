const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {offerConversationSight,dialogueSightHint,sightTool,describeExposure} from "../src/cognition/conversation-sight.ts";
const proof="a".repeat(64),answer="线绕过来了。";
const make=(inspect,current=()=>true)=>offerConversationSight({
  targets:["loom","basket"],details:["thread"],labels:{loom:"织机",thread:"线轴"},id:"weave",current,inspect});

test("an aim has a concrete observation, never a replacement answer or motion",async()=>{
  const calls=[];
  const lens=make(async q=>{calls.push(q);return {answer,proof}});
  const tool=sightTool(lens);
  assert.ok(dialogueSightHint(lens).includes("织机"));
  assert.equal(dialogueSightHint(lens).includes("Action"),false);
  assert.equal(await tool.look("keep"),undefined);
  assert.equal(await tool.look("inspect","unregistered"),undefined);
  assert.equal(await tool.look("lookAt","loom","bad"),undefined);
  assert.equal(calls.length,0);
  assert.deepEqual(await tool.look("inspect","loom","thread"),{stage:"observed",observation:answer});
  assert.deepEqual(calls,[{action:"inspect",target:"loom",focus:"thread"}]);
  assert.deepEqual(tool.receipt,{id:"weave",phase:"used",proof});
  assert.equal(await tool.look("observe"),undefined);
  assert.deepEqual(await tool.look("keep"),{stage:"requested"});
  assert.equal(tool.receipt.keepPhoto,true);
});

test("only the explicit aim is captured; a guessed target is never substituted",async()=>{
  const calls=[];
  const lens=make(async q=>{calls.push(q);return {answer,proof}});
  assert.equal(await lens.inspect({action:"observe",target:"loom"}),undefined);
  assert.equal(await lens.inspect({action:"lookAround",target:"basket"}),undefined);
  await sightTool(lens).look("lookAround","right");
  assert.deepEqual(calls,[{action:"lookAround",target:"right"}]);
});
test("revocation before or during acquisition invalidates the observation",async()=>{
  let live=false;
  assert.equal(make(async()=>assert.fail(),()=>live),undefined);
  live=true;
  const lens=make(async()=>{live=false;return {answer,proof}},()=>live);
  const tool=sightTool(lens);
  assert.deepEqual(await tool.look("observe"),{stage:"failed"});
  assert.deepEqual(tool.receipt,{phase:"failed",id:"weave"});
  assert.equal(await tool.look("keep"),undefined);
});

test("one request even across concurrent handlers sharing the same grant",async()=>{
  let n=0;
  const lens=make(async()=>{n++;return {answer,proof}});
  const results=await Promise.all([sightTool(lens).look("observe"),sightTool(lens).look("observe")]);
  assert.equal(n,1);
  assert.deepEqual(results.map(r=>r.stage).sort(),["failed","observed"]);
});

test("a sight tool never returns image bytes, diagnostics, an unproven observation or a fabricated receipt",async()=>{
  for(const value of [undefined,{answer,proof:"bad"},{answer:"data:image/png;base64,X",proof},{answer:"",proof}]){
    const tool=sightTool(make(async()=>value));
    assert.deepEqual(await tool.look("observe"),{stage:"failed"});
    assert.deepEqual(tool.receipt,{id:"weave",phase:"failed"});
  }
});
test("description uses only the frame and aim, once, with settled usage",async()=>{
  let held=0,settled=0;
  const ports={digest:async()=>proof,hold:()=>++held,settle:()=>settled++,
    async *run(system,parts,done) {
      assert.ok(system.includes("不代人说话"));
      assert.equal(parts[0].text,'{"action":"observe"}\nloom');
      assert.equal(parts[1].image_url,"frame");
      done("completed",{output:22});
      yield {event_type:"message",content_items:[{type:"text.done",text:answer}]};
      yield {event_type:"stop",finish_reason:"stop"};
    }};
  const frame={part:{type:"image_url.done",image_url:"frame"},text:"loom"};
  assert.deepEqual(await describeExposure(ports,frame,{action:"observe"}),{answer,proof});
  assert.equal(held,1);
  assert.equal(settled,1);
});
test("a missing exposure does not synthesize a fallback reply",async()=>{
  const tool=sightTool(make(async()=>undefined));
  assert.deepEqual(await tool.look("observe"),{stage:"failed"});
  assert.equal(await tool.look("keep"),undefined);
});
