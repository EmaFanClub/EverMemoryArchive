/** Evidence is scoped to one actor and world. Opaque keys never authorize actions. */
type Scope = { actor:string; world:string };
type Target = { target:string; instance?:string };
const bases = ["delivery","concern","experience"] as const;
export type AttentionBasis = typeof bases[number];
export interface AttentionLink {target:string; kind:AttentionBasis; key:string}
// Only a witnessed handoff has no intrinsic deadline. If a source supplies
// an expiry (including for a delivery), that source owns the entire window.
export type AttentionEvidence = Scope & AttentionLink & {since:number} & (
  {kind:"delivery"; instance:string; until?:number} |
  {kind:"concern" | "experience"; instance?:string; until:number}
);
export interface AttentionSample extends Scope {
  now:number;
  observed:Target[];
  changes:number;
  evidence:AttentionEvidence[];
  spent:string[];
}
export interface AttentionOpportunity {
  kind:"related" | "group" | "none";
  links:AttentionLink[];
}

const id = (v:unknown) => typeof v==="string" && v.length>0 && v.length<=128;
const maxFields = 16, maxSteps = 15;

// Return the exact observations matched, not just their shared fixture name.
function select(s:AttentionSample) {
  const links:AttentionEvidence[]=[], via=new Map<Target,AttentionBasis[]>();
  if (!s || !id(s.actor) || !id(s.world) || !Number.isFinite(s.now) ||
      !Number.isSafeInteger(s.changes) || s.changes<1 ||
      !Array.isArray(s.observed) || !s.observed.length || s.observed.length>maxFields ||
      !Array.isArray(s.evidence) || !Array.isArray(s.spent)) return {kind:"none" as const,links,via};
  for (const e of s.evidence.slice(0,32)) {
    if (!e || e.actor!==s.actor || e.world!==s.world || !id(e.target) || !id(e.key) ||
        !bases.includes(e.kind) || !Number.isFinite(e.since) ||
        e.since>s.now || s.spent.includes(e.key) || links.some(v=>v.key===e.key)) continue;
    if (e.kind==="delivery" && !id(e.instance)) continue;
    if (e.until===undefined ? e.kind!=="delivery" : !Number.isFinite(e.until) || s.now>=e.until) continue;
    const hits=s.observed.filter(o=>o?.target===e.target && (e.instance===undefined || e.instance===o.instance));
    if (!hits.length) continue;
    links.push(e);
    for (const o of hits) {
      const kinds=via.get(o)??[];
      if (!kinds.includes(e.kind)) kinds.push(e.kind);
      via.set(o,kinds);
    }
  }
  const kind:AttentionOpportunity["kind"]=links.length ? "related" : s.changes>=2 ? "group" : "none";
  return {kind,links,via};
}

export function evaluateWorldAttention(s:AttentionSample):AttentionOpportunity {
  const {kind,links}=select(s);
  return {kind,links:links.map(({target,kind,key})=>({target,kind,key}))};
}

export interface VisibleChange {
  fixture:string; field:string; before:number; after:number;
  consumable?:boolean;
  delivery?:{instance:string; since:number} | null;
}
type Step = { serial:number | symbol; after:number };
type Track = {
  object:string;
  field:string;
  before:number;
  steps:Step[];
  closed?:boolean;
  consumed?:Step;
  delivery?:NonNullable<VisibleChange["delivery"]>;
};

// One continuous shared view. A withdrawal discards even a batch already
// offered to attention; it cannot be acknowledged against the next visit.
export class Perception {
  private tracks:Track[] = [];
  private skipped?:Step;

  clear() { this.tracks=[]; this.skipped=undefined; }

  // All fields in a single World receipt count as one action.
  add(input:VisibleChange | VisibleChange[], serial:Step["serial"]=Symbol()) {
    let accepted=false;
    for (const {fixture,field,before,after,consumable,delivery} of Array.isArray(input) ? input : [input]) {
      if (before===after) continue;
      const same=(t:Track)=>t.object===fixture && t.field===field;
      let track=this.tracks.find(t=>!t.closed && same(t));
      if (track && track.steps.at(-1)!.after!==before) {
        // No witness for the intervening change: don't join across the gap.
        this.tracks=this.tracks.filter(t=>!same(t));
        track=undefined;
      }
      if (track) {
        if (delivery===null || (delivery && track.consumed && track.delivery?.instance!==delivery.instance)) {
          // Keep the witnessed consumption, not its attribution on the next serving.
          track.closed=true;
          track=undefined;
        } else this.tracks.splice(this.tracks.indexOf(track),1);
      }
      track??={object:fixture,field,before,steps:[]};
      const step={serial,after};
      if (delivery || (consumable && after<before)) track.consumed=step;
      if (delivery) track.delivery={instance:delivery.instance,since:delivery.since};
      track.steps.push(step);
      if (track.steps.length>maxSteps) track.steps.shift();
      this.tracks.push(track);
      if (this.tracks.length>maxFields) this.tracks.shift();
      accepted=true;
    }
    return accepted;
  }

  private visible() {
    // The tracks are already bounded. Offer them together so an older
    // serving cannot reappear as a second invitation after admission.
    return this.tracks.flatMap(track=>{
      const {steps,before,consumed,delivery}=track;
      // Hide cancelled changes without discarding a reversal needed if an
      // earlier batch is accepted. Drinking isn't undone by a refill.
      let start=0;
      if (!consumed) {
        start=steps.length;
        while (start && steps[start-1].after!==before) start--;
      }
      return start===steps.length ? [] : [{track,end:steps.at(-1)!,consumed,delivery,steps:steps.slice(start)}];
    });
  }

  pulse() {
    return this.visible().map(({track,steps})=>({object:track.object,count:steps.length}));
  }

  sample(now:number,scope:Scope,evidence:Iterable<AttentionEvidence>,spent:Iterable<string>) {
    const selected=this.visible();
    const refs:AttentionEvidence[]=[], revisions=new Set<Step["serial"]>();
    const observed=selected.map(({track,end,delivery,steps})=>{
      const {object:target,field,before}=track;
      let peak=before;
      for (const step of steps) {
        revisions.add(step.serial);
        peak=Math.max(peak,step.after);
      }
      if (delivery) refs.push({...scope,target,kind:"delivery",key:delivery.instance,...delivery});
      const row={object:target,field,before,after:end.after,peak,count:steps.length};
      return {target,instance:delivery?.instance,row};
    });
    // Do not open the notebook for an empty or net-zero scene.
    const {kind,links,via}=select({...scope,now,observed,changes:revisions.size,
      evidence:observed.length ? [...refs,...evidence] : refs,spent:observed.length ? [...spent] : []});
    const rows=observed.map(o=>({...o.row,...(via.has(o)?{via:via.get(o)}:{})}));
    const latest=selected.at(-1)?.end;
    // A missed invitation doesn't erase the scene from a regular observation.
    const ambient=kind!=="none" && latest!==this.skipped;
    const skip=()=>{this.skipped=latest;};

    // Only the accepted prefix is gone. If its last step already rolled out
    // of the bounded tail, all retained steps came later. The sampled value,
    // not the edge of that tail, is still the next observation's origin.
    const consume=()=>{
      for (const {track,end,consumed,delivery} of selected.splice(0)) {
        const index=this.tracks.indexOf(track);
        if (index<0) continue;
        const steps=track.steps.slice(track.steps.indexOf(end)+1);
        if (!steps.length) this.tracks.splice(index,1);
        else this.tracks[index]={
          ...track,steps,before:end.after,
          consumed:track.consumed===consumed ? undefined : track.consumed,
          delivery:track.delivery===delivery ? undefined : track.delivery,
        };
      }
    };
    return {rows,kind,ambient,links,consume,skip};
  }
}
