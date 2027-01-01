import { ActorReader, ActorStoreError, type ActorSession, type ActorStoreChat } from "@prism-shadow/ema-transcript/reader.js";
import { actorEvidence, scanDialogue, type ActorAudience, type ActorEvidence, type DialogueItem } from "@prism-shadow/ema-cognition/evidence.js";
import { actorFrame, actorProjection, type ActorFrame } from "./cognition/projection.js";
import { recallMemory, sceneWindow } from "./cognition/recall.js";
import { actorHistory, dialogueRow, sizeOf, suffix } from "./cognition/dialogue.js";
import type { ActorEvent } from "@prism-shadow/ema-cognition/context-perception.js";
import type { EmaInput } from "@prism-shadow/ema-world/interfaces.js";
import type { MemoryReaders } from "./association.js";

export type MemoryBudget = {
  budget:number; elastic?:boolean; experience?:ActorFrame["experience"]; recorded?:ActorFrame["recorded"];
};
export type Slice = {context:string; privateWords?:readonly string[]} &
  Partial<Omit<ReturnType<typeof actorProjection>,"privateWords">>;
export interface TurnMemory {
  forSession(resumed?:ActorSession):Slice;
  submitted?(check:()=>void):void;
  commit?(saved:ActorStoreChat, positions:readonly number[], check:()=>void):void;
  failed?():void;
}
export type OpenTurn = Slice & TurnMemory & {
  recall?(query:string):string;
  refit?(limit?:number, active?:ActorSession):Slice|undefined;
  prepare?(request:{now:number; batch:readonly EmaInput[]; bound?:ActorSession;
    validate():void; signal?:AbortSignal; cue?:string}):Promise<TurnMemory|undefined>;
};
type ArchiveInput = MemoryBudget & {
  actor:string; event:ActorEvent; now:number; directory:string; log?:ActorStoreChat;
  audience?:ActorAudience; binding?:Parameters<typeof actorFrame>[0];
};
const elasticBytes=8*1024;

// The same snapshot supports a hot handle and the cold fallback. A late
// question sees fresh eligibility, not a second pass over the same evidence.
export function openArchive(input:ArchiveInput, shared?:ActorFrame["shared"],
  read?:ReturnType<MemoryReaders["open"]>):Omit<OpenTurn,"commit"> {
  const {directory,actor,log,binding,audience,now,budget,event,experience=[],recorded}=input;
  const source=log && actorEvidence(log,actor,now,audience);
  const frame:ActorFrame=binding ? actorFrame(binding,now,source,audience,budget,{
    recorded, experience, shared,
  }) : {
    actor, scenes:sceneWindow({directory,persona:actor}), experience,
    dialogue:source ? actorHistory(source,actor,now,audience) : [],
  };
  // Only the built-in archive may read a bounded tail for a standalone preview.
  if (binding && !log) {
    const tail = suffix<DialogueItem>(budget, (item, next) => sizeOf(dialogueRow(item, next)));
    try {
      if (scanDialogue(new ActorReader(directory), actor, now, audience, tail.add)) frame.dialogue = tail.items;
    } catch (error) {
      if (!(error instanceof ActorStoreError)) throw error;
    }
  }
  const direct=actorProjection(frame,event,budget);
  function refit(room=budget, active?:ActorSession, selected?:Parameters<typeof actorProjection>[3], extra=0) {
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
    forSession:(active?:ActorSession)=>refit(budget,active),
    recall:source && (query=>recallMemory(directory,source,query,frame.experience)),
    prepare:read && source ? async ({now:at,batch,bound,validate,signal,cue}) => {
      const evidence=at===now ? source : actorEvidence(log!,actor,at,audience);
      let expanded:Slice|undefined;
      const lookup=await read(evidence,batch,direct.visible,bound,validate,signal,credit=>{
        if (!input.elastic) return false;
        const limit=Math.min(budget+elasticBytes,Buffer.byteLength(direct.context)+credit);
        expanded=direct.complete(evidence,at,audience,limit,bound?.handle ? bound : undefined);
        return !!expanded;
      },cue);
      if (!lookup) return;
      const forSession=(resume?:ActorSession)=>{
        // A cold retry still gets the current local lookup, not the previous handle's prediction.
        const dream=(resume && lookup.warm) ?? lookup.dream;
        return resume || dream ? refit(budget,resume,dream,lookup.local && input.elastic ? elasticBytes : 0) : expanded ?? direct;
      };
      return {forSession, submitted:lookup.submitted, failed:lookup.failed,
        commit:(saved,positions,check)=>lookup.commit(saved,positions,visibleAfter,check)};
    } : undefined,
  } satisfies Pick<OpenTurn,"prepare"|"recall"|"refit"|"forSession">);
}
