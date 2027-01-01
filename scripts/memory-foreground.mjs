// Node 24: node scripts/memory-foreground.mjs [--actor | --standard | --local | --nop] [--smoke]
// Set EMA_BENCH_REV=381d5f27 to read the selected sources from Git in memory.
// Synthetic traces only. Real actor task/commit and isolated SQLite, no model or delivery.
// Run in a dedicated process: replace Penguin transport and the reader's provider/pricing only.
// --actor (bench default) opts into the automatic reader. --standard leaves the product profile unset.
// --local and --nop require factories at the selected revision (absent in f7c20653).
// hit: all original lines at target submission. later: cumulative by submission 2. Non-verbal
// scene/unrelated first receive a change, so their target is already the second submission.
// first: D = direct, R = session-marked addition (including elastic history); digit =
// first submission with that exact line, null = absent. Neither proves a causal link.
// B = selector started after submit, F = before it. UTF-8 payloads and local time to submit,
// not token billing, model latency or answer accuracy. The 14 EA1 inputs are reused, not its oracle.
// EMA_BENCH_ROUNDS=3 measured passes after one warm-up. EMA_BENCH_DETAIL=1 adds
// rawMs[pass][case][cold,warm] in cases order. Time the foreground through beforeSubmit;
// exclude project setup, transcript seeding, model response, commit and background work.
import { createRequire, registerHooks } from "node:module";
import ts from "typescript";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";
import fs from "node:fs";
import { cpus,tmpdir } from "node:os";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {ea1} from "./memory-ea1-fixture.mjs";
const root=new URL("../",import.meta.url).href;
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const git=(...argv)=>execFileSync("git",argv,{cwd:fileURLToPath(root),encoding:"utf8",windowsHide:true,env:{...process.env,GIT_NO_LAZY_FETCH:"1"}});
const rev=process.env.EMA_BENCH_REV;
if(rev)assert.match(rev,/^[0-9a-f]{8,40}$/i);
const packages=rev?["plugins/ema-world-room-hd0/","plugins/use-ema/","packages/"]:["plugins/ema-world-room-hd0/"];
// Only a historical Git blob may use the pre-split layout. The loader always
// runs in the current workspace, next to the current plugin dependencies.
const priorLayout=rev && !git("ls-tree","-d","--name-only",rev,"plugins/use-ema").trim();
// Before Transcript owned appends, the selected runner took a writer, not rows.
const priorTranscript=rev && !git("ls-tree","-d","--name-only",rev,"packages/ema-transcript").trim();
// The old source tree exists only in Git. Resolve its external imports from
// the workspace packages that still declare them, not a stale node_modules.
const legacyDeps=new Map();
if(priorLayout){
  for(const name of fs.readdirSync(new URL("packages/",root))){
    const dir="packages/"+name, manifest=new URL(dir+"/package.json",root);
    if(!fs.existsSync(manifest))continue;
    const pkg=JSON.parse(fs.readFileSync(manifest,"utf8"));
    if(!pkg.private)continue;
    for(const dep of Object.keys(pkg.dependencies??{}))legacyDeps.set(dep,manifest.href);
  }
}
const gitPath=path=>priorLayout?path.replace(/^plugins\//,"packages/"):path;
const manifests=new Map();
const data=s=>"data:text/javascript,"+encodeURIComponent(s);
const isPackage=url=>packages.some(pkg=>url?.startsWith(root+pkg));
registerHooks({
 resolve(spec,ctx,next){
  const importer=ctx.parentURL??"";
  // An absolute service entry can also have disappeared from the worktree.
  if(rev && isPackage(spec))return {url:spec,shortCircuit:true};
  if(spec==="@prism-shadow/ema-penguin/llm-client.js"&&/\/ema-actor\/(src\/connection\.ts|dist\/connection\.js)$/.test(importer))
   return next(data("export class PenguinServerLLMClient {runInPersistentSession(...args){return globalThis.__emaBenchTask(...args)}}"));
  if(importer.endsWith("/memory-reader.ts")||/\/ema-actor\/(src\/memory\.ts|dist\/memory\.js)$/.test(importer)){
   if(spec==="@prismshadow/penguin-core")return next(data("export const mapThinkingLevel=String,streamProjectModel=(...a)=>globalThis.__emaBenchRead(...a)"));
   if(spec==="@prism-shadow/ema-penguin/meter.js"||spec.endsWith("/budget-ledger.js"))return next(data("export const pricedModel=()=>({model:{provider:'local',model_id:'mock'}}),recordSessionBudgetSpend=()=>{}"));
  }
  if(priorLayout && spec==="@prism-shadow/EverMemoryArchive")
    return {url:root+"packages/ema/src/index.ts",shortCircuit:true};
  if(priorLayout && importer.startsWith(root+"packages/ema/")){
    const parentURL=legacyDeps.get(spec.split("/").slice(0,spec.startsWith("@")?2:1).join("/"));
    if(parentURL)return next(spec,{...ctx,parentURL});
  }
  // Only the selected revision's explicit exports can name a private leaf.
  // Never run today's dist or guess a replacement for a missing export.
  if(rev && spec.startsWith("@prism-shadow/")){
    const [,name,...subpath]=spec.split("/"),dir="packages/"+name+"/";
    if(!manifests.has(dir))manifests.set(dir,JSON.parse(git("show",rev+":"+dir+"package.json")));
    const pkg=manifests.get(dir),entry=pkg.exports?.[subpath.length?"./"+subpath.join("/"): "."];
    const target=typeof entry==="string"?entry:entry?.default;
    assert(pkg.private && pkg.name==="@prism-shadow/"+name && target?.startsWith("./dist/"),"Unsupported export "+spec+" at "+rev);
    return {url:root+dir+target.replace("./dist/","src/").replace(/\.js$/,".ts"),shortCircuit:true};
  }
  if(isPackage(importer)&&spec.startsWith(".")){
    const source=new URL(spec.replace(/\.js$/,".ts"),importer);
    if(priorLayout && source.href.startsWith(root+"plugins/ema/"))
      source.href=root+"packages/ema/"+source.href.slice((root+"plugins/ema/").length);
    // A moved module can exist only at the selected revision, not on disk.
    if(rev)return {url:source.href,shortCircuit:true};
    if(spec.endsWith(".js")&&fs.existsSync(source))return next(source.href);
  }
  return next(spec,ctx)
 },
 load(url,ctx,next){
   if(!isPackage(url))return next(url,ctx);
   if(!rev&&!url.endsWith(".ts"))return next(url,ctx);
   const path=gitPath(decodeURIComponent(url.slice(root.length)));
   const source=rev?git("show",rev+":"+path):fs.readFileSync(new URL(url),"utf8");
   return {format:"module",source:url.endsWith(".ts")?ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,experimentalDecorators:true}}).outputText:source,shortCircuit:true}
 }
});
const actor=spec=>import(rev ? spec : pathToFileURL(createRequire(root+"packages/ema/package.json").resolve(spec)).href);
// Only selected Git trees predate the Actor's own connection and memory.
const had=path=>rev&&git("ls-tree","--name-only",rev,gitPath(path)).trim();
const app="packages/ema/src/actors/";
const dir=rev&&!had("packages/ema-actor/src/connection.ts")&&(had(app+"actor-context.ts")?app:"plugins/use-ema/src/services/");
const service=k=>import(root+dir+k+".ts");
// Only a selected historical runner may expose a caller-owned commit.
const priorRunner=dir && had(dir+"actor-runner.ts");
const runner=dir?await service(priorRunner?"actor-runner":"actor-context"):await actor("@prism-shadow/ema-actor/connection.js");
const priorConnection=rev && (priorRunner || runner.actorConnection);
const priorFrame=rev && runner.assembleBoundTurn;
const api=priorRunner ? {} : await actor("@prism-shadow/ema-actor");
const priorSession=rev && !api.receiveWorld && api.runActorSession;
const {observeWorld}=priorRunner || priorSession ? {} : await actor("@prism-shadow/ema-actor/observation.js");
const engine=dir ? had(dir+"session-memory.ts") && await service("session-memory") : await actor("@prism-shadow/ema-actor/memory.js");
const {memoryReader,MemoryReaders}=rev && !engine ? await service("memory-reader") : {};
const {chatStore}=dir ? await service("chat-session") : await actor("@prism-shadow/ema-actor/chat.js");
const cognitionFor=priorLayout && !engine && (await import("@prism-shadow/EverMemoryArchive")).cognitionFor;

// Fixed lexical control: first distinctive overlap and a disjoint second source; no access to marks.
export function lexical(index,cue){
 const terms=s=>new Set([...s.toLowerCase().matchAll(/[a-z]{4,}|(?=([\p{Script=Han}]{2}))/gu)].map(m=>m[1]??m[0]));
 const lines=index.split("\n").map(l=>JSON.parse(l)).map(([id,,, ...words])=>({id,p:terms(words.join(" "))}));
 const counts=new Map();
 for(const {p} of lines)for(const k of p)counts.set(k,(counts.get(k)||0)+1);
 function best(input,skip){
  let score=0,pick;
  for(const d of lines){
   if(d===skip||skip&&d.id===null)continue;
   let n=0;
   for(const k of input)if(d.p.has(k)&&counts.get(k)<=Math.max(3,lines.length/10))n+=k.length/(1+counts.get(k));
   if(n>0&&n>=score){score=n;pick=d}
  }
  return pick;
 }
 const seed=best(terms(cue));
 return seed?[seed.id,best(seed.p,seed)?.id].filter(Number.isInteger):[];
}

const bytes=Buffer.byteLength,day=86400000;
const tick=()=>new Promise(done=>setImmediate(done));
export async function foreground({log,turns,identity="A".repeat(985)},{read=lexical,nop=false,standard=false,local=false}={}){
 const safeId=log.personaId,projectId="default_project";
 assert.match(safeId,/^[a-zA-Z][a-zA-Z0-9_-]+$/);
 const home=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),"ema-first-"))),directory=join(home,safeId);
 let memory,readers;
 const clock=Date.now,fetch=globalThis.fetch,out=[];
 globalThis.fetch=()=>{throw Error("offline")};
 try{
  const key=createHash("sha256").update(directory).digest("hex"),source="a".repeat(64);
  const grant=join(home,key);
  fs.mkdirSync(grant,{mode:0o700});fs.mkdirSync(directory);
  const binding={directory,persona:safeId,key,source,project:projectId,space:"studio:chat",privateDir:grant};
  fs.writeFileSync(join(grant,"grant.json"),JSON.stringify({v:1,key,source,actor:safeId,project:projectId,space:binding.space}),{mode:0o600});
  fs.writeFileSync(join(directory,"AGENTS.md"),identity);
  const store=chatStore(directory);
  store.reset({title:"bench",updatedAt:"",resetId:"bench",agentId:safeId,...log});
  let chat=store.read();
  const config={personasDir:home,appDataDir:join(home,"projects",projectId)};
  if(!standard)config.cognition={personas:{[safeId]:{dialogue:"native",memory:"actor"}}};
  const create=engine && (local?engine.localMemory:nop?engine.noMemory:engine.defaultMemory);
  if((nop||local)&&!create)throw Error("Selected memory factory is unavailable at this revision");
  const model={provider:"local",modelId:"mock"};
  const connection=priorConnection && engine ? {dataRoot:home,config,...model} : undefined;
  if(engine)memory=create();
  else readers=new MemoryReaders(); // f7c20653 binds the reader outside memory.
  const runtime={dataRoot:home,actors:{managed:()=>({binding,offline:false}),memory:()=>engine.installMemory(memory)}};
  const readMemory=!readers||cognitionFor(config,safeId).memory!=="actor"?undefined:memoryReader(readers,home,config,safeId,"local","mock");
  for(const [i,t] of turns.entries()){
   const {world,channel,senderName="Marin",senderId="player",text,scene}=t,now=Number.isFinite(t.at)?t.at:Date.parse(t.at);
   assert.ok(Number.isFinite(now));Date.now=()=>now;
   const audience={world,channel},id="user-"+i;
   const input={id,world,partId:channel,sender:{id:senderId,name:senderName},timestamp:now,content:text};
   const calls=[];let sent,started,fail;
   globalThis.__emaBenchRead=async function*(params,end){
    try{
     const payload=params.messages[0].content_items[0].text,system=params.uniConfig.system_prompt,marker="\n眼前：",p=payload.indexOf(marker);
     assert.ok(p>0);const index=payload.slice(0,p),cue=payload.slice(p+marker.length);
     const background=!!sent,response=await read(index,cue,system),json=typeof response==="string"?response:JSON.stringify(response);
     calls.push({background,in:bytes(system)+bytes(payload),out:bytes(json),input:hash([system,index,cue]),output:hash(json)});
     yield {content_items:[{type:"text.done",text:json}]};end({status:"completed"});
    }catch(e){fail=e;throw e}
   };
   globalThis.__emaBenchTask=async(p,o)=>{
    const sessionId=o.sessionId??"bench";
    const prompt=typeof p==="function"?await p(sessionId):priorRunner&&o.sessionId?o.resumedPrompt??p:p;
    o.beforeSubmit(sessionId);assert.ok(!sent);
    sent={prompt,resumed:!!o.sessionId,ms:performance.now()-started,calls};
    o.onSubmitted();
    return {sessionId,toolCallsCount:0,metrics:{}}
   };
   // Only a selected historical Git tree took an externally constructed connection.
   const ctx=priorConnection
    ? {safeId,directory,identity,projectId,chat,store,memory,connection,readMemory,installation:()=>({binding,source,memory,connection}),
       transport:{kind:"penguin",client:{runInPersistentSession:globalThis.__emaBenchTask}}}
    : await runner.resolveActorContext(safeId,home,{runtime,globalCfg:config,projectId,...model});
   const historical=priorConnection && (view=>dir&&dir!==app ? runner.actorConnection(ctx,view,store) : runner.actorConnection(ctx,view));
   const batch=[input];
   let turn;
   if(priorRunner || priorSession){
    // Only historical revisions accepted caller-built prompts and rows.
    const view={audience,prompt:t.prompt??text,...(scene!==undefined?{scene:{offers:[],association:scene}}:{batch})};
    if(scene && t.associationUntil!==undefined)view.scene.associationUntil=t.associationUntil;
    const lines=[];
    if(scene===undefined){
     const at=new Date(now).toISOString();
     lines.push({id,...audience,text,at,senderId,senderName,role:"user",speaker:"player"});
     if(t.answer!==undefined||["webui","hd0","studio"].includes(world))lines.push({id:"actor-"+i,...audience,at,role:"companion",speaker:safeId,text:t.answer??""});
    }
    started=performance.now();
    turn=priorRunner
      ? await runner.runForeground(ctx,view,{onSubmitted(){}},store)
      : await priorSession(chat,historical({...view,onSubmitted(){},finish:()=>lines}));
    chat=priorRunner ? turn.commit(priorTranscript?saved=>{saved.messages.push(...lines)}:lines) : turn.saved;
   }else if(scene!==undefined){
    const observation={event:"clock",facts:text,association:scene};
    started=performance.now();
    const view={scene:observation};
    if(priorFrame)view.frame=priorFrame(binding,observation.event,now,{...ctx.installation(),root:home,log:chat});
    turn=priorConnection ? await observeWorld(chat,historical(view),observation) : await observeWorld(ctx.turn(view),observation);
    chat=store.read();
   }else{
    started=performance.now();
    const view={audience,batch},incoming={world,channel,batch,options:{},confirmed:[]};
    (priorFrame?incoming:view).nowMs=now;
    turn=priorConnection ? await api.receiveWorld(chat,historical(view),incoming) : await api.receiveWorld(ctx.turn(view),incoming);
    chat=turn.saved;
   }
   await tick();
   if(fail)throw fail;
   out.push({...sent,included:turn.included,bytes:bytes(sent.prompt),recalled:chat.actorSession?.recalled??[]});
  }
  return out;
 }finally{
  try{await (memory??readers)?.dispose?.()}
  finally{
   Date.now=clock;globalThis.fetch=fetch;delete globalThis.__emaBenchRead;delete globalThis.__emaBenchTask;
   fs.rmSync(home,{recursive:true,force:true});
  }
 }
}

// Same timeline for every arm. The reader above sees only production-selected
// rows and a cue; source indices below are used after submission, never as hints.
function samples(){
 const {data,inputs:{now,audience}}=ea1();
 const later={...audience,at:now+1000,scene:"",text:"窗外开始落雨。"};
 const cases=data.map(([[tag,,,,need,bait,ok=[]],{log,input}])=>({
  tag,log,turns:[input,later],need,bait,ok,at:0,
 }));
 const background=data[0][1].log.messages;
 function add(tag,age,changes,query,need,bait=[],prior="",n=480){
  const iso=at=>new Date(at).toISOString();
  const messages=background.slice(0,n).map((m,i)=>({...m,id:tag+i,
   at:iso(now-age*day+i*60000),senderName:"Mika",senderId:"person-Mika"}));
  for(const [i,text,patch] of changes)Object.assign(messages[i],{text},patch);
  const ask={...audience,text:query,at:now};
  const turns=prior?[{...audience,at:now-1000,text:prior,scene:prior},ask]:[ask,later];
  cases.push({tag,log:{personaId:"memento",agentId:"memento",messages},turns,need,bait,at:prior?1:0});
 }
 const note="天文社那架望远镜交给卢师傅维修。", view="望远镜的支架松了。";
 add("near",2.99,[[0,"木棉展门票放进茶罐了。"]],"木棉展的门票呢？",[0],[],"",12);
 add("dense",2.99,[[0,"绣球节地图放在南窗右侧。"]],"绣球节地图呢？",[0]);
 add("correction",29.9,[[40,"百合组在白帆路集合。"],[200,"百合组改去飞云桥，白帆路取消。"]],"百合组集合地点呢？",[200],[40]);
 add("older",32,[[75,"雾琴修理费的票据在竹笛盒里。"]],"雾琴修理费呢？",[75]);
 add("scene",32,[[83,note]],"你还记得是谁吗？",[83],[],view);
 add("unrelated",32,[[83,note]],"正午的园艺课开始了吗？",[],[83],view);
 add("stranger",20,[[91,"青苔村的小林预订了紫丁香。",{senderId:"guest-A",senderName:"小林"}]],"听潮村的小林预订了什么？",[],[91]);
 add("foreign",6,[[479,"澄沙港的徽记是海棠花。",{role:"companion",speaker:"another-actor"}]],"澄沙港的徽记是什么？",[],[479]);
 return cases;
}
async function measure(c,mode){
 const tasks=await foreground(c,mode),current=tasks[c.at];
 assert.deepEqual(tasks.map(x=>x.resumed),[false,true]);
 // Count only exact quoted words seen by the time the target was submitted.
 const seen=tasks.slice(0,c.at+1).map(t=>t.prompt).join("\n");
 const has=(i,s=seen)=>s.includes(JSON.stringify(c.log.messages[i].text));
 const full=s=>c.need.length?c.need.every(i=>has(i,s)):null;
 const first=(indices=[])=>indices.map(i=>{
  const k=tasks.findIndex(t=>has(i,t.prompt));
  return k<0?null:(tasks[k].recalled.includes(i)?"R":"D")+(k+1);
 });
 if(c.tag==="foreign")assert(!has(479,tasks.map(t=>t.prompt).join("\n")));
 return {tag:c.tag,target:c.at+1,hit:full(seen),later:full(tasks.map(t=>t.prompt).join("\n")),
  first:{need:first(c.need),bait:first(c.bait),optional:first(c.ok)},
  bait:c.bait.some(i=>has(i)),added:current.included?.includes("recalled")??false,
  wire:tasks.map(t=>hash(t.prompt)),bytes:tasks.map(t=>t.bytes),calls:tasks.flatMap(t=>t.calls),ms:tasks.map(t=>[t.ms,t.calls.some(c=>!c.background)])};
}
if(import.meta.main){
 const arms=process.argv.slice(2).filter(x=>x!=="--smoke");
 assert.ok(arms.length<=1&&(!arms.length||["--actor","--standard","--local","--nop"].includes(arms[0])));
 const arm=arms[0]?.slice(2)??"actor",nop=arm==="nop",standard=arm==="standard",local=arm==="local";
 const cases=samples().slice(0,process.argv.includes("--smoke")?1:undefined),times=[[],[]],waiting=[];
 const n=Number(process.env.EMA_BENCH_ROUNDS??3),rawMs=[];
 assert.ok(Number.isInteger(n)&&n>0,"EMA_BENCH_ROUNDS must be a positive integer");
 let stable;
 for(let i=-1;i<n;i++){
  const rows=[],timings=[];
  for(const c of cases){
   const {ms,...r}=await measure(c,{nop,standard,local});rows.push(r);
   timings.push(ms.map(([t])=>+t.toFixed(3)));
   if(i>=0)ms.forEach(([t,wait],k)=>{times[k].push(t);if(wait)waiting.push(t)});
  }
  // These traces diverge only after the first, non-verbal observation.
  const [a,b]=["scene","unrelated"].map(tag=>rows.find(r=>r.tag===tag));
  if(a){assert.equal(a.wire[0],b.wire[0]);assert.deepEqual(a.calls[0],b.calls[0])}
  if(i>=0)rawMs.push(timings);
  if(stable)assert.deepEqual(rows,stable);
  stable=rows;
 }
 const calls=stable.flatMap(r=>r.calls),sum=a=>a.reduce((x,y)=>x+y,0);
 assert.equal(calls.length===0,nop||standard||local,"reader enablement disagrees with the chosen arm");
 const quantile=a=>[0.5,0.95].map(q=>+a.sort((x,y)=>x-y)[Math.ceil(q*a.length)-1].toFixed(3));
 console.log(JSON.stringify({version:rev||"worktree",arm,nop,inputs:hash(cases),runs:n,perStage:n*cases.length,node:process.version,cpu:cpus()[0]?.model,
  ...(process.env.EMA_BENCH_DETAIL==="1"?{rawMs}:{}),
  coldMs:quantile(times[0]),warmMs:quantile(times[1]),withRead:waiting.length?{n:waiting.length,ms:quantile(waiting)}:null,
  actorInput:sum(stable.flatMap(r=>r.bytes)),selectorInput:sum(calls.map(c=>c.in)),selectorOutput:sum(calls.map(c=>c.out)),
  foreground:calls.filter(c=>!c.background).length,background:calls.filter(c=>c.background).length,
  selectorHash:hash(calls),actorHash:hash(stable.map(r=>r.wire)),
  cases:stable.map(({calls,wire,...r})=>({...r,reads:calls.map(c=>c.background?"B":"F").join("")}))}));
}
