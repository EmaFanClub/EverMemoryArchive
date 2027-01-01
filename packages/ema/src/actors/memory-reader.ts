import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { whenActorIdle } from "@prism-shadow/ema-actor";
import type { MemoryReader, MemoryReaders } from "@prism-shadow/ema-memory";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { pricedModel, recordSessionBudgetSpend } from "../budget-ledger.js";
import { actorQueueKey } from "../shared.js";
import { publishedInstance } from "../personas/persona-store.js";

export function memoryReader(readers:MemoryReaders, dataRoot:string, cfg:EmaGlobalConfig, id:string,
  provider:string, modelId:string, instance?:string):ReturnType<MemoryReaders["open"]> {
  const directory=join(cfg.personasDir,id);
  function request(limit:AbortSignal, validate:()=>void, trigger:"user_request" | "background_dream", direct?:(bytes:number)=>boolean):MemoryReader {
    return async (system,index,cue)=>{
      const core = await import("@prismshadow/penguin-core");
      const {config,model,costUsd} = await pricedModel(dataRoot,cfg,id);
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
          metrics:{promptTokens:cache_write,cachedTokens:cache_read,responseTokens:output,
            costUsd:costUsd(cache_write,cache_read,output)}});
      });
      for await (const event of stream) for (const item of event.content_items ?? []) {
        if (item.type==="text.done") done+=item.text;
        if (item.type==="text.delta") delta+=item.text;
      }
      return completed && !limit.aborted ? done || delta : "";
    };
  }
  return readers.open(directory,{actor:id,request,idle:()=>whenActorIdle(actorQueueKey(directory))});
}
