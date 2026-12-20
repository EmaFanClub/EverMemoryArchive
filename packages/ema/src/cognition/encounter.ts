/** Revisions order transport. Only an adapter that validated the whole
 * observation can witness an equivalent refresh. No clock, body or actor
 * choices are made here. A -> B -> A is *not* the same encounter. */
export function evidenceClock(){
  const records=new WeakMap<object,{serial:string;facts:string;epoch:number}>();
  return {
    observe(owner:object,serial:string,facts:string){
      const old=records.get(owner);
      if(old?.serial===serial&&old.facts===facts)return;
      records.set(owner,{serial,facts,epoch:(old?.epoch??0)+Number(old?.facts!==facts)});
    },
    token(owner:object,serial:string){
      const r=records.get(owner);
      return r?.serial===serial?"e"+r.epoch:"unobserved:"+serial;
    }
  };
}

// Keep the original referent and deadline even when a new sentence takes
// the conversational floor. An invitation is not serializable authority.
export function invitationBook<T extends object>(){
  const notes=new WeakMap<object,{turn:T;skill:string;until:number}>();
  return {
    open(ticket:object,turn:T,skill:string,until:number){
      if(notes.has(ticket)||!skill||!Number.isFinite(until))throw Error("invalid invitation");
      notes.set(ticket,{turn,skill,until});
    },
    read(ticket:object,now:number){
      const note=notes.get(ticket);
      return note&&now<note.until?note:undefined;
    },
    take(ticket:object){
      const value=notes.get(ticket);
      notes.delete(ticket);
      return value;
    }
  };
}

// A prompt can advertise a conditional response during initiative cooldown.
// Its existence, or mere input from a partner, is never a positive decision.
export function contactLane(now:number,until:number,reopen:number,reply:boolean){
  if(now>=until)return "open";
  return reply&&now>=reopen?"request":"cooldown";
}


// One already running activity may yield a resource temporarily. This is
// not a job queue: no timers, actions or retries are produced by this API.
// World adapters own the observations, leases, and actual movement.
type Phase = "suspending" | "yielded" | "returning" | "recovering" | "resumed" | "abandoned";
type Evidence = "released" | "finished" | "arrived" | "reclaimed" | "abandon";
export interface Interlude<T> {
  readonly source:T;
  readonly lease:string;
  readonly phase:Phase;
}
export function suspendActivity<T>(source:T,lease:string):Interlude<T>{
  if(!lease)throw Error("missing resource lease");
  return {source,lease,phase:"suspending"};
}
const transitions:Partial<Record<Phase,Partial<Record<Evidence,Phase>>>>={
  suspending:{released:"yielded"},yielded:{finished:"returning"},
  returning:{arrived:"recovering"},recovering:{reclaimed:"resumed"}
};
export function advanceInterlude<T>(token:Interlude<T>,lease:string,event:Evidence):Interlude<T>{
  if(token.phase==="resumed"||token.phase==="abandoned")return token;
  const phase=event==="abandon"||lease!==token.lease?"abandoned":transitions[token.phase]?.[event];
  return phase?{...token,phase}:token;
}

// A World declares stable, already validated dependency slices. Keys are
// private execution evidence, never supplied by model text or grant data.
export function actionStamps<K extends string>(
  choices:readonly {id:string}[], facts:Readonly<Record<K,string>>,
  depends:(id:string)=>readonly K[],
):Readonly<Record<string,string>>{
  const stamps:Record<string,string>=Object.create(null);
  for(const {id} of choices){
    const keys=depends(id);
    if(keys.length&&keys.every(k=>Object.hasOwn(facts,k)&&typeof facts[k]==="string"&&facts[k].length>0))
      stamps[id]=JSON.stringify(keys.map(k=>[k,facts[k]]));
  }
  return Object.freeze(stamps);
}
