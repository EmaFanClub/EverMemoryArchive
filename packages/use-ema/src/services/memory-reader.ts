import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { aborted } from "node:util";
import {
  memoryCue, microDream, prepareMicroDream, recollect, worldSpeaker,
  type ActorAudience, type ActorSession, type EmaGlobalConfig, type EmaInput, type MemoryReader,
} from "@prism-shadow/EverMemoryArchive";
import { pricedModel, recordSessionBudgetSpend } from "./budget-ledger.js";
import { chatStore, whenCompanionIdle, type PersonaChatSession } from "./chat-session.js";
import { publishedInstance } from "./persona-store.js";

// A plan holds just the bounded directory, cue and eligible positions.
type Trigger = "user_request" | "background_dream";
type Direct = (readerBytes:number)=>boolean;
type Selection = { input:string; positions:number[] };
// Scoped to the existing session slot. Neither the cue nor the directory
// survives the read, and an equal cue alone cannot stand in for an equal menu.
const signature=(args:Parameters<MemoryReader>)=>createHash("sha256").update(JSON.stringify(args)).digest("hex");
type Association = {
  id:string; directory:string; agentId:string; resetId?:string; session?:string;
  plan:NonNullable<ReturnType<typeof prepareMicroDream>>;
  grant:()=>void; signal?:AbortSignal;
  request:(limit:AbortSignal, validate:()=>void, trigger:Trigger, ...args:Parameters<MemoryReader>)=>Promise<string>;
  trigger:Trigger; state:"submitted"|"committed"|"failed"; selection?:Selection;
};

type Forecast = {
  session?: string;
  selection?: Selection;
  next?: Association;
  draining?: Promise<void>;
  flight?: Promise<void>;
  reading?: { input:string; limit:AbortSignal; job:Association };
  question?: Promise<string>;
  cancel: AbortController;
};
const owner = (session?:ActorSession) => session && session.id+":"+session.binding;
function deadline(slot:Forecast, signal?:AbortSignal) {
  const clock=AbortSignal.timeout(8000);
  return {clock,limit:AbortSignal.any([slot.cancel.signal,clock,...(signal ? [signal] : [])])};
}

async function associate(slot:Forecast, job:Association) {
  const store=chatStore(job.directory), life=slot.cancel.signal;
  const validate=()=>{
    life.throwIfAborted();
    job.signal?.throwIfAborted();
    if (job.state==="failed") throw Error("failed");
    try {
      job.grant();
      const head=store.head();
      if (!head || head.agentId!==job.agentId || head.resetId!==job.resetId ||
          owner(head.actorSession)!==job.session) throw Error("changed");
    } catch (error) {
      slot.selection=undefined;
      throw error;
    }
  };
  const positions=await job.plan((...args)=>{
    slot.reading={input:signature(args),limit:deadline(slot,job.signal).limit,job};
    return job.request(slot.reading.limit,validate,job.trigger,...args);
  });
  if (!positions.length || !slot.reading || slot.reading.limit.aborted) return;
  validate();
  const selection={input:slot.reading.input,positions};
  if (job.state==="committed") slot.selection=selection;
  else job.selection=selection;
}

function drain(slot:Forecast, idle=false) {
  if (slot.flight || slot.question || !slot.next) return;
  if (!idle && slot.next.trigger==="user_request") {
    slot.draining ??= whenCompanionIdle(slot.next.id).then(()=>{
      slot.draining=undefined;
      drain(slot,true);
    });
    return;
  }
  const job=slot.next;
  slot.next=undefined;
  slot.flight=associate(slot,job).catch(()=>{}).finally(()=>{
    slot.flight=undefined;
    slot.reading=undefined;
    drain(slot);
  });
}

export class MemoryReaders {
  private slots: Map<string, Forecast> | undefined = new Map();

  slot(directory:string, bound?:ActorSession) {
    if (!this.slots) return;
    const session=owner(bound);
    let slot=this.slots.get(directory);
    if (!slot) this.slots.set(directory, slot={session,cancel:new AbortController()});
    else if (!bound || slot.session!==session) {
      slot.cancel.abort();
      slot.cancel=new AbortController();
      slot.session=session;
      slot.next=undefined;
      slot.selection=undefined;
      slot.reading=undefined;
    }
    return slot;
  }

  async dispose() {
    const slots=this.slots;
    this.slots=undefined;
    if (!slots) return;
    const closing=[];
    for (const slot of slots.values()) {
      slot.next=undefined;
      slot.selection=undefined;
      slot.cancel.abort();
      if (slot.flight) closing.push(slot.flight);
      if (slot.question) closing.push(slot.question);
    }
    // Finish accounting before the host closes its ledgers.
    await Promise.all(closing);
  }
}

// Before the turn only the incoming text is known. After commit include
// this batch's confirmed replies, not concurrent device acknowledgements.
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

/** An isolated model request, not a second actor. No agent, tools, trace
 * session or credentials from a different model/project. */
export function memoryReader(readers:MemoryReaders, dataRoot:string, cfg:EmaGlobalConfig, id:string,
  provider:string, modelId:string, instance?:string) {
  const directory=join(cfg.personasDir,id);
  async function request(limit:AbortSignal, validate:()=>void, trigger:Trigger, system:string,index:string,cue:string, direct?:Direct) {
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
  }

  return async (chat:PersonaChatSession, now:number, audience:ActorAudience|undefined,
    batch:readonly EmaInput[], visible:number, bound:ActorSession|undefined,
    validate:()=>void, signal?:AbortSignal, direct?:Direct) => {
    const slot=readers.slot(directory,bound);
    if (!slot) return;
    const life=slot.cancel.signal;
    const ready=slot.selection;
    let complete=false;
    let input:string|undefined, observation:Association|undefined;
    const read:MemoryReader = async (...args)=>{
      input=signature(args);
      slot.next=undefined;
      if (ready?.input===input) return JSON.stringify(ready.positions);
      const {clock,limit}=deadline(slot,signal);
      // A failed observation or expired prediction cannot contribute a result.
      // Its stream still owns the charge, and cannot be sent a second time.
      const {reading,flight}=slot, same=reading?.input===input;
      const join=reading && flight && reading.job.state!=="failed" &&
        Promise.race([flight,aborted(AbortSignal.any([limit,reading.limit]),flight)]);
      if (same) {
        await join;
        if (!limit.aborted && slot.selection?.input===input) return JSON.stringify(slot.selection.positions);
        if (slot.flight===flight) return "";
      }
      if (limit.aborted || slot.question) return "";
      // One admitted foreground question can overlap the already-started
      // background read. A queued prediction cannot start a third request.
      const cover=direct && ((bytes:number)=>complete=direct(bytes));
      const question=slot.question=request(limit,validate,"user_request",...args,cover).catch(()=>"")
        .finally(()=>{ slot.question=undefined; drain(slot); });
      // Preflight cancellation still drains usage, up to this same deadline.
      const answer=await Promise.race([question,aborted(clock,question)]);
      // A complete cold view already contains the eligible originals.
      if (!complete) await join;
      return answer ?? "";
    };
    const letter=memoryCue(conversation(batch));
    // Incoming lines have speakers and bodies, but no committed positions yet.
    const selected=letter.text ? await microDream(chat,id,now,audience,
      {...letter,positions:new Set<number>()},read,visible,"month") : undefined;
    life.throwIfAborted();
    const selection=slot.selection;
    // A newer prediction can land while the question runs. Keep both sets
    // of positions, re-reading them in the current audience exactly once.
    const previous=selection && ready && selection!==ready ? [selection,ready] : [selection];
    const positions=previous.flatMap(s=>s && s.input!==input ? s.positions : []);
    const prior=complete ? undefined : recollect(chat,id,now,audience,positions,visible);
    let dream=selected ?? prior;
    if (selected && prior) dream={...selected,supplement:prior.picks};
    else if (prior && selection && ready && selection!==ready) {
      // Only the latest prediction could have replaced ordinary history
      // before the hand-off. Never promote its predecessor on a cold start.
      const latest=new Set(selection.positions);
      dream={...prior,picks:prior.picks.filter(p=>latest.has(p.index)),
        supplement:prior.picks.filter(p=>!latest.has(p.index))};
    }

    const queue=(log:PersonaChatSession,at:number,count:number,cue:string|ReturnType<typeof memoryCue>,grant:()=>void)=>{
      const change=typeof cue==="string";
      const plan=prepareMicroDream(log,id,at,audience,cue,count,change ? undefined : "older");
      if (!plan) return;
      const job:Association={id,directory,agentId:log.agentId,resetId:log.resetId,
        session:owner(log.actorSession),plan,grant,signal,request,
        trigger:change ? "background_dream" : "user_request",state:change ? "submitted" : "committed"};
      slot.next=job;
      drain(slot);
      return job;
    };
    const submitted=(cue:string|undefined,grant:()=>void)=>{
      if (!cue?.trim() || cue.length>1024 || batch.length || observation || life.aborted) return;
      try {
        validate();
        observation=queue(chat,now,visible,cue,grant);
      } catch { /* A failed association cannot undo an accepted observation. */ }
    };
    const failed=()=>{
      if (observation) observation.state="failed";
      if (slot.next===observation) slot.next=undefined;
    };
    const commit=(saved:PersonaChatSession, start:number,
      visibleAfter:(saved:PersonaChatSession,at:number)=>number, checkGrant:()=>void)=>{
      if (!saved.actorSession || life.aborted) return;
      slot.session=owner(saved.actorSession);
      // A prediction that finished during this turn is still for a future turn.
      if (slot.selection===selection) slot.selection=undefined;
      // First submission may have no bound session. Only the actual commit
      // can assign its durable identity or publish an already finished read.
      if (observation) {
        observation.session=slot.session;
        observation.state="committed";
        if (observation.selection) slot.selection=observation.selection;
      } else if (letter.text && !input) {
        try {
          const cue=memoryCue(conversation(batch,saved,start), start+batch.length);
          const at=Date.now();
          if (cue.text) queue(saved,at,visibleAfter(saved,at),cue,checkGrant);
        } catch { /* The conversation is already committed. */ }
      }
    };
    return {dream,submitted,failed,commit};
  };
}
