/**
 * World SDK: a serializable, per-world interaction ledger. Logical time is supplied
 * by the host (seconds). No timer, rig, browser or agent is required. A claim is
 * provisional; only the owning world's conditional write can confirm an effect.
 */
export type ItemPhase = "approach" | "grasp" | "carry" | "use" | "place" | "commit" | "settle";
export type ItemRequest = {
  actor:string; item:string; hands:readonly string[]; origin:string; verb:string; version:number;
  owner?:string; personal?:boolean; destination?:string; units?:number; completed?:number; resources?:readonly string[];
};
export type ItemClaim = ItemRequest & {
  id:number; phase:ItemPhase; since:number; completed:number; units:number; pending?:number;
};
export type ItemLedger = {seq:number; active:ItemClaim[]};
export function itemLedger():ItemLedger {return {seq:0,active:[]}}
const natural=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const label=(s:string)=>typeof s==="string"&&s.length>0&&s.length<=160;
export function acquireItem(ledger:ItemLedger,request:ItemRequest,now:number):ItemClaim|null {
  const {actor,item,origin,verb,hands,resources=[],units=1,completed=0}=request;
  if(![actor,item,origin,verb].every(label)||(request.owner!==undefined&&!label(request.owner))||
     (request.personal&&request.owner!==actor)||(request.destination!==undefined&&!label(request.destination))||
     !natural(request.version)||!natural(request.version+1)||!Number.isFinite(now)||
     !natural(units)||!natural(completed)||completed>=units||!natural(ledger.seq+1)||
     !Array.isArray(hands)||!Array.isArray(resources)||![...hands,...resources].every(label)||
     new Set(hands).size!==hands.length)return null;
  const keys=new Set([item,...resources]);
  if(ledger.active.some(a=>keys.has(a.item)||a.resources?.some(k=>keys.has(k))||
      (actor===a.actor&&hands.some(h=>a.hands.includes(h)))))return null;
  const claim:ItemClaim={...request,hands:[...hands],resources:[...resources],id:++ledger.seq,
    phase:"approach",since:now,units,completed};
  ledger.active.push(claim);return claim;
}
/** Change grip atomically: a failed transfer never frees the original hand. */
export function regripItem(ledger:ItemLedger,id:number,hands:readonly string[]){
  const c=ledger.active.find(a=>a.id===id);
  if(!c||c.phase==="settle"||c.phase==="commit"||!Array.isArray(hands)||!hands.length||
    !hands.every(label)||new Set(hands).size!==hands.length||
    ledger.active.some(a=>a!==c&&a.actor===c.actor&&hands.some(h=>a.hands.includes(h))))return false;
  c.hands=[...hands];return true;
}
export function releaseItem(ledger:ItemLedger,id:number){
  const i=ledger.active.findIndex(a=>a.id===id);
  if(i<0)return false;
  ledger.active.splice(i,1);return true;
}
const graph:Record<ItemPhase,readonly ItemPhase[]>={
  approach:["grasp","use"],grasp:["carry","use"],carry:["place","use","grasp"],
  use:["place","commit"],place:["commit"],commit:[],settle:[]
};
/** A frame cannot award a unit or imply proximity. The world supplies contact
 * and validity, and chooses how long each transition takes. */
export function stepItem(c:ItemClaim,next:ItemPhase,now:number,contact:boolean){
  if(!contact||!Number.isFinite(now)||now<c.since||!graph[c.phase].includes(next))return false;
  c.phase=next;c.since=now;
  if(next==="commit")c.pending=c.completed+1;
  return true;
}
export function itemReceipt(ledger:ItemLedger,ref:{id:number;unit:number;version:number},now:number){
  const c=ledger.active.find(a=>a.id===ref.id);
  if(!c||c.phase!=="commit"||c.pending!==ref.unit||ref.version!==c.version+1||
     !Number.isFinite(now)||now<c.since||!natural(ref.version))return false;
  c.version=ref.version;c.completed=ref.unit;delete c.pending;
  c.phase=c.completed<c.units?"use":"settle";c.since=now;
  return true;
}
export function itemPresence(c:ItemClaim){
  const carried=c.phase==="carry"||c.phase==="use"||c.phase==="place"||c.phase==="commit";
  return {item:c.item,owner:c.owner,holder:carried?c.actor:null,
    location:carried?null:c.phase==="settle"?(c.destination??c.origin):c.origin,
    phase:c.phase,remaining:c.units-c.completed};
}
