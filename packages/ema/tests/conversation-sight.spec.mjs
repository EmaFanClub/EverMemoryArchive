const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {offerConversationSight,dialogueSightHint,finishWithSight,continueConversation} from "../src/cognition/conversation-sight.ts";
const proof="a".repeat(64);
const directive='<Action sight="inspect" target="loom" detail="thread" cue="light">现在看不清。</Action>';
const fallback='<Action>现在看不清。</Action>';
const answer='<Action skill="hold">线绕过来了。</Action>';
const make=(inspect,current=()=>true)=>offerConversationSight({
  targets:["loom","basket"],details:["thread"],labels:{loom:"织机",thread:"线轴"},id:"weave",current,inspect});
test("world without room objects: optional observation, two independent decisions and no draft",async()=>{
  let calls=0;
  const lens=make(async q=>{
    calls++;
    assert.deepEqual(q,{action:"inspect",target:"loom",focus:"thread"});
    return {answer,proof};
  });
  assert(!dialogueSightHint(lens).includes("visitor"));
  assert(dialogueSightHint(lens).includes("织机"));
  const chat="<Action>看一眼这个？</Action>";
  assert.deepEqual(await finishWithSight(chat,lens),{raw:chat});
  assert.equal(calls,0);
  const choice=await finishWithSight(directive,lens);
  assert.equal(choice.raw,answer);assert.equal(choice.eyes.phase,"used");
  assert.equal((await finishWithSight(directive,lens)).raw,fallback);
  assert.equal(calls,1);
});
test("an explicit aim controls the target, never a preliminary skill or a guessed focus",async()=>{
  let seen;
  const lens=make(async q=>{seen=q;return {answer:"<Action>是的。</Action>",proof}});
  assert.equal((await finishWithSight(directive.replace("thread","unregistered"),lens)).raw,fallback);
  assert.equal(seen,undefined);
  const result=await finishWithSight('<Action skill="hold" sight="lookAround" target="right">等一下。</Action>',lens);
  assert.deepEqual(seen,{action:"lookAround",target:"right"});
  assert.equal(result.raw,"<Action>是的。</Action>");
});
test("revoke before or during acquisition; another world cannot take over the same offer",async()=>{
  let visible=false;
  assert.equal(make(()=>assert.fail(),()=>visible),undefined);
  visible=true;
  const lens=make(async()=>{visible=false;return {answer,proof}},()=>visible);
  const result=await finishWithSight(directive,lens);
  assert.deepEqual(result,{raw:fallback,eyes:{id:"weave",phase:"failed"}});
});
test("one request across concurrent handlers; no recursive image requests",async()=>{
  let count=0;
  const lens=make(async()=>{count++;return {answer:directive,proof}});
  const out=await Promise.all([finishWithSight(directive,lens),finishWithSight(directive,lens)]);
  assert.equal(count,1);
  assert(out.every(x=>x.raw===fallback));
});
test("only an explicit, unique post-image choice asks the local album; no control in speech or motion",async()=>{
  const used={id:"weave",phase:"used",proof}
  const post=attrs=>answer.replace("<Action","<Action "+attrs)
  const marked=post('keepPhoto="true"')
  const lens=make(async()=>({answer:marked,proof}))
  assert(!dialogueSightHint(lens).includes("keepPhoto"))
  assert.deepEqual(await finishWithSight(marked,lens),{raw:answer})
  assert.deepEqual(await finishWithSight(directive,lens),{raw:answer,eyes:{...used,keepPhoto:true}})
  for(const attrs of ['keepPhoto="false"','keepPhoto="yes"','keepPhoto="true" keepPhoto="true"','keepPhoto="false" keepPhoto="true"']){
    assert.deepEqual(await finishWithSight(directive,make(async()=>({answer:post(attrs),proof}))),{raw:answer,eyes:used})
  }
  const prose='<Action>我想留住这一幕，keepPhoto="true"。</Action>'
  assert.deepEqual(await finishWithSight(directive,make(async()=>({answer:prose,proof}))),{raw:prose,eyes:used})
  assert.deepEqual(await finishWithSight(directive,make(async()=>({answer:marked,proof:""}))),
    {raw:fallback,eyes:{id:"weave",phase:"failed"}})
});
test("the continuation keeps scene and question; any context reduction is structural",async()=>{
  const frame={part:{type:"image_url.done",image_url:"fixture"},text:"metadata"};
  const actor={identity:"synthetic",context:"x".repeat(19000)};
  const question="那一根呢？";
  let held=0,settled=0;
  const ports={hold:()=>++held,settle:()=>settled++,digest:async()=>proof,run:async function*(system,parts,finish){
    assert(system.includes("hold")&&system.includes("explicit invitation"));
    assert(system.includes('keepPhoto="true"'));
    assert.equal(parts[1],frame.part);assert.equal(parts.length,2);
    assert(parts[0].text.startsWith("<ActorContext>new</ActorContext>"));
    assert(parts[0].text.includes(question)&&parts[0].text.includes("weaving"));
    assert(!parts[0].text.includes("现在看不清"));
    finish("completed",{output:4});
    yield {event_type:"text",content_items:[{type:"text.done",text:answer}]};
    yield {event_type:"stop",finish_reason:"stop"};
  }};
  const aim={action:"inspect",target:"loom"};
  assert.equal(await continueConversation(ports,frame,actor,question,aim,["hold"]),undefined);
  assert.equal(held,0);
  const out=await continueConversation(ports,frame,actor,question,aim,["hold"],{
    scene:"weaving",rules:"explicit invitation",compact:()=>"<ActorContext>new</ActorContext>"});
  assert.deepEqual(out,{answer,proof});
  assert.equal(held,1);assert.equal(settled,1);
});
test("failure before a model call does not charge or invent a view",async()=>{
 const lens=make(async()=>undefined);
 assert.equal((await finishWithSight(directive,lens)).raw,fallback);
 const absent=make(async()=>assert.fail());
 assert.equal((await finishWithSight(directive.replace('sight="inspect"','sight="inspect" sight="observe"'),absent)).raw,fallback);
});
