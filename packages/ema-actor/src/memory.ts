import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import { openArchive, MemoryReaders, type OpenTurn } from "@prism-shadow/ema-memory";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import { cognitionFor } from "@prism-shadow/ema-cognition/profile.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { actorQueueKey, publishedInstance } from "@prism-shadow/ema-penguin/paths.js";
import { pricedModel, recordSessionBudgetSpend } from "@prism-shadow/ema-penguin/meter.js";
import { warnNonFatal } from "@prism-shadow/ema-core/config.js";
import { createCompanionMicroDreamCoordinator } from "@prism-shadow/ema-persona/dreaming/micro-dream.js";
import { readPersonaCognition } from "@prism-shadow/ema-persona/state.js";
import type { ActorBinding, AutonomousMemory } from "./clock.js";
import { whenActorIdle } from "./session.js";
import { encounter, sharedRecall } from "./shared-turn.js";

export type MemoryInput = {
  actor:string; projectId:string; instance?:string; log?:{resetId?:string};
  event:ActorEvent; now:number; budget:number;
  audience?:ActorAudience;
};
export type MemoryLine = { role:"user"|"companion"; text:string; at:string };
export type MemoryTurn = Pick<OpenTurn, "context" | "privateWords" | "recall"> & {
  /** Notification only. The actor has already committed these lines. */
  commit?(lines:readonly MemoryLine[]):void;
};
export type Memory = {
  id:string;
  open(input:MemoryInput):MemoryTurn;
  dispose?():void|Promise<void>;
  autonomous?:AutonomousMemory;
};

export type Connection = {dataRoot:string;config:EmaGlobalConfig;provider:string;modelId:string};
type ArchiveInput = MemoryInput & Parameters<typeof openArchive>[0] & {
  binding?:ActorBinding; connection?:Connection;
};

const local = {encounter,readPersonaCognition};
const standard = {...local,createCoordinator:createCompanionMicroDreamCoordinator};

export interface InstalledMemory {
  identity:readonly unknown[];
  open(input:ArchiveInput):OpenTurn;
  archive?:typeof local & {createCoordinator?:typeof createCompanionMicroDreamCoordinator};
  autonomous?:AutonomousMemory;
}

// The privileged closure is built here, never taken from an extension's public open.
// Even a spread copy of a preset only gets the ordinary MemoryInput contract.
class Preset implements Memory {
  readonly id:string;
  readonly #access:Omit<InstalledMemory,"open"> & {open(input:ArchiveInput):Omit<OpenTurn,"commit">};
  readonly dispose?:()=>Promise<void>;

  constructor(id:"default"|"local"|"nop", standalone=false) {
    this.id=id;
    if (id==="nop") {
      this.#access={identity:["nop"],open:()=>({context:"",forSession:()=>({context:""})})};
      return;
    }
    const readers=standalone ? undefined : new MemoryReaders();
    if (readers) this.dispose=()=>readers.dispose();
    this.#access={
      identity:id==="local" ? ["local"] : [],
      archive:id==="local" ? local : standard,
      autonomous:({prior})=>prior(),
      open(input) {
        const {binding,now,connection:c,actor,instance}=input;
        const read=id==="local" ? readers?.open(input.directory)
          : readers && c && cognitionFor(c.config,actor).memory==="actor"
            ? memoryReader(readers,c.dataRoot,c.config,actor,c.provider,c.modelId,instance) : undefined;
        return openArchive(input,binding && sharedRecall(binding,now),read);
      },
    };
  }
  // A public preview has no archive location; do not fall back to a process directory.
  open(input:ArchiveInput) { return input.directory ? this.#access.open(input) : {context:""}; }

  static install(memory?:Memory):InstalledMemory {
    if (!memory) return unmountedMemory;
    if (#access in memory) return memory.#access;
    return {identity:[{memory:memory.id}],autonomous:memory.autonomous,open:input=>external(memory,input)};
  }
}

export const installMemory = Preset.install;
export const unmountedMemory = installMemory(new Preset("default",true));
export const defaultMemory = ():Memory => new Preset("default");
export const localMemory = ():Memory => new Preset("local");
export const noMemory = ():Memory => new Preset("nop");

function external(memory:Memory,input:ArchiveInput): OpenTurn {
  const {actor,projectId,instance,event,now,budget,audience,log}=input;
  const turn=memory.open({actor,projectId,instance,event,now,
    audience:audience && {world:audience.world,channel:audience.channel,scope:audience.scope},
    log:log && {resetId:log.resetId},budget});
  const slice={context:turn.context,privateWords:turn.privateWords};
  return {...slice,forSession:()=>slice,recall:turn.recall?.bind(turn),
    commit:turn.commit && audience ? async (saved,positions)=>{
      const lines=positions.map(i=>saved.messages[i]).filter(m=>m.world===audience.world && m.channel===audience.channel && m.text.trim())
        .map(({role,text,at})=>({role,text,at}));
      if (!lines.length) return;
      try { await turn.commit!(lines); }
      catch { warnNonFatal("memory",new Error("Could not remember the committed turn")); }
    } : undefined};
}

/** The archive owns candidate selection and cancellation. The actor owns its model and usage. */
export function memoryReader(readers: MemoryReaders, dataRoot: string, cfg: EmaGlobalConfig, id: string,
  provider: string, modelId: string, instance?: string): ReturnType<MemoryReaders["open"]> {
  const directory = join(cfg.personasDir, id);
  return readers.open(directory, {
    actor: id,
    idle: () => whenActorIdle(actorQueueKey(directory)),
    request: (limit, validate, trigger, direct) => async (system, index, cue) => {
      const core = await import("@prismshadow/penguin-core");
      const { config, model, costUsd } = await pricedModel(dataRoot, cfg, id);
      if (model.provider !== provider || model.model_id !== modelId) return "";
      limit.throwIfAborted();
      validate();
      const text = index + "\n眼前：" + cue;
      if (direct?.(Buffer.byteLength(system) + Buffer.byteLength(text))) return "[]";
      let done = "", delta = "", completed = false;
      const stream = core.streamProjectModel({
        config, model, sessionId: "ema-memory-" + randomUUID(), signal: limit,
        messages: [{ role: "user", content_items: [{ type: "text.done", text }] }],
        uniConfig: { system_prompt: system, tools: [], thinking_level: core.mapThinkingLevel("low"),
          thinking_summary: false, max_tokens: 384 },
      }, end => {
        completed = end.status === "completed";
        if (!end.usage || publishedInstance(cfg.personasDir, id) !== instance) return;
        const { cache_read, cache_write, output } = core.usageToTokenCounts(end.usage);
        recordSessionBudgetSpend({
          personaId: id, personasDir: cfg.personasDir, provider, model: modelId,
          track: "essential", category: "memory_recall", trigger, summary: "微做梦 · 关联经历",
          metrics: { promptTokens: cache_write, cachedTokens: cache_read, responseTokens: output,
            costUsd: costUsd(cache_write, cache_read, output) },
        });
      });
      for await (const event of stream) for (const item of event.content_items ?? []) {
        if (item.type === "text.done") done += item.text;
        if (item.type === "text.delta") delta += item.text;
      }
      return completed && !limit.aborted ? done || delta : "";
    },
  });
}
