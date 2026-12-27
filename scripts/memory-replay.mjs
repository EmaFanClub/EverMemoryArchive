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
const view={id:"guild",at,actions:{wait:"stay",draw:"make a sketch"}};
const first=observe(fork(seed),{...view,scene:"A visitor left some paper."});
const second=observe(fork(seed),{...view,scene:"The room is quiet."});
const firstResult=first.witness("draw","cancelled","A sketch.");
const a=firstResult.next;
const b=second.witness("wait","completed").next;
assert.equal(first.request.system,second.request.system);
const next={id:"park",at:at+hour,actions:{wait:"stay",bind:"bind pages"},scene:"Another afternoon."};
const probe=(actor,mode)=>observe(fork(JSON.parse(JSON.stringify(actor)),mode),next);
assert.deepEqual(probe(a,"empty").request,probe(b,"empty").request);
assert.notEqual(probe(a).request.prompt,probe(b).request.prompt);
assert.match(probe(a).request.prompt,/!draw/);
assert.doesNotMatch(probe(a,"events").request.prompt,/A sketch|!draw/);
assert.doesNotMatch(probe(a,"noReceipts").request.prompt,/!draw/);
assert.doesNotMatch(probe(a,"self").request.prompt,/visitor left/);
assert.equal(a.receipts[0].outcome,"cancelled");
assert.equal(seed.turn,0);
assert.throws(()=>probe(b).witness("draw","completed"),/invalid selection/);
const still=probe(b).witness(undefined).next;
assert.deepEqual(still.receipts,b.receipts);
assert.deepEqual(still.speech,b.speech);
assert.equal(still.observations.at(-1).text,next.scene);
assert.throws(()=>probe(b).witness(undefined,"completed"),/unexpected receipt/);
const beforeReview=JSON.stringify(a);
const tried=probe(a).witness("bind","failed");
const facts=[firstResult,tried].map(({next:archive},index)=>{
  const receipt=archive.receipts.at(-1);
  return {turn:archive.turn,at:Math.floor(receipt.at/1000),action:receipt.action,
    result:receipt.outcome,menu:Object.keys(index?next.actions:view.actions)};
});
const {actor,space}=a.receipts[0];
const inspect=()=>reviewTrajectory([{actor,space,world:"archive",catalog:["draw","wait","bind"],facts}],
  {actor,space,now:facts[1].at,days:7,timeZone:"UTC"});
assert.deepEqual(inspect().intentions,[]);
assert.doesNotMatch(JSON.stringify(inspect()),/visitor left|A sketch/);
assert.equal(JSON.stringify(a),beforeReview);
console.log("Independent forks, tool calls and read-only receipt history: OK");

// Optional public fixture, supplied locally. An oracle measures the capacity
// of the actual reader + projection; it does not measure the model's recall.
if (process.argv[2]==="--locomo") {
  const {readFileSync}=await import("node:fs");
  const {createHash}=await import("node:crypto");
  const {actorHistory,microDream,actorProjection}=await import("../packages/ema/dist/cognition/index.js");
  const source=readFileSync(process.argv[3]);
  assert.equal(createHash("sha256").update(source).digest("hex"),
    "79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4");
  const actor="aoi_rei", audience={world:"qqbot",channel:"qqbot:group:fiction"};
  const totals={recent:0,carried:0,older:0,positive:0,adversarial:0,complete:0};
  const rolling={windows:0,complete:0,recent:0,carried:0};
  const questions=new Set(), evidence={pairs:0,cold:0,resumed:0,outsideDirectory:0};
  for (const {conversation:c,qa} of JSON.parse(source)) {
    const sessions=Object.keys(c).filter(k=>/^session_\d+$/.test(k)).map(k=>({
      at:Date.parse(c[k+"_date_time"].split(" on ").reverse().join(" ")+" UTC"), rows:c[k],
    })).sort((a,b)=>a.at-b.at);
    for (let end=1;end<=sessions.length;end++)
      await measure(sessions.slice(0,end),qa,end===sessions.length);
  }
  async function measure(sessions,qa,last) {
    const now=sessions.at(-1).at+hour;
    const rows=sessions.flatMap(s=>s.rows.map((m,i)=>({...m,at:s.at+i*1000})))
      .filter(m=>m.at>=now-30*24*hour && m.text?.trim()).sort((a,b)=>a.at-b.at);
    const chat={personaId:actor,messages:rows.map((m,i)=>({...audience,role:"user",speaker:"player",
      senderName:m.speaker,text:m.text,actorTurn:i+1,at:new Date(m.at).toISOString()}))};
    const frame={actor,space:"studio:chat",dialogue:actorHistory(chat,actor,now,audience),scenes:[],experience:[]};
    const {visible}=actorProjection(frame,"message");
    const choose=ids=>microDream(chat,actor,now,audience,"oracle",async()=>JSON.stringify(ids),visible);
    const recent=rows.filter(m=>now-m.at<=72*hour).length;
    const carried=Math.min(recent,actorProjection(frame,"message",8200,await choose([])).visible);
    rolling.windows++;
    rolling.recent+=recent;
    rolling.carried+=carried;
    if (carried===recent) rolling.complete++;
    if (last) {
      totals.recent+=recent;
      totals.carried+=carried;
      totals.older+=rows.length-recent;
    }
    // Counterfactual: recent dialogue is still present, nothing is pending.
    // Never feed questions, answers or future rows to a model.
    const active={seen:rows.length};
    const delta={...frame,dialogue:actorHistory(chat,actor,now,audience,active)};
    for (const q of qa) {
      const ids=q.evidence.map(id=>rows.findIndex(m=>m.dia_id===id));
      if (ids.some(i=>i<0 || rows[i].img_url)) continue;
      const old=ids.filter(i=>now-rows[i].at>72*hour);
      if (!old.length) continue;
      const selection=await choose(old);
      const cold=actorProjection(frame,"message",8200,selection);
      const warm=actorProjection(delta,"message",8200,selection,active);
      assert.ok(Math.max(Buffer.byteLength(cold.context),Buffer.byteLength(warm.context))<=8200);
      const suffix=cold.visible-cold.recalled.length;
      const included=ids.every(i=>i>=rows.length-suffix || cold.recalled.includes(i));
      questions.add(q);
      evidence.pairs++;
      if (included) evidence.cold++;
      // If no prediction is needed, the whole log already fits.
      if (selection ? old.every(i=>warm.recalled.includes(i)) : included) evidence.resumed++;
      if (selection && old.some(i=>!selection.picks.some(p=>p.index===i))) evidence.outsideDirectory++;
      if (last) {
        totals[q.category===5?"adversarial":"positive"]++;
        if (included && suffix>=recent) totals.complete++;
      }
    }
  }
  console.log("LoCoMo 30-day windows · evidence only, NOT answers",totals);
  console.log("Rolling 72-hour coverage · overlapping windows",rolling);
  console.log("Rolling 30-day evidence · known positions, NOT answers",{questions:questions.size,...evidence});
}
