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
  const {actorHistory,microDream,actorProjection,DEFAULT_ACTOR_CONTEXT_BYTES,
    memoryCue,prepareMicroDream,recollect,worldSpeaker}=await import("../packages/ema/dist/cognition/index.js");
  const args=process.argv.slice(4), fullLog=args.includes("--full-log");
  const submitted=args.find(x=>x.startsWith("--submitted="))?.slice("--submitted=".length);
  assert.ok(submitted===undefined || fullLog && ["prior","after"].includes(submitted),"expected --full-log --submitted=prior|after");
  const limit=Number(args.find(x=>x!=="--full-log" && !x.startsWith("--submitted=")) ?? DEFAULT_ACTOR_CONTEXT_BYTES);
  assert.ok(Number.isSafeInteger(limit) && limit>0,"expected memory bytes after identity");
  const source=readFileSync(process.argv[3]);
  assert.equal(createHash("sha256").update(source).digest("hex"),
    "79fa87e90f04081343b8c8debecb80a9a6842b76a7aa537dc9fdf651ea698ff4");
  const actor="aoi_rei", audience={world:"qqbot",channel:"qqbot:group:fiction"};
  const totals={recent:0,carried:0,older:0,positive:0,adversarial:0,complete:0};
  const rolling={windows:0,complete:0,recent:0,carried:0,wholeMonth:0};
  const predictions={monthGap:0,olderOnly:0};
  const coverage=()=>({questions:new Set(),pairs:0,direct:0,cold:0});
  const evidence={...coverage(),resumed:0,outsideDirectory:0};
  const multi=coverage(),crossSession=coverage(),crossDate=coverage();
  const history=()=>({...coverage(),outsideDirectory:0,notFitted:0,displaced:0,resumed:0});
  const older=history(),olderMulti=history(),olderAdversarial=history(),dedup=history();
  const plans={prepared:0,withCandidates:0,indexBytes:0,inputBytes:0,maxIndexBytes:0,prepareCpuUs:0};
  const positionsIn=index=>index.split("\n").map(line=>JSON.parse(line)[0]).filter(Number.isInteger);
  const available=directory=>new Map(directory?.picks.map(p=>[p.index,p]));
  let windowsWithGain=0;
  for (const {conversation:c,qa} of JSON.parse(source)) {
    const sessions=Object.keys(c).filter(k=>/^session_\d+$/.test(k)).map(k=>({
      session:k,at:Date.parse(c[k+"_date_time"].split(" on ").reverse().join(" ")+" UTC"), rows:c[k],
    })).sort((a,b)=>a.at-b.at);
    for (let end=1;end<=sessions.length;end++)
      await measure(sessions.slice(0,end),qa,end===sessions.length);
  }
  function view(chat,now) {
    const frame={actor,space:"studio:chat",dialogue:actorHistory(chat,actor,now,audience,undefined,limit),scenes:[],experience:[]};
    const active={seen:chat.messages.length};
    // The live handle is assumed to retain the direct suffix, with no late receipts.
    const delta={...frame,dialogue:actorHistory(chat,actor,now,audience,active,limit)};
    return {chat,frame,active,delta,direct:actorProjection(frame,"message",limit)};
  }
  // Build one real older-only menu from a committed message. Return all addressable
  // positions for capacity scoring, not a simulated reply or a prediction.
  async function prepared(snapshot,now) {
    const {chat,direct}=snapshot, end=chat.messages.length, row=chat.messages.at(-1), at=Date.parse(row.at);
    const name=worldSpeaker(row.world,row.channel,"",row.senderName);
    const cue=memoryCue([{index:end-1,speaker:name,text:row.text,body:row.text}],end);
    const visible=at===now?direct.visible:view(chat,at).direct.visible;
    const start=process.cpuUsage();
    const plan=prepareMicroDream(chat,actor,at,audience,cue,visible,"older");
    const cpu=process.cpuUsage(start);
    plans.prepared++;
    plans.prepareCpuUs+=cpu.user+cpu.system;
    const ids=plan?await plan(async(system,index,text)=>{
      const bytes=Buffer.byteLength(index);
      plans.withCandidates++;
      plans.indexBytes+=bytes;
      plans.maxIndexBytes=Math.max(plans.maxIndexBytes,bytes);
      plans.inputBytes+=Buffer.byteLength(system+index+"\n眼前："+text);
      return JSON.stringify(positionsIn(index));
    }):[];
    return {...snapshot,available:available(recollect(chat,actor,now,audience,ids,direct.visible))};
  }
  async function measure(sessions,qa,last) {
    const now=sessions.at(-1).at+hour;
    const rows=sessions.flatMap(s=>s.rows.map((m,i)=>({...m,session:s.session,at:s.at+i*1000})))
      .filter(m=>(fullLog || m.at>=now-30*24*hour) && m.text?.trim()).sort((a,b)=>a.at-b.at);
    const chat={personaId:actor,messages:rows.map((m,i)=>({...audience,role:"user",speaker:"player",
      senderName:m.speaker,text:m.text,actorTurn:i+1,at:new Date(m.at).toISOString()}))};
    const initial=view(chat,now), {direct}=initial;
    let olderOnly=false, gained=false;
    // Get the actual addressable positions once per snapshot. No inference.
    const directory=await microDream(chat,actor,now,audience,"oracle",async(_,index)=>{
      const ids=positionsIn(index);
      if (ids.length) {
        olderOnly=ids.every(i=>now-rows[i].at>30*24*hour);
        predictions[olderOnly?"olderOnly":"monthGap"]++;
      }
      return JSON.stringify(ids);
    },direct.visible);
    initial.available=available(directory);
    const recent=rows.filter(m=>now-m.at<=72*hour).length;
    const month=rows.filter(m=>now-m.at<=30*24*hour).length;
    const carried=Math.min(recent,direct.visible);
    if (direct.visible>=month) rolling.wholeMonth++;
    rolling.windows++;
    rolling.recent+=recent;
    rolling.carried+=carried;
    if (carried===recent) rolling.complete++;
    if (last) {
      totals.recent+=recent;
      totals.carried+=carried;
      totals.older+=month-recent;
    }
    // Freeze the prior plan before reading even the first question.
    const prior=olderOnly && submitted==="prior"?await prepared(initial,now):initial;
    const after=new Map(), seen=new Set();
    const positions=new Map(rows.map((m,i)=>[m.dia_id,i]));
    for (const q of qa) {
      const ids=[...new Set(q.evidence)].map(id=>positions.get(id));
      if (ids.some(i=>i==null || rows[i].img_url)) continue;
      if (!ids.some(i=>i<rows.length-recent)) continue;
      const beyond=ids.some(i=>i<rows.length-month);
      if (beyond && !(fullLog && olderOnly)) continue;
      let source=beyond?prior:initial;
      if (beyond && submitted==="after") {
        // A fresh fork per question; this menu is only for a subsequent turn.
        if (!after.has(q.question)) {
          const row={...audience,role:"user",speaker:"player",senderName:"访客",text:q.question,
            actorTurn:rows.length+1,at:new Date(now).toISOString()};
          after.set(q.question,await prepared(view({...chat,messages:[...chat.messages,row]},now),now));
        }
        source=after.get(q.question);
      }
      const {frame,active,delta}=source;
      const missing=ids.filter(i=>i<active.seen-source.direct.visible);
      const picks=missing.map(i=>source.available.get(i)).filter(Boolean);
      const selection=picks.length?{now,picks}:undefined;
      const cold=picks.length ? actorProjection(frame,"message",limit,selection) : source.direct;
      const warm=actorProjection(delta,"message",limit,selection,active);
      assert.ok(Math.max(Buffer.byteLength(cold.context),Buffer.byteLength(warm.context))<=limit);
      const suffix=cold.visible-cold.recalled.length;
      const included=ids.every(i=>i>=active.seen-suffix || cold.recalled.includes(i));
      const groups=beyond?[older]:[evidence];
      if (beyond) {
        // Known positions are an upper bound. An older row cannot buy
        // space by evicting the last month or another required source.
        assert.ok(suffix>=Math.min(month+active.seen-rows.length,source.direct.visible));
        if (submitted) {
          const key=JSON.stringify([q.question,[...new Set(q.evidence)].sort()]);
          if (!seen.has(key)) groups.push(dedup);
          seen.add(key);
        }
        if (ids.length>1) groups.push(olderMulti);
        if (q.category===5) groups.push(olderAdversarial);
        if (missing.length && included) gained=true;
      } else if (ids.length>1) {
        groups.push(multi);
        const first=rows[ids[0]];
        if (ids.some(i=>rows[i].session!==first.session)) groups.push(crossSession);
        if (ids.some(i=>Math.floor(rows[i].at/(24*hour))!==Math.floor(first.at/(24*hour)))) groups.push(crossDate);
      }
      for (const group of groups) {
        group.questions.add(q);
        group.pairs++;
        if (!missing.length) group.direct++;
        if (included) group.cold++;
        if (beyond) {
          if (picks.length<missing.length) group.outsideDirectory++;
          else if (!missing.every(i=>cold.recalled.includes(i))) group.notFitted++;
          else if (!included) group.displaced++;
          if (missing.every(i=>warm.recalled.includes(i))) group.resumed++;
        }
      }
      if (beyond) continue;
      if (missing.every(i=>warm.recalled.includes(i))) evidence.resumed++;
      if (picks.length<missing.length) evidence.outsideDirectory++;
      if (last) {
        totals[q.category===5?"adversarial":"positive"]++;
        if (included && suffix>=recent) totals.complete++;
      }
    }
    if (gained) windowsWithGain++;
  }
  console.log("LoCoMo 30-day windows · evidence only, NOT answers",{limit,fullLog,...totals});
  console.log("Rolling 72-hour coverage · overlapping windows",rolling);
  console.log("Prediction windows · month gap vs older-only candidates, NOT model calls",predictions);
  const report=group=>({...group,questions:group.questions.size});
  console.log("Rolling 30-day evidence · direct vs cold oracle upper bound, NOT answers",{
    ...report(evidence),multi:report(multi),crossSession:report(crossSession),crossDate:report(crossDate),
  });
  if (fullLog) console.log("Older-only windows · known positions, NOT prediction quality",{
    windowsWithGain,...report(older),multi:report(olderMulti),adversarial:report(olderAdversarial),
  });
  if (submitted) console.log("Submitted cue · following turn only, NOT answers or model calls",{
    submitted,...plans,deduplicated:report(dedup),
  });
}
