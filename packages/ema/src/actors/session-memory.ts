import type { ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import type { ActorAudience } from "@prism-shadow/ema-cognition/evidence.js";
import type { ActorBinding, AutonomousMemory } from "@prism-shadow/ema-penguin/observation.js";
import { openArchive, MemoryReaders, type MemoryBudget, type OpenTurn } from "@prism-shadow/ema-memory";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import { cognitionFor } from "@prism-shadow/ema-cognition/profile.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import { warnNonFatal } from "../shared.js";
import { createCompanionMicroDreamCoordinator } from "./companion-lifecycle.js";
import { memoryReader } from "./memory-reader.js";
import { readPersonaCognition } from "@prism-shadow/ema-persona/state.js";
import { encounter, sharedRecall } from "./shared-turn.js";

export type MemoryInput = {
  actor:string; projectId:string; instance?:string; log?:{resetId?:string};
  event:ActorEvent; now:number; budget:number;
  audience?:ActorAudience;
};
export type MemoryLine = { role:"user"|"companion"; text:string; at:string };
export type MemoryTurn = {
  context:string; privateWords?:readonly string[];
  recall?(query:string):string;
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
export type ArchiveInput = MemoryInput & MemoryBudget & {
  directory:string; log?:ActorStoreChat; binding?:ActorBinding; connection?:Connection;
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
