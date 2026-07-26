import type { Collection } from "mongodb";
import type { AttemptKind, ShadowPath } from "./contracts";
import { ZERO_ATTEMPT_CAPS, ZeroAttemptAdmissionGate } from "./shadow-policy";

export type S2LifecycleEntry = "normal"|"rejection"|"replay"|"boot"|"restart"|"wake"|"midnight"|"reconcile";
export interface S2AttemptLedgerRow { naturalKey:string; path:S2LifecycleEntry; modeledPath:ShadowPath; attempts:Record<AttemptKind,number>; admissionOverCap:number; networkDispatch:number; completed:true }
const modeled=(path:S2LifecycleEntry):ShadowPath=>path==="restart"?"boot":path==="normal"?"shadow":path==="rejection"?"shadow":path;
/** Isolated S2 lifecycle entry point: admission is exercised, then one immutable natural-key ledger row is inserted. */
export async function executeS2LifecycleEntry(path:S2LifecycleEntry,ledger:Collection<S2AttemptLedgerRow>):Promise<S2AttemptLedgerRow>{
 const gate=new ZeroAttemptAdmissionGate(); let denied=0;
 for(const kind of Object.keys(ZERO_ATTEMPT_CAPS) as AttemptKind[])try{gate.dispatch(kind)}catch{denied++}
 if(denied!==Object.keys(ZERO_ATTEMPT_CAPS).length)throw new Error("S2_ZERO_ATTEMPT_GATE_NOT_EXERCISED");
 const row:S2AttemptLedgerRow={naturalKey:`lifecycle:${path}`,path,modeledPath:modeled(path),attempts:{...gate.attempts},admissionOverCap:0,networkDispatch:0,completed:true};
 await ledger.insertOne(row);
 return structuredClone(row);
}
export const bootS2= (l:Collection<S2AttemptLedgerRow>)=>executeS2LifecycleEntry("boot",l);
export const restartS2=(l:Collection<S2AttemptLedgerRow>)=>executeS2LifecycleEntry("restart",l);
export const wakeS2=(l:Collection<S2AttemptLedgerRow>)=>executeS2LifecycleEntry("wake",l);
export const midnightS2=(l:Collection<S2AttemptLedgerRow>)=>executeS2LifecycleEntry("midnight",l);
export const reconcileS2=(l:Collection<S2AttemptLedgerRow>)=>executeS2LifecycleEntry("reconcile",l);
