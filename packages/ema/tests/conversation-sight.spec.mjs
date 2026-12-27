const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {offerConversationSight,dialogueSightHint,sightTool,describeExposure} from "../src/cognition/conversation-sight.ts";
import {visualPacket} from "../src/cognition/vision.ts";
const proof="a".repeat(64),answer="线绕过来了。";
const make=(inspect,current=()=>true)=>offerConversationSight({
  targets:["loom","basket"],details:["thread"],labels:{loom:"织机",thread:"线轴"},id:"weave",current,inspect});

const select=(tool,label,check=()=>{})=>tool.choices.find(c=>c.label===label)?.run(check);

test("an aim has a concrete observation, never a replacement answer or motion",async()=>{
  const calls=[];
  const lens=make(async q=>{calls.push(q);return {answer,proof}});
  const tool=sightTool(lens);
  assert.doesNotMatch(dialogueSightHint(lens),/织机|Action|penguin/);
  assert.equal(tool.choices.length,3+2*lens.targets.length+lens.details.length+1);
  for(const c of tool.choices)assert.deepEqual(Object.keys(c),["label","run"]);
  assert.equal(await select(tool,"请求保留本次脱敏照片"),undefined);
  assert.equal(await select(tool,"仔细观察unregistered"),undefined);
  assert.equal(await select(tool,"放大看未登记的细节"),undefined);
  assert.equal(calls.length,0);
  assert.deepEqual(await select(tool,"仔细观察织机"),{stage:"observed",observation:answer});
  assert.deepEqual(calls,[{action:"inspect",target:"loom"}]);
  assert.deepEqual(tool.receipt,{id:"weave",phase:"used",proof});
  assert.equal(await select(tool,"看向前方"),undefined);
  assert.deepEqual(await select(tool,"请求保留本次脱敏照片"),{stage:"requested"});
  assert.equal(tool.receipt.keepPhoto,true);
});

test("only the explicit aim is captured; a guessed target is never substituted",async()=>{
  const calls=[];
  const lens=make(async q=>{calls.push(q);return {answer,proof}});
  assert.equal(await lens.inspect({action:"observe",target:"loom"}),undefined);
  assert.equal(await lens.inspect({action:"lookAround",target:"basket"}),undefined);
  await select(sightTool(lens),"向右环视");
  assert.deepEqual(calls,[{action:"lookAround",target:"right"}]);
});

test("a detail outside the gaze catalog requests one crop in the forward view",async()=>{
  const calls=[];
  const tool=sightTool(make(async aim=>{calls.push(aim);return {answer,proof}}));
  assert.deepEqual(await select(tool,"放大看线轴"),{stage:"observed",observation:answer});
  assert.deepEqual(calls,[{action:"observe",focus:"thread"}]);
  assert.equal(await select(tool,"看向织机"),undefined);
});

test("shared labels do not conflate gaze targets or details",async()=>{
  const calls=[];
  const lens=offerConversationSight({targets:["book0","book1"],details:["book0","book1"],labels:{book0:"书",book1:"书"},
    id:"two",current:()=>true,inspect:async aim=>{calls.push(aim);return {answer,proof}}});
  const tool=sightTool(lens);
  assert.equal(await select(tool,"看向书"),undefined);
  assert.equal(await select(tool,"放大看书"),undefined);
  await select(tool,"放大看书#book1");
  assert.deepEqual(calls,[{action:"inspect",target:"book1",focus:"book1"}]);
  assert.equal(tool.receipt.keepPhoto,undefined);
});

test("a frame without the selected close-up cannot certify a detail or justify a photo",async()=>{
  const registry={thread:{name:"线轴",kind:"object"}};
  const image="data:image/jpeg;base64,"+"A".repeat(128);
  const mark={id:"thread",view:"A",box:[10,10,80,80]};
  for(const shown of [false,true]){
    const frame=visualPacket({image,marks:shown?[mark,{...mark,view:"D"}]:[mark],focus:"thread"},registry);
    let holds=0;
    const ports={digest:async()=>proof,hold:()=>++holds,settle:()=>{},
      async *run(system,parts,done){
        done("completed",{output:1});
        yield {event_type:"message",content_items:[{type:"text.done",text:answer}]};
        yield {event_type:"stop",finish_reason:"stop"};
      }};
    const tool=sightTool(make(aim=>describeExposure(ports,frame,aim)));
    assert.deepEqual(await select(tool,"放大看线轴"),shown?{stage:"observed",observation:answer}:{stage:"failed"});
    assert.equal(holds,Number(shown));
    assert.equal(tool.receipt.phase,shown?"used":"failed");
    if(!shown)assert.equal(await select(tool,"请求保留本次脱敏照片"),undefined);
  }
});

test("check gates capture and disclosure, not just the final reply",async()=>{
  let live=false,shots=0;
  const check=()=>{if(!live)throw Error("expired")};
  const tool=sightTool(make(async()=>{shots++;live=false;return {answer,proof}}));
  await assert.rejects(select(tool,"看向前方",check),/expired/);
  assert.equal(shots,0);
  assert.equal(tool.receipt,undefined);
  live=true;
  await assert.rejects(select(tool,"看向前方",check),/expired/);
  assert.equal(shots,1);
  assert.deepEqual(tool.receipt,{id:"weave",phase:"failed"});
});

test("revocation before or during acquisition invalidates the observation",async()=>{
  let live=false;
  assert.equal(make(async()=>assert.fail(),()=>live),undefined);
  live=true;
  const lens=make(async()=>{live=false;return {answer,proof}},()=>live);
  const tool=sightTool(lens);
  assert.deepEqual(await select(tool,"看向前方"),{stage:"failed"});
  assert.deepEqual(tool.receipt,{phase:"failed",id:"weave"});
  assert.equal(await select(tool,"请求保留本次脱敏照片"),undefined);
});

test("one request even across concurrent handlers sharing the same grant",async()=>{
  let n=0;
  const lens=make(async()=>{n++;return {answer,proof}});
  const results=await Promise.all([select(sightTool(lens),"看向前方"),select(sightTool(lens),"放大看线轴")]);
  assert.equal(n,1);
  assert.deepEqual(results.map(r=>r.stage).sort(),["failed","observed"]);
});

test("a sight tool never returns image bytes, diagnostics, an unproven observation or a fabricated receipt",async()=>{
  for(const value of [undefined,{answer,proof:"bad"},{answer:"data:image/png;base64,X",proof},{answer:"",proof}]){
    const tool=sightTool(make(async()=>value));
    assert.deepEqual(await select(tool,"看向前方"),{stage:"failed"});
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
  assert.deepEqual(await select(tool,"看向前方"),{stage:"failed"});
  assert.equal(await select(tool,"请求保留本次脱敏照片"),undefined);
});
