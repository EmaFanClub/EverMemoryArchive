import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { aborted } from "node:util";
import {
  microDream, recollect, worldSpeaker, type ActorAudience, type ActorSession, type EmaGlobalConfig, type EmaInput, type MemoryReader,
} from "@prism-shadow/EverMemoryArchive";
import { pricedModel, recordSessionBudgetSpend } from "./budget-ledger.js";
import { chatStore, whenCompanionIdle, type PersonaChatSession } from "./chat-session.js";
import { publishedInstance } from "./persona-store.js";

// One reader per actor on this host. Only positions survive a completed
// prediction. New commits replace the pending job, never the running one.
type Forecast = {
  session?: string;
  positions?: number[];
  next?: (signal: AbortSignal) => Promise<number[] | undefined>;
  draining?: Promise<void>;
  flight?: Promise<string>;
  cancel: AbortController;
};
const owner = (session:ActorSession) => session.id+":"+session.binding;

async function drain(id:string, slot:Forecast) {
  while (slot.next) {
    await whenCompanionIdle(id);
    const predict=slot.next;
    if (!predict) break;
    slot.next=undefined;
    const {signal}=slot.cancel;
    const positions=await predict(signal).catch(()=>undefined);
    if (!signal.aborted && positions?.length) slot.positions=positions;
  }
  slot.draining=undefined;
}

export class MemoryReaders {
  private slots: Map<string, Forecast> | undefined = new Map();

  slot(directory:string, bound?:ActorSession) {
    if (!this.slots) return;
    const session=bound && owner(bound);
    let slot=this.slots.get(directory);
    if (!slot) this.slots.set(directory, slot={session,cancel:new AbortController()});
    if (slot.session!==session) {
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
function conversation(batch:readonly EmaInput[], saved?:PersonaChatSession, start=0) {
  const lines:string[]=[];
  for (const [i,m] of batch.entries()) {
    if (!m.content.trim() || m.metadata?.lateMediaEnrichFor) continue;
    const row=saved?.messages[start+i];
    if (saved && (row?.role!=="user" || row.id!==m.id || row.world!==m.world || row.channel!==m.partId)) continue;
    lines.push(worldSpeaker(m.world,m.partId,m.sender.id,m.sender.name)+"："+(row?.text ?? m.content));
  }
  if (!lines.length) return;
  if (saved) for (const row of saved.messages.slice(start+batch.length)) {
    if (row.role==="companion" && row.speaker===saved.personaId && row.text.trim()) lines.push("我："+row.text);
  }
  return lines.join("\n");
}

/** An isolated model request, not a second actor. No agent, tools, trace
 * session or credentials from a different model/project. */
export function memoryReader(readers:MemoryReaders, dataRoot:string, cfg:EmaGlobalConfig, id:string,
  provider:string, modelId:string, instance?:string) {
  const directory=join(cfg.personasDir,id);
  async function request(limit:AbortSignal, validate:()=>void, system:string,index:string,cue:string) {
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
        track:"essential",category:"memory_recall",trigger:"user_request",summary:"微做梦 · 关联经历",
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
    let attempted=false;
    const read = (slot:Forecast, check:()=>void, foreground:boolean):MemoryReader => async (...args)=>{
      if (foreground) attempted=true;
      const limit=AbortSignal.any([slot.cancel.signal,AbortSignal.timeout(8000),...(foreground && signal ? [signal] : [])]);
      // Never wait on drain: it may be waiting for this very foreground turn.
      // Waiting for an earlier model read shares this request's time limit.
      if (foreground && slot.flight) await Promise.race([slot.flight,aborted(limit,slot.flight)]);
      if (limit.aborted || slot.flight) return "";
      slot.flight=request(limit,check,...args).catch(()=>"");
      try { return await slot.flight; }
      finally { slot.flight=undefined; }
    };
    const current=readers.slot(directory,bound);
    const letter=conversation(batch);
    const selected=current && letter
      ? await microDream(chat,id,now,audience,letter,read(current,validate,true),visible,"month") : undefined;
    const positions=current?.positions;
    const dream=selected ?? (positions && recollect(chat,id,now,audience,positions,visible));

    function commit(saved:PersonaChatSession, start:number,
      visibleAfter:(saved:PersonaChatSession,at:number)=>number, checkGrant:()=>void) {
      if (!saved.actorSession) return;
      const slot=readers.slot(directory,saved.actorSession);
      if (!slot) return;
      const session=owner(saved.actorSession);
      // A prediction that finished during this turn is still for a future turn.
      if (slot.positions===positions) slot.positions=undefined;
      // Even an empty or failed foreground read spent this letter's opportunity.
      if (attempted) { slot.next=undefined; return; }
      const cue=conversation(batch,saved,start);
      if (!cue) return;
      slot.next=async signal=>{
        const validate=()=>{
          signal.throwIfAborted();
          try {
            checkGrant();
            const cursor=chatStore(directory).head()?.actorSession;
            if (!cursor || owner(cursor)!==session) throw Error("changed");
          } catch (error) {
            slot.positions=undefined;
            throw error;
          }
        };
        const at=Date.now();
        const plan=await microDream(saved,id,at,audience,cue,read(slot,validate,false),visibleAfter(saved,at),"older");
        if (plan) validate();
        return plan?.picks.map(p=>p.index);
      };
      slot.draining ??= drain(id,slot);
    }
    return {dream,commit};
  };
}
