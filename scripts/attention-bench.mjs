// Node 24.6+ CPU only: node scripts/attention-bench.mjs [--json]
// Real World deltas, attention, selector menu and warm projection. No service,
// model, disk store or network. A lexical stub probes transport, NOT quality.
// Future CPU scorer/Agent arms must use the same prefix and account for their
// own time/usage. Split training and evaluation by actor + story family, not
// by turn. Never use these tiny calibration cases for training or report
// CPU-only fixture timings as an LLM latency, a token count or a bill.
import assert from "node:assert/strict";
import { cpus } from "node:os";
import "../packages/ema/runtime/tests/resolve.mjs";
const { pageFor } = await import("../packages/ema/runtime/tests/presence-page.mjs");
const { Scene } = await import("../packages/ema/runtime/hd0/scene.mjs");
const { ActorRuntime } = await import("../packages/ema/runtime/actor/service.mjs");
const { cue } = await import("../packages/ema/runtime/actor/association.mjs");
const { DEFAULT_ACTOR_CONTEXT_BYTES } = await import("../packages/ema/src/cognition/actor-memory.ts");
const { actorHistory, actorProjection } = await import("../packages/ema/src/cognition/actor-turn.ts");
const { prepareMicroDream, recollect } = await import("../packages/ema/src/cognition/memory-association.ts");

// Remove the concern before sampling. Each replay owns its clock and changes.
const policies = ["current","noConcern"];
const routes = {
  off: () => false,
  related: change => change.kind === "related",
  group: change => change.kind === "group",
  all: () => true,
};
const T = 1797696200, questionAt = T+7;
const dim = ["lamp_dim"], off = [...dim,"lamp_off"], both = [...dim,"curtain_open"];
const cases = [
  { id:"one", writes:dim },
  { id:"cluster", writes:off },
  { id:"overlap", writes:both, concern:true },
  { id:"urgent", writes:dim, concern:true, timer:60 },
  { id:"reading", writes:both, timer:60, reading:true },
  { id:"slow", writes:off, latency:3 },
  { id:"visible", writes:off, short:true },
];

async function accept({writes,concern,reading=false,timer=5,share=true,delay=0,withdraw=false}, attention="current") {
  let checkpoint, time=T;
  const world=await Scene.open("",T);
  world.habitat.at="desk";
  world.activity=reading?"reading":"resting";
  const l=new ActorRuntime("",T,{clock:()=>time},{
    commit(_,state) { checkpoint={until:state.until,next:state.next,slots:[...state.pulseSlots]}; },
  });
  l.until=reading;
  l.next=T+timer;
  if (concern && attention==="current") l.lingering.w1={kind:"wish", target:"lamp", text:"读完留意灯光", born:T-1};
  l.view=world.frame(T);
  l.scene={
    async send(input,now) {
      assert.ok(!("share" in input.req) && !("client" in input.req));
      return {value:await world.execute(input,now),frame:world.frame(now)};
    },
  };
  const a=l.attention;
  // An existing visitor, not an arrival or a call. End typing before the
  // first write. Each arm uses the production page and resident connection.
  const {page,view}=pageFor(l,{view:{at:"near",share,busy:true}});
  page.enter();
  view.busy=false;
  page.sample();
  for (const [i,skill] of writes.entries()) {
    time=T+1+i;
    const serial=l.dwelling.rev;
    const result=await page.use({revision:l.habitat.revision,serial,skill});
    assert.deepEqual(result,{ok:true,serial:serial+1});
  }
  const now=T+writes.length, change=a.sample(l,now);
  const scene=l.encounter.observe();
  const {at,trigger} = a.next(l,now,change,scene);
  if (at >= questionAt) return;
  time=at;
  const turn=l.turn={kind:trigger,start:at,change,scene,
    serial:l.dwelling.rev,revision:l.habitat.revision};
  turn.q=l.question(at,turn);
  const submitted = at+delay;
  time=submitted;
  if (withdraw) {
    view.share=false;
    page.sample();
    view.share=true;
    page.sample();
  }
  if (!a.valid(l,turn)) return;
  a.attended(l,turn,submitted);
  return { at:submitted, early:trigger==="ambient", change:turn.change, actor:l, checkpoint };
}

// Controls outside the score: latency does not grant or withdraw sharing.
assert.equal((await accept({writes:off,share:false})).change,undefined);
assert.equal((await accept({writes:off,delay:300})).change.kind,"group");
assert.equal(await accept({writes:off,withdraw:true}),undefined);

// Both changes are available at +2. A simultaneous timer absorbs them;
// even one second of room lets an observation precede the reading alarm.
for (const timer of [2,3,4,5,60]) {
  const idle=await accept({writes:both,timer});
  const page=await accept({writes:both,timer,reading:true});
  assert.ok(page && idle,"the same writes must reach both observations");
  assert.equal(page.at,idle.at);
  assert.deepEqual(page.actor.turn.q.nearbyChanges,idle.change.rows);
  assert.equal(page.at,T+2);
  assert.equal(page.actor.turn.kind,timer===2?"timer":"ambient");
  assert.equal(page.actor.activity,"reading");
  assert.deepEqual(page.actor.pulseSlots,timer===2?[]:[T+2]);
  assert.deepEqual(page.checkpoint,{until:true,next:T+timer,slots:page.actor.pulseSlots});
}

const id = "example", audience = {world:"qqbot",channel:"qqbot:group:fiction"};
const limit = DEFAULT_ACTOR_CONTEXT_BYTES - 1024; // synthetic identity reservation
const evidence = "阅读灯旁的茶具选青瓷。";
function history(n) {
  const messages = [evidence, "窗帘后面放着一把伞。", ...Array.from({length:n},(_,i)=>
    "午后沿着小径走到码头，第"+i+"次记录潮汐。")].map((text,i)=>({
    ...audience, role:"user", speaker:"player", actorTurn:i+1, text,
    at:new Date((T-40*86400+i)*1000).toISOString(),
  }));
  const chat = {personaId:id,messages}, active = {seen:messages.length};
  const frame = handle => ({actor:id,scenes:[],experience:[],
    dialogue:actorHistory(chat,id,T*1000,audience,handle,limit)});
  const direct = actorProjection(frame(),"clock",limit);
  return {chat,active,direct,warm:frame(active)};
}
const long = history(480), short = history(8);
assert.ok(!long.direct.context.includes(evidence) && short.direct.context.includes(evidence));

async function run(c,policy,route) {
  const {chat,active,direct,warm} = c.short ? short : long;
  const start = performance.now();
  const view = await accept(c,policy);
  const signal = view?.change && route(view.change) && cue(view.change);
  const decisionUs = (performance.now()-start)*1000;
  const plan = signal && prepareMicroDream(chat,id,view.at*1000,audience,signal,direct.visible);
  let bytes=0;
  const ids = plan && await plan(async (system,index,text)=>{
    bytes=Buffer.byteLength(system+index+"\n眼前："+text);
    const pairs = [...text.matchAll(/(?=(\p{Script=Han}{2}))/gu)].map(m=>m[1]);
    return JSON.stringify(index.split("\n").map(line=>JSON.parse(line))
      .filter(([i,,,heard])=>Number.isInteger(i) && pairs.some(p=>heard.includes(p))).map(row=>row[0]));
  });
  // Only now does the user ask: “上次说好的那套茶具，要选什么材质？”
  // Assume a successful commit in the same session; no service/queue races.
  const submittedAt = bytes ? view.at-T : null;
  const returnedAt = bytes ? submittedAt+(c.latency??1) : null;
  const late = bytes>0 && T+returnedAt>questionAt;
  const ready = ids && !late && recollect(chat,id,questionAt*1000,audience,ids,direct.visible);
  const sent = actorProjection(warm,"message",limit,ready || undefined,active);
  return { decisionUs, stepUs:(performance.now()-start)*1000, submittedAt, returnedAt,
    hit:Number(direct.context.includes(evidence) || sent.context.includes(evidence)),
    extra:sent.recalled.filter(i=>i!==0).length, early:Number(!!view?.early),
    calls:Number(bytes>0), bytes, late:Number(late),
  };
}

// Unscored controls: the former four-second miss now fits. At +7 a reply
// is still usable; at +8 it is too late. The scored slow case stays at 3s.
const slow=cases.find(c=>c.id==="slow");
for (const [latency,returned,hit,late] of [[4,6,1,0],[5,7,1,0],[6,8,0,1]]) {
  const r=await run({...slow,latency},"current",routes.all);
  assert.deepEqual([r.submittedAt,r.returnedAt,r.hit,r.late],[2,returned,hit,late]);
}

// Hits include one direct-history control. "extra" counts non-answer rows,
// "early" counts extra observations before the timer, not interruptions.
// Only incremental non-text selection requests are charged. The deadline
// and reader delays above are virtual seconds, independent of CPU timings.
const repeats=160, rows=[];
const cost = (values,p) => Math.round(values.sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]);
for (const attention of policies) {
  for (const [bridge,route] of Object.entries(routes)) {
    const trace = {};
    for (const c of cases) {
      const {decisionUs,stepUs,...result}=await run(c,attention,route);
      trace[c.id]=result;
    }
    const total = field => Object.values(trace).reduce((n,r)=>n+r[field],0);
    assert.equal(trace.visible.hit,1);
    assert.equal(trace.visible.calls,0);
    assert.equal(trace.slow.hit,Number(bridge==="group" || bridge==="all"));
    if (bridge==="off") assert.equal(total("calls"),0);
    if (attention==="current" && bridge==="all") {
      assert.equal(trace.urgent.hit,1);
      assert.equal(trace.overlap.extra,0);
      assert.deepEqual([trace.slow.submittedAt,trace.slow.returnedAt,trace.slow.late],[2,5,0]);
      assert.equal(trace.reading.hit,1);
    }
    if (attention==="noConcern" && bridge==="all") assert.equal(trace.urgent.hit,0);
    // Time the warmed single-thread replay separately from the one-pass counts.
    const decision=[], step=[], before=process.threadCpuUsage();
    for (let i=0;i<repeats;i++) for (const c of cases) {
      const {decisionUs,stepUs}=await run(c,attention,route);
      decision.push(decisionUs);
      step.push(stepUs);
    }
    const cpu=process.threadCpuUsage(before);
    rows.push({attention,bridge,hit:total("hit"),extra:total("extra"),early:total("early"),
      calls:total("calls"),late:total("late"),bytes:total("bytes"),
      cpuUs:Math.round((cpu.user+cpu.system)/step.length)||null,decisionP95us:cost(decision,.95),
      stepP50us:cost(step,.50),stepP95us:cost(step,.95),trace});
  }
}
const device = {cpu:cpus()[0]?.model,arch:process.arch,platform:process.platform,node:process.version,
  contextBytes:limit, deadlineSeconds:questionAt-T, traces:cases.length, samplesPerArm:cases.length*repeats,
  processPeakRssKiB:process.resourceUsage().maxRSS};
const note = "CPU-only synthetic replay, lexical stub; hits include direct history. Bytes: selector inputs only. No LLM accuracy, latency or billing measured.";
if (process.argv.includes("--json")) console.log(JSON.stringify({note,device,rows}));
else {
  console.log(note,device);
  console.table(rows.map(({trace,...summary})=>summary));
}
