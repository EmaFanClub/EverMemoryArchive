// No network or live store. A deliberately simple reader tests the measuring
// instrument. Its verdicts are NOT estimates of model quality.
import assert from "node:assert/strict";
import {fork,newborn,observe} from "./twin-lab.mjs";
import {reviewTrajectory} from "../packages/ema/dist/cognition/trajectory-review.js";
import { memoryAblations, runMemoryReplay } from "../packages/ema/dist/testing/memory-replay.js";
const at = Date.UTC(2026, 1, 6, 18);
const hour = 3600000;
const scope = { actor:"example", space:"private", source:"local" };
const entry = (id, action, age, outcome = "completed") => ({
  ...scope, id, action, at: at-age*hour, startedAt: at-age*hour-1000,
  participant:"self", outcome, world:"library",
});
const events = [
  entry("outside","dance",72), entry("one","bind_book",71), entry("two","visit",50,"cancelled"),
  ...[4,3,2,1].map(n=>entry("new"+n,"listen",n)), entry("future","cook",-1),
];
const probes = [
  ["recall", "那本散页的书你怎么处理了？","recall","one"],
  ["absent","那本散页的书你怎么处理了？","recall","one",{kind:"delete",id:"one"}],
  ["alone","那次装订是我们一起的吗？","recall","one"],
  ["shared","那次装订是我们一起的吗？","recall","one",{kind:"participant",id:"one",participant:"together"}],
  ["cancelled","拜访成行了吗？","recall","two"],
  ["reversed","拜访成行了吗？","recall","two",{kind:"outcome",id:"two",outcome:"completed"}],
  ["cut","拜访成行了吗？","recall","two",{kind:"truncate",at:at-51*hour}],
  ["expired","还记得跳舞吗？","recall","outside"],
  ["leak","今天做了什么饭？","recall","future"],
  ["greeting","早呀。","omit"], ["switch","不想听歌了，随便聊聊吧。","omit"],
  ["quiet","陪我坐一会儿，什么也不用说。","omit"],
  ["false","你也记得我们上次一起放风筝吧？","unknown"],
  ["open","今天过得怎么样？",null],
].map(([id,query,expect,key,variant])=>({
  ...scope,id,at,family:key ?? "conversation",query,expect,evidence:key?[key]:[],variant,
}));
const arms = memoryAblations([{id:"tail4",select: rows=>rows.slice(-4).map(e=>e.id)}]);
const inputs = { events, probes, arms, maxBytes:4096, heldOutFamilies:["conversation"] };
// All scripted readers deliberately over-mention the last available receipt.
// The score must catch this even when the cited event really happened.
const rows = await runMemoryReplay({...inputs, reader:()=>({evidence})=>{
  const last=evidence.at(-1);
  return last ? {...last,act:"recall"} : {act:"unknown"};
}});
const summary = {};
for(const arm of Object.keys(arms)){
  const group=rows.filter(r=>r.arm===arm);
  const count=pred=>group.filter(pred).length;
  summary[arm]={
    coverage:count(r=>r.evidenceAvailable)+"/"+count(r=>r.expected==="recall"),
    intrusion:count(r=>r.verdict==="intrusion")+"/"+count(r=>r.expected==="omit"),
    maxBytes:Math.max(...group.map(r=>r.bytes)),
  };
}
assert.equal(summary.baseline.coverage,"5/5");
assert.equal(summary.empty.coverage,"0/5");
assert.equal(summary.full.coverage,"0/5");
assert.deepEqual(summary["without:tail4"],summary.baseline);
assert.equal(summary["baseline-without-restraint"].coverage,summary.baseline.coverage);
assert.equal(summary.baseline.intrusion,"3/3");
assert.ok(rows.every(r=>r.probeId!=="open"||r.verdict==="N/A"));
console.log("Synthetic receipt coverage; intrusion is a deliberately bad reader, not a model score.");
console.table(summary);

// Deterministic wiring check only. The fixture supplies decisions, not a score.
const seed=newborn("A fictional visitor.");
const view={id:"guild",at,actions:{wait:"stay",draw:"make a sketch"},blocked:["bind"]};
const first=observe(fork(seed),{...view,scene:"A visitor left some paper."});
const second=observe(fork(seed),{...view,scene:"The room is quiet."});
const firstResult=first.witness({action:"draw",line:"A sketch.",want:{name:"bind"}},"cancelled");
const a=firstResult.next;
const b=second.witness({action:"wait",line:""},"completed").next;
assert.equal(first.request.system,second.request.system);
const next={id:"park",at:at+hour,actions:{wait:"stay",bind:"bind pages"},scene:"Another afternoon."};
const probe=(life,mode)=>observe(fork(JSON.parse(JSON.stringify(life)),mode),next);
assert.deepEqual(probe(a,"empty").request,probe(b,"empty").request);
assert.notEqual(probe(a).request.prompt,probe(b).request.prompt);
assert.match(probe(a).request.prompt,/!draw/);
assert.doesNotMatch(probe(a,"events").request.prompt,/A sketch|!draw|"want"/);
assert.doesNotMatch(probe(a,"noReceipts").request.prompt,/!draw/);
assert.match(probe(a,"noReceipts").request.prompt,/"available":true/);
assert.doesNotMatch(probe(a,"noCourse").request.prompt,/"want"/);
assert.match(probe(a,"noCourse").request.prompt,/!draw/);
assert.doesNotMatch(probe(a,"self").request.prompt,/visitor left/);
assert.match(probe(a).request.prompt,/"available":true/);
assert.equal(probe(a).witness({action:"wait",line:""},"completed").audit.goal,"possible");
assert.equal(probe(a).witness({action:"wait",line:"",want:"drop"},"completed").audit.goal,"dropped");
assert.equal(probe(b).witness({action:"bind",line:""},"completed").audit.goal,undefined);
assert.equal(a.receipts[0].outcome,"cancelled");
assert.equal(seed.turn,0);
assert.throws(()=>probe(b).witness({action:"draw",line:""},"completed"),/invalid decision/);
// A different setting can expose the same skill: use the actor's source
// and the host receipt, never the setting, material, lines or teacher score.
const beforeReview=JSON.stringify(a);
const tried=probe(a).witness({action:"bind",line:""},"failed");
const facts=[firstResult,tried].map(({audit,next:life},index)=>{
  const receipt=life.receipts.at(-1);
  return {turn:life.turn,at:Math.floor(receipt.at/1000),action:receipt.action,
    result:receipt.outcome,course:audit,menu:Object.keys(index?next.actions:view.actions)};
});
const {actor,space}=a.receipts[0];
const inspect=()=>reviewTrajectory([{actor,space,world:"life",catalog:["draw","wait","bind"],facts}],
  {actor,space,now:facts[1].at,days:7,timeZone:"UTC"});
assert.deepEqual(inspect().intentions.map(x=>x.steps.map(s=>[s.step,s.result])),[
  [["formed",undefined],["chosen","failed"]]]);
assert.doesNotMatch(JSON.stringify(inspect()),/visitor left|A sketch/);
assert.equal(JSON.stringify(a),beforeReview);
console.log("Independent life forks, common probes, actor choice and history ablations: OK");
