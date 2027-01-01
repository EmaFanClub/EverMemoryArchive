import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import type { ActorSession } from "@prism-shadow/ema-actor";
import { actorEvidence, type ActorEvidence, type ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { ActorReader } from "@prism-shadow/ema-transcript/reader.js";
import {
  localRecollection, memoryCue, prepareMicroDream, recollect, type MemoryReader,
} from "@prism-shadow/ema-memory";
import { worldSpeaker } from "@prism-shadow/ema-cognition/speaker.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { pricedModel, recordSessionBudgetSpend } from "./budget-ledger.js";
import { whenCompanionIdle, type PersonaChatSession } from "./chat-session.js";
import { publishedInstance } from "./persona-store.js";

type Plan = NonNullable<ReturnType<typeof prepareMicroDream>>;
type Request = (limit:AbortSignal, validate:()=>void, trigger:Trigger, direct?:Direct)=>MemoryReader;
type Forecast = {handle?:string; audience?:ActorAudience; peer?:string};
type Selection = {input?:string; positions:number[]; local?:Forecast};
type Picks = ReturnType<typeof localRecollection>;
type Lookup = {dream:Picks; warm?:Picks; consumed?:Selection; older?:boolean};
type Direct = (bytes:number)=>boolean;
type Trigger = "user_request" | "background_dream";
type Evidence = ActorEvidence<PersonaChatSession>;
type Job = {
  directory:string; agentId:string; resetId?:string; session?:string; signal?:AbortSignal;
  grant:()=>void; trigger:Trigger; state:"submitted"|"committed"|"failed"; selection?:Selection;
} & (
  | {local:Forecast; positions:()=>number[]; plan?:never}
  | {local?:never; plan:Plan; request:Request}
);
const owner = (session?:ActorSession) => session && session.id+":"+session.binding;
const limit = (life:AbortSignal, signal?:AbortSignal, clock?:AbortSignal) =>
  AbortSignal.any([life,...(signal?[signal]:[]),...(clock?[clock]:[])]);

// The wait owns its signal until one side wins. A weak abort listener alone
// can lose the composite deadline to GC while a late usage report is pending.
async function until<T>(work:Promise<T>, signal:AbortSignal) {
  if (signal.aborted) return;
  let stop!:()=>void;
  const expired=new Promise<undefined>(resolve=>{ stop=()=>resolve(undefined); });
  signal.addEventListener("abort",stop);
  try { return await Promise.race([work,expired]); }
  finally { signal.removeEventListener("abort",stop); }
}

// One slot per installation. A selected observation can pass a letter waiting for idle.
export class MemoryReaders {
  private directory?:string;
  cancel=new AbortController();
  session?:string;
  ready?:Selection;
  next?:Job;
  private waiting?:Promise<void>;
  flight?:{job:Job; signal:AbortSignal; done:Promise<void>};
  question?:Promise<number[]>;

  drain(idle=false) {
    const job=this.next;
    if (!job || this.flight || this.question) return;
    if (!idle && job.trigger==="user_request") {
      const life=this.cancel.signal;
      this.waiting??=whenCompanionIdle(job.directory).then(()=>{
        if (life.aborted) return;
        this.waiting=undefined;
        this.drain(true);
      });
      return;
    }
    this.next=undefined;
    const signal=limit(this.cancel.signal,job.signal,job.local ? undefined : AbortSignal.timeout(8000));
    const validate=()=>{
      signal.throwIfAborted();
      if (job.state==="failed") throw Error("failed");
      try {
        job.grant();
        const head=new ActorReader(job.directory).head();
        if (!head || head.agentId!==job.agentId || head.resetId!==job.resetId ||
            owner(head.actorSession)!==job.session) throw Error("changed");
      } catch (error) {
        this.ready=undefined;
        throw error;
      }
    };
    const select=async()=>{
      let positions:number[];
      if (job.local) {
        await setImmediate(undefined,{signal});
        validate();
        positions=job.positions();
      } else {
        positions=await job.plan(job.request(signal,validate,job.trigger));
        if (!positions.length || signal.aborted || job.state==="failed") return;
        validate();
      }
      if (!positions.length) return;
      const selection={input:job.plan?.input,positions,local:job.local};
      if (job.state==="committed") this.ready=selection;
      else job.selection=selection;
    };
    const done=select().catch(()=>{}).finally(()=>{ this.flight=undefined; this.drain(); });
    this.flight={job,signal,done};
  }

  // Installed once per actor. Retire old inputs, not their outstanding usage reports.
  slot(directory:string, bound?:ActorSession) {
    if (this.cancel.signal.aborted) return;
    if (this.directory && (this.directory!==directory || !bound || this.session!==owner(bound))) {
      this.cancel.abort();
      if (this.flight) this.flight.job.state="failed";
      this.cancel=new AbortController();
      this.waiting=this.next=this.ready=undefined;
    }
    this.directory=directory;
    this.session=owner(bound);
    return this;
  }
  async dispose() {
    this.next=this.ready=undefined;
    this.cancel.abort();
    await Promise.all([this.flight?.done,this.question]);
  }
}

function* conversation(batch:readonly EmaInput[], saved?:PersonaChatSession, positions:readonly number[]=[], repliesOnly=false) {
  let received=false;
  for (const [i,m] of batch.entries()) {
    if (!m.content.trim() || m.metadata?.lateMediaEnrichFor) continue;
    const index=saved ? positions[i] : i;
    const row=saved?.messages[index];
    if (saved && (row?.role!=="user" || row.id!==m.id || row.world!==m.world || row.channel!==m.partId)) continue;
    received=true;
    if (!repliesOnly) yield {index,speaker:worldSpeaker(m.world,m.partId,m.sender.id,m.sender.name),
      text:row?.text ?? m.content,body:m.content};
  }
  if (received && saved) for (let i=batch.length;i<positions.length;i++) {
    const index=positions[i], row=saved.messages[index];
    if (row.role!=="companion" || row.speaker!==saved.personaId || !row.text.trim()) continue;
    if (repliesOnly && (row.world!==batch[0].world || row.channel!==batch[0].partId ||
        batch.some(m=>m.content.trim()===row.text.trim()))) continue;
    yield {index,text:repliesOnly ? row.text : "我："+row.text};
  }
}

// Only a single correspondent can continue a past exchange by reference.
function correspondent(batch:readonly EmaInput[]) {
  const first=batch[0];
  if (first?.sender.id && batch.every(m=>m.world===first.world && m.partId===first.partId && m.sender.id===first.sender.id))
    return JSON.stringify([first.world,first.partId,first.sender.id]);
  return undefined;
}

// Before commit no incoming line occupies a position in the saved log.
const incoming=(batch:readonly EmaInput[])=>({...memoryCue(conversation(batch)),positions:new Set<number>()});

export function memoryReader(readers:MemoryReaders, dataRoot:string, cfg:EmaGlobalConfig, id:string,
  provider:string, modelId:string, instance?:string) {
  const directory=join(cfg.personasDir,id);
  function request(limit:AbortSignal, validate:()=>void, trigger:Trigger, direct?:Direct):MemoryReader {
    return async (system,index,cue)=>{
      const core = await import("@prismshadow/penguin-core");
      const {config,model,price} = await pricedModel(dataRoot,cfg,id);
      if (model.provider!==provider || model.model_id!==modelId) return "";
      limit.throwIfAborted();
      validate();
      const text=index+"\n眼前："+cue;
      if (direct?.(Buffer.byteLength(system)+Buffer.byteLength(text))) return "[]";
      let done="", delta="", completed=false;
      const stream=core.streamProjectModel({
        config, model, sessionId:"ema-memory-"+randomUUID(), signal:limit,
        messages:[{role:"user",content_items:[{type:"text.done",text}]}],
        uniConfig:{system_prompt:system,tools:[],thinking_level:core.mapThinkingLevel("low"),thinking_summary:false,max_tokens:384},
      },end=>{
        completed=end.status==="completed";
        if (!end.usage || publishedInstance(cfg.personasDir,id)!==instance) return;
        const {cache_read,cache_write,output}=core.usageToTokenCounts(end.usage);
        recordSessionBudgetSpend({personaId:id,personasDir:cfg.personasDir,provider,model:modelId,
          track:"essential",category:"memory_recall",trigger,summary:"微做梦 · 关联经历",
          metrics:{promptTokens:cache_read+cache_write,responseTokens:output,
            costUsd:(cache_read*price.cache_read+cache_write*price.cache_write+output*price.output)/1e6}});
      });
      for await (const event of stream) for (const item of event.content_items ?? []) {
        if (item.type==="text.done") done+=item.text;
        if (item.type==="text.delta") delta+=item.text;
      }
      return completed && !limit.aborted ? done || delta : "";
    };
  }
  return reader(readers,directory,request,id);
}

export function localReader(readers:MemoryReaders,directory:string) {
  return reader(readers,directory);
}

async function guided(slot:MemoryReaders, request:Request, source:Evidence, visible:number,
  letter:ReturnType<typeof incoming>, validate:()=>void, signal?:AbortSignal, direct?:Direct) {
  const {actor:id,now,audience}=source, life=slot.cancel.signal, ready=slot.ready;
  const plan=letter.text && prepareMicroDream(source,id,now,audience,letter,visible,"month");
  let complete=false;
  const ask=async (question:Plan)=>{
    slot.next=undefined;
    if (ready?.input===question.input) return ready.positions;
    const clock=AbortSignal.timeout(8000), current=limit(life,signal,clock), flight=slot.flight;
    // Only identical work can answer this question. Other jobs settle independently.
    if (flight?.job.plan?.input===question.input && flight.job.state!=="failed") {
      await until(flight.done,AbortSignal.any([current,flight.signal]));
      if (!current.aborted && slot.ready?.input===question.input) return slot.ready.positions;
      if (slot.flight===flight) return;
    }
    if (current.aborted || slot.question) return;
    const cover=direct && ((bytes:number)=>complete=direct(bytes));
    const answer=slot.question=question(request(current,validate,"user_request",cover))
      .finally(()=>{ slot.question=undefined; slot.drain(); });
    return until(answer,clock);
  };
  const answer=plan ? await ask(plan) : undefined;
  life.throwIfAborted();
  const latest=slot.ready, prior=[latest,ready].flatMap(s=>s && (!plan || s.input!==plan.input) ? s.positions : []);
  const dream=complete ? undefined : recollect(source,id,now,audience,[...answer||[],...prior],visible);
  if (dream && (answer?.length || latest!==ready)) {
    const primary=new Set(answer?.length ? answer : latest?.positions);
    dream.supplement=dream.picks.filter(p=>!primary.has(p.index));
    dream.picks=dream.picks.filter(p=>primary.has(p.index));
  }
  return {dream,consumed:latest,older:!!letter.text && !plan};
}

// Only a live handle can use the immediately preceding attention result.
// Look up its positions under the new audience. The current letter always wins.
function local(slot:MemoryReaders, source:Evidence, visible:number, letter:ReturnType<typeof incoming>,
  bound?:ActorSession, cue?:string, peer?:string) {
  if (slot.flight) slot.flight.job.state="failed";
  const ready=slot.ready, previous=ready?.local;
  slot.next=slot.ready=undefined;
  const dream=letter.text ? localRecollection(source,letter,visible) : undefined;
  const focus=letter.text ? letter : cue;
  if (!focus || !ready || !previous || !bound?.handle || previous.handle!==bound.handle) return {dream};
  const route=previous.audience, now=source.audience;
  if (previous.peer && previous.peer!==peer) return {dream};
  if (route && (route.world!==now?.world || route.channel!==now.channel || route.scope!==now.scope)) return {dream};
  // The cold fallback still needs every pick. A live handle only pays for new evidence.
  const fresh=(i:number)=>!bound.recalled?.includes(i);
  const picks=dream?.picks.filter(p=>fresh(p.index))??[];
  const room=5-picks.length;
  const missing=ready.positions.filter(i=>fresh(i) && !picks.some(p=>p.index===i));
  if (!room || !missing.length) return {dream};
  const prior=localRecollection(source,focus,visible,missing);
  return {dream,warm:prior && picks.length ? {...prior,picks,supplement:prior.picks.slice(0,room)} : prior};
}

function reader(readers:MemoryReaders, directory:string, request?:Request, actor?:string) {
  return async (source:Evidence, batch:readonly EmaInput[], visible:number, bound:ActorSession|undefined,
    validate:()=>void, signal?:AbortSignal, direct?:Direct, cue?:string) => {
    if (actor && source.actor!==actor) return;
    const slot=readers.slot(directory,bound);
    if (!slot) return;
    const {actor:id,audience}=source, life=slot.cancel.signal, letter=incoming(batch);
    const peer=request ? undefined : correspondent(batch);
    const result:Lookup=request ? await guided(slot,request,source,visible,letter,validate,signal,direct)
      : local(slot,source,visible,letter,bound,cue,peer);
    let observation:Job|undefined;
    const queue=(log:Evidence, hint:string|ReturnType<typeof memoryCue>, grant:()=>void, count=()=>visible)=>{
      const letter=typeof hint!=="string";
      const {agentId,resetId,actorSession}=log.chat;
      const key={directory,agentId,resetId,session:owner(actorSession),grant,signal,
        state:letter ? "committed" as const : "submitted" as const};
      let job:Job;
      if (request) {
        const plan=prepareMicroDream(log,id,log.now,audience,hint,count(),letter?"older":undefined);
        if (!plan) return;
        job={...key,plan,request,trigger:letter?"user_request":"background_dream"};
      } else {
        const local={audience,peer,handle:actorSession?.handle};
        job={...key,local,trigger:"background_dream",
          positions:()=>localRecollection(log,hint,count())?.picks.map(p=>p.index)??[]};
      }
      slot.next=job;
      slot.drain();
      return job;
    };
    return {dream:result.dream,warm:result.warm,
      submitted(grant:()=>void) {
        if (!cue?.trim() || cue.length>1024 || batch.length || observation || life.aborted) return;
        try {
          validate();
          observation=queue(source,cue,grant);
        } catch { /* No prediction. */ }
      },
      failed() {
        if (observation) observation.state="failed";
        if (slot.next===observation) slot.next=undefined;
      },
      commit(saved:PersonaChatSession,positions:readonly number[],visibleAfter:(log:Evidence)=>number,grant:()=>void) {
        if (!saved.actorSession || life.aborted) return;
        slot.session=owner(saved.actorSession);
        if (slot.ready===result.consumed) slot.ready=undefined;
        if (observation) {
          observation.session=slot.session;
          if (observation.local) observation.local.handle=saved.actorSession.handle;
          observation.state="committed";
          if (observation.selection) slot.ready=observation.selection;
        } else if (result.older || peer && saved.actorSession.handle && positions.length>batch.length) {
          try {
            // Local search has already used the letter. Only a confirmed new reply can add a cue.
            const cue=memoryCue(conversation(batch,saved,positions,!request),request ? positions[batch.length] : undefined);
            if (!cue.text) return;
            const log=actorEvidence(saved,id,Date.now(),audience);
            queue(log,cue,grant,()=>visibleAfter(log));
          } catch { /* The conversation is already committed. */ }
        }
      },
    };
  };
}
