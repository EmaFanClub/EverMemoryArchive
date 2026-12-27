import { randomUUID } from "node:crypto";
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
type Association = {
  id:string; directory:string; agentId:string; resetId?:string; session?:string;
  plan:NonNullable<ReturnType<typeof prepareMicroDream>>;
  grant:()=>void; signal?:AbortSignal;
  request:(limit:AbortSignal, validate:()=>void, trigger:Trigger, ...args:Parameters<MemoryReader>)=>Promise<string>;
  trigger:Trigger; state:"submitted"|"committed"|"failed"; positions?:number[];
};

type Forecast = {
  session?: string;
  positions?: number[];
  next?: Association;
  draining?: Promise<void>;
  flight?: Promise<string | void>;
  cancel: AbortController;
};
const owner = (session?:ActorSession) => session && session.id+":"+session.binding;
const deadline = (slot:Forecast, signal?:AbortSignal) =>
  AbortSignal.any([slot.cancel.signal,AbortSignal.timeout(8000),...(signal ? [signal] : [])]);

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
      slot.positions=undefined;
      throw error;
    }
  };
  const positions=await job.plan((...args)=>job.request(deadline(slot,job.signal),validate,job.trigger,...args));
  if (!positions.length) return;
  validate();
  if (job.state==="committed") slot.positions=positions;
  else job.positions=positions;
}

function drain(slot:Forecast, idle=false) {
  if (slot.flight || !slot.next) return;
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
      slot.positions=undefined;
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
      slot.positions=undefined;
      slot.cancel.abort();
      if (slot.flight) closing.push(slot.flight);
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
  async function request(limit:AbortSignal, validate:()=>void, trigger:Trigger, system:string,index:string,cue:string) {
    const core = await import("@prismshadow/penguin-core");
    const {config,model,price} = await pricedModel(dataRoot,cfg,id);
    if (model.provider!==provider || model.model_id!==modelId) return "";
    limit.throwIfAborted();
    validate();
    let done="", delta="", completed=false;
    const stream=core.streamProjectModel({
      config, model, sessionId:"ema-memory-"+randomUUID(), signal:limit,
      messages:[{role:"user",content_items:[{type:"text.done",text:index+"\n眼前："+cue}]}],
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
    validate:()=>void, signal?:AbortSignal) => {
    const slot=readers.slot(directory,bound);
    if (!slot) return;
    const life=slot.cancel.signal;
    let attempted=false, observation:Association|undefined;
    const read:MemoryReader = async (...args)=>{
      attempted=true;
      slot.next=undefined;
      const limit=deadline(slot,signal);
      // Never wait on drain: it may be waiting for this very foreground turn.
      // Waiting for an earlier model read shares this request's time limit.
      if (slot.flight) await Promise.race([slot.flight,aborted(limit,slot.flight)]);
      if (limit.aborted || slot.flight) return "";
      const reading=slot.flight=request(limit,validate,"user_request",...args).catch(()=>"");
      try { return await reading; }
      finally { slot.flight=undefined; }
    };
    const letter=memoryCue(conversation(batch));
    // Incoming lines have speakers and bodies, but no committed positions yet.
    const selected=letter.text ? await microDream(chat,id,now,audience,
      {...letter,positions:new Set<number>()},read,visible,"month") : undefined;
    const positions=slot.positions;
    const dream=selected ?? (positions && recollect(chat,id,now,audience,positions,visible));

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
      if (slot.positions===positions) slot.positions=undefined;
      // First submission may have no bound session. Only the actual commit
      // can assign its durable identity or publish an already finished read.
      if (observation) {
        observation.session=slot.session;
        observation.state="committed";
        if (observation.positions) slot.positions=observation.positions;
      } else if (letter.text && !attempted) {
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
