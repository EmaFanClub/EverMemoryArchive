import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  actorEvidence, localRecollection, memoryCue, prepareMicroDream, recollect, worldSpeaker,
  type ActorEvidence, type ActorSession, type EmaGlobalConfig, type EmaInput, type MemoryReader,
} from "@prism-shadow/EverMemoryArchive";
import { pricedModel, recordSessionBudgetSpend } from "./budget-ledger.js";
import { chatStore, whenCompanionIdle, type PersonaChatSession } from "./chat-session.js";
import { publishedInstance } from "./persona-store.js";

type Plan = NonNullable<ReturnType<typeof prepareMicroDream>>;
type Selection = {input:string; positions:number[]};
type Direct = (bytes:number)=>boolean;
type Trigger = "user_request" | "background_dream";
type Job = {
  id:string; directory:string; agentId:string; resetId?:string; session?:string; signal?:AbortSignal;
  plan:Plan; request:(limit:AbortSignal, grant:()=>void, trigger:Trigger)=>MemoryReader; grant:()=>void;
  trigger:Trigger; state:"submitted"|"committed"|"failed"; selection?:Selection;
};
const owner = (session?:ActorSession) => session && session.id+":"+session.binding;
const limit = (life:AbortSignal, signal?:AbortSignal, clock=AbortSignal.timeout(8000)) =>
  AbortSignal.any(signal ? [life,signal,clock] : [life,clock]);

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

// One pending plan, never the log. A submitted observation can pass a letter waiting for idle.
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
      this.waiting??=whenCompanionIdle(job.id).then(()=>{
        if (life.aborted) return;
        this.waiting=undefined;
        this.drain(true);
      });
      return;
    }
    this.next=undefined;
    const signal=limit(this.cancel.signal,job.signal);
    const validate=()=>{
      signal.throwIfAborted();
      if (job.state==="failed") throw Error("failed");
      try {
        job.grant();
        const head=chatStore(job.directory).head();
        if (!head || head.agentId!==job.agentId || head.resetId!==job.resetId ||
            owner(head.actorSession)!==job.session) throw Error("changed");
      } catch (error) {
        this.ready=undefined;
        throw error;
      }
    };
    const done=job.plan(job.request(signal,validate,job.trigger)).then(positions=>{
      if (!positions.length || signal.aborted || job.state==="failed") return;
      validate();
      const selection={input:job.plan.input,positions};
      if (job.state==="committed") this.ready=selection;
      else job.selection=selection;
    }).catch(()=>{}).finally(()=>{ this.flight=undefined; this.drain(); });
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

function* conversation(batch:readonly EmaInput[], saved?:PersonaChatSession, start=0) {
  let received=false;
  for (const [i,m] of batch.entries()) {
    if (!m.content.trim() || m.metadata?.lateMediaEnrichFor) continue;
    const row=saved?.messages[start+i];
    if (saved && (row?.role!=="user" || row.id!==m.id || row.world!==m.world || row.channel!==m.partId)) continue;
    received=true;
    yield {index:start+i,speaker:worldSpeaker(m.world,m.partId,m.sender.id,m.sender.name),
      text:row?.text ?? m.content,body:m.content};
  }
  if (received && saved) for (let index=start+batch.length;index<saved.messages.length;index++) {
    const row=saved.messages[index];
    if (row.role==="companion" && row.speaker===saved.personaId && row.text.trim()) yield {index,text:"我："+row.text};
  }
}

// Before commit no incoming line occupies a position in the saved log.
const incoming=(batch:readonly EmaInput[])=>({...memoryCue(conversation(batch)),positions:new Set<number>()});

export async function localReader(source:ActorEvidence<PersonaChatSession>, batch:readonly EmaInput[], visible:number) {
  return {dream:localRecollection(source,incoming(batch),visible)};
}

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

  return async (source:ActorEvidence<PersonaChatSession>, batch:readonly EmaInput[], visible:number,
    bound:ActorSession|undefined, validate:()=>void, signal?:AbortSignal, direct?:Direct) => {
    const slot=readers.slot(directory,bound);
    if (!slot) return;
    const {now,audience}=source, life=slot.cancel.signal, ready=slot.ready;
    const letter=incoming(batch);
    const plan=letter.text && prepareMicroDream(source,id,now,audience,letter,visible,"month");
    let complete=false, observation:Job|undefined;
    const ask=async (question:Plan)=>{
      slot.next=undefined;
      if (ready?.input===question.input) return ready.positions;
      const clock=AbortSignal.timeout(8000), current=limit(life,signal,clock), flight=slot.flight;
      // A discarded prediction still owns its usage, but cannot hold up this question.
      const join=flight && flight.job.state!=="failed" && until(flight.done,AbortSignal.any([current,flight.signal]));
      if (join && flight.job.plan.input===question.input) {
        await join;
        if (!current.aborted && slot.ready?.input===question.input) return slot.ready.positions;
        if (slot.flight===flight) return;
      }
      if (current.aborted || slot.question) return;
      const cover=direct && ((bytes:number)=>complete=direct(bytes));
      const answer=slot.question=question(request(current,validate,"user_request",cover))
        .finally(()=>{ slot.question=undefined; slot.drain(); });
      const positions=await until(answer,clock);
      if (!complete) await join;
      return positions;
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

    const queue=(log:ActorEvidence<PersonaChatSession>, count:number, cue:string|ReturnType<typeof memoryCue>, grant:()=>void)=>{
      const letter=typeof cue!=="string";
      const plan=prepareMicroDream(log,id,log.now,audience,cue,count,letter?"older":undefined);
      if (!plan) return;
      const {agentId,resetId,actorSession}=log.chat;
      const job:Job={id,directory,agentId,resetId,session:owner(actorSession),plan,grant,signal,request,
        trigger:letter?"user_request":"background_dream",state:letter?"committed":"submitted"};
      slot.next=job;
      slot.drain();
      return job;
    };
    return {dream,
      submitted(cue:string|undefined,grant:()=>void) {
        if (!cue?.trim() || cue.length>1024 || batch.length || observation || life.aborted) return;
        try {
          validate();
          observation=queue(source,visible,cue,grant);
        } catch { /* No prediction. */ }
      },
      failed() {
        if (observation) observation.state="failed";
        if (slot.next===observation) slot.next=undefined;
      },
      commit(saved:PersonaChatSession,start:number,visibleAfter:(log:ActorEvidence<PersonaChatSession>)=>number,grant:()=>void) {
        if (!saved.actorSession || life.aborted) return;
        slot.session=owner(saved.actorSession);
        if (slot.ready===latest) slot.ready=undefined;
        if (observation) {
          observation.session=slot.session;
          observation.state="committed";
          if (observation.selection) slot.ready=observation.selection;
        } else if (letter.text && !plan) {
          try {
            const cue=memoryCue(conversation(batch,saved,start),start+batch.length);
            const log=actorEvidence(saved,id,Date.now(),audience);
            if (cue.text) queue(log,visibleAfter(log),cue,grant);
          } catch { /* The conversation is already committed. */ }
        }
      },
    };
  };
}
