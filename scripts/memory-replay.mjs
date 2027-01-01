// No network or live store. A deliberately simple reader tests the measuring
// instrument. Its verdicts are NOT estimates of model quality.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {fork,newborn,observe} from "./twin-lab.mjs";
import {actorHistory,DEFAULT_ACTOR_CONTEXT_BYTES} from "../packages/ema-memory/dist/cognition/dialogue.js";
import {reviewTrajectory} from "../plugins/ema-world-room/runtime/server/trajectory-review.ts";
import {worldSpeaker} from "../packages/ema-cognition/dist/speaker.js";
import {microDream,actorProjection,memoryCue,prepareMicroDream,recollect} from "../packages/ema-memory/dist/index.js";
const {memoryAblations,runMemoryReplay}=await replayFixture();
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
  const args=process.argv.slice(4), fullLog=args.includes("--full-log");
  const submitted=args.find(x=>x.startsWith("--submitted="))?.slice("--submitted=".length);
  assert.ok(submitted===undefined || fullLog && ["prior","after"].includes(submitted),"expected --full-log --submitted=prior|after");
  const endpoint=args.find(x=>x.startsWith("--endpoint="))?.slice("--endpoint=".length);
  const bytes=args.filter(x=>x!=="--full-log" && !x.startsWith("--submitted=") && !x.startsWith("--endpoint="));
  assert.ok(bytes.length<=1 && args.length===bytes.length+Number(fullLog)+Number(submitted!=null)+Number(endpoint!=null),
    "unexpected or duplicate replay option");
  const limit=Number(bytes[0] ?? DEFAULT_ACTOR_CONTEXT_BYTES);
  assert.ok(Number.isSafeInteger(limit) && limit>0,"expected memory bytes after identity");
  assert.ok(endpoint===undefined || fullLog && !submitted && limit===31783 && ["dev","held","all"].includes(endpoint),
    "expected --full-log 31783 --endpoint=dev|held|all without --submitted");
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
  const costs=()=>({prepared:0,withCandidates:0,indexBytes:0,inputBytes:0,maxIndexBytes:0,prepareCpuUs:0});
  const plans=costs(), paired={};
  const positionsIn=index=>index.split("\n").map(line=>JSON.parse(line)[0]).filter(Number.isInteger);
  const available=directory=>new Map(directory?.picks.map(p=>[p.index,p]));
  let windowsWithGain=0;
  const variants=endpoint && await readers();
  for (const [co,{conversation:c,qa}] of JSON.parse(source).entries()) {
    if (endpoint && endpoint!=="all" && (co%2===1)!==(endpoint==="dev")) continue;
    const sessions=Object.keys(c).filter(k=>/^session_\d+$/.test(k)).map(k=>({
      session:k,at:Date.parse(c[k+"_date_time"].split(" on ").reverse().join(" ")+" UTC"), rows:c[k],
    })).sort((a,b)=>a.at-b.at);
    for (let end=endpoint?sessions.length:1;end<=sessions.length;end++)
      await measure(sessions.slice(0,end),qa,end===sessions.length,co);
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
  async function prepared(snapshot,now,prepare=prepareMicroDream,stats=plans) {
    const {chat,direct}=snapshot, end=chat.messages.length, row=chat.messages.at(-1), at=Date.parse(row.at);
    const name=worldSpeaker(row.world,row.channel,"",row.senderName);
    const cue=memoryCue([{index:end-1,speaker:name,text:row.text,body:row.text}],end);
    const visible=at===now?direct.visible:view(chat,at).direct.visible;
    const wall=performance.now(), start=process.cpuUsage();
    const plan=prepare(chat,actor,at,audience,cue,visible,"older");
    const cpu=process.cpuUsage(start);
    if (endpoint) stats.prepareMs+=performance.now()-wall;
    stats.prepared++;
    stats.prepareCpuUs+=cpu.user+cpu.system;
    let packet;
    const ids=plan?await plan(async(system,index,text)=>{
      if (endpoint) packet=[system,index,text];
      const bytes=Buffer.byteLength(index);
      stats.withCandidates++;
      stats.indexBytes+=bytes;
      stats.maxIndexBytes=Math.max(stats.maxIndexBytes,bytes);
      stats.inputBytes+=Buffer.byteLength(system+index+"\n眼前："+text);
      return JSON.stringify(positionsIn(index));
    }):[];
    return {...snapshot,packet,available:available(recollect(chat,actor,now,audience,ids,direct.visible))};
  }
  function committed(chat,now,text) {
    const row={...audience,role:"user",speaker:"player",senderName:"访客",text,
      actorTurn:chat.messages.length+1,at:new Date(now).toISOString()};
    return view({...chat,messages:[...chat.messages,row]},now);
  }
  function project(source,ids,now) {
    const {frame,direct}=source;
    const missing=ids.filter(i=>!direct.presented.includes(i));
    const picks=missing.map(i=>source.available.get(i)).filter(Boolean);
    const selection=picks.length?{now,picks}:undefined;
    const cold=picks.length ? actorProjection(frame,"message",limit,selection) : direct;
    assert.ok(Buffer.byteLength(cold.context)<=limit);
    const suffix=cold.visible-cold.recalled.length;
    const included=ids.every(i=>cold.presented.includes(i));
    return {missing,picks,selection,cold,suffix,included};
  }
  async function measure(sessions,qa,last,co) {
    const now=sessions.at(-1).at+hour;
    const rows=sessions.flatMap(s=>s.rows.map((m,i)=>({...m,session:s.session,at:s.at+i*1000})))
      .filter(m=>(fullLog || m.at>=now-30*24*hour) && m.text?.trim()).sort((a,b)=>a.at-b.at);
    const chat={personaId:actor,messages:rows.map((m,i)=>({...audience,role:"user",speaker:"player",
      senderName:m.speaker,text:m.text,actorTurn:i+1,at:new Date(m.at).toISOString()}))};
    const initial=view(chat,now), {direct}=initial;
    if (endpoint) return compare(co,initial,rows,now,qa);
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
    const carried=direct.presented.filter(i=>now-rows[i].at<=72*hour).length;
    if (direct.presented.filter(i=>now-rows[i].at<=30*24*hour).length===month) rolling.wholeMonth++;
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
          after.set(q.question,await prepared(committed(chat,now,q.question),now));
        }
        source=after.get(q.question);
      }
      const {active,delta}=source;
      const {missing,picks,selection,cold,suffix,included}=project(source,ids,now);
      const warm=actorProjection(delta,"message",limit,selection,active);
      assert.ok(Buffer.byteLength(warm.context)<=limit);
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
  if (endpoint) {
    console.log("plain1 = text-only category 1; mapped includes image-associated text. slots = same allowance, old ranking.");
    console.log("Each JSON row: [direct, prior menu union, prior fitted, posted direct, after menu union, after fitted].");
    console.log("Endpoints · after = next turn only, gains/losses vs B on after menu union. Evidence, NOT answers.");
    console.table(paired);
  } else {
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
  // The only Git read is opt-in and pinned. Use the existing compiled imports;
  // swap just the two extra nomination lists, never the archive or projection.
  async function readers() {
    const {registerHooks}=await import("node:module");
    const root=new URL("../",import.meta.url), pinnedPath="packages/ema/src/cognition/memory-association.ts";
    const revision="670642e2b1d0da048ce1ee7602831b96ee32cc9d";
    const pinned=execFileSync("git",["show",revision+":"+pinnedPath],{cwd:root,encoding:"utf8",env:{...process.env,GIT_NO_LAZY_FETCH:"1"}});
    // Keep the pinned selector, but supply the same authorized iterator as every other arm.
    const evidence=replace(pinned,'import { clip, dialogue, dialogueRow, evidence, type DialogueItem } from "./actor-memory.js";',
      'import { actorEvidence, unseen, type ActorAudience, type DialogueItem } from "@prism-shadow/ema-cognition/evidence.js";\n'+
      'import { clip } from "@prism-shadow/ema-cognition/context-perception.js";\n'+
      'import { dialogueRow, evidence } from "./dialogue.js";');
    const B=replace(evidence,'import { unseen, type ActorAudience, type ActorSession } from "./actor-session.js";',
      'import type { ActorSession } from "@prism-shadow/ema-transcript/reader.js";')+
      "\nfunction dialogue(chat,actor,now,audience,active,range){return actorEvidence(chat,actor,now,audience).lines(active,range);}";
    const HC=readFileSync(new URL("packages/ema-memory/src/cognition/memory-association.ts",root),"utf8");
    function replace(code,call,off) {
      assert.equal(code.split(call).length,2,"Expected exactly one "+call);
      return code.replace(call,off);
    }
    const noH=(code,list="[]")=>replace(code,"const direct=hybrid(primary,query,docs);","const direct="+list+";");
    const noC=code=>replace(code,"const linked=continuation(query,sources,layer,docs);","const linked=undefined;");
    // slots: same nomination allowance with the original lexical ranking.
    // off and base check parity and the inventory before spending saved bytes.
    const slots=replace(noH(noC(HC),"order(primary)"),"const limit=rows.length+4;","const limit=rows.length+5;");
    const sources={B,H:noC(HC),C:noH(HC),HC,slots,
      off:noH(noC(HC)),base:replace(B,"if (budget>=0) extend(","if (false) extend(")};
    const result={};
    for (const [name,source] of Object.entries(sources)) {
      const target=new URL("packages/ema-memory/dist/cognition/memory-association.js?arm="+name,root).href;
      const hook=registerHooks({load:(url,ctx,next)=>url===target
        ? {source,format:"module-typescript",shortCircuit:true} : next(url,ctx)});
      try { result[name]=(await import(target)).prepareMicroDream; }
      finally { hook.deregister(); }
    }
    return result;
  }
  async function compare(co,initial,rows,now,qa) {
    const started=performance.now(), costsByStage={}, groups={}, changed=[];
    const names=Object.keys(variants).filter(k=>k!=="off" && k!=="base");
    const positions=new Map(rows.map((row,i)=>[row.dia_id,i]));
    const month=rows.filter(m=>now-m.at<=30*24*hour).length;
    const skipped={adversarial:0,noEvidence:0,unmapped:0};
    async function menus(stage,snapshot) {
      const run={}, stats=costsByStage[stage]??={};
      for (const [name,prepare] of Object.entries(variants)) {
        const counter=stats[name]??={...costs(),positions:0,prepareMs:0};
        run[name]=await prepared(snapshot,now,prepare,counter);
        assert.ok(run[name].packet && counter.maxIndexBytes<=16384 && run[name].available.size);
        counter.positions+=run[name].available.size;
      }
      assert.deepEqual(run.off.packet,run.B.packet,"Both nominations off must reproduce Git");
      const [system,index,cue]=run.base.packet;
      const context=x=>x.split("\n").filter(row=>row.startsWith("[null,"));
      for (const name of names) {
        const row=run[name];
        assert.equal(row.packet[0],system);
        assert.equal(row.packet[2],cue);
        assert.deepEqual(context(row.packet[1]),context(index));
        for (const id of run.base.available.keys()) assert.ok(row.available.has(id),"Lost an original position");
      }
      return run;
    }
    const prior=await menus("prior",initial);
    for (const [j,q] of qa.entries()) {
      if (q.category===5) { skipped.adversarial++; continue; }
      const text=q.question, speaker=worldSpeaker(audience.world,audience.channel,"","访客");
      const letter=memoryCue([{index:0,speaker,text,body:text}]);
      // These ten endpoints have no monthly gap: a question cannot trigger
      // immediate retrieval. Fail if that changes, rather than mixing phases.
      for (const name of names) assert.equal(variants[name](initial.chat,actor,now,audience,
        {...letter,positions:new Set()},initial.direct.visible,"month"),undefined);
      const after=await menus("after",committed(initial.chat,now,text));
      // Only now expose evidence labels to the scorer.
      const ids=[...new Set(q.evidence)].map(id=>positions.get(id));
      if (!ids.length) { skipped.noEvidence++; continue; }
      if (ids.some(i=>i==null)) { skipped.unmapped++; continue; }
      const image=ids.some(i=>rows[i].img_url), scores={};
      for (const name of names) {
        scores[name]=[prior[name],after[name]].flatMap(source=>{
          const {missing,picks,suffix,included}=project(source,ids,now);
          assert.ok(suffix>=month+source.active.seen-rows.length);
          return [Number(!missing.length),Number(picks.length===missing.length),Number(included)];
        });
      }
      if (new Set(Object.values(scores).map(x=>x.join(""))).size>1)
        changed.push({j,category:q.category,image,scores});
      const keys=["mapped","mapped"+q.category];
      if (!image) keys.push("plain","plain"+q.category,ids.length>1?"multi":"single");
      for (const key of keys) {
        const group=groups[key]??={n:0};
        group.n++;
        for (const name of names) {
          const sum=group[name]??=Array(6).fill(0);
          scores[name].forEach((v,i)=>sum[i]+=v);
          if (!["plain1","plain","multi","mapped1","mapped"].includes(key)) continue;
          const total=paired[key+":"+name]??={n:0,direct:0,prior:0,fitPrior:0,post:0,after:0,fitAfter:0,gain:0,loss:0};
          total.n++;
          ["direct","prior","fitPrior","post","after","fitAfter"].forEach((metric,i)=>total[metric]+=scores[name][i]);
          if (scores[name][4]!==scores.B[4]) total[scores[name][4]?"gain":"loss"]++;
        }
      }
    }
    for (const stats of Object.values(costsByStage)) { delete stats.off; delete stats.base; }
    console.log(JSON.stringify({co,skipped,groups,changed,costsByStage,elapsedMs:Math.round(performance.now()-started)}));
  }
} else assert.ok(!process.argv[2],"expected --locomo <local path>");

// Compile the fixture and its one pure source dependency only for this replay.
async function replayFixture() {
  const tests=new URL("../packages/ema-memory/tests/",import.meta.url);
  const out=mkdtempSync(new URL(".replay-",tests));
  try {
    execFileSync(process.execPath,[fileURLToPath(import.meta.resolve("typescript/bin/tsc")),
      "--strict","--skipLibCheck","--target","ES2022","--module","NodeNext",
      "--rootDir","..","--outDir",out,"memory-replay.ts"],{cwd:tests,stdio:"inherit"});
    return await import(pathToFileURL(join(out,"tests","memory-replay.js")));
  } finally {
    rmSync(out,{recursive:true,force:true});
  }
}
