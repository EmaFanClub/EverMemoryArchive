import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  microDream, worldSpeaker, type ActorAudience, type ActorSession, type EmaGlobalConfig, type EmaInput, type MemoryReader,
} from "@prism-shadow/EverMemoryArchive";
import { pricedModel, recordSessionBudgetSpend } from "./budget-ledger.js";

// A pending prediction belongs to its committing turn, not to a model
// handle or a channel. It cannot publish text or mutate the chat archive.
type Forecast = { session?: string; positions?: number[] };
const forecasts = new Map<string,Forecast>();
const owner = (session:ActorSession) => session.id+":"+session.binding;

/** An isolated model request, not a second actor. No agent, tools, trace
 * session or credentials from a different model/project. */
export function memoryReader(dataRoot:string, cfg:EmaGlobalConfig, id:string, provider:string, modelId:string) {
  const read = (signal?:AbortSignal):MemoryReader => async (system,index,cue) => {
    const core = await import("@prismshadow/penguin-core");
    const {config,model,price} = await pricedModel(dataRoot,cfg,id);
    if (model.provider!==provider || model.model_id!==modelId) return "";
    const timeout=AbortSignal.timeout(8000);
    let done="", delta="", completed=false;
    const stream=core.streamProjectModel({
      config, model, sessionId:"ema-memory-"+randomUUID(), signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
      messages:[{role:"user",content_items:[{type:"text.done",text:index+"\n眼前："+cue}]}],
      uniConfig:{system_prompt:system,tools:[],thinking_level:core.mapThinkingLevel("low"),thinking_summary:false,max_tokens:384},
    },end=>{
      completed=end.status==="completed";
      if (!end.usage) return;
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
    return completed ? done || delta : "";
  };

  const directory=join(cfg.personasDir,id);
  return async (chat:unknown, now:number, audience:ActorAudience|undefined,
    batch:readonly EmaInput[], visible:number, active?:ActorSession, signal?:AbortSignal) => {
    const prior=forecasts.get(directory);
    const same=active && prior?.session===owner(active) ? prior : undefined;
    const previous=same?.positions;
    let next:Forecast|undefined;
    // A late attachment belongs to the original message, not a fresh cue.
    const cue=batch.filter(m=>m.content.trim() && !m.metadata?.lateMediaEnrichFor)
      .map(m=>worldSpeaker(m.world,m.partId,m.sender.id,m.sender.name)+"："+m.content).join("\n");
    const dream=await microDream(chat,id,now,audience,cue,read(signal),visible,{
      previous,
      later(predict) {
        if (same && !previous) return; // Still running. Don't stack readers.
        const slot:Forecast={};
        next=slot;
        void predict().then(positions=>{
          slot.positions=positions;
          if (!positions.length && forecasts.get(directory)===slot) forecasts.delete(directory);
        });
      },
    });
    // No hand-off on a failed write. An older completion can fill only
    // its own slot, even when a reset or new installation reuses this path.
    function commit(session:ActorSession) {
      if (next && next.positions?.length!==0) {
        next.session=owner(session);
        forecasts.set(directory,next);
      } else if (!same || previous) forecasts.delete(directory);
    }
    return {dream,commit};
  };
}
