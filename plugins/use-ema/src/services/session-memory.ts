import { ACTOR_EVENTS, type ActorBinding, type ActorSession } from "@prism-shadow/ema-actor";
import { actorEvidence, type ActorEvidence } from "@prism-shadow/ema-actor/evidence.js";
import type { AutonomousMemory } from "@prism-shadow/ema-penguin/observation.js";
import { actorFrame, actorProjection, recallMemory, sceneWindow, type ActorFrame } from "@prism-shadow/ema-memory";
import { actorHistory } from "@prism-shadow/ema-memory/cognition/dialogue.js";
import { actorCurrent } from "@prism-shadow/ema-cognition/context-perception.js";
import { cognitionFor } from "@prism-shadow/ema-cognition/profile.js";
import type { EmaGlobalConfig } from "@prism-shadow/ema-penguin/project.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import { warnNonFatal } from "../shared.js";
import type { PersonaChatSession } from "./chat-session.js";
import { createCompanionMicroDreamCoordinator } from "./companion-lifecycle.js";
import { localReader, memoryReader, MemoryReaders } from "./memory-reader.js";
import { encounter, sharedRecall } from "./shared-turn.js";

export const actorEvents=ACTOR_EVENTS;
export type MemoryInput = {
  actor:string; projectId:string; instance?:string; log?:{resetId?:string};
  event:typeof actorEvents[number]; now:number; budget:number;
  audience?:{world:string;channel:string;scope?:string};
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
type ArchiveInput = MemoryInput & {
  directory:string; log?:PersonaChatSession; binding?:ActorBinding; connection?:Connection;
  dialogue?:ActorFrame["dialogue"];
  elastic?:boolean; offline?:boolean; snapshot?:{recorded?:ActorFrame["recorded"]; body?:unknown};
};
type Slice = Omit<MemoryTurn,"commit"> & Partial<Omit<ReturnType<typeof actorProjection>,"privateWords">>;
export type Reading = {
  project?(active?:ActorSession):Slice;
  submitted?(check:()=>void):void;
  commit?(saved:PersonaChatSession,positions:readonly number[],check:()=>void):void;
  failed?():void;
};
export type OpenTurn = Slice & Reading & {
  current?:string;
  refit?(limit?:number, active?:ActorSession):Slice|undefined;
  prepare?(request:{now:number; batch:readonly EmaInput[]; active?:ActorSession; bound?:ActorSession;
    validate():void; signal?:AbortSignal; cue?:string}):Promise<Reading|undefined>;
};

// An adapter may spread a built-in and replace open. Only the original
// functions can consume the private archive or reuse its session identity.
const local={encounter};
type Archive=typeof local & {createCoordinator?:typeof createCompanionMicroDreamCoordinator};
const standard:Archive={...local,createCoordinator:createCompanionMicroDreamCoordinator};
const engines=new WeakMap<Memory["open"],{id:string;archive?:Archive}>();
function builtin(memory:Memory, archive?:Archive) {
  engines.set(memory.open,{id:memory.id,archive});
  return memory;
}
export const archiveFor=(memory:Memory)=>engines.get(memory.open)?.archive;
export const noMemory = () => builtin({id:"nop",open:()=>({context:""})});
const autonomous: AutonomousMemory = ({ prior }) => prior();
export const unmountedMemory = builtin({id:"default",open:archive,autonomous},standard);

export function withReaders(readers:MemoryReaders):Memory {
  return builtin({...unmountedMemory,dispose:()=>readers.dispose(),open(input:ArchiveInput) {
    const {connection:c,actor,instance}=input;
    const read=c && cognitionFor(c.config,actor).memory==="actor"
      ? memoryReader(readers,c.dataRoot,c.config,actor,c.provider,c.modelId,instance) : undefined;
    return archive(input,read);
  }},standard);
}
export const defaultMemory = () => withReaders(new MemoryReaders());
const elasticBytes=8*1024;
export function localMemory():Memory {
  const readers=new MemoryReaders();
  return builtin({id:"local",autonomous,dispose:()=>readers.dispose(),
    open:(input:ArchiveInput)=>archive(input,localReader(readers,input.directory),input.elastic ? elasticBytes : 0)},local);
}

export function memoryIdentity(memory:Memory) {
  const kind=engines.get(memory.open)?.id;
  return kind==="default" ? [] : [kind ?? {memory:memory.id}];
}

export function openMemory(memory:Memory,input:ArchiveInput):OpenTurn {
  // Only the archive renderer embeds live state in its own budgeted envelope.
  const open=memory.open;
  if (engines.get(open)?.archive) return open(input) as OpenTurn;
  const {actor,projectId,instance,event,now,budget,audience,log,binding}=input;
  const body=binding && !input.offline && actorCurrent(binding,now,input.snapshot?.body);
  const block=body ? "<ActorContext>"+JSON.stringify({current:body}).replaceAll("<","\\u003c")+"</ActorContext>" : "";
  const current=Buffer.byteLength(block)<=budget ? block : "";
  const turn=open.call(memory,{actor,projectId,instance,event,now,
    audience:audience && {world:audience.world,channel:audience.channel,scope:audience.scope},
    log:log && {resetId:log.resetId},budget:Math.max(0,budget-Buffer.byteLength(current)-(current?1:0))});
  return {current,context:turn.context,privateWords:turn.privateWords,recall:turn.recall?.bind(turn),
    commit:turn.commit && audience ? async (saved,positions)=>{
      const lines=positions.map(i=>saved.messages[i]).filter(m=>m.world===audience.world && m.channel===audience.channel && m.text.trim())
        .map(({role,text,at})=>({role,text,at}));
      if (!lines.length) return;
      try { await turn.commit!(lines); }
      catch { warnNonFatal("memory",new Error("Could not remember the committed turn")); }
    } : undefined};
}

// The same snapshot supports a hot handle and the cold fallback. A late
// question sees fresh eligibility, not a second pass over the same evidence.
function archive(input:ArchiveInput, read?:ReturnType<typeof memoryReader>, extra=0):Slice & Pick<OpenTurn,"prepare"|"refit"> {
  const {directory,actor,log,binding,audience,now,budget,event}=input;
  const source=log && actorEvidence(log,actor,now,audience);
  const experience:ActorFrame["experience"]=[];
  const current=binding && actorCurrent(binding,now,input.snapshot?.body,experience);
  const frame:ActorFrame=binding ? actorFrame(binding,now,source,audience,budget,{
    recorded:input.snapshot?.recorded, current:input.offline ? undefined : current, experience,
    shared:sharedRecall(binding,now),
  }) : {
    actor, scenes:sceneWindow({directory,persona:actor}), experience,
    dialogue:source ? actorHistory(source,actor,now,audience) : [],
  };
  if (input.dialogue) frame.dialogue = input.dialogue;
  const direct=actorProjection(frame,event,budget);
  function refit(room=budget, active?:ActorSession, selected?:Parameters<typeof actorProjection>[3]) {
    const limit=Math.min(room,budget);
    if (!active && limit===budget) return selected ? direct.withRecall(selected,extra) : direct;
    const dialogue=active && source ? actorHistory(source,actor,now,audience,active,limit) : frame.dialogue;
    return actorProjection({...frame,dialogue},event,limit,selected,active);
  }
  function visibleAfter(saved:ActorEvidence) {
    const dialogue=actorHistory(saved,actor,saved.now,audience,undefined,budget);
    return actorProjection({...frame,dialogue,recorded:undefined},event,budget).visible;
  }
  return Object.assign(direct,{
    refit,
    recall:source && (query=>recallMemory(directory,source,query,frame.experience)),
    prepare:read && source ? async ({now:at,batch,active,bound,validate,signal,cue}) => {
      const current=at===now ? source : actorEvidence(log!,actor,at,audience);
      let expanded:Slice|undefined;
      const lookup=await read(current,batch,direct.visible,bound,validate,signal,credit=>{
        if (!input.elastic || (active && !active.recalled?.length)) return false;
        const limit=Math.min(budget+elasticBytes,Buffer.byteLength(direct.context)+credit);
        const full=direct.complete(current,at,audience,limit);
        // Seen is not delivered: every extra line must have reached this handle.
        if (!full?.recalled.length || (active && !full.recalled.every(i=>active.recalled?.includes(i)))) return false;
        expanded=full;
        return true;
      },cue);
      if (!lookup) return;
      const project=(resume?:ActorSession)=>{
        // A cold retry still gets the current local lookup, not the previous handle's prediction.
        const dream=(resume && lookup.warm) ?? lookup.dream;
        return resume || dream ? refit(budget,resume,dream) : expanded ?? direct;
      };
      return {project, submitted:lookup.submitted, failed:lookup.failed,
        commit:(saved,positions,check)=>lookup.commit(saved,positions,visibleAfter,check)};
    } : undefined,
  } satisfies Pick<OpenTurn,"prepare"|"recall"|"refit">);
}
