// No network or live store. A deliberately simple reader tests the measuring
// instrument. Its verdicts are NOT estimates of model quality.
import assert from "node:assert/strict";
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
