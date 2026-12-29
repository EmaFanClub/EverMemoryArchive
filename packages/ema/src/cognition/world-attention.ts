/** Evidence is scoped to one actor and world. Opaque keys never authorize actions. */
type Scope = { actor:string; world:string };
type Target = { target:string; instance?:string };
const spans = { delivery:7200, concern:86400, experience:21600 };
export type AttentionBasis = keyof typeof spans;
export interface AttentionLink {target:string; kind:AttentionBasis; key:string}
export interface AttentionEvidence extends Scope, AttentionLink {
  instance?:string;
  since:number;
  until:number;
}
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
const maxFields = 16;
const lifetime = 45;

// Return the exact observations matched, not just their shared fixture name.
function select(s:AttentionSample) {
  const links:AttentionEvidence[]=[], via=new Map<Target,AttentionBasis[]>();
  if (!s || !id(s.actor) || !id(s.world) || !Number.isFinite(s.now) ||
      !Number.isSafeInteger(s.changes) || s.changes<1 ||
      !Array.isArray(s.observed) || !s.observed.length || s.observed.length>maxFields ||
      !Array.isArray(s.evidence) || !Array.isArray(s.spent)) return {kind:"none" as const,links,via};
  for (const e of s.evidence.slice(0,32)) {
    if (!e || e.actor!==s.actor || e.world!==s.world || !id(e.target) || !id(e.key) ||
        !Object.hasOwn(spans,e.kind) || !Number.isFinite(e.since) || !Number.isFinite(e.until) ||
        e.since>s.now || s.spent.includes(e.key) || links.some(v=>v.key===e.key)) continue;
    if (e.kind==="delivery" && !id(e.instance)) continue;
    const until=Math.min(e.until,e.since+spans[e.kind]);
    if (s.now>=until) continue;
    const hits=s.observed.filter(o=>o?.target===e.target && (e.instance===undefined || e.instance===o.instance));
    if (!hits.length) continue;
    links.push({...e,until});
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
type Revision = number | symbol;
type Write = VisibleChange & {at:number; serial:Revision; seq:number};
type Field = {
  tail:Write[];
  cut:number; // Last admitted write, even if it has left the tail.
  origin?:{at:number; seq:number; value:number; raised:boolean};
};

// Keep the net origin even if it predates the bounded tail. Returning to
// that value cancels a change unless the cup was filled and actually used.
function include(f:Field,w:Write, value=w.before) {
  const start=f.origin??={seq:w.seq,at:w.at,value,raised:false};
  start.raised ||= w.before>start.value;
  if (w.after===start.value && !(w.consumable && start.raised)) f.origin=undefined;
}

export class Perception {
  private readonly facts=new Map<string,Field>();
  private observedThrough=0;
  private skipped?:Revision;

  clear() { this.facts.clear(); this.skipped=undefined; }

  private expire(now:number) {
    for (const [key,f] of this.facts) {
      const {tail,origin}=f, rewind=now<tail.at(-1)!.at;
      if (!rewind && now<tail[0].at+lifetime && (!origin || now<origin.at+lifetime)) continue;
      // A new identity prevents old snapshots spending writes added after a rewind.
      const live:Field=rewind ? {tail:[],cut:0} : f;
      if (rewind) this.facts.set(key,live);
      live.tail=tail.filter(w=>w.at<=now && now<w.at+lifetime);
      if (!live.tail.length) this.facts.delete(key);
      else if (origin && (rewind || now>=origin.at+lifetime)) {
        live.origin=undefined;
        for (const w of live.tail) if (w.seq>=origin.seq) include(live,w);
      }
    }
    // While any write survives, rewinding cannot revive an expired snapshot.
    this.observedThrough=this.facts.size ? Math.max(this.observedThrough,now) : now;
  }

  add(delta:VisibleChange, now:number, serial:Revision=Symbol()) {
    this.expire(now);
    if (delta.before===delta.after) return false;
    const key=delta.fixture+":"+delta.field, previous=this.facts.get(key);
    const f:Field=previous && previous.tail.at(-1)?.after===delta.before ? previous : {tail:[],cut:0};
    const w={...delta,at:now,serial,seq:(f.tail.at(-1)?.seq??0)+1};
    f.tail.push(w);
    if (f.tail.length>15) f.tail.shift();
    include(f,w);
    this.facts.delete(key);
    this.facts.set(key,f);
    if (this.facts.size>maxFields) this.facts.delete(this.facts.keys().next().value!);
    return true;
  }

  private visible(now:number) {
    this.expire(now);
    return [...this.facts].filter(([,f])=>f.origin).slice(-4).map(([key,f])=>
      ({key,f,writes:f.tail.filter(w=>w.seq>=f.origin!.seq)}));
  }

  // A display counts the same writes without asking what might recall them.
  pulse(now:number) {
    return this.visible(now).map(({writes})=>({object:writes[0].fixture,count:writes.length}));
  }

  sample(now:number,scope:Scope,evidence:Iterable<AttentionEvidence>,spent:Iterable<string>) {
    const refs:AttentionEvidence[]=[], revisions=new Set<Revision>();
    let expiresAt=Infinity, latest:Write|undefined;
    const observed=this.visible(now).map(({key,f,writes})=>{
      const {fixture:target,field,before,at}=writes[0], end=writes.at(-1)!;
      if (!latest || end.at>=latest.at) latest=end;
      expiresAt=Math.min(expiresAt,at+lifetime);
      let delivery:VisibleChange["delivery"], peak=before;
      for (const w of writes) {
        revisions.add(w.serial);
        if (w.delivery!==undefined) delivery=w.delivery;
        peak=Math.max(peak,w.after);
      }
      if (delivery) refs.push({...scope,target,kind:"delivery",key:delivery.instance,
        instance:delivery.instance,since:delivery.since,until:delivery.since+spans.delivery});
      const row={object:target,field,before,after:end.after,peak,count:writes.length};
      return {target,instance:delivery?.instance,row,key,f,end};
    });
    // Do not open the notebook for an empty, expired or net-zero scene.
    const {kind,links,via}=select({...scope,now,observed,changes:revisions.size,
      evidence:observed.length ? [...refs,...evidence] : refs,spent:observed.length ? [...spent] : []});
    const rows=observed.map(o=>({...o.row,...(via.has(o)?{via:via.get(o)}:{})}));
    for (const link of links) expiresAt=Math.min(expiresAt,link.until);
    const consume=()=>{
      for (const {key,f,end} of observed) {
        if (this.facts.get(key)!==f || f.cut>=end.seq || this.observedThrough>=end.at+lifetime) continue;
        f.cut=end.seq;
        f.tail=f.tail.filter(w=>w.seq>f.cut);
        f.origin=undefined;
        for (const w of f.tail) include(f,w,end.after);
        if (!f.tail.length) this.facts.delete(key);
      }
    };
    const at=kind==="none" || latest?.serial===this.skipped ? Infinity : latest!.at+2;
    const skip=()=>{this.skipped=latest?.serial;};
    return {rows,kind,at,expiresAt,latest:latest?.serial,links,consume,skip};
  }
}
